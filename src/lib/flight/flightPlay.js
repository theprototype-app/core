// The glide in Play: keys, stick, touch and pad in, the player's place and camera out. LAZY: playViewSeam.js loads it
// when a Character Controller glides. The rules are flightCore, the walls flightHost, the camera flightCamera.
// Local to each player like the walker: others see the camera stream, as for everybody.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { getInput } from '../inputRuntime';
import { gamepadPrefs } from '../gamepadPrefs';
import { lookTuning } from '../gameSettings';
import { reducedMotion } from '../motion';
import { peerPlayModes } from '../../stores/appStore';
import { playerInteractionGroups } from '../collisionGroups';
import { playerWorldNow } from '../charController';
import { backToStart, respawnAfterFall } from '../playSpawn';
import { sessionNow } from '../sessionClock';
import { hasWind, windAt } from '../wind/windField.js';
import { flightConfig, flightPose, newFlight, relaunch } from './flightCore.js';
import { birdsNow, dropBird, flyBird } from './bird.js';
import { newRhythm, rhythmStep } from './birdCore.js';
import { flightRead } from './flightSettings.js';
import { flightCamLook, flightCamStep, flightLens, flightReach, newFlightCam } from './flightCamera.js';
import { floorProbe, glideFrame, rapierProbe } from './flightHost.js';

/** farther than this from where the last frame left it (m) = somebody put the player there: a start, a gate, a portal */
const PUT = 3;
const _world = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _q = new THREE.Quaternion();

/** @type {import('./flightCore.js').Flight | null} */ let f = null;
/** @type {import('./flightCore.js').FlightConfig} */ let cfg = flightConfig({});
let cfgKey = '';
/** the camera of this scene and this player */ let camLook = flightCamLook({});
/** when the wings beat */ let rhythm = newRhythm();
let wingsNow = 0;
/** @type {number[]} */ let at = [0, 0, 0];
/** @type {Set<string>} the trick keys that were down last frame */ let held = new Set();
let cam = newFlightCam();
/** @type {number[] | null} where the camera last saw the bird */ let seen = null;
/** @type {any} the camera's last answer: drawn one frame later, with the body (playView's FRAME ORDER) */ let shot = null;
/** @type {{world: any, groups: number, probe: any} | null} */ let walls = null;
/** @type {string[]} the last things that happened, newest last */ let events = [];

function reset() {
	f = null;
	rhythm = newRhythm();
	wingsNow = 0;
	held = new Set();
	walls = null;
	events = [];
	recut();
}
/** the camera starts again behind the bird */
function recut() {
	cam = newFlightCam();
	seen = null;
	shot = null;
}

/** key -> trick; the pad and the touch buttons send the same keys @type {[string, import('./flightCore.js').TrickKind, number][]} */
const TRICKS = [
	['KeyQ', 'roll', -1],
	['KeyE', 'roll', 1],
	['KeyC', 'loop', 1],
	['KeyR', 'turn', 1]
];

/**
 * What the player asks for this frame. Up is up on every device, unless they turned Invert look on.
 * @param {{forward: number, backward: number, left: number, right: number}} move the movement keys (remapped)
 * @returns {import('./flightCore.js').FlightInput}
 */
function wish(move) {
	const input = getInput();
	const prefs = get(gamepadPrefs);
	const pad = prefs.enabled ? input.pad : { lx: 0, ly: 0, rx: 0, ry: 0 };
	const x = (prefs.swapSticks ? pad.rx : pad.lx) || input.touch.x;
	const y = (prefs.swapSticks ? pad.ry : pad.ly) || input.touch.y;
	const steer = Math.abs(x) > 0.01 ? x : (move.right ? 1 : 0) - (move.left ? 1 : 0);
	const climb = Math.abs(y) > 0.01 ? -y : (move.forward ? 1 : 0) - (move.backward ? 1 : 0);
	/** @type {import('./flightCore.js').FlightInput} */
	const out = {
		steer,
		climb: lookTuning(prefs.invertY).invert ? -climb : climb,
		beat: input.codes.has('Space'),
		dive: input.codes.has('ShiftLeft') || input.codes.has('ShiftRight')
	};
	const down = new Set();
	for (const [code, kind, dir] of TRICKS) {
		if (!input.codes.has(code)) continue;
		down.add(code);
		if (held.has(code) || out.trick) continue;
		out.trick = kind;
		// one trick button on a phone: the stick says which way it rolls
		out.dir = kind === 'roll' && code === 'KeyE' && steer < -0.3 ? -1 : dir;
	}
	held = down;
	return out;
}

/** the probe of this world; built once per world @param {{rt: any, floor: number}} now */
function probeOf(now) {
	if (!now.rt) {
		walls = null;
		return floorProbe(now.floor);
	}
	const groups = playerInteractionGroups();
	if (walls?.world !== now.rt.world || walls?.groups !== groups) walls = { world: now.rt.world, groups, probe: rapierProbe(now.rt, groups) };
	return walls?.probe ?? floorProbe(now.floor);
}

/** which way the rig looks @param {any} rig */
const yawOf = (rig) => _euler.setFromQuaternion(rig.getWorldQuaternion(_q)).y;

/** the numbers in force @param {any} raw the controller's glide fields */
function configure(raw) {
	const calm = !!get(reducedMotion);
	const key = JSON.stringify(raw) + calm;
	if (key === cfgKey) return;
	cfgKey = key;
	cfg = flightConfig(raw, calm);
	camLook = flightCamLook(raw, calm);
}

/**
 * One frame (PointerLockControls' task). @param {any} rig the play camera: it IS the player @param {any} ctrl
 * @param {{forward: number, backward: number, left: number, right: number}} move @param {number} dt seconds
 */
function frame(rig, ctrl, move, dt) {
	configure(ctrl.glide);
	rig.updateWorldMatrix(true, false);
	rig.getWorldPosition(_world);
	if (!f) f = newFlight(cfg, { yaw: yawOf(rig) });
	else if (Math.hypot(_world.x - at[0], _world.y - at[1], _world.z - at[2]) > PUT) {
		relaunch(f, cfg, yawOf(rig));
		recut();
	}
	at = [_world.x, _world.y, _world.z];
	const input = wish(move); // read while held still too, so a key that stays down is no new trick
	const now = playerWorldNow();
	if (now.hold) return;
	const air = hasWind() ? windAt(at[0], at[1], at[2], (sessionNow() % 86400000) / 1000) : undefined;
	const step = glideFrame(f, at, input, { probe: probeOf(now), air }, cfg, dt);
	wingsNow = rhythmStep(rhythm, f, cfg, dt);
	if (step.events.length) events = [...events, ...step.events].slice(-12);
	if (step.crashed) {
		cam.jolt = 1;
		if (backToStart('crash')) return again(rig);
		relaunch(f, cfg, f.yaw + Math.PI); // nowhere to go back to: turn round and fly on
	} else if (step.events.includes('glance')) cam.jolt = Math.max(cam.jolt, 0.35);
	put(rig);
	// under the scene's fall depth: the walker's rule
	if (respawnAfterFall({ ground: at[1], grounded: false, vy: -1 })) again(rig);
}

/** the player was put somewhere by us: fly on from there @param {any} rig */
function again(rig) {
	rig.updateWorldMatrix(true, false);
	rig.getWorldPosition(_world);
	at = [_world.x, _world.y, _world.z];
	if (f) relaunch(f, cfg, yawOf(rig));
	recut();
}

/** the rig stands where the bird is and looks where it goes; it never leans (the lean is the camera's) @param {any} rig */
function put(rig) {
	if (!f) return;
	_world.set(at[0], at[1], at[2]);
	if (rig.parent) rig.parent.worldToLocal(_world);
	rig.position.copy(_world);
	rig.quaternion.setFromEuler(_euler.set(Math.max(-1.2, Math.min(1.2, f.pitch)), f.yaw, 0));
	rig.updateMatrixWorld();
}

/**
 * The camera of this draw, for playView. @param {number} distance @param {number} height @param {number} dt @param {number} fov the player's own lens @param {number} [aspect]
 * @returns {{pos: number[], look: number[], roll: number, fov: number} | null}
 */
function view(distance, height, dt, fov, aspect = 0) {
	if (!f) return null;
	const moved = seen ? [at[0] - seen[0], at[1] - seen[1], at[2] - seen[2]] : [0, 0, 0];
	seen = [...at];
	const next = flightCamStep(cam, at, moved, f, cfg, { distance: flightReach(distance, aspect), height, fov: flightLens(fov), ...camLook }, dt);
	const out = shot ?? next;
	shot = { ...next, look: [...next.look] };
	return out;
}

/** the flight as a meter or a suite reads it, or null when nobody glides */
const now = () => (f ? { speed: f.speed, strength: f.strength, flow: f.flow, pitch: f.pitch, bank: f.bank, yaw: f.yaw, trick: f.trick?.kind ?? '', at: [...at], events: [...events] } : null);
/** what this player's wings do, for the camera message (0 = not flying) */
const wings = () => (f ? wingsNow || 1 : 0);

/**
 * A gliding player drawn as the scene's model (AvatarRig, every frame). @param {string} id @param {any} root the player's group
 * @param {any} glide the controller's glide fields @param {boolean} self @param {number} dt @param {boolean} shown
 * @returns {boolean} false = draw the avatar
 */
function stand(id, root, glide, self, dt, shown) {
	// a player who does not glide (a headset person walks) sends no wings and stays an avatar
	const flying = self ? !!f : get(peerPlayModes)[id] === 'playing' && root.userData.wings > 0;
	if (flying && glide?.target) {
		configure(glide);
		if (flyBird(id, glide.target, root, self && f ? flightPose(f) : null, self ? wings() : root.userData.wings, cfg, dt, shown)) return true;
	}
	dropBird(id);
	return false;
}
flightRead.now = now;

export const flightPlay = { frame, view, reset, now, wings, stand, drop: dropBird, birds: birdsNow };
