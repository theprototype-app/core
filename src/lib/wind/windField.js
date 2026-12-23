// The live wind: what the scene says plus the zones that blow this tick. A LEAF on every page, so it holds only the
// state; the wind itself (and what sways in it) is windRuntime.js, fetched by the first scene that needs it. Until it
// is in, the air is still.

/** @type {import('./windCore.js').Wind | null} */
let scene = null;
/** @type {import('./windCore.js').WindZone[]} */
let zones = [];
/** a Set Wind node's wind while it is on: over the authored one, never written into it
 * @type {import('./windCore.js').Wind | null | undefined} undefined = no node */
let driven;

/** the wind runtime once it is in @type {typeof import('./windRuntime.js') | null} */
export let windRt = null;
/** @type {Promise<any> | null} */
let loading = null;
/** fetch it (one load, shared); a load that failed is asked again 5 s later at the earliest */
export function needWind() {
	return (loading ??= import('./windRuntime.js').then(
		(m) => (windRt = m),
		() => void setTimeout(() => (loading = null), 5000)
	));
}

/** @param {import('./windCore.js').Wind | null} wind already through windOf */
export function setSceneWind(wind) {
	scene = wind;
	if (wind) needWind();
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

/** cheap early out: does any air move anywhere? */
export const hasWind = () => !!windRt && (sceneWind() !== null || driven !== undefined || zones.length > 0);

/**
 * The wind at a world point (m/s).
 * @param {number} x @param {number} y @param {number} z @param {number} time shared seconds @param {number[]} [out]
 */
export const windAt = (x, y, z, time, out = [0, 0, 0]) => (windRt ? windRt.windVector(sceneWind(), zones, x, y, z, time, out) : out.fill(0));
