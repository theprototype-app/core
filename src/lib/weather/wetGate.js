// Rain and wet surfaces: all the BOOT carries. The rest is one lazy chunk (wetRuntime.js), asked for the first time a
// scene has rain, an object has a wetness of its own (arrayTick.js looks) or a wet node ticks.
/** @type {any} */
let m;
/** @type {any} */
let p;

/** Call an export of the chunk, now or once it is here. @param {string} name @param {any[]} args */
export function wet(name, ...args) {
	if (m) m[name](...args);
	else (p ??= import('./wetRuntime.js')).then((/** @type {any} */ x) => (m = x)[name](...args)).catch(() => (p = null));
}
/** every frame, after everything that poses a roof @param {any} root */
export const tickWetLazy = (root) => m?.tick(root);
/** a bone chain's spring as wet as its object is: heavier, slower, less wind @template T @param {any} o @param {T} p @returns {T} */
export const soaked = (o, p) => m?.soaked(o, p) ?? p;
/** the rain has stopped and everything is dry again */
export const driedOut = () => m?.driedOut();
