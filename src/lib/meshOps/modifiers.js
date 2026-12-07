// modifier-stack (1.96): MIRROR, BEVEL and SOLIDIFY as pure functions on a welded polygon mesh.
//
// `evaluateModifiers(soup, stack)` is the one evaluator: the cage as a triangle soup (+ its face partition and edge
// marks) in, the derived mesh as the same soup shape out. The view draws it, Apply commits it, a file export writes
// it and the agent's edit_mesh reads its counts: one implementation, so every peer derives the same mesh from the
// cage + the stored stack. No three.js, no DOM (unit rows run it in node).
//
// Not the edit operators (bevel.js / bridgeFill.js / subdivide.js work on a SELECTION of an op mesh and refuse what
// a selection can avoid: a corner where three bevelled edges meet, a closed shell). A modifier takes the whole mesh,
// so these cores handle those cases and never refuse: a part they cannot shape is passed through unchanged.

import { triangulatePolygon } from '../meshKernel/triangulate.js';

export const MODIFIER_TYPES = /** @type {const} */ (['mirror', 'bevel', 'solidify']);
export const MODIFIER_MAX = 8;
const VAL_SHARP = 512;
const VAL_CREASE = 255;
const KEY = 67108864;

/** @typedef {{ v: number[], uv: number[] | null, m: number }} PolyFace corner vertex ids, 2 uv numbers per corner, slot */
/** @typedef {{ P: number[], F: PolyFace[], marks: Map<number, number> }} PolyMesh */
/** @typedef {{ positions: ArrayLike<number>, uvs?: ArrayLike<number> | null, groups?: { start: number, count: number, materialIndex?: number }[] | null,
 *   faces?: number[][] | null, edges?: { at: ArrayLike<number>, val: ArrayLike<number> } | null }} Soup */

const ek = (/** @type {number} */ a, /** @type {number} */ b) => (a < b ? a * KEY + b : b * KEY + a);
const num = (/** @type {any} */ v, /** @type {number} */ d) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));

/**
 * The stored shape of one stack entry, or null for anything malformed (an unknown type from a newer peer is dropped
 * from what THIS device draws, never from what it stores: see modifierProp.normalizeStack).
 * mirror {axis: letters of xyz, merge: seam weld distance in m (0 = only exact), clip: cut away the far side first}
 * bevel {width m, segments 1-6, limit 'angle' | 'marks' | 'none', angle degrees}
 * solidify {thickness m, offset -1 (inward) .. 1 (outward), even: even thickness on slanted corners}
 * @param {any} m @returns {any | null}
 */
export function normalizeModifier(m) {
	if (!m || typeof m !== 'object') return null;
	const off = m.off === true ? { off: true } : {};
	if (m.type === 'mirror') {
		const axis = [...new Set(String(m.axis ?? 'x').toLowerCase())].filter((c) => 'xyz'.includes(c)).sort().join('');
		return { type: 'mirror', axis: axis || 'x', merge: clamp(num(m.merge, 0.001), 0, 1), clip: m.clip === true, ...off };
	}
	if (m.type === 'bevel') {
		const limit = m.limit === 'marks' || m.limit === 'none' ? m.limit : 'angle';
		return { type: 'bevel', width: clamp(num(m.width, 0.05), 0.0001, 10), segments: clamp(Math.round(num(m.segments, 1)), 1, 6), limit, angle: clamp(num(m.angle, 30), 1, 180), ...off };
	}
	if (m.type === 'solidify') return { type: 'solidify', thickness: clamp(num(m.thickness, 0.05), -10, 10), offset: clamp(num(m.offset, -1), -1, 1), even: m.even !== false, ...off };
	return null;
}

// ---- soup <-> polygons ------------------------------------------------------------------------------------------

/** @param {Soup} soup @returns {PolyMesh} */
export function polyFromSoup(soup) {
	const pos = soup.positions;
	const uvs = soup.uvs && soup.uvs.length === (pos.length / 3) * 2 ? soup.uvs : null;
	const triCount = Math.floor(pos.length / 9);
	/** @type {number[]} */
	const P = [];
	/** @type {Map<string, number>} */
	const seen = new Map();
	const cv = new Int32Array(triCount * 3);
	for (let c = 0; c < triCount * 3; c++) {
		const x = pos[c * 3] + 0;
		const y = pos[c * 3 + 1] + 0;
		const z = pos[c * 3 + 2] + 0;
		const k = x + ',' + y + ',' + z;
		let id = seen.get(k);
		if (id === undefined) {
			id = P.length / 3;
			seen.set(k, id);
			P.push(x, y, z);
		}
		cv[c] = id;
	}
	const mat = new Int32Array(triCount);
	for (const g of soup.groups ?? []) {
		const end = Math.min(triCount, Math.floor((g.start + g.count) / 3));
		for (let t = Math.max(0, Math.floor(g.start / 3)); t < end; t++) mat[t] = g.materialIndex ?? 0;
	}
	/** @type {PolyFace[]} */
	const F = [];
	const tri = (/** @type {number} */ t) => {
		if (cv[t * 3] === cv[t * 3 + 1] || cv[t * 3 + 1] === cv[t * 3 + 2] || cv[t * 3 + 2] === cv[t * 3]) return;
		F.push({ v: [cv[t * 3], cv[t * 3 + 1], cv[t * 3 + 2]], uv: uvs ? Array.from({ length: 6 }, (_, i) => uvs[t * 6 + i]) : null, m: mat[t] });
	};
	const used = new Uint8Array(triCount);
	for (const face of soup.faces ?? []) {
		const ts = face.filter((t) => Number.isInteger(t) && t >= 0 && t < triCount && !used[t]);
		if (!ts.length) continue;
		for (const t of ts) used[t] = 1;
		const loop = ts.length > 1 ? loopOf(ts, cv) : null;
		if (!loop) {
			for (const t of ts) tri(t);
			continue;
		}
		F.push({ v: loop.map((c) => cv[c]), uv: uvs ? loop.flatMap((c) => [uvs[c * 2], uvs[c * 2 + 1]]) : null, m: mat[ts[0]] });
	}
	for (let t = 0; t < triCount; t++) if (!used[t]) tri(t);
	/** @type {Map<number, number>} */
	const marks = new Map();
	const at = soup.edges?.at;
	const val = soup.edges?.val;
	if (at && val)
		for (let i = 0; i < at.length; i++) {
			const c = Number(at[i]);
			const t = Math.floor(c / 3);
			if (!(t >= 0 && t < triCount)) continue;
			const a = cv[c];
			const b = cv[t * 3 + ((c + 1) % 3)];
			if (a !== b) marks.set(ek(a, b), Number(val[i]));
		}
	return { P, F, marks };
}

/** the boundary of a set of triangles as ONE simple loop of corners (each corner starts a boundary side), or null
 * @param {number[]} ts @param {Int32Array} cv @returns {number[] | null} */
function loopOf(ts, cv) {
	/** @type {Set<number>} */
	const directed = new Set();
	for (const t of ts) for (let k = 0; k < 3; k++) directed.add(cv[t * 3 + k] * KEY + cv[t * 3 + ((k + 1) % 3)]);
	/** @type {Map<number, number>} start vertex -> corner */
	const next = new Map();
	let count = 0;
	let first = -1;
	for (const t of ts)
		for (let k = 0; k < 3; k++) {
			const a = cv[t * 3 + k];
			const b = cv[t * 3 + ((k + 1) % 3)];
			if (a === b) return null;
			if (directed.has(b * KEY + a)) continue;
			if (next.has(a)) return null;
			next.set(a, t * 3 + k);
			if (first < 0) first = t * 3 + k;
			count++;
		}
	if (count < 3 || count !== ts.length + 2) return null;
	/** @type {number[]} */
	const loop = [];
	let c = first;
	for (let i = 0; i < count; i++) {
		loop.push(c);
		const t = Math.floor(c / 3);
		const n = next.get(cv[t * 3 + ((c + 1) % 3)]);
		if (n === undefined) return null;
		c = n;
	}
	return c === first ? loop : null;
}

/**
 * Polygons back to the soup the app's meshes are: faces ordered by material slot, each triangulated in its own plane,
 * the partition (one entry per polygon) and the marks that survived.
 * @param {PolyMesh} pm
 * @returns {{ positions: Float32Array, uvs: Float32Array | null, groups: { start: number, count: number, materialIndex: number }[] | null,
 *   faces: number[][], edges: { at: Uint32Array, val: Uint16Array } | null }}
 */
export function soupFromPoly(pm) {
	const order = pm.F.map((_, i) => i).sort((a, b) => pm.F[a].m - pm.F[b].m || a - b);
	let triCount = 0;
	for (const f of pm.F) triCount += Math.max(0, f.v.length - 2);
	const positions = new Float32Array(triCount * 9);
	const hasUv = pm.F.length > 0 && pm.F.every((f) => f.uv);
	const uvs = hasUv ? new Float32Array(triCount * 6) : null;
	/** @type {{ start: number, count: number, materialIndex: number }[]} */
	const groups = [];
	/** @type {number[][]} */
	const faces = [];
	/** @type {number[]} */
	const at = [];
	/** @type {number[]} */
	const val = [];
	const marked = new Set();
	let t = 0;
	const P = pm.P;
	for (const fi of order) {
		const f = pm.F[fi];
		const n = f.v.length;
		if (n < 3) continue;
		const coords = new Float64Array(n * 3);
		for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) coords[i * 3 + k] = P[f.v[i] * 3 + k];
		const local = n === 3 ? [0, 1, 2] : triangulatePolygon(coords, n);
		/** @type {number[]} */
		const members = [];
		const last = groups[groups.length - 1];
		if (last && last.materialIndex === f.m) last.count += local.length;
		else groups.push({ start: t * 3, count: local.length, materialIndex: f.m });
		for (let j = 0; j < local.length; j += 3) {
			for (let k = 0; k < 3; k++) {
				const i = local[j + k];
				positions.set([coords[i * 3], coords[i * 3 + 1], coords[i * 3 + 2]], t * 9 + k * 3);
				if (uvs) uvs.set([/** @type {number[]} */ (f.uv)[i * 2], /** @type {number[]} */ (f.uv)[i * 2 + 1]], t * 6 + k * 2);
				const i2 = local[j + ((k + 1) % 3)];
				if (pm.marks.size && (i2 === (i + 1) % n || i === (i2 + 1) % n)) {
					const key = ek(f.v[i], f.v[i2]);
					const m = pm.marks.get(key);
					if (m && !marked.has(key)) {
						marked.add(key);
						at.push(t * 3 + k);
						val.push(m);
					}
				}
			}
			members.push(t++);
		}
		faces.push(members);
	}
	return {
		positions,
		uvs,
		groups: groups.some((g) => g.materialIndex > 0) ? groups : null,
		faces,
		edges: at.length ? { at: Uint32Array.from(at), val: Uint16Array.from(val) } : null
	};
}

// ---- small vector helpers on the flat P -------------------------------------------------------------------------

/** @param {number[]} P @param {number} a @param {number} b @returns {number[]} */
const sub = (P, a, b) => [P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]];
const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (/** @type {number[]} */ a) => Math.hypot(a[0], a[1], a[2]);
const unit = (/** @type {number[]} */ a) => {
	const l = len(a);
	return l > 1e-20 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/** Newell normal (unit) @param {number[]} P @param {number[]} v */
function faceNormal(P, v) {
	let x = 0;
	let y = 0;
	let z = 0;
	for (let i = 0; i < v.length; i++) {
		const a = v[i] * 3;
		const b = v[(i + 1) % v.length] * 3;
		x += (P[a + 1] - P[b + 1]) * (P[a + 2] + P[b + 2]);
		y += (P[a + 2] - P[b + 2]) * (P[a] + P[b]);
		z += (P[a] - P[b]) * (P[a + 1] + P[b + 1]);
	}
	return unit([x, y, z]);
}

// ---- MIRROR -----------------------------------------------------------------------------------------------------

/** @param {PolyMesh} pm @param {{ axis: string, merge: number, clip: boolean }} o @returns {PolyMesh} */
export function mirrorPoly(pm, o) {
	let cur = pm;
	for (const letter of o.axis) cur = mirrorAxis(cur, 'xyz'.indexOf(letter), o.merge, o.clip);
	return cur;
}

/** @param {PolyMesh} pm @param {number} a @param {number} merge @param {boolean} clip @returns {PolyMesh} */
function mirrorAxis(pm, a, merge, clip) {
	const P = pm.P.slice();
	const count0 = P.length / 3;
	for (let i = 0; i < count0; i++) if (Math.abs(P[i * 3 + a]) <= merge) P[i * 3 + a] = 0;
	/** @type {PolyFace[]} */
	let F = pm.F;
	const marks = new Map(pm.marks);
	if (clip) {
		/** @type {Map<number, number>} */
		const cuts = new Map();
		const cut = (/** @type {number} */ i, /** @type {number} */ j) => {
			const key = ek(i, j);
			let id = cuts.get(key);
			if (id === undefined) {
				const lo = Math.min(i, j);
				const hi = Math.max(i, j);
				const t = P[lo * 3 + a] / (P[lo * 3 + a] - P[hi * 3 + a]);
				id = P.length / 3;
				for (let k = 0; k < 3; k++) P.push(k === a ? 0 : P[lo * 3 + k] + (P[hi * 3 + k] - P[lo * 3 + k]) * t);
				cuts.set(key, id);
				const m = marks.get(key);
				if (m) marks.set(ek(P[lo * 3 + a] > 0 ? lo : hi, id), m);
			}
			return id;
		};
		F = [];
		for (const f of pm.F) {
			const n = f.v.length;
			if (f.v.every((v) => P[v * 3 + a] >= 0)) {
				F.push(f);
				continue;
			}
			/** @type {number[]} */
			const v = [];
			/** @type {number[] | null} */
			const uv = f.uv ? [] : null;
			for (let i = 0; i < n; i++) {
				const p = f.v[i];
				const q = f.v[(i + 1) % n];
				const dp = P[p * 3 + a];
				const dq = P[q * 3 + a];
				if (dp >= 0) {
					v.push(p);
					if (uv && f.uv) uv.push(f.uv[i * 2], f.uv[i * 2 + 1]);
				}
				if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) {
					v.push(cut(p, q));
					if (uv && f.uv) {
						const t = dp / (dp - dq);
						const j = (i + 1) % n;
						uv.push(f.uv[i * 2] + (f.uv[j * 2] - f.uv[i * 2]) * t, f.uv[i * 2 + 1] + (f.uv[j * 2 + 1] - f.uv[i * 2 + 1]) * t);
					}
				}
			}
			if (v.length >= 3) F.push({ v, uv, m: f.m });
		}
	}
	const count = P.length / 3;
	const twin = new Int32Array(count).fill(-1);
	const twinOf = (/** @type {number} */ i) => {
		if (P[i * 3 + a] === 0) return i;
		if (twin[i] < 0) {
			twin[i] = P.length / 3;
			P.push(a === 0 ? -P[i * 3] : P[i * 3], a === 1 ? -P[i * 3 + 1] : P[i * 3 + 1], a === 2 ? -P[i * 3 + 2] : P[i * 3 + 2]);
		}
		return twin[i];
	};
	const out = F.slice();
	for (const f of F) {
		if (f.v.every((v) => P[v * 3 + a] === 0)) continue; // lies in the mirror plane: its twin would be itself, reversed
		const n = f.v.length;
		/** @type {number[]} */
		const v = [];
		/** @type {number[] | null} */
		const uv = f.uv ? [] : null;
		for (let i = n - 1; i >= 0; i--) {
			v.push(twinOf(f.v[i]));
			if (uv && f.uv) uv.push(f.uv[i * 2], f.uv[i * 2 + 1]);
		}
		out.push({ v, uv, m: f.m });
	}
	for (const [key, m] of [...marks]) {
		const i = Math.floor(key / KEY);
		const j = key % KEY;
		if (i < count && j < count && twin[i] + twin[j] > -2) marks.set(ek(twin[i] < 0 ? i : twin[i], twin[j] < 0 ? j : twin[j]), m);
	}
	return { P, F: out, marks };
}

// ---- SOLIDIFY ---------------------------------------------------------------------------------------------------

/** @param {PolyMesh} pm @param {{ thickness: number, offset: number, even: boolean }} o @returns {PolyMesh} */
export function solidifyPoly(pm, o) {
	const t = o.thickness;
	if (!t || !pm.F.length) return pm;
	const count = pm.P.length / 3;
	const N = new Float64Array(count * 3);
	const cosSum = new Float64Array(count);
	const cosN = new Float64Array(count);
	const fn = pm.F.map((f) => faceNormal(pm.P, f.v));
	pm.F.forEach((f, fi) => {
		const n = f.v.length;
		for (let i = 0; i < n; i++) {
			const v = f.v[i];
			const d1 = unit(sub(pm.P, f.v[(i + 1) % n], v));
			const d2 = unit(sub(pm.P, f.v[(i + n - 1) % n], v));
			const w = Math.acos(clamp(dot(d1, d2), -1, 1));
			for (let k = 0; k < 3; k++) N[v * 3 + k] += fn[fi][k] * w;
		}
	});
	for (let v = 0; v < count; v++) {
		const u = unit([N[v * 3], N[v * 3 + 1], N[v * 3 + 2]]);
		N.set(u, v * 3);
	}
	if (o.even)
		pm.F.forEach((f, fi) => {
			for (const v of f.v) {
				cosSum[v] += fn[fi][0] * N[v * 3] + fn[fi][1] * N[v * 3 + 1] + fn[fi][2] * N[v * 3 + 2];
				cosN[v]++;
			}
		});
	const outer = (t * (o.offset + 1)) / 2;
	const inner = (-t * (1 - o.offset)) / 2;
	const P = pm.P.slice();
	for (let v = 0; v < count; v++) {
		const s = o.even && cosN[v] ? 1 / clamp(cosSum[v] / cosN[v], 0.25, 1) : 1;
		for (let k = 0; k < 3; k++) {
			P.push(pm.P[v * 3 + k] + N[v * 3 + k] * inner * s);
			P[v * 3 + k] = pm.P[v * 3 + k] + N[v * 3 + k] * outer * s;
		}
	}
	// a negative thickness turns the shell inside out: the "inner" copy then lies outside, so the windings swap
	const flip = t < 0;
	/** directed sides of the source faces, to find the open border @type {Map<number, number>} */
	const sides = new Map();
	for (const f of pm.F) for (let i = 0; i < f.v.length; i++) sides.set(f.v[i] * KEY + f.v[(i + 1) % f.v.length], (sides.get(f.v[i] * KEY + f.v[(i + 1) % f.v.length]) ?? 0) + 1);
	/** @type {PolyFace[]} */
	const F = [];
	const rev = (/** @type {PolyFace} */ f, /** @type {number} */ add) => {
		const n = f.v.length;
		/** @type {number[]} */
		const v = [];
		/** @type {number[] | null} */
		const uv = f.uv ? [] : null;
		for (let i = n - 1; i >= 0; i--) {
			v.push(f.v[i] + add);
			if (uv && f.uv) uv.push(f.uv[i * 2], f.uv[i * 2 + 1]);
		}
		return { v, uv, m: f.m };
	};
	for (const f of pm.F) {
		const n = f.v.length;
		F.push(flip ? rev(f, 0) : f);
		F.push(flip ? { v: f.v.map((v) => v + count), uv: f.uv, m: f.m } : rev(f, count));
		for (let i = 0; i < n; i++) {
			const a = f.v[i];
			const b = f.v[(i + 1) % n];
			if (sides.get(b * KEY + a) || sides.get(a * KEY + b) !== 1) continue;
			const j = (i + 1) % n;
			const uv = f.uv ? [f.uv[j * 2], f.uv[j * 2 + 1], f.uv[i * 2], f.uv[i * 2 + 1], f.uv[i * 2], f.uv[i * 2 + 1], f.uv[j * 2], f.uv[j * 2 + 1]] : null;
			F.push(flip ? { v: [a, b, b + count, a + count], uv: uv && [uv[2], uv[3], uv[0], uv[1], uv[0], uv[1], uv[2], uv[3]], m: f.m } : { v: [b, a, a + count, b + count], uv, m: f.m });
		}
	}
	const marks = new Map(pm.marks);
	for (const [key, m] of pm.marks) marks.set(ek(Math.floor(key / KEY) + count, (key % KEY) + count), m);
	return { P, F, marks };
}

// ---- BEVEL ------------------------------------------------------------------------------------------------------
// Every face shrinks away from its bevelled sides (a corner between two of them goes to the mitre point, a corner
// with one slides along the side that stays), every bevelled edge becomes a strip of `segments` quads on a round
// profile, and every vertex a bevelled edge reaches gets a cap over the ring of points that replaced it (a fan round
// a raised centre where three or more rounded strips meet). An edge is bevelled only between exactly two faces.

/**
 * @param {PolyMesh} pm @param {{ width: number, segments: number, limit: 'angle' | 'marks' | 'none', angle: number }} o
 * @returns {PolyMesh & { bevelled: number, width: number }}
 */
export function bevelPoly(pm, o) {
	const P = pm.P.slice();
	const F = pm.F;
	/** @type {Map<number, { f: number, i: number }[]>} undirected edge -> its sides */
	const E = new Map();
	F.forEach((f, fi) => {
		for (let i = 0; i < f.v.length; i++) {
			const key = ek(f.v[i], f.v[(i + 1) % f.v.length]);
			const list = E.get(key);
			if (list) list.push({ f: fi, i });
			else E.set(key, [{ f: fi, i }]);
		}
	});
	const fn = F.map((f) => faceNormal(P, f.v));
	const cosLimit = Math.cos((o.angle * Math.PI) / 180);
	/** @type {Set<number>} */
	const B = new Set();
	let shortest = Infinity;
	for (const [key, list] of E) {
		if (list.length !== 2 || list[0].f === list[1].f) continue;
		const [s, r] = list;
		if (F[s.f].v[s.i] !== F[r.f].v[(r.i + 1) % F[r.f].v.length]) continue; // the two faces disagree on the winding
		if (o.limit === 'marks') {
			const m = pm.marks.get(key) ?? 0;
			if (!(m & VAL_SHARP) && !(m & VAL_CREASE)) continue;
		} else if (o.limit === 'angle' && dot(fn[s.f], fn[r.f]) > cosLimit + 1e-9) continue;
		B.add(key);
	}
	if (!B.size) return { ...pm, bevelled: 0, width: 0 };
	/** @type {Set<number>} */
	const touched = new Set();
	for (const key of B) touched.add(Math.floor(key / KEY)).add(key % KEY);
	for (const key of E.keys()) {
		const a = Math.floor(key / KEY);
		const b = key % KEY;
		if (touched.has(a) || touched.has(b)) shortest = Math.min(shortest, len(sub(P, a, b)));
	}
	const w = Math.min(o.width, shortest * 0.45);
	if (!(w > 1e-7)) return { ...pm, bevelled: 0, width: 0 };
	const n = o.segments;
	const add = (/** @type {number[]} */ p) => P.push(p[0], p[1], p[2]) / 3 - 1;
	const at = (/** @type {number} */ v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];

	/** the slid point of an unbevelled edge at one of its ends: `${edge}:${vertex}` -> vertex id @type {Map<string, number>} */
	const slid = new Map();
	const slide = (/** @type {number} */ key, /** @type {number} */ v) => {
		const id = key + ':' + v;
		let q = slid.get(id);
		if (q !== undefined) return q;
		const other = Math.floor(key / KEY) === v ? key % KEY : Math.floor(key / KEY);
		const dir = sub(P, other, v);
		const length = len(dir);
		let sum = 0;
		let count = 0;
		for (const s of E.get(key) ?? []) {
			const f = F[s.f];
			const c = f.v.length;
			const i = f.v[s.i] === v ? s.i : (s.i + 1) % c; // the corner of v in this face
			const far = f.v[s.i] === v ? f.v[(i + c - 1) % c] : f.v[(i + 1) % c]; // the other side's far end
			if (!B.has(ek(v, far))) continue;
			const cosA = dot(unit(dir), unit(sub(P, far, v)));
			sum += w / Math.max(0.2, Math.sqrt(Math.max(0, 1 - cosA * cosA)));
			count++;
		}
		if (!count) q = v;
		else {
			const s = Math.min(sum / count, length * 0.45) / length;
			q = add([P[v * 3] + dir[0] * s, P[v * 3 + 1] + dir[1] * s, P[v * 3 + 2] + dir[2] * s]);
		}
		slid.set(id, q);
		return q;
	};
	/** the uv of point `p` in face `f` near corner `i` (affine in the corner's two sides) */
	const uvAt = (/** @type {PolyFace} */ f, /** @type {number} */ i, /** @type {number} */ p) => {
		if (!f.uv) return null;
		const c = f.v.length;
		const j = (i + 1) % c;
		const h = (i + c - 1) % c;
		const d = sub(P, p, f.v[i]);
		const e1 = sub(P, f.v[j], f.v[i]);
		const e2 = sub(P, f.v[h], f.v[i]);
		const a11 = dot(e1, e1);
		const a12 = dot(e1, e2);
		const a22 = dot(e2, e2);
		const det = a11 * a22 - a12 * a12;
		const al = det > 1e-20 ? (dot(d, e1) * a22 - dot(d, e2) * a12) / det : 0;
		const be = det > 1e-20 ? (dot(d, e2) * a11 - dot(d, e1) * a12) / det : 0;
		const u = f.uv;
		return [u[i * 2] + al * (u[j * 2] - u[i * 2]) + be * (u[h * 2] - u[i * 2]), u[i * 2 + 1] + al * (u[j * 2 + 1] - u[i * 2 + 1]) + be * (u[h * 2 + 1] - u[i * 2 + 1])];
	};

	/** per face, per corner: the points that replace it, from the incoming side round to the outgoing one */
	const corner = F.map((f, fi) => {
		const c = f.v.length;
		return f.v.map((v, i) => {
			const prev = f.v[(i + c - 1) % c];
			const next = f.v[(i + 1) % c];
			const bp = B.has(ek(prev, v));
			const bn = B.has(ek(v, next));
			if (bp && bn) {
				const dn = unit(sub(P, next, v));
				const dp = unit(sub(P, prev, v));
				// inward normals of the two sides in the face's plane
				const np = cross(fn[fi], unit(sub(P, v, prev)));
				const nn = cross(fn[fi], dn);
				const k = 1 + dot(np, nn);
				const reach = Math.min(len(sub(P, next, v)), len(sub(P, prev, v))) * 0.45;
				/** @type {number[]} */
				let m;
				if (k > 0.05) m = [(np[0] + nn[0]) / k, (np[1] + nn[1]) / k, (np[2] + nn[2]) / k];
				else m = unit([dn[0] + dp[0], dn[1] + dp[1], dn[2] + dp[2]]);
				const l = len(m) * w;
				const s = l > reach * 2.2 ? (reach * 2.2) / l : 1;
				return [add([P[v * 3] + m[0] * w * s, P[v * 3 + 1] + m[1] * w * s, P[v * 3 + 2] + m[2] * w * s])];
			}
			if (bp) return [slide(ek(v, next), v)];
			if (bn) return [slide(ek(prev, v), v)];
			const a = slide(ek(prev, v), v);
			const b = slide(ek(v, next), v);
			return a === b ? [a] : [a, b];
		});
	});

	/** @type {PolyFace[]} */
	const out = [];
	const push = (/** @type {number[]} */ v, /** @type {(number[] | null)[]} */ uvs, /** @type {number} */ m) => {
		/** @type {number[]} */
		const vv = [];
		/** @type {number[]} */
		const uu = [];
		for (let i = 0; i < v.length; i++) {
			if (v[i] === v[(i + 1) % v.length]) continue;
			vv.push(v[i]);
			if (uvs[i]) uu.push(/** @type {number[]} */ (uvs[i])[0], /** @type {number[]} */ (uvs[i])[1]);
		}
		if (vv.length >= 3 && new Set(vv).size === vv.length) out.push({ v: vv, uv: uu.length === vv.length * 2 ? uu : null, m });
	};
	F.forEach((f, fi) => {
		/** @type {number[]} */
		const v = [];
		/** @type {(number[] | null)[]} */
		const uvs = [];
		f.v.forEach((_, i) => {
			for (const p of corner[fi][i]) {
				v.push(p);
				uvs.push(uvAt(f, i, p));
			}
		});
		push(v, uvs, f.m);
	});

	/** the profile of a bevelled edge at one end: `${edge}:${vertex}` -> the points from its FIRST side's face to the other's */
	/** @type {Map<string, { pts: number[], from: number }>} */
	const arcs = new Map();
	for (const key of B) {
		const [s, r] = /** @type {{ f: number, i: number }[]} */ (E.get(key));
		const f1 = F[s.f];
		const f2 = F[r.f];
		const a = f1.v[s.i];
		const b = f1.v[(s.i + 1) % f1.v.length];
		const i1b = (s.i + 1) % f1.v.length;
		const i2a = (r.i + 1) % f2.v.length;
		const last = (/** @type {number[]} */ l) => l[l.length - 1];
		const r1a = last(corner[s.f][s.i]);
		const r1b = corner[s.f][i1b][0];
		const r2b = last(corner[r.f][r.i]);
		const r2a = corner[r.f][i2a][0];
		const dir = unit(sub(P, b, a));
		const arc = (/** @type {number} */ v, /** @type {number} */ p, /** @type {number} */ q) => {
			const pts = [p];
			if (n > 1 && p !== q) {
				const mid = [(P[p * 3] + P[q * 3]) / 2 - P[v * 3], (P[p * 3 + 1] + P[q * 3 + 1]) / 2 - P[v * 3 + 1], (P[p * 3 + 2] + P[q * 3 + 2]) / 2 - P[v * 3 + 2]];
				const along = dot(mid, dir);
				const c = [P[v * 3] + dir[0] * along, P[v * 3 + 1] + dir[1] * along, P[v * 3 + 2] + dir[2] * along];
				const A = at(p);
				const Q = at(q);
				for (let k = 1; k < n; k++) {
					const th = (k / n) * (Math.PI / 2);
					const ca = 1 - Math.sin(th);
					const cb = 1 - Math.cos(th);
					pts.push(add([c[0] + (A[0] - c[0]) * ca + (Q[0] - c[0]) * cb, c[1] + (A[1] - c[1]) * ca + (Q[1] - c[1]) * cb, c[2] + (A[2] - c[2]) * ca + (Q[2] - c[2]) * cb]));
				}
			}
			pts.push(q);
			return pts;
		};
		const xa = arc(a, r1a, r2a);
		const xb = arc(b, r1b, r2b);
		arcs.set(key + ':' + a, { pts: xa, from: s.f });
		arcs.set(key + ':' + b, { pts: xb, from: s.f });
		const u1a = uvAt(f1, s.i, r1a);
		const u1b = uvAt(f1, i1b, r1b);
		const u2a = uvAt(f2, i2a, r2a);
		const u2b = uvAt(f2, r.i, r2b);
		const mix = (/** @type {number[] | null} */ x, /** @type {number[] | null} */ y, /** @type {number} */ t) => (x && y ? [x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t] : null);
		const steps = Math.min(xa.length, xb.length) - 1;
		if (xa.length !== xb.length) {
			// one end collapsed to a point (the two faces share their corner point there): a single fan polygon
			push([...xb.slice().reverse(), ...xa], [...xb.map(() => u1b).reverse(), ...xa.map(() => u1a)], f1.m);
			continue;
		}
		for (let k = 0; k < steps; k++)
			push([xb[k], xa[k], xa[k + 1], xb[k + 1]], [mix(u1b, u2b, k / steps), mix(u1a, u2a, k / steps), mix(u1a, u2a, (k + 1) / steps), mix(u1b, u2b, (k + 1) / steps)], f1.m);
	}

	// vertex caps: walk the faces round each touched vertex (across each face's outgoing side), collecting the ring
	/** @type {Map<number, { f: number, i: number }[]>} */
	const cornersOf = new Map();
	F.forEach((f, fi) =>
		f.v.forEach((v, i) => {
			if (!touched.has(v)) return;
			const list = cornersOf.get(v);
			if (list) list.push({ f: fi, i });
			else cornersOf.set(v, [{ f: fi, i }]);
		})
	);
	for (const [v, list] of cornersOf) {
		/** incoming side's edge -> corner @type {Map<number, { f: number, i: number }>} */
		const byIn = new Map();
		/** @type {Set<number>} */
		const outs = new Set();
		for (const c of list) {
			const f = F[c.f];
			byIn.set(ek(f.v[(c.i + f.v.length - 1) % f.v.length], v), c);
			outs.add(ek(v, f.v[(c.i + 1) % f.v.length]));
		}
		// an open fan starts at the corner nobody leads into
		let start = list.find((c) => !outs.has(ek(F[c.f].v[(c.i + F[c.f].v.length - 1) % F[c.f].v.length], v))) ?? list[0];
		/** @type {number[]} */
		const ring = [];
		/** @type {(number[] | null)[]} */
		const ruv = [];
		let rounded = 0;
		let steps = 0;
		/** @type {{ f: number, i: number } | undefined} */
		let c = start;
		while (c && steps++ < list.length) {
			const f = F[c.f];
			for (const p of corner[c.f][c.i]) {
				ring.push(p);
				ruv.push(uvAt(f, c.i, p));
			}
			const key = ek(v, f.v[(c.i + 1) % f.v.length]);
			if (B.has(key)) {
				const arc = /** @type {{ pts: number[], from: number }} */ (arcs.get(key + ':' + v));
				const pts = arc.from === c.f ? arc.pts : arc.pts.slice().reverse();
				for (let k = 1; k < pts.length - 1; k++) {
					ring.push(pts[k]);
					ruv.push(uvAt(f, c.i, pts[k]));
				}
				if (pts.length > 2) rounded++;
			}
			c = byIn.get(key);
			if (c === start) break;
		}
		if (steps < list.length) continue; // a vertex where two fans touch: leave its cap open rather than guess
		/** @type {number[]} */
		const rv = [];
		/** @type {(number[] | null)[]} */
		const ru = [];
		for (let i = ring.length - 1; i >= 0; i--) {
			if (ring[i] === ring[(i + 1) % ring.length]) continue;
			rv.push(ring[i]);
			ru.push(ruv[i]);
		}
		if (rv.length < 3) continue;
		const m = F[start.f].m;
		if (rounded >= 3) {
			const cen = [0, 0, 0];
			for (const p of rv) for (let k = 0; k < 3; k++) cen[k] += P[p * 3 + k] / rv.length;
			const pole = add([cen[0] + (P[v * 3] - cen[0]) * 0.28, cen[1] + (P[v * 3 + 1] - cen[1]) * 0.28, cen[2] + (P[v * 3 + 2] - cen[2]) * 0.28]);
			const pu = ru.every((u) => u) ? [ru.reduce((s, u) => s + /** @type {number[]} */ (u)[0], 0) / ru.length, ru.reduce((s, u) => s + /** @type {number[]} */ (u)[1], 0) / ru.length] : null;
			for (let i = 0; i < rv.length; i++) push([rv[i], rv[(i + 1) % rv.length], pole], [ru[i], ru[(i + 1) % rv.length], pu], m);
		} else push(rv, ru, m);
	}
	// marks stay on the edges the bevel did not move
	const marks = new Map();
	for (const [key, m] of pm.marks) if (!B.has(key) && !touched.has(Math.floor(key / KEY)) && !touched.has(key % KEY)) marks.set(key, m);
	return { P, F: out, marks, bevelled: B.size, width: w };
}

// ---- the stack --------------------------------------------------------------------------------------------------

/**
 * Run a stack (in order; an entry with `off` or an unknown type is skipped) over a soup.
 * @param {Soup} soup @param {any[]} stack
 * @returns {ReturnType<typeof soupFromPoly> & { notes: string[] }}
 */
export function evaluateModifiers(soup, stack) {
	let pm = polyFromSoup(soup);
	/** @type {string[]} */
	const notes = [];
	for (const raw of stack ?? []) {
		const m = normalizeModifier(raw);
		if (!m || m.off) continue;
		if (m.type === 'mirror') pm = mirrorPoly(pm, m);
		else if (m.type === 'solidify') pm = solidifyPoly(pm, m);
		else {
			const r = bevelPoly(pm, m);
			if (!r.bevelled) notes.push(m.limit === 'marks' ? 'bevel: no edge is marked sharp or creased' : m.limit === 'angle' ? 'bevel: no edge is sharper than ' + m.angle + ' degrees' : 'bevel: no edge lies between two faces');
			else if (r.width < m.width - 1e-9) notes.push('bevel: width held to ' + Math.round(r.width * 1e4) / 1e4 + ' m (under half the shortest edge it touches)');
			pm = { P: r.P, F: r.F, marks: r.marks };
		}
	}
	return { ...soupFromPoly(pm), notes };
}
