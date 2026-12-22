// tpenv-v1: the Set Look Preset node's door into environment.js. A LEAF: flowRuntime imports it, environment.js
// fills it at start (a static import of environment.js from flowRuntime closes an import cycle).

/** @type {((name: string, seconds: unknown) => boolean) | null} */
let handler = null;

/** @param {((name: string, seconds: unknown) => boolean) | null} fn */
export function setPlayLookHandler(fn) {
	handler = fn;
}

/** @typedef {{act: (type: string, ask: {data: any, id: string, at: number}) => void, moment: (data: any, nowS: number, ahead: number) => number | null}} StormHandler */
/** the storm nodes' door, the same way: `act` runs Lightning / Set Storm, `moment` answers On Lightning
 * @type {StormHandler | null} */
let storm = null;
/** @param {StormHandler | null} h */
export function setStormHandler(h) {
	storm = h;
}
/** @param {string} type @param {{data: any, id: string, at: number}} ask at = session seconds */
export function runStorm(type, ask) {
	storm?.act(type, ask);
}
/** the newest (or, `ahead` > 0, the next) strike an On Lightning node pulses for, session seconds
 * @param {any} data @param {number} nowS @param {number} ahead */
export function stormMoment(data, nowS, ahead) {
	return storm?.moment(data, nowS, ahead) ?? null;
}

/** blend this peer's view to a named look; false when nothing holds that name or no environment runs
 * @param {string} name @param {unknown} seconds */
export function runPlayLook(name, seconds) {
	return handler ? handler(name, seconds) : false;
}
