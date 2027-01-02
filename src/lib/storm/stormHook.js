// The storm's ONE door in the boot (a leaf: it imports nothing). Everything behind it is the lazy chunk stormRuntime.js:
// it loads with the first scene that has a storm, or with the first Lightning / Set Storm pulse, and never without one.

/** @type {typeof import('./stormRuntime.js') | null} */
let mod = null;
/** @type {Promise<typeof import('./stormRuntime.js') | null> | null} */
let loading = null;

/** the light of the strike showing now, for a shader that keeps its own sun (the water) @type {{light: any}} */
export const stormSun = { light: null };

/** the runtime, loaded once; null when the chunk did not arrive (the next ask tries again) */
export function withStorm() {
	return (loading ??= import('./stormRuntime.js').then(
		(m) => (mod = m),
		() => (loading = null)
	));
}
/** once a frame, before the draw (Scene.svelte) @param {any} camera */
export const tickStorm = (camera) => mod?.frame(camera);
/** Lightning / Set Storm fired @param {string} type @param {{data: any, id: string, at: number}} ask at = session seconds */
export const runStorm = (type, ask) => void withStorm().then((m) => m?.act(type, ask));
/** the newest (or, `ahead` > 0, the next) strike an On Lightning node pulses for, session seconds
 * @param {any} data @param {number} nowS @param {number} ahead @returns {number | null} */
export const stormMoment = (data, nowS, ahead) => mod?.moment(data, nowS, ahead) ?? null;
