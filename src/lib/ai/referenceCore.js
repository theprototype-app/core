// 110 reference-trace: the PURE half of "the AI traces the person's reference image" (no stores, no DOM,
// no THREE): the picture's own pixel frame and the way it maps onto the reference plane.
//
// THE FRAME. A reference row (underlays.js) is a plane: centre `position`, local +X = the picture's right,
// +Y = its top, `width` metres across what is VISIBLE (the crop window), height by the window's aspect. The
// AI is handed the visible window as a picture of `size` = [w, h] pixels (crop and flips already applied,
// so the picture is exactly what the person sees on the plane) and answers in THOSE pixels: x rightwards,
// y DOWNWARDS, origin at the top-left corner. One pixel is `width / w` metres on the plane.
import { cropOf, underlayHeight } from '../underlays';

/** the default and the largest side of the picture the AI is handed */
export const REFERENCE_PICTURE_SIDE = 1024;
export const REFERENCE_PICTURE_MAX = 2048;

/** the visible window in SOURCE pixels @param {{px: number[], crop?: number[]}} u */
export function sourceWindow(u) {
	const [l, t, r, b] = cropOf(u);
	const sw = Math.max(1, u.px[0] * (1 - l - r));
	const sh = Math.max(1, u.px[1] * (1 - t - b));
	return { sx: u.px[0] * l, sy: u.px[1] * t, sw, sh };
}

/**
 * The size of the picture handed over: the visible window, longest side `side` (never above the source's
 * own pixels times two: a blown-up picture carries no more edge than the file has).
 * @param {{px: number[], crop?: number[]}} u @param {number} [side] @returns {[number, number]}
 */
export function pictureSize(u, side = REFERENCE_PICTURE_SIDE) {
	const { sw, sh } = sourceWindow(u);
	const want = Math.max(64, Math.min(REFERENCE_PICTURE_MAX, Math.round(Number(side) || REFERENCE_PICTURE_SIDE)));
	const long = Math.min(want, Math.max(64, Math.round(Math.max(sw, sh) * 2)));
	const k = long / Math.max(sw, sh);
	return [Math.max(1, Math.round(sw * k)), Math.max(1, Math.round(sh * k))];
}

/** metres on the plane per picture pixel @param {{width: number}} u @param {number[]} size */
export function metresPerPixel(u, size) {
	return u.width / Math.max(1, size[0]);
}

/** a picture pixel -> the plane's own frame, metres from its centre (x right, y up)
 * @param {any} u @param {number[]} size @param {number[]} p @returns {[number, number]} */
export function pixelToPlane(u, size, p) {
	const h = underlayHeight(u);
	return [(p[0] / size[0] - 0.5) * u.width, (0.5 - p[1] / size[1]) * h];
}

/** the plane's frame -> a picture pixel @param {any} u @param {number[]} size @param {number[]} q @returns {[number, number]} */
export function planeToPixel(u, size, q) {
	const h = underlayHeight(u);
	return [(q[0] / u.width + 0.5) * size[0], (0.5 - q[1] / h) * size[1]];
}

/** a grid step that gives 8 to 12 lines along `length` pixels: 25, 50, 100, 200, 250, 500 @param {number} length */
export function gridStep(length) {
	for (const s of [25, 50, 100, 200, 250, 500]) if (length / s <= 12) return s;
	return 500;
}

/**
 * CALIBRATE from two picture pixels a known distance apart: the width the reference must have. (The scale
 * is about the first point, as #767's calibrate does it: referenceTools hands the two plane points to
 * underlayEdit.calibratePatch.)
 * @param {any} u @param {number[]} size @param {number[]} a @param {number[]} b @param {number} metres
 */
export function calibratedWidth(u, size, a, b, metres) {
	const pa = pixelToPlane(u, size, a);
	const pb = pixelToPlane(u, size, b);
	const measured = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
	if (!(measured > 1e-9) || !(Number(metres) > 0)) return null;
	return (u.width * Number(metres)) / measured;
}
