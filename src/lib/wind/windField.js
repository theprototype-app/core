import { windVector } from './windCore.js';

// The live wind: what the scene says plus the zones that blow this tick. A LEAF, so any consumer
// (sway, particles, jiggle, cloth) reads it without pulling environment or the flow runtime in;
// those two WRITE it (environment on every state change, the flow tick for zones).

/** @type {import('./windCore.js').Wind | null} */
let scene = null;
/** @type {import('./windCore.js').WindZone[]} */
let zones = [];
/** a Set Wind node's wind while it is on: over the authored one, never written into it
 * @type {import('./windCore.js').Wind | null | undefined} undefined = no node */
let driven;

/** @param {import('./windCore.js').Wind | null} wind already through windOf */
export function setSceneWind(wind) {
	scene = wind;
}
/** @param {import('./windCore.js').WindZone[]} list */
export function setWindZones(list) {
	zones = list;
}
/** @param {import('./windCore.js').Wind | null | undefined} wind */
export function driveWind(wind) {
	driven = wind;
}
export const sceneWind = () => (driven === undefined ? scene : driven);
export const windZones = () => zones;

/** @type {((time: number) => void)[]} */
const tickers = [];
/** run once per flow tick with the shared effect time (a paused or filmed scene holds its wind still)
 * @param {(time: number) => void} fn */
export function onWindTick(fn) {
	tickers.push(fn);
}
/** the flow tick calls this @param {number} time */
export function tickWind(time) {
	for (const fn of tickers) fn(time);
}

/** cheap early out: does any air move anywhere? */
export const hasWind = () => sceneWind() !== null || driven !== undefined || zones.length > 0;

/**
 * The wind at a world point (m/s).
 * @param {number} x @param {number} y @param {number} z @param {number} time shared seconds @param {number[]} [out]
 */
export function windAt(x, y, z, time, out) {
	return windVector(sceneWind(), zones, x, y, z, time, out);
}
