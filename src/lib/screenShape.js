// 2.11 SCREEN SHAPE: the one thing a game may know about the screen. SHAPE only (aspect rounded to 0.05,
// upright or wide), never pixels or device names: an exact screen is a fingerprint. LOCAL to each player:
// never sent, never saved. In a headset the shape is 'vr' (a game changes no angle there).
// A LEAF: no imports, so node families and tests can use it.

/** at most this many changes a second reach a game */
export const SHAPE_STEP_MS = 250;

/** @typedef {{shape: 'upright'|'wide'|'vr', aspect: number}} ScreenShape */

/** PURE. @param {number} width @param {number} height @param {boolean} [vr] @returns {ScreenShape} */
export function shapeOf(width, height, vr = false) {
	if (vr) return { shape: 'vr', aspect: 0 };
	const w = width > 0 ? width : 16;
	const h = height > 0 ? height : 9;
	const aspect = Math.round((w / h) * 20) / 20;
	return { shape: h > w ? 'upright' : 'wide', aspect };
}

let inHeadset = false;
/** @param {boolean} on */
export function setScreenVR(on) {
	inHeadset = !!on;
}

/** @type {ScreenShape | null} */
let held = null;
let heldAt = 0;

/** The shape now, changing at most every SHAPE_STEP_MS. @param {number} [now] ms @returns {ScreenShape} */
export function screenShape(now = Date.now()) {
	const next = shapeOf(globalThis.innerWidth ?? 0, globalThis.innerHeight ?? 0, inHeadset);
	if (held && held.shape === next.shape && held.aspect === next.aspect) return held;
	if (held && now - heldAt < SHAPE_STEP_MS) return held;
	held = next;
	heldAt = now;
	return held;
}

/** 2.11: the angle this player sees through `spec`: the upright one in Play on an upright screen.
 * Local only, never written back. @param {any} spec @param {string} shape @param {boolean} playing */
export function viewFov(spec, shape, playing) {
	const upright = Number(spec?.uprightFov);
	return playing && shape === 'upright' && upright > 0 ? upright : Number(spec?.fov);
}

/** unit tests */
export function resetScreenShape() {
	held = null;
	heldAt = 0;
	inHeadset = false;
}
