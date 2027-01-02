// 111 DEFORM — THE LATTICE DEFORMER'S MATHS (a pure leaf: no three, no stores).
//
// A lattice is a box of control points, `n = [nx, ny, nz]` per axis (2..5 each), in its OWNER's local frame
// (`box.min` + `box.size`). Each control point stores an OFFSET from its rest position (owner-local metres), so a
// lattice nobody touched is all zeros and deforms nothing. A vertex at box coordinates uvw in [0,1]^3 moves by the
// interpolated offset:
//   trilinear ('tri'): piecewise linear between the eight points of its cell
//   Bezier    ('bez'): the Bernstein sum over every point (smooth, global; n = 2 is the same as trilinear)
// Both reproduce a linear function exactly, so "position + interpolated offset" IS the classic free-form deformation
// and nothing has to be re-encoded when a count changes from 2 to 5. A vertex outside the box takes the offset of the
// nearest point on the box face (uvw is clamped): continuous, and a mesh larger than its lattice does not tear.
//
// ONE formula, written four times and kept line for line: `evalUvw` here (the CPU: Apply, picking, bounds, tests),
// `latticeGlsl` below (WebGL vertex stage, counts compiled in), `latticeGlslAny` (the same sum with the counts as
// uniforms, for a pass that draws every object with ONE material: Wireframe, the selection outline's mask) and
// `cinematic/fxCover.js` DEFORM.lattice (TSL, the Cinematic view). Each returns the displacement AND the Jacobian,
// so normals follow the deformed surface (inverse transpose).
//
// VERSIONS. A block carries no `v` today (absent = 1). A block this build cannot read (a higher `v`, a mode or an
// order it does not know, more than 5 points on an axis) was MADE WITH A NEWER VERSION: `latticeIsNewer` says so,
// `normalizeLattice` returns null for it, and every writer keeps it VERBATIM (stored, saved, sent on) and draws the
// plain mesh. Fields this build does not know inside a block it CAN read ride along untouched.

export const LATTICE_MIN = 2;
export const LATTICE_MAX = 5;
export const LATTICE_MAX_POINTS = LATTICE_MAX ** 3;

/** the block shape this build writes and reads (never written while it is 1: absent = 1) */
export const LATTICE_VERSION = 1;

/** @typedef {{ n: [number, number, number], mode: 'tri' | 'bez', order?: 'pre' | 'post', box: { min: number[], size: number[] }, p: number[], forms?: Record<string, number[]>, form?: string }} Lattice */

const KNOWN_KEYS = new Set(['n', 'mode', 'order', 'box', 'p', 'forms', 'form', 'v']);
/** unknown fields of a readable block ride along up to this much JSON (a newer build's additive field, not a payload) */
const EXTRA_MAX = 2000;

/**
 * Was this block made with a newer version of the app than this build can read? Then it is kept as it is (never
 * normalized, never drawn) and the app says so once.
 * @param {any} raw
 */
export function latticeIsNewer(raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
	if (Number(raw.v) > LATTICE_VERSION) return true;
	if (raw.mode !== undefined && raw.mode !== 'tri' && raw.mode !== 'bez') return true;
	if (raw.order !== undefined && raw.order !== 'pre' && raw.order !== 'post') return true;
	return Array.isArray(raw.n) && raw.n.some((/** @type {any} */ v) => Number(v) > LATTICE_MAX);
}
/** the sentence every surface uses for such a block */
export const LATTICE_NEWER_NOTE = 'Made with a newer version of the app: kept and shared, but this version cannot show or edit this deformation.';

/** forms kept on one object, and the longest name */
export const FORMS_MAX = 16;
export const FORM_NAME_MAX = 32;
/** the form every lattice has: all offsets zero. Never stored. */
export const REST_FORM = 'rest';
/** a form name as stored: trimmed, lower-case letters / digits / - _ and spaces, never 'rest' @param {any} raw */
export function formName(raw) {
	const name = String(raw ?? '').trim().toLowerCase().replace(/[^a-z0-9 _-]/g, '').slice(0, FORM_NAME_MAX);
	return name && name !== REST_FORM ? name : '';
}

const r5 = (/** @type {number} */ v) => Math.round(v * 1e5) / 1e5;
const fin = (/** @type {any} */ v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** @param {number[]} n */
export const pointCount = (n) => n[0] * n[1] * n[2];
/** @param {number} i @param {number} j @param {number} k @param {number[]} n */
export const pointIndex = (i, j, k, n) => i + n[0] * (j + n[1] * k);

/**
 * The one boundary: a stored / received block becomes a valid lattice or null. Offsets are rounded to 1e-5 m so two
 * peers hold the same numbers. Null for a block made with a newer version (see VERSIONS above: the caller keeps the
 * raw block). Fields this build does not know are carried over as they are.
 * @param {any} raw @returns {Lattice | null}
 */
export function normalizeLattice(raw) {
	if (!raw || typeof raw !== 'object' || !Array.isArray(raw.n) || raw.n.length !== 3) return null;
	if (latticeIsNewer(raw)) return null;
	const n = /** @type {[number, number, number]} */ (raw.n.map((/** @type {any} */ v) => Math.min(LATTICE_MAX, Math.max(LATTICE_MIN, Math.round(fin(v, 2))))));
	const box = raw.box;
	if (!box || !Array.isArray(box.min) || !Array.isArray(box.size) || box.min.length !== 3 || box.size.length !== 3) return null;
	const size = box.size.map((/** @type {any} */ v) => Math.max(1e-4, Math.abs(fin(v, 1))));
	const count = pointCount(n);
	const p = new Array(count * 3).fill(0);
	if (Array.isArray(raw.p) && raw.p.length === count * 3) for (let i = 0; i < p.length; i++) p[i] = r5(fin(raw.p[i]));
	/** @type {Lattice} */
	const out = { n, mode: raw.mode === 'bez' ? 'bez' : 'tri', box: { min: box.min.map((/** @type {any} */ v) => r5(fin(v))), size: size.map(r5) }, p };
	if (raw.order === 'pre' || raw.order === 'post') out.order = raw.order;
	// FORMS: named sets of offsets (same length as `p`); a form of another length is dropped (the counts changed
	// under it). Absent when there are none, so a lattice with no forms is byte-identical to one that never had any.
	if (raw.forms && typeof raw.forms === 'object' && !Array.isArray(raw.forms)) {
		/** @type {Record<string, number[]>} */
		const forms = {};
		let kept = 0;
		for (const [key, value] of Object.entries(raw.forms)) {
			const name = formName(key);
			if (!name || kept >= FORMS_MAX || !Array.isArray(value) || value.length !== count * 3) continue;
			forms[name] = value.map((v) => r5(fin(v)));
			kept++;
		}
		if (kept) out.forms = forms;
	}
	// the form the object is IN (what `p` was last set from); absent = hand-shaped or rest
	if (typeof raw.form === 'string' && (raw.form === REST_FORM || out.forms?.[raw.form])) out.form = raw.form;
	/** @type {Record<string, any> | null} */
	let extra = null;
	for (const key of Object.keys(raw)) if (!KNOWN_KEYS.has(key)) (extra ??= {})[key] = raw[key];
	if (extra) {
		try {
			const json = JSON.stringify(extra);
			if (json.length <= EXTRA_MAX) Object.assign(out, JSON.parse(json));
		} catch {
			/* not plain data: left out */
		}
	}
	return out;
}

/**
 * The range a vertex's displacement can take, owner-local: per axis the smallest and the largest offset. Both
 * interpolations are convex sums of the offsets (the weights are >= 0 and add up to one, uvw is clamped), so no
 * vertex moves outside it. Bounds for culling grow by this much and never clip a stretched object.
 * @param {ArrayLike<number>} pose three per point @param {number[]} [out] [minX, minY, minZ, maxX, maxY, maxZ]
 */
export function offsetRange(pose, out = [0, 0, 0, 0, 0, 0]) {
	out[0] = out[1] = out[2] = Infinity;
	out[3] = out[4] = out[5] = -Infinity;
	for (let i = 0; i + 2 < pose.length; i += 3)
		for (let c = 0; c < 3; c++) {
			const v = pose[i + c];
			if (v < out[c]) out[c] = v;
			if (v > out[3 + c]) out[3 + c] = v;
		}
	if (!(out[0] <= out[3])) out.fill(0);
	return out;
}

/** The offsets of form `name` ('rest' = zeros), or null. @param {Lattice} lat @param {string} name @returns {number[] | null} */
export function formOffsets(lat, name) {
	if (name === REST_FORM) return new Array(pointCount(lat.n) * 3).fill(0);
	return lat.forms?.[name] ?? null;
}

/**
 * A preset shape as offsets: the AI's and the Inspector's "squash / stretch / bend / twist / taper / skew" in one
 * place. `amount` is a fraction of the box (0.3 = 30 %; a twist / bend of amount 1 = 90 degrees end to end), `axis`
 * the axis the shape runs along. Squash and stretch keep the volume (the other two axes scale by 1 / sqrt(s)) and
 * hold the box's low face still, which is what a ball landing on the ground does.
 * @param {{ n: number[], box: { min: number[], size: number[] } }} lat
 * @param {'squash' | 'stretch' | 'bend' | 'twist' | 'taper' | 'skew'} preset @param {number} [amount] @param {'x' | 'y' | 'z'} [axis]
 */
export function presetOffsets(lat, preset, amount = 0.3, axis = 'y') {
	const a = Math.max(0, 'xyz'.indexOf(axis));
	const b = (a + 1) % 3, c = (a + 2) % 3;
	const { min, size } = lat.box;
	const count = pointCount(lat.n);
	const out = new Array(count * 3).fill(0);
	const rest = [0, 0, 0];
	const amt = Math.min(2, Math.max(-2, fin(amount, 0.3)));
	for (let idx = 0; idx < count; idx++) {
		restPoint(/** @type {any} */ (lat), idx, rest);
		const t = (rest[a] - min[a]) / size[a]; // 0..1 along the axis
		const pb = rest[b] - (min[b] + size[b] / 2), pc = rest[c] - (min[c] + size[c] / 2); // from the axis line
		const next = rest.slice();
		if (preset === 'squash' || preset === 'stretch') {
			const s = preset === 'squash' ? Math.max(0.05, 1 - amt) : 1 + amt;
			const k = 1 / Math.sqrt(s);
			next[a] = min[a] + (rest[a] - min[a]) * s;
			next[b] = min[b] + size[b] / 2 + pb * k;
			next[c] = min[c] + size[c] / 2 + pc * k;
		} else if (preset === 'taper') {
			const k = 1 - amt * t;
			next[b] = min[b] + size[b] / 2 + pb * k;
			next[c] = min[c] + size[c] / 2 + pc * k;
		} else if (preset === 'skew') {
			next[b] = rest[b] + amt * size[a] * t;
		} else if (preset === 'twist') {
			const ang = amt * (Math.PI / 2) * t;
			next[b] = min[b] + size[b] / 2 + pb * Math.cos(ang) - pc * Math.sin(ang);
			next[c] = min[c] + size[c] / 2 + pb * Math.sin(ang) + pc * Math.cos(ang);
		} else if (preset === 'bend') {
			// bend the axis into an arc in the (a, b) plane, the low face held
			const ang = amt * (Math.PI / 2) * t;
			const h = (rest[a] - min[a]);
			const total = amt * (Math.PI / 2);
			const R = Math.abs(total) > 1e-4 ? size[a] / total : 0;
			const ca = R ? R * Math.sin(ang) : h, cb = R ? R * (1 - Math.cos(ang)) : 0; // the arc's centre line
			next[a] = min[a] + ca - pb * Math.sin(ang);
			next[b] = min[b] + size[b] / 2 + cb + pb * Math.cos(ang);
		}
		for (let q = 0; q < 3; q++) out[idx * 3 + q] = r5(next[q] - rest[q]);
	}
	return out;
}

/** A fresh, undeformed lattice. @param {number[]} n @param {{min: number[], size: number[]}} box @param {'tri' | 'bez'} [mode] */
export function makeLattice(n, box, mode = 'tri') {
	return /** @type {Lattice} */ (normalizeLattice({ n, mode, box, p: [] }));
}

/** Rest position of control point (i, j, k), owner-local. @param {Lattice} lat @param {number} idx @param {number[]} [out] */
export function restPoint(lat, idx, out = [0, 0, 0]) {
	const [nx, ny] = lat.n;
	const i = idx % nx;
	const j = Math.floor(idx / nx) % ny;
	const k = Math.floor(idx / (nx * ny));
	out[0] = lat.box.min[0] + (lat.box.size[0] * i) / (nx - 1);
	out[1] = lat.box.min[1] + (lat.box.size[1] * j) / (ny - 1);
	out[2] = lat.box.min[2] + (lat.box.size[2] * k) / (lat.n[2] - 1);
	return out;
}

/**
 * Change the counts and keep the SHAPE: the new points sample the old deformation at their rest positions.
 * Exact for trilinear going up by subdivision, an approximation otherwise (said in the report).
 * @param {Lattice} lat @param {number[]} n
 */
export function resampleLattice(lat, n) {
	const next = makeLattice(n, lat.box, lat.mode);
	if (lat.order) next.order = lat.order;
	const d = [0, 0, 0];
	const count = pointCount(next.n);
	for (let idx = 0; idx < count; idx++) {
		const [nx, ny, nz] = next.n;
		const u = (idx % nx) / (nx - 1);
		const v = (Math.floor(idx / nx) % ny) / (ny - 1);
		const w = Math.floor(idx / (nx * ny)) / (nz - 1);
		evalUvw(lat.n, lat.mode, lat.p, u, v, w, d, null);
		next.p[idx * 3] = r5(d[0]);
		next.p[idx * 3 + 1] = r5(d[1]);
		next.p[idx * 3 + 2] = r5(d[2]);
	}
	return next;
}

const BINOM = [[1], [1, 1], [1, 2, 1], [1, 3, 3, 1], [1, 4, 6, 4, 1]];

/** Bernstein weights and their derivatives for degree m at t. @param {number} m @param {number} t @param {number[]} b @param {number[]} db */
function bernstein(m, t, b, db) {
	const s = 1 - t;
	for (let i = 0; i <= m; i++) {
		const c = BINOM[m][i];
		b[i] = c * t ** i * s ** (m - i);
		db[i] = c * ((i ? i * t ** (i - 1) * s ** (m - i) : 0) - (m - i ? (m - i) * t ** i * s ** (m - i - 1) : 0));
	}
}

const _bu = [0, 0, 0, 0, 0], _bv = [0, 0, 0, 0, 0], _bw = [0, 0, 0, 0, 0];
const _du = [0, 0, 0, 0, 0], _dv = [0, 0, 0, 0, 0], _dw = [0, 0, 0, 0, 0];

/**
 * Offset at box coordinates (u, v, w) (clamped to the box) and, when `jac` is given, its derivative with respect to
 * uvw as nine numbers, column-major [dD/du | dD/dv | dD/dw] (zero along an axis the point is clamped on).
 * @param {number[]} n @param {'tri' | 'bez'} mode @param {ArrayLike<number>} p offsets (3 per point)
 * @param {number} u @param {number} v @param {number} w @param {number[]} out @param {number[] | null} jac
 */
export function evalUvw(n, mode, p, u, v, w, out, jac) {
	const [nx, ny, nz] = n;
	const inX = u >= 0 && u <= 1 ? 1 : 0, inY = v >= 0 && v <= 1 ? 1 : 0, inZ = w >= 0 && w <= 1 ? 1 : 0;
	u = Math.min(1, Math.max(0, u));
	v = Math.min(1, Math.max(0, v));
	w = Math.min(1, Math.max(0, w));
	if (mode === 'bez') {
		bernstein(nx - 1, u, _bu, _du);
		bernstein(ny - 1, v, _bv, _dv);
		bernstein(nz - 1, w, _bw, _dw);
		out[0] = out[1] = out[2] = 0;
		if (jac) jac.fill(0);
		for (let k = 0; k < nz; k++)
			for (let j = 0; j < ny; j++) {
				const wjk = _bv[j] * _bw[k], dj = _dv[j] * _bw[k], dk = _bv[j] * _dw[k];
				for (let i = 0; i < nx; i++) {
					const o = (i + nx * (j + ny * k)) * 3;
					const b = _bu[i] * wjk;
					for (let c = 0; c < 3; c++) {
						const val = p[o + c];
						out[c] += val * b;
						if (jac) {
							jac[c] += val * _du[i] * wjk * inX;
							jac[3 + c] += val * _bu[i] * dj * inY;
							jac[6 + c] += val * _bu[i] * dk * inZ;
						}
					}
				}
			}
		return out;
	}
	const gx = u * (nx - 1), gy = v * (ny - 1), gz = w * (nz - 1);
	const bx = Math.min(Math.floor(gx), nx - 2), by = Math.min(Math.floor(gy), ny - 2), bz = Math.min(Math.floor(gz), nz - 2);
	const fx = gx - bx, fy = gy - by, fz = gz - bz;
	const at = (/** @type {number} */ i, /** @type {number} */ j, /** @type {number} */ k) => (i + nx * (j + ny * k)) * 3;
	const o000 = at(bx, by, bz), o100 = at(bx + 1, by, bz), o010 = at(bx, by + 1, bz), o110 = at(bx + 1, by + 1, bz);
	const o001 = at(bx, by, bz + 1), o101 = at(bx + 1, by, bz + 1), o011 = at(bx, by + 1, bz + 1), o111 = at(bx + 1, by + 1, bz + 1);
	for (let c = 0; c < 3; c++) {
		const a000 = p[o000 + c], a100 = p[o100 + c], a010 = p[o010 + c], a110 = p[o110 + c];
		const a001 = p[o001 + c], a101 = p[o101 + c], a011 = p[o011 + c], a111 = p[o111 + c];
		const x00 = a000 + (a100 - a000) * fx, x10 = a010 + (a110 - a010) * fx;
		const x01 = a001 + (a101 - a001) * fx, x11 = a011 + (a111 - a011) * fx;
		const y0 = x00 + (x10 - x00) * fy, y1 = x01 + (x11 - x01) * fy;
		out[c] = y0 + (y1 - y0) * fz;
		if (jac) {
			const e0 = a100 - a000, e1 = a110 - a010, e2 = a101 - a001, e3 = a111 - a011;
			const m0 = e0 + (e1 - e0) * fy, m1 = e2 + (e3 - e2) * fy;
			jac[c] = (m0 + (m1 - m0) * fz) * (nx - 1) * inX;
			const d0 = x10 - x00, d1 = x11 - x01;
			jac[3 + c] = (d0 + (d1 - d0) * fz) * (ny - 1) * inY;
			jac[6 + c] = (y1 - y0) * (nz - 1) * inZ;
		}
	}
	return out;
}

/**
 * Deform a run of points on the CPU (Apply, picking). `toUvw` is a column-major 4x4 taking a point in the positions'
 * frame to box coordinates, `fromOwner` a column-major 3x3 taking an owner-local vector to that frame; `normals`
 * (optional, same length) are rotated by the inverse transpose of the Jacobian and renormalized.
 * @param {{ n: number[], mode: 'tri' | 'bez' }} lat @param {ArrayLike<number>} pose offsets (3 per point)
 * @param {Float32Array} positions written in place @param {ArrayLike<number>} toUvw @param {ArrayLike<number>} fromOwner
 * @param {Float32Array | null} [normals] @param {number} [mix]
 */
export function deformPoints(lat, pose, positions, toUvw, fromOwner, normals = null, mix = 1) {
	const m = toUvw, f = fromOwner;
	const d = [0, 0, 0];
	const jac = normals ? new Array(9).fill(0) : null;
	const J = new Array(9);
	for (let i = 0; i < positions.length; i += 3) {
		const x = positions[i], y = positions[i + 1], z = positions[i + 2];
		const u = m[0] * x + m[4] * y + m[8] * z + m[12];
		const v = m[1] * x + m[5] * y + m[9] * z + m[13];
		const w = m[2] * x + m[6] * y + m[10] * z + m[14];
		evalUvw(lat.n, lat.mode, pose, u, v, w, d, jac);
		// a point the lattice does not move keeps its bytes (x + 0 would turn a -0 into +0), and its normal too
		if (d[0] !== 0 || d[1] !== 0 || d[2] !== 0) {
			positions[i] = x + mix * (f[0] * d[0] + f[3] * d[1] + f[6] * d[2]);
			positions[i + 1] = y + mix * (f[1] * d[0] + f[4] * d[1] + f[7] * d[2]);
			positions[i + 2] = z + mix * (f[2] * d[0] + f[5] * d[1] + f[8] * d[2]);
		}
		if (!normals || !jac || jac.every((value) => value === 0)) continue;
		// G = fromOwner * [dD/du dD/dv dDdw] (columns), J = I + mix * G * A with A = mat3(toUvw)
		for (let c = 0; c < 3; c++)
			for (let r = 0; r < 3; r++) {
				let g = 0;
				for (let q = 0; q < 3; q++) {
					// (G * A)[r][c] = sum_q G[r][q] * A[q][c]; G[r][q] = sum_s f[r + 3s] * jac[3q + s]
					const Grq = f[r] * jac[q * 3] + f[r + 3] * jac[q * 3 + 1] + f[r + 6] * jac[q * 3 + 2];
					g += Grq * m[c * 4 + q];
				}
				J[c * 3 + r] = (r === c ? 1 : 0) + mix * g;
			}
		// normal' = cofactor(J) * normal (the inverse transpose up to the determinant, which normalizing removes)
		const a = J[0], b = J[3], c2 = J[6], d2 = J[1], e = J[4], f2 = J[7], g2 = J[2], h = J[5], k = J[8];
		const nx = normals[i], ny = normals[i + 1], nz = normals[i + 2];
		const det = a * (e * k - f2 * h) - b * (d2 * k - f2 * g2) + c2 * (d2 * h - e * g2);
		const s = det < 0 ? -1 : 1;
		const ox = (e * k - f2 * h) * nx + (f2 * g2 - d2 * k) * ny + (d2 * h - e * g2) * nz;
		const oy = (c2 * h - b * k) * nx + (a * k - c2 * g2) * ny + (b * g2 - a * h) * nz;
		const oz = (b * f2 - c2 * e) * nx + (c2 * d2 - a * f2) * ny + (a * e - b * d2) * nz;
		const len = Math.hypot(ox, oy, oz) || 1;
		normals[i] = (s * ox) / len;
		normals[i + 1] = (s * oy) / len;
		normals[i + 2] = (s * oz) / len;
	}
	return positions;
}

/**
 * The GLSL for one lattice shape: uniforms + `vec3 latEval(vec3 p, out mat3 J)` (displacement in the mesh's frame and
 * the Jacobian of the deformed position). Counts and mode are compiled in, so a 2x2x2 trilinear lattice costs eight
 * uniform reads and no loop. Every identifier starts with `lat` + a capital: vertexDeform.js suffixes them per slot.
 * @param {number[]} n @param {'tri' | 'bez'} mode
 */
export function latticeGlsl(n, mode) {
	const [nx, ny, nz] = n;
	const count = nx * ny * nz;
	const head = /* glsl */ `
uniform mat4 latToUvw;
uniform mat3 latFromOwner;
uniform float latMix;
uniform vec3 latPts[${count}];
vec3 latAt(int i, int j, int k) { return latPts[i + ${nx} * (j + ${ny} * k)]; }
`;
	const tail = /* glsl */ `
	J = mat3(1.0) + latMix * (latFromOwner * mat3(du, dv, dw) * mat3(latToUvw));
	return latMix * (latFromOwner * d);
}
`;
	if (mode !== 'bez') {
		return (
			head +
			/* glsl */ `
vec3 latEval(vec3 p, out mat3 J) {
	vec3 uvw = (latToUvw * vec4(p, 1.0)).xyz;
	vec3 inside = step(vec3(0.0), uvw) * step(uvw, vec3(1.0));
	vec3 g = clamp(uvw, 0.0, 1.0) * vec3(${nx - 1}.0, ${ny - 1}.0, ${nz - 1}.0);
	vec3 f0 = min(floor(g), vec3(${nx - 2}.0, ${ny - 2}.0, ${nz - 2}.0));
	vec3 f = g - f0;
	ivec3 b = ivec3(f0);
	vec3 o000 = latAt(b.x, b.y, b.z), o100 = latAt(b.x + 1, b.y, b.z), o010 = latAt(b.x, b.y + 1, b.z), o110 = latAt(b.x + 1, b.y + 1, b.z);
	vec3 o001 = latAt(b.x, b.y, b.z + 1), o101 = latAt(b.x + 1, b.y, b.z + 1), o011 = latAt(b.x, b.y + 1, b.z + 1), o111 = latAt(b.x + 1, b.y + 1, b.z + 1);
	vec3 x00 = mix(o000, o100, f.x), x10 = mix(o010, o110, f.x), x01 = mix(o001, o101, f.x), x11 = mix(o011, o111, f.x);
	vec3 y0 = mix(x00, x10, f.y), y1 = mix(x01, x11, f.y);
	vec3 d = mix(y0, y1, f.z);
	vec3 du = mix(mix(o100 - o000, o110 - o010, f.y), mix(o101 - o001, o111 - o011, f.y), f.z) * ${nx - 1}.0 * inside.x;
	vec3 dv = mix(x10 - x00, x11 - x01, f.z) * ${ny - 1}.0 * inside.y;
	vec3 dw = (y1 - y0) * ${nz - 1}.0 * inside.z;` +
			tail
		);
	}
	/** Bernstein weights of one axis, written out (degree <= 4): `w<a>[i]` and derivatives `g<a>[i]` @param {string} a @param {number} m @param {string} t */
	const axis = (a, m, t) => {
		let s = `	float t${a} = ${t}; float s${a} = 1.0 - t${a};\n	float w${a}[${m + 1}]; float g${a}[${m + 1}];\n`;
		const pw = (/** @type {string} */ x, /** @type {number} */ e) => (e <= 0 ? '1.0' : Array(e).fill(x).join(' * '));
		for (let i = 0; i <= m; i++) {
			const c = BINOM[m][i];
			s += `	w${a}[${i}] = ${c}.0 * ${pw('t' + a, i)} * ${pw('s' + a, m - i)};\n`;
			const up = i ? `${i}.0 * ${pw('t' + a, i - 1)} * ${pw('s' + a, m - i)}` : '0.0';
			const down = m - i ? `${m - i}.0 * ${pw('t' + a, i)} * ${pw('s' + a, m - i - 1)}` : '0.0';
			s += `	g${a}[${i}] = ${c}.0 * (${up} - ${down});\n`;
		}
		return s;
	};
	return (
		head +
		/* glsl */ `
vec3 latEval(vec3 p, out mat3 J) {
	vec3 uvw = (latToUvw * vec4(p, 1.0)).xyz;
	vec3 inside = step(vec3(0.0), uvw) * step(uvw, vec3(1.0));
	vec3 c = clamp(uvw, 0.0, 1.0);
` +
		axis('u', nx - 1, 'c.x') +
		axis('v', ny - 1, 'c.y') +
		axis('w', nz - 1, 'c.z') +
		/* glsl */ `
	vec3 d = vec3(0.0), du = vec3(0.0), dv = vec3(0.0), dw = vec3(0.0);
	for (int k = 0; k < ${nz}; k++) for (int j = 0; j < ${ny}; j++) {
		float wjk = wv[j] * ww[k], dj = gv[j] * ww[k], dk = wv[j] * gw[k];
		for (int i = 0; i < ${nx}; i++) {
			vec3 o = latPts[i + ${nx} * (j + ${ny} * k)];
			d += o * (wu[i] * wjk); du += o * (gu[i] * wjk); dv += o * (wu[i] * dj); dw += o * (wu[i] * dk);
		}
	}
	du *= inside.x; dv *= inside.y; dw *= inside.z;` +
		tail
	);
}

/** Cache key of a lattice's program shape. @param {number[]} n @param {'tri' | 'bez'} mode @param {string} variant */
export const latticeKey = (n, mode, variant) => `lattice:${n.join('x')}:${mode === 'bez' ? 'bez' : 'tri'}:${variant}`;

/**
 * The same sum with counts and mode as UNIFORMS (`lov` = lattice, override): one block that serves every lattice
 * shape, for a material that draws many objects (scene.overrideMaterial: the Wireframe view, the selection
 * outline's mask, a draw-as mode). `lovOn` = 0 leaves a vertex alone, so objects without a lattice share the
 * program. Both modes go through one loop: trilinear is the same sum with hat weights (two non-zero per axis).
 */
export const LATTICE_GLSL_ANY = /* glsl */ `
uniform float lovOn;
uniform float lovPre;
uniform float lovBez;
uniform vec3 lovN;
uniform mat4 lovToUvw;
uniform mat3 lovFromOwner;
uniform vec3 lovPts[${LATTICE_MAX_POINTS}];
void lovBernstein(float t, int m, out float w[5], out float g[5]) {
	float d[5];
	for (int i = 0; i < 5; i++) { d[i] = 0.0; w[i] = 0.0; g[i] = 0.0; }
	d[0] = 1.0;
	for (int j = 1; j < m; j++) {
		float before = 0.0;
		for (int i = 0; i <= j; i++) { float cur = d[i]; d[i] = cur * (1.0 - t) + before * t; before = cur; }
	}
	float prev = 0.0;
	for (int i = 0; i <= m; i++) {
		float cur = i < m ? d[i] : 0.0;
		w[i] = cur * (1.0 - t) + prev * t;
		g[i] = float(m) * (prev - cur);
		prev = cur;
	}
}
void lovHat(float t, int n, out float w[5], out float g[5]) {
	for (int i = 0; i < 5; i++) { w[i] = 0.0; g[i] = 0.0; }
	float s = t * float(n - 1);
	int b = int(min(floor(s), float(n - 2)));
	float f = s - float(b);
	w[b] = 1.0 - f; w[b + 1] = f;
	g[b] = -float(n - 1); g[b + 1] = float(n - 1);
}
vec3 lovEval(vec3 p, out mat3 J) {
	vec3 uvw = (lovToUvw * vec4(p, 1.0)).xyz;
	vec3 inside = step(vec3(0.0), uvw) * step(uvw, vec3(1.0));
	vec3 c = clamp(uvw, 0.0, 1.0);
	ivec3 n = ivec3(lovN + 0.5);
	float wu[5]; float gu[5]; float wv[5]; float gv[5]; float ww[5]; float gw[5];
	if (lovBez > 0.5) { lovBernstein(c.x, n.x - 1, wu, gu); lovBernstein(c.y, n.y - 1, wv, gv); lovBernstein(c.z, n.z - 1, ww, gw); }
	else { lovHat(c.x, n.x, wu, gu); lovHat(c.y, n.y, wv, gv); lovHat(c.z, n.z, ww, gw); }
	vec3 d = vec3(0.0), du = vec3(0.0), dv = vec3(0.0), dw = vec3(0.0);
	for (int k = 0; k < n.z; k++) for (int j = 0; j < n.y; j++) {
		float wjk = wv[j] * ww[k], dj = gv[j] * ww[k], dk = wv[j] * gw[k];
		for (int i = 0; i < n.x; i++) {
			vec3 o = lovPts[i + n.x * (j + n.y * k)];
			d += o * (wu[i] * wjk); du += o * (gu[i] * wjk); dv += o * (wu[i] * dj); dw += o * (wu[i] * dk);
		}
	}
	du *= inside.x; dv *= inside.y; dw *= inside.z;
	J = mat3(1.0) + lovFromOwner * mat3(du, dv, dw) * mat3(lovToUvw);
	return lovFromOwner * d;
}
vec3 lovNormal(mat3 m, vec3 n) {
	vec3 r = mat3(cross(m[1], m[2]), cross(m[2], m[0]), cross(m[0], m[1])) * n;
	return dot(m[0], cross(m[1], m[2])) < 0.0 ? -r : r;
}
`;

/**
 * The weights the uniform block above computes, on the CPU (a unit test holds the two against `evalUvw`): one axis
 * of `count` points at `t` in 0..1. @param {boolean} bez @param {number} count @param {number} t
 * @returns {{ w: number[], g: number[] }}
 */
export function axisWeightsAny(bez, count, t) {
	const w = [0, 0, 0, 0, 0], g = [0, 0, 0, 0, 0];
	if (!bez) {
		const s = t * (count - 1);
		const b = Math.min(Math.floor(s), count - 2);
		const f = s - b;
		w[b] = 1 - f;
		w[b + 1] = f;
		g[b] = -(count - 1);
		g[b + 1] = count - 1;
		return { w, g };
	}
	const m = count - 1;
	const d = [1, 0, 0, 0, 0];
	for (let j = 1; j < m; j++) {
		let before = 0;
		for (let i = 0; i <= j; i++) {
			const cur = d[i];
			d[i] = cur * (1 - t) + before * t;
			before = cur;
		}
	}
	let prev = 0;
	for (let i = 0; i <= m; i++) {
		const cur = i < m ? d[i] : 0;
		w[i] = cur * (1 - t) + prev * t;
		g[i] = m * (prev - cur);
		prev = cur;
	}
	return { w, g };
}

/** A timeline channel for one control point's axis: `lat.<index>.<x|y|z>`. @param {string} channel */
export function parseLatticeChannel(channel) {
	const m = /^lat\.(\d{1,3})\.([xyz])$/.exec(channel);
	if (m) return { index: Number(m[1]), axis: 'xyz'.indexOf(m[2]), form: '' };
	// `lat.form.<name>`: the WEIGHT of a named form (0..1, may overshoot), the morph-target way
	const f = /^lat\.form\.([a-z0-9 _-]{1,32})$/.exec(channel);
	if (f) return { index: -1, axis: -1, form: f[1] };
	return null;
}

/** 111 deform-motion: how many control points the Animation window offers as rows at once (3 rows each) */
export const LATTICE_ROW_POINTS = 8;

/**
 * 111 deform-motion: the lattice rows the Animation window offers for an object: a weight row per saved form, then
 * X / Y / Z rows for the picked control point and the points that have moved (at most LATTICE_ROW_POINTS points;
 * any other point is still keyable through key_object `deform`). @param {any} lat a normalised lattice or null
 * @param {number} [picked] the point open in the editor, -1 = none @returns {string[]}
 */
export function latticeRowChannels(lat, picked = -1) {
	if (!lat || !Array.isArray(lat.n)) return [];
	const out = Object.keys(lat.forms ?? {}).map((f) => 'lat.form.' + f);
	const count = lat.n[0] * lat.n[1] * lat.n[2];
	/** @type {number[]} */
	const pts = picked >= 0 && picked < count ? [picked] : [];
	for (let i = 0; i < count && pts.length < LATTICE_ROW_POINTS; i++) {
		if (i !== picked && [0, 1, 2].some((a) => Math.abs(Number(lat.p?.[i * 3 + a]) || 0) > 1e-6)) pts.push(i);
	}
	for (const i of pts) for (const a of 'xyz') out.push('lat.' + i + '.' + a);
	return out;
}

/** 111 deform-motion: a lattice row's name ("Form: squash", "Point 7 X"), null for another channel @param {string} channel */
export function latticeChannelLabel(channel) {
	const ch = parseLatticeChannel(channel);
	if (!ch) return null;
	return ch.form ? 'Form: ' + ch.form : 'Point ' + ch.index + ' ' + 'XYZ'[ch.axis];
}

/**
 * A timeline pose: the weighted sum of the keyed forms plus the keyed raw points (a raw point channel REPLACES that
 * axis of that point). `weights` and `points` are what the clip drives at this instant.
 * @param {Lattice} lat @param {Record<string, number>} weights @param {Map<number, number> | null} points key = index * 3 + axis
 * @param {Float32Array} out
 */
export function poseFromChannels(lat, weights, points, out) {
	const names = Object.keys(weights);
	if (names.length) {
		out.fill(0);
		for (const name of names) {
			const f = lat.forms?.[name];
			const w = weights[name];
			if (!f || !w) continue;
			for (let i = 0; i < out.length; i++) out[i] += f[i] * w;
		}
	} else out.set(lat.p);
	if (points) for (const [slot, v] of points) if (slot < out.length) out[slot] = v;
	return out;
}
