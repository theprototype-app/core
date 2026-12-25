// WORLD SOUNDS, the EAGER half, and all of it: is this scene's switch on and is anything happening that could be heard? Then the
// rest (runtime.js, the kit, the takes) loads, once. A scene that never plays or simulates loads nothing.
import { get } from 'svelte/store';
import { scenePhysicsState_ } from '../scenePhysics';
import { isLocked, isVRMode } from '../../stores/sceneStore';

/** @type {typeof import('./runtime.js') | null} */
let live = null;
let loading = false;
let failedAt = -Infinity;

/** the scene's switch (Configure Scene, Play) @returns {boolean} */
export const soundsOn = () => get(scenePhysicsState_).play.worldSounds === true;

/** the On Step node: who hears of steps, and whether anybody asks (flowRuntime.js) @type {{fn: ((s: any) => void) | null, asked: () => boolean}} */
const steps = { fn: null, asked: () => false };
/** @param {(s: any) => void} fn @param {() => boolean} asked */
export function hearSteps(fn, asked) {
	Object.assign(steps, { fn, asked });
	if (live) live.listeners.step = fn;
}

/** once a frame, from the simulation tick @param {any} root @param {any} camera @param {number} now ms @param {boolean} moving a simulation runs, here or at a peer's */
export function tickWorldSounds(root, camera, now, moving) {
	if (live) return live.tick(root, camera, now, soundsOn(), steps.asked());
	if (loading || !root || !(moving || get(isLocked) === true || get(isVRMode)) || now - failedAt < 5000 || !(soundsOn() || steps.asked())) return;
	loading = true;
	import('./runtime.js').then(
		(m) => {
			live = m;
			live.listeners.step = steps.fn;
		},
		() => {
			loading = false;
			failedAt = now;
		}
	);
}

/** the physics step's owner saw a contact @param {string} uuid @param {string} other '' = the ground @param {number | null} speed closing speed, m/s @param {{point: number[]} | null} [contact] */
export function hearContact(uuid, other, speed, contact) {
	if (live && speed !== null && soundsOn()) live.contact(uuid, other, speed, contact?.point ?? null);
}
/** the loaded half, or null @returns {typeof import('./runtime.js') | null} */
export const worldSoundsNow = () => live;
/** where the tag is written, for the suites */
export const surfaceWrite = () => import('./surfaceSet.js');
