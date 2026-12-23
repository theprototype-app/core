// WHAT IS WET, AND WHY (lazy, with wetRuntime.js): the scene's rain, Play's layer over it, what the flow nodes say, and the
// objects with a wetness of their own. wetGate.js is the boot's way in.
import { get } from 'svelte/store';
import { objectsGroup, isLocked } from '../../stores/sceneStore';
import { sessionNow } from '../sessionClock';
import { environment } from '../environment';
import { rainOf, wetOf } from './rainCore.js';
import { rainPatched } from './rainMath.js';

/** a node that stops ticking lets go after this (ms) */
const HOLD_MS = 400;
/** the shader has four zone slots; the runtime takes the nearest to the camera */
const MAX_ZONES = 64;

/** the scene's own rain @type {any} */
let sceneRain = null;
environment.subscribe((state) => (sceneRain = rainOf(state.rain)));
/** Play's layer over it (the Set Rain node), gone when Play ends @type {any} */
let playRain = null;
/** object uuid -> what a Wetness node sets @type {Map<string, { object: any, amount: number, rain: boolean, at: number }>} */
export const driven = new Map();
/** node + object -> a Wet Zone @type {Map<string, { object: any, radius: number, strength: number, at: number }>} */
export const zones = new Map();
/** objects with a wetness of their own (userData.wet), from the last look at the tree @type {Set<any>} */
export const owned = new Set();

/** the rain drawn now: Play's if a node set one, else the scene's */
export const rainShown = () => playRain ?? sceneRain;

isLocked.subscribe((v) => {
	if (v !== true) playRain = null;
});

/** Set Rain fired: this screen's rain in Play. `at` = the session time of the trigger, so everyone who saw it starts the
 * same soak at the same moment. @param {any} level @param {any} seconds @param {number} [at] */
export function runPlayRain(level, seconds, at = sessionNow()) {
	if (get(isLocked) !== true) return false;
	const s = Number(seconds);
	playRain = rainPatched(rainShown(), { level: Number(level) }, at, Number.isFinite(s) && s >= 0 ? s : undefined);
	return true;
}

/** a Wetness node's word for an object, renewed every tick @param {any} object @param {any} amount @param {any} rain */
export function noteWet(object, amount, rain) {
	const w = wetOf({ amount: Number(amount), rain: rain !== false });
	driven.set(object.uuid, { object, amount: w?.amount ?? 0, rain: rain !== false, at: performance.now() });
}

/** a Wet Zone node round an object, renewed every tick. stored strength above 0 wets, below 0 dries
 * @param {string} key @param {any} object @param {any} radius @param {any} strength 0..1 @param {boolean} wets */
export function noteWetZone(key, object, radius, strength, wets) {
	if (!zones.has(key) && zones.size >= MAX_ZONES) return;
	const r = Number(radius);
	const n = Number(strength);
	const s = (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 1) * (wets ? 1 : -1);
	zones.set(key, { object, radius: Number.isFinite(r) ? Math.min(200, Math.max(0.1, r)) : 3, strength: s, at: performance.now() });
}

let wanted = true;
let lastLook = 0;
objectsGroup.subscribe(() => (wanted = true));

/** once a frame, before anything is drawn from the lists @param {any} root objectsGroup @param {number} now ms */
export function lookForWet(root, now) {
	if (root && (wanted || now - lastLook > 1000)) {
		wanted = false;
		lastLook = now;
		owned.clear();
		root.traverse((/** @type {any} */ o) => {
			if (o.userData?.wet && wetOf(o.userData.wet)) owned.add(o);
		});
	}
	for (const m of [driven, zones]) for (const [k, v] of m) if (now - v.at > HOLD_MS) m.delete(k);
}
