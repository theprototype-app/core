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

// ---- level: "this line of the picture is horizontal" ---------------------------------------------------------

/** @param {number[]} q a quaternion [x, y, z, w] @param {number[]} v @returns {number[]} v turned by q */
function turn(q, v) {
	const [x, y, z, w] = q;
	// t = 2 q x v;  v' = v + w t + q x t
	const tx = 2 * (y * v[2] - z * v[1]);
	const ty = 2 * (z * v[0] - x * v[2]);
	const tz = 2 * (x * v[1] - y * v[0]);
	return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
const cross = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * LEVEL from two picture pixels on a line that should be level: the reference turns ABOUT ITS OWN NORMAL, through its
 * centre (its position stays), by the smallest angle that lays the line a-b along the level direction of its plane.
 *   a standing picture   level = the horizontal of the world in its plane (a horizon, a floor line, a table top)
 *   a picture lying flat  nothing in its plane is "up", so level = the world's X axis (a wall of a plan runs along X);
 *                         `vertical` = along Z
 * `vertical: true` = the line should be upright instead (a door frame, a mast). A line has no direction, so the turn
 * is never more than 90 degrees either way.
 * @param {{quaternion: number[], px: number[], width: number, crop?: number[]}} u @param {number[]} size
 * @param {number[]} a @param {number[]} b picture pixels @param {boolean} [vertical]
 * @returns {{quaternion: number[], degrees: number} | null} the new quaternion and the turn about the normal (positive =
 *   counter-clockwise seen from the picture's front); null when the two pixels are the same
 */
export function levelQuaternion(u, size, a, b, vertical = false) {
	const pa = pixelToPlane(/** @type {any} */ (u), size, a);
	const pb = pixelToPlane(/** @type {any} */ (u), size, b);
	const dx = pb[0] - pa[0];
	const dy = pb[1] - pa[1];
	const len = Math.hypot(dx, dy);
	if (!(len > 1e-9)) return null;
	const q = u.quaternion;
	const n = turn(q, [0, 0, 1]);
	const d = turn(q, [dx / len, dy / len, 0]);
	// the level direction of the plane: world up x normal; a plane lying flat has none, so the world's X axis
	let h = cross([0, 1, 0], n);
	const hl = Math.hypot(h[0], h[1], h[2]);
	h = hl > 1e-3 ? h.map((c) => c / hl) : [1, 0, 0];
	const target = vertical ? cross(n, h) : h;
	let phi = Math.atan2(dot(n, cross(d, target)), dot(d, target));
	if (phi > Math.PI / 2) phi -= Math.PI;
	else if (phi <= -Math.PI / 2) phi += Math.PI;
	// q' = rotation(n, phi) * q
	const s = Math.sin(phi / 2);
	const r = [n[0] * s, n[1] * s, n[2] * s, Math.cos(phi / 2)];
	const out = [
		r[3] * q[0] + r[0] * q[3] + r[1] * q[2] - r[2] * q[1],
		r[3] * q[1] - r[0] * q[2] + r[1] * q[3] + r[2] * q[0],
		r[3] * q[2] + r[0] * q[1] - r[1] * q[0] + r[2] * q[3],
		r[3] * q[3] - r[0] * q[0] - r[1] * q[1] - r[2] * q[2]
	];
	const norm = Math.hypot(out[0], out[1], out[2], out[3]) || 1;
	return { quaternion: out.map((c) => Math.round((c / norm) * 1e6) / 1e6), degrees: Math.round(((phi * 180) / Math.PI) * 100) / 100 || 0 };
}

/**
 * 110 row 4: A LATHE PROFILE read off a side view: points along ONE side of the outline, in picture pixels, and the x
 * of the axis of symmetry. Radius = the distance from the axis, height = up from the lowest point. Returned bottom to
 * top, as create_lathe takes it; `base` = the axis's lowest point on the plane (metres, the plane's own frame).
 * @param {any} u @param {number[]} size @param {number} axisX @param {number[][]} pts
 * @returns {{profile: [number, number][], base: number[], height: number, radius: number} | {error: string}}
 */
export function latheProfile(u, size, axisX, pts) {
	if (!Array.isArray(pts) || pts.length < 2) return { error: 'profile: at least two [x, y] picture pixels along ONE side of the outline' };
	if (!pts.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))) return { error: 'profile: each point [x, y], numbers (picture pixels)' };
	if (!Number.isFinite(axisX)) return { error: 'on.axis: the x (picture pixels) of the axis the shape turns about' };
	const left = pts.filter((p) => p[0] < axisX - 0.5).length;
	const right = pts.filter((p) => p[0] > axisX + 0.5).length;
	if (left && right) return { error: 'profile: points on BOTH sides of the axis (x ' + axisX + '): give one side only, from the axis out' };
	const k = metresPerPixel(u, size);
	const ordered = pts[0][1] >= pts[pts.length - 1][1] ? pts : [...pts].reverse();
	const bottom = Math.max(...ordered.map((p) => p[1]));
	const top = Math.min(...ordered.map((p) => p[1]));
	if (!(bottom - top > 0)) return { error: 'profile: the points have no height (they all lie on one picture row)' };
	const r6 = (/** @type {number} */ v) => Math.round(v * 1e6) / 1e6;
	const profile = ordered.map((p) => /** @type {[number, number]} */ ([r6(Math.abs(p[0] - axisX) * k), r6((bottom - p[1]) * k)]));
	return { profile, base: pixelToPlane(u, size, [axisX, bottom]), height: r6((bottom - top) * k), radius: r6(Math.max(...profile.map((p) => p[0]))) };
}

/**
 * 110 row 5: SNAP TO THE EDGE. Points placed by eye each move along the outline's own normal to the strongest colour
 * step within `radius` pixels (a nearer step wins a tie); a point with no step near it stays, and so do the two ends
 * of an open run (a lathe profile's ends sit on the axis). App-side: it returns points, never pixels.
 * @param {Uint8ClampedArray | Uint8Array} rgba @param {number} w @param {number} h @param {number[][]} pts
 * @param {{radius?: number, closed?: boolean}} [o] @returns {{points: number[][], moved: number, mean: number}}
 *   mean = how far the moved points went, in pixels
 */
export function snapToEdge(rgba, w, h, pts, o = {}) {
	const radius = Math.max(1, Math.min(64, Number(o.radius) || 8));
	const closed = o.closed !== false;
	const at = (/** @type {number} */ x, /** @type {number} */ y) => {
		const xi = Math.min(w - 1, Math.max(0, Math.round(x - 0.5)));
		const yi = Math.min(h - 1, Math.max(0, Math.round(y - 0.5)));
		return (yi * w + xi) * 4;
	};
	let moved = 0;
	let sum = 0;
	const points = pts.map((p, i) => {
		const prev = pts[i - 1] ?? (closed ? pts[pts.length - 1] : null);
		const next = pts[i + 1] ?? (closed ? pts[0] : null);
		if (!prev || !next) return p;
		const tx = next[0] - prev[0];
		const ty = next[1] - prev[1];
		const len = Math.hypot(tx, ty);
		if (len < 1e-6) return p;
		const nx = -ty / len;
		const ny = tx / len;
		// the colour step across a 3 px window, at every half pixel along the normal
		/** @type {number[]} */
		const steps = [];
		let peak = 0;
		let peakScore = 0;
		for (let s = 0; s <= radius * 4; s++) {
			const t = -radius + s * 0.5;
			const a = at(p[0] + nx * (t - 1.5), p[1] + ny * (t - 1.5));
			const b = at(p[0] + nx * (t + 1.5), p[1] + ny * (t + 1.5));
			const step = Math.hypot(rgba[a] - rgba[b], rgba[a + 1] - rgba[b + 1], rgba[a + 2] - rgba[b + 2]);
			steps.push(step);
			const score = step * (1 - (0.35 * Math.abs(t)) / radius);
			if (score > peakScore) {
				peakScore = score;
				peak = s;
			}
		}
		// a hard edge reads the same step everywhere the window straddles it: the edge is the MIDDLE of that run
		let lo = peak;
		let hi = peak;
		while (lo > 0 && steps[lo - 1] >= steps[peak] * 0.92) lo--;
		while (hi < steps.length - 1 && steps[hi + 1] >= steps[peak] * 0.92) hi++;
		const best = -radius + ((lo + hi) / 2) * 0.5;
		if (peakScore < 14 || Math.abs(best) < 0.25) return p;
		moved++;
		sum += Math.abs(best);
		return [p[0] + nx * best, p[1] + ny * best];
	});
	return { points, moved, mean: moved ? Math.round((sum / moved) * 10) / 10 : 0 };
}

/** the radius a call's `snap` asks for: true = 10 picture pixels, a number = that many (1-64); false/absent = none
 * @param {any} snap @returns {number} */
export const snapRadius = (snap) => (snap === true ? 10 : Number.isFinite(Number(snap)) && Number(snap) > 0 ? Math.max(1, Math.min(64, Number(snap))) : 0);
