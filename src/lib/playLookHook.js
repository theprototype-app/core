// tpenv-v1: the Set Look Preset node's door into environment.js. A LEAF: flowRuntime imports it, environment.js
// fills it at start (a static import of environment.js from flowRuntime closes an import cycle).

/** @type {((name: string, seconds: unknown) => boolean) | null} */
let handler = null;

/** @param {((name: string, seconds: unknown) => boolean) | null} fn */
export function setPlayLookHandler(fn) {
	handler = fn;
}

/** blend this peer's view to a named look; false when nothing holds that name or no environment runs
 * @param {string} name @param {unknown} seconds */
export function runPlayLook(name, seconds) {
	return handler ? handler(name, seconds) : false;
}
