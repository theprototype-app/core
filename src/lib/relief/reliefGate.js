// Deep relief: all the BOOT carries. The rest is one lazy chunk, asked for when a material in the scene has relief
// (arrayTick.js looks) or a Relief Depth node ticks.
/** @type {Promise<any> | null} */
let p = null;
/** steps of the walk per level: near = looking straight down, far = at a grazing angle; then shadow steps, shaded lights.
 * reliefShader.js builds its defines from it, the Cinematic view its own cover.
 * On a headset the walk is not the cost, every other read of a picture is (Quest 3, the whole view relief: about 1 ms each
 * for three's own bump, the slope and the hollows). TP_RELIEF_LITE, the low level, shares or drops those. */
export const RELIEF_LEVELS = Object.freeze({
	full: Object.freeze({ near: 12, far: 40, refine: 5, shadow: 14, lights: 3, fade: 0 }),
	low: Object.freeze({ near: 5, far: 8, refine: 1, shadow: 0, lights: 0, fade: 9 })
});
/** the materials drawing relief right now; the runtime puts its map here. The Cinematic view reads it without loading the runtime
 * @type {{marks: Map<any, any>}} */
/** the deepest relief that is drawn, in metres: what the Inspector and the AI can set (a larger number in a file or
 * from another peer is drawn at this) */
export const RELIEF_DEEPEST = 0.5;
export const reliefLive = { marks: new Map() };
export const relief = () => (p ??= import('./reliefRuntime.js').catch(() => void setTimeout(() => (p = null), 5000))); // a node asks every frame: wait before the next try
