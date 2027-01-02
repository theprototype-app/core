// Section cut (scout-102 #3) — the PURE half: the record a cut object carries and the plane it makes.
//
// A section cut is a replicated MARKER MESH (`/create SectionCut`, body from customGeometries) whose
// settings live on `userData.sectionCut` — the cameraObjects trick, so create, move, undo, save, prefabs,
// locks and peers all work through the paths every object already has. The plane runs through the
// marker's origin, across its local X and Y; the side its local +Z points to is KEPT (three.js keeps
// the positive side of a clipping plane), and `flip` keeps the other side instead.
// Imports nothing (units load it bare; the wire validator reads the shape test).

/** @typedef {{on: boolean, flip: boolean, visitors: boolean}} SectionCutSpec */

/** what a new cut starts with: on, the +Z side kept, visitors may slide it in Play */
export const SECTION_CUT_DEFAULT = Object.freeze({ on: true, flip: false, visitors: true });

/** the record's keys, in Inspector order */
export const SECTION_CUT_KEYS = Object.freeze(['on', 'flip', 'visitors']);

/** how far a visitor may slide a cut, either way, when the scene's size is not known (metres) */
export const SLIDE_FALLBACK = 10;

/**
 * Is this a section-cut record a peer may send? Only the three booleans, nothing else, so a hostile
 * shape cannot reach the runtime. null = the cut is removed (an undo past the create).
 * @param {unknown} v @returns {boolean}
 */
export function isSectionCutRecord(v) {
	if (v === null) return true;
	if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
	const keys = Object.keys(v);
	if (keys.length > SECTION_CUT_KEYS.length) return false;
	return keys.every((k) => SECTION_CUT_KEYS.includes(k) && typeof (/** @type {any} */ (v)[k]) === 'boolean');
}

/**
 * A record with the defaults filled in; anything that is not a boolean is the default.
 * @param {any} v @returns {SectionCutSpec}
 */
export function cleanSectionCut(v) {
	const src = v && typeof v === 'object' ? v : {};
	return {
		on: typeof src.on === 'boolean' ? src.on : SECTION_CUT_DEFAULT.on,
		flip: typeof src.flip === 'boolean' ? src.flip : SECTION_CUT_DEFAULT.flip,
		visitors: typeof src.visitors === 'boolean' ? src.visitors : SECTION_CUT_DEFAULT.visitors
	};
}

/**
 * THE plane of a cut, written into `out` as [nx, ny, nz, constant] (three.js Plane: n.p + constant = 0;
 * points with n.p + constant >= 0 are kept). `e` is the marker's world matrix (column-major, 16 numbers).
 * The normal is the cross product of the matrix's X and Y columns, so a scaled or sheared marker still
 * cuts along its own face. `slide` moves the plane along its normal (a visitor's slider; metres).
 * A degenerate matrix (zero scale) gives the +Y plane through the origin, never NaN.
 * @param {ArrayLike<number>} e @param {boolean} flip @param {number} slide @param {number[]} [out]
 * @returns {number[]}
 */
export function cutPlaneInto(e, flip, slide, out = [0, 0, 0, 0]) {
	const ax = e[0], ay = e[1], az = e[2];
	const bx = e[4], by = e[5], bz = e[6];
	let nx = ay * bz - az * by;
	let ny = az * bx - ax * bz;
	let nz = ax * by - ay * bx;
	const len = Math.hypot(nx, ny, nz);
	if (!(len > 1e-12) || !Number.isFinite(len)) {
		nx = 0;
		ny = 1;
		nz = 0;
	} else {
		nx /= len;
		ny /= len;
		nz /= len;
	}
	if (flip) {
		nx = -nx;
		ny = -ny;
		nz = -nz;
	}
	const s = Number.isFinite(slide) ? slide : 0;
	const px = e[12] + nx * s;
	const py = e[13] + ny * s;
	const pz = e[14] + nz * s;
	out[0] = nx;
	out[1] = ny;
	out[2] = nz;
	out[3] = -(nx * px + ny * py + nz * pz);
	return out;
}

/** Is a point kept by a plane from `cutPlaneInto`? @param {number[]} plane @param {number[]} p */
export function keeps(plane, p) {
	return plane[0] * p[0] + plane[1] * p[1] + plane[2] * p[2] + plane[3] >= 0;
}

/**
 * The slider's reach for a scene of this bounding radius: the whole scene either way, rounded up to a
 * whole metre, at least 1 m, at most 1 km.
 * @param {number} radius @returns {number}
 */
export function slideReach(radius) {
	if (!Number.isFinite(radius) || radius <= 0) return SLIDE_FALLBACK;
	return Math.min(1000, Math.max(1, Math.ceil(radius * 2)));
}

/** A slider value kept inside the reach. @param {number} v @param {number} reach */
export function clampSlide(v, reach) {
	if (!Number.isFinite(v)) return 0;
	return Math.max(-reach, Math.min(reach, v));
}
