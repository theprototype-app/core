// Deep relief: all the BOOT carries. The rest is one lazy chunk, asked for when a material in the scene has relief
// (arrayTick.js looks) or a Relief Depth node ticks.
/** @type {Promise<any> | null} */
let p = null;
export const relief = () => (p ??= import('./reliefRuntime.js').catch(() => void setTimeout(() => (p = null), 5000))); // a node asks every frame: wait before the next try
