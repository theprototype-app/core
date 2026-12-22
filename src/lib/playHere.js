// 60 Q1: PLAY HERE — Play, with the player standing where the editor camera is looking from.
// Roblox Studio's "Play Here" / Godot's PlayAtCamPos: test the corner you are building without
// walking there from the spawn, and come back to exactly the view you left.
// play-start-choice (owner design, 2 Dec 2026): the same round is what an ORDINARY editor Play does when this device's
// "Play starts from" preference (playStart.js) says so, or the scene has no start point. Three starts:
//   WHERE I AM   the feet on the first solid surface straight under the eye (above a roof = the roof), facing the view;
//   WHERE I LOOK the surface at the CENTRE of the view (playHereCore.viewSurfaceStart: the roof you look at, the floor
//                seen through a door, a wall's foot, never a ceiling); no hit = where I am;
//   a START POINT picked in the Play menu ("Start at", "Play from this start").
// Nothing under the eye → the scene's spawn; no spawn either → the eye stays where the camera is. A WALK (a grounded
// scene's built-in walk or a walk Character Controller) then walks on the meshes for the round while no world runs
// (charController.setPlayFloorProbe), so a roof, a slab or a hill holds the player. A scene that lets the player FLY
// keeps the surface under the eye whatever the choice, and its ordinary Play is untouched.
// The round: remember the editor camera and the selection, hand the start to playSpawn as a session-only OVERRIDE
// (`currentSpawn()` is the one read every spawn path shares, so a restart or a fall respawns HERE for this round),
// then `requestPlay()`. Leaving Play (any exit) clears the override and puts the view and the selection back. A
// level's spawn landing during the round wins (the game's own start: the override steps aside).
// Never for published games, play links, guests (a joined session) or VR: they always start on the scene's start point.
//
// A near-LEAF on purpose (three, stores, playSpawn, playMode, bvhPicking, scenePhysics): it is
// imported from shortcuts.js, which sits in history.js's import subtree. The selection restore
// reaches objectActions by DYNAMIC import for that reason.
import * as THREE from 'three';
import { get, writable } from 'svelte/store';
import { editorCam, orbitControls, isLocked, isVRMode, objectsGroup, selectedObjects, globalScene } from '../stores/sceneStore';
import { requestPlay, embedMode, registerEditorStart } from './playMode';
import { desktopSpawn, setPlayHereSpawn, playHereSpawn, SPAWN_EYE } from './playSpawn';
import { playHereSpawnFrom, viewSurfaceStart, headingOf, surfaceBelowIn, surfaceAtViewIn, meshFloorBelow } from './playHereCore';
import { ensureBoundsTrees } from './bvhPicking';
import { scenePhysicsGround } from './scenePhysics';
import { resolvePlaySettings, runtimeSpawn } from './playSettings';
import { charControl, setPlayFloorProbe } from './charController';
import { sessionHost } from './connectionState';
import { heldOf } from './lockHeld';
import { playStartFrom, playHereFrom, setPlayStartFrom, startAtPick, setStartAt, ordinaryStart, isStartPointObject, START_CHOICES, START_LABELS, START_HINTS } from './playStart';

/** true from a Play here press until that Play ends (the toolbar cell's tint, the suites' view) */
export const playingHere = writable(false);

/** @type {{position: number[], quaternion: number[], target: number[] | null, selection: string[], held: string[]} | null} */
let saved = null;
/** a start round (Play here, or an ordinary Play from the view or a picked start) is running */
let roundOn = false;
/** the last resolution, for the suites and the debug hook */
/** @type {{position: number[], yaw: number, source: string, from?: string} | null} */
let lastSpawn = null;

/**
 * The y of the first SOLID surface straight under `eye` — the scene's meshes (on the shared pick's
 * BVH bounds trees) and the physics ground plane when it is on. Hidden objects, sensors, water and
 * reference images do not count (playHereCore.notGround). null = nothing below.
 * @param {number[]} eye
 * @returns {number | null}
 */
export function surfaceBelow(eye) {
	/** @type {any} */
	const group = get(objectsGroup);
	if (group?.children?.length) ensureBoundsTrees(group);
	return surfaceBelowIn(group, eye, get(scenePhysicsGround));
}

/**
 * The first solid surface at the CENTRE of the view (the ray through the screen centre), with its world normal; the
 * same filter as `surfaceBelow`. null = the view meets nothing.
 * @param {number[]} eye @param {number[]} dir
 * @returns {{point: number[], normal: number[]} | null}
 */
export function surfaceAtView(eye, dir) {
	/** @type {any} */
	const group = get(objectsGroup);
	if (group?.children?.length) ensureBoundsTrees(group);
	return surfaceAtViewIn(group, eye, dir, get(scenePhysicsGround));
}

/** the editor camera as a Play here view: eye, forward and heading @returns {{eye: number[], dir: number[], yaw: number} | null} */
export function editorView() {
	/** @type {any} */
	const cam = get(editorCam);
	if (!cam?.isObject3D) return null;
	cam.updateMatrixWorld(true);
	const eye = cam.getWorldPosition(new THREE.Vector3());
	const q = cam.getWorldQuaternion(new THREE.Quaternion());
	return { eye: eye.toArray(), dir: new THREE.Vector3(0, 0, -1).applyQuaternion(q).toArray(), yaw: headingOf(q) };
}

/** whether this Play is a WALK (a grounded scene's built-in walk, or a walk Character Controller); a scene that lets
 * the player fly keeps the surface under the eye and its ordinary Play @returns {boolean} */
function walkStart() {
	return resolvePlaySettings(get(globalScene)).grounded === true || get(charControl)?.mode === 'walk';
}

/** the round's floor probe (charController.setPlayFloorProbe): the top of the first mesh under a point, never in VR
 * @param {number} x @param {number} z @param {number} fromY @returns {number | null} */
function roundFloorProbe(x, z, fromY) {
	if (get(isVRMode)) return null;
	return meshFloorBelow(get(objectsGroup), x, fromY, z);
}

/**
 * Resolve (without playing) where a start from the editor view would put the player: `from` 'here' (default: what Play
 * here does now) or 'look'. A scene that lets the player fly always takes the surface under the eye.
 * @param {'here' | 'look'} [from]
 */
export function resolvePlayHere(from = get(playHereFrom)) {
	const view = editorView();
	if (!view) return null;
	if (from === 'look' && walkStart()) return viewSurfaceStart(view, surfaceAtView, surfaceBelow, desktopSpawn(), SPAWN_EYE);
	return playHereSpawnFrom(view, surfaceBelow, desktopSpawn(), SPAWN_EYE);
}

/**
 * THE ONE FUNCTION the Start at list and "Play from this start" read start points through (roadmap 112 swaps its
 * source: playStart.isStartPointObject). The scene's start points a player can be sent to from the Play menu: the objects marked as spawn points (they join
 * the scene's own spawn: spawnPick), by name. Empty without a scene spawn (marks count only beside one).
 * @returns {{key: string, name: string, position: [number, number, number], yaw: number}[]}
 */
export function startPoints() {
	if (!desktopSpawn()) return [];
	/** @type {any} */
	const group = get(objectsGroup);
	/** @type {{key: string, name: string, position: [number, number, number], yaw: number}[]} */
	const out = [];
	const v = new THREE.Vector3();
	const q = new THREE.Quaternion();
	group?.traverse?.((/** @type {any} */ o) => {
		if (o === group || !isStartPointObject(o)) return;
		o.updateWorldMatrix(true, false);
		o.getWorldPosition(v);
		o.getWorldQuaternion(q);
		out.push({ key: o.uuid, name: String(o.name || 'Start point'), position: [v.x, v.y, v.z], yaw: new THREE.Euler().setFromQuaternion(q, 'YXZ').y });
	});
	return out;
}

/** the scene has a start point a desktop Play honours */
export const hasStartPoint = () => !!desktopSpawn();

/** the "Start at" pick of this scene that still exists, or null (Auto) */
export function startAtNow() {
	const points = startPoints();
	const key = startAtPick(points.map((p) => p.key));
	return points.find((p) => p.key === key) ?? null;
}

/** an ordinary press asks the preference only in the editor: never a published game, a play link, a guest, VR or a
 * scene that lets the player fly @returns {boolean} */
export function editorStartApplies() {
	return !get(embedMode) && !get(sessionHost) && !get(isVRMode) && walkStart();
}

/** what an ordinary editor Play would start from now (the suites' and the menus' view) */
export function ordinaryStartNow() {
	if (!editorStartApplies()) return 'spawn';
	return ordinaryStart({ pref: get(playStartFrom), hasSpawn: !!desktopSpawn(), pick: startAtNow()?.key ?? null, levelSpawn: !!get(runtimeSpawn) });
}

function snapshotEditor() {
	/** @type {any} */
	const cam = get(editorCam);
	/** @type {any} */
	const controls = get(orbitControls);
	// the selection is `selectedObjects` and nothing else: with nothing selected, a `selectedObject` (the primary)
	// left over from an earlier set must not come back selected at Stop (1.90: an ordinary Play is a round with
	// this snapshot now, and the 1.89.1 owner rule holds: nothing selected before Play = nothing after)
	const selection = get(selectedObjects).map((/** @type {any} */ o) => o?.uuid ?? o).filter(Boolean);
	return {
		position: cam.position.toArray(),
		quaternion: cam.quaternion.toArray(),
		target: controls?.target ? controls.target.toArray() : null,
		selection,
		held: heldOf(selection) // put back with the locks it had, no new ones
	};
}

/**
 * A START ROUND: `from` 'here' / 'look' (the editor view) or a start point `{position, yaw}`. Synchronous all the way
 * to `requestPlay` (an XR session is only granted inside the gesture that asked for it). With `opts.flat` (the
 * 107b-play tool start) it stays on the screen, never VR / AR (requestPlay's own flag). `opts.here` = the Play here
 * command (the toolbar cell's tint).
 * @param {'here' | 'look' | {position: number[], yaw: number, name?: string}} from
 * @param {{flat?: boolean, here?: boolean}} [opts]
 * @returns {boolean} whether Play was asked for
 */
export function playFrom(from, opts = {}) {
	if (get(isLocked) === true || get(isVRMode)) return false;
	/** @type {any} */
	const cam = get(editorCam);
	if (!cam?.isObject3D) return false;
	const spawn =
		typeof from === 'string'
			? resolvePlayHere(from)
			: { position: /** @type {[number, number, number]} */ ([from.position[0], from.position[1], from.position[2]]), yaw: from.yaw, source: 'start' };
	if (!spawn) return false;
	saved = snapshotEditor();
	lastSpawn = { ...spawn, from: typeof from === 'string' ? from : 'start' };
	setPlayHereSpawn(spawn);
	// a walk that starts on a surface walks on the meshes for the round while no world runs (charController's probe)
	if (walkStart() && spawn.source !== 'spawn' && spawn.source !== 'camera') {
		/** @type {any} */
		const group = get(objectsGroup);
		if (group?.children?.length) ensureBoundsTrees(group);
		setPlayFloorProbe(roundFloorProbe, spawn.position[1]);
	}
	roundOn = true;
	playingHere.set(!!opts.here);
	requestPlay({ ...(opts.flat ? { flat: true } : {}), asIs: true });
	// a press that could not start Play (already in a transient exit, a refused session) must not
	// leave the override standing for the NEXT ordinary Play: the queued replay sets isLocked
	// within a macrotask, the XR path within its watchdog — both clear through the exit below
	return true;
}

/** THE PLAY HERE COMMAND: one round from the non-pawn choice last picked (default where I am)
 * @param {{flat?: boolean}} [opts] */
export function playHere(opts = {}) {
	return playFrom(get(playHereFrom), { ...opts, here: true });
}

/** "Play from this start" (a selected start point's menu): one round from that object @param {any} object */
export function playFromStart(object) {
	const point = startPoints().find((p) => p.key === object?.uuid);
	return point ? playFrom(point) : false;
}

/**
 * The ordinary press, asked by playMode.requestPlay: true = this function started a round instead (the preference,
 * the "Start at" pick, or no start point). A round already armed (a queued Play here replay) is left alone.
 * @param {{flat?: boolean}} opts @returns {boolean}
 */
function editorStart(opts) {
	if (roundOn || playHereSpawn() || !editorStartApplies()) return false;
	const how = ordinaryStartNow();
	if (how === 'spawn') return false;
	if (how === 'pick') {
		const point = startAtNow();
		return point ? playFrom(point, opts) : false;
	}
	return playFrom(how, opts);
}
registerEditorStart(editorStart);

/** put the editor camera and the selection back the way Play here found them */
function restoreEditor() {
	const was = saved;
	saved = null;
	if (!was) return;
	/** @type {any} */
	const cam = get(editorCam);
	if (cam?.isObject3D) {
		cam.position.fromArray(was.position);
		cam.quaternion.fromArray(was.quaternion);
		cam.updateMatrixWorld(true);
	}
	/** @type {any} */
	const controls = get(orbitControls);
	if (controls?.target && was.target) {
		controls.target.fromArray(was.target);
		// damping would otherwise ease the view from wherever it drifted
		controls.update?.();
		if (cam?.isObject3D) {
			cam.position.fromArray(was.position);
			cam.quaternion.fromArray(was.quaternion);
		}
	}
	if (was.selection.length) {
		void import('./objectActions')
			.then((m) => {
				/** @type {any} */
				const group = get(objectsGroup);
				const live = was.selection.filter((uuid) => !!group?.getObjectByProperty?.('uuid', uuid));
				const now = get(selectedObjects).map((/** @type {any} */ o) => o?.uuid ?? o);
				if (!live.length || (live.length === now.length && live.every((uuid) => now.includes(uuid)))) return;
				m.applySelectionSet(live, false, was.held);
			})
			.catch(() => {
				/* a selection that cannot come back is not worth an error */
			});
	}
}

/** the end of a start round: whatever ended it */
export function endPlayHere() {
	if (!roundOn && !get(playingHere) && !playHereSpawn()) return;
	roundOn = false;
	setPlayHereSpawn(null);
	setPlayFloorProbe(null);
	playingHere.set(false);
	restoreEditor();
}

/** the rows Play's own menus carry (the desktop FAB's right-click, the phone bar's long press): Play here, then this
 * device's "Play starts from" and, with marked start points, "Start at" */
export function playHereItems() {
	const pref = get(playStartFrom);
	const here = get(playHereFrom);
	const points = startPoints();
	const pick = startAtNow();
	const hasSpawn = !!desktopSpawn();
	return [
		{ section: 'Start' },
		{
			label: 'Play here',
			tooltip: (here === 'look' ? 'Start Play on the surface at the centre of the view' : 'Start Play where the camera is, on the surface under it') + '. Leaving Play brings this view back (Ctrl+Shift+Enter)',
			action: () => void playHere()
		},
		{ section: 'Play starts from (only you)' },
		...START_CHOICES.map((choice) => ({
			label: START_LABELS[choice],
			checked: pref === choice,
			tooltip: START_HINTS[choice] + (choice === 'start' && !hasSpawn ? ' This scene has none: Play starts where you are.' : ''),
			action: () => void setPlayStartFrom(choice)
		})),
		...(points.length
			? [
					{ section: 'Start at' },
					{
						label: 'Auto',
						checked: !pick,
						tooltip: 'The start point the game would give you',
						action: () => setStartAt(null, points.map((p) => p.key))
					},
					...points.map((p) => ({
						label: p.name,
						checked: pick?.key === p.key,
						tooltip: 'Play starts here on this device while "Start point" is chosen',
						action: () => setStartAt(p.key, points.map((q) => q.key))
					}))
				]
			: [])
	];
}

/** test/debug view */
export function playHereDebug() {
	return { playing: get(playingHere), round: roundOn, override: playHereSpawn(), last: lastSpawn, saved, pref: get(playStartFrom), hereFrom: get(playHereFrom), ordinary: ordinaryStartNow() };
}

// The exit, on the state and not on any one button (the playMode W4 rule): `isLocked` leaving
// `true` after a Play here press ends the round. A press that never reached Play (refused XR, no
// lock) is cleared when the watchdog / transient settles back to the editor.
if (typeof window !== 'undefined') {
	// a level's spawn landing during a round is the game's own start: the round's override steps aside (the view still
	// comes back when the round ends)
	runTimeSpawnWatch();
	let wasPlaying = get(isLocked) === true;
	isLocked.subscribe((v) => {
		const playing = v === true;
		if (wasPlaying && !playing) endPlayHere();
		wasPlaying = playing;
	});
	// a Play here that turned into an XR session ends with the session (isVRMode back to false)
	let wasVR = get(isVRMode);
	isVRMode.subscribe((v) => {
		if (wasVR && !v && get(isLocked) !== true) endPlayHere();
		wasVR = !!v;
	});
}

function runTimeSpawnWatch() {
	let first = true;
	runtimeSpawn.subscribe((v) => {
		if (first) return void (first = false);
		if (v && roundOn && playHereSpawn()) setPlayHereSpawn(null);
	});
}
