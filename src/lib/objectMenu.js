import { get } from 'svelte/store';
import { isStartPointObject } from './playStart';
import { normalizeStartMark, MAX_TEAMS } from './startSettings';
import { objectsGroup, lockedObjects } from '../stores/sceneStore';
import { mutedFlowObjects, graphOf } from '../stores/flowStore';
import { renamingObject } from '../stores/appStore';
import {
	focusObject,
	duplicateObject,
	duplicateSelection,
	requestDeleteSelection,
	groupSelection,
	ungroupObject,
	convertToMesh,
	selectObject,
	applySelectionSet,
	selectionUuids,
	setStartMark
} from './objectActions';
import { requestControl, nameOf } from './lockControl';
import { busyMenuRows } from './busyMarkers.js'; // plan 90 A9
import { isVectorObject } from './vector/vectorGate.js'; // 64-vector (a boot leaf)
// 102-boot-diet-4: the vector rows (VR radial, pen / point keys) ride this chunk: one lazy file for both (the export is at
// its 900-file ceiling); vector/vectorKeys.js loads them through loadObjectMenu on first vector use
import './vector/vectorBoot.js';
import { createJoint, detachJoints, jointsFor } from './joints';
import { addParticlesPreset, removeObjectParticles, burstObjectParticles } from './particleActions';
import { PARTICLE_PRESETS } from './particlePresets';
import { SAVE_AS_FORMATS, saveSelectionAs } from './saveAs';
import { restRowsOf, hasAnimatedImport } from './animatedImports';
import { openApplyClip, openDownload, openSkeleton } from './characterUi.js';
import { enterEditMode } from './meshEdit';
import { gizmoControlRows } from './gizmo/gizmoMenu.js'; // the gizmo menu's controls: Transform > ends with them
// 24-E3: a group's origin from its context menu, and the set's pivot point
import { originPreset, resetOrigin } from './objectOrigin';
import { pivotMode, reseatPivot, pivotParentAvailable } from './multiTransform';
import { alignSelection, distributeSelection, dropSelection } from './align'; // 47 M2
import { addAnnotation } from './annotationsHandler';
import { pingObject, pingObjectAt, pingObjects } from './ping';
import { hasOriginal } from './decimate';
import { linkOf } from './prefabSync';
import { prefabById } from './prefabs';
import { isReplaceableModel } from './modelTarget'; // 59 T1/T2
import { moduleObjectActions, ENEMY_ACTION_KEY, objectActionsFor, runModuleCallback } from './moduleWorldItems.js'; // 61-nav (G10: npcEntry.js loads on the press)

/** @param {any} object */
function hasMesh(object) {
	let found = false;
	object?.traverse?.((/** @type {any} */ n) => {
		if (n.isMesh) found = true;
	});
	return found;
}

/**
 * 47 M2: the nine Align rows (X / Y / Z × min / centre / max) for a set.
 * @param {string[]} targets @param {'selection'|'active'} to @param {boolean} locked
 */
function alignRows(targets, to, locked) {
	return ['x', 'y', 'z'].flatMap((axis) =>
		/** @type {const} */ (['min', 'center', 'max']).map((edge) => ({
			label: `${axis.toUpperCase()} ${edge === 'center' ? 'centre' : edge}`,
			disabled: locked,
			tooltip: `Line every object's ${edge === 'center' ? 'centre' : edge} on ${axis.toUpperCase()} up with the ${to === 'active' ? 'active object' : 'selection'} (one undo)`,
			action: () => alignSelection(/** @type {'x'|'y'|'z'} */ (axis), edge, { to, uuids: targets })
		}))
	);
}

/**
 * 37 R4: the "Prefab" submenu of an object that is (or sits inside) a prefab instance.
 * The runtime is reached by a dynamic import — it registers a history kind, and the menu
 * builder is imported by components that must not pull it in eagerly.
 * @param {any} object @param {any} group
 */
function prefabInstanceMenu(object, group) {
	/** @type {any} */
	let root = null;
	for (let o = object; o && o !== group; o = o.parent) {
		if (linkOf(o)) {
			root = o;
			break;
		}
	}
	const link = linkOf(root);
	if (!root || !link) return [];
	const entry = prefabById(link.id);
	const links = () => import('./prefabLinks');
	const uuid = root.uuid;
	/** @type {any[]} */
	const children = entry
		? [
				...((entry.rev ?? 0) > link.rev
					? [
							{
								label: 'Update from prefab',
								icon: 'refresh-cw',
								tooltip: 'Take the prefab’s newer version. This copy keeps its own changes',
								action: () => void links().then((m) => m.syncInstance(uuid))
							}
						]
					: []),
				{
					label: 'Apply changes to prefab',
					icon: 'upload',
					tooltip: 'Make this copy the prefab’s new version, then offer it to the other copies',
					action: () => void links().then((m) => m.applyInstanceToPrefab(uuid))
				},
				{
					label: 'Reset overrides',
					icon: 'rotate-ccw',
					tooltip: 'Make this copy match the prefab again. Where it stands is kept (one undo)',
					action: () => void links().then((m) => m.resetInstance(uuid))
				},
				{
					label: 'Select all instances',
					icon: 'boxes',
					action: () => void links().then((m) => m.selectInstances(link.id))
				},
				{ section: ' ' }
			]
		: [];
	children.push({
		label: 'Unlink from prefab',
		icon: 'unlink',
		tooltip: entry
			? 'Make this an ordinary object. Prefab updates will not reach it'
			: 'This copy came from a prefab that is not in your library; unlinking makes it an ordinary object',
		action: () => void links().then((m) => m.unlinkInstance(uuid))
	});
	return [
		{
			label: 'Prefab: ' + (entry?.name ?? 'not in your library'),
			icon: 'boxes',
			tooltip: root === object ? 'This object is a placed copy of a prefab' : 'This object is part of a placed copy of a prefab',
			children
		}
	];
}

/**
 * 61-nav: the module object actions for one object (`api.registerObjectAction`), with core's own
 * "Make this an enemy…" door first — the navigation module's row when it is loaded, else the door
 * that installs it (npcEntry.js).
 * @param {string} uuid @returns {any[]}
 */
function objectActionRows(uuid) {
	const list = objectActionsFor(get(moduleObjectActions), uuid, 'menu');
	const enemy = list.find((a) => a.key === ENEMY_ACTION_KEY);
	return [
		{
			label: enemy?.label || 'Make this an enemy…',
			icon: enemy?.icon || 'swords',
			tooltip: enemy?.tooltip || 'It patrols a Path, sees and hears the player, chases, attacks and gives up. Set it up in one sheet',
			action: () => void import('./npcEntry.js').then((m) => m.openMakeEnemy(uuid))
		},
		...list
			.filter((a) => a !== enemy)
			.map((a) => ({ label: a.label, icon: a.icon || 'box', tooltip: a.tooltip || '', action: () => runModuleCallback(a.label, a.open, uuid) }))
	];
}

/**
 * 102 M3: place a decal on the mesh hit and select it (the write path loads on demand).
 * @param {string} hitUuid @param {number[]} point @param {number[]} normal
 */
function addDecalAt(hitUuid, point, normal) {
	const hit = get(objectsGroup)?.getObjectByProperty('uuid', hitUuid);
	if (!hit) return;
	void import('./decalEdit.js').then((m) => {
		const decal = m.placeDecalOn(hit, point, normal);
		if (decal) selectObject(decal.uuid, true);
	});
}

/** 64 D1/D3: the Shape ▸ rows for a vector shape (or a set holding some). Every action is a dynamic
 * import: polygon-clipping and SVGLoader stay lazy chunks. A locked shape's edits are disabled.
 * @param {any} object @param {string[]} targets @param {boolean} multi @param {boolean} locked @param {string} lockedTooltip */
function vectorMenuRows(object, targets, multi, locked, lockedTooltip) {
	const group = get(objectsGroup);
	const vectors = targets.filter((u) => isVectorObject(group?.getObjectByProperty('uuid', u)));
	const curves = () => import('./vector/vectorCurveActions.js');
	// 64-vector row 2 (one curve): a 78 Path becomes a pen path (a new shape; the Path stays)
	if (!multi && object?.userData?.spline?.path && !isVectorObject(object))
		return [{ label: 'Shape', icon: 'pen-tool', children: [{ label: 'Make vector shape', disabled: locked, tooltip: locked ? lockedTooltip : 'Add a stroked pen path with smooth points along this Path (the Path stays)', action: () => curves().then((m) => m.pathToVector(object.uuid)) }] }];
	if (!isVectorObject(object) && !vectors.length) return [];
	const ops = () => import('./vector/vectorOps.js');
	/** @param {string} label @param {string} tip @param {() => any} run @param {boolean} [off] @param {string} [offTip] */
	const row = (label, tip, run, off = false, offTip = '') => ({ label, disabled: locked || off, tooltip: locked ? lockedTooltip : off ? offTip : tip, action: run });
	/** @type {any[]} */
	const children = [];
	// 108 M3: sweep (a shape along another shape or a Path) and loft (a surface through shapes), one undo each; the
	// new object is selected and its Inspector rows (twist, scale, segments, caps...) rebuild it live from the kernel
	const loft = () => import('./vector/vectorActions.js');
	const paths = targets.filter((u) => !!group?.getObjectByProperty('uuid', u)?.userData?.spline?.points?.length);
	if (targets.length === 2 && vectors.length >= 1 && vectors.length + paths.length === 2)
		children.push({ ...row('Sweep along path', 'Carry the closed shape along the other shape or the Path as a solid (a pipe, a rail); twist and taper it in the Inspector. The shapes stay (one undo)', () => loft().then((m) => m.toastResult(m.sweepFromObjects(targets)))), icon: 'spline' });
	if (vectors.length >= 2 && vectors.length === targets.length)
		children.push({ ...row(`Loft through sections (${vectors.length})`, 'A surface through the shapes in the order they stand (a vase through rings); rows, smoothing and caps in the Inspector. The shapes stay (one undo)', () => loft().then((m) => m.toastResult(m.loftFromObjects(vectors))), vectors.length > 16, 'Pick 16 shapes or fewer'), icon: 'layers' });
	if (vectors.length >= 2)
		for (const [op, label, tip] of [
			['union', 'Union', 'Merge the shapes into one'],
			['subtract', 'Subtract', 'Cut the other shapes out of the first one picked'],
			['intersect', 'Intersect', 'Keep only where all the shapes overlap'],
			['exclude', 'Exclude', 'Keep where an odd number of shapes overlap']
		])
			children.push(row(`${label} (${vectors.length})`, tip + ' (one undo)', () => ops().then((m) => m.combineShapes(op, vectors))));
	// 64-vector-edit (D5 row 2): align / distribute in the shapes' own plane
	const arrange = () => import('./vector/vectorArrange.js');
	const tip = 'in the shapes\' own plane, to the active shape\'s right / up (one undo)';
	if (vectors.length >= 2)
		children.push({
			label: 'Align in plane',
			children: [
				...[['left', 'Left'], ['hcentre', 'Centre'], ['right', 'Right'], ['top', 'Top'], ['vcentre', 'Middle'], ['bottom', 'Bottom']].map(([id, l]) =>
					row(l, 'Line the shapes up ' + tip, () => arrange().then((m) => m.alignInPlane(id, vectors)))
				),
				...[['h', 'Distribute across'], ['v', 'Distribute up']].map(([d, l]) =>
					row(l, 'Equal gaps ' + tip, () => arrange().then((m) => m.distributeInPlane(/** @type {'h'|'v'} */ (d), vectors)), vectors.length < 3, 'Pick three or more shapes')
				)
			]
		});
	// 64-vector-edit (D5 row 3): layer order on the plane (one undo)
	const orderSet = vectors.length ? vectors : [object.uuid];
	children.push({
		label: 'Order',
		children: [['front', 'Bring to front'], ['forward', 'Bring forward'], ['backward', 'Send backward'], ['back', 'Send to back']].map(([op, l]) =>
			row(l, 'Among the shapes on this plane (one undo)', () => arrange().then((m) => m.orderShapes(/** @type {any} */ (op), orderSet)))
		)
	});
	if (!multi && isVectorObject(object)) {
		const stroked = object.userData.geometryParams.params?.strokeWidth > 0;
		children.push(
			row('Edit points', 'Drag points and handles, add points on the outline (a parametric shape becomes a path)', () => import('./vector/vectorEdit.js').then((m) => m.enterVectorEdit(object.uuid))),
			row('Outline stroke', 'Turn the stroke into a filled shape of its own', () => ops().then((m) => m.outlineShape(object.uuid)), !stroked, 'This shape has no stroke'),
			row('Inset 5 cm', 'Shrink the fill by 5 cm all round', () => ops().then((m) => m.offsetVector(object.uuid, -0.05))),
			row('Outset 5 cm', 'Grow the fill by 5 cm all round', () => ops().then((m) => m.offsetVector(object.uuid, 0.05))),
			(() => {
				// claude:9 ruling Q1: the outer ring only, and the menu says so when there are holes
				const p = object.userData.geometryParams.params;
				const holes = p?.kind === 'path' && (p.paths?.length ?? 0) > 1;
				return row(holes ? 'Make Path object (outer outline)' : 'Make Path object', 'Add a Path along this outline, for walkers, the dolly and Array along path; curves are simplified to at most 200 points (the shape stays)', () => curves().then((m) => m.vectorToPath(object.uuid)));
			})(),
			// 64-extrude: the text object's Bake, same word, same confirm, one undo
			row('Bake to mesh…', 'Turn the shape into a normal mesh you can edit in Edit mode (its points, depth and bevel stop being editable; undo brings the shape back)', () => import('./vector/vectorActions.js').then((m) => m.confirmBakeVector(object.uuid)))
		);
	}
	const many = vectors.length > 1;
	children.push({
		label: many ? `Export SVG (${vectors.length})` : 'Export SVG',
		tooltip: 'Download the shape' + (many ? 's' : '') + ' as an SVG file (our own files read back exactly)',
		action: () => import('./vector/vectorSvgActions.js').then((m) => m.downloadShapesSvg(vectors.length ? vectors : [object.uuid]))
	});
	return [{ label: 'Shape', icon: 'pen-tool', children }];
}

/** Character ▸ Make four-legged clips: the tool's own action (animate_parts creature); asked for by hand, so clip files and
 * states of the same names are replaced (one undo). Clips the model brought itself: the person is asked first @param {string} uuid @param {'wolf' | 'cat'} [animal] without it its body decides */
async function makeCreatureClips(uuid, animal) {
	const { animateParts } = await import('./tpanim/animateParts.js');
	const make = async (/** @type {string | undefined} */ own = undefined) => /** @type {any} */ (await animateParts(/** @type {any} */ ({ action: 'creature', object: uuid, animal, own, reset: true })));
	let made = await make();
	if (made.own) {
		const { showChoice } = await import('./confirmDialog.js');
		const what = made.own.length > 1 ? 'clips' : made.own[0] === 'Walk' ? 'walk' : 'clip';
		const own = await showChoice({
			title: 'Replace its own ' + what + '?',
			message: 'This model came with ' + made.own.join(', ') + '. The new ones fit the four-legged movement, and Undo brings yours back. If you keep yours, only the missing clips are added and its paws may slide.',
			choices: [{ value: 'replace', label: 'Replace my ' + what }, { value: 'keep', label: 'Keep my ' + what }]
		});
		if (!own) return;
		made = await make(own);
	}
	const { showToast } = await import('../stores/appStore');
	showToast(made.error ?? 'Made ' + made.clips.length + ' clips, moving like a ' + made.animal + '. ' + (made.kept ? 'Kept your ' + made.kept.join(', ') + '. ' : '') + 'It now walks, trots and gallops by how fast it moves; sit and howl are in Animation states');
}

/**
 * The FULL object context menu, shared so the direct object menu (right-click an
 * object / an object-list row, Controls.svelte) and the empty-space menu's
 * "Selected" submenu (ViewportMenu.svelte) expose the SAME actions — they used to
 * drift (the indirect path had fewer). Reads stores via get() (menus rebuild on
 * open, so this is fine).
 *
 * Multi-select aware (U-2): when the right-clicked uuid is part of the current
 * selection AND the selection has 2+ members, set-oriented items act on the whole
 * SET with a counted label; a "Group selection" item appears. Object-specific
 * items (rename / edit mesh / add note / request control) stay on the clicked one.
 * @param {string} uuid @param {{ point?: number[] | null, normal?: number[] | null, hitUuid?: string | null, locked?: boolean, selection?: string[] }} [opts]
 */
export function buildObjectMenuItems(uuid, opts = {}) {
	const point = opts.point ?? null;
	const locks = get(lockedObjects);
	const locked = opts.locked ?? !!locks.find((lock) => lock[1] === uuid);
	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', uuid);
	const muted = get(mutedFlowObjects).includes(uuid);
	const lockHolder = locks.find((lock) => lock[1] === uuid)?.[0];
	const lockedTooltip = locked ? 'Locked by ' + nameOf(lockHolder) : '';

	// selection set the clicked object belongs to (empty when it's a lone click)
	const selection = opts.selection ?? selectionUuids();
	const multi = selection.length > 1 && selection.includes(uuid);
	const targets = multi ? selection : [uuid];
	const suffix = multi ? ` (${targets.length})` : '';
	// 36 U9: a kit piece still loading is an empty Group (its stub) — not a group to ungroup
	const loadingStub = !!(object?.userData?.packStub && object?.userData?.packRef && !object.children?.length);
	const isGroup = object?.type === 'Group' && !loadingStub;

	/** run a per-object action across the target set */
	const forEach = (/** @type {(u: string) => void} */ fn) => () => targets.forEach(fn);

	// 38 NOTES-38 #22 (user): the menu had grown to ~20 rows under four section labels. It is
	// ordered by FREQUENCY now, related items grouped between plain separators, and the rare or
	// specialist work folded into submenus (Transform ▸, Mesh ▸, Physics & effects ▸, Save as… ▸).
	// No action was dropped and every shortcut hint is kept — `flattenMenuItems` below walks the
	// submenus, which is how the suites assert "still reachable". Groups that come out empty for
	// this target are skipped, so a separator never doubles up or leads/trails the menu.
	// 15-Q still holds: no Show/Hide (the object-list eye owns visibility), lucide kebab icons
	// (ui/Icon.svelte), shortcut hints as the dimmed right column.

	// 2.0: Release / Keep holding left this menu (deselecting already lets go; the idle 'Still editing?' toast keeps its own two buttons)
	/** @type {any[]} the act-on-it group: what a right-click is most often for */
	const primary = [
		...busyMenuRows(uuid), // plan 90 A9: Cancel / failed: why, Keep block-out, Retry
		...(locked
			? [
					{
						label: 'Request control',
						icon: 'hand',
						tooltip: 'Ask ' + nameOf(lockHolder) + ' to hand the object over',
						action: () => requestControl(uuid)
					}
				]
			: []),
		// 38 NOTES-38 #5 (user): Properties is the FIRST action. 15-O: an explicit way in — a
		// plain click only selects now, so this and a double-click are how the panel opens when
		// it is not pinned
		{
			label: 'Properties',
			icon: 'sliders-horizontal',
			tooltip: 'Open the properties panel (double-click does this too)',
			// 15-G audit: during a multi-select, selectObject(uuid) would COLLAPSE the set to the
			// clicked object — re-apply the set instead so the panel opens on what the header says
			action: () => (multi ? applySelectionSet(targets, true) : selectObject(uuid, true))
		},
		// play-start-choice: a start point (an object marked as one) plays one round from itself, on this device only
		...(!multi && isStartPointObject(object)
			? [
					{
						label: 'Play from this start',
						icon: 'play',
						tooltip: 'One Play from this start point, on this screen; leaving Play brings this view back',
						action: () => void import('./playHere').then((m) => m.playFromStart(object))
					}
				]
			: []),
		// 15-G audit: renaming is inherently single-target (one name field)
		...(multi
			? []
			: [
					{
						label: 'Rename',
						icon: 'pencil',
						disabled: locked,
						tooltip: lockedTooltip,
						action: () => renamingObject.set(uuid)
					}
				]),
		{
			label: 'Duplicate' + suffix,
			icon: 'copy',
			hint: 'Ctrl+D',
			action: () => (multi ? duplicateSelection() : duplicateObject(uuid))
		},
		{
			label: 'Delete' + suffix,
			icon: 'trash-2',
			hint: 'Del',
			danger: true,
			disabled: locked,
			tooltip: locked ? lockedTooltip : 'A group asks first',
			// when the clicked object is part of the selection, delete the whole set;
			// otherwise select just this one first so the delete acts on it
			action: () => {
				if (!multi) selectObject(uuid);
				requestDeleteSelection();
			}
		}
	];

	/** @type {any[]} 36 U9: a placeholder whose piece is late or failed — retry its file, or swap the piece */
	const loading =
		loadingStub && !multi
			? [
					{ section: 'Loading' },
					{
						label: 'Retry loading',
						icon: 'refresh-cw',
						tooltip: "Fetch this piece's file again. Every copy of the same piece comes back with it",
						action: () => import('./packRefs').then((m) => m.retryPlaceholder(object))
					},
					{
						label: 'Replace model…',
						icon: 'folder-input',
						tooltip: 'Put a different pack item or library model here, keeping the position, rotation and scale',
						action: () => import('./replaceModel').then((m) => m.openReplaceModel(uuid))
					}
				]
			: [];

	/** @type {any[]} look at it, point at it, tell people about it */
	const view = [
		{ label: 'Focus camera' + suffix, icon: 'focus', hint: 'F', action: () => focusObject(multi ? undefined : uuid) },
		// 16-P5: camera objects get their two headline actions right here (the rest live in
		// Properties ▸ Camera)
		...(!multi && object?.userData?.camera
			? [
					{
						label: 'Preview camera',
						icon: 'camera',
						tooltip: 'Render the scene through this camera (exit from the banner)',
						action: () => import('./cameraPreview').then((m) => m.startCameraPreview(uuid))
					},
					{
						label: 'Film with this camera',
						icon: 'video',
						tooltip: 'Film mode: the phone (or mouse) moves this camera; record shots into the Timeline',
						action: () => import('./film/filmState').then((m) => m.openFilm(uuid))
					},
					{
						label: 'Set from current view',
						icon: 'focus',
						disabled: locked,
						tooltip: locked ? lockedTooltip : 'Move this camera to where you are looking from',
						action: () => import('./cameraObjects').then((m) => m.setCameraFromView(uuid))
					}
				]
			: []),
		{
			label: multi ? 'Ping selection' + suffix : 'Ping this object',
			icon: 'radar',
			tooltip: 'Everyone sees a pulse here (Ctrl+Alt+click pings anywhere)',
			action: () => (multi ? pingObjects(targets) : point ? pingObjectAt(uuid, point) : pingObject(uuid))
		},
		// 15-G audit: a note pins to ONE point on ONE object. The ViewportMenu path passes the
		// sticky primary (not necessarily what is under the cursor), so during a multi-select
		// this would anchor somewhere the user did not point.
		...(multi
			? []
			: [
					{
						label: 'Add note',
						icon: 'sticky-note',
						tooltip: 'Pin a synced note exactly where you pointed',
						action: () => addAnnotation(uuid, point)
					}
				]),
		// 102 M3: a decal projected onto the surface right-clicked (the viewport path only: the
		// list and the Selected submenu have no point to put it at)
		...(multi || !point || !opts.normal || !opts.hitUuid || object?.userData?.decal
			? []
			: [
					{
						label: 'Add decal here',
						icon: 'sticker',
						tooltip: 'Project an image onto this surface (pick the image in Properties)',
						action: () => addDecalAt(/** @type {string} */ (opts.hitUuid), /** @type {number[]} */ (point), /** @type {number[]} */ (opts.normal))
					}
				])
	];

	/** @type {any[]} structure + the editing modes */
	const edit = [
		...(multi
			? [
					{
						label: 'Group selection' + suffix,
						icon: 'group',
						tooltip: 'Move the selected objects into one new group',
						action: () => groupSelection()
					},
					// 51 E5: many copies of one object on a terrain become instances of its scatter
					{
						label: 'Make scatter' + suffix,
						icon: 'tool:scatter',
						tooltip: 'Turn copies of one object standing on a Terrain into scatter instances (one undo turns them back)',
						action: () => import('./scatterConvert').then((m) => m.objectsToScatter(selection))
					}
				]
			: []),
		// Ungroup is single-target (the clicked object); during a multi-select the header says
		// "N objects selected", so acting on one of them would mislead
		...(isGroup && !multi
			? [
					{
						label: 'Ungroup',
						icon: 'ungroup',
						disabled: locked,
						tooltip: locked ? lockedTooltip : 'Move the children out, then remove the empty group',
						action: () => ungroupObject(uuid)
					}
				]
			: []),
		// 15-B8: Edit mesh / Sculpt are SINGLE-object modes — with a set selected they'd silently
		// act on the last-picked object only (the ViewportMenu path passes the sticky primary),
		// so hide them rather than mislead.
		// 48 B2: a measurement is points, not a mesh — Tab (and this row) edits them
		...(multi || !object?.userData?.measure?.points
			? []
			: [
					{
						label: 'Edit measurement',
						icon: 'ruler',
						hint: 'Tab',
						disabled: locked,
						tooltip: locked ? lockedTooltip : 'Pick up a point and place it again (it snaps), or add points; Tab finishes',
						action: () => import('./measure').then((m) => m.editMeasurement(uuid))
					}
				]),
		...(multi || object?.userData?.measure?.points
			? []
			: [
					{
						label: 'Edit mesh',
						icon: 'pen-tool',
						hint: 'Tab',
						disabled: locked || !object?.geometry?.attributes?.position,
						tooltip: locked ? lockedTooltip : 'Drag vertex handles; Esc to finish',
						action: () => enterEditMode(uuid)
					}
				]),
		// 57.3: a spline carries its authoring record, so it gets its OWN editor (control-point +
		// radius handles) instead of the raw vertex tools
		...(multi || !object?.userData?.spline?.points?.length
			? []
			: [
					{
						label: 'Edit spline',
						icon: 'spline',
						disabled: locked,
						tooltip: locked ? lockedTooltip : 'Move control points, set thickness, insert or delete points',
						action: () => import('./splineEdit').then((m) => m.enterSplineEdit(uuid))
					},
					// 21-C3: FLATTEN is two operations, not one. Once a scene holds a spline AND some
					// ground, "flatten" is ambiguous, and the two readings are genuinely different
					// jobs: cut a bed for the path, or lay the path over ground you want left exactly
					// as it is. So it is a CATEGORY, and each side names which of the two things moves.
					//
					// Neither lists its targets by NAME: you click the partner in the viewport (the
					// snapAnchorPicking shape), because the thing you mean is under the cursor and a
					// ring of ten terrain tiles makes a list of names useless.
					{
						label: 'Flatten',
						icon: 'mountain',
						children: [
							{
								label: 'Terrain to this spline…',
								icon: 'mountain',
								disabled: locked,
								tooltip: locked
									? lockedTooltip
									: 'Then click a terrain: levels a strip under this spline, blended into the slope either side',
								action: () => import('./flattenActions').then((m) => m.startFlattenPick('carve', uuid))
							},
							{
								label: 'This spline onto a surface…',
								icon: 'spline',
								disabled: locked,
								tooltip: locked
									? lockedTooltip
									: 'Then click an object: drops every control point onto it, so the spline comes to rest on the surface and the surface is untouched',
								action: () => import('./flattenActions').then((m) => m.startFlattenPick('drape', uuid))
							}
						]
					}
				]),
		// 64 D1/D3: vector shapes — booleans across the set (the FIRST picked is the subject),
		// outline / inset / outset / edit points on one, SVG export of every shape in the set
		...vectorMenuRows(object, targets, multi, locked, lockedTooltip),
		// T-2: brush sculpting — Terrain keeps its column brush; any other mesh gets the
		// normal-brush MESH sculpt (same toolbar + replication)
		...(multi
			? []
			: object?.userData?.terrain
				? [
						{
							label: 'Sculpt terrain',
							icon: 'brush',
							disabled: locked,
							tooltip: locked ? lockedTooltip : 'Brush raise/lower/smooth/flatten, paint layers and scatter models. Drag on the terrain',
							action: () => import('./terrainSculpt').then((m) => m.enterSculpt(uuid))
						}
					]
				: object?.geometry?.attributes?.position
					? [
							{
								label: 'Sculpt mesh',
								icon: 'brush',
								disabled: locked,
								tooltip: locked ? lockedTooltip : 'Brush raise/lower/smooth/flatten along the surface normals',
								action: () => import('./terrainSculpt').then((m) => m.enterSculpt(uuid))
							}
						]
					: []),
		// SH5: the Shader editor is scoped by the SELECTION, so this entry makes the object current
		// and shows the tab. Single-object for the same reason Edit mesh is — with a set selected
		// the editor scopes to the SCENE-wide graph, which is a different thing from "this
		// object's material" and would silently be the wrong target.
		...(multi
			? []
			: [
					{
						label: 'Edit shader',
						icon: 'sparkles',
						// 105-slot-shaders: a slot list takes a shader too (the editor opens on the active slot)
						disabled: locked || !object?.material,
						tooltip: locked
							? lockedTooltip
							: Array.isArray(object?.material)
								? 'Author a material slot (or all of them) as a node graph'
								: 'Author this material as a node graph',
						action: () => {
							selectObject(uuid, false);
							import('./shaderGraph').then((m) => m.openShaderEditor());
						}
					}
				])
	];

	/** @type {any[]} Transform ▸ — where it sits and what it turns about */
	const transform = [
		{
			// 47 M2: one undo for the whole set (it was one per object), lowest first so a stack settles
			label: 'Drop to ground' + suffix,
			icon: 'arrow-down-to-line',
			disabled: locked,
			tooltip: locked ? lockedTooltip : 'Rest on the surface below, or on the ground (one undo)',
			action: () => dropSelection({ uuids: targets })
		},
		// 47 M2: Align (the selection's bounds, or the ACTIVE object) and Distribute (3+)
		...(multi
			? [
					{ label: 'Align', icon: 'align-start-vertical', children: alignRows(targets, 'selection', locked) },
					{ label: 'Align to active', icon: 'align-center-vertical', children: alignRows(targets, 'active', locked) },
					...(targets.length >= 3
						? [
								{
									label: 'Distribute',
									icon: 'align-horizontal-space-around',
									children: ['x', 'y', 'z'].flatMap((axis) =>
										/** @type {const} */ (['centers', 'gaps']).map((mode) => ({
											label: `${axis.toUpperCase()} even ${mode === 'gaps' ? 'gaps' : 'centres'}`,
											disabled: locked,
											tooltip: mode === 'gaps' ? 'Equal space between neighbours; the outer two stay (one undo)' : 'Evenly spaced centres; the outer two stay (one undo)',
											action: () => distributeSelection(/** @type {'x'|'y'|'z'} */ (axis), mode, { uuids: targets })
										}))
									)
								}
							]
						: [])
				]
			: []),
		// 24-E3: a group made by /group or drag-to-group sits at the world centre, so a typed
		// rotation turned it about (0,0,0); its origin is one right-click away
		...(isGroup && !multi
			? [
					{
						label: 'Origin',
						icon: 'crosshair',
						children: [
							{
								label: 'Centre of children',
								tooltip: "Put the group's origin at the centre of what it contains",
								disabled: locked,
								action: () => {
									if (originPreset(uuid, 'children') === null) return;
									reseatPivot();
								}
							},
							{
								label: 'World zero',
								tooltip: "Put the group's origin at the world origin",
								disabled: locked,
								action: () => {
									originPreset(uuid, 'world');
									reseatPivot();
								}
							},
							{
								label: 'Reset origin',
								disabled: locked,
								action: () => {
									resetOrigin(uuid);
									reseatPivot();
								}
							}
						]
					}
				]
			: []),
		// 24-E3: the pivot point of a SET (the Inspector's dropdown, here as a submenu)
		...(multi
			? [
					{
						label: 'Pivot point',
						icon: 'crosshair',
						children: [
							{ label: 'Median point', checked: get(pivotMode) === 'median', action: () => pivotMode.set('median') },
							{ label: 'Active object', checked: get(pivotMode) === 'active', action: () => pivotMode.set('active') },
							{
								label: 'Parent origin',
								checked: get(pivotMode) === 'parent',
								disabled: !pivotParentAvailable(),
								tooltip: pivotParentAvailable()
									? "Rotate and scale about the common parent's origin"
									: 'The selected objects do not share a parent',
								action: () => pivotMode.set('parent')
							},
							{ label: 'Individual origins', checked: get(pivotMode) === 'individual', action: () => pivotMode.set('individual') }
						]
					}
				]
			: []),
		// 1.99.1: the gizmo menu's controls, the same list (its 'Object ›' is this menu; Drop to ground is the first row above)
		{ section: ' ' },
		...gizmoControlRows({ drop: false })
	];

	/** @type {any[]} Mesh ▸ — operations that rebuild geometry */
	/** @type {any[]} 59 T1/T2: this object's MODEL — swapped from a file, or taken out to a tool and back.
	 * Inside Mesh ▸ beside "Restore original model": the top level has a row budget (38 NOTES-38 #22). */
	const model =
		!multi && !loadingStub && isReplaceableModel(object)
			? [
					{
						label: 'Replace model…',
						icon: 'folder-input',
						disabled: locked,
						tooltip: locked
							? lockedTooltip
							: 'Pick a model file. The object keeps its place, name, links, flows, physics and behaviours (one undo)',
						action: () => import('./modelReplace').then((m) => m.pickReplacementFile(uuid))
					},
					{
						label: 'Edit in Blender…',
						icon: 'external-link',
						tooltip: 'Download it as a .glb for Blender (or any glTF tool); drop the exported file back to update it',
						action: () => import('./editInBlender').then((m) => m.editInBlender(uuid))
					}
				]
			: [];

	const mesh = [
		// 15-G: bake a group / a set of meshes down to ONE mesh (materials kept as slots,
		// originals deleted, one undo step)
		...(multi || isGroup
			? [
					{
						label: 'Convert to mesh' + suffix,
						icon: 'combine',
						disabled: locked,
						tooltip: locked ? lockedTooltip : 'Merge into a single mesh. Every material is kept as a slot',
						action: () => convertToMesh(targets)
					}
				]
			: []),
		// B10 (36-mesh-ops): CSG booleans on exactly TWO meshes — the FIRST-clicked one takes the
		// result (the hinge rule's order), the second is the cutter
		...(targets.length === 2 &&
		targets.every((u) => !!group?.getObjectByProperty('uuid', u)?.geometry?.attributes?.position)
			? [
					{
						label: 'Boolean',
						icon: 'combine',
						disabled: locked,
						tooltip: locked ? lockedTooltip : 'Combine the two meshes into the first one',
						children: [
							...[
								['union', 'Union', 'Merge both into one solid'],
								['subtract', 'Subtract', 'Cut the second out of the first'],
								['intersect', 'Intersect', 'Keep only where they overlap']
							].map(([op, label, tooltip]) => ({
								label,
								tooltip: tooltip + '. The second object is removed (Ctrl+Z brings both back)',
								action: () =>
									import('./meshBoolean').then((m) => m.booleanObjects(targets[0], targets[1], /** @type {any} */ (op)))
							})),
							{
								label: 'Subtract, keep the cutter',
								tooltip: 'Cut the second out of the first and leave the second where it is',
								action: () =>
									import('./meshBoolean').then((m) =>
										m.booleanObjects(targets[0], targets[1], 'subtract', { keepCutter: true })
									)
							}
						]
					}
				]
			: []),
		// 26-F: a REDUCED import can go back to its original for the rest of the session — the
		// report toast offers it once, and a way back that expires with a toast is not a way back.
		// Only where the original file is actually held (the machine that did the import); a peer
		// sees the stamp and the reason, never a button that cannot work.
		...(!multi && object?.userData?.reduced
			? [
					{
						label: 'Restore original model',
						icon: 'history',
						disabled: locked || !hasOriginal(uuid),
						tooltip: locked
							? lockedTooltip
							: hasOriginal(uuid)
								? 'Put back the full ' +
									Number(object.userData.reduced.trianglesBefore).toLocaleString('en-US') +
									'-triangle model it was reduced from (undoable)'
								: 'The original file is held only by whoever imported it, and only until they reload',
						action: () => import('./fileHandler.svelte').then((m) => m.restoreOriginalImport(uuid))
					}
				]
			: [])
	];
	// …and only where Mesh ▸ is there anyway (an imported model is a Group, which has Convert to
	// mesh): a lone primitive would gain a top-level row past the budget, so it gets both rows from
	// Properties ▸ Model (and the drop onto it) instead
	if (mesh.length || isGroup) mesh.unshift(...model);
	// 102 M1: Simplify — fewer triangles, attributes kept, one undo step — inside Mesh ▸ wherever
	// Mesh ▸ is there anyway (an imported model, a group, a reduced import). A lone primitive gets
	// no Mesh ▸ for it (the top-level row budget, NOTES-38 #22): Ctrl+Alt+D and the palette reach
	// it, and the action asks to bake it first. Why something cannot be simplified is said when picked.
	if (!multi && !loadingStub && (mesh.length || isGroup) && hasMesh(object))
		mesh.push(/** @type {any} */ ({
			label: 'Simplify…',
			icon: 'shrink',
			disabled: locked,
			tooltip: locked ? lockedTooltip : 'Fewer triangles, same look. Pick a percentage or a count, preview, apply (Ctrl+Alt+D)',
			action: () => import('./meshSimplifyAction').then((m) => m.openSimplify(uuid))
		}));


	/** @type {any[]} Physics & effects ▸ — joints, particles, the object's flow, Use as scatter source */
	const behaviour = [
		// P-B: joints — attach exactly TWO objects (weld holds the pose, a hinge spins about the
		// FIRST-clicked object's chosen local axis, anchored at the second object's origin);
		// Detach appears when any joint touches this
		...(targets.length === 2 || jointsFor(targets).length
			? [
					{
						label: 'Physics',
						icon: 'tool:physics',
						children: [
							...(targets.length === 2
								? [
										{
											label: 'Weld together',
											icon: 'tool:joint-weld',
											tooltip: 'Fixed joint. They move as one during simulations',
											action: () => createJoint('fixed', targets[0], targets[1])
										},
										...['x', 'y', 'z'].map((axis) => ({
											label: `Hinge (${axis.toUpperCase()} axis)`,
											icon: 'tool:joint-hinge',
											tooltip:
												'Revolute joint about the first object’s local ' + axis.toUpperCase() + ' axis, anchored at the second object',
											action: () => createJoint('revolute', targets[0], targets[1], /** @type {'x'|'y'|'z'} */ (axis))
										})),
										// 102b: rapier's ball, slider, spring and rope joints (tune them in Properties ▸ Physics ▸ Joints)
										{
											label: 'Ball joint',
											icon: 'tool:joint-ball',
											tooltip: 'Ball and socket. The second object swings and twists freely about its own origin',
											action: () => createJoint('spherical', targets[0], targets[1])
										},
										{
											label: 'Slider',
											icon: 'tool:joint-slider',
											tooltip: 'The second object moves only along one of the first object’s local axes (a piston, a drawer)',
											children: ['x', 'y', 'z'].map((axis) => ({
												label: `${axis.toUpperCase()} axis`,
												tooltip: 'Slide along the first object’s local ' + axis.toUpperCase() + ' axis; set limits in Properties',
												action: () => createJoint('prismatic', targets[0], targets[1], /** @type {'x'|'y'|'z'} */ (axis))
											}))
										},
										{
											label: 'Spring',
											icon: 'tool:joint-spring',
											tooltip: 'Pulls the two origins back to the distance they have now. Tune stiffness in Properties',
											action: () => createJoint('spring', targets[0], targets[1])
										},
										{
											label: 'Rope',
											icon: 'tool:joint-rope',
											tooltip: 'The two origins can get no further apart than they are now, and come closer freely',
											action: () => createJoint('rope', targets[0], targets[1])
										}
									]
								: []),
							...(jointsFor(targets).length
								? [
										{
											label: `Detach joints (${jointsFor(targets).length})`,
											danger: true,
											action: () => detachJoints(targets)
										}
									]
								: [])
						]
					}
				]
			: []),
		// PFX-A: particle emitters — add a preset / burst / remove, set-aware
		{
			label: 'Effects',
			icon: 'sparkles',
			children: [
				...PARTICLE_PRESETS.map((preset) => ({
					label: preset.name + suffix,
					tooltip: 'Attach a ' + preset.name + ' particle emitter (tweak it in Properties)',
					action: forEach((u) => addParticlesPreset(u, preset.key))
				})),
				...(targets.some((u) => group?.getObjectByProperty('uuid', u)?.userData?.particles?.mode === 'burst')
					? [
							{
								label: 'Burst now' + suffix,
								tooltip: 'Fire the burst emitters. Every peer sees it',
								action: forEach((u) => burstObjectParticles(u))
							}
						]
					: []),
				...(targets.some((u) => group?.getObjectByProperty('uuid', u)?.userData?.particles)
					? [
							{
								label: 'Remove particles' + suffix,
								danger: true,
								action: forEach((u) => removeObjectParticles(u))
							}
						]
					: [])
			]
		},
		// 21-G1: the Game submenu is gone from here (the collectible recipe lives in its module's
		// manager toolbox now) — this project is not only for games.
		{ section: ' ' },
		{
			label: (muted ? 'Enable flow effects' : 'Disable flow effects') + suffix,
			icon: 'workflow',
			action: forEach((u) =>
				mutedFlowObjects.update((list) => (list.includes(u) ? list.filter((entry) => entry !== u) : [...list, u]))
			)
		},
		// 15-G audit: one embed carries ONE object's declared sockets — single-target
		...(multi
			? []
			: [
					{
						// H5: embed this object's flow into the SCENE graph as an Object Flow node.
						// fix-batch-2 (C2): no flow yet = create one (seeded Input/Output) and embed it,
						// one undo step; a peer's object is theirs to change
						label: 'Add flow to Scene graph',
						icon: 'git-branch-plus',
						disabled: locked,
						tooltip: locked ? lockedTooltip : 'Embed this object’s flow as a node with its declared inputs/outputs. Creates the flow if it has none',
						action: () =>
							Promise.all([import('./flowGraphs'), import('../stores/appStore'), import('./objectActions')]).then(
								([flowGraphs, appStore, objectActions]) => {
									const result = flowGraphs.addFlowToSceneGraph(uuid, object?.name || object?.type);
									if (result === 'already') {
										appStore.showToast('This flow is already embedded in the Scene graph');
										return;
									}
									appStore.showToast(
										result === 'created' ? 'Flow created and added to the Scene graph' : 'Object Flow node added to the Scene graph',
										[
											{
												label: 'Open flow',
												action: () => {
													objectActions.selectObject(uuid);
													appStore.flowGraphClose.set(false);
												}
											}
										]
									);
								}
							)
					}
				]),
		// 102b-flows row 2: one flow for many objects — paste the clicked object's flow onto the rest of the
		// selection (plain copies), or push an edited one back out to every object that got a copy
		...(multi && flowNodeCount(uuid)
			? [
					{
						label: 'Give this flow to the selection (' + (targets.length - 1) + ')',
						icon: 'copy',
						disabled: locked,
						tooltip: locked ? lockedTooltip : 'Copy this flow onto the other selected objects (one undo)',
						action: () => import('./flowGive.js').then((m) => m.giveFlow(uuid, targets))
					}
				]
			: []),
		...(!multi && flowFamilySize(object, uuid) > 1
			? [
					{
						label: 'Update all copies from this one (' + (flowFamilySize(object, uuid) - 1) + ')',
						icon: 'refresh-cw',
						disabled: locked,
						tooltip: locked ? lockedTooltip : 'Copy this flow onto every object that was given it (one undo)',
						action: () => import('./flowGive.js').then((m) => m.updateFlowFamily(uuid))
					}
				]
			: []),
		// 51 E1: this object's look becomes what the Scatter brush paints (a pristine kit piece as its pack item);
		// one level down (51-int: the top level holds at 16 rows, the context-menu-redesign lock)
		...(multi || object?.userData?.terrain || !hasMesh(object)
			? []
			: [
					{
						label: 'Use as scatter source',
						icon: 'boxes',
						tooltip: 'Scatter this model with a terrain\u2019s Scatter brush. Its look only (model + materials), not its logic',
						action: () => import('./scatterSources').then((m) => m.useAsScatterSource(uuid))
					}
				]),
		// 61-nav (G10): "Make this an enemy…" (the navigation module's sheet; offered — and installed
		// on demand — whether or not the module is here yet) + any other module object action
		...(multi || !object || locked || object?.userData?.terrain ? [] : objectActionRows(uuid))
	];

	// 57: a RIGGED model (bones captured at registration) gets Character ▸ — its clips and its skeleton
	const rigged = !multi && !!object && restRowsOf(uuid).length > 0;
	/** @type {any[]} */
	const character = rigged
		? [
				{
					label: 'Apply clip…',
					icon: 'person-standing',
					tooltip: 'Play a clip from another model or the built-in motions on this character (fitted to its skeleton)',
					action: () => openApplyClip({ targets: [uuid] })
				},
				{
					label: 'Skeleton…',
					icon: 'bone',
					tooltip: 'The humanoid map, the bones (rename, move, add, delete, mirror) and the skin weights',
					action: () => openSkeleton(uuid)
				},
				// the bones the four-leg landmarks make: this animal can take the clips made from its own skeleton
				...(['FToeL', 'HToeR', 'Neck2'].every((n) => restRowsOf(uuid).some((r) => r.name === n))
					? [
							{
								label: 'Make four-legged clips',
								icon: 'person-standing',
								disabled: locked,
								tooltip: locked ? lockedTooltip : 'Idle, walk, trot, gallop, sit and howl, made from this animal\u2019s own skeleton and played by how fast it moves (one undo)',
								children: [
									{ label: 'Pick by its body', icon: 'sparkles', disabled: locked, tooltip: 'A short face and a long tail move like a cat, any other animal like a wolf', action: () => makeCreatureClips(uuid) },
									{ label: 'Moves like a wolf or dog', icon: 'footprints', disabled: locked, action: () => makeCreatureClips(uuid, 'wolf') },
									{ label: 'Moves like a cat', icon: 'footprints', disabled: locked, action: () => makeCreatureClips(uuid, 'cat') }
								]
							}
						]
					: [])
			]
		: [];

	/** @type {any[]} the submenus: rare or specialist work, one level down */
	const more = [
		...(character.length ? [{ label: 'Character', icon: 'person-standing', children: character }] : []),
		{ label: 'Transform', icon: 'move-3d', children: transform },
		...(mesh.length ? [{ label: 'Mesh', icon: 'box', children: mesh }] : []),
		{ label: 'Physics & effects', icon: 'atom', children: behaviour },
		// roadmap 112: a start point is made here (players start on it by the scene's start rule) and given a team
		...(!multi ? [{ label: 'Start point', icon: 'flag', children: startPointRows(object, locked) }] : []),
		// 37 R4 (1.26): a placed prefab copy's "Prefab: <name> ▸" sits beside Save as… ▸
		...(multi ? [] : prefabInstanceMenu(object, group)),
		// 57 M9: a model that rides its bytes (a rig, an animated import) downloads WITH its clips
		...(targets.some((t) => hasAnimatedImport(t))
			? [
					{
						label: 'Download…' + suffix,
						icon: 'arrow-down-to-line',
						tooltip: 'Download the model with the clips you pick: one GLB, model + .tpanim clips, or the model only. Or one clip as .tpanim / .vrma / .bvh',
						action: () => openDownload(targets.filter((t) => hasAnimatedImport(t)))
					}
				]
			: []),
		{
			// R22 round 11 (user): "I would like to be able to save prefabs as they are now with
			// right click 'Save as...'". The single "Save as prefab" row became a submenu whose
			// FIRST entry is that same act — the formats are rendered from $lib/saveAs's catalog,
			// so a format cannot exist in the code and not in the menu, and each row's tooltip says
			// what its format keeps AND what it drops.
			label: 'Save as…' + suffix,
			icon: 'package',
			tooltip: 'Store this in your Library, or write it straight out as a file',
			children: SAVE_AS_FORMATS.map((format) => ({
				label: format.label,
				tooltip: format.tooltip,
				icon: format.kind === 'download' ? 'arrow-down-to-line' : format.kind === 'export3d' ? (format.ext === 'usdz' ? 'smartphone' : 'box') : 'package',
				action: () =>
					void saveSelectionAs(format.id, targets, multi ? undefined : object?.name || object?.type || undefined)
			}))
		}
	];

	// 2.0: 'Edit & add' folds the editing entry points and the pin-something rows into one submenu (full names kept, so search still finds each)
	const EDIT_ADD = ['Edit mesh', 'Edit shader', 'Edit spline', 'Sculpt terrain', 'Sculpt mesh', 'Add note', 'Add decal here'];
	const editAddRows = [...edit, ...primary, ...view].filter((it) => EDIT_ADD.includes(it.label)).sort((p, q) => EDIT_ADD.indexOf(p.label) - EDIT_ADD.indexOf(q.label));
	const editAddAt = editAddRows.findIndex((it) => it.label === 'Add note' || it.label === 'Add decal here');
	if (editAddRows.length) more.unshift({ label: 'Edit & add', icon: 'pen-tool', children: editAddAt > 0 ? [...editAddRows.slice(0, editAddAt), { section: ' ' }, ...editAddRows.slice(editAddAt)] : editAddRows });
	const out = (/** @type {any[]} */ g) => g.filter((it) => !EDIT_ADD.includes(it.label));
	const groups = [loading, out(primary), out(view), out(edit), more].filter((g) => g.length);
	return [
		{
			header: {
				title: multi ? targets.length + ' objects selected' : object?.name || object?.type || 'Object',
				badge: multi ? 'set' : object?.type,
				locked: locked ? nameOf(lockHolder) : null
			}
		},
		...groups.flatMap((g, i) => (i ? [{ section: ' ' }, ...g] : g))
	];
}

/**
 * Every ACTION row of a menu built by `buildObjectMenuItems`, submenus walked depth-first, in
 * the order they render — the "is it still reachable" read the suites and the VR/mobile mirrors
 * use now that rare items live one level down (38 NOTES-38 #22). Each row gets a `path`
 * (its parents' labels) so a caller can say where it lives.
 * @param {any[]} items @param {string[]} [path] @returns {any[]}
 */
export function flattenMenuItems(items, path = []) {
	/** @type {any[]} */
	const out = [];
	for (const item of items ?? []) {
		if (!item || item.header || item.section !== undefined) continue;
		if (item.children) out.push(...flattenMenuItems(item.children, [...path, item.label]));
		else out.push({ ...item, path });
	}
	return out;
}

/**
 * The first row (action OR submenu) labelled `label` anywhere in the menu, depth-first —
 * `flattenMenuItems`'s twin for a caller that wants a SUBMENU (Boolean ▸, Origin ▸) by name.
 * @param {any[]} items @param {string | ((label: string) => boolean)} label @returns {any}
 */
export function findMenuItem(items, label) {
	const hit = typeof label === 'function' ? label : (/** @type {string} */ l) => l === label;
	for (const item of items ?? []) {
		if (!item || item.header || item.section !== undefined) continue;
		if (typeof item.label === 'string' && hit(item.label)) return item;
		if (item.children) {
			const inner = findMenuItem(item.children, label);
			if (inner) return inner;
		}
	}
	return undefined;
}

/** 102b-flows: how many nodes an object's own flow has (0 = none) @param {string} uuid */
function flowNodeCount(uuid) {
	return graphOf(uuid)?.nodes?.length ?? 0;
}

/** 102b-flows: the size of the flow family `object` belongs to (itself + every object given its flow) @param {any} object @param {string} uuid */
function flowFamilySize(object, uuid) {
	const group = /** @type {any} */ (get(objectsGroup));
	const from = object?.userData?.flowFrom;
	const root = typeof from === 'string' && from && group?.getObjectByProperty?.('uuid', from) ? from : uuid;
	let n = 0;
	group?.traverse?.((/** @type {any} */ o) => {
		if (o !== group && (o.uuid === root || o.userData?.flowFrom === root)) n++;
	});
	return n;
}

/**
 * roadmap 112: the "Start point" rows of one object: make it one / remove it, and whose start it is. Three rows
 * however many teams: Any team, Team (a submenu of all MAX_TEAMS, the current one noted beside it), Remove.
 * @param {any} object @param {boolean} locked @returns {any[]}
 */
export function startPointRows(object, locked) {
	const mark = normalizeStartMark(object?.userData?.spawnPoint);
	/** @param {any} next */
	const write = (next) => () => void setStartMark(object.uuid, next);
	const why = locked ? 'Someone else holds this object' : undefined;
	if (!mark)
		return [{ label: 'Make start point', icon: 'flag', disabled: locked, tooltip: why ?? 'Players start here in Play. With several start points the scene\'s start rule deals them out.', action: write(true) }];
	const order = mark.order != null ? { order: mark.order } : {};
	return [
		{ label: 'Any team', checked: !mark.team, disabled: locked, tooltip: why, action: write({ ...order }) },
		{
			label: 'Team',
			icon: 'users',
			checked: !!mark.team,
			note: mark.team ? String(mark.team) : undefined,
			tooltip: why ?? 'Under the team start rule only this team starts here',
			children: Array.from({ length: MAX_TEAMS }, (_, i) => ({
				label: 'Team ' + (i + 1),
				checked: mark.team === i + 1,
				disabled: locked,
				tooltip: why ?? 'Under the team start rule only team ' + (i + 1) + ' starts here',
				action: write({ team: i + 1, ...order })
			}))
		},
		{ label: 'Remove start point', icon: 'x', disabled: locked, tooltip: why, action: write(null) }
	];
}
