<script>
	import { ownMenu } from '$lib/ui/ownMenu.js';
	import { onLayoutRestore, storedPanelLayout } from '$lib/uiLayoutsCore';
	import { feelSnap } from '$lib/uiHaptics'; // 103 (H13): snapping touch feedback
	// Animation window: a keyframe animator for the selected object. DOCKED mode is a
	// Flow-family tab in the bottom dock; UNDOCKED mode is a floating, resizable
	// window. Left = the object's clips (the ones it was imported with, then the
	// authored ones) and the active clip's tracks; centre = the TIMELINE, either a
	// dope sheet of every track or a value graph of the selected one; right = the
	// selected key and the easing that leaves it.
	//
	// The centre used to be a single fixed 200px easing square, which could only
	// describe one from->to segment. Keys made that a real timeline (17-E A3): drag
	// keys in time (and value, in the graph), double-click to insert, Del to remove.
	// Every gesture is wrapped in beginAnimGesture/endAnimGesture so a drag is ONE
	// undo entry and ONE broadcast instead of dozens.
	import { get } from 'svelte/store';
	import { untrack } from 'svelte';
	import { selectedObject, objectsGroup, sceneRevision } from '../../stores/sceneStore';
	import { normalizeLattice, latticeRowChannels } from '$lib/lattice/latticeCore.js'; // 111 deform-motion
	import { latticeEditing } from '$lib/lattice/latticeEdit.js';
	import { animationClose } from '../../stores/appStore.js';
	import {
		animations, playback, playheads, CHANNELS, EASINGS, STEPPED, channelLabel, isRotChannel,
		activeClip, clipList, addTrack, removeTrack, updateTrack, updateAnim, retimeClip,
		addKey, updateKey, removeKey, moveKeys, sampleTrack, channelValue, channelApplies, isMaterialChannel,
		copyKeys, pasteKeys, duplicateKeys, mirrorKeys, clipboardSize, clipboardInfo,
		createClip, renameClip, duplicateClip, deleteClip, setActiveClip, keyTimes,
		beginAnimGesture, endAnimGesture, play, pause, stop, resetPreview, scrub, setSpeed, setRange,
		PRESETS, applyPreset, autoKeyFor, setAutoKey, rememberAutoKeyReference, captureAutoKey,
		bakeAnimations,
		addMarker, updateMarker, removeMarker
	} from '$lib/animationPreview';
	import { showToast, openSceneSection, animationRevealClips } from '../../stores/appStore.js';
	import { explorerItems as styleLibrary } from '$lib/explorer';
	// 110: the Library's .json files a clip can wear as its style sheet
	const styleFiles = $derived(/** @type {any[]} */ ($styleLibrary).filter((it) => /\.json$/i.test(String(it?.name ?? ''))).map((it) => String(it.name)).sort());
	/** wear a style sheet (a Library .json by name) or take it off (null): the AI's own key_object path, one undo step @param {string} uuid @param {string | undefined} clip @param {string | null} name */
	async function wearClipStyle(uuid, clip, name) {
		const { runTimelineTool } = await import('$lib/ai/timelineRun.js');
		const r = /** @type {any} */ (await runTimelineTool('key_object', { object: uuid, ...(clip ? { clip } : {}), keys: [], style: name }));
		if (r?.error) showToast(r.error);
		else if (r?.style?.notes?.length) showToast('Style: ' + r.style.notes.slice(0, 2).join('; '));
	}
	import { showOnionSkin, setOnionSkin } from '$lib/onionSkin';
	// the clips a model was IMPORTED with are a different system (replicated,
	// posed from the synced clock) — the window used to ignore them entirely, so
	// a rigged model showed "no movements yet" and its own animations were
	// reachable only from the Inspector.
	import { animatedObjects, setAnimationState, clipInfo, behaviorOf, restRowsOf } from '$lib/animatedImports';
	import { openApplyClip } from '$lib/characterUi.js';
	import { parseNodeChannel } from '$lib/nodeChannel.js'; // 108 clip-keys
	import ClipToolsPanel from './ClipToolsPanel.svelte'; // 57 M3/M8
	import Icon from '../ui/Icon.svelte';
	import HeadDockPop from '../ui/HeadDockPop.svelte'; // uir-polish G2/G3
	import PaneHandle from '../ui/PaneHandle.svelte'; // showhide-v8: the one pane-handle pattern
	// 80a-fix4-ui O2: the panes' elements (an open pane's handle is not drawn; its menu moves to the pane's top band)
	let listEl = $state(/** @type {HTMLElement | null} */ (null));
	let keyEl = $state(/** @type {HTMLElement | null} */ (null));
	import { readPanelOpen, writePanelOpen } from '$lib/ui/handheldPanels.js';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import ContextMenu from '../ContextMenu.svelte';
	import DockTabs from '../DockTabs.svelte';
	import WindowChrome from '../ui/WindowChrome.svelte';
	import ScrollStrip from '../ui/ScrollStrip.svelte';
	import { fullName } from '$lib/ui/fullName.js';
	import Segmented from '../ui/Segmented.svelte';
	import { createGesture } from '$lib/modalGrab';
	// W5: the BINDING for this pane's grab key lives in the shortcut registry (an
	// `external` row), so Settings can move it; the key itself is answered here.
	import { comboOf, bindingOf } from '$lib/shortcuts';
	import { keyOf } from '$lib/keyOf';
	import { dragWindow } from '$lib/dragWindow';
	import DragRow from '../ui/DragRow.svelte';
	import { focusStack } from '$lib/windowFocus';
	import { tabbable, resizeGroup, tabGroups } from '$lib/windowTabs';
	import { clampWinSize, clampResize, anchorOf } from '$lib/windowSize';
	import { setDockOccupant, dockHeight, visibleDockKey, dockShownKeys, dockPaneOf, dockMinimized, activateDock, dockModeArm, forgetDockTab } from '$lib/bottomDock';
	import { bottomDockable } from '$lib/bottomDockDrop';
	import { safeStorage } from '$lib/safeStorage';

	// live-follow the primary selection (keeps a truthy [] before the first select)
	const target = $derived($selectedObject && $selectedObject.uuid ? $selectedObject : null);
	// 57 M12: the MODEL a selected part belongs to (its top-level object), or null for a top-level object
	const partOf = $derived.by(() => {
		let o = target;
		if (!o || !o.parent || o.parent === $objectsGroup) return null;
		while (o.parent && o.parent !== $objectsGroup) o = o.parent;
		return o.parent === $objectsGroup ? o : null;
	});
	// the ACTIVE clip of the object's set, normalized (a v1 save migrates on read)
	const anim = $derived.by(() => {
		$animations; // the store is the dependency; activeClip reads it with get()
		return target ? activeClip(target.uuid) : null;
	});
	const tracks = $derived(anim?.tracks ?? []);
	// 108 clip-keys: the active clip holds keys on the model's joints / parts (Edit as keys made it, or it will)
	const nodeKeyed = $derived(tracks.some((t) => !!parseNodeChannel(t.channel)));
	let savingKeys = $state(false);
	const authoredClips = $derived.by(() => {
		$animations;
		return target ? clipList(target.uuid) : [];
	});

	let selId = $state(/** @type {string|null} */ (null));
	const selTrack = $derived(tracks.find((t) => t.id === selId) ?? tracks[0] ?? null);
	let newChannel = $state('pos.y');
	// only offer channels the object actually HAS — a light intensity track on a box,
	// or a metalness track on a material without one, would never animate anything
	// 111 deform-motion: + a row per saved form and X / Y / Z rows for the picked and the moved control points
	// (sceneRevision: a form saved or a point moved since)
	const latticeRows = $derived.by(() => {
		$sceneRevision;
		const ed = $latticeEditing;
		const lat = target?.userData?.lattice ? normalizeLattice(target.userData.lattice) : null;
		return lat ? latticeRowChannels(lat, ed && ed.uuid === target?.uuid ? ed.index : -1) : [];
	});
	const addableChannels = $derived(target ? [...CHANNELS.filter((c) => channelApplies(target, c)), ...latticeRows] : CHANNELS);
	/** a track's own channel stays in its picker when the object no longer offers it as a row */
	const channelChoices = $derived(selTrack && !CHANNELS.includes(selTrack.channel) && !latticeRows.includes(selTrack.channel) ? [...CHANNELS, ...latticeRows, selTrack.channel] : [...CHANNELS, ...latticeRows]);
	/** the selected keys as [trackId, index] pairs — shift-click adds to it, and a
	 *  drag moves every one of them by the same delta */
	let selKeys = $state(/** @type {[string, number][]} */ ([]));
	/** the single selected key, when there is exactly one (the fields on the right) */
	const selKey = $derived(selKeys.length === 1 ? selKeys[0] : null);
	const selKeyObj = $derived.by(() => {
		const sel = selKey;
		if (!sel) return null;
		const track = tracks.find((t) => t.id === sel[0]);
		return track?.keys[sel[1]] ?? null;
	});
	const isKeySelected = (/** @type {string} */ trackId, /** @type {number} */ index) =>
		selKeys.some(([id, i]) => id === trackId && i === index);
	/** the easing being edited: the selected key's, else the first key's */
	const easeKey = $derived(selKeyObj ?? selTrack?.keys?.[0] ?? null);
	const segEase = $derived(easeKey?.ease ?? EASINGS.linear);
	/** the index of the key whose outgoing segment BOTH easing editors act on —
	 * the numeric pad on the right and F4's tangent handles on the curve */
	const easeIndex = $derived(selKey && selKeyObj ? selKey[1] : 0);
	let view = $state(/** @type {'sheet'|'graph'} */ ('sheet'));
	/** 'off' | 'frame' | a step in seconds as a string */
	let snapMode = $state(
		typeof localStorage !== 'undefined' ? (safeStorage.getItem('animationSnap') ?? 'frame') : 'frame'
	);
	let renaming = $state(/** @type {string|null} */ (null));
	// how tall the clip list is allowed to be, dragged by the divider under it
	let clipsH = $state(
		typeof localStorage !== 'undefined' ? parseInt(safeStorage.getItem('animationClipsH') ?? '96') || 96 : 96
	);
	let clipsResizing = $state(false);
	/** the sidebar's own height, measured — the resize ceiling comes from it */
	let sideH = $state(0);
	// How tall the clip list may get. The old cap was a flat 360px with no relation to
	// the pane, so on a short dock the grip was pushed clean off the bottom of the
	// window and there was no way back. The ceiling is the SIDEBAR's height less the
	// room the sections below it need (the Channels header, its add row, and one row
	// to see) — which still lets the list reach the bottom of the pane, just not past
	// it. The floor stays 48 so the grip is always grabbable.
	const CLIPS_RESERVE = 104;
	const clipsMax = $derived(Math.max(48, (sideH || 320) - CLIPS_RESERVE));
	// re-clamp whenever the pane SHRINKS (dock resize, window resize, undock): a
	// height that was legal at the old size must not strand the grip off-screen
	$effect(() => {
		const max = clipsMax;
		if (clipsH > max) clipsH = max;
	});
	function startClipsResize(/** @type {any} */ e) {
		clipsResizing = true;
		e.currentTarget.setPointerCapture(e.pointerId);
		e.preventDefault();
	}
	function doClipsResize(/** @type {any} */ e) {
		if (!clipsResizing) return;
		clipsH = Math.min(Math.max(48, clipsH + e.movementY), clipsMax);
	}
	function endClipsResize(/** @type {any} */ e) {
		if (!clipsResizing) return;
		clipsResizing = false;
		e.currentTarget.releasePointerCapture?.(e.pointerId);
		safeStorage.setItem('animationClipsH', String(clipsH));
	}

	// imported clips for the selected object (empty for anything not imported
	// with animation). clipInfo reads the live mixer, so it needs the store as a
	// dependency to re-run when an import registers or is dropped.
	const clipState = $derived(target ? ($animatedObjects[target.uuid] ?? null) : null);
	const clips = $derived.by(() => {
		$animatedObjects;
		return target ? clipInfo(target.uuid) : [];
	});
	// 33 P2: a FUNCTIONAL item (a door, a lid) has no transport: its clip buttons PREVIEW
	// locally (never sent, never saved, back to rest at the end) — it plays for real only
	// on its trigger, in Interact or Play
	const behavior = $derived.by(() => {
		$animatedObjects;
		return target ? behaviorOf(target.uuid) : null;
	});

	// transport is per object now (N objects can play at once); the playhead time
	// comes from the per-frame `playheads` store, the transport state does not.
	const pb = $derived(target ? ($playback[target.uuid] ?? null) : null);
	const isPlaying = $derived(!!pb?.playing);
	const curTime = $derived(target ? ($playheads[target.uuid] ?? pb?.pausedAt ?? 0) : 0);
	const duration = $derived(anim?.duration ?? 2);
	const speed = $derived(pb?.speed ?? 1);
	// A/B window: part of the transport, so both peers loop the same seconds
	const rangeIn = $derived(Math.min(Math.max(pb?.rangeIn ?? 0, 0), duration));
	const rangeOut = $derived(Math.min(pb?.rangeOut ?? duration, duration));
	const ranged = $derived(rangeIn > 1e-6 || rangeOut < duration - 1e-6);

	// VIEW window (zoom + pan). Local, and shared by every channel: the sheet and
	// the graph are one time axis, which is the whole point of a dope sheet — a
	// per-channel zoom would stop the rows lining up.
	let viewStart = $state(0);
	let viewEnd = $state(2);
	$effect(() => {
		// follow the clip when it changes length, unless the user has zoomed in
		const d = duration;
		untrack(() => {
			if (viewEnd <= viewStart || viewEnd > d + 1e-6 || (viewStart === 0 && Math.abs(viewEnd - 2) < 1e-9)) {
				viewStart = 0;
				viewEnd = d;
			}
		});
	});
	const viewSpan = $derived(Math.max(viewEnd - viewStart, 0.05));
	/** @param {number} factor @param {number} [around] the time to keep under the cursor */
	function zoomView(factor, around) {
		const centre = around ?? (viewStart + viewEnd) / 2;
		const span = Math.min(Math.max(viewSpan * factor, 0.1), duration);
		let from = centre - (centre - viewStart) * (span / viewSpan);
		from = Math.min(Math.max(from, 0), Math.max(0, duration - span));
		viewStart = from;
		viewEnd = Math.min(from + span, duration);
	}
	function fitView() {
		viewStart = 0;
		viewEnd = duration;
	}
	/**
	 * The WHEEL ZOOMS about the cursor — up zooms in, down zooms out — because that
	 * is what the wheel does over a timeline everywhere else, and it is the gesture
	 * reached for most. Shift+wheel pans, as do right- and middle-drag.
	 */
	function onPlotWheel(/** @type {WheelEvent} */ e) {
		if (!plotEl) return;
		e.preventDefault();
		const r = plotEl.getBoundingClientRect();
		const at = xt(e.clientX - r.left);
		const away = e.deltaY !== 0 ? e.deltaY : e.deltaX;
		if (e.shiftKey) {
			const span = viewSpan;
			const step = away * 0.0015 * span;
			const from = Math.min(Math.max(viewStart + step, 0), Math.max(0, duration - span));
			viewStart = from;
			viewEnd = Math.min(from + span, duration);
			return;
		}
		zoomView(away < 0 ? 1 / 1.2 : 1.2, at);
	}
	// auto-key is armed for ONE object at a time (the one you are posing)
	const recording = $derived(!!target && $autoKeyFor === target.uuid);

	// docked vs floating (starts docked, undockable)
	// 70 W2: `popped` = this instance lives in a pop-out window ($lib/windows/panelHost mounts it there)
	let { popped = false } = $props();
	let docked = $state(true);
	// 18-B: floating-window size limits, shared with the clamp helpers
	const WIN_MIN = { minW: 360, minH: 260 };
	const WIN_DEFAULT = { w: 660, h: 460 };
	let winW = $state(660);
	let winH = $state(460);
	if (typeof localStorage !== 'undefined') {
		docked = safeStorage.getItem('animationDocked') !== 'false';
		// 18-B: a size saved on a bigger screen must not come back oversized.
		// Fitted before the assignment so nothing reads $state during init.
		const savedWin = clampWinSize(
			parseInt(safeStorage.getItem('animationWinW') ?? '660') || 660,
			parseInt(safeStorage.getItem('animationWinH') ?? '460') || 460,
			WIN_MIN
		);
		winW = savedWin.w;
		winH = savedWin.h;
	}
	// 37 R14: a named workspace layout was applied — re-read the mode + floating size
	// this panel read ONCE above (it stays mounted while closed, so nothing else would)
	// 70 W2: a popped-out instance renders its floating layout inside its window, never docked
	// svelte-ignore state_referenced_locally
	if (popped) docked = false;
	$effect(() =>
		popped ? undefined : onLayoutRestore(() => {
			const stored = storedPanelLayout(safeStorage.getItem, 'animation', 660, 460);
			docked = !!(stored.docked);
			const fit = clampWinSize(stored.w, stored.h, WIN_MIN);
			winW = fit.w;
			winH = fit.h;
		})
	);

	function setDocked(/** @type {boolean} */ v) {
		docked = v;
		safeStorage.setItem('animationDocked', String(v));
		if (v) activateDock('animation');
		else forgetDockTab('animation'); // an undock gives up its slot, so re-docking is a fresh add at the end of the strip
	}

	// W5: consume the shared dock-mode arm — the tab strip's right-click menu asks
	// through it (the Explorer has had this exact effect since 4b). `docked` is read
	// from localStorage ONCE at mount, so writing that flag from outside is inert;
	// `setDocked` owns the mode and is what has to run. Cleared as it is acted on.
	$effect(() => {
		if (popped) return; // 70 W2: the main window's instance answers the arm
		const arm = $dockModeArm;
		if (!arm || arm.key !== 'animation') return;
		dockModeArm.set(null);
		untrack(() => {
			if (arm.docked !== docked) setDocked(arm.docked);
			animationClose.set(false);
		});
	});

	// tab-grouped windows share one size: show the group's rect so a resize on any
	// member updates every tab, not just the active one.
	const myGroup = $derived($tabGroups.find((g) => g.members.includes('animation')) ?? null);
	const effW = $derived(myGroup ? myGroup.rect.width : winW);
	const effH = $derived(myGroup ? myGroup.rect.height : winH);
	$effect(() => {
		if (popped) return; // 70 W2: a popped panel is no dock tab
		setDockOccupant('animation', !$animationClose && docked, $dockHeight);
		return () => setDockOccupant('animation', false);
	});
	// W2: a MINIMIZED dock renders nothing while every tab stays open (the occupant
	// report above is untouched, so the strip comes back with its tabs intact)
	const dockVisible = $derived($dockShownKeys.includes('animation'));

	// Switching objects LEAVES the previous one where it was: its playhead, its
	// pose and its clip all stay put (they live per uuid in `playback`), so coming
	// back finds the frame you were working on instead of a rewound clip. That was
	// a real complaint — the old code stopped any non-playing preview here, which
	// restored the base pose and threw the time away. ⏹ is how you rewind, and a
	// serializer never sees the previewed pose (parkAuthoredAtBase).
	let prevUuid = /** @type {string|null} */ (null);
	$effect(() => {
		const t = target?.uuid ?? null;
		untrack(() => {
			if (t === prevUuid) return;
			const prev = prevUuid;
			prevUuid = t;
			selKeys = [];
			// auto-key is armed for ONE object; selecting another disarms it rather
			// than silently recording the next thing you drag
			if (prev && prev !== t && get(autoKeyFor) === prev) setAutoKey(null);
		});
	});

	function add() {
		if (!target) return;
		selId = addTrack(target.uuid, newChannel, target);
		selKeys = [];
		// ...and SHOW it. The new track has a value at the playhead already, but
		// nothing re-posed the object, so the pane sat there looking inert until the
		// user nudged the playhead — reported as "I have to click the frame again".
		scrub(target.uuid, curTime);
	}
	function togglePlay() {
		if (!target) return;
		if (isPlaying) pause(target.uuid);
		else play(target.uuid, undefined, { from: Math.max(0, curTime - rangeIn), reverse: false });
	}
	/** Play backwards from where the playhead stands — and PAUSE on a second press,
	 * so a reverse run can be stopped on an exact frame. The button keeps its own
	 * look (a rewind glyph, lit while it is the thing playing): only the forward
	 * button doubles as the play/pause face, and swapping this one's icon too would
	 * leave no way to tell which direction is armed. */
	function playBack() {
		if (!target) return;
		if (isPlaying && pb?.reverse) {
			pause(target.uuid);
			return;
		}
		play(target.uuid, undefined, { from: Math.max(0, rangeOut - curTime), reverse: true });
	}
	/** Step to the previous / next key time. In GRAPH view that means the keys of
	 *  the channel on screen — stepping through every channel's keys while looking at
	 *  one curve lands the playhead where nothing visible happens. */
	function stepKey(/** @type {number} */ dir) {
		if (!target) return;
		const own = view === 'graph' && selTrack ? selTrack.keys.map((k) => k.t) : keyTimes(target.uuid);
		const stops = [...new Set([...own, 0, duration])].sort((a, b) => a - b);
		const here = curTime;
		const next =
			dir < 0
				? [...stops].reverse().find((t) => t < here - 1e-4)
				: stops.find((t) => t > here + 1e-4);
		scrub(target.uuid, next ?? (dir < 0 ? 0 : duration));
	}

	const isRot = (/** @type {string} */ ch) => isRotChannel(ch);
	/** value as the user reads it (degrees for rotation) @param {number|undefined} v */
	function dispVal(v, /** @type {string} */ channel) {
		const n = v ?? 0;
		return isRot(channel) ? Math.round((n * 180) / Math.PI * 100) / 100 : Math.round(n * 1000) / 1000;
	}
	/** the reverse, for typed input @param {number} n */
	function storeVal(n, /** @type {string} */ channel) {
		return isRot(channel) ? (n * Math.PI) / 180 : n;
	}
	function setKeyVal(/** @type {number} */ index, /** @type {string} */ raw) {
		const n = parseFloat(raw);
		if (Number.isNaN(n) || !target || !selTrack) return;
		updateKey(target.uuid, selTrack.id, index, { v: storeVal(n, selTrack.channel) });
	}
	function setKeyTime(/** @type {number} */ index, /** @type {string} */ raw) {
		const n = parseFloat(raw);
		if (Number.isNaN(n) || !target || !selTrack) return;
		updateKey(target.uuid, selTrack.id, index, { t: Math.max(0, n) });
	}

	// --- timeline geometry -------------------------------------------------------
	// x is clip SECONDS across the plot; the dope sheet stacks one row per track and
	// the graph plots the selected track's values.
	let plotW = $state(420);
	let plotVH = $state(220);
	const PAD_X = 10;
	const RULER_H = 16;
	const ROW_H = 22;
	// F5: the marker band. A thin strip between the ruler and the plot, present ONLY
	// while the clip has markers — so a clip without them lays out exactly as before
	// and nothing that measures the first track row moves. Everything below the ruler
	// is positioned from TOP_H rather than RULER_H for that reason.
	const clipMarkers = $derived(anim?.markers ?? []);
	const MARK_H = $derived(clipMarkers.length ? 12 : 0);
	const TOP_H = $derived(RULER_H + MARK_H);
	// The graph FILLS the pane instead of sitting at a fixed height: a short dock
	// clipped the curve and grew a scrollbar, and a tall one wasted the room. There
	// is nothing below the curve to reveal, so scrolling was never the answer.
	const GRAPH_H = $derived(Math.max(80, plotVH - TOP_H - 22));
	// plotW is the container's clientWidth, which INCLUDES its 8px padding either
	// side, so sizing the svg from it overflowed the content box by 12px — no visible
	// bar (overflow-x is hidden) but a scrollable width all the same
	const plotAvail = $derived(Math.max(80, plotW - 16));
	// 78-fix-547: the side panes' arrow handles (showhide-v8, PaneHandle) hang over the plot's two edges and take no
	// margin, so the TIME AXIS starts and ends clear of them: with the clip fitted, its first and last keys sat under
	// the handles and a press on either key toggled the pane instead (and the left edge, the plot's own click-to-focus
	// spot, did the same). PAD_L / PAD_R = the handle's hit width past the plot's 8 px padding + a key's half + 2.
	// The phone-narrow (compact) body has no handles and keeps PAD_X.
	const edgeCoarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
	const PAD_EDGE = Math.max(PAD_X, (edgeCoarse ? 44 : 24) - 8 + (edgeCoarse ? 14 : 6) + 2);
	const PAD_L = $derived.by(() => (compact ? PAD_X : PAD_EDGE));
	const PAD_R = $derived.by(() => (compact ? PAD_X : PAD_EDGE));
	const innerW = $derived(Math.max(60, plotAvail - PAD_L - PAD_R));
	const sheetH = $derived(TOP_H + Math.max(1, tracks.length) * ROW_H + 6);
	const plotH = $derived(view === 'graph' ? TOP_H + GRAPH_H + 6 : sheetH);
	// x maps the VISIBLE window, so zooming and panning move every channel together
	const tx = (/** @type {number} */ t) => PAD_L + ((t - viewStart) / viewSpan) * innerW;
	const xt = (/** @type {number} */ x) => viewStart + ((x - PAD_L) / innerW) * viewSpan;
	const rowY = (/** @type {number} */ i) => TOP_H + i * ROW_H + ROW_H / 2;

	// Value range of the selected track, for the graph's y axis. FROZEN while a key
	// is dragged: the range is derived from the keys, so letting it breathe under
	// the cursor moved the value->pixel mapping with the value, and the key barely
	// followed the pointer at all (it looked like the y axis was locked).
	let frozenRange = $state(/** @type {{lo: number, hi: number}|null} */ (null));
	const range = $derived.by(() => {
		if (frozenRange) return frozenRange;
		const keys = selTrack?.keys ?? [];
		if (!keys.length) return { lo: 0, hi: 1 };
		let lo = Infinity;
		let hi = -Infinity;
		for (const k of keys) {
			lo = Math.min(lo, k.v);
			hi = Math.max(hi, k.v);
		}
		if (hi - lo < 1e-6) {
			lo -= 0.5;
			hi += 0.5;
		}
		const pad = (hi - lo) * 0.15;
		return { lo: lo - pad, hi: hi + pad };
	});
	const vy = (/** @type {number} */ v) =>
		TOP_H + GRAPH_H - ((v - range.lo) / (range.hi - range.lo)) * GRAPH_H;
	const yv = (/** @type {number} */ y) =>
		range.lo + ((TOP_H + GRAPH_H - y) / GRAPH_H) * (range.hi - range.lo);

	// --- F4: the tangent handles ON the curve ------------------------------------
	// `ease` already shapes the segment that FOLLOWS each key as a cubic bezier in
	// the segment's own unit square, and the 132px pad on the right edits exactly
	// that. This is the same numbers dragged in place: control point 1 sits at
	// (t0 + dt*x1, v0 + dv*y1) and control point 2 the same way from the far end,
	// which is where the curve's slope out of one key and into the next comes from.
	//
	// Only for the key whose easing is being EDITED (`easeIndex`), so both editors
	// always show one segment, and only when a NEXT key exists — the last key opens
	// no segment. A stepped channel has no curve at all.
	const tangents = $derived.by(() => {
		if (view !== 'graph' || !selTrack || STEPPED.has(selTrack.channel)) return null;
		const a = selTrack.keys[easeIndex];
		const b = selTrack.keys[easeIndex + 1];
		if (!a || !b) return null;
		const dt = b.t - a.t;
		const dv = b.v - a.v;
		const e = a.ease ?? EASINGS.linear;
		return {
			dt,
			dv,
			// a FLAT segment cannot express its y control spatially (dv is 0, so every
			// y maps to the same pixel) — the pad stays the way in for those
			flat: Math.abs(dv) < 1e-9,
			p1: { x: tx(a.t + dt * e[0]), y: vy(a.v + dv * e[1]) },
			p2: { x: tx(a.t + dt * e[2]), y: vy(a.v + dv * e[3]) },
			from: { x: tx(a.t), y: vy(a.v) },
			to: { x: tx(b.t), y: vy(b.v) }
		};
	});

	// --- marquee selection: box + lasso over the keys -----------------------------
	// The same pair the UV editor offers, over the same free gesture: a LEFT drag on
	// the plot BODY did nothing before (only the ruler scrubbed), so neither tool has
	// to take a gesture away from anything.
	//
	// A key's hit point is wherever it is DRAWN — (t, row) in the sheet and (t, value)
	// in the graph — so the test is done in plot pixels rather than in clip seconds.
	// That is what makes one implementation cover both views, and it means the tools
	// select exactly what the eye picks out, including under zoom and pan.
	/** @type {'box'|'lasso'} */
	let marqMode = $state(
		typeof localStorage !== 'undefined' && safeStorage.getItem('animationMarquee') === 'lasso'
			? 'lasso'
			: 'box'
	);
	/** live rectangle while box-selecting, in plot px */
	let marq = $state(/** @type {{x0: number, y0: number, x1: number, y1: number}|null} */ (null));
	/** live path while lasso-selecting, in plot px */
	let lasso = $state(/** @type {number[][]} */ ([]));
	/** the selection the gesture started from (Shift adds to it) — never rendered */
	let marqBase = /** @type {[string, number][]} */ ([]);
	/** $state, not a plain let: the markup gates the live shape on it */
	let marqMoved = $state(false);

	function setMarqMode(/** @type {'box'|'lasso'} */ mode) {
		marqMode = mode;
		try {
			safeStorage.setItem('animationMarquee', mode);
		} catch {}
	}

	/** every key drawn inside the live shape, as [trackId, index] pairs */
	function keysInShape() {
		/** @type {[string, number][]} */
		const hits = [];
		// the graph plots ONE track, so only its keys are on screen to be caught
		const rows = view === 'graph' ? (selTrack ? [selTrack] : []) : tracks;
		const box = marq
			? {
					lo: Math.min(marq.x0, marq.x1),
					hi: Math.max(marq.x0, marq.x1),
					top: Math.min(marq.y0, marq.y1),
					bottom: Math.max(marq.y0, marq.y1)
				}
			: null;
		rows.forEach((track, row) => {
			const y = view === 'graph' ? null : rowY(row);
			track.keys.forEach((key, index) => {
				const px = tx(key.t);
				const py = y ?? vy(key.v);
				const inside = box
					? px >= box.lo && px <= box.hi && py >= box.top && py <= box.bottom
					: pointInLasso(px, py);
				if (inside) hits.push([track.id, index]);
			});
		});
		return hits;
	}

	/** even-odd point-in-polygon, the uvEditor test in plot px @param {number} x @param {number} y */
	function pointInLasso(x, y) {
		if (lasso.length < 3) return false;
		let inside = false;
		for (let i = 0, j = lasso.length - 1; i < lasso.length; j = i++) {
			const [xi, yi] = lasso[i];
			const [xj, yj] = lasso[j];
			if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
		}
		return inside;
	}

	/** Fold the shape's hits into the selection, live, so it fills in as you draw. */
	function applyMarquee() {
		const hits = keysInShape();
		if (!marqBase.length) {
			selKeys = hits;
		} else {
			const merged = [...marqBase];
			for (const [id, i] of hits) {
				if (!merged.some(([mid, mi]) => mid === id && mi === i)) merged.push([id, i]);
			}
			selKeys = merged;
		}
		if (hits[0]) selId = hits[0][0];
	}

	function marqueeMove(/** @type {PointerEvent} */ e) {
		if (!plotEl) return;
		const r = plotEl.getBoundingClientRect();
		const x = e.clientX - r.left;
		const y = e.clientY - r.top;
		if (!marqMoved && Math.abs(x - (marq?.x0 ?? lasso[0]?.[0] ?? x)) < 3 && Math.abs(y - (marq?.y0 ?? lasso[0]?.[1] ?? y)) < 3) return;
		marqMoved = true;
		if (marq) marq = { ...marq, x1: x, y1: y };
		else {
			// thin the path: sub-pixel samples add nothing but work (the UV editor rule)
			const last = lasso[lasso.length - 1];
			if (!last || Math.abs(last[0] - x) > 1.5 || Math.abs(last[1] - y) > 1.5) lasso = [...lasso, [x, y]];
		}
		applyMarquee();
	}

	// The key selection is COMPONENT state, so a check has no store to read it from.
	// Opt-in debug hook, the __cameraPreviewDebug precedent — it also means a suite
	// compares the COMPONENT's view of the selection with what it drew.
	$effect(() => {
		/** @type {any} */ (window).__animationDebug = {
			selKeys: () => selKeys.map(([id, i]) => id + ':' + i),
			marqueeMode: () => marqMode,
			markerCount: () => clipMarkers.length,
			// W5: the armed transform is component state too, and the G row is the one
			// thing about it a check has no store for
			xform: () => xform
		};
		return () => delete /** @type {any} */ (window).__animationDebug;
	});

	function marqueeUp() {
		// A press that never TRAVELLED deliberately leaves the selection alone, unlike
		// the UV editor's click-to-deselect. A body press is how the plot takes the
		// keyboard back — after picking "Select every key" from the menu, say — and
		// clearing there would throw away the selection you just made. Esc is the
		// documented way to drop it.
		if (marqMoved) applyMarquee();
		marq = null;
		lasso = [];
		marqMoved = false;
		marqBase = [];
		window.removeEventListener('pointermove', marqueeMove);
		window.removeEventListener('pointerup', marqueeUp);
	}

	// --- F5: the marker band -----------------------------------------------------
	/** index of the marker being dragged along the band, -1 = none */
	let markDrag = $state(-1);
	/** index of the marker being renamed inline, -1 = none */
	let markEdit = $state(-1);

	function markerDown(/** @type {number} */ index, /** @type {PointerEvent} */ e) {
		if (!target) return;
		if (e.button === 2) return; // the menu opens on contextmenu, like a key
		e.preventDefault();
		e.stopPropagation(); // the band sits over the ruler's scrub area
		markDrag = index;
		beginAnimGesture(target.uuid, 'Move marker');
		window.addEventListener('pointermove', markerMove);
		window.addEventListener('pointerup', markerUp);
	}
	function markerMove(/** @type {PointerEvent} */ e) {
		if (markDrag < 0 || !target || !plotEl) return;
		const r = plotEl.getBoundingClientRect();
		const t = Math.max(0, Math.min(duration, snapT(xt(e.clientX - r.left))));
		// markers re-SORT on every write, so follow the moving one by identity
		const moving = clipMarkers[markDrag];
		if (!moving) return;
		updateMarker(target.uuid, markDrag, { t });
		const next = (anim?.markers ?? []).findIndex((m) => m.name === moving.name);
		if (next >= 0) markDrag = next;
	}
	function markerUp() {
		if (markDrag < 0) return;
		markDrag = -1;
		endAnimGesture();
		window.removeEventListener('pointermove', markerMove);
		window.removeEventListener('pointerup', markerUp);
	}

	/** Drop a marker at the playhead — the ＋ menu and the plot menu both land here */
	function dropMarker() {
		if (!target) return;
		addMarker(target.uuid, snapT(curTime));
		showToast('Marker added at ' + snapT(curTime).toFixed(2) + 's');
	}

	function markerContext(/** @type {number} */ index, /** @type {MouseEvent} */ e) {
		if (!target) return;
		e.preventDefault();
		e.stopPropagation();
		const uuid = target.uuid;
		const marker = clipMarkers[index];
		if (!marker) return;
		menu = {
			x: e.clientX,
			y: e.clientY,
			items: [
				{ header: marker.name },
				{ label: 'Rename', action: () => (markEdit = index) },
				{
					label: 'Move to the playhead',
					tooltip: 'Put it at ' + snapT(curTime).toFixed(2) + 's',
					action: () => updateMarker(uuid, index, { t: snapT(curTime) })
				},
				{
					label: 'Go to it',
					tooltip: marker.t.toFixed(2) + 's',
					action: () => scrub(uuid, marker.t)
				},
				{ label: 'Delete marker', danger: true, action: () => removeMarker(uuid, index) }
			]
		};
	}

	/** which tangent is being dragged on the plot: 0 = P1, 1 = P2, -1 = none */
	let tanDrag = $state(-1);
	function tangentDown(/** @type {number} */ idx, /** @type {PointerEvent} */ e) {
		if (!target || !selTrack || !tangents) return;
		// LEFT button only, the same guard keyDown carries. Swallowing a right-click
		// here would start an easing gesture AND eat the plot's context menu, since
		// the menu opens from the plot's own handler further up.
		if (e.button !== 0) return;
		if (grab.isModal()) return; // a modal grab owns the pointer
		e.preventDefault();
		e.stopPropagation(); // never let the plot read this as a key drag or a pan
		tanDrag = idx;
		beginAnimGesture(target.uuid, 'Easing');
		window.addEventListener('pointermove', tangentMove);
		window.addEventListener('pointerup', tangentUp);
	}
	function tangentMove(/** @type {PointerEvent} */ e) {
		if (tanDrag < 0 || !target || !selTrack || !plotEl) return;
		const a = selTrack.keys[easeIndex];
		const b = selTrack.keys[easeIndex + 1];
		if (!a || !b) return;
		const r = plotEl.getBoundingClientRect();
		const dt = b.t - a.t;
		const dv = b.v - a.v;
		// x is the segment PARAMETER and is clamped to [0,1] — a control point
		// outside its own segment is not a curve. y is deliberately free: overshoot
		// is legitimate and is exactly what makes a bounce readable.
		const x = dt > 1e-9 ? Math.min(1, Math.max(0, (xt(e.clientX - r.left) - a.t) / dt)) : 0;
		const ease = [...(a.ease ?? EASINGS.linear)];
		if (tanDrag === 0) ease[0] = x;
		else ease[2] = x;
		if (Math.abs(dv) > 1e-9) {
			const y = (yv(e.clientY - r.top) - a.v) / dv;
			if (tanDrag === 0) ease[1] = y;
			else ease[3] = y;
		}
		updateKey(target.uuid, selTrack.id, easeIndex, { ease });
	}
	function tangentUp() {
		if (tanDrag < 0) return;
		tanDrag = -1;
		endAnimGesture();
		window.removeEventListener('pointermove', tangentMove);
		window.removeEventListener('pointerup', tangentUp);
	}

	/** the curve of the selected track, sampled through the real evaluator */
	const curve = $derived.by(() => {
		if (view !== 'graph' || !selTrack) return '';
		const steps = 96;
		let d = '';
		for (let i = 0; i <= steps; i++) {
			const t = viewStart + (i / steps) * viewSpan;
			const v = sampleTrack(selTrack, t);
			if (v === null) continue;
			d += (d ? ' L ' : 'M ') + tx(t).toFixed(2) + ' ' + vy(v).toFixed(2);
		}
		return d;
	});

	/** tick times for the visible window, at a sensible step for its span */
	const ticks = $derived.by(() => {
		const raw = viewSpan / 8;
		const step = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60].find((s) => s >= raw) ?? 60;
		const out = [];
		for (let t = Math.ceil(viewStart / step) * step; t <= viewEnd + 1e-6; t += step) {
			out.push(Math.round(t * 1e4) / 1e4);
		}
		return out;
	});

	// FRAMES. An animator thinks in frames, so the arrows step in them and snapping
	// lands on them. The rate belongs to the CLIP — it is what that clip's key times
	// MEAN, and one object can hold a 24fps swing beside a 60fps flourish — with a
	// LOCAL default for clips that never set one (`animationFps` in localStorage).
	const DEFAULT_FPS = (() => {
		const raw = typeof localStorage !== 'undefined' ? Number(safeStorage.getItem('animationFps')) : NaN;
		return Number.isFinite(raw) && raw >= 1 && raw <= 240 ? raw : 30;
	})();
	const FPS = $derived(anim?.fps ?? DEFAULT_FPS);
	const frame = $derived(1 / FPS);

	/** @param {number} t */
	function snapT(t) {
		if (snapMode === 'frame') return Math.round(t * FPS) / FPS;
		if (snapMode === 'off') return Math.round(t * 1000) / 1000;
		return Math.round(t / Number(snapMode)) * Number(snapMode);
	}

	/** which transform the selection is under: 1 = move, 2 = scale (mesh tools use
	 *  1/2/3 the same way, so the digits mean "pick a tool" everywhere) */
	let xform = $state(/** @type {'move'|'scale'} */ ('move'));

	// --- moving keys -------------------------------------------------------------
	// Three ways in, one engine:
	//   * left drag  — press a key and pull (shift-click first to take several);
	//   * RIGHT click — a modal GRAB: the selection follows the pointer with no
	//     button held, until a click or Enter commits it and Escape puts it back;
	//   * the number fields on the right, for an exact value.
	// Every one of them moves the WHOLE selection by the same delta and writes it
	// through `moveKeys`, so a drag across two channels is one store write, one
	// broadcast and (through the gesture) one undo entry.
	//
	// The confirm/cancel machinery itself lives in `$lib/modalGrab` — the UV editor
	// transforms a selected set of 2D points the same way, and two copies of "snapshot,
	// re-apply the total, commit or revert once" is exactly how the two editors would
	// drift apart.
	let plotEl = $state(/** @type {any} */ (null));
	/** the element carrying the key handler — focused on any press in the plot */
	let plotHost = $state(/** @type {any} */ (null));
	let grabbing = $state(false);

	/** the selected keys with their CURRENT times/values, to apply a delta against */
	function keySnapshot() {
		/** @type {{trackId: string, index: number, t0: number, v0: number, stepped: boolean}[]} */
		const out = [];
		for (const [trackId, index] of selKeys) {
			const track = tracks.find((t) => t.id === trackId);
			const key = track?.keys[index];
			if (!track || !key) continue;
			out.push({ trackId, index, t0: key.t, v0: key.v, stepped: STEPPED.has(track.channel) });
		}
		return out;
	}

	/**
	 * Write the gesture's current offset onto every selected key.
	 *
	 * MOVE shifts them; SCALE stretches them about a pivot — the PLAYHEAD in time
	 * (which is what you want: park the head where the movement should stay put and
	 * pull the rest out) and the selection's own middle in value.
	 * @param {import('$lib/modalGrab').GestureContext} move
	 * @param {number} dt @param {number|null} dv
	 */
	function applyDelta(move, dt, dv) {
		if (!target || !move?.snapshot.length) return;
		const scaling = xform === 'scale';
		// a horizontal offset becomes a FACTOR when scaling; 200px doubles it
		const kt = scaling ? Math.max(0.05, 1 + dt / Math.max(viewSpan, 0.001) * 1.5) : 1;
		const kv = scaling && dv !== null ? Math.max(0.05, 1 + dv / Math.max(range.hi - range.lo, 1e-6) * 1.5) : 1;
		const pivotT = move.pivot.t;
		const pivotV = move.pivot.v;
		const moves = move.snapshot.map((/** @type {any} */ s) => {
			const t = scaling ? pivotT + (s.t0 - pivotT) * kt : s.t0 + dt;
			const value = scaling ? pivotV + (s.v0 - pivotV) * kv : s.v0 + (dv ?? 0);
			return {
				trackId: s.trackId,
				index: s.index,
				// SCALE does not snap: near the pivot a whole factor step is worth less
				// than one frame, so snapping rounded it straight back — the horizontal
				// half of the gesture looked dead while the vertical (unsnapped) worked
				t: scaling
					? Math.max(0, Math.min(duration, t))
					: snapT(Math.max(0, Math.min(duration, t))),
				...((scaling || dv !== null) && !s.stepped ? { v: value } : {})
			};
		});
		// 103 (H13): a key dragged on the snap grid feels each grid step it lands on
		if (!scaling && snapMode !== 'off' && moves.length) feelSnap(move, moves[0].t);
		// keys re-sort as they pass one another; moveKeys reports where each one
		// LANDED, which is the only reliable identity once two of them share a time
		const landed = moveKeys(target.uuid, moves);
		/** @type {[string, number][]} */
		const next = [];
		move.snapshot.forEach((/** @type {any} */ s, /** @type {number} */ i) => {
			const spot = landed[i];
			if (!spot) return;
			s.index = spot.index;
			next.push([spot.trackId, spot.index]);
		});
		if (next.length) selKeys = next;
	}

	/** the gesture's pointer offset in DATA units. The engine keeps the origin in
	 *  CLIENT coordinates; both ends convert through the same mapping, so the
	 *  difference is the same one the old rect-relative version computed.
	 *  @param {import('$lib/modalGrab').GestureContext} move */
	function deltaFrom(move) {
		if (!plotEl) return { dt: 0, dv: /** @type {number|null} */ (null) };
		const r = plotEl.getBoundingClientRect();
		const x0 = move.origin.x - r.left;
		const y0 = move.origin.y - r.top;
		const dt = xt(x0 + move.dx) - xt(x0);
		const dv = view === 'graph' ? yv(y0 + move.dy) - yv(y0) : null;
		return { dt, dv };
	}

	/** The one engine behind a drag, a modal grab and an arrow nudge (`$lib/modalGrab`). */
	const grab = createGesture({
		snapshot: keySnapshot,
		start: (ctx) => {
			if (!target) return false;
			// scale pivots: the playhead in time, the selection's middle in value.
			// Frozen here, because the value pivot is derived from the very keys the
			// gesture is about to move.
			ctx.pivot = {
				t: curTime,
				v: ctx.snapshot.reduce((/** @type {number} */ sum, /** @type {any} */ s) => sum + s.v0, 0) / ctx.snapshot.length
			};
			// hold the y axis still for the whole gesture (see `frozenRange`)
			if (view === 'graph') frozenRange = { lo: range.lo, hi: range.hi };
			beginAnimGesture(target.uuid, ctx.data?.label ?? 'Move keys');
		},
		apply: (ctx) => {
			const { dt, dv } = deltaFrom(ctx);
			applyDelta(ctx, dt, dv);
		},
		revert: (ctx) => {
			if (!target) return;
			// put every key back exactly where it was
			moveKeys(
				target.uuid,
				ctx.snapshot.map((/** @type {any} */ s) => ({ trackId: s.trackId, index: s.index, t: s.t0, v: s.v0 }))
			);
		},
		end: () => {
			frozenRange = null;
			endAnimGesture(); // one entry either way (none if nothing changed)
		},
		onActive: (on, modal) => {
			grabbing = on && modal;
		}
	});

	function beginMove(/** @type {PointerEvent|MouseEvent} */ e, /** @type {boolean} */ modal) {
		if (!target) return;
		grab.begin(e, { modal, data: { label: selKeys.length > 1 ? 'Move keys' : 'Move key' } });
	}

	/**
	 * Press on a key. LEFT selects (shift adds) and drags; MIDDLE locks the selection
	 * to the pointer (the modal grab), which leaves RIGHT free for the menu — the
	 * split you end up wanting once both exist.
	 */
	function keyDown(/** @type {PointerEvent} */ e, /** @type {string} */ trackId, /** @type {number} */ index) {
		if (!target) return;
		if (grab.isModal()) return; // a grab is running; its own handler commits
		if (e.button === 2) return; // the menu opens on contextmenu, not here
		e.preventDefault();
		e.stopPropagation();
		plotHost?.focus?.({ preventScroll: true }); // so the keyboard works
		selId = trackId;
		if (e.button === 1) {
			if (!isKeySelected(trackId, index)) selKeys = [[trackId, index]];
			beginMove(e, true);
			return;
		}
		if (e.shiftKey) {
			selKeys = isKeySelected(trackId, index)
				? selKeys.filter(([id, i]) => !(id === trackId && i === index))
				: [...selKeys, [trackId, index]];
			return; // shift is for building the set, not for dragging it
		}
		if (!isKeySelected(trackId, index)) selKeys = [[trackId, index]];
		beginMove(e, false);
	}

	/** right-click a key: its menu (and a running grab commits, so the button that
	 *  ends the gesture can be either one) */
	function keyContext(/** @type {MouseEvent} */ e, /** @type {string} */ trackId, /** @type {number} */ index) {
		if (!target) return;
		e.preventDefault();
		e.stopPropagation();
		// a finger's long press arrives while the press it began is still a (motionless)
		// drag: settle that drag and open the menu, which is what the long press asked for
		if (coarse && grab.active() && !grab.isModal()) grab.finish(true);
		else if (grab.active()) return grab.finish(true);
		selId = trackId;
		if (!isKeySelected(trackId, index)) selKeys = [[trackId, index]];
		openPlotMenu(e);
	}

	// --- scrubbing by dragging the timeline --------------------------------------
	// A click on the ruler jumped the playhead; a DRAG has to follow the pointer, so
	// you can watch the movement while you sweep through it. The Threlte canvas
	// swallows pointermove/up mid-gesture, so these live on `window` like every
	// other drag in the app.
	let scrubbing = false;
	/** the current scrub, for its touch feedback (a new object per scrub) */
	let scrubFelt = {};
	function scrubAt(/** @type {number} */ clientX) {
		if (!target || !plotEl) return;
		const r = plotEl.getBoundingClientRect();
		// the playhead lands on the snap grid too: a frame grid you can scrub off is
		// not a frame grid, and it showed times no key could ever sit on
		const t = snapT(Math.max(0, Math.min(duration, xt(clientX - r.left))));
		// 103 (H13): a scrub on the snap grid feels each step (scrubFelt is one per scrub)
		if (snapMode !== 'off') feelSnap(scrubFelt, t);
		scrub(target.uuid, t);
	}
	/**
	 * Starts a scrub when the press lands in the ruler BAND. It listens on the whole
	 * plot rather than on the ruler rect: the tick lines and their labels are drawn
	 * over that rect as SIBLINGS, so a press on a tick had nothing to bubble to and
	 * silently did nothing (found with elementFromPoint — the pixel reported a
	 * `<line>`, not the rect). Key handles stop propagation, so they still win.
	 */
	function plotDown(/** @type {PointerEvent} */ e) {
		if (!target || !plotEl) return;
		// any press in the plot gives it the keyboard, so the arrows and 1/2 work
		// without hunting for what to click first
		plotEl.parentElement?.parentElement?.focus?.({ preventScroll: true });
		const r = plotEl.getBoundingClientRect();
		// RIGHT or MIDDLE button on the plot body: a pan if the pointer travels, and
		// the context menu if it does not (the Blender split — the view is dragged far
		// more often than the menu is opened, and a menu on press would fight it)
		if (e.button === 2 || e.button === 1) {
			e.preventDefault();
			// capture the SPAN too: it is derived from the two ends we are about to
			// write, so reading it per move feeds the zoom level back into the pan
			pan = { x: e.clientX, y: e.clientY, start: viewStart, span: viewSpan, moved: false };
			window.addEventListener('pointermove', panMove);
			window.addEventListener('pointerup', panUp);
			return;
		}
		const y = e.clientY - r.top;
		if (y <= RULER_H) {
			e.preventDefault();
			scrubbing = true;
			scrubFelt = {};
			scrubAt(e.clientX);
			window.addEventListener('pointermove', rulerMove);
			window.addEventListener('pointerup', rulerUp);
			return;
		}
		if (y <= TOP_H) return; // the marker band: its flags own their own presses
		// the plot BODY: draw a marquee over the keys. Shift adds to what is already
		// selected; a press that never travels is a click on empty space, which drops
		// the selection.
		if (grab.isModal()) return; // a modal grab owns the pointer
		e.preventDefault();
		marqBase = e.shiftKey ? [...selKeys] : [];
		marqMoved = false;
		if (marqMode === 'lasso') {
			lasso = [[e.clientX - r.left, y]];
			marq = null;
		} else {
			marq = { x0: e.clientX - r.left, y0: y, x1: e.clientX - r.left, y1: y };
			lasso = [];
		}
		window.addEventListener('pointermove', marqueeMove);
		window.addEventListener('pointerup', marqueeUp);
	}

	/** @type {{x: number, y: number, start: number, span: number, moved: boolean}|null} */
	let pan = null;
	function panMove(/** @type {PointerEvent} */ e) {
		if (!pan || !plotEl) return;
		const dx = e.clientX - pan.x;
		if (!pan.moved && Math.abs(dx) < 4 && Math.abs(e.clientY - pan.y) < 4) return;
		pan.moved = true;
		const seconds = (dx / Math.max(innerW, 1)) * pan.span;
		const from = Math.min(Math.max(pan.start - seconds, 0), Math.max(0, duration - pan.span));
		viewStart = from;
		viewEnd = Math.min(from + pan.span, duration);
	}
	// --- 38 NOTES-38 #35: the editor on a PHONE ----------------------------------
	// Below 640px of its own width the three columns (channels | timeline | key) cannot sit
	// side by side — they overlapped. COMPACT shows ONE at a time behind a switch. The width
	// is the editor's own (a docked phone panel, a folded Find N6, a narrowed window), never
	// the viewport; 0 means "hidden behind another dock tab", which is not narrow.
	let bodyW = $state(0);
	const compact = $derived(bodyW > 0 && bodyW < 640);
	/**
	 * 40-int (F5 on the preview): `compact` reshapes the HEADER above the body (40 F7 puts the
	 * name on its own row), which changes the body's own size — measured with bind:clientWidth
	 * that re-size landed inside the same ResizeObserver pass ("ResizeObserver loop completed
	 * with undelivered notifications" when every docked view mounts at once on a phone). The
	 * width is read here instead and applied on the next frame, so the header's change is a
	 * new notification of the next frame (where the width is unchanged and nothing moves).
	 * @param {HTMLElement} node
	 */
	function bodyWidth(node) {
		let raf = 0;
		const ro = new ResizeObserver(() => {
			cancelAnimationFrame(raf);
			raf = requestAnimationFrame(() => {
				if (node.clientWidth !== bodyW) bodyW = node.clientWidth;
			});
		});
		ro.observe(node);
		return {
			destroy() {
				cancelAnimationFrame(raf);
				ro.disconnect();
			}
		};
	}
	/** which pane a compact editor shows @type {'list'|'plot'|'key'|'clip'} */
	let phonePane = $state('plot');
	// showhide-v8 (owner 2026-11-09): on a wider body the two side panes hide behind ARROW handles like every other
	// tabbed window (per device; a phone-narrow body keeps its pane switch, the header model)
	let listOpen = $state(readPanelOpen('animationListOpen', true));
	// 108 clip-keys: a clip just opened on a model shows the clip pane (where Edit as keys is), on a phone too —
	// this session only; the person's own open / closed choice is not rewritten
	$effect(() => {
		const at = $animationRevealClips;
		if (!at || Date.now() - at > 5000) return;
		untrack(() => {
			listOpen = true;
			phonePane = 'list';
		});
	});
	let keyOpen = $state(readPanelOpen('animationKeyOpen', true));
	// a coarse pointer (a finger) gets invisible hit areas around keys and easing handles: an
	// 8px diamond is a mouse target. Rendered only for touch, so the desktop DOM is unchanged.
	const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

	// TOUCH on the timeline: one finger keeps every desktop meaning (drag a key or a handle,
	// sweep the ruler, draw a marquee); TWO fingers pan the time axis and pinch-zoom it — a
	// touch screen has no wheel and no right/middle button. The second finger CANCELS whatever
	// the first one started (a key drag reverts, a marquee drops), the way a map does.
	/** @type {Map<number, {x: number, y: number}>} */
	const touches = new Map();
	/** @type {{d0: number, t0: number, span0: number}|null} */
	let pinch = null;
	/** the selection when the FIRST finger went down: a pinch puts it back, so zooming never
	 *  costs you the keys you had picked (the first finger may have started a marquee or
	 *  picked a key on its way down) @type {[string, number][]} */
	let touchSel = [];
	function touchDownCapture(/** @type {PointerEvent} */ e) {
		if (e.pointerType !== 'touch' || !plotEl) return;
		touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (touches.size < 2) {
			if (touches.size === 1) {
				touchSel = [...selKeys];
				window.addEventListener('pointermove', touchMove);
				window.addEventListener('pointerup', touchUp);
				window.addEventListener('pointercancel', touchUp);
			}
			return;
		}
		// the second finger: this is a view gesture, not an edit
		e.preventDefault();
		e.stopPropagation();
		if (grab.active()) grab.cancel();
		if (marq || lasso.length) {
			marq = null;
			lasso = [];
			marqMoved = false;
			window.removeEventListener('pointermove', marqueeMove);
			window.removeEventListener('pointerup', marqueeUp);
		}
		if (scrubbing) rulerUp();
		if (tanDrag >= 0) tangentUp();
		selKeys = touchSel;
		startPinch();
	}
	function startPinch() {
		if (!plotEl) return;
		const [a, b] = [...touches.values()];
		const r = plotEl.getBoundingClientRect();
		pinch = { d0: Math.max(Math.abs(a.x - b.x), 24), t0: xt((a.x + b.x) / 2 - r.left), span0: viewSpan };
	}
	function touchMove(/** @type {PointerEvent} */ e) {
		if (!touches.has(e.pointerId)) return;
		touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (!pinch || touches.size < 2 || !plotEl) return;
		const [a, b] = [...touches.values()];
		const r = plotEl.getBoundingClientRect();
		const span = Math.min(Math.max(pinch.span0 * (pinch.d0 / Math.max(Math.abs(a.x - b.x), 24)), 0.1), duration);
		// keep the time first under the fingers' midpoint under it as they move: that one
		// line is both the pan and the zoom anchor
		const mid = (a.x + b.x) / 2 - r.left;
		const from = Math.min(Math.max(pinch.t0 - ((mid - PAD_L) / innerW) * span, 0), Math.max(0, duration - span));
		viewStart = from;
		viewEnd = Math.min(from + span, duration);
	}
	function touchUp(/** @type {PointerEvent} */ e) {
		touches.delete(e.pointerId);
		if (touches.size < 2) pinch = null;
		else startPinch(); // a third finger lifted: carry on with the two left
		if (!touches.size) {
			window.removeEventListener('pointermove', touchMove);
			window.removeEventListener('pointerup', touchUp);
			window.removeEventListener('pointercancel', touchUp);
		}
	}
	/** a long press on the plot is a finger's right-click: the plot menu. The marquee the
	 *  press started is dropped first (a key's long press opens the key's own menu). */
	function plotContext(/** @type {MouseEvent} */ e) {
		e.preventDefault();
		if (!coarse || pinch) return;
		if (marq || lasso.length) marqueeUp();
		openPlotMenu(e);
	}

	// --- the navigator strip -----------------------------------------------------
	/** @type {{el: any, span: number}|null} */
	let navDrag = null;
	function navTo(/** @type {number} */ clientX, /** @type {number} */ span) {
		if (!navDrag) return;
		const r = navDrag.el.getBoundingClientRect();
		const at = ((clientX - r.left) / Math.max(r.width, 1)) * duration;
		const from = Math.min(Math.max(at - span / 2, 0), Math.max(0, duration - span));
		viewStart = from;
		viewEnd = Math.min(from + span, duration);
	}
	function navDown(/** @type {PointerEvent} */ e) {
		e.preventDefault();
		// freeze the span, like the pan: it is derived from the ends we are writing
		navDrag = { el: e.currentTarget, span: viewSpan };
		navTo(e.clientX, navDrag.span);
		window.addEventListener('pointermove', navMove);
		window.addEventListener('pointerup', navUp);
	}
	function navMove(/** @type {PointerEvent} */ e) {
		if (navDrag) navTo(e.clientX, navDrag.span);
	}
	function navUp() {
		navDrag = null;
		window.removeEventListener('pointermove', navMove);
		window.removeEventListener('pointerup', navUp);
	}

	function panUp(/** @type {PointerEvent} */ e) {
		const dragged = pan?.moved;
		pan = null;
		window.removeEventListener('pointermove', panMove);
		window.removeEventListener('pointerup', panUp);
		if (!dragged && e.button === 2) openPlotMenu(e); // a right-click that stayed put
	}
	function rulerMove(/** @type {PointerEvent} */ e) {
		if (scrubbing) scrubAt(e.clientX);
	}
	function rulerUp() {
		scrubbing = false;
		window.removeEventListener('pointermove', rulerMove);
		window.removeEventListener('pointerup', rulerUp);
	}

	/** how close (in pixels) counts as "on" an existing key */
	const PICK_PX = 9;
	/** Is there already a key within a few pixels of this time on `track`? Inserting
	 *  one there would stack two keys nobody can tell apart, and a double-click that
	 *  lands NEAR a key means "that one", not "a new one". @param {any} track */
	function keyNear(track, /** @type {number} */ t) {
		if (!track) return -1;
		let best = -1;
		let bestPx = PICK_PX;
		track.keys.forEach((/** @type {any} */ k, /** @type {number} */ i) => {
			const px = Math.abs(tx(k.t) - tx(t));
			if (px <= bestPx) {
				bestPx = px;
				best = i;
			}
		});
		return best;
	}

	/** double-click on empty space inserts a key; ON (or beside) an existing key it
	 *  selects that one instead of stacking a duplicate on top of it */
	function plotDblClick(/** @type {MouseEvent} */ e) {
		if (!target || !plotEl) return;
		const r = plotEl.getBoundingClientRect();
		const x = e.clientX - r.left;
		const y = e.clientY - r.top;
		if (y <= TOP_H) return; // the ruler + marker band scrub/carry markers, they do not author
		const t = snapT(Math.max(0, Math.min(duration, xt(x))));
		const track = view === 'graph' ? selTrack : tracks[Math.floor((y - TOP_H) / ROW_H)];
		if (!track) return;
		selId = track.id;
		const near = keyNear(track, t);
		if (near >= 0) {
			selKeys = [[track.id, near]];
			return;
		}
		const v =
			view === 'graph' && !STEPPED.has(track.channel) ? yv(y) : (sampleTrack(track, t) ?? 0);
		addKey(target.uuid, track.id, t, v);
	}

	/**
	 * Kill the BROWSER menu anywhere in this pane.
	 *
	 * `oncontextmenu` on the plot was not enough: svelte DELEGATES it, so the panel
	 * chrome that stops pointer events on their way up stopped this too and the
	 * native menu came up beside ours. A direct listener on the pane root sees it
	 * first and covers the toolbar, the lists, the navigator and the plot at once.
	 * @param {HTMLElement} node
	 */
	function noNativeMenu(node) {
		const block = (/** @type {Event} */ e) => e.preventDefault();
		node.addEventListener('contextmenu', block);
		return { destroy: () => node.removeEventListener('contextmenu', block) };
	}

	/** delete every selected key, highest index first so the rest keep their spots */
	function deleteSelectedKeys() {
		if (!target || !selKeys.length) return;
		const doomed = [...selKeys].sort((a, b) => b[1] - a[1]);
		beginAnimGesture(target.uuid, doomed.length > 1 ? 'Remove keys' : 'Remove key');
		for (const [trackId, index] of doomed) removeKey(target.uuid, trackId, index);
		endAnimGesture();
		selKeys = [];
	}

	/** the keys of the channel(s) on screen, at (or nearest) the playhead */
	function keysAtPlayhead() {
		const list = view === 'graph' && selTrack ? [selTrack] : tracks;
		/** @type {[string, number][]} */
		const hits = [];
		for (const track of list) {
			let best = -1;
			let bestGap = frame * 1.5;
			track.keys.forEach((/** @type {any} */ k, /** @type {number} */ i) => {
				const gap = Math.abs(k.t - curTime);
				if (gap <= bestGap) {
					bestGap = gap;
					best = i;
				}
			});
			if (best >= 0) hits.push([track.id, best]);
		}
		return hits;
	}

	/** nudge the selection with the keyboard: X in time, Y in value (graph view),
	 *  through the same gesture machinery so it is one undo entry per press */
	function nudge(/** @type {number} */ dx, /** @type {number} */ dy, /** @type {number} */ mult) {
		if (!target || !selKeys.length) return;
		// a KEYBOARD gesture: no listeners, applied once, closed straight away — but
		// through the same engine, so it is one undo entry like a drag
		if (!grab.begin(null, { data: { label: xform === 'scale' ? 'Scale keys' : 'Move keys' } })) return;
		const ctx = /** @type {any} */ (grab.ctx());
		if (xform === 'scale') {
			// a keypress is a fixed 2% step per unit, so it reads as a nudge either way
			applyDelta(ctx, dx * mult * viewSpan * 0.0133, dy ? dy * mult * (range.hi - range.lo) * 0.0133 : null);
		} else {
			const step = frame * mult;
			const vStep = ((range.hi - range.lo) / 100) * mult;
			applyDelta(ctx, dx * step, dy ? dy * vStep : null);
		}
		grab.finish(true);
	}

	/**
	 * The editor's keyboard. Panels swallow DELEGATED handlers, so this is a direct
	 * listener (the DragRow lesson, 16-Q3).
	 *
	 *   ←/→            playhead by one FRAME (Ctrl x10, Shift x100 — the DragRow
	 *                  convention, so the modifiers mean the same thing everywhere)
	 *   Alt+←/→        jump to the previous/next key
	 *   Ctrl+Space     add the key at the playhead to the selection
	 *   Esc            drop the selection (or cancel a grab)
	 *   1 / 2          arm Move / Scale
	 *   G              arm Move (Blender's grab; the combo is the `animation.grab` row
	 *                  in the shortcut registry, so Settings can move it)
	 *   Shift+arrows   transform the selection: ←/→ in time, ↑/↓ in value
	 *   Del            remove the selection
	 * @param {HTMLElement} node
	 */
	function keyNav(node) {
		// a key the pane HANDLES must not also reach the global registry: M, 1 and 2
		// are claimed by the gizmo/mesh shortcuts too, so both fired at once.
		const claim = (/** @type {KeyboardEvent} */ ev) => {
			ev.preventDefault();
			ev.stopPropagation();
		};
		const onKey = (/** @type {KeyboardEvent} */ e) => {
			if (!target) return;
			const tag = /** @type {any} */ (e.target)?.tagName;
			if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
			const mult = e.ctrlKey || e.metaKey ? 10 : e.shiftKey ? 100 : 1;
			const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
			// 24-A1: the layout-independent token (Ctrl+C on a Cyrillic layout is Ctrl+с)
			const k = keyOf(e);

			// W5: Blender's G arms Move. The same key is Move on the gizmo and Arm Move
			// in the UV editor; all three coexist because this handler claims (and stops)
			// the press while the plot holds focus, which is what `scope: 'animation'`
			// records in the registry. The COMBO comes from the registry so the Settings
			// row really moves the key; tested before the other commands so the binding
			// is authoritative wherever the user puts it.
			if (comboOf(e) === bindingOf('animation.grab')) {
				claim(e);
				xform = 'move';
				return;
			}
			if (e.key === 'Delete' || e.key === 'Backspace') {
				if (!selKeys.length) return;
				claim(e);
				deleteSelectedKeys();
				return;
			}
			if (e.key === 'Escape') {
				if (grab.isModal()) return; // its own handler cancels the grab
				if (!selKeys.length) return;
				claim(e);
				selKeys = [];
				return;
			}
			if ((e.ctrlKey || e.metaKey) && k === 'C') {
				if (!selKeys.length) return;
				claim(e);
				const n = copyKeys(target.uuid, selKeys);
				if (n) showToast(n === 1 ? 'Copied 1 key' : 'Copied ' + n + ' keys');
				return;
			}
			if ((e.ctrlKey || e.metaKey) && k === 'V') {
				if (!$clipboardSize) return;
				claim(e);
				const landed = pasteKeys(target.uuid, snapT(curTime));
				if (landed.length) {
					selKeys = landed;
					selId = landed[0][0];
				}
				return;
			}
			if ((e.ctrlKey || e.metaKey) && k === 'D') {
				if (!selKeys.length) return;
				claim(e);
				const landed = duplicateKeys(target.uuid, selKeys);
				if (landed.length) selKeys = landed;
				return;
			}
			if (k === 'M' && !e.ctrlKey && !e.metaKey) {
				if (!selKeys.length) return;
				claim(e);
				mirrorKeys(target.uuid, selKeys, snapT(curTime));
				return;
			}
			if (!e.shiftKey && (k === '1' || k === '2')) {
				claim(e);
				xform = k === '1' ? 'move' : 'scale';
				return;
			}
			if (e.code === 'Space' && (e.ctrlKey || e.metaKey)) {
				claim(e);
				const hits = keysAtPlayhead();
				if (!hits.length) return;
				const fresh = hits.filter(([id, i]) => !isKeySelected(id, i));
				selKeys = fresh.length ? [...selKeys, ...fresh] : selKeys.filter(([id, i]) => !hits.some(([hid, hi]) => hid === id && hi === i));
				if (hits[0]) selId = hits[0][0];
				return;
			}
			if (!arrow) return;
			claim(e);
			// SHIFT + arrows transform the selection; otherwise the arrows drive the
			// playhead (where Shift is free to be the big multiplier)
			if (e.shiftKey && selKeys.length) {
				nudge(arrow[0], view === 'graph' ? arrow[1] : 0, e.ctrlKey || e.metaKey ? 10 : 1);
				return;
			}
			if (arrow[1] !== 0) return; // up/down does nothing to the playhead
			if (e.altKey) {
				stepKey(arrow[0]);
				return;
			}
			scrub(target.uuid, Math.max(0, Math.min(duration, curTime + arrow[0] * frame * mult)));
		};
		node.addEventListener('keydown', onKey);
		return { destroy: () => node.removeEventListener('keydown', onKey) };
	}

	// --- the "+" menu ------------------------------------------------------------
	let menu = $state(/** @type {any} */ (null));

	/**
	 * The plot's own context menu (a right-click that did not pan). It carries what
	 * you want where you are pointing: the key operations when something is selected,
	 * and the view controls always — a right-click that only produced the BROWSER
	 * menu was the reported gap.
	 * @param {PointerEvent|MouseEvent} e
	 */
	function openPlotMenu(e) {
		if (!target || !plotEl) return;
		const uuid = target.uuid;
		const r = plotEl.getBoundingClientRect();
		const x = e.clientX - r.left;
		const y = e.clientY - r.top;
		const t = snapT(Math.max(0, Math.min(duration, xt(x))));
		const row = view === 'graph' ? selTrack : tracks[Math.floor((y - TOP_H) / ROW_H)];
		const count = selKeys.length;
		/** @type {any[]} */
		const items = [];
		if (count) {
			items.push({ header: count > 1 ? count + ' keys' : 'Key' });
			items.push({
				label: count > 1 ? 'Delete ' + count + ' keys' : 'Delete key',
				danger: true,
				action: () => {
					const doomed = [...selKeys].sort((a, b) => b[1] - a[1]);
					beginAnimGesture(uuid, count > 1 ? 'Remove keys' : 'Remove key');
					for (const [trackId, index] of doomed) removeKey(uuid, trackId, index);
					endAnimGesture();
					selKeys = [];
				}
			});
			items.push({
				label: 'Reset easing (linear)',
				tooltip: 'Drop the curve on the segment leaving each selected key',
				action: () => {
					beginAnimGesture(uuid, 'Reset easing');
					for (const [trackId, index] of selKeys) updateKey(uuid, trackId, index, { ease: null });
					endAnimGesture();
				}
			});
			items.push({
				label: 'Easing',
				children: Object.keys(EASINGS).map((name) => ({
					label: name,
					action: () => {
						beginAnimGesture(uuid, 'Easing');
						for (const [trackId, index] of selKeys) {
							updateKey(uuid, trackId, index, { ease: [...EASINGS[name]] });
						}
						endAnimGesture();
					}
				}))
			});
			items.push({
				label: 'Move to the playhead',
				tooltip: 'Put the selection at ' + curTime.toFixed(2) + 's, keeping their spacing',
				action: () => {
					const first = Math.min(...selKeys.map(([id, i]) => {
						const track = tracks.find((tr) => tr.id === id);
						return track?.keys[i]?.t ?? 0;
					}));
					const shift = snapT(curTime) - first;
					beginAnimGesture(uuid, 'Move keys');
					moveKeys(
						uuid,
						selKeys.map(([id, i]) => {
							const track = tracks.find((tr) => tr.id === id);
							return { trackId: id, index: i, t: Math.max(0, (track?.keys[i]?.t ?? 0) + shift) };
						})
					);
					endAnimGesture();
				}
			});
			items.push({
				label: count > 1 ? 'Copy ' + count + ' keys' : 'Copy key',
				hint: 'Ctrl+C',
				tooltip: 'Keeps their spacing and channels — paste lands at the playhead, in any clip or on any object',
				action: () => {
					const n = copyKeys(uuid, selKeys);
					if (n) showToast(n === 1 ? 'Copied 1 key' : 'Copied ' + n + ' keys');
				}
			});
			items.push({
				label: 'Duplicate',
				hint: 'Ctrl+D',
				tooltip: 'Repeat the selection after itself, keeping its spacing',
				action: () => {
					const landed = duplicateKeys(uuid, selKeys);
					if (landed.length) selKeys = landed;
				}
			});
			items.push({
				label: 'Mirror around the playhead',
				hint: 'M',
				tooltip: 'The same shape backwards — a close made from an open',
				action: () => mirrorKeys(uuid, selKeys, snapT(curTime))
			});
			items.push({
				label: 'Value from the object now',
				tooltip: 'Read the object as it stands and store that as the key value',
				action: () => {
					beginAnimGesture(uuid, 'Key pose');
					for (const [trackId, index] of selKeys) {
						const track = tracks.find((tr) => tr.id === trackId);
						if (track) updateKey(uuid, trackId, index, { v: channelValue(target, track.channel) });
					}
					endAnimGesture();
				}
			});
			items.push({ section: 'Timeline' });
		}
		if ($clipboardSize) {
			const what = clipboardInfo();
			items.push({
				label: 'Paste ' + what.keys + (what.keys === 1 ? ' key' : ' keys') + ' here',
				hint: 'Ctrl+V',
				tooltip: what.channels.join(', ') + ' — a channel this clip lacks gets a track',
				action: () => {
					const landed = pasteKeys(uuid, snapT(curTime));
					if (landed.length) {
						selKeys = landed;
						selId = landed[0][0];
					}
				}
			});
		}
		items.push({
			label: 'Add key here',
			disabled: !row,
			tooltip: row ? channelLabel(row.channel) + ' at ' + t.toFixed(2) + 's' : 'No channel here',
			action: () => {
				if (!row) return;
				selId = row.id;
				const v = view === 'graph' && !STEPPED.has(row.channel) ? yv(y) : (sampleTrack(row, t) ?? 0);
				addKey(uuid, row.id, t, v);
			}
		});
		items.push({
			// F5: a named point in the clip that an Animation Marker node pulses on
			label: 'Marker at the playhead',
			tooltip: 'A named point at ' + snapT(curTime).toFixed(2) + 's — an Animation Marker node pulses as the playhead crosses it',
			action: dropMarker
		});
		items.push({
			label: 'Select every key',
			disabled: !tracks.length,
			action: () => {
				selKeys = tracks.flatMap((track) =>
					view === 'graph' && selTrack && track.id !== selTrack.id
						? []
						: track.keys.map((_, i) => /** @type {[string, number]} */ ([track.id, i]))
				);
			}
		});
		items.push({ section: 'View' });
		items.push({ label: 'Reset view (fit the clip)', action: fitView });
		items.push({
			label: 'Zoom to the selection',
			disabled: selKeys.length < 2,
			action: () => {
				const times = selKeys.map(([id, i]) => {
					const track = tracks.find((tr) => tr.id === id);
					return track?.keys[i]?.t ?? 0;
				});
				const lo = Math.min(...times);
				const hi = Math.max(...times);
				const padding = Math.max((hi - lo) * 0.15, 0.05);
				viewStart = Math.max(0, lo - padding);
				viewEnd = Math.min(duration, hi + padding);
			}
		});
		items.push({
			label: 'Snap to frames',
			checked: snapMode === 'frame',
			tooltip: FPS + ' fps',
			action: () => {
				snapMode = snapMode === 'frame' ? 'off' : 'frame';
				safeStorage.setItem('animationSnap', snapMode);
			}
		});
		menu = { x: e.clientX, y: e.clientY, items };
	}
	function openAddMenu(/** @type {MouseEvent} */ e) {
		if (!target) return;
		const uuid = target.uuid;
		const t = curTime;
		menu = {
			x: e.clientX,
			y: e.clientY,
			items: [
				{ header: 'Add' },
				{
					label: 'Channel',
					children: addableChannels.map((c) => ({
						label: channelLabel(c),
						action: () => {
							selId = addTrack(uuid, c, target);
							selKeys = [];
						}
					}))
				},
				{
					label: 'Key at playhead',
					disabled: !selTrack,
					tooltip: 'Insert a key on the selected channel at ' + t.toFixed(2) + 's',
					action: () => {
						if (!selTrack) return;
						addKey(uuid, selTrack.id, snapT(t), sampleTrack(selTrack, t) ?? 0);
					}
				},
				{
					label: 'Keys on every channel',
					disabled: !tracks.length,
					tooltip: 'Hold this frame: drop a key on every channel at once',
					action: () => {
						beginAnimGesture(uuid, 'Add keys');
						for (const track of tracks) {
							addKey(uuid, track.id, snapT(t), sampleTrack(track, t) ?? 0);
						}
						endAnimGesture();
					}
				},
				{
					label: 'Key the current pose',
					tooltip:
						'Read the object as it stands now and key every channel that moved — the same thing REC does after a drag, on demand',
					action: () => {
						// go through auto-key so a channel with no track yet is CREATED,
						// exactly as an armed drag would do it
						const armed = get(autoKeyFor);
						if (armed !== uuid) {
							rememberAutoKeyReference(uuid);
							setAutoKey(uuid);
						}
						beginAnimGesture(uuid, 'Key pose');
						for (const track of tracks) {
							addKey(uuid, track.id, snapT(t), channelValue(target, track.channel));
						}
						endAnimGesture();
						captureAutoKey(uuid, snapT(t));
						if (armed !== uuid) setAutoKey(armed);
					}
				},
				{
					// F5: markers ride the clip, so they replicate / save / undo with it
					label: 'Marker at playhead',
					tooltip:
						'A named point at ' + snapT(t).toFixed(2) + 's. An Animation Marker node pulses as the playhead crosses it, so a footstep or a puff of dust can sit at an exact frame of the movement.',
					action: dropMarker
				},
				{ section: 'Timing' },
				{
					label: 'Clear the preview',
					tooltip:
						'Put the object back to the pose it had before anything previewed it, and rewind. Stop only returns to where the run began.',
					action: () => resetPreview(uuid)
				},
				{
					label: 'Retime the movement…',
					disabled: !tracks.length,
					tooltip:
						'Stretch or squash every key time by the same ratio, so the movement keeps its shape and only its pace changes',
					children: [0.5, 1, 2, 4, 8].map((seconds) => ({
						label: seconds + 's',
						action: () => {
							retimeClip(uuid, seconds);
							showToast('Retimed the movement to ' + seconds + 's.');
						}
					}))
				},
				{ section: 'Presets' },
				...Object.entries(PRESETS).map(([kind, preset]) => ({
					label: preset.name,
					tooltip: preset.needsOrigin
						? 'Needs its origin on the hinge edge to swing there'
						: 'Adds a ready-made ' + preset.name.toLowerCase() + ' clip',
					action: () => {
						const made = applyPreset(kind, uuid, target);
						selId = null;
						selKeys = [];
						if (made?.needsOrigin) {
							// the swing is only a HINGE once the pivot sits on the edge — say
							// so where the user can act on it
							showToast('Door clip added. Move its origin onto the hinge edge to swing there.', [
								{ label: 'Set origin', action: () => openSceneSection('Transform') }
							]);
						}
					}
				})),
				{ section: 'Clip' },
				{ label: 'New clip', action: () => (selId = null) || createClip(uuid) },
				{
					label: 'Duplicate clip',
					disabled: !authoredClips.length,
					action: () => duplicateClip(uuid, activeClipId ?? '')
				},
				{
					label: 'Rename clip',
					disabled: !authoredClips.length,
					action: () => (renaming = activeClipId)
				},
				{
					label: 'Delete clip',
					danger: true,
					disabled: !authoredClips.length,
					action: () => activeClipId && deleteClip(uuid, activeClipId)
				},
				{ section: 'Export' },
				{
					label: 'Check the GLTF bake',
					disabled: !tracks.length,
					tooltip:
						'Authored clips are sampled into real animation tracks whenever you export GLTF — this reports what this object would carry',
					action: () => {
						const baked = bakeAnimations(target, uuid);
						const names = baked.map((/** @type {any} */ c) => c.name + ' (' + c.duration.toFixed(2) + 's)');
						showToast(
							baked.length
								? 'A GLTF export carries ' + names.join(', ') + ' with this object.'
								: 'This object has no clip that a GLTF export can carry yet.'
						);
					}
				}
			]
		};
	}
	const activeClipId = $derived(authoredClips.find((c) => c.active)?.id ?? null);

	// --- easing (the segment leaving the selected key) ---------------------------
	// The numeric way in, beside F4's handles on the curve; both write the same four
	// numbers on the same key. Its y range matches the plot's OVERSHOOT allowance
	// (`Y_LO`..`Y_HI` rather than 0..1) for one reason: a bounce authored by dragging
	// a tangent above the next key has y > 1, and a pad that clamped to 1 would draw
	// that handle outside its own box and then silently flatten the bounce the moment
	// you touched it. x stays [0,1] in both — a control point outside its own segment
	// is not a curve.
	const SIZE = 132;
	const PAD = 10;
	const Y_LO = -0.5;
	const Y_HI = 1.5;
	const INNER = SIZE - 2 * PAD;
	const sx = (/** @type {number} */ x) => PAD + x * INNER;
	const sy = (/** @type {number} */ y) => PAD + ((Y_HI - y) / (Y_HI - Y_LO)) * INNER;

	let svgEl = $state(/** @type {any} */ (null));
	let dragIdx = $state(-1); // 0 = P1, 1 = P2
	function onHandleDown(/** @type {number} */ idx, /** @type {PointerEvent} */ e) {
		if (!target || !selTrack) return;
		dragIdx = idx;
		e.preventDefault();
		beginAnimGesture(target.uuid, 'Easing');
		window.addEventListener('pointermove', onMove);
		window.addEventListener('pointerup', onUp);
	}
	function onMove(/** @type {PointerEvent} */ e) {
		if (dragIdx < 0 || !svgEl || !selTrack || !target) return;
		const r = svgEl.getBoundingClientRect();
		let x = (e.clientX - r.left - PAD) / INNER;
		let y = Y_HI - ((e.clientY - r.top - PAD) / INNER) * (Y_HI - Y_LO);
		x = Math.min(1, Math.max(0, x));
		y = Math.min(Y_HI, Math.max(Y_LO, y));
		const b = [...segEase];
		if (dragIdx === 0) { b[0] = x; b[1] = y; } else { b[2] = x; b[3] = y; }
		updateKey(target.uuid, selTrack.id, easeIndex, { ease: b });
	}
	function onUp() {
		dragIdx = -1;
		endAnimGesture();
		window.removeEventListener('pointermove', onMove);
		window.removeEventListener('pointerup', onUp);
	}
	function applyEasing(/** @type {string} */ name) {
		if (!selTrack || !target) return;
		updateKey(target.uuid, selTrack.id, easeIndex, { ease: [...EASINGS[name]] });
	}

	// resize: docked = shared top-edge dock height; floating = corner grip
	const clampH = (/** @type {number} */ h) => Math.min(Math.max(h || 320, 200), Math.round(window.innerHeight * 0.8));
	let resizing = $state(false);
	let winResizing = $state(false);
	function startResize(/** @type {any} */ e) { resizing = true; e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }
	function doResize(/** @type {any} */ e) { if (resizing) dockHeight.update((h) => clampH(h - e.movementY)); }
	function endResize(/** @type {any} */ e) { if (resizing) { resizing = false; e.currentTarget.releasePointerCapture?.(e.pointerId); } }
	function startWinResize(/** @type {any} */ e) { winResizing = true; e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); e.stopPropagation(); }
	function doWinResize(/** @type {any} */ e) {
		if (!winResizing) return;
		const baseW = myGroup ? myGroup.rect.width : winW;
		const baseH = myGroup ? myGroup.rect.height : winH;
		// 18-B: the corner stops at the viewport edge, so this grip stays reachable
		const at = anchorOf(e.currentTarget.parentElement);
		const fit = clampResize(baseW + e.movementX, baseH + e.movementY, at.left, at.top, WIN_MIN);
		winW = fit.w;
		winH = fit.h;
		resizeGroup('animation', winW, winH); // if grouped, resize the whole group
	}
	function endWinResize(/** @type {any} */ e) {
		if (!winResizing) return;
		winResizing = false;
		e.currentTarget.releasePointerCapture?.(e.pointerId);
		saveWinSize();
	}
	function saveWinSize() {
		safeStorage.setItem('animationWinW', String(winW));
		safeStorage.setItem('animationWinH', String(winH));
	}
	/** 18-B: double-click the grip — back to the default size, position kept */
	function resetWinSize() {
		const fit = clampWinSize(WIN_DEFAULT.w, WIN_DEFAULT.h, WIN_MIN);
		winW = fit.w;
		winH = fit.h;
		resizeGroup('animation', winW, winH);
		saveWinSize();
	}
	/** a shrinking viewport must not strand the window at a size that no longer fits */
	function fitToViewport() {
		const fit = clampWinSize(winW, winH, WIN_MIN);
		if (fit.w === winW && fit.h === winH) return;
		winW = fit.w;
		winH = fit.h;
		resizeGroup('animation', winW, winH);
	}
</script>

<svelte:window onresize={fitToViewport} />

{#snippet clipSettings(/** @type {boolean} */ stacked)}
	<div class={stacked ? "an-clip-pane" : "an-clip-row flex items-center gap-1.5"}>
		<label class="flex items-center gap-1 text-[11px] text-text-muted" title="Clip length. Keys keep their times — use ＋ ▸ Retime to stretch the movement itself.">
			<span>length</span>
			<DragRow
				id="animation-length"
				step={0.01}
				decimals={2}
				min={0.1}
				value={duration}
				onchange={(/** @type {number} */ v) => target && updateAnim(target.uuid, { duration: Math.max(0.1, v) })}
			/>
		</label>
		<label class="flex items-center gap-1 text-[11px] text-text-muted" title="Playback rate — how fast it runs, without changing any keys">
			<span>speed</span>
			<DragRow
				id="animation-speed"
				step={0.01}
				decimals={2}
				min={0.1}
				max={8}
				value={speed}
				onchange={(/** @type {number} */ v) => target && setSpeed(target.uuid, v || 1, { record: true })}
			/>
		</label>
		<label
			class="flex items-center gap-1 text-[11px] text-text-muted"
			title="Frames per second for THIS clip — what its key times mean, and the grid the arrows and snapping use"
		>
			<span>fps</span>
			<DragRow
				id="animation-fps"
				step={0.25}
				decimals={0}
				min={1}
				max={240}
				value={FPS}
				onchange={(/** @type {number} */ v) => target && updateAnim(target.uuid, { fps: Math.round(v) })}
			/>
		</label>
		<label
			class="flex items-center gap-1 text-[11px] text-text-muted"
			title="Sample the movement on a COARSER grid than its keys — the stepped 'on twos' look. 0 = smooth."
		>
			<span>step</span>
			<DragRow
				id="animation-step"
				step={0.25}
				decimals={0}
				min={0}
				max={240}
				value={anim?.step ?? 0}
				onchange={(/** @type {number} */ v) => {
					const next = Math.round(v);
					if (target) updateAnim(target.uuid, { step: next >= 1 ? next : 0 });
				}}
			/>
		</label>
		<select
			class="rounded-sm border border-border bg-surface-inset px-1 py-0.5 text-xs"
			aria-label="Loop mode"
			value={anim?.loop ?? 'loop'}
			onchange={(e) => target && updateAnim(target.uuid, { loop: /** @type {any} */ (e.currentTarget.value) })}
		>
			<option value="loop">Loop</option>
			<option value="once">Once</option>
			<option value="pingpong">Ping-pong</option>
		</select>
		<!-- 110: the style sheet this clip wears (a Library .json; key_object {style} is the same path) -->
		<select
			id="anim-clip-style"
			class="rounded-sm border border-border bg-surface-inset px-1 py-0.5 text-xs"
			aria-label="Style sheet"
			title="A style sheet: how every move between two keys plays. A .json file in the Library; None brings the keys back as keyed"
			value={anim?.style?.from ?? ''}
			onchange={(e) => target && wearClipStyle(target.uuid, anim?.name, e.currentTarget.value || null)}
		>
			<option value="">{anim?.style?.sheet && !anim.style.from ? 'Style: ' + (anim.style.name || 'inline') : 'Style: none'}</option>
			{#each styleFiles as n (n)}<option value={n}>{n}</option>{/each}
		</select>
	</div>

{/snippet}

{#snippet recAdd()}
	<div class="flex items-center gap-1.5">
		<button
			id="animation-autokey"
			class="flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium {recording
				? 'border-live bg-live/20 text-live'
				: 'border-border text-text-muted hover:bg-surface-hover'}"
			title={recording
				? 'Recording: posing this object writes keys at the playhead'
				: 'Auto-key: pose the object and keys are written at the playhead'}
			aria-label="Auto-key"
			aria-pressed={recording}
			onclick={() => target && setAutoKey(recording ? null : target.uuid)}
		>
			<span class={recording ? 'animate-pulse' : ''}>●</span> REC
		</button>
		<button
			id="animation-add"
			class="shrink-0 rounded-md border border-border px-2 py-1 text-xs text-text-2 hover:bg-surface-hover"
			title="Add movements, keys, presets and clips"
			aria-label="Add"
			onclick={openAddMenu}>＋</button
		>
	</div>
{/snippet}

{#snippet paneSwitch()}
	<!-- one pane at a time when the editor is phone-narrow (NOTES-38 #35). showhide-v8 §3: `full` — equal columns across
	     the row, so the header is not a short strip hugging the left edge (the owner's folded shot) -->
	<Segmented
		label="Animation pane"
		id="animation-pane"
		full
		bind:value={phonePane}
		options={[
			{ value: 'list', label: 'Channels' },
			{ value: 'plot', label: 'Timeline' },
			{ value: 'key', label: 'Key' },
			{ value: 'clip', label: 'Clip' }
		]}
	/>
{/snippet}

{#snippet body()}
	{#if !target}
		<div class="flex flex-1 items-center justify-center p-6 text-center text-sm text-text-muted">
			Select an object in the viewport to see and edit its animation.
		</div>
	{:else}
		<!-- TRANSPORT. Grouped like a player: the deck (rewind / play / stop) sits in
		     one segmented control, the playhead owns the whole middle with a monospaced
		     readout beside it, and the clip settings are a second group on the right so
		     "how long is this clip" never reads as part of "where am I in it". -->
		<div class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border px-2 py-1.5">
			<div class="flex items-center overflow-hidden rounded-md border border-border bg-surface-inset text-text-2 [&>button]:px-1.5 [&>button]:py-1 [&>button:hover]:bg-surface-hover">
				<button
					id="animation-rewind"
					title="Go to the start of the clip"
					aria-label="Go to start"
					onclick={() => target && scrub(target.uuid, rangeIn)}><Icon name="skip-back" size={16} /></button
				>
				<button
					id="animation-prev-key"
					title="Previous key"
					aria-label="Previous key"
					onclick={() => stepKey(-1)}><Icon name="step-back" size={16} /></button
				>
				<button
					id="animation-play-back"
					class="border-l border-border {isPlaying && pb?.reverse ? 'bg-live/25 text-live' : 'text-live'}"
					title="Play backwards from here"
					aria-label="Play backwards"
					aria-pressed={!!(isPlaying && pb?.reverse)}
					onclick={playBack}><Icon name="rewind" size={16} /></button
				>
				<button
					id="animation-play"
					class="border-x border-border {isPlaying && !pb?.reverse
						? 'bg-live/25 text-live'
						: 'text-live'}"
					title={isPlaying ? 'Pause' : 'Play from here'}
					aria-label={isPlaying ? 'Pause' : 'Play'}
					aria-pressed={isPlaying}
					onclick={togglePlay}
				>
					{#if isPlaying}<Icon name="pause" size={16} />{:else}<Icon name="play" size={16} />{/if}
				</button>
				<button
					id="animation-stop"
					title="Stop and go back to the frame this run started from"
					aria-label="Stop"
					onclick={() => target && stop(target.uuid)}><Icon name="square" size={16} /></button
				>
				<button
					id="animation-next-key"
					class="border-l border-border"
					title="Next key"
					aria-label="Next key"
					onclick={() => stepKey(1)}><Icon name="step-forward" size={16} /></button
				>
				<button
					id="animation-end"
					title="Go to the end of the clip"
					aria-label="Go to end"
					onclick={() => target && scrub(target.uuid, rangeOut)}><Icon name="skip-forward" size={16} /></button
				>
			</div>

			{#if compact}{@render recAdd()}{/if}

			<div class="flex min-w-40 flex-1 items-center gap-2">
				<input
					type="range" min="0" max={duration} step="0.01"
					class="min-w-0 flex-1 accent-accent"
					aria-label="Playhead"
					value={curTime} oninput={(e) => target && scrub(target.uuid, parseFloat(e.currentTarget.value))}
				/>
				<span class="shrink-0 font-mono text-[11px] tabular-nums text-text-2">
					{curTime.toFixed(2)}<span class="text-text-faint">/{duration.toFixed(2)}s</span>
				</span>
			</div>

			{#if !compact}
				<!-- the clip settings scroll sideways when they do not fit (NOTES-38 #39); REC and ＋
				     stay pinned after them, never scrolled out of sight -->
				<div class="flex min-w-0 items-center gap-3">
					<ScrollStrip class="min-w-0" gap="var(--space-3)" label="Clip settings" id="animation-settings">
						{@render clipSettings(false)}
					</ScrollStrip>
					{@render recAdd()}
				</div>
			{/if}
		</div>

		<div class="flex min-h-0 flex-1" use:bodyWidth data-phone-pane={compact ? phonePane : undefined}>
			<!-- LEFT: the object's OWN clips, then authored clips + movement tracks -->
			<!-- clientHeight is the clip list's resize CEILING: the grip used to clamp at
			     a flat 360px whatever the pane's own height, so on a short dock it went
			     straight off the bottom of the window -->
			<!-- 57: the pane SCROLLS — with a model's clip tools under its clip list it can be taller
			     than a short dock, and a cut-off pane had no way to reach what was below -->
			<div
				class="flex w-56 shrink-0 flex-col overflow-y-auto border-r border-border"
				use:minimalScroll
				class:an-pane-full={compact}
				class:an-pane-off={compact ? phonePane !== 'list' : !listOpen}
				bind:this={listEl}
				bind:clientHeight={sideH}
			>
				{#if clips.length}
					<div id="animation-clips" class="border-b border-border">
						<div class="flex items-center justify-between px-2 pt-1.5">
							<span class="text-[10px] uppercase tracking-wider text-text-faint">Imported clips</span>
							<!-- 57 M2: a rig's clip can play on any other mapped humanoid -->
							{#if target && !behavior && restRowsOf(target.uuid).length}
								<button
									id="clip-apply-to"
									class="ui-button-quiet ml-auto mr-2 text-[10px] text-accent-text"
									title="Play the selected clip on other characters (fitted to each skeleton)"
									onclick={() => target && openApplyClip({ src: { uuid: target.uuid, clip: clipState?.clip ?? clips[0]?.name } })}
								>Apply to…</button>
							{/if}
							<span class="text-[10px] text-text-faint">{clips.length}</span>
						</div>
						<div class="max-h-24 overflow-y-auto p-1" use:minimalScroll>
							{#each clips as clip (clip.name)}
								<button
									class="flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1 text-left text-xs hover:bg-surface-hover {clipState?.clip === clip.name ? 'bg-accent-soft text-accent-soft-text' : 'text-text-2'}"
									title={behavior ? 'Preview this clip here — not sent, not saved' : 'Play this clip — on every peer'}
									onclick={() => target && setAnimationState(target.uuid, { clip: clip.name, playing: true })}
								>
									<span class="min-w-0 truncate">{clip.name}</span>
									<span class="shrink-0 text-[10px] tabular-nums text-text-faint">{clip.duration.toFixed(2)}s</span>
								</button>
							{/each}
						</div>
						{#if behavior}
							<p id="animation-behavior-note" class="px-2 pb-1 text-[10px] leading-snug text-ink-warn">
								{behavior.type === 'loop' && behavior.autoplay ? 'Ambient loop' : 'Functional item'} — runs in
								Interact or Play{behavior.type === 'loop' && behavior.autoplay ? '' : ' on its ' + behavior.trigger}.
								Here ▶ previews it once; nothing is sent or saved.
							</p>
						{/if}
						<div class="flex items-center gap-2 px-2 pb-1">
							<button
								id="clip-play"
								class="ui-button-quiet text-accent-text"
								title={clipState?.playing ? 'Pause the clip' : 'Play the clip'}
								onclick={() => target && setAnimationState(target.uuid, { playing: !clipState?.playing })}
							>
								{clipState?.playing ? '❚❚' : '▶'}
							</button>
							<input
								type="range" min="0.1" max="3" step="0.1"
								class="min-w-0 flex-1 accent-accent"
								aria-label="Clip speed"
								value={clipState?.speed ?? 1}
								oninput={(e) => target && setAnimationState(target.uuid, { speed: parseFloat(e.currentTarget.value) })}
							/>
							<span class="shrink-0 text-[10px] tabular-nums text-text-muted">{(clipState?.speed ?? 1).toFixed(1)}×</span>
						</div>
					</div>
				{/if}
				<!-- 57 M3/M8: clip assets (.tpanim) on a rigged model — settings, seam, trim/split/join, extract -->
				{#if target && clipState && !behavior}
					{#if !clips.length}
						<p id="clip-empty" class="border-b border-border px-2 py-1.5 text-[10px] leading-snug text-text-muted">
							No clips yet — drag an animation clip (.tpanim) from the Explorer onto the model.
						</p>
					{/if}
					<ClipToolsPanel uuid={target.uuid} {clips} {clipState} />
				{/if}

				<!-- authored clips -->
				{#if authoredClips.length}
					<div id="authored-clips" class="border-b border-border">
						<div class="flex items-center justify-between px-2 pt-1.5">
							<span class="text-[10px] uppercase tracking-wider text-text-faint">Clips</span>
							<span class="text-[10px] text-text-faint">{authoredClips.length}</span>
						</div>
						<div class="overflow-y-auto p-1" style="max-height: {clipsH}px" use:minimalScroll>
							{#each authoredClips as clip (clip.id)}
								{#if renaming === clip.id}
									<!-- svelte-ignore a11y_autofocus -->
									<input
										class="w-full rounded-sm border border-accent bg-surface-inset px-1 py-0.5 text-xs text-text"
										autofocus
										value={clip.name}
										aria-label="Clip name"
										onblur={(e) => { if (target) renameClip(target.uuid, clip.id, e.currentTarget.value); renaming = null; }}
										onkeydown={(e) => {
											if (e.key === 'Enter') e.currentTarget.blur();
											else if (e.key === 'Escape') renaming = null;
										}}
									/>
								{:else}
									<button
										class="flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1 text-left text-xs hover:bg-surface-hover {clip.active ? 'bg-accent-soft text-accent-soft-text' : 'text-text-2'}"
										title="Edit this clip (and make it the object's default)"
										onclick={() => { if (target) { setActiveClip(target.uuid, clip.id); selId = null; selKeys = []; } }}
										ondblclick={() => (renaming = clip.id)}
									>
										<span class="min-w-0 truncate">{clip.name}</span>
										<span class="shrink-0 text-[10px] tabular-nums text-text-faint">{clip.tracks}▪{clip.duration.toFixed(1)}s</span>
									</button>
								{/if}
							{/each}
						</div>
						<!-- drag to give the clip list more (or less) room -->
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div
							id="animation-clips-resize"
							class="group h-1.5 cursor-ns-resize border-t border-border bg-surface-1/40 hover:bg-accent/40"
							style="touch-action: none"
							title="Drag to resize the clip list"
							onpointerdown={startClipsResize}
							onpointermove={doClipsResize}
							onpointerup={endClipsResize}
						></div>
						<!-- 108 clip-keys: keys on the model's joints / parts back into a NEW clip file beside the one they came from -->
						{#if nodeKeyed && target}
							<button
								id="keys-to-clip"
								class="ui-button-quiet mx-2 mb-1 inline-flex items-center gap-1 text-accent-text"
								disabled={savingKeys}
								title={anim?.source
									? 'Write these keys to a new .tpanim beside "' + anim.source.name + '" (that file is not changed) and add it to the clips of "' + (target.name || 'the model') + '"'
									: 'Write these keys to a new .tpanim clip file and add it to the clips of "' + (target.name || 'the model') + '"'}
								onclick={async () => {
									if (!target || savingKeys) return;
									savingKeys = true;
									try {
										const m = await import('$lib/tpanim/clipEdit.js');
										const r = await m.saveKeysAsClip(target.uuid);
										if (r && 'error' in r) showToast(r.error);
									} finally {
										savingKeys = false;
									}
								}}><Icon name="save" size={16} aria-hidden="true" /> Save as clip file</button
							>
						{/if}
						<!-- 57 M12: keys on a PART of a model become one clip FILE on the model (node-name .tpanim) -->
						{#if partOf}
							<button
								id="parts-to-clip"
								class="ui-button-quiet mx-2 mb-1 text-accent-text"
								title={'Save this clip of the model\'s parts as a .tpanim clip file on "' + (partOf.name || 'the model') + '" — it plays like any clip and travels to everyone once'}
								onclick={async () => {
									const active = authoredClips.find((c) => c.active);
									if (!active || !partOf) return;
									const m = await import('$lib/tpanim/clipEdit.js');
									await m.partsKeysToClip(partOf.uuid, active.name);
								}}>Save as a clip file on {partOf.name || 'the model'}</button
							>
						{/if}
					</div>
				{/if}

				<div class="flex items-center justify-between px-2 pt-1.5">
					<span class="text-[10px] uppercase tracking-wider text-text-faint">Channels</span>
					<span class="text-[10px] text-text-faint">{tracks.length}</span>
				</div>
				<div class="flex items-center gap-1 border-b border-border p-1.5">
					<select class="min-w-0 flex-1 rounded-sm border border-border bg-surface-inset px-1 py-0.5 text-xs" aria-label="Channel to animate" value={newChannel} onchange={(e) => (newChannel = e.currentTarget.value)}>
						{#each addableChannels as c}<option value={c}>{channelLabel(c)}</option>{/each}
					</select>
					<button class="ui-button-quiet shrink-0" title="Animate this channel" aria-label="Add channel" onclick={add}>＋</button>
				</div>
				<div class="min-h-24 flex-1 overflow-y-auto" use:minimalScroll>
					{#if !tracks.length}
						<div class="p-3 text-center text-[11px] text-text-faint">
							{clips.length
								? 'This clip is empty. The model’s own clips are listed above.'
								: 'Nothing animated yet. Pick a channel and add it, or use ＋ ▸ Presets.'}
						</div>
					{/if}
					{#each tracks as t (t.id)}
						<div class="flex items-center gap-1 {selTrack?.id === t.id ? 'bg-accent-soft' : ''}">
							<button
								class="min-w-0 flex-1 truncate px-2 py-1 text-left text-xs hover:bg-surface-hover {selTrack?.id === t.id ? 'text-accent-soft-text' : 'text-text-2'}"
								title={isMaterialChannel(t.channel) ? channelLabel(t.channel) + ' — a look channel. A GLB export carries it as KHR_animation_pointer, so a viewer without that extension holds it still' : channelLabel(t.channel)}
								onclick={() => { selId = t.id; selKeys = []; if (compact) phonePane = 'plot'; }}>{channelLabel(t.channel)}</button
							>
							<span class="shrink-0 text-[10px] tabular-nums text-text-faint">{t.keys.length}</span>
							<button class="ui-button-quiet shrink-0 text-ink-bad" title="Remove" aria-label="Remove channel" onclick={() => { if (target) removeTrack(target.uuid, t.id); }}><Icon name="x" size={16} /></button>
						</div>
					{/each}
				</div>

				<!-- F5: the marker list. The band on the plot is for placing and dragging
				     them; this is where they are NAMED, with the same inline rename the
				     clip list uses. Hidden entirely while the clip has none. -->
				{#if clipMarkers.length}
					<div id="animation-marker-list" class="shrink-0 border-t border-border">
						<div class="flex items-center justify-between px-2 pt-1.5">
							<span class="text-[10px] uppercase tracking-wider text-text-faint">Markers</span>
							<span class="text-[10px] text-text-faint">{clipMarkers.length}</span>
						</div>
						<div class="overflow-y-auto p-1" style="max-height: 96px" use:minimalScroll>
							{#each clipMarkers as marker, index (index)}
								{#if markEdit === index}
									<!-- svelte-ignore a11y_autofocus -->
									<input
										class="w-full rounded-sm border border-accent bg-surface-inset px-1 py-0.5 text-xs text-text"
										autofocus
										value={marker.name}
										aria-label="Marker name"
										onblur={(e) => { if (target) updateMarker(target.uuid, index, { name: e.currentTarget.value }); markEdit = -1; }}
										onkeydown={(e) => {
											if (e.key === 'Enter') e.currentTarget.blur();
											else if (e.key === 'Escape') markEdit = -1;
										}}
									/>
								{:else}
									<div class="flex items-center gap-1">
										<button
											class="min-w-0 flex-1 truncate px-2 py-1 text-left text-xs text-text-2 hover:bg-surface-hover"
											title="Go to this marker (double-click to rename)"
											onclick={() => { if (target) scrub(target.uuid, marker.t); }}
											ondblclick={() => (markEdit = index)}>{marker.name}</button
										>
										<span class="shrink-0 text-[10px] tabular-nums text-text-faint">{marker.t.toFixed(2)}s</span>
										<button class="ui-button-quiet shrink-0 text-ink-bad"
											title="Remove marker"
											aria-label="Remove marker"
											onclick={() => { if (target) removeMarker(target.uuid, index); }}><Icon name="x" size={16} /></button
										>
									</div>
								{/if}
							{/each}
						</div>
					</div>
				{/if}
			</div>

			{#if !compact}
				<!-- showhide-v8: the channel list's arrow handle, LOWER than the plot's tool rows so it covers none -->
				<div class="an-handle-hold">
					<PaneHandle
						id="animation-list-toggle"
						edge="left"
						open={listOpen}
						pane={listEl}
						label="the channel list"
						windowKey="animation"
						style="top: 5.5rem; left: 0"
						onclick={() => {
							listOpen = !listOpen;
							writePanelOpen('animationListOpen', listOpen);
						}}
					/>
				</div>
			{/if}
			<!-- CENTRE: the timeline (dope sheet / value graph) -->
			<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
			<div class="flex min-w-0 flex-1 flex-col" class:an-pane-off={compact && phonePane !== 'plot'} data-key-scope="animation" tabindex="-1" bind:this={plotHost} use:keyNav>
				<ScrollStrip class="shrink-0 border-b border-border px-2 py-1 text-[11px] text-text-muted" gap="var(--space-2)" label="Timeline tools" id="animation-plot-tools">
					<button
						class="rounded-sm border px-1.5 py-0.5 {view === 'sheet' ? 'border-accent text-accent-text' : 'border-border'}"
						onclick={() => (view = 'sheet')}>Sheet</button
					>
					<button
						class="rounded-sm border px-1.5 py-0.5 {view === 'graph' ? 'border-accent text-accent-text' : 'border-border'}"
						onclick={() => (view = 'graph')}>Graph</button
					>
				<!-- 1 / 2 arm the transform, the way the digits pick a tool in the mesh
					     editor; they drive both the drag and Shift+arrows -->
					<div class="flex items-center overflow-hidden rounded-sm border border-border">
						<button
							id="animation-mode-move"
							class="px-1.5 py-0.5 {xform === 'move' ? 'bg-accent-soft text-accent-soft-text' : 'hover:bg-surface-hover'}"
							title="Move keys (1)"
							aria-pressed={xform === 'move'}
							onclick={() => (xform = 'move')}>Move</button
						>
						<button
							id="animation-mode-scale"
							class="border-l border-border px-1.5 py-0.5 {xform === 'scale' ? 'bg-accent-soft text-accent-soft-text' : 'hover:bg-surface-hover'}"
							title="Scale keys about the playhead (2)"
							aria-pressed={xform === 'scale'}
							onclick={() => (xform = 'scale')}>Scale</button
						>
					</div>
					<!-- marquee tools, the pair the UV editor offers: a LEFT drag on the plot
					     body draws one over the keys -->
					<div class="flex items-center overflow-hidden rounded-sm border border-border">
						<button
							id="animation-marquee-box"
							class="px-1.5 py-0.5 {marqMode === 'box' ? 'bg-accent-soft text-accent-soft-text' : 'hover:bg-surface-hover'}"
							title="Box select keys (drag a rectangle on the plot; Shift adds)"
							aria-label="Box select"
							aria-pressed={marqMode === 'box'}
							onclick={() => setMarqMode('box')}><Icon name="square-dashed" size={16} aria-hidden="true" /></button
						>
						<button
							id="animation-marquee-lasso"
							class="border-l border-border px-1.5 py-0.5 {marqMode === 'lasso' ? 'bg-accent-soft text-accent-soft-text' : 'hover:bg-surface-hover'}"
							title="Lasso select keys (draw around them on the plot; Shift adds)"
							aria-label="Lasso select"
							aria-pressed={marqMode === 'lasso'}
							onclick={() => setMarqMode('lasso')}><Icon name="lasso" size={16} aria-hidden="true" /></button
						>
					</div>
					<!-- F6: onion skin. A LOCAL viewing aid, off by default, exactly like
					     showColliders — nothing about it replicates or reaches a save. -->
					<button
						id="animation-onion"
						class="rounded-sm border px-1.5 py-0.5 {$showOnionSkin ? 'border-accent text-accent-text' : 'border-border'}"
						title="Onion skin: faint copies of the object at the keys either side of the playhead (local only)"
						aria-label="Onion skin"
						aria-pressed={$showOnionSkin}
						onclick={() => setOnionSkin(!$showOnionSkin)}><Icon name="ghost" size={16} aria-hidden="true" /></button
					>
					<label class="flex items-center gap-1" title="What key times snap to while you drag">
						snap
						<select
							id="animation-snap"
							class="rounded-sm border border-border bg-surface-inset px-1 py-0.5 text-[11px]"
							value={snapMode}
							onchange={(e) => {
								snapMode = e.currentTarget.value;
								safeStorage.setItem('animationSnap', snapMode);
							}}
						>
							<option value="off">off</option>
							<option value="frame">frame ({FPS}fps)</option>
							<option value="0.1">0.1s</option>
							<option value="0.5">0.5s</option>
						</select>
					</label>

					<!-- A/B: loop the seconds you are tuning. It rides the transport, so a
					     peer watching sees the same window. -->
					<div class="flex items-center gap-1">
						<button
							id="animation-mark-in"
							class="rounded-sm border border-border px-1.5 py-0.5 hover:bg-surface-hover"
							title="Set the loop START here (A)"
							onclick={() => target && setRange(target.uuid, curTime, rangeOut > curTime ? rangeOut : null)}
							>A</button
						>
						<button
							id="animation-mark-out"
							class="rounded-sm border border-border px-1.5 py-0.5 hover:bg-surface-hover"
							title="Set the loop END here (B)"
							onclick={() => target && setRange(target.uuid, rangeIn < curTime ? rangeIn : null, curTime)}
							>B</button
						>
						{#if ranged}
							<button
								id="animation-clear-range"
								class="rounded-sm border border-accent px-1.5 py-0.5 text-accent-text hover:bg-surface-hover"
								title="Play the whole clip again ({rangeIn.toFixed(2)}–{rangeOut.toFixed(2)}s now)"
								onclick={() => target && setRange(target.uuid, null, null)}
								>A/B ✕</button
							>
						{/if}
					</div>

					<span
						class="cursor-help text-text-faint"
						title="Double-click empty space adds a key · drag moves it · shift-click builds a selection · RIGHT-CLICK locks the selection to the pointer (click to place, Esc to cancel) · Del removes · ctrl+wheel zooms, wheel pans"
						>?</span
					>
					<div class="flex items-center gap-0.5">
						<button class="rounded-sm border border-border p-0.5 hover:bg-surface-hover" title="Zoom out" aria-label="Zoom out" onclick={() => zoomView(1.4)}><Icon name="zoom-out" size={16} /></button>
						<button class="rounded-sm border border-border p-0.5 hover:bg-surface-hover" title="Zoom in" aria-label="Zoom in" onclick={() => zoomView(1 / 1.4)}><Icon name="zoom-in" size={16} /></button>
						<button id="animation-fit" class="rounded-sm border border-border p-0.5 hover:bg-surface-hover" title="Fit the whole clip" aria-label="Fit" onclick={fitView}><Icon name="maximize-2" size={16} /></button>
					</div>
					<span class="flex-1"></span>
					{#if grabbing}
						<span class="shrink-0 rounded-sm bg-ink-warn/15 px-1.5 py-0.5 text-[10px] font-medium text-ink-warn">
							moving {selKeys.length > 1 ? selKeys.length + ' keys' : 'key'} — click to place, Esc to cancel
						</span>
					{:else if selKeys.length > 1}
						<span class="shrink-0 text-[10px] text-accent-text">{selKeys.length} keys selected</span>
					{/if}
					<span class="truncate font-mono text-[10px] text-text-faint">
						{viewStart.toFixed(2)}–{viewEnd.toFixed(2)}s
					</span>
				</ScrollStrip>
				<!-- NAVIGATOR: the whole clip at a glance with the visible window as a
				     thumb, so a zoomed-in view still shows where it sits and can be
				     dragged along. A native scrollbar cannot do this job — the plot is
				     one screen wide by construction, the zoom is a view WINDOW rather
				     than a wider canvas. -->
				{#if tracks.length}
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						id="animation-navigator"
						class="relative mx-2 mt-1.5 mb-1 h-3 shrink-0 cursor-pointer rounded-full bg-surface-inset"
						style="touch-action: none"
						title="The whole clip — drag the bar to move the visible window"
						onpointerdown={navDown}
					>
					<!-- keyed by INDEX, never by time: two keys legitimately share a time
						     while a multi-selection is dragged through one another, and a
						     duplicate each-key is a THROW in svelte, which took the whole
						     window down — the pane stopped opening at all -->
						{#each tracks as track (track.id)}
							{#each track.keys as key, ki (ki)}
								<span
									class="pointer-events-none absolute top-1/2 h-1 w-px -translate-y-1/2 bg-text-faint/70"
									style="left: {(key.t / Math.max(duration, 0.001)) * 100}%"
								></span>
							{/each}
						{/each}
						<span
							class="pointer-events-none absolute inset-y-0 rounded-full border border-accent/70 bg-accent/25"
							style="left: {(viewStart / Math.max(duration, 0.001)) * 100}%; width: {Math.max(
								2,
								(viewSpan / Math.max(duration, 0.001)) * 100
							)}%"
						></span>
						<span
							class="pointer-events-none absolute inset-y-0 w-px bg-ink-warn"
							style="left: {(Math.min(curTime, duration) / Math.max(duration, 0.001)) * 100}%"
						></span>
					</div>
				{/if}
				<div
					class="min-h-0 flex-1 overflow-x-hidden {view === 'graph' ? 'overflow-y-hidden' : 'overflow-y-auto'} p-2"
					use:minimalScroll
					bind:clientWidth={plotW}
					bind:clientHeight={plotVH}
				>
					{#if !tracks.length}
						<div class="flex h-full items-center justify-center text-center text-sm text-text-faint">
							Add a movement to build a timeline.
						</div>
					{:else}
						<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
						<svg
							bind:this={plotEl}
							id="animation-timeline"
							width={plotAvail}
							height={plotH}
							class="touch-none select-none rounded-sm bg-surface-inset"
							role="application"
							aria-label="Timeline"
							ondblclick={plotDblClick}
							onpointerdown={plotDown}
							onwheel={onPlotWheel}
							onpointerdowncapture={touchDownCapture}
							use:ownMenu={plotContext}
						>
							<!-- ruler: drag anywhere along it to sweep the playhead -->
							<rect
								x="0" y="0" width={plotAvail} height={RULER_H}
								class="cursor-ew-resize an-ruler"
							/>
							{#each ticks as t (t)}
								<line x1={tx(t)} y1={0} x2={tx(t)} y2={plotH} class="an-tick" pointer-events="none" />
								<text x={tx(t) + 2} y={11} font-size="9" class="an-faint" pointer-events="none">{t}s</text>
							{/each}

							<!-- F5: the MARKER band. Only rendered when the clip has markers, so
							     MARK_H is 0 otherwise and the plot below is unchanged. Each marker
							     is a flag in the band plus a full-height line, drawn like A/B. -->
							{#if clipMarkers.length}
								<rect
									id="animation-markers"
									x="0" y={RULER_H} width={plotAvail} height={MARK_H}
									class="an-band" pointer-events="none"
								/>
								{#each clipMarkers as marker, index (index)}
									<line
										x1={tx(marker.t)} y1={RULER_H} x2={tx(marker.t)} y2={plotH}
										class="an-marker-line" stroke-width="1" stroke-dasharray="3 2"
										pointer-events="none"
									/>
									<!-- a wide-enough flag to grab on a touchscreen; the label sits
									     to its right and is not itself a target -->
									<rect
										data-marker={index}
										x={tx(marker.t) - 3} y={RULER_H} width="7" height={MARK_H}
										class="cursor-ew-resize an-marker"
										class:an-sel={markDrag === index}
										onpointerdown={(e) => markerDown(index, e)}
										use:ownMenu={(e) => markerContext(index, e)}
									/>
									<text
										x={tx(marker.t) + 6} y={RULER_H + MARK_H - 3}
										font-size="8" class="an-marker-text" pointer-events="none"
									>{marker.name}</text>
								{/each}
							{/if}

							<!-- everything outside the A/B window is dimmed, the way a video
							     editor shades the part it will not play -->
							{#if ranged}
								{#if rangeIn > viewStart}
									<rect x={tx(viewStart)} y={TOP_H} width={Math.max(0, tx(Math.min(rangeIn, viewEnd)) - tx(viewStart))} height={plotH - TOP_H} class="an-dim" pointer-events="none" />
								{/if}
								{#if rangeOut < viewEnd}
									<rect x={tx(Math.max(rangeOut, viewStart))} y={TOP_H} width={Math.max(0, tx(viewEnd) - tx(Math.max(rangeOut, viewStart)))} height={plotH - TOP_H} class="an-dim" pointer-events="none" />
								{/if}
								<line x1={tx(rangeIn)} y1={0} x2={tx(rangeIn)} y2={plotH} class="an-range-a" stroke-width="1.5" pointer-events="none" />
								<line x1={tx(rangeOut)} y1={0} x2={tx(rangeOut)} y2={plotH} class="an-range-b" stroke-width="1.5" pointer-events="none" />
								<text x={tx(rangeIn) + 2} y={TOP_H + 9} font-size="8" class="an-range-a-text" pointer-events="none">A</text>
								<text x={tx(rangeOut) - 8} y={TOP_H + 9} font-size="8" class="an-range-b-text" pointer-events="none">B</text>
							{/if}

							{#if view === 'sheet'}
								{#each tracks as track, row (track.id)}
									<line
										x1={tx(viewStart)} y1={rowY(row)} x2={tx(viewEnd)} y2={rowY(row)}
										class="an-row"
										class:an-row-sel={selTrack?.id === track.id}
									/>
									{#each track.keys as key, index (index)}
										<rect
											x={tx(key.t) - 4} y={rowY(row) - 4} width="8" height="8"
											transform="rotate(45 {tx(key.t)} {rowY(row)})"
											class="cursor-ew-resize an-key"
											class:an-sel={isKeySelected(track.id, index)}
											onpointerdown={(e) => keyDown(e, track.id, index)}
											use:ownMenu={(e) => keyContext(e, track.id, index)}
										/>
										{#if coarse}
											<circle
												cx={tx(key.t)} cy={rowY(row)} r="11"
												class="an-hit"
												onpointerdown={(e) => keyDown(e, track.id, index)}
												use:ownMenu={(e) => keyContext(e, track.id, index)}
											/>
										{/if}
									{/each}
								{/each}
							{:else if selTrack}
								<path d={curve} fill="none" class="an-curve" stroke-width="2" />
								<!-- F4: the easing of the segment leaving the edited key, dragged in
								     place. Drawn BEFORE the keys deliberately: an ease of [0, 0] puts P1
								     exactly ON its key, and the later sibling wins the press (the SVG
								     hit-stealing rule this batch already paid for), which would leave
								     the key itself ungrabbable. The key is the primary object; when a
								     tangent hides under one, the numeric pad is the way in. -->
								{#if tangents}
									<g data-anim-tangents="1">
										<line
											x1={tangents.from.x} y1={tangents.from.y} x2={tangents.p1.x} y2={tangents.p1.y}
											class="an-tangent-line" stroke-width="1" stroke-dasharray="2 2" pointer-events="none"
										/>
										<line
											x1={tangents.to.x} y1={tangents.to.y} x2={tangents.p2.x} y2={tangents.p2.y}
											class="an-tangent-line" stroke-width="1" stroke-dasharray="2 2" pointer-events="none"
										/>
										<circle
											id="animation-tangent-1"
											cx={tangents.p1.x} cy={tangents.p1.y} r="4.5"
											class="an-tangent {tangents.flat ? 'cursor-ew-resize' : 'cursor-grab'}"
											onpointerdown={(e) => tangentDown(0, e)}
										/>
										{#if coarse}<circle cx={tangents.p1.x} cy={tangents.p1.y} r="14" class="an-hit" onpointerdown={(e) => tangentDown(0, e)} />{/if}
										<circle
											id="animation-tangent-2"
											cx={tangents.p2.x} cy={tangents.p2.y} r="4.5"
											class="an-tangent {tangents.flat ? 'cursor-ew-resize' : 'cursor-grab'}"
											onpointerdown={(e) => tangentDown(1, e)}
										/>
										{#if coarse}<circle cx={tangents.p2.x} cy={tangents.p2.y} r="14" class="an-hit" onpointerdown={(e) => tangentDown(1, e)} />{/if}
									</g>
								{/if}
								{#each selTrack.keys as key, index (index)}
									<circle
										cx={tx(key.t)} cy={vy(key.v)} r="5"
										class="cursor-move an-key"
										class:an-sel={isKeySelected(selTrack.id, index)}
										onpointerdown={(e) => keyDown(e, selTrack.id, index)}
										use:ownMenu={(e) => keyContext(e, selTrack.id, index)}
									/>
									{#if coarse}
										<circle
											cx={tx(key.t)} cy={vy(key.v)} r="14"
											class="an-hit"
											onpointerdown={(e) => keyDown(e, selTrack.id, index)}
											use:ownMenu={(e) => keyContext(e, selTrack.id, index)}
										/>
									{/if}
								{/each}
								<text x={PAD_L} y={TOP_H + 10} font-size="9" class="an-faint">
									{dispVal(range.hi, selTrack.channel)}
								</text>
								<text x={PAD_L} y={TOP_H + GRAPH_H - 2} font-size="9" class="an-faint">
									{dispVal(range.lo, selTrack.channel)}
								</text>
							{/if}

							<!-- playhead -->
							<line
								x1={tx(Math.min(curTime, duration))} y1={0}
								x2={tx(Math.min(curTime, duration))} y2={plotH}
							class="an-playhead" stroke-width="1.5"
							/>

							<!-- the live marquee, on top of everything and never a pointer target -->
							{#if marq && marqMoved}
								<rect
									id="animation-marquee"
									x={Math.min(marq.x0, marq.x1)} y={Math.min(marq.y0, marq.y1)}
									width={Math.abs(marq.x1 - marq.x0)} height={Math.abs(marq.y1 - marq.y0)}
									class="an-marquee"
									stroke-width="1" stroke-dasharray="4 3" pointer-events="none"
								/>
							{:else if lasso.length > 1 && marqMoved}
								<polygon
									id="animation-lasso"
									points={lasso.map(([x, y]) => x + ',' + y).join(' ')}
									class="an-marquee"
									stroke-width="1" stroke-dasharray="4 3" pointer-events="none"
								/>
							{/if}
						</svg>
					{/if}
				</div>

			</div>

			{#if compact && phonePane === 'clip'}
				<div class="min-w-0 flex-1 overflow-y-auto p-2" use:minimalScroll>{@render clipSettings(true)}</div>
			{/if}
			{#if !compact}
				<div class="an-handle-hold">
					<PaneHandle
						id="animation-key-toggle"
						edge="right"
						open={keyOpen}
						pane={keyEl}
						label="the key properties"
						role="info"
						windowKey="animation"
						style="top: 5.5rem; right: 0"
						onclick={() => {
							keyOpen = !keyOpen;
							writePanelOpen('animationKeyOpen', keyOpen);
						}}
					/>
				</div>
			{/if}
			<!-- RIGHT: selected key + the easing that leaves it -->
			<div
				class="w-52 shrink-0 overflow-y-auto border-l border-border p-2"
				class:an-pane-full={compact}
				class:an-pane-off={compact ? phonePane !== 'key' : !keyOpen}
				bind:this={keyEl}
				use:minimalScroll
			>
				{#if selTrack}
					<div class="ui-section-label">Movement</div>
					<label class="mb-2 block text-[11px] text-text-muted">
						Channel
						<select
							class="mt-0.5 w-full rounded-sm border border-border bg-surface-inset px-1 py-1 text-xs text-text-2"
							value={selTrack.channel}
							onchange={(e) => target && updateTrack(target.uuid, selTrack.id, { channel: e.currentTarget.value })}
						>
							{#each channelChoices as c}<option value={c}>{channelLabel(c)}</option>{/each}
						</select>
					</label>

					{#if selKeyObj && selKey}
						<div class="ui-section-label">Key {selKey[1] + 1} / {selTrack.keys.length}</div>
						<div class="mb-2 grid grid-cols-2 gap-2">
							<label class="text-[11px] text-text-muted">
								Time (s)
								<DragRow
									id="animation-key-time"
									step={0.005}
									decimals={3}
									min={0}
									value={Math.round(selKeyObj.t * 1000) / 1000}
									onscrubstart={() => target && beginAnimGesture(target.uuid, 'Key time')}
									onscrubend={() => endAnimGesture()}
									onchange={(/** @type {number} */ v) => selKey && setKeyTime(selKey[1], String(v))}
								/>
							</label>
							<label class="text-[11px] text-text-muted">
								Value{isRot(selTrack.channel) ? ' (deg)' : ''}
								<DragRow
									id="animation-key-value"
									step={0.01}
									decimals={3}
									value={dispVal(selKeyObj.v, selTrack.channel)}
									onscrubstart={() => target && beginAnimGesture(target.uuid, 'Key value')}
									onscrubend={() => endAnimGesture()}
									onchange={(/** @type {number} */ v) => selKey && setKeyVal(selKey[1], String(v))}
								/>
							</label>
						</div>
						<button
							class="mb-2 w-full rounded-sm border border-border px-1.5 py-0.5 text-[11px] text-text-2 hover:bg-surface-hover"
							onclick={() => { if (target && selKey) { removeKey(target.uuid, selKey[0], selKey[1]); selKeys = []; } }}
						>Remove key</button>
					{:else}
						<div class="mb-2 text-[11px] text-text-faint">
							{selTrack.keys.length} keys — click one to edit its time and value.
						</div>
					{/if}

					{#if !STEPPED.has(selTrack.channel)}
						<div class="ui-section-label">
							Easing out of key {selKey ? selKey[1] + 1 : 1}
						</div>
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<svg bind:this={svgEl} width={SIZE} height={SIZE} viewBox="0 0 {SIZE} {SIZE}" class="touch-none rounded-sm bg-surface-inset">
							<rect x={PAD} y={PAD} width={INNER} height={INNER} fill="none" class="an-ease-box" />
							<!-- the box spans the OVERSHOOT range, so mark the unit band: without
							     these two lines a control point at y=1 looks like an arbitrary
							     spot rather than "level with the next key" -->
							<line x1={PAD} y1={sy(0)} x2={PAD + INNER} y2={sy(0)} class="an-ease-guide" />
							<line x1={PAD} y1={sy(1)} x2={PAD + INNER} y2={sy(1)} class="an-ease-guide" />
							<line x1={sx(0)} y1={sy(0)} x2={sx(1)} y2={sy(1)} class="an-ease-guide" stroke-dasharray="3 3" />
							<line x1={sx(0)} y1={sy(0)} x2={sx(segEase[0])} y2={sy(segEase[1])} class="an-ease-arm" />
							<line x1={sx(1)} y1={sy(1)} x2={sx(segEase[2])} y2={sy(segEase[3])} class="an-ease-arm" />
							<path
								d="M {sx(0)} {sy(0)} C {sx(segEase[0])} {sy(segEase[1])} {sx(segEase[2])} {sy(segEase[3])} {sx(1)} {sy(1)}"
								fill="none" class="an-curve" stroke-width="2"
							/>
							<circle cx={sx(0)} cy={sy(0)} r="3" class="an-ease-end" />
							<circle cx={sx(1)} cy={sy(1)} r="3" class="an-ease-end" />
							<circle class="cursor-grab an-ease-handle" cx={sx(segEase[0])} cy={sy(segEase[1])} r="6" onpointerdown={(e) => onHandleDown(0, e)} />
							<circle class="cursor-grab an-ease-handle" cx={sx(segEase[2])} cy={sy(segEase[3])} r="6" onpointerdown={(e) => onHandleDown(1, e)} />
						</svg>
						<div class="mt-1 flex flex-wrap gap-1">
							{#each Object.keys(EASINGS) as name}
								<button class="rounded-sm border border-border px-1.5 py-0.5 text-[10px] text-text-2 hover:bg-surface-hover" onclick={() => applyEasing(name)}>{name}</button>
							{/each}
						</div>
					{:else}
						<div class="text-[11px] text-text-faint">
							{channelLabel(selTrack.channel)} is stepped: it holds each key's value until the next
							one, so there is no curve to shape.
						</div>
					{/if}
				{:else}
					<div class="text-[11px] text-text-faint">Select a movement on the left.</div>
				{/if}
			</div>
		</div>
	{/if}
{/snippet}

{#if !$animationClose}
	{#if docked}
		<div
			id="animation-dock"
			use:noNativeMenu
			class="fixed inset-x-0 bottom-0 tp-ui tp-dock-panel flex flex-col p-2 {dockVisible ? '' : 'hidden'}"
			data-dock-pane={$dockPaneOf['animation']}
			style="z-index: var(--z-dock); height: {$dockHeight}px"
			data-key-scope="panel"
			role="region"
			aria-label="Animation (docked)"
		>
			<div
				class="resize-cue absolute -top-1 left-0 right-0 z-28 h-2 cursor-ns-resize hover:bg-accent/30"
				style="touch-action: none"
				title="Drag to resize"
				onpointerdown={startResize}
				onpointermove={doResize}
				onpointerup={endResize}
			></div>
			<DockTabs />
			<!-- 40 F7/F8: no ✕ and no undock here any more (the tab carries ✕, the dock's own
			     chrome carries undock), and the object's NAME is one ellipsized line: on a
			     phone-narrow editor it moves to its own row above the pane switch, so a long
			     name can never push the controls apart (B2ack-wall-super). -->
			{#if compact && target}
				<div class="tp-dock-crumb" id="animation-name-row">
					<span class="tp-dock-title">Animation</span>
					<span class="tp-dock-sub" id="animation-target-name" use:fullName>{target.name || 'object'}</span>
				</div>
				<div class="flex w-full shrink-0 items-center gap-2 pb-1">{@render paneSwitch()}</div>
			{:else}
				<div class="flex min-w-0 shrink-0 items-center gap-2 pb-1">
					<span class="tp-dock-title">Animation</span>
					<span class="tp-dock-sub" id="animation-target-name" use:fullName>{target ? target.name || 'object' : 'no selection'}</span>
				</div>
			{/if}
			<div class="flex min-h-0 flex-1 flex-col">
				{@render body()}
			</div>
		</div>
	{:else}
		<div
			id="animation-window"
			use:noNativeMenu
			class="ui-panel tp-ui tp-window fixed flex flex-col overflow-hidden"
			use:dragWindow={{ key: 'animation', defaultRect: { left: 200, top: 120 } }}
			use:focusStack={'animation'}
			use:tabbable={{ key: 'animation', title: 'Animation', openStore: animationClose, isOpen: (v) => !v, close: () => animationClose.set(true) }}
			use:bottomDockable={{ key: 'animation' }}
			style="z-index: var(--z-window); max-width: 96vw; max-height: 88vh"
			style:width="{effW}px"
			style:height="{effH}px"
		>
			<!-- 38 R6: the one window header (ui/WindowChrome, tool) -->
			<WindowChrome
				size="tool"
				bare
				body={false}
				title="Animation"
				headerClass="ui-panel-header move-handle cursor-move select-none"
				onclose={() => animationClose.set(true)}
				closeLabel="Close"
				closeAttrs={{ title: 'Close' }}
			>
				{#snippet heading()}
					<span class="wc-label">Animation</span>
					<span class="wc-sub" id="animation-target-name" use:fullName>{target ? target.name || 'object' : 'no selection'}</span>
					<span class="flex-1"></span>
				{/snippet}
				{#snippet actions()}
					<HeadDockPop key="animation" title="Animation" ondock={() => setDocked(true)} />
				{/snippet}
			</WindowChrome>
			{#if compact && target}<div class="flex w-full shrink-0 items-center gap-2 px-2 py-1">{@render paneSwitch()}</div>{/if}
			{@render body()}
			<div
				class="resize-cue absolute bottom-0 right-0 z-10 h-3.5 w-3.5 cursor-se-resize rounded-tl bg-border-strong/40"
				style="touch-action: none"
				title="Drag to resize · double-click to reset size"
				onpointerdown={startWinResize}
				onpointermove={doWinResize}
				onpointerup={endWinResize}
				ondblclick={resetWinSize}
			></div>
		</div>
	{/if}
{/if}

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menu.items} sizeKey="animation" on:close={() => (menu = null)} />
{/if}

<style>
	/* 38 R11: the timeline and easing-curve chrome paint from the tokens (SVG presentation
	   attributes cannot take var(), so the colours live here as CSS fill/stroke). */
	.an-ruler { fill: color-mix(in srgb, var(--surface-1) 80%, transparent); }
	.an-tick { stroke: color-mix(in srgb, var(--border-strong) 60%, transparent); }
	.an-faint { fill: var(--text-faint); }
	.an-band { fill: color-mix(in srgb, var(--bg-app) 70%, transparent); }
	.an-dim { fill: color-mix(in srgb, var(--bg-app) 55%, transparent); }
	.an-marker-line { stroke: color-mix(in srgb, var(--icon-audio) 55%, transparent); }
	.an-marker { fill: var(--icon-audio); }
	.an-marker-text { fill: var(--icon-audio); }
	.an-range-a { stroke: color-mix(in srgb, var(--ink-good) 90%, transparent); }
	.an-range-b { stroke: color-mix(in srgb, var(--ink-bad) 90%, transparent); }
	.an-range-a-text { fill: var(--ink-good); }
	.an-range-b-text { fill: var(--ink-bad); }
	.an-row { stroke: color-mix(in srgb, var(--border-strong) 80%, transparent); }
	.an-row-sel { stroke: color-mix(in srgb, var(--accent) 50%, transparent); }
	.an-key { fill: var(--accent-text); stroke: var(--bg-app); }
	/* a selected key (and a marker being dragged) — the state animation-curves reads */
	.an-sel { fill: var(--ink-warn); }
	.an-curve { stroke: var(--accent-text); }
	.an-tangent-line { stroke: color-mix(in srgb, var(--accent) 70%, transparent); }
	.an-tangent { fill: var(--accent); stroke: var(--bg-app); }
	.an-playhead { stroke: color-mix(in srgb, var(--ink-warn) 90%, transparent); }
	.an-marquee {
		fill: color-mix(in srgb, var(--accent) 12%, transparent);
		stroke: color-mix(in srgb, var(--accent) 90%, transparent);
	}
	.an-ease-box { stroke: color-mix(in srgb, var(--border-strong) 90%, transparent); }
	.an-ease-guide { stroke: color-mix(in srgb, var(--border-strong) 60%, transparent); }
	.an-ease-arm { stroke: color-mix(in srgb, var(--accent-text) 50%, transparent); }
	.an-ease-end { fill: var(--text-faint); }
	.an-ease-handle { fill: var(--accent); }
	/* a finger's hit area around a key or handle: painted nowhere, hit everywhere inside */
	.an-hit { fill: transparent; pointer-events: all; }
	/* compact (NOTES-38 #35): the one visible pane takes the whole width */
	.an-pane-full { width: auto; flex: 1 1 auto; border-left: 0; border-right: 0; }
	.an-pane-off { display: none; }
	/* showhide-v8: the pane handles hang from zero-width holders (no margin) */
	.an-handle-hold { position: relative; flex: 0 0 0; width: 0; z-index: 6; }
	/* phone-polish item 5: on a touch screen the clip settings and the timeline tools WRAP instead of
	   scrolling sideways — in landscape on the HONOR, Loop mode and Fit sat past the edge of a strip
	   nobody knew to swipe */
	@media (pointer: coarse) {
		:global(#animation-settings),
		:global(#animation-plot-tools) {
			flex-wrap: wrap;
			overflow-x: visible;
			row-gap: 4px;
		}
		.an-clip-row {
			flex-wrap: wrap;
			row-gap: 4px;
		}
	}
	/* the Clip pane: the transport's clip settings, wrapped into rows instead of one strip */
	.an-clip-pane { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); align-items: center; gap: var(--space-2) var(--space-3); }
</style>
