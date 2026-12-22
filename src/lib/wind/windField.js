import { windVector } from './windCore.js';

// The live wind: what the scene says plus the zones that blow this tick. A LEAF, so any consumer
// (sway, particles, jiggle, cloth) reads it without pulling environment or the flow runtime in;
// those two WRITE it (environment on every state change, the flow tick for zones).

/** @type {import('./windCore.js').Wind | null} */
let scene = null;
/** @type {import('./windCore.js').WindZone[]} */
let zones = [];

/** @param {import('./windCore.js').Wind | null} wind already through windOf */
export function setSceneWind(wind) {
	scene = wind;
}
/** @param {import('./windCore.js').WindZone[]} list */
export function setWindZones(list) {
	zones = list;
}
export const sceneWind = () => scene;
export const windZones = () => zones;

/** cheap early out: does any air move anywhere? */
export const hasWind = () => scene !== null || zones.length > 0;

/**
 * The wind at a world point (m/s).
 * @param {number} x @param {number} y @param {number} z @param {number} time shared seconds @param {number[]} [out]
 */
export function windAt(x, y, z, time, out) {
	return windVector(scene, zones, x, y, z, time, out);
}
