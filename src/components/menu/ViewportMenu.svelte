<script lang="ts">
	import { get } from 'svelte/store';
	import ContextMenu from '../ContextMenu.svelte';
	import { undo, redo, canUndo, canRedo } from '$lib/history';
	import { drawMode, toggleDrawMode } from '$lib/drawMode';
	import { vectorTool, toggleVectorTool } from '$lib/vector/vectorGate.js'; // 64 D1 (a boot leaf)
	import { simulating, simPaused, remoteSimulating, toggleSimulation, pauseSimulation, resetSimulation } from '$lib/physics';
	import { nameOf } from '$lib/lockControl';
	import { snapEnabled, snapSettings, surfaceSnap, snapTargets } from '$lib/snapping';
	import { startSnapAnchorPick } from '$lib/snapEngine';
	import { measureMode, toggleMeasure } from '$lib/measure';
	import { measurementItems, deleteAllMeasurements } from '$lib/measureItems'; // 48 B2
	import { bookmarks, saveBookmark, recallBookmark, clearBookmarks, SHORTCUT_SLOTS } from '$lib/cameraBookmarks';
	import { showGrid, globalScene, globalCamera, globalRenderer, selectedObject, selectedObjects, lockedObjects, sceneRevision } from '../../stores/sceneStore';
	import { viewportMenu, objectSearch, objectSearchEnabled, openSceneSection, showToast } from '../../stores/appStore';
	import { mainContextReleased } from '$lib/render/view.js';
	import { buildAddChildren } from '$lib/addObjects';
	import { loadObjectMenu, objectMenuNow, objectMenuReady } from '$lib/objectMenuLazy.js'; // 102-boot-diet-4 (a lazy chunk)
	import { sendPing } from '$lib/ping';
	import { addAnnotation, SCENE_NOTE_ANCHOR } from '$lib/annotationsHandler'; // review-mode (c): Add note here
	import { moduleToolboxes, openToolboxes, buildToolboxItems } from '$lib/moduleToolboxes';
	import { moduleViewToggles } from '$lib/moduleWorldItems.js'; // 61-nav: module overlays (navmesh, NPC debug)
	import { togglePanel } from '$lib/panelToggles';
	import { trackpadMode } from '$lib/trackpadNav';
	import { flyWithWasd, flyDirection } from '$lib/flyPrefs'; // 103 H5 / H10
	import { helpersInPlay } from '$lib/helperLayer';
	import { view2d, toggle2dView } from '$lib/sprite2d/view2d.js'; // 64-2d
	// 42 I14: View ▸ Focus mode (the key's label follows a rebind)
	import { focusMode, toggleViewportFocus } from '$lib/focusMode';
	import { bindingOf } from '$lib/shortcuts';
	import { safeStorage } from '$lib/safeStorage';
	import { openRecording } from '$lib/recording/recordingStores.js';
	import { underlayWindowOpen, underlays } from '$lib/underlays'; // 60 Q5
	import { playHere } from '$lib/playHere'; // 60 Q1

	// Scene.svelte routes right-TAPS here (77): empty viewport → this menu with
	// the clicked ground point; an object under the cursor → its own context
	// menu instead. Right-drag keeps orbiting.
	$: menu = $viewportMenu;
	const close = () => viewportMenu.set(null);

	function download(blob: Blob | null) {
		if (!blob) return;
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = `ThePrototype-${new Date().toISOString().replace(/[T:.Z]/g, '-')}.png`;
		a.click();
		URL.revokeObjectURL(a.href);
	}
	async function screenshot() {
		if (mainContextReleased()) {
			// the Cinematic view has the graphics card: its own picture
			try {
				const blob = await (await import('$lib/cinematic/pictures.js')).screenPicture();
				if (blob) return download(blob);
			} catch (error) {
				return void showToast(String((error as any)?.message ?? error));
			}
		}
		const renderer = get(globalRenderer) as any;
		const scene = get(globalScene) as any;
		const camera = get(globalCamera) as any;
		if (!renderer || !scene || !camera) return;
		// explicit render right before capture — the drawing buffer is not preserved
		renderer.render(scene, camera);
		renderer.domElement.toBlob(download);
	}

	// 16-P3: the active choice is `checked` (bold + accent) instead of a '● ' label
	// prefix, which shifted the label sideways as it appeared and read as a glitch.
	/** 16-Q5: 0.8 typed into the panel arrived here as 0.7999999999999999 — binary
	 *  floats never print cleanly, so every step label and hint goes through this. */
	const stepLabel = (value: number) => String(Number(Number(value).toFixed(4)));
	function snapSizeItem(key: 'translate' | 'scale', value: number, label?: string) {
		return {
			label: label ?? stepLabel(value),
			checked: $snapSettings[key] === value,
			action: () => snapSettings.update((s) => ({ ...s, [key]: value }))
		};
	}
	function snapRotItem(value: number) {
		return {
			label: `${stepLabel(value)}°`,
			checked: $snapSettings.rotateDeg === value,
			action: () => snapSettings.update((s) => ({ ...s, rotateDeg: value }))
		};
	}
	// 16-Q2: a step typed in Configure Scene has to be reachable — and visible as the
	// ACTIVE one — here too, so it joins the presets whenever it isn't one of them.
	function snapRow(key: 'translate' | 'scale', presets: number[]) {
		const current = $snapSettings[key];
		const values = presets.includes(current) ? presets : [...presets, current].sort((a, b) => a - b);
		return values.map((value) => snapSizeItem(key, value));
	}
	function snapRotRow(presets: number[]) {
		const current = $snapSettings.rotateDeg;
		const values = presets.includes(current) ? presets : [...presets, current].sort((a, b) => a - b);
		return values.map((value) => snapRotItem(value));
	}
	// 19-B: element snap targets — independent checked rows + a compact hint tag
	const ELEMENT_TARGETS: [string, string][] = [
		['vertex', 'Vertex'],
		['edge', 'Edge'],
		['face', 'Face'],
		['surface', 'Surface'],
		['object', 'Object']
	];
	function elementTargetItem(key: string, label: string) {
		return {
			label,
			checked: !!($snapTargets as any)[key],
			action: () => snapTargets.update((t: any) => ({ ...t, [key]: !t[key] }))
		};
	}
	// 'V F' when vertex + face are on — rides the parent row's hint
	$: elementTag = $snapTargets.enabled
		? ELEMENT_TARGETS.filter(([key]) => ($snapTargets as any)[key])
				.map(([, label]) => label[0])
				.join(' ')
		: '';

	/** 48 B2: how many measurement items the scene holds (`_rev` = re-read on every scene change)
	 * @param {number} _rev */
	const countMeasurements = (_rev: number) => measurementItems().length;
	$: measureCount = countMeasurements($sceneRevision);

	// 102-boot-diet-4: the Selected submenu is the object menu's chunk; opening this menu loads it, and the row's
	// children fill in when it lands (`ready` is the reactive dependency that re-reads them)
	$: if (menu && !$objectMenuReady) loadObjectMenu().catch(() => {});
	const selectedChildren = (uuid: string, ready: boolean) =>
		(ready && objectMenuNow()?.buildObjectMenuItems(uuid)) || [{ label: 'Loading…', icon: 'loader-circle', disabled: true }];

	$: hasSelection =
		$selectedObjects.length > 0 ||
		(!!$selectedObject?.uuid && $lockedObjects.some((lock: any) => lock[1] === $selectedObject.uuid));

	// 15-Q: same chrome family as the object menu — icons, shortcut hints, quiet
	// section labels; functionality unchanged.
	// 38 R9: the phone shell's Add tab opens this menu ROOTED at its Add list
	// (`only: 'add'`, additive on the store) — the same children the Add submenu shows,
	// so devices, prefabs and every catalog entry stay one tap away
	$: items = menu?.only === 'add' ? buildAddChildren(() => menu?.point ?? null) : [
		// 125: real scene-object search + focus — opt-in via settings, hidden otherwise
		...($objectSearchEnabled
			? [
					{
						label: 'Search objects…',
						icon: 'search',
						tooltip: 'Find a scene object and fly to it',
						action: () => objectSearch.set({ x: menu.x, y: menu.y })
					}
				]
			: []),
		{
			label: 'Add',
			icon: 'plus',
			children: buildAddChildren(() => menu?.point ?? null)
		},
		{ label: 'Undo', icon: 'undo-2', hint: 'Ctrl+Z', disabled: !$canUndo, action: undo },
		{ label: 'Redo', icon: 'redo-2', hint: 'Ctrl+Y', disabled: !$canRedo, action: redo },
		{
			label: 'Ping here',
			icon: 'radar',
			tooltip: 'Everyone sees a pulse at this spot (or Ctrl+Alt+click anywhere)',
			action: () => sendPing(menu?.point ?? [0, 0, 0])
		},
		// review-mode (c): a note at the clicked spot on no object (the AI's update_objects "note:new" with at)
		{
			label: 'Add note here',
			icon: 'sticky-note',
			tooltip: 'Pin a synced note at this spot',
			action: () => addAnnotation(SCENE_NOTE_ANCHOR, menu?.point ?? [0, 0, 0])
		},
		// 124: everything that acts on the CURRENT SELECTION lives in one submenu.
		// Fixed "Selected" label (object names get very long — the renderer adds the
		// ▸ chevron itself) + the SAME items as the direct object right-click menu
		// (buildObjectMenuItems), so the two are in parity.
		// 16-P6: gate on the live SET — `selectedObject` is STICKY (it keeps the last
		// object after a deselect so the open inspector has something to bind to), so
		// this submenu used to linger after clicking empty space. The one legitimate
		// empty-set state is VIEWING a peer-locked object (15-K), which keeps its
		// view-only actions (Request control, Focus…).
		...(hasSelection
			? [
					{
						label: 'Selected',
						icon: 'box',
						children: selectedChildren($selectedObject.uuid, $objectMenuReady)
					}
				]
			: []),
		{ section: 'Tools & view' },
		{
			label: 'Tools',
			icon: 'wrench',
			children: [
				// W1: the node editor had exactly one door outside the keyboard — the
				// toolbar button — which a customized bar can now hide. Tools is where a
				// user looks for an editor, and `togglePanel` is the SAME decision tree
				// the N key and that button already call, so the three can never disagree
				// about what "open the node editor" means in the current dock mode.
				{
					label: 'Node editor',
					icon: 'workflow',
					hint: 'N',
					tooltip: 'Show or hide the graph editor',
					action: () => togglePanel('flow')
				},
				{
					label: 'Draw mode',
					icon: 'pen-tool',
					checked: $drawMode,
					tooltip: 'Drag on surfaces to draw 3D strokes (Esc exits)',
					action: toggleDrawMode
				},
				{
					// 64 D1: vector shapes — drag a rectangle / ellipse / star / polygon, or the pen
					label: 'Draw shapes',
					icon: 'square',
					hint: bindingOf('tools.draw-shapes') || 'Alt+V',
					checked: !!$vectorTool,
					tooltip: 'Drag out rectangles, ellipses, stars and polygons, or place bezier points with the pen (Esc exits)',
					action: () => void toggleVectorTool()
				},
				{
					// 36-share (B13): a turntable or flythrough of the viewport, as a webm
					label: 'Recording…',
					icon: 'video',
					tooltip: 'Record a turntable or a flythrough of the viewport (webm)',
					action: () => openRecording()
				},
				{
					// 60 Q5: trace over a plan, a sketch or a photo (locked, hidden in Play, never exported)
					label: 'Reference images…' + ($underlays.length ? ` (${$underlays.length})` : ''),
					icon: 'image-up',
					tooltip: 'Lay an image in the scene to build over: see-through, unclickable, hidden in Play, never exported',
					action: () => underlayWindowOpen.set(true)
				},
				{
					// 60 Q1: Play, standing where you are looking from (Ctrl+Shift+Enter)
					label: 'Play here',
					icon: 'map-pin',
					hint: 'Ctrl+Shift+Enter',
					tooltip: 'Start Play from this view. Leaving Play brings the view back',
					action: () => playHere()
				},
				{
					label: $measureMode ? 'Stop measuring' : 'Measure distance',
					icon: 'ruler',
					checked: $measureMode,
					tooltip: 'Click points (they snap to corners, edges and faces); ✓ or Enter keeps the measurement in the scene; Esc cancels',
					action: () => toggleMeasure()
				},
				// 48 B2: measurements are scene items now (the object list holds each one); this
				// removes every one of them at once, as ONE undo step
				...(measureCount
					? [
							{
								label: `Delete measurements (${measureCount})`,
								tooltip: 'Delete every measurement in the scene for everyone. Ctrl+Z brings them back',
								action: () => deleteAllMeasurements()
							}
						]
					: []),
				{
					label: $simulating ? 'Stop simulation' : 'Simulate physics',
					icon: $simulating ? 'square' : 'play',
					disabled: !!$remoteSimulating,
					tooltip: $remoteSimulating
						? nameOf($remoteSimulating) + ' is simulating'
						: 'Dynamic objects fall and collide; stop leaves one undo step (P)',
					action: toggleSimulation
				},
				...($simulating
					? [
							{
								label: $simPaused ? 'Resume simulation' : 'Pause simulation',
								icon: $simPaused ? 'play' : 'pause',
								action: () => pauseSimulation()
							},
							{
								label: 'Reset simulation',
								icon: 'rotate-ccw',
								tooltip: 'Restore the initial layout (no undo entry)',
								action: () => resetSimulation()
							}
						]
					: [])
			]
		},
		{
			// 16-P3: sectioned instead of one flat run of steps — the parent row shows
			// the live values so you can read the current setup without opening it
			label: 'Snapping',
			icon: 'grid-3x3',
			hint:
				($snapEnabled
					? `${stepLabel($snapSettings.translate)} · ${stepLabel($snapSettings.rotateDeg)}° · ${stepLabel($snapSettings.scale)}`
					: 'off') + (elementTag ? ` · ${elementTag}` : ''),
			children: [
				{
					label: $snapEnabled ? 'Disable snapping' : 'Enable snapping',
					icon: 'magnet',
					action: () => snapEnabled.update((v) => !v)
				},
				{ section: 'Position' },
				...snapRow('translate', [0.1, 0.25, 0.5, 1]),
				{ section: 'Rotation' },
				...snapRotRow([5, 15, 45, 90]),
				{ section: 'Scale' },
				...snapRow('scale', [0.05, 0.1, 0.25]),
				{ section: 'Surface' },
				{
					label: 'Snap to surface',
					checked: $surfaceSnap,
					tooltip: 'Dragged objects rest on whatever is underneath',
					action: () => surfaceSnap.update((v) => !v)
				},
				// 19-B: element targets — while one is under the cursor during a gizmo
				// translate drag, it takes priority over the grid steps
				{ section: 'Elements' },
				...ELEMENT_TARGETS.map(([key, label]) => elementTargetItem(key, label)),
				// P4: rotate the dragged object onto the candidate normal (face/surface)
				{
					label: 'Align to normal',
					checked: $snapTargets.alignNormal,
					tooltip: 'Snapping to a face also turns the object onto that surface',
					action: () => snapTargets.update((t: any) => ({ ...t, alignNormal: !t.alignNormal }))
				},
				// P3: pick the transient snap anchor (needs exactly one selection)
				...($selectedObjects.length === 1
					? [
							{
								label: 'Pick snap origin',
								icon: 'crosshair',
								tooltip: 'Click a point on the selected object. Drags snap that point',
								action: () => startSnapAnchorPick()
							}
						]
					: []),
				{ section: ' ' },
				{
					label: 'More snapping settings…',
					icon: 'sliders-horizontal',
					tooltip: 'Custom steps live in Configure Scene ▸ Snapping',
					action: () => openSceneSection('Snapping')
				}
			]
		},
		{
			label: 'View',
			icon: 'eye',
			children: [
				{
					label: 'Show grid',
					checked: !!$showGrid,
					action: () => {
						showGrid.update((v) => !v);
						if (safeStorage.getItem('showGrid')) safeStorage.removeItem('showGrid');
						else safeStorage.setItem('showGrid', 'false');
					}
				},
				{
					// 64-2d: the local flat 2D view (orthographic, pan + zoom, no rotate) — 2D layers show parallax
					label: '2D view',
					checked: !!$view2d.on,
					tooltip: 'A flat orthographic view: drag pans, the wheel zooms. Only your view changes.',
					action: () => toggle2dView()
				},
				{
					label: 'Grid & axes settings…',
					icon: 'sliders-horizontal',
					tooltip: 'Cell size, colours, fade and the origin axes (Configure Scene ▸ Grid)',
					action: () => openSceneSection('Grid')
				},
				{
					// 24-E2: light helpers, frustums and camera markers hide in Play; this
					// brings them back for debugging, with a DEBUG chip in the play HUD
					label: 'Show helpers in Play (debug)',
					checked: $helpersInPlay,
					tooltip: 'Render light helpers, camera frustums and camera markers inside Play mode (a DEBUG chip marks the frame)',
					action: () => helpersInPlay.update((v) => !v)
				},
				// 61-nav: module overlays (api.registerViewToggle) — LOCAL, read on every menu open
				...$moduleViewToggles.map((t) => ({
					label: t.label,
					checked: t.get(),
					tooltip: t.tooltip ?? '',
					action: () => {
						t.set(!t.get());
						moduleViewToggles.update((list) => [...list]);
					}
				})),
				{
					// 24-A2.3: the per-device override, where the problem is. The classifier
					// (trackpadNav.js) decides by device signature; a user whose wheel still
					// pans — or whose trackpad zooms — fixes it here in one click.
					label: 'Mouse wheel',
					hint: $trackpadMode === 'off' ? 'Zoom' : $trackpadMode === 'on' ? 'Pan' : 'Auto',
					tooltip: 'What a scroll over the viewport does: zoom (a mouse wheel), pan (a trackpad swipe), or detect per event',
					children: [
						{ label: 'Zoom (mouse wheel)', checked: $trackpadMode === 'off', action: () => trackpadMode.set('off') },
						{ label: 'Pan (trackpad swipe)', checked: $trackpadMode === 'on', action: () => trackpadMode.set('on') },
						{ label: 'Auto-detect', checked: $trackpadMode === 'auto', action: () => trackpadMode.set('auto') }
					]
				},
				{
					// 103 H10: switch the fly direction without opening Settings
					label: 'Fly direction',
					hint: $flyDirection === 'look' ? 'Where I look' : 'Level',
					tooltip: 'W / S along the ground (Level) or along the view, so looking up and pressing W climbs (Where I look); Q / E always go straight down / up',
					children: [
						{ label: 'Level', checked: $flyDirection !== 'look', action: () => flyDirection.set('level') },
						{ label: 'Where I look', checked: $flyDirection === 'look', action: () => flyDirection.set('look') }
					]
				},
				{
					// 103 H5: WASD keeps flying by default; the right-button mode frees the letters
					label: 'Fly with WASD',
					hint: $flyWithWasd === 'rmb' ? 'Right mouse held' : 'Always',
					tooltip: 'Always, or only while the right mouse button is held over the viewport (frees W A S D Q E for commands)',
					children: [
						{ label: 'Always', checked: $flyWithWasd !== 'rmb', action: () => flyWithWasd.set('always') },
						{ label: 'Only while holding the right mouse button', checked: $flyWithWasd === 'rmb', action: () => flyWithWasd.set('rmb') }
					]
				},
				{
					// L3: the scene's authored look — AO, grading, camera FX
					label: 'Scene look…',
					icon: 'sliders-horizontal',
					tooltip:
						'Ambient occlusion, colour grading, camera effects and shader materials (Configure Scene ▸ Scene look)',
					action: () => openSceneSection('Scene look')
				},
				{ label: 'Screenshot', icon: 'camera', action: screenshot },
				{
					// 42 I14: the menu way into focus mode (a menu has no "area under the pointer", so
					// this is the viewport's; over a docked window the key or the tab menu's Maximize)
					label: 'Focus mode',
					icon: 'maximize-2',
					checked: !!$focusMode,
					hint: bindingOf('view.focus') || 'Ctrl+Space',
					tooltip: 'Hide every panel and window until you leave (Esc or the key again): the 3D view alone',
					action: () => toggleViewportFocus()
				}
			]
		},
		// A5: module toolboxes — the SAME rows the sidebar's Modules section renders,
		// off one builder (the buildObjectMenuItems "one menu, two hosts" precedent).
		// The whole entry disappears when no module registered one.
		...($moduleToolboxes.length
			? [
					{
						label: 'Module tools',
						icon: 'wrench',
						children: buildToolboxItems($moduleToolboxes, $openToolboxes).map((box) => ({
							label: box.label,
							checked: box.checked,
							hint: box.shortcut ?? '',
							action: box.action
						}))
					}
			  ]
			: []),
		{
			// 16-P4: bookmarks are NAMED now (and unlimited) — list them by name with
			// the Shift+N hint on the first five; managing them lives in the panel
			label: 'Camera bookmarks',
			icon: 'camera',
			hint: $bookmarks.length ? String($bookmarks.length) : '',
			children: [
				{ label: 'Save current view', icon: 'plus', action: () => saveBookmark() },
				...($bookmarks.length ? [{ section: 'Saved views' }] : []),
				...$bookmarks.map((bookmark, index) => ({
					label: bookmark.name,
					hint: index < SHORTCUT_SLOTS ? `⇧${index + 1}` : '',
					tooltip: bookmark.lens
						? `Restores the view and its lens (${Math.round(bookmark.lens.fov)}° FOV)`
						: 'Saved before lenses were stored. It restores the view only',
					action: () => recallBookmark(index)
				})),
				{ section: ' ' },
				{
					label: 'Manage saved views…',
					icon: 'sliders-horizontal',
					tooltip: 'Rename, re-shoot, reorder or delete (Configure Scene ▸ Camera)',
					// 16-Q5: land on SAVED VIEWS, not the top of the Camera section
					action: () => openSceneSection('Camera:Saved views')
				},
				{
					label: 'Clear bookmarks',
					icon: 'trash-2',
					danger: true,
					disabled: $bookmarks.length === 0,
					action: () => clearBookmarks()
				}
			]
		}
	];
</script>

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} {items} sizeKey="viewport" on:close={close} />
{/if}
