// 108 M3 (lane 108-loft): SWEEP and LOFT, the record and the builder. PURE: the mesh kernel and numbers,
// no three.js, no stores (node tests, a Worker and the page run the same code).
//
// A loft is an ordinary mesh whose `userData.geometryParams = {gtype: 'Loft', params}`, the Vector / Terrain
// arch precedent: the `geometry` message, the `'geometry'` history kind and the toJSON / GLTF extras carry it,
// and the mesh is rebuilt from the params on every peer. The record is SELF-CONTAINED: the profile, the path
// and the sections are copied into it (in the object's own frame) when it is made, so deleting or moving the
// shapes it was made from never changes it.
//
//   sweep  `profile` (a 2D outline, metres) carried along `path` (3D points), with `twist` (degrees over the
//          whole length) and `scaleStart` -> `scaleEnd`. Frames are rotation-minimising (double reflection),
//          so a bent pipe does not corkscrew; a corner of a straight-line path is MITRED (the profile is
//          stretched across the bend so the wall keeps its thickness).
//   loft   a surface through `sections` (each a 2D outline with its own origin `o` and rotation `q`), straight
//          or `smooth` between them, `closed` back to the first; `caps` close the two ends.
//
// Every ring of the result has the same vertex count, so the sides are QUADS (stored as the face partition,
// `__topo`, so Edit Mesh opens a clean mesh) and the caps are kernel n-gons triangulated by the kernel's own
// ear clipping (no second triangulator, no second kernel). Normals: caps flat, sides smooth by angle (40
// degrees) like vectorSolid, so a round profile is round and a square one keeps its edges.
//
// `cleanLoft` is the ONE boundary: every key clamped or defaulted, unknown keys dropped, and the sample counts
// lowered until the mesh fits MAX_TRIANGLES — so a hostile record off the wire cannot ask for a million faces
// or freeze the tab. `loftBudget` says what a record would build before anything is built (the tools refuse
// with it).

import { MeshKernel } from '../meshKernel/kernel.js';
import { triangulatePolygon } from '../meshKernel/triangulate.js';
import { toArrays } from '../meshKernel/arrays.js';

export const LOFT_GTYPE = 'Loft';
export const LOFT_MODES = ['sweep', 'loft'];
/** points in one profile or section outline */
export const MAX_RING_POINTS = 128;
/** points of a sweep path */
export const MAX_PATH_POINTS = 256;
/** sections of a loft */
export const MAX_SECTIONS = 16;
/** samples along a sweep path */
export const MAX_SWEEP_SEGMENTS = 1024;
/** rows between two loft sections */
export const MAX_LOFT_SEGMENTS = 32;
/** triangles one loft may build (measured: about 0.1 s on the Mac at the cap; see loftLimits in the tests) */
export const MAX_TRIANGLES = 200_000;
const MAX_SIZE = 1000;
/** side faces whose normals are closer than this share a smooth normal */
const SMOOTH_COS = Math.cos((40 * Math.PI) / 180);
/** a mitre may stretch the profile at most this much across a bend */
const MITER_MAX = 4;

/* ------------------------------------------------------------------ small vector maths ---- */

/** @typedef {number[]} V3 */
/** @param {V3} a @param {V3} b @returns {V3} */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** @param {V3} a @param {V3} b @returns {V3} */
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
/** @param {V3} a @param {number} s @returns {V3} */
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
/** @param {V3} a @param {V3} b */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** @param {V3} a @param {V3} b @returns {V3} */
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** @param {V3} a */
const len = (a) => Math.sqrt(dot(a, a));
/** @param {V3} a @returns {V3 | null} */
const unit = (a) => {
	const l = len(a);
	return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : null;
};
/** rotate v about the unit axis k by angle a (Rodrigues) @param {V3} v @param {V3} k @param {number} a @returns {V3} */
function rotateAbout(v, k, a) {
	const c = Math.cos(a);
	const s = Math.sin(a);
	const kv = cross(k, v);
	const kd = dot(k, v) * (1 - c);
	return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd];
}
/** rotate v by the unit quaternion q = [x, y, z, w] @param {V3} v @param {number[]} q @returns {V3} */
export function quatRotate(v, q) {
	const [x, y, z, w] = q;
	const tx = 2 * (y * v[2] - z * v[1]);
	const ty = 2 * (z * v[0] - x * v[2]);
	const tz = 2 * (x * v[1] - y * v[0]);
	return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}
/** Newell normal (not normalised) of a 3D ring @param {V3[]} ring @returns {V3} */
function newell(ring) {
	let nx = 0;
	let ny = 0;
	let nz = 0;
	for (let i = 0; i < ring.length; i++) {
		const a = ring[i];
		const b = ring[(i + 1) % ring.length];
		nx += (a[1] - b[1]) * (a[2] + b[2]);
		ny += (a[2] - b[2]) * (a[0] + b[0]);
		nz += (a[0] - b[0]) * (a[1] + b[1]);
	}
	return [nx, ny, nz];
}
/** @param {V3[]} pts @returns {V3} */
function centroid(pts) {
	const c = [0, 0, 0];
	for (const p of pts) ((c[0] += p[0]), (c[1] += p[1]), (c[2] += p[2]));
	const n = pts.length || 1;
	return [c[0] / n, c[1] / n, c[2] / n];
}

/* ------------------------------------------------------------------ the record ---- */

/** @param {any} v @param {number} lo @param {number} hi @param {number} def */
const num = (v, lo, hi, def) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);
/** @param {any} v @param {number} lo @param {number} hi @param {number} def */
const int = (v, lo, hi, def) => Math.round(num(v, lo, hi, def));
/** @param {any} v @param {boolean} def */
const bool = (v, def) => (typeof v === 'boolean' ? v : def);

/** @returns {Record<string, any>} */
export function loftDefaults(mode = 'sweep') {
	const m = LOFT_MODES.includes(mode) ? mode : 'sweep';
	return {
		mode: m,
		profile: [],
		profileClosed: true,
		path: [],
		pathClosed: false,
		sections: [],
		closed: false,
		smooth: true,
		caps: true,
		twist: 0,
		scaleStart: 1,
		scaleEnd: 1,
		segments: m === 'sweep' ? 64 : 8,
		samples: 32
	};
}

/** 2D points, finite, in range, consecutive repeats dropped @param {any} raw @param {number} max @returns {number[][]} */
function cleanPts2(raw, max) {
	if (!Array.isArray(raw)) return [];
	/** @type {number[][]} */
	const out = [];
	for (const p of raw) {
		if (out.length >= max) break;
		if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
		const q = [num(p[0], -MAX_SIZE, MAX_SIZE, 0), num(p[1], -MAX_SIZE, MAX_SIZE, 0)];
		const last = out[out.length - 1];
		if (last && Math.abs(last[0] - q[0]) < 1e-9 && Math.abs(last[1] - q[1]) < 1e-9) continue;
		out.push(q);
	}
	return out;
}
/** 3D points, the same rules @param {any} raw @param {number} max @returns {number[][]} */
function cleanPts3(raw, max) {
	if (!Array.isArray(raw)) return [];
	/** @type {number[][]} */
	const out = [];
	for (const p of raw) {
		if (out.length >= max) break;
		if (!Array.isArray(p) || ![0, 1, 2].every((k) => Number.isFinite(p[k]))) continue;
		const q = [0, 1, 2].map((k) => num(p[k], -MAX_SIZE, MAX_SIZE, 0));
		const last = out[out.length - 1];
		if (last && len(sub(last, q)) < 1e-9) continue;
		out.push(q);
	}
	return out;
}
/** a closed ring does not repeat its first point at the end @param {number[][]} pts */
function dropClosingRepeat(pts) {
	if (pts.length > 2) {
		const a = pts[0];
		const b = pts[pts.length - 1];
		if (a.every((v, k) => Math.abs(v - b[k]) < 1e-9)) pts.pop();
	}
	return pts;
}
/** @param {any} q @returns {number[]} a unit quaternion (identity when unusable) */
function cleanQuat(q) {
	if (!Array.isArray(q) || q.length !== 4 || !q.every((v) => Number.isFinite(v))) return [0, 0, 0, 1];
	const l = Math.hypot(q[0], q[1], q[2], q[3]);
	return l > 1e-9 ? q.map((v) => v / l) : [0, 0, 0, 1];
}

/**
 * The ONE boundary. @param {any} raw @returns {Record<string, any>}
 */
export function cleanLoft(raw) {
	const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
	const mode = LOFT_MODES.includes(r.mode) ? r.mode : 'sweep';
	const d = loftDefaults(mode);
	/** @type {Record<string, any>} */
	const out = {
		mode,
		profile: [],
		profileClosed: bool(r.profileClosed, d.profileClosed),
		path: [],
		pathClosed: bool(r.pathClosed, d.pathClosed),
		sections: [],
		closed: bool(r.closed, d.closed),
		smooth: bool(r.smooth, d.smooth),
		caps: bool(r.caps, d.caps),
		twist: num(r.twist, -3600, 3600, d.twist),
		scaleStart: num(r.scaleStart, 0.01, 100, d.scaleStart),
		scaleEnd: num(r.scaleEnd, 0.01, 100, d.scaleEnd),
		segments: int(r.segments, 1, mode === 'sweep' ? MAX_SWEEP_SEGMENTS : MAX_LOFT_SEGMENTS, d.segments),
		samples: int(r.samples, 3, MAX_RING_POINTS, d.samples)
	};
	if (mode === 'sweep') {
		out.profile = cleanPts2(r.profile, MAX_RING_POINTS);
		if (out.profileClosed) dropClosingRepeat(out.profile);
		out.path = cleanPts3(r.path, MAX_PATH_POINTS);
		if (out.pathClosed) dropClosingRepeat(out.path);
		if (out.path.length < 3) out.pathClosed = false;
	} else {
		/** @type {any[]} */
		const sections = Array.isArray(r.sections) ? r.sections.slice(0, MAX_SECTIONS) : [];
		for (const s of sections) {
			if (!s || typeof s !== 'object') continue;
			const pts = cleanPts2(s.pts, MAX_RING_POINTS);
			if (out.profileClosed) dropClosingRepeat(pts);
			if (pts.length < 2) continue;
			out.sections.push({ pts, o: cleanPts3([s.o], 1)[0] ?? [0, 0, 0], q: cleanQuat(s.q) });
		}
		if (out.sections.length < 3) out.closed = false;
	}
	if (out.profileClosed && (mode === 'sweep' ? out.profile.length : Math.min(...out.sections.map((/** @type {any} */ s) => s.pts.length), 99)) < 3)
		out.profileClosed = false;
	// the cap: fewer samples until it fits (a record off the wire never builds more than MAX_TRIANGLES)
	for (let i = 0; i < 40 && loftBudget(out).triangles > MAX_TRIANGLES; i++) {
		if (out.segments > 1) out.segments = Math.max(1, Math.floor(out.segments * 0.8));
		else if (out.samples > 3) out.samples = Math.max(3, Math.floor(out.samples * 0.8));
		else break;
	}
	return out;
}

/** is the record buildable (a profile and a path, or two sections)? @param {Record<string, any>} p */
export function loftReady(p) {
	return p.mode === 'sweep' ? p.profile.length >= 2 && p.path.length >= 2 : p.sections.length >= 2;
}

/** points per ring the build will use @param {Record<string, any>} p */
function ringCount(p) {
	if (p.mode === 'sweep') return p.profile.length;
	const counts = p.sections.map((/** @type {any} */ s) => s.pts.length);
	return counts.length && counts.every((/** @type {number} */ c) => c === counts[0]) ? counts[0] : p.samples;
}

/** rings along the length the build will use @param {Record<string, any>} p */
function rowCount(p) {
	if (p.mode === 'sweep') {
		if (p.path.length < 2) return 0;
		if (!p.smooth) return Math.max(p.path.length, p.segments + 1) + (p.pathClosed ? 0 : 0);
		return p.pathClosed ? Math.max(3, p.segments) : p.segments + 1;
	}
	const n = p.sections.length;
	if (n < 2) return 0;
	const spans = p.closed ? n : n - 1;
	return spans * p.segments + (p.closed ? 0 : 1);
}

/**
 * What a record would build, before anything is built.
 * @param {Record<string, any>} p a CLEAN record
 * @returns {{points: number, rows: number, triangles: number, floats: number}}
 */
export function loftBudget(p) {
	const n = ringCount(p);
	const rows = rowCount(p);
	if (n < 2 || rows < 2) return { points: n, rows, triangles: 0, floats: 0 };
	const loop = p.mode === 'sweep' ? p.pathClosed : p.closed;
	const spans = loop ? rows : rows - 1;
	const sides = (p.profileClosed ? n : n - 1) * spans * 2;
	const caps = p.caps && p.profileClosed && !loop ? 2 * (n - 2) : 0;
	const triangles = sides + caps;
	return { points: n, rows, triangles, floats: triangles * 9 };
}

/**
 * Sections in order along the line they make: the two that lie farthest apart are the ends, and the rest sort by
 * where they fall between them. The run goes upwards when the line climbs (a vase is built from its foot), else it
 * starts at the end nearer the first one picked.
 * @template {{o: number[]}} T @param {T[]} list @returns {T[]}
 */
export function orderSections(list) {
	if (list.length < 2) return list;
	/** @param {number[]} p @param {number[]} q */
	const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
	/** @param {number[]} from */
	const farthest = (from) => list.reduce((best, s) => (dist(s.o, from) > dist(best.o, from) ? s : best), list[0]).o;
	let a = farthest(list[0].o);
	let b = farthest(a);
	let axis = b.map((v, k) => v - a[k]);
	const l = Math.hypot(axis[0], axis[1], axis[2]) || 1;
	const climbs = Math.abs(axis[1]) / l > 0.2;
	if (climbs ? axis[1] < 0 : dist(list[0].o, b) < dist(list[0].o, a)) {
		[a, b] = [b, a];
		axis = axis.map((v) => -v);
	}
	return list
		.map((s, i) => ({ s, t: s.o.reduce((sum, v, k) => sum + (v - a[k]) * axis[k], 0), i }))
		.sort((x, y) => x.t - y.t || x.i - y.i)
		.map((x) => x.s);
}

/* ------------------------------------------------------------------ curves ---- */

/**
 * Centripetal Catmull-Rom through the points, sampled densely, then resampled to `count` points evenly by
 * arc length. @param {V3[]} pts @param {boolean} closed @param {number} count
 * @returns {{p: V3[], t: V3[]}} points and unit tangents
 */
function smoothCurve(pts, closed, count) {
	const n = pts.length;
	const spans = closed ? n : n - 1;
	const at = (/** @type {number} */ i) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]);
	/** @type {V3[]} */
	const dense = [];
	const per = Math.max(4, Math.min(32, Math.ceil((count * 4) / Math.max(1, spans))));
	for (let s = 0; s < spans; s++) {
		let p0 = at(s - 1);
		const p1 = at(s);
		const p2 = at(s + 1);
		let p3 = at(s + 2);
		// open ends: mirror the neighbour so the curve leaves the end along its chord
		if (!closed && s === 0) p0 = sub(mul(p1, 2), p2);
		if (!closed && s === spans - 1) p3 = sub(mul(p2, 2), p1);
		const d01 = Math.max(Math.sqrt(len(sub(p1, p0))), 1e-6);
		const d12 = Math.max(Math.sqrt(len(sub(p2, p1))), 1e-6);
		const d23 = Math.max(Math.sqrt(len(sub(p3, p2))), 1e-6);
		// tangents (Barry-Goldman, as three's CatmullRomCurve3 centripetal)
		let t1 = add(sub(mul(sub(p1, p0), 1 / d01), mul(sub(p2, p0), 1 / (d01 + d12))), mul(sub(p2, p1), 1 / d12));
		let t2 = add(sub(mul(sub(p2, p1), 1 / d12), mul(sub(p3, p1), 1 / (d12 + d23))), mul(sub(p3, p2), 1 / d23));
		t1 = mul(t1, d12);
		t2 = mul(t2, d12);
		for (let k = 0; k < per; k++) {
			const u = k / per;
			const u2 = u * u;
			const u3 = u2 * u;
			const h00 = 2 * u3 - 3 * u2 + 1;
			const h10 = u3 - 2 * u2 + u;
			const h01 = -2 * u3 + 3 * u2;
			const h11 = u3 - u2;
			dense.push(add(add(mul(p1, h00), mul(t1, h10)), add(mul(p2, h01), mul(t2, h11))));
		}
	}
	if (!closed) dense.push(pts[n - 1]);
	else dense.push(pts[0]);
	// arc length
	const cum = [0];
	for (let i = 1; i < dense.length; i++) cum.push(cum[i - 1] + len(sub(dense[i], dense[i - 1])));
	const total = cum[cum.length - 1] || 1;
	/** @type {V3[]} */
	const out = [];
	const m = closed ? count : count - 1;
	let j = 0;
	for (let k = 0; k < count; k++) {
		const want = (k / m) * total;
		while (j < cum.length - 2 && cum[j + 1] < want) j++;
		const seg = cum[j + 1] - cum[j] || 1;
		const f = Math.min(1, Math.max(0, (want - cum[j]) / seg));
		out.push(add(dense[j], mul(sub(dense[j + 1], dense[j]), f)));
	}
	/** @type {V3[]} */
	const tangents = out.map((_, k) => {
		const prev = closed ? out[(k - 1 + count) % count] : out[Math.max(0, k - 1)];
		const next = closed ? out[(k + 1) % count] : out[Math.min(count - 1, k + 1)];
		return unit(sub(next, prev)) ?? [0, 0, 1];
	});
	return { p: out, t: tangents };
}

/**
 * A straight-line path: its corners kept, each leg split evenly so the whole has about `count` points; the
 * tangent at a corner is the bisector and `miter` says how far to stretch the profile across the bend.
 * @param {V3[]} pts @param {boolean} closed @param {number} count
 * @returns {{p: V3[], t: V3[], miter: (null | {dir: V3, f: number})[]}}
 */
function polylinePath(pts, closed, count) {
	const n = pts.length;
	const legs = closed ? n : n - 1;
	const lens = [];
	let total = 0;
	for (let i = 0; i < legs; i++) {
		const l = len(sub(pts[(i + 1) % n], pts[i]));
		lens.push(l);
		total += l;
	}
	const extra = Math.max(0, count - (closed ? n : n));
	/** @type {V3[]} */
	const p = [];
	/** @type {V3[]} */
	const t = [];
	/** @type {(null | {dir: V3, f: number})[]} */
	const miter = [];
	const legDir = (/** @type {number} */ i) => unit(sub(pts[(i + 1) % n], pts[i])) ?? [0, 0, 1];
	for (let i = 0; i < legs; i++) {
		const a = pts[i];
		const b = pts[(i + 1) % n];
		const dIn = i > 0 || closed ? legDir((i - 1 + legs) % legs) : null;
		const dOut = legDir(i);
		// the corner at a
		if (dIn) {
			const tb = unit(add(dIn, dOut)) ?? dOut;
			const c = Math.max(dot(tb, dOut), 1 / MITER_MAX);
			const bend = unit(sub(dOut, dIn));
			p.push(a);
			t.push(tb);
			miter.push(bend && c < 0.9999 ? { dir: bend, f: 1 / c } : null);
		} else {
			p.push(a);
			t.push(dOut);
			miter.push(null);
		}
		const splits = total > 0 ? Math.round((extra * lens[i]) / total) : 0;
		for (let k = 1; k <= splits; k++) {
			p.push(add(a, mul(sub(b, a), k / (splits + 1))));
			t.push(dOut);
			miter.push(null);
		}
	}
	if (!closed) {
		p.push(pts[n - 1]);
		t.push(legDir(n - 2));
		miter.push(null);
	}
	return { p, t, miter };
}

/**
 * Rotation-minimising frames along the samples (Wang et al., double reflection). The first normal is the
 * world up made perpendicular to the first tangent (+X when the path starts straight up), so a level path
 * keeps its profile upright. A closed path spreads the mismatch of the last frame over the loop.
 * @param {V3[]} p @param {V3[]} t @param {boolean} closed @returns {{n: V3[], b: V3[]}}
 */
function rmFrames(p, t, closed) {
	const up = Math.abs(t[0][1]) > 0.999 ? [1, 0, 0] : [0, 1, 0];
	let n0 = unit(sub(up, mul(t[0], dot(up, t[0])))) ?? [1, 0, 0];
	/** @type {V3[]} */
	const ns = [n0];
	for (let i = 0; i + 1 < p.length; i++) {
		const v1 = sub(p[i + 1], p[i]);
		const c1 = dot(v1, v1);
		if (c1 < 1e-18) {
			ns.push(ns[i]);
			continue;
		}
		const rL = sub(ns[i], mul(v1, (2 / c1) * dot(v1, ns[i])));
		const tL = sub(t[i], mul(v1, (2 / c1) * dot(v1, t[i])));
		const v2 = sub(t[i + 1], tL);
		const c2 = dot(v2, v2);
		const nn = c2 < 1e-18 ? rL : sub(rL, mul(v2, (2 / c2) * dot(v2, rL)));
		ns.push(unit(sub(nn, mul(t[i + 1], dot(nn, t[i + 1])))) ?? ns[i]);
	}
	if (closed && p.length > 2) {
		// carry the last frame across the closing leg, then measure what is left to the first frame
		const last = p.length - 1;
		const v1 = sub(p[0], p[last]);
		const c1 = dot(v1, v1) || 1;
		const rL = sub(ns[last], mul(v1, (2 / c1) * dot(v1, ns[last])));
		const tL = sub(t[last], mul(v1, (2 / c1) * dot(v1, t[last])));
		const v2 = sub(t[0], tL);
		const c2 = dot(v2, v2);
		const back = c2 < 1e-18 ? rL : sub(rL, mul(v2, (2 / c2) * dot(v2, rL)));
		const angle = Math.atan2(dot(cross(back, n0), t[0]), dot(back, n0));
		for (let i = 1; i < p.length; i++) ns[i] = rotateAbout(ns[i], t[i], (angle * i) / p.length);
	}
	return { n: ns, b: ns.map((nv, i) => cross(t[i], nv)) };
}

/* ------------------------------------------------------------------ rings ---- */

/** perimeter fractions of a 2D or 3D ring @param {number[][]} ring @param {boolean} closed */
function ringFractions(ring, closed) {
	const n = ring.length;
	const cum = [0];
	for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(...ring[i].map((v, k) => v - ring[i - 1][k])));
	const total = cum[n - 1] + (closed ? Math.hypot(...ring[0].map((v, k) => v - ring[n - 1][k])) : 0) || 1;
	return { fr: cum.map((c) => c / total), total };
}

/** a 2D ring resampled to `count` points evenly by arc length @param {number[][]} ring @param {boolean} closed @param {number} count */
function resample2(ring, closed, count) {
	const pts = closed ? [...ring, ring[0]] : ring;
	const cum = [0];
	for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
	const total = cum[cum.length - 1] || 1;
	const m = closed ? count : count - 1;
	const out = [];
	let j = 0;
	for (let k = 0; k < count; k++) {
		const want = (k / m) * total;
		while (j < cum.length - 2 && cum[j + 1] < want) j++;
		const seg = cum[j + 1] - cum[j] || 1;
		const f = Math.min(1, Math.max(0, (want - cum[j]) / seg));
		out.push([pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f]);
	}
	return out;
}

/**
 * The 3D rings of a sweep, one per path sample.
 * @param {Record<string, any>} p clean record @returns {{rings: V3[][], loop: boolean}}
 */
function sweepRings(p) {
	const path = /** @type {V3[]} */ (p.path);
	const loop = !!p.pathClosed;
	const count = rowCount(p);
	const s = p.smooth && path.length > 2 ? { ...smoothCurve(path, loop, count), miter: null } : polylinePath(path, loop, count);
	const { n, b } = rmFrames(s.p, s.t, loop);
	const rows = s.p.length;
	// arc fraction along the path, for twist and scale
	const cum = [0];
	for (let i = 1; i < rows; i++) cum.push(cum[i - 1] + len(sub(s.p[i], s.p[i - 1])));
	const total = cum[rows - 1] + (loop ? len(sub(s.p[0], s.p[rows - 1])) : 0) || 1;
	// a closed path turns in whole turns, so the seam meets itself
	const twist = ((loop ? Math.round(p.twist / 360) * 360 : p.twist) * Math.PI) / 180;
	/** @type {V3[][]} */
	const rings = [];
	for (let i = 0; i < rows; i++) {
		const f = cum[i] / total;
		const scale = loop ? p.scaleStart : p.scaleStart + (p.scaleEnd - p.scaleStart) * f;
		const a = twist * f;
		const ca = Math.cos(a);
		const sa = Math.sin(a);
		const miter = s.miter?.[i] ?? null;
		/** @type {V3[]} */
		const ring = [];
		for (const q of p.profile) {
			// profile x along the binormal (right), y along the normal (up), turned by the twist
			const x = (q[0] * ca - q[1] * sa) * scale;
			const y = (q[0] * sa + q[1] * ca) * scale;
			let off = add(mul(b[i], x), mul(n[i], y));
			if (miter) off = add(off, mul(miter.dir, (miter.f - 1) * dot(off, miter.dir)));
			ring.push(add(s.p[i], off));
		}
		rings.push(ring);
	}
	return { rings, loop };
}

/**
 * The 3D rings of a loft: every section on the same point count, the same winding and the same start, then
 * the rows between them (straight or smooth).
 * @param {Record<string, any>} p clean record @returns {{rings: V3[][], loop: boolean}}
 */
function loftRings(p) {
	const closedRing = !!p.profileClosed;
	const N = ringCount(p);
	/** @type {V3[][]} */
	const secs = p.sections.map((/** @type {any} */ s) => {
		const pts = s.pts.length === N ? s.pts : resample2(s.pts, closedRing, N);
		return pts.map((/** @type {number[]} */ q) => add(s.o, quatRotate([q[0], q[1], 0], s.q)));
	});
	// one winding (the first section's) and, for rings, the start that lines up best with the previous section
	const n0 = newell(secs[0]);
	for (let k = 1; k < secs.length; k++) {
		const prev = secs[k - 1];
		let ring = secs[k];
		if (closedRing) {
			if (dot(newell(ring), n0) < 0) ring = ring.slice().reverse();
			// line up by shape, not by place: both rings around their own centres
			const cp = centroid(prev);
			const cr = centroid(ring);
			let best = 0;
			let bestD = Infinity;
			for (let s = 0; s < N; s++) {
				let d = 0;
				for (let i = 0; i < N && d < bestD; i++) {
					const a = sub(ring[(i + s) % N], cr);
					const b = sub(prev[i], cp);
					const e = sub(a, b);
					d += dot(e, e);
				}
				if (d < bestD) ((bestD = d), (best = s));
			}
			if (best) ring = [...ring.slice(best), ...ring.slice(0, best)];
		} else {
			// an open outline: run the same way as the previous one
			const keep = len(sub(ring[0], prev[0])) + len(sub(ring[N - 1], prev[N - 1]));
			const flip = len(sub(ring[N - 1], prev[0])) + len(sub(ring[0], prev[N - 1]));
			if (flip < keep) ring = ring.slice().reverse();
		}
		secs[k] = ring;
	}
	const loop = !!p.closed && secs.length >= 3;
	const K = secs.length;
	const spans = loop ? K : K - 1;
	const seg = p.segments;
	/** @type {V3[][]} */
	const rings = [];
	const at = (/** @type {number} */ k) => (loop ? secs[((k % K) + K) % K] : secs[Math.max(0, Math.min(K - 1, k))]);
	for (let s = 0; s < spans; s++) {
		const a = at(s);
		const b = at(s + 1);
		const pa = at(s - 1);
		const pb = at(s + 2);
		const first = !loop && s === 0;
		const last = !loop && s === spans - 1;
		for (let r = 0; r < seg; r++) {
			const u = r / seg;
			/** @type {V3[]} */
			const ring = [];
			for (let i = 0; i < N; i++) {
				if (!p.smooth || K < 3) {
					ring.push(add(a[i], mul(sub(b[i], a[i]), u)));
					continue;
				}
				// uniform Catmull-Rom per corresponding point; open ends mirror their neighbour
				const p0 = first ? sub(mul(a[i], 2), b[i]) : pa[i];
				const p3 = last ? sub(mul(b[i], 2), a[i]) : pb[i];
				const u2 = u * u;
				const u3 = u2 * u;
				ring.push([0, 1, 2].map((c) => 0.5 * (2 * a[i][c] + (-p0[c] + b[i][c]) * u + (2 * p0[c] - 5 * a[i][c] + 4 * b[i][c] - p3[c]) * u2 + (-p0[c] + 3 * a[i][c] - 3 * b[i][c] + p3[c]) * u3)));
			}
			rings.push(ring);
		}
	}
	if (!loop) rings.push(secs[K - 1]);
	return { rings, loop };
}

/* ------------------------------------------------------------------ the skin ---- */

/**
 * @typedef {{ mode: string, rings: number, points: number, triangles: number, caps: number, open: boolean,
 *   length: number, ms: number }} LoftInfo
 */

/**
 * Build the loft on the kernel. @param {Record<string, any>} raw any record (it is cleaned here)
 * @returns {{ mesh: MeshKernel, info: LoftInfo } | null} null when the record has nothing to build
 */
export function buildLoftKernel(raw) {
	const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
	const p = cleanLoft(raw);
	if (!loftReady(p)) return null;
	const closedRing = !!p.profileClosed;
	const { rings, loop } = p.mode === 'sweep' ? sweepRings(p) : loftRings(p);
	const K = rings.length;
	const N = rings[0]?.length ?? 0;
	if (K < 2 || N < 2) return null;
	// outward: a ring runs counter-clockwise seen from where the surface goes next
	if (closedRing) {
		const ahead = sub(centroid(rings[1]), centroid(rings[0]));
		if (dot(newell(rings[0]), ahead) < 0) for (let k = 0; k < K; k++) rings[k].reverse();
	}
	const cols = closedRing ? N : N - 1;
	const rows = loop ? K : K - 1;
	const caps = p.caps && closedRing && !loop;
	const mesh = new MeshKernel({
		vertices: K * N + 4,
		faces: cols * rows + 4,
		corners: cols * rows * 4 + (caps ? 2 * N : 0) + 8,
		attributes: { normal: 3, uv: 2 }
	});
	/** @type {number[][]} */
	const vid = rings.map((ring) => ring.map((q) => mesh.addVertex(q[0], q[1], q[2])));
	// uv: u around (ring 0's perimeter fractions, 1 at the seam), v along in perimeters (square texels)
	const { fr, total: perimeter } = ringFractions(rings[0], closedRing);
	const along = [0];
	for (let k = 1; k <= rows; k++) along.push(along[k - 1] + len(sub(centroid(rings[k % K]), centroid(rings[k - 1]))));
	const vScale = 1 / (perimeter || 1);
	/** @type {number[]} */
	const sides = [];
	for (let k = 0; k < rows; k++) {
		const lo = vid[k];
		const hi = vid[(k + 1) % K];
		const v0 = along[k] * vScale;
		const v1 = along[k + 1] * vScale;
		for (let i = 0; i < cols; i++) {
			const j = (i + 1) % N;
			const u0 = fr[i];
			const u1 = j === 0 ? 1 : fr[j];
			sides.push(
				mesh.addFace([lo[i], lo[j], hi[j], hi[i]], {
					triangles: [0, 1, 2, 0, 2, 3],
					attrs: { uv: [u0, v0, u1, v0, u1, v1, u0, v1] }
				})
			);
		}
	}
	/** @type {number[]} */
	const capFaces = [];
	if (caps) {
		for (const [k, flip] of /** @type {[number, boolean][]} */ ([
			[0, true],
			[K - 1, false]
		])) {
			const ring = flip ? rings[k].slice().reverse() : rings[k];
			const ids = flip ? vid[k].slice().reverse() : vid[k];
			const coords = new Float64Array(N * 3);
			ring.forEach((q, i) => coords.set(q, i * 3));
			const tris = triangulatePolygon(coords, N);
			// planar uv in the cap's own plane, one unit = one perimeter (the sides' scale)
			const nrm = unit(newell(ring)) ?? [0, 0, 1];
			const ax = unit(sub(ring[1], ring[0])) ?? [1, 0, 0];
			const ay = cross(nrm, ax);
			const c = centroid(ring);
			const uv = [];
			for (const q of ring) {
				const d = sub(q, c);
				uv.push(0.5 + dot(d, ax) * vScale, 0.5 + dot(d, ay) * vScale);
			}
			capFaces.push(mesh.addFace(ids, { triangles: tris, attrs: { uv } }));
		}
	}
	writeNormals(mesh, capFaces, sides, cols, rows, closedRing, loop);
	const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
	return {
		mesh,
		info: {
			mode: p.mode,
			rings: K,
			points: N,
			triangles: sides.length * 2 + capFaces.reduce((s, f) => s + mesh.fLen[f] - 2, 0),
			caps: capFaces.length,
			open: !(closedRing && (loop || caps)),
			length: along[rows],
			ms: t1 - t0
		}
	};
}

/**
 * Per-corner normals: caps flat; sides smooth by angle among the sides, read off the grid (face =
 * k * cols + i), never walked through the kernel's adjacency (vectorSolid's measurement).
 * @param {MeshKernel} mesh @param {number[]} caps @param {number[]} sides @param {number} cols
 * @param {number} rows @param {boolean} wrapI @param {boolean} wrapK
 */
function writeNormals(mesh, caps, sides, cols, rows, wrapI, wrapK) {
	const data = mesh.attrs.normal.data;
	const P = mesh.vPos;
	/** @param {number} f @param {Float64Array} out @param {number} at */
	const face = (f, out, at) => {
		let nx = 0;
		let ny = 0;
		let nz = 0;
		const first = mesh.fFirst[f];
		const n = mesh.fLen[f];
		for (let k = 0; k < n; k++) {
			const a = mesh.cVert[first + k] * 3;
			const b = mesh.cVert[first + ((k + 1) % n)] * 3;
			nx += (P[a + 1] - P[b + 1]) * (P[a + 2] + P[b + 2]);
			ny += (P[a + 2] - P[b + 2]) * (P[a] + P[b]);
			nz += (P[a] - P[b]) * (P[a + 1] + P[b + 1]);
		}
		const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
		out[at * 4] = l > 0 ? nx / l : 0;
		out[at * 4 + 1] = l > 0 ? ny / l : 0;
		out[at * 4 + 2] = l > 0 ? nz / l : 0;
		out[at * 4 + 3] = Math.max(l / 2, 1e-12);
	};
	const one = new Float64Array(4);
	for (const f of caps) {
		face(f, one, 0);
		const first = mesh.fFirst[f];
		for (let k = 0; k < mesh.fLen[f]; k++) data.set([one[0], one[1], one[2]], (first + k) * 3);
	}
	const sn = new Float64Array(sides.length * 4);
	for (let s = 0; s < sides.length; s++) face(sides[s], sn, s);
	/** grid index of the face at (k, i), or -1 off the grid @param {number} k @param {number} i */
	const g = (k, i) => {
		if (wrapK) k = (k + rows) % rows;
		else if (k < 0 || k >= rows) return -1;
		if (wrapI) i = (i + cols) % cols;
		else if (i < 0 || i >= cols) return -1;
		return k * cols + i;
	};
	for (let k = 0; k < rows; k++)
		for (let i = 0; i < cols; i++) {
			const s = k * cols + i;
			const first = mesh.fFirst[sides[s]];
			// corners: (k, i) (k, i+1) (k+1, i+1) (k+1, i), the quad's own winding
			for (let c = 0; c < 4; c++) {
				const kv = k + (c >= 2 ? 1 : 0);
				const iv = i + (c === 1 || c === 2 ? 1 : 0);
				let sx = 0;
				let sy = 0;
				let sz = 0;
				for (let dk = -1; dk <= 0; dk++)
					for (let di = -1; di <= 0; di++) {
						const o = g(kv + dk, iv + di);
						if (o < 0) continue;
						const d = sn[s * 4] * sn[o * 4] + sn[s * 4 + 1] * sn[o * 4 + 1] + sn[s * 4 + 2] * sn[o * 4 + 2];
						if (o !== s && d < SMOOTH_COS) continue;
						const w = sn[o * 4 + 3];
						sx += sn[o * 4] * w;
						sy += sn[o * 4 + 1] * w;
						sz += sn[o * 4 + 2] * w;
					}
				const l = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
				data[(first + c) * 3] = sx / l;
				data[(first + c) * 3 + 1] = sy / l;
				data[(first + c) * 3 + 2] = sz / l;
			}
		}
}

/**
 * The loft as plain arrays: non-indexed positions, normals and uvs (Float32), the face partition (each kernel
 * face = its output triangles, meshTopology's `__topo`). null when the record has nothing to build.
 * @param {Record<string, any>} raw
 */
export function buildLoftArrays(raw) {
	const built = buildLoftKernel(raw);
	if (!built) return null;
	const out = toArrays(built.mesh);
	return {
		positions: out.positions,
		normals: out.attributes.normal?.array ?? null,
		uvs: out.attributes.uv?.array ?? null,
		faces: out.faces,
		info: built.info,
		mesh: built.mesh
	};
}
