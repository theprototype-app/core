import { writable, get } from 'svelte/store';
import {
	vrMenuOpen,
	showGrid,
	selectedObject,
	vrWireframeSelection,
	vrEditMenuOpen,
	vrSnapMenuOpen,
	vrToolMode,
	worldRig,
	editorMode,
	vrMenuHand
} from '../../stores/sceneStore';
import { playingHere } from '../playHere'; // 60 Q1 (a near-leaf: playSpawn / playMode / stores)
import { environment, setEnvironment, ENVIRONMENT_PRESETS } from '../environment';
import { simulating, remoteSimulating, toggleSimulation } from '../physics';
import { setMicMode, vrMicMode } from '../voiceChat';
import { duplicateSelection, deleteSelection, groupSelection, selectionUuids } from '../objectActions';
import { savePrefab, savePrefabSelection } from '../prefabs';
import { perfContext } from '../perf/perfMarks.js'; // 34 PF: an import-free leaf
import { stopPerfWatchers } from '../perfWatchStore.js'; // a leaf: Stop for a live watch
import { vrDollhouseOpen, vrSculptActive, vrPaintActive } from './worldStores.js'; // 37: a leaf
import { sculptOp, sculptMode } from '../terrainSculpt';
import { paintLayer } from '../terrainPaint';
import { isProxyCarrier } from '../proxyCarrier.js'; // 102-int-2
import { registerMeasureRings, registerArrangeRings } from './buildRings.js'; // 52 V1/V2
import { primitivesCatalog } from '../primitivesCatalog';
import { startPeopleRing } from './peopleRing.js'; // 55 A9
import { roomScanAvailable } from './roomScanEntry.js'; // 104 D1
import * as THREE from 'three';
import { bareHandPose, eyesOf, facingEyes, justBare } from './handMenuPose.js';
import { askPlace, panelPlace, wantsFront, strayed, FRONT_M, FRONT_DROP_M, FRONT_SCALE, FRONT_LIFT_REF } from './menuPlaceCore.js';
import { rearmShown } from './cardArm.js';
import { vrMenuPlace } from './prefs.js';
import { oneHandedHand } from './bindings.js';
import { isTrackedHand } from './handInput.js';

// D4 (roadmap 13): selection-set helpers for the Edit ring — counted labels
// act on the whole SET (parity with the desktop object menu, U-2)
function selCount() {
	return selectionUuids().length;
}
/** 57.4: does the lone selection carry a spline record? */
function isSplineSelection() {
	const object = /** @type {any} */ (get(selectedObject));
	return !!object?.userData?.spline?.points?.length;
}
/** 37 R3: the Add menu's Architecture items (label + /create command), shared by the VR Architecture ▸ ring */
export function archCatalogItems() {
	return primitivesCatalog.find((g) => g.group === 'Architecture')?.items ?? [];
}

/** @param {string} label */
function archIcon(label) {
	return label.startsWith('Wall') ? 'brick-wall' : label.includes('oor') ? 'door-open' : label.includes('indow') ? 'grid-2x2' : 'door-stairwell';
}

/** 52 (V5): is the local world rig off life size (scaled, turned or moved by the two-grip gesture)? */
export function worldOffLifeSize() {
	const rig = /** @type {any} */ (get(worldRig));
	if (!rig) return false;
	const q = rig.quaternion;
	return Math.abs(rig.scale.x - 1) > 1e-3 || rig.position.lengthSq() > 1e-6 || Math.abs(Math.abs(q.w) - 1) > 1e-6;
}

/** 37 R9: is the lone selection a Terrain (its Selected ring offers Sculpt terrain instead of Edit mesh)? */
function isTerrainSelection() {
	return !!(/** @type {any} */ (get(selectedObject))?.userData?.terrain);
}
function countSuffix() {
	const n = selCount();
	return n > 1 ? ` (${n})` : '';
}

// VR radial menu v2 (74): a flat 8-sector base ring with nested sub-rings.
// Entries live in a registry so modules and later phases can add their own
// (registerVRMenuEntry, exposed through the module SDK). vrControls owns the
// input side (hover ray/stick, activation, haptics); VRMenu.svelte renders
// whatever ring is active. Sector-hit math is pure and exported for tests.

// ---- ring geometry constants (meters, menu-local) ----
// 99: ~50% smaller than v2 — the ring rides ON the controller now. 36: a little wider (0.105 -> 0.12 m)
// so a sector holds an icon AND a two-line label that stays readable (the labels used to collide)
export const RING_INNER = 0.028;
export const RING_OUTER = 0.12;
export const HUB_RADIUS = 0.024;
const SECTOR_GAP = 0.05; // radians trimmed off each sector edge

// controller anchoring (99): the ring's center sits at the thumbstick and the
// ring lies in the top-button plane, tilted back from the grip axis
const ANCHOR_OFFSET = [0, 0.014, -0.05];
const ANCHOR_TILT_X = -Math.PI * 0.3; // ~-54° — matches a resting controller top

/**
 * World pose for the menu given the menu-hand controller pose (99). Pure —
 * the caller feeds THREE vectors/quaternions; tested headlessly.
 * @param {any} THREE_NS three namespace @param {any} controllerPos @param {any} controllerQuat
 */
export function menuPoseFromController(THREE_NS, controllerPos, controllerQuat) {
	const offset = new THREE_NS.Vector3(...ANCHOR_OFFSET).applyQuaternion(controllerQuat);
	const tilt = new THREE_NS.Quaternion().setFromAxisAngle(
		new THREE_NS.Vector3(1, 0, 0),
		ANCHOR_TILT_X
	);
	return {
		position: controllerPos.clone().add(offset),
		quaternion: controllerQuat.clone().multiply(tilt)
	};
}

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _lift = new THREE.Vector3();

const _m = new THREE.Matrix4();
/**
 * Where a panel that stands in front is NOW: it was placed in the play space of that moment, and the play space
 * moves and turns with a teleport, a stick walk or a snap turn (each makes a new reference space). The old
 * space's pose in the current one carries the panel along, so it stays where it stood around the person.
 * @param {any} renderer @param {{position: any, quaternion: any, space: any, world: any}} anchor
 */
function carried(renderer, anchor) {
	const now = renderer.xr.getReferenceSpace();
	const frame = renderer.xr.getFrame?.();
	if (!frame || !anchor.space || !now) return anchor.world;
	if (anchor.space === now) return (anchor.world = { position: anchor.position, quaternion: anchor.quaternion });
	const pose = frame.getPose(anchor.space, now);
	if (!pose) return anchor.world;
	_m.fromArray(pose.transform.matrix);
	const o = pose.transform.orientation;
	return (anchor.world = { position: anchor.position.clone().applyMatrix4(_m), quaternion: new THREE.Quaternion(o.x, o.y, o.z, o.w).multiply(anchor.quaternion) });
}

/** in front of the person, upright, turned to the eyes: the asset browser's pinned place @param {any} renderer */
function frontAnchor(renderer) {
	const eyes = eyesOf(renderer);
	const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(renderer.xr.getCamera().getWorldQuaternion(_q)).setY(0);
	if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
	const position = eyes.clone().addScaledVector(fwd.normalize(), FRONT_M);
	position.y -= FRONT_DROP_M;
	// upright: turned to the person, not tipped toward the eyes
	return { position, quaternion: facingEyes(position, eyes.setY(position.y)) };
}

/** the pose of a panel with no place yet: far under the floor and too small to see or to hit */
const NO_PLACE = { position: new THREE.Vector3(0, -1000, 0), quaternion: new THREE.Quaternion(), bareHand: true, scale: 1e-6 };

/**
 * The menu pose at a controller slot, for applyWindowPose. Null without a live session or slot.
 * @param {any} renderer @param {number} index controllerIndexFor(hand) @param {number} lift metres over the ring's place
 * @param {string} panel the asking panel's own name: each panel knows whether it had a place
 * @returns {{position: any, quaternion: any, bareHand?: boolean, front?: boolean, scale?: number} | null}
 */
export function handMenuPose(renderer, index, lift, panel) {
	if (!renderer.xr.isPresenting || !renderer.xr.getSession()) return null;
	// the one rule of where a hand panel stands (menuPlaceCore.js): with one hand only, in front and staying
	const place = askPlace(wantsFront(get(vrMenuPlace), !!oneHandedHand(), get(vrMenuHand)));
	const mine = panelPlace(panel);
	if (place.front) {
		mine.take();
		let at = place.anchor && carried(renderer, place.anchor);
		if (at) {
			// left behind (walked away from it, or turned the back on it): it comes in front once more
			const eyes = eyesOf(renderer);
			const to = _p.subVectors(at.position, eyes).setY(0);
			const fwd = _lift.set(0, 0, -1).applyQuaternion(renderer.xr.getCamera().getWorldQuaternion(_q)).setY(0);
			if (strayed(performance.now(), to.length(), fwd.dot(to) < 0)) at = null;
		}
		if (!at) {
			at = frontAnchor(renderer);
			place.set({ position: at.position, quaternion: at.quaternion, space: renderer.xr.getReferenceSpace(), world: at });
			rearmShown(); // an ask on a panel that just took a new place waits again (cardArm.js)
		}
		return { position: at.position.clone().setY(at.position.y + (lift - FRONT_LIFT_REF) * FRONT_SCALE), quaternion: at.quaternion.clone(), bareHand: true, front: true, scale: FRONT_SCALE };
	}
	// the hand it rides is not there: a panel that never had a place is not drawn (it sat at the floor origin),
	// one that had keeps it
	if (index < 0) return mine.had ? (mine.take(), null) : NO_PLACE;
	if (!mine.had) rearmShown(); // an ask nobody could see until now waits from here
	mine.take();
	const controller = renderer.xr.getController(index);
	controller.getWorldPosition(_p);
	const hand = controller.userData?.handedness;
	const bare = isTrackedHand(index);
	if (justBare(hand, bare, performance.now()) && mine.had) return null; // it keeps its place
	if (bare) return bareHandPose(_p, eyesOf(renderer), hand, lift);
	controller.getWorldQuaternion(_q);
	const pose = menuPoseFromController(THREE, _p, _q);
	if (lift) pose.position.add(_lift.set(0, lift, 0).applyQuaternion(_q));
	return pose;
}

/** EDIT-17: the shared row colour of the VR side-menus (hover, active, danger, sub-row, plain) @param {{action: string, active?: boolean, danger?: boolean, sub?: boolean}} row @param {string | null | undefined} hovered */
export function sideMenuRowColor(row, hovered) {
	// tokens-ok-begin: three.js material / troika Text colours of a WebXR headset panel (meshes cannot read CSS var())
	if (hovered === row.action) return '#ff4000';
	if (row.active) return '#2f81f7';
	if (row.danger) return '#5a2a2a';
	if (row.sub) return '#1f2530';
	return '#2a2f38';
	// tokens-ok-end
}

// play-diet-195: the registry + ring navigation live in a boot leaf; re-exported so every importer is unchanged
import { registry, vrMenuPressed, activeRing, ringVersion, pushRing, popRing, resetRings, registerVRMenuEntry, unregisterVRMenuEntry, ringEntries, findMenuEntry } from './menuRegistry.js';
export { vrMenuPressed, activeRing, ringVersion, pushRing, popRing, resetRings, registerVRMenuEntry, unregisterVRMenuEntry, ringEntries, findMenuEntry } from './menuRegistry.js';

/** The stats card rides the hand OPPOSITE the menu hand (102) @param {string} menuHand */
export function statsHand(menuHand) {
	return menuHand === 'right' ? 'left' : 'right';
}

/**
 * The center hub doubles as Close (base ring), Edit ▸ (base ring with a
 * selection — renamed from 'Object' in 109, it read too close to 'Objects')
 * or Back (sub-rings).
 * @param {string} ring @param {boolean} hasSelection
 */
export function hubEntry(ring, hasSelection) {
	if (ring !== 'root') return { id: 'back', label: 'Back', icon: 'arrow-left' };
	// 36: "Selected" — the desktop viewport menu's name for what acts on the selection
	if (hasSelection) return { id: 'nav:object', label: 'Selected', icon: 'box' };
	return { id: 'close', label: 'Close', icon: 'x' };
}

/** 36: the title shown under the hub for each ring (the label of the sector that opens it) @param {string} ring */
export function ringTitle(ring) {
	if (ring === 'root') return '';
	if (ring === 'object') return 'Selected';
	if (ring === 'sculpt') return 'Sculpt terrain'; // 37 R9: opened by a session, not a ▸ sector
	if (ring === 'measure') return 'Measure'; // 52 V1: opened by the tool, not a ▸ sector
	for (const list of registry.values()) {
		const opener = list.find((e) => e.ring === ring);
		if (opener) return typeof opener.label === 'function' ? opener.label() : opener.label;
	}
	return ring;
}

/** 36 (T1): the stable tour id of a radial entry — `radial:<id>` (the hub is `radial:hub`) @param {string} id */
export function radialTourId(id) {
	return 'radial:' + id;
}

/** 36: the label / icon of an entry as text (they may be functions) @param {any} entry */
export function entryLabel(entry) {
	return typeof entry?.label === 'function' ? entry.label() : (entry?.label ?? '');
}
/** @param {any} entry */
export function entryIcon(entry) {
	return typeof entry?.icon === 'function' ? entry.icon() : (entry?.icon ?? null);
}

/**
 * Which sector a menu-local point hits. Sector 0 is centered at 12 o'clock,
 * counting clockwise. Returns an index, 'hub' inside the center, or null.
 * @param {number} x @param {number} y @param {number} count
 */
export function sectorFromPoint(x, y, count, inner = RING_INNER, outer = RING_OUTER) {
	const r = Math.hypot(x, y);
	if (r <= HUB_RADIUS) return 'hub';
	if (r < inner || r > outer || count <= 0) return null;
	// atan2(x, y) is 0 at 12 o'clock and grows clockwise (for y-up coords)
	let angle = Math.atan2(x, y);
	if (angle < 0) angle += Math.PI * 2;
	const step = (Math.PI * 2) / count;
	return Math.floor(((angle + step / 2) % (Math.PI * 2)) / step);
}

/**
 * Thumbstick deflection -> sector (74.1). xr-standard sticks report +y as
 * DOWN, so the y axis flips. Returns null inside the deadzone.
 * @param {number} x @param {number} y @param {number} count
 */
export function sectorFromStick(x, y, count, deadzone = 0.5) {
	if (Math.hypot(x, y) < deadzone || count <= 0) return null;
	let angle = Math.atan2(x, -y);
	if (angle < 0) angle += Math.PI * 2;
	const step = (Math.PI * 2) / count;
	return Math.floor(((angle + step / 2) % (Math.PI * 2)) / step);
}

/**
 * Render layout of sector i of n: THREE.RingGeometry theta window (measured
 * counter-clockwise from +X) plus the label centroid.
 * @param {number} i @param {number} count
 */
export function sectorLayout(i, count) {
	const step = (Math.PI * 2) / count;
	// sector centered at 12 o'clock minus i steps (clockwise)
	const center = Math.PI / 2 - i * step;
	const rMid = (RING_INNER + RING_OUTER) / 2;
	return {
		thetaStart: center - step / 2 + SECTOR_GAP / 2,
		thetaLength: step - SECTOR_GAP,
		labelX: Math.cos(center) * rMid,
		labelY: Math.sin(center) * rMid
	};
}

// ---- built-in rings ----
// 36 (U3): THE RING RULES. Root = categories + the four things used every minute (undo, redo, chat,
// objects); a ▸ sector opens a ring; a ring's sectors ACT (or open one more ring of choices) — so every
// entry, every VR setting included, is at most two levels deep, and the hub is always Back (or Close /
// Selected on the root). Names, icons and order follow the desktop menus: the viewport menu (Add, Undo,
// Redo, Ping), the object menu (Duplicate · Group · Properties · Edit mesh · Save · Delete LAST), the
// burger menu (Settings), Tools (Draw mode, Simulate physics). The Settings rings are built from the one
// settings table (vr/settingsSchema.js) by vr/settingsRings.js.

function registerBuiltins() {
	// base ring (8 sectors, clockwise from 12): Undo sits LEFT of Redo, the desktop menu's reading order
	registerVRMenuEntry({ id: 'objects', label: 'Objects', icon: 'list', order: 0 });
	registerVRMenuEntry({ id: 'nav:add', label: 'Add', icon: 'plus', order: 1, ring: 'add' });
	registerVRMenuEntry({ id: 'nav:scene', label: 'Scene', icon: 'sliders-horizontal', order: 2, ring: 'scene' });
	registerVRMenuEntry({ id: 'nav:tools', label: 'Tools', icon: 'wrench', order: 3, ring: 'tools' });
	registerVRMenuEntry({ id: 'redo', label: 'Redo', icon: 'redo-2', order: 4 });
	registerVRMenuEntry({ id: 'undo', label: 'Undo', icon: 'undo-2', order: 5 });
	registerVRMenuEntry({ id: 'chat', label: 'Chat', icon: 'message-square', order: 6 });
	registerVRMenuEntry({ id: 'nav:settings', label: 'Settings', icon: 'settings', order: 7, ring: 'settings' });
	// 52 (V5): the way back from a miniature, one press from the root — only while the world is off 1:1
	registerVRMenuEntry({ id: 'world:back', label: 'Back to 1:1', icon: 'maximize', order: 8, closes: true, visible: () => worldOffLifeSize() });

	// Tools ▸ (214 + 36) — the trigger tool mode, Ping, the simulation (desktop: Tools ▸ Simulate physics)
	// and the profiler
	registerVRMenuEntry({ id: 'tool:select', group: 'tools', label: 'Select', icon: 'mouse-pointer-2', order: 0, active: () => get(vrToolMode) === 'select' });
	registerVRMenuEntry({ id: 'tool:box', group: 'tools', label: 'Box select', icon: 'square-dashed', order: 1, active: () => get(vrToolMode) === 'box' });
	registerVRMenuEntry({ id: 'tool:draw', group: 'tools', label: 'Draw mode', icon: 'pen-tool', order: 2, active: () => get(vrToolMode) === 'draw' });
	// Ping (U-1): ARMS a one-shot — the next trigger pings the pointed spot (D6)
	registerVRMenuEntry({ id: 'ping', group: 'tools', label: 'Ping', icon: 'radar', order: 3 });
	// PFX-C: start/stop the scene simulation from VR (greyed while a REMOTE peer runs it)
	registerVRMenuEntry({
		id: 'physics',
		group: 'tools',
		label: () => (get(simulating) || get(remoteSimulating) ? 'Stop physics' : 'Simulate physics'),
		icon: () => (get(simulating) || get(remoteSimulating) ? 'square' : 'play'),
		order: 4,
		active: () => get(simulating),
		disabled: () => !!get(remoteSimulating),
		action: () => toggleSimulation()
	});

	// 60 Q1: PLAY HERE — Interact (the headset's Play) from where you stand, facing where you look;
	// the same entry (or the mode button) brings you back to Edit where you were. The press is paid
	// on the next XR frame (vr/modes.js), so the dynamic import's microtask costs nothing.
	registerVRMenuEntry({
		id: 'playhere',
		group: 'tools',
		label: () => (get(playingHere) && get(editorMode) === 'interact' ? 'Back to edit' : 'Play here'),
		icon: () => (get(playingHere) && get(editorMode) === 'interact' ? 'square' : 'play'),
		order: 6,
		closes: true,
		active: () => get(playingHere),
		visible: () => get(editorMode) !== 'interact' || get(playingHere),
		action: () => {
			if (get(playingHere) && get(editorMode) === 'interact') {
				void import('../objectActions').then((m) => m.setEditorMode('edit'));
				return;
			}
			void import('./modes.js').then((m) => m.requestVRPlayHere());
		}
	});

	// Add ▸ — the desktop Add menu's names; ids resolve in executeVRMenuAction's switch, which spawns
	// the primitive 2 m ahead of the camera (spawnPrimitive)
	[
		['box', 'Cube', 'box'],
		['wedge', 'Wedge', 'triangle-right'],
		['stairs', 'Stairs', 'door-stairwell'],
		['sphere', 'Sphere', 'circle'],
		['cylinder', 'Cylinder', 'cylinder'],
		['torus', 'Torus', 'torus']
	].forEach(([id, label, icon], order) => registerVRMenuEntry({ id, group: 'add', label, icon, order }));
	// 37 R9: Terrain lands ahead of you and starts a sculpt session on it (the desktop Add menu's Terrain)
	registerVRMenuEntry({ id: 'terrain', group: 'add', label: 'Terrain', icon: 'mountain', order: 5.5 });
	// 37 R3 (1.28 union): Architecture ▸ — the desktop Add menu's 12 parametric walls / doors / windows / stairs,
	// same names and /create commands (primitivesCatalog); ids arch:<n> resolve in executeVRMenuAction
	registerVRMenuEntry({ id: 'nav:architecture', group: 'add', label: 'Architecture', icon: 'brick-wall', order: 5.7, ring: 'architecture' });
	archCatalogItems().forEach((item, order) =>
		registerVRMenuEntry({ id: 'arch:' + order, group: 'architecture', label: item.label, icon: archIcon(item.label), order })
	);
	// Prefabs opens the thumbnail window (115)
	registerVRMenuEntry({ id: 'prefabs', group: 'add', label: 'Prefabs', icon: 'package', order: 6 });
	// 104 D1: the headset's room setup as boxes under "My room" (passthrough sessions; the row says what to do otherwise)
	registerVRMenuEntry({
		id: 'roomscan',
		group: 'add',
		label: 'Scan my room',
		icon: 'scan-line',
		order: 6.5,
		closes: true,
		visible: roomScanAvailable,
		action: () => void import('./roomScan.js').then((m) => m.scanMyRoom())
	});

	// Scene ▸ — Environment ▸ (the presets), the grid, world scale back to 1:1 (+ Colocate ▸ from its module)
	registerVRMenuEntry({ id: 'nav:environment', group: 'scene', label: 'Environment', icon: 'sun', order: 0, ring: 'environment' });
	Object.entries(ENVIRONMENT_PRESETS).forEach(([key, preset], order) =>
		registerVRMenuEntry({
			id: 'env:' + key,
			group: 'environment',
			label: preset.label,
			order,
			active: () => get(environment)?.preset === key,
			// 98 P5: a pro preset also writes the look (one undo step); dynamic — it reaches history
			action: () => ((/** @type {any} */ (preset)).pro ? import('../post/proPresets.js').then((m) => m.applyProPreset(key)) : setEnvironment(key))
		})
	);
	registerVRMenuEntry({ id: 'grid', group: 'scene', label: 'Grid', icon: 'grid-3x3', order: 3, active: () => !!get(showGrid) });
	registerVRMenuEntry({ id: 'world', group: 'scene', label: 'World 1:1', icon: 'maximize', order: 4 });
	// 37 R10: the whole scene as a model on a table; point into it and pull the trigger to stand there
	registerVRMenuEntry({
		id: 'dollhouse',
		group: 'scene',
		label: 'Dollhouse',
		icon: 'house',
		order: 5,
		closes: true,
		active: () => get(vrDollhouseOpen),
		action: () => void import('./dollhouse.js').then((m) => m.toggleDollhouse())
	});

	// Mic modes — explicit (kept registered: Settings ▸ Microphone cycles them; the ids still resolve)
	[
		['ptt', 'Push to talk'],
		['open', 'Open'],
		['off', 'Off']
	].forEach(([mode, label], order) =>
		registerVRMenuEntry({
			id: 'mic:' + mode,
			group: 'mic',
			label,
			order,
			active: () => get(vrMicMode) === mode,
			action: () => setMicMode(/** @type {any} */ (mode))
		})
	);

	// 34 PF: Profile ▸ (under Tools since 36) — record the headset (light / detailed), stop, and "Report this
	// moment". Labels/visibility read the recorder through the perfMarks LEAF; every action is a dynamic
	// import: the perf modules stay out of the VR import family.
	registerVRMenuEntry({ id: 'nav:profile', group: 'tools', label: 'Profile', icon: 'activity', order: 5, ring: 'profile', active: () => !!perfContext('recording') || !!perfContext('perfLive') });
	// the watched person's Stop: every live watch of this headset ends (the pill's LIVE goes)
	registerVRMenuEntry({
		id: 'perf:stopwatch',
		group: 'profile',
		label: 'Stop watching',
		icon: 'square',
		order: 4,
		closes: true,
		active: () => true,
		visible: () => (/** @type {any} */ (perfContext('perfLive'))?.watchers ?? 0) > 0,
		action: () => stopPerfWatchers()
	});
	const recording = () => !!perfContext('recording');
	registerVRMenuEntry({
		id: 'perf:record',
		group: 'profile',
		label: 'Record',
		icon: 'circle-dot',
		order: 0,
		closes: true,
		visible: () => !recording(),
		action: () => void import('../perf/recorder.js').then((r) => r.startRecording({ mode: 'light' }))
	});
	registerVRMenuEntry({
		id: 'perf:detailed',
		group: 'profile',
		label: 'Record detailed',
		icon: 'activity',
		order: 1,
		closes: true,
		visible: () => !recording(),
		action: () => void import('../perf/recorder.js').then((r) => r.startRecording({ mode: 'detailed' }))
	});
	registerVRMenuEntry({
		id: 'perf:stop',
		group: 'profile',
		label: 'Stop recording',
		icon: 'square',
		order: 0,
		closes: true,
		active: () => true,
		visible: recording,
		action: () => void import('../perf/recorder.js').then((r) => r.stopRecording())
	});
	registerVRMenuEntry({
		id: 'moment',
		group: 'profile',
		label: 'Report moment',
		icon: 'flag',
		order: 2,
		closes: true,
		action: () => {
			void Promise.all([import('../perf/moment.js'), import('./vrKeyboard.js')]).then(([m, k]) => m.vrReportMoment(k.openVRKeyboard));
		}
	});
	// 37 R20: the headset's "Report a problem" — the eye picture + a note from the VR keyboard,
	// sent to the team when signed in (the keyboard's title says so), else kept on this device
	registerVRMenuEntry({
		id: 'problem',
		group: 'profile',
		label: 'Report a problem',
		icon: 'flag',
		order: 3,
		closes: true,
		action: () => {
			void Promise.all([import('../problemReport.js'), import('./vrKeyboard.js')]).then(([p, k]) => p.vrReportProblem(k.openVRKeyboard));
		}
	});

	// Settings ▸ — its category rings come from the settings table (vr/settingsRings.js); these two are
	// not settings: the whole list as a panel, and leaving the headset
	registerVRMenuEntry({ id: 'settings', group: 'settings', label: 'All settings', icon: 'layers', order: 20 });
	registerVRMenuEntry({ id: 'exitvr', group: 'settings', label: 'Exit VR', icon: 'log-out', order: 30 });

	// Selected ▸ (the hub when something is selected) — the desktop object menu's order: Duplicate ·
	// Group / Ungroup / Edit mesh / Edit spline (one slot, by what is selected) · Properties · Color ·
	// Snapping · Wireframe · Save prefab · Delete LAST. D4: counted labels act on the whole SET.
	registerVRMenuEntry({
		id: 'obj:duplicate',
		group: 'object',
		label: () => 'Duplicate' + countSuffix(),
		icon: 'copy',
		order: 0,
		closes: true,
		action: () => duplicateSelection()
	});
	// Edit mesh (137): a TOGGLE (active dot) that enters mesh-edit mode + opens the controller side-menu
	registerVRMenuEntry({
		id: 'obj:editmesh',
		group: 'object',
		label: 'Edit mesh',
		icon: 'pen-tool',
		order: 1,
		active: () => get(vrEditMenuOpen),
		// 216: a GROUP selection shows Ungroup instead; D4: a MULTI-selection shows Group selection
		visible: () =>
			selCount() <= 1 &&
			/** @type {any} */ (get(selectedObject))?.type !== 'Group' &&
			!isSplineSelection() &&
			!isTerrainSelection() &&
			!Array.isArray(/** @type {any} */ (get(selectedObject))?.userData?.measure?.points) // 52: Edit measurement
	});
	// 37 R9: a TERRAIN gets the sculpt brush in the same slot (the desktop object menu's Sculpt terrain)
	registerVRMenuEntry({
		id: 'obj:sculpt',
		group: 'object',
		label: 'Sculpt terrain',
		icon: 'brush',
		order: 1,
		closes: true,
		visible: () => selCount() <= 1 && isTerrainSelection(),
		action: () => {
			const uuid = /** @type {any} */ (get(selectedObject))?.uuid;
			if (uuid) void import('./sculpt.js').then((m) => m.startVRSculpt(uuid));
		}
	});
	// 102 M6: paint the selected mesh (the desktop UV editor's Paint, on the model, with a controller)
	registerVRMenuEntry({
		id: 'obj:paint',
		group: 'object',
		label: 'Paint',
		icon: 'brush',
		order: 1.5,
		closes: true,
		visible: () =>
			selCount() <= 1 &&
			!isSplineSelection() &&
			!isTerrainSelection() &&
			!!(/** @type {any} */ (get(selectedObject))?.uuid) &&
			!isProxyCarrier(get(selectedObject)), // 102-int-2: decals and splats have no surface to paint
		action: () => {
			const uuid = /** @type {any} */ (get(selectedObject))?.uuid;
			if (uuid) void import('./meshPaint.js').then((m) => m.startVRPaint(uuid));
		}
	});
	// 57.4: a SPLINE gets its own editor in the same slot
	registerVRMenuEntry({
		id: 'obj:editspline',
		group: 'object',
		label: 'Edit spline',
		icon: 'spline',
		order: 1,
		closes: true,
		visible: () => selCount() <= 1 && isSplineSelection(),
		action: () =>
			import('../splineEdit').then((m) => {
				const uuid = /** @type {any} */ (get(selectedObject))?.uuid;
				if (!uuid) return;
				if (get(m.splineEditObject)) m.exitSplineEdit();
				else m.enterSplineEdit(uuid);
			})
	});
	// 36 X4: Edit Collider — the custom-collider session in the headset. It runs the
	// SAME face/vertex tools on a scene-root proxy and opens the edit side-menu, which
	// gains the collider rows (+ Box / + Sphere piece, Decompose, Done, Cancel).
	registerVRMenuEntry({
		id: 'obj:editcollider',
		group: 'object',
		label: 'Edit collider',
		icon: 'shapes',
		order: 6.5, // after Save prefab, Delete (7) stays last (36-vr R5)
		closes: true,
		visible: () =>
			selCount() <= 1 &&
			/** @type {any} */ (get(selectedObject))?.type !== 'Group' &&
			!isSplineSelection(),
		action: () =>
			import('../colliderEdit').then((m) => {
				const uuid = /** @type {any} */ (get(selectedObject))?.uuid;
				if (!uuid) return;
				if (get(m.colliderEditObject)) {
					m.exitColliderEdit();
					vrEditMenuOpen.set(false);
				} else {
					// 102-boot-diet-2: a Promise when the face editor chunk is still loading
					const entered = m.enterColliderEdit(uuid);
					if (entered === true) vrEditMenuOpen.set(true);
					else if (entered instanceof Promise) void entered.then((ok) => ok && vrEditMenuOpen.set(true));
				}
			})
	});
	// 216: Ungroup (dissolve the group, move children up)
	registerVRMenuEntry({
		id: 'obj:ungroup',
		group: 'object',
		label: 'Ungroup',
		icon: 'ungroup',
		order: 1,
		closes: true,
		visible: () => selCount() <= 1 && /** @type {any} */ (get(selectedObject))?.type === 'Group'
	});
	// D4: Group selection (2+ objects) — the one-undo U-2 op (replicated create + reparent)
	registerVRMenuEntry({
		id: 'obj:group',
		group: 'object',
		label: () => 'Group selection' + countSuffix(),
		icon: 'group',
		order: 1,
		closes: true,
		visible: () => selCount() > 1,
		action: () => groupSelection()
	});
	// Properties opens the core-editable-set panel (112) — primary-only, greyed for a multi-selection
	registerVRMenuEntry({ id: 'obj:props', group: 'object', label: 'Properties', icon: 'sliders-horizontal', order: 2, disabled: () => selCount() > 1 });
	// Color opens the continuous palette panel (110)
	registerVRMenuEntry({ id: 'obj:color', group: 'object', label: 'Color', icon: 'palette', order: 3 });
	// Snapping toggles its side-menu (156; desktop: the viewport menu's Snapping)
	registerVRMenuEntry({ id: 'snap', group: 'object', label: 'Snapping', icon: 'magnet', order: 4, active: () => get(vrSnapMenuOpen) });
	registerVRMenuEntry({ id: 'wireframe', group: 'object', label: 'Wireframe', icon: 'box', order: 5, active: () => get(vrWireframeSelection) });
	// Save prefab (115): the selection joins the library; D3: a multi-selection saves as ONE prefab
	registerVRMenuEntry({
		id: 'obj:prefab',
		group: 'object',
		label: () => 'Save prefab' + countSuffix(),
		icon: 'package',
		order: 6,
		closes: true,
		action: () => {
			const uuids = selectionUuids();
			if (uuids.length > 1) savePrefabSelection(uuids);
			else if (uuids[0]) savePrefab(uuids[0]);
		}
	});
	registerVRMenuEntry({
		id: 'obj:delete',
		group: 'object',
		label: () => 'Delete' + countSuffix(),
		icon: 'trash-2',
		order: 7,
		closes: true,
		action: () => deleteSelection()
	});

	// 102 M6: the Paint ring registers itself from vr/meshPaint.js on the first paint session (boot stays small)

	// 37 R9: the Sculpt ring — the radial opens on it while a VR sculpt session is up (Back = the usual menu)
	[
		['raise', 'Raise', 'arrow-up'],
		['lower', 'Lower', 'arrow-down'],
		['smooth', 'Smooth', 'waves-horizontal'],
		['flatten', 'Flatten', 'minus']
	].forEach(([op, label, icon], order) =>
		registerVRMenuEntry({
			id: 'sculpt:' + op,
			group: 'sculpt',
			label,
			icon,
			order,
			closes: true,
			active: () => get(sculptOp) === op,
			action: () => void import('./sculpt.js').then((m) => m.setVRSculptOp(op))
		})
	);
	registerVRMenuEntry({
		id: 'sculpt:done',
		group: 'sculpt',
		label: 'Done',
		icon: 'check',
		order: 4,
		closes: true,
		action: () => void import('./sculpt.js').then((m) => m.stopVRSculpt())
	});
	// 52 (V3): the brush WHEELS — Paint ▸ (the terrain's four layers), Scatter ▸ (the tools + Source ▸)
	// the primed module when it has landed (a sector press acts at once), else the import
	const vrSculpt = () => (sculptRef ? Promise.resolve(sculptRef) : import('./sculpt.js'));
	/** @param {(m: any) => any} fn */
	const withSculpt = (fn) => (sculptRef ? void fn(sculptRef) : void vrSculpt().then(fn));
	registerVRMenuEntry({
		id: 'nav:sculpt-paint',
		group: 'sculpt',
		label: 'Paint',
		icon: 'palette',
		order: 3.5,
		ring: 'sculpt-paint',
		active: () => get(sculptOp) === 'paint',
		visible: () => get(sculptMode) === 'terrain'
	});
	registerVRMenuEntry({ id: 'nav:sculpt-scatter', group: 'sculpt', label: 'Scatter', icon: 'sparkles', order: 3.7, ring: 'sculpt-scatter', active: () => get(sculptOp) === 'scatter' });
	[0, 1, 2, 3].forEach((i) =>
		registerVRMenuEntry({
			id: 'sculpt:layer:' + i,
			group: 'sculpt-paint',
			label: 'Layer ' + (i + 1),
			icon: 'layers',
			order: i,
			closes: true,
			active: () => get(sculptOp) === 'paint' && get(paintLayer) === i,
			action: () => withSculpt((m) => m.setVRPaintLayer(i))
		})
	);
	/** @type {[string, string, string][]} */ ([
		['paint', 'Paint', 'pencil'],
		['erase', 'Erase', 'x'],
		['rotate', 'Rotate', 'rotate-cw'],
		['scale', 'Scale', 'maximize'],
		['relax', 'Relax', 'waves-horizontal']
	]).forEach(([tool, label, icon], order) =>
		registerVRMenuEntry({
			id: 'sculpt:tool:' + tool,
			group: 'sculpt-scatter',
			label,
			icon,
			order,
			closes: true,
			// a mesh host keeps Paint + Erase (51-surface); the edit tools read a terrain's instances
			visible: () => tool === 'paint' || tool === 'erase' || get(sculptMode) === 'terrain',
			active: () => get(sculptOp) === 'scatter' && vrScatterToolNow === tool,
			action: () => withSculpt((m) => m.setVRScatterTool(tool))
		})
	);
	registerVRMenuEntry({ id: 'nav:sculpt-source', group: 'sculpt-scatter', label: 'Source', icon: 'package', order: 5, ring: 'sculpt-source', value: () => vrSourceNow });
	for (let i = 0; i < 7; i++)
		registerVRMenuEntry({
			id: 'sculpt:src:' + i,
			group: 'sculpt-source',
			label: () => vrSourceSlotsNow()[i]?.label ?? '',
			icon: 'package',
			order: i,
			closes: true,
			visible: () => !!vrSourceSlotsNow()[i],
			active: () => vrSourceSlotsNow()[i]?.label === vrSourceNow,
			action: () => withSculpt((m) => m.setVRScatterSource(i))
		});

	// Face ops (118/137): ids the side-menu arms via setFaceOp; the 'faces' group stays registered so
	// those ids resolve (no longer a ring)
	registerVRMenuEntry({ id: 'face:extrude', group: 'faces', label: 'Extrude', order: 0 });
	registerVRMenuEntry({ id: 'face:inset', group: 'faces', label: 'Inset', order: 1 });
	registerVRMenuEntry({ id: 'face:move', group: 'faces', label: 'Move', order: 2 });
	registerVRMenuEntry({ id: 'face:delete', group: 'faces', label: 'Delete', order: 3 });

	// 52 V1/V2: Tools ▸ Measure + the Measure ring, Selected ▸ Edit measurement, Selected ▸ Arrange
	registerMeasureRings(registerVRMenuEntry);
	registerArrangeRings(registerVRMenuEntry);
}

// 52 (V3): the brush wheels read vr/sculpt.js, which is a STATIC import away from this leaf's importers only
// through the radial; it is primed here (the colliderEdit pattern) so the sectors' label / visible / active
// stay synchronous — and every read is null-safe until it lands
/** @type {any} */ let sculptRef = null;
let vrScatterToolNow = 'paint';
let vrSourceNow = '';
// vr-editor-chunk: no import() here (it fetched the whole VR controls chunk with the editor's boot): vr/radial.js, which
// is in that chunk and imports sculpt.js, hands the namespace in when the controls load.
/** @param {any} m the vr/sculpt.js namespace */
export function primeSculptRef(m) {
	sculptRef = m;
	refreshBrushReadouts();
}
/** @returns {{value: string, label: string}[]} */
function vrSourceSlotsNow() {
	return sculptRef ? sculptRef.vrSourceSlots() : [];
}
function refreshBrushReadouts() {
	if (!sculptRef) return;
	vrScatterToolNow = sculptRef.vrScatterTool();
	vrSourceNow = sculptRef.vrSourceLabel();
}

registerBuiltins();
// 55 A9: Tools ▸ People — the peer menu in a headset. The registry is HANDED IN: peopleRing
// importing this module would close a cycle.
startPeopleRing({ register: registerVRMenuEntry, unregister: unregisterVRMenuEntry, pushRing, popRing });

// closing the menu (any path) resets navigation to the base ring
vrMenuOpen.subscribe((open) => {
	refreshBrushReadouts(); // 52 (V3): the Scatter ▸ / Source ▸ sectors read the brush as it is now
	if (!open) resetRings();
	// 37 R9: a sculpt session opens the menu on its own ring (Back pops to the base ring)
	else if (get(vrSculptActive) && get(activeRing) === 'root') pushRing('sculpt');
	// 102 M6: and a paint session on the Paint ring
	else if (get(vrPaintActive) && get(activeRing) === 'root') pushRing('paint');
});
