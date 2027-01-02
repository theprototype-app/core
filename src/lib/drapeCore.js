// Cloth that settles: a mesh falls under its own weight onto what is below it, hangs from the points that hold it,
// and keeps the shape it ends in. A position-based solver (Verlet steps, edge lengths held, bending across each fold)
// run once, off the main thread (meshBake.worker.js); nothing moves afterwards. Pure maths in world metres
// (tests/unit/drapeCore.test.js); lookTools.js drape_cloth calls it and commits the shape as one mesh edit.
import { Vector3, Ray, DoubleSide } from 'three';
import { bvhOf, DRAPE_MAX_POINTS } from './meshBakeCore.js';

export const DRAPE_MIN_POINTS = 60;
/** how long the fall may take; the last touches at rest may take a third more (the caller's job ends at 90 s) */
export const DRAPE_MS = 50_000;
/** a step is a sixtieth of a second */
const DT = 1 / 60;
const ROUNDS = 12;

/**
 * Weld corners that share a place. @param {ArrayLike<number>} p xyz triples
 * @returns {{points: Float64Array, of: Uint32Array}} the welded points, and which one each corner is
 */
export function weldPoints(p) {
	let lo = Infinity, hi = -Infinity;
	for (let i = 0; i < p.length; i++) (lo = Math.min(lo, p[i])), (hi = Math.max(hi, p[i]));
	const q = Math.max((hi - lo) * 1e-5, 1e-9);
	/** @type {Map<string, number>} */
	const ids = new Map();
	/** @type {number[]} */
	const points = [];
	const of = new Uint32Array(p.length / 3);
	for (let i = 0; i < of.length; i++) {
		const key = Math.round(p[i * 3] / q) + ',' + Math.round(p[i * 3 + 1] / q) + ',' + Math.round(p[i * 3 + 2] / q);
		let id = ids.get(key);
		if (id === undefined) {
			ids.set(key, (id = ids.size));
			points.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
		}
		of[i] = id;
	}
	return { points: Float64Array.from(points), of };
}

/** The pairs a cloth holds: every edge once, and the two far corners across each inner edge (so it cannot shear flat).
 * @param {ArrayLike<number>} index welded triangle corners @returns {{edges: number[], bends: number[]}} */
export function clothPairs(index) {
	/** @type {Map<string, number>} edge -> the first triangle's far corner */
	const seen = new Map();
	/** @type {number[]} */
	const edges = [];
	/** @type {number[]} */
	const bends = [];
	for (let t = 0; t + 2 < index.length; t += 3)
		for (let k = 0; k < 3; k++) {
			const a = index[t + k], b = index[t + ((k + 1) % 3)], far = index[t + ((k + 2) % 3)];
			if (a === b) continue;
			const key = Math.min(a, b) + ':' + Math.max(a, b);
			const other = seen.get(key);
			if (other === undefined) {
				seen.set(key, far);
				edges.push(a, b);
			} else if (other !== far) bends.push(other, far);
		}
	return { edges, bends };
}

/**
 * Which points hold the cloth. `pins`: 'none', 'corners' (the four corners of its flat outline), 'top' (its highest
 * edge: a curtain), or a list of [x, y, z] places, each holding the points nearest to it.
 * @param {Float64Array} points @param {any} pins @returns {number[] | {error: string}}
 */
export function pinnedPoints(points, pins) {
	const n = points.length / 3;
	const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < n; i++)
		for (let k = 0; k < 3; k++) (lo[k] = Math.min(lo[k], points[i * 3 + k])), (hi[k] = Math.max(hi[k], points[i * 3 + k]));
	const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
	const nearest = (/** @type {number[]} */ at) => {
		let best = 0, d = Infinity;
		for (let i = 0; i < n; i++) {
			const e = Math.hypot(points[i * 3] - at[0], points[i * 3 + 1] - at[1], points[i * 3 + 2] - at[2]);
			if (e < d) (d = e), (best = i);
		}
		return { best, d };
	};
	if (pins === undefined || pins === 'none') return [];
	if (pins === 'top') {
		const out = [];
		for (let i = 0; i < n; i++) if (points[i * 3 + 1] > hi[1] - diag * 0.01) out.push(i);
		if (out.length > n / 2) return { error: 'pins "top" would hold a flat cloth everywhere; use "corners" or places' };
		return out;
	}
	if (pins === 'corners') {
		// the two axes it spans most
		const [a, b] = [0, 1, 2].sort((x, y) => hi[y] - lo[y] - (hi[x] - lo[x]));
		const set = new Set();
		for (const s of [0, 1])
			for (const t of [0, 1]) {
				const at = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
				at[a] = s ? hi[a] : lo[a];
				at[b] = t ? hi[b] : lo[b];
				set.add(nearest(at).best);
			}
		return [...set];
	}
	if (Array.isArray(pins) && pins.length && pins.length <= 64 && pins.every((p) => Array.isArray(p) && p.length === 3 && p.every((/** @type {any} */ v) => Number.isFinite(v)))) {
		const out = new Set();
		for (const p of pins) {
			const { best, d } = nearest(p);
			if (d > diag * 0.25) return { error: 'pins: [' + p.join(', ') + '] is ' + Math.round(d * 100) / 100 + ' m from the cloth; give world places on it' };
			out.add(best);
		}
		return [...out];
	}
	return { error: 'pins: "none", "corners", "top" or a list of [x, y, z] world places on the cloth (at most 64)' };
}

/**
 * Let a cloth settle. `near` = what it can land on (a world mesh), `ground` = a floor height or null. `weight` 0..1
 * (light and airy to heavy: how hard it pulls against its own stiffness), `stiffness` 0..1 (silk to canvas),
 * `thickness` = the gap it keeps to a surface. Points in `pins` never move.
 * @param {{target: import('./meshBakeCore.js').BakeMesh, near?: import('./meshBakeCore.js').BakeMesh | null, ground?: number | null,
 *   pins?: any, weight?: number, stiffness?: number, thickness?: number, seconds?: number, ms?: number}} job `ms` = the
 *   time it may take; a slow device gets fewer steps
 * @returns {{error: string} | {position: Float32Array, points: number, touching: number, pinned: number, moved: number, settled: boolean, steps: number}}
 */
export function drapeCloth(job) {
	const corners = job.target.position;
	const { points: x, of } = weldPoints(corners);
	const n = x.length / 3;
	if (n < DRAPE_MIN_POINTS) return { error: 'it has ' + n + ' points, too few to fold (at least ' + DRAPE_MIN_POINTS + '): give it more segments or subdivide it first' };
	if (n > DRAPE_MAX_POINTS) return { error: 'it has ' + n + ' points (at most ' + DRAPE_MAX_POINTS + '): simplify it first' };
	const held = pinnedPoints(x, job.pins);
	if (!Array.isArray(held)) return held;
	const free = new Uint8Array(n).fill(1);
	for (const i of held) free[i] = 0;
	const index = Uint32Array.from(job.target.index ?? of.map((_, i) => i), (i) => of[i]);
	const { edges, bends } = clothPairs(index);
	const lengthOf = (/** @type {number} */ a, /** @type {number} */ b) => Math.hypot(x[a * 3] - x[b * 3], x[a * 3 + 1] - x[b * 3 + 1], x[a * 3 + 2] - x[b * 3 + 2]);
	const rest = (/** @type {number[]} */ pairs) => Float64Array.from({ length: pairs.length / 2 }, (_, i) => lengthOf(pairs[i * 2], pairs[i * 2 + 1]));
	const edgeRest = rest(edges), bendRest = rest(bends);
	const meanEdge = edgeRest.reduce((s, v) => s + v, 0) / (edgeRest.length || 1);
	const weight = job.weight ?? 0.5, stiffness = job.stiffness ?? 0.3;
	const thickness = job.thickness ?? Math.min(0.01, meanEdge / 4);
	const bend = 0.5 * stiffness * stiffness;
	const pull = 9.81 * (0.4 + 1.2 * weight) * DT * DT;
	const maxStep = meanEdge * 0.5; // a point never jumps further than half an edge, so it cannot pass a surface unseen
	const start = x.slice(), prev = x.slice(), from = new Float64Array(3);
	const touch = new Uint8Array(n);
	const bvh = job.near ? bvhOf(job.near) : null;
	const ray = new Ray(), P = new Vector3(), N = new Vector3(), A = new Vector3(), B = new Vector3(), C = new Vector3();
	/** @type {any} */
	const hit = {};
	const np = job.near?.position, ni = job.near?.index;
	const normalOf = (/** @type {number} */ face) => {
		A.fromArray(/** @type {any} */ (np), /** @type {any} */ (ni)[face * 3] * 3);
		B.fromArray(/** @type {any} */ (np), /** @type {any} */ (ni)[face * 3 + 1] * 3).sub(A);
		C.fromArray(/** @type {any} */ (np), /** @type {any} */ (ni)[face * 3 + 2] * 3).sub(A);
		return N.crossVectors(B, C).normalize();
	};
	const relax = (/** @type {number[]} */ pairs, /** @type {Float64Array} */ lengths, /** @type {number} */ k) => {
		for (let e = 0; e < lengths.length; e++) {
			const a = pairs[e * 2], b = pairs[e * 2 + 1];
			const w = free[a] + free[b];
			if (!w) continue;
			const dx = x[b * 3] - x[a * 3], dy = x[b * 3 + 1] - x[a * 3 + 1], dz = x[b * 3 + 2] - x[a * 3 + 2];
			const l = Math.hypot(dx, dy, dz) || 1e-9;
			const f = (k * (l - lengths[e])) / l / w;
			if (free[a]) (x[a * 3] += dx * f), (x[a * 3 + 1] += dy * f), (x[a * 3 + 2] += dz * f);
			if (free[b]) (x[b * 3] -= dx * f), (x[b * 3 + 1] -= dy * f), (x[b * 3 + 2] -= dz * f);
		}
	};
	// bending: each point is drawn to the middle of its neighbours, as far as it was from it at rest
	const degree = new Uint16Array(n);
	for (const i of edges) degree[i]++;
	const lap = new Float64Array(n * 3);
	const laplacian = () => {
		lap.fill(0);
		for (let e = 0; e < edges.length; e += 2)
			for (let k = 0; k < 3; k++) {
				const d = x[edges[e + 1] * 3 + k] - x[edges[e] * 3 + k];
				lap[edges[e] * 3 + k] += d / degree[edges[e]];
				lap[edges[e + 1] * 3 + k] -= d / degree[edges[e + 1]];
			}
	};
	laplacian();
	const restBend = Float64Array.from({ length: n }, (_, i) => Math.hypot(lap[i * 3], lap[i * 3 + 1], lap[i * 3 + 2]));
	const straighten = () => {
		laplacian();
		for (let i = 0; i < n; i++) {
			const l = Math.hypot(lap[i * 3], lap[i * 3 + 1], lap[i * 3 + 2]);
			const f = l > restBend[i] ? (bend * (l - restBend[i])) / l : 0;
			for (let k = 0; k < 3; k++) lap[i * 3 + k] *= f;
		}
		// what a point gains its neighbours give, so the cloth does not float up
		for (let i = 0; i < n; i++) if (free[i]) for (let k = 0; k < 3; k++) x[i * 3 + k] += lap[i * 3 + k];
		for (let e = 0; e < edges.length; e += 2) {
			const a = edges[e], b = edges[e + 1];
			for (let k = 0; k < 3; k++) {
				if (free[b]) x[b * 3 + k] -= lap[a * 3 + k] / degree[a];
				if (free[a]) x[a * 3 + k] -= lap[b * 3 + k] / degree[b];
			}
		}
	};
	/** keep a point its thickness away from what is near @param {number} i */
	const pushOut = (i) => {
		const o = i * 3;
		P.set(x[o], x[o + 1], x[o + 2]);
		if (!bvh?.closestPointToPoint(P, hit, 0, thickness)) return;
		N.subVectors(P, hit.point);
		if (N.lengthSq() < 1e-18) normalOf(hit.faceIndex);
		N.normalize();
		x[o] = hit.point.x + N.x * thickness, x[o + 1] = hit.point.y + N.y * thickness, x[o + 2] = hit.point.z + N.z * thickness;
		touch[i] = 1;
	};
	const from1 = new Vector3(), to1 = new Vector3(), dir = new Vector3(), in1 = new Vector3(), n1 = new Vector3(), in2 = new Vector3(), n2 = new Vector3();
	/** move a point without giving it speed @param {number} i @param {number} dx @param {number} dy @param {number} dz */
	const shift = (i, dx, dy, dz) => {
		x[i * 3] += dx, x[i * 3 + 1] += dy, x[i * 3 + 2] += dz;
		prev[i * 3] += dx, prev[i * 3 + 1] += dy, prev[i * 3 + 2] += dz;
		touch[i] = 1;
	};
	/** the first surface between two places, and its front side @param {Vector3} p @param {Vector3} q @param {Vector3} at @param {Vector3} n */
	const crossing = (p, q, at, n) => {
		dir.subVectors(q, p);
		const len = dir.length();
		if (len < 1e-9) return false;
		ray.origin.copy(p);
		ray.direction.copy(dir.divideScalar(len));
		const h = /** @type {any} */ (bvh).raycastFirst(ray, DoubleSide, 0, len);
		if (!h) return false;
		at.copy(h.point);
		n.copy(normalOf(h.faceIndex));
		return true;
	};
	/** where the stretch from corner a to corner b enters something; its side goes to `n` @param {number} a @param {number} b @param {Vector3} at @param {Vector3} n */
	const enters = (a, b, at, n) => {
		if (!crossing(from1.fromArray(x, a * 3), to1.fromArray(x, b * 3), at, n)) return false;
		if (n.dot(dir) > 0) {
			// it leaves through a front face, so this end is inside: it goes to that face
			if (free[a]) shift(a, at.x + n.x * thickness - x[a * 3], at.y + n.y * thickness - x[a * 3 + 1], at.z + n.z * thickness - x[a * 3 + 2]);
			return false;
		}
		return true;
	};
	/**
	 * Both ends of an edge can be outside while a table's rim cuts through between them: such an edge moves out as a
	 * whole, between the two sides it crosses. While it falls only edges with an end on something are looked at.
	 * @param {boolean} all @returns {number} how many edges did
	 */
	const edgesOut = (all) => {
		let cut = 0;
		for (let e = 0; e < edges.length; e += 2) {
			const a = edges[e], b = edges[e + 1];
			if (!(free[a] || free[b]) || !(all || touch[a] || touch[b])) continue;
			if (!enters(a, b, in1, n1) || !enters(b, a, in2, n2)) continue;
			cut++;
			n1.add(n2);
			if (n1.lengthSq() < 1e-6) continue; // a thin sheet crossed head on: no side to go to
			n1.normalize();
			in1.add(in2).multiplyScalar(0.5);
			ray.origin.copy(in1);
			ray.direction.copy(n1);
			const h = /** @type {any} */ (bvh).raycastFirst(ray, DoubleSide, 0, meanEdge * 2);
			const go = (h ? h.distance : 0) + thickness;
			for (const i of [a, b]) if (free[i]) shift(i, n1.x * go, n1.y * go, n1.z * go);
		}
		return cut;
	};
	let steps = Math.round(Math.max(1, Math.min(20, job.seconds ?? 6)) / DT);
	const t0 = performance.now(), budget = job.ms ?? DRAPE_MS;
	let step = 0, still = 0;
	let calm = Math.floor((steps * 2) / 3);
	/** @type {Float64Array | null} */
	let mark = null;
	let settled = false;
	for (; step < steps && still < 20; step++) {
		const last = x.slice();
		// a heavy cloth on a slow device: fewer steps, so it still comes to rest and answers within the caller's time
		if (step < calm && step % 10 === 9) {
			const fit = Math.floor(budget / ((performance.now() - t0) / step));
			if (fit < steps) (steps = Math.max(step + 30, fit)), (calm = Math.max(step + 1, Math.floor((steps * 2) / 3)));
		}
		// the last third calms down, so it comes to rest instead of trembling on its contacts. Whether it HAD settled is
		// read before that: how far it drifted in the half second up to there
		if (step === calm - 30) mark = x.slice();
		if (step === calm && mark) {
			let drift = 0;
			for (let i = 0; i < n; i++) drift += Math.hypot(x[i * 3] - mark[i * 3], x[i * 3 + 1] - mark[i * 3 + 1], x[i * 3 + 2] - mark[i * 3 + 2]);
			settled = drift / n < meanEdge;
		}
		const ease = step < calm ? 1 : Math.max(0.05, 1 - (step - calm) / (steps - calm));
		for (let i = 0; i < n; i++) {
			if (!free[i]) continue;
			for (let k = 0; k < 3; k++) {
				const v = (x[i * 3 + k] - prev[i * 3 + k]) * 0.985 * ease;
				x[i * 3 + k] += v - (k === 1 ? pull : 0);
			}
		}
		for (let r = 0; r < ROUNDS; r++) {
			relax(edges, edgeRest, 1);
			relax(bends, bendRest, 0.05);
			if (bend > 0) straighten();
		}
		let sum = 0;
		for (let i = 0; i < n; i++) {
			const o = i * 3;
			prev[o] = last[o], prev[o + 1] = last[o + 1], prev[o + 2] = last[o + 2];
			if (!free[i]) continue;
			from[0] = last[o], from[1] = last[o + 1], from[2] = last[o + 2];
			if (ease < 1) for (let k = 0; k < 3; k++) x[o + k] = from[k] + (x[o + k] - from[k]) * ease;
			let mx = x[o] - from[0], my = x[o + 1] - from[1], mz = x[o + 2] - from[2];
			const len = Math.hypot(mx, my, mz);
			if (len > maxStep) {
				const f = maxStep / len;
				x[o] = from[0] + (mx *= f), x[o + 1] = from[1] + (my *= f), x[o + 2] = from[2] + (mz *= f);
			}
			touch[i] = 0;
			if (bvh) {
				const go = Math.min(len, maxStep);
				if (go > 1e-9) {
					ray.origin.set(from[0], from[1], from[2]);
					ray.direction.set(mx, my, mz).normalize();
					const h = bvh.raycastFirst(ray, DoubleSide, 0, go + thickness);
					if (h) {
						// stop on the side it came from
						const nn = normalOf(/** @type {number} */ (h.faceIndex));
						if (nn.dot(ray.direction) > 0) nn.negate();
						P.copy(h.point).addScaledVector(nn, thickness);
						x[o] = P.x, x[o + 1] = P.y, x[o + 2] = P.z;
						touch[i] = 1;
					}
				}
				pushOut(i);
			}
			if (job.ground !== null && job.ground !== undefined && x[o + 1] < job.ground + thickness) {
				x[o + 1] = job.ground + thickness;
				touch[i] = 1;
			}
			if (touch[i]) {
				// it grips what it lies on: most of the sliding stops
				for (let k = 0; k < 3; k++) prev[o + k] = from[k] + (x[o + k] - from[k]) * 0.7;
			}
			sum += Math.hypot(x[o] - from[0], x[o + 1] - from[1], x[o + 2] - from[2]);
		}
		if (bvh && step % 3 === 2) edgesOut(false);
		// at rest when the cloth as a whole hardly moves; a corner may still tremble on its contact
		still = sum / n < meanEdge * 0.004 ? still + 1 : 0;
	}
	// at rest: ease the last edges out of what they cross, the lengths nearly held
	const floor = job.ground === null || job.ground === undefined ? null : job.ground + thickness;
	const rounds = Math.min(200, Math.ceil(6e6 / (edges.length || 1)));
	const mid = new Vector3(), far = new Vector3();
	/** a corner of what it lies on can stand in the middle of a triangle: three lines from each point to the
	 * far edge are tried, and the triangle moves out as a whole @returns {number} how many triangles did */
	const facesOut = () => {
		let cut = 0;
		for (let t = 0; t < index.length; t += 3)
			for (let line = 0; line < 9; line++) {
				const k = line % 3, share = [0.5, 0.25, 0.75][(line - k) / 3];
				const a = index[t + k], b = index[t + ((k + 1) % 3)], c = index[t + ((k + 2) % 3)];
				far.fromArray(x, a * 3);
				mid.fromArray(x, b * 3).lerp(in1.fromArray(x, c * 3), share);
				if (!crossing(far, mid, in1, n1) || !crossing(mid, far, in2, n2)) continue;
				if (n1.dot(from1.subVectors(mid, far)) >= 0 || n2.dot(from1) <= 0) continue; // an end is inside: the edges see to it
				n1.add(n2);
				if (n1.lengthSq() < 1e-6) continue;
				ray.origin.copy(in1.add(in2).multiplyScalar(0.5));
				ray.direction.copy(n1.normalize());
				const h = /** @type {any} */ (bvh).raycastFirst(ray, DoubleSide, 0, meanEdge * 2);
				const go = (h ? h.distance : 0) + thickness;
				for (const i of [a, b, c]) if (free[i]) shift(i, n1.x * go, n1.y * go, n1.z * go);
				cut++;
				break;
			}
		return cut;
	};
	for (let r = 0; bvh && r < rounds; r++) {
		if (!edgesOut(true) && !facesOut()) break;
		if (performance.now() - t0 > budget * 1.3) break;
		if (r < 40) relax(edges, edgeRest, 0.3);
		for (let i = 0; i < n; i++) {
			if (!free[i]) continue;
			pushOut(i);
			if (floor !== null && x[i * 3 + 1] < floor) x[i * 3 + 1] = floor;
		}
	}
	let moved = 0;
	for (let i = 0; i < n; i++) moved = Math.max(moved, Math.hypot(x[i * 3] - start[i * 3], x[i * 3 + 1] - start[i * 3 + 1], x[i * 3 + 2] - start[i * 3 + 2]));
	const position = new Float32Array(corners.length);
	for (let i = 0; i < of.length; i++) for (let k = 0; k < 3; k++) position[i * 3 + k] = x[of[i] * 3 + k];
	return { position, points: n, touching: touch.reduce((s, v) => s + v, 0), pinned: held.length, moved, settled: settled || still >= 20, steps: step };
}
