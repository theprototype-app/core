// THE BEND TEST THAT MENDS ITSELF (a LEAF: no three, runs in the weights worker). The easing in bodyWeights looks at one joint
// at a time and at the weights alone. What a person sees is a leg that bends at three joints together. So the finished weights
// are bent here in a few strong ways, and where a triangle still tears, the points round it take a mix of their neighbours'
// weights, but only a mix that tears less than what they have: it can not get worse in these poses.

/** a triangle pulled longer than this is mended (over 3 is seen as a tear; the poses here are not the ones it will meet) */
const TORN = 2.4;
/** a point is judged by all the pull round it from here on, so mending one triangle does not load the next to the limit */
const CALM = TORN * 0.7;
/** what it costs to leave the weights a point came with: a paw must not start to hang on the chest to close a gap */
const HOLD = 5;
const ROUNDS = 60;
/** how far a point goes towards its neighbour's weights in one try */
const STEPS = [0.5, 0.15];
/** a limb's joints from root to tip, in degrees: folded one way, the other, rolled in, rolled out */
const LIMB = [[35, -85, 70, -40], [-35, 85, -90, 45], [45, 45, 45, 45], [-60, -45, -60, -60]];
/** degrees a joint: the neck against a limb (a share), a back, a tail or an ear, a jaw, and all of the trunk looking aside */
const NECK = 0.5, BACK = 12, LOOSE = 20, JAW = 25, ASIDE = 30;
const POSES = 6;

const cross = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** turns as nine numbers, column by column */
const about = (/** @type {number[]} */ u, /** @type {number} */ a) => {
	const c = Math.cos(a), s = Math.sin(a), t = 1 - c, [x, y, z] = u;
	return [c + x * x * t, y * x * t + z * s, z * x * t - y * s, x * y * t - z * s, c + y * y * t, z * y * t + x * s, x * z * t + y * s, y * z * t - x * s, c + z * z * t];
};
const both = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [0, 1, 2].flatMap((c) => [0, 1, 2].map((r) => a[r] * b[c * 3] + a[3 + r] * b[c * 3 + 1] + a[6 + r] * b[c * 3 + 2]));
const on = (/** @type {number[]} */ m, /** @type {number[]} */ p) => [0, 1, 2].map((r) => m[r] * p[0] + m[3 + r] * p[1] + m[6 + r] * p[2]);
const UP = [0, 1, 0];

/**
 * The poses, each a matrix of 12 numbers a bone (helpers after the bones).
 * @param {any[]} bones parent = a bone's name @param {number[]} up the parents as places @param {number[][]} ladders @param {number[]} halves
 */
export function testBends(bones, up, ladders, halves) {
	const B = bones.length, rad = Math.PI / 180;
	// sideways is the level way in which the skeleton is its own mirror image (a body's width says nothing: a dragon is wider than long)
	const skew = (/** @type {number} */ k) => {
		const mid = bones.reduce((x, b) => x + b.head[k], 0) / B;
		return bones.reduce((x, b) => x + bones.reduce((m, c) => Math.min(m, Math.hypot(...[0, 1, 2].map((i) => (i === k ? 2 * mid - b.head[i] : b.head[i]) - c.head[i]))), Infinity), 0);
	};
	// (one line of bones mirrors itself both ways: then across it)
	const reach = (/** @type {number} */ k) => Math.max(...bones.map((b) => Math.max(b.head[k], b.tail[k]))) - Math.min(...bones.map((b) => Math.min(b.head[k], b.tail[k])));
	const x = skew(0), z = skew(2), side = (Math.abs(x - z) < (x + z + reach(0) + reach(2)) * 1e-3 ? reach(0) > reach(2) : z < x) ? [0, 0, 1] : [1, 0, 0];
	const inside = new Map(ladders.flatMap((L, k) => L.map((j, i) => /** @type {const} */ ([j, { L, k, i }]))));
	const depth = bones.map((_, j) => { let d = 0; for (let i = up[j]; i >= 0; i = up[i]) d++; return d; }), order = bones.map((_, j) => j).sort((a, b) => depth[a] - depth[b]);
	/** @type {(j: number, p: number) => { u: number[], a: number }} */
	const turnOf = (j, p) => {
		const b = bones[j], at = inside.get(j), jaw = (b.limits ?? []).some((/** @type {any} */ L) => L.fan || L.lip);
		if (up[j] < 0 || b.still) return { u: side, a: 0 };
		if (jaw) return { u: side, a: p % 2 ? JAW : 0 };
		// an area somebody drew has a sharp edge on purpose
		if (b.limits?.length && !b.limb && !b.tube && !b.ear && b.chain === undefined) return { u: side, a: 0 };
		if (!at) return { u: p > 3 ? UP : side, a: (b.chain !== undefined ? BACK : LOOSE) * (p % 2 ? -1 : 1) };
		const neck = bones[at.L[0]].chain !== undefined, a = LIMB[(p + at.k) % 4][Math.min(3, at.i)] * (neck ? NECK : 1);
		if (neck) return p > 3 ? { u: UP, a: p === 4 ? ASIDE : -ASIDE } : { u: side, a };
		if (at.i) {
			// a limb that is bent already goes on bending in its own plane
			const q = bones[at.L[at.i - 1]], x = [0, 1, 2].map((k) => q.tail[k] - q.head[k]), y = [0, 1, 2].map((k) => b.tail[k] - b.head[k]), c = cross(x, y), l = Math.hypot(...c);
			if (l > 0.17 * Math.hypot(...x) * Math.hypot(...y)) { const s = Math.abs(dot(c, side)) > 0.3 * l ? Math.sign(dot(c, side)) : Math.sign(dot(c, UP)) || 1; return { u: c.map((v) => (v * s) / l), a }; }
		}
		return { u: side, a };
	};
	return Array.from({ length: POSES }, (_, p) => {
		const R = /** @type {number[][]} */ ([]), T = /** @type {number[][]} */ ([]), M = new Float32Array((B + halves.length) * 12);
		const put = (/** @type {number} */ i, /** @type {number[]} */ r, /** @type {number[]} */ t, /** @type {number[]} */ h) => { const o = on(r, h); M.set(r, i * 12); for (let k = 0; k < 3; k++) M[i * 12 + 9 + k] = t[k] - o[k]; };
		for (const j of order) {
			const { u, a } = turnOf(j, p), h = bones[j].head, q = up[j];
			R[j] = q < 0 ? about(u, 0) : both(R[q], about(u, a * rad));
			T[j] = q < 0 ? [...h] : on(R[q], h.map((/** @type {number} */ x, /** @type {number} */ k) => x - bones[q].head[k])).map((x, k) => x + T[q][k]);
			put(j, R[j], T[j], h);
			const k = halves.indexOf(j);
			if (k >= 0 && q >= 0) put(B + k, both(R[q], about(u, (a * rad) / 2)), T[j], h);
		}
		return M;
	});
}

/**
 * @param {{
 *   Q: Float32Array, cur: Float32Array, B: number, points: number[], near: Int32Array[],
 *   tris: { tall: number[], foot: number[] }, poses: Float32Array[],
 *   held: (v: number) => Float32Array, keep: (at: number) => void, own: Uint8Array
 * }} job Q: the points; cur: B weights a point, changed in place; points: the ones that may change; near: their neighbours;
 * tris: each triangle as its long side and the point over it (bodyWeights); held: what bones and helpers hold of a point;
 * keep: brings a point back to the bones it can hold, which `own` lists
 * @returns {{ found: number, left: number }} triangles that tore before, and that still do
 */
export function mendBends({ Q, cur, B, points, near, tris: { tall, foot }, poses, held, keep, own }) {
	const n = Q.length / 3, N = poses.length, X = new Float32Array(n * 3 * N), may = new Uint8Array(n), count = tall.length / 3;
	for (const v of points) may[v] = 1;
	const place = (/** @type {number} */ v) => {
		const row = held(v), x = Q[v * 3], y = Q[v * 3 + 1], z = Q[v * 3 + 2];
		X.fill(0, v * 3 * N, (v + 1) * 3 * N);
		for (let j = 0; j < row.length; j++) {
			const w = row[j];
			if (w < 1e-5) continue;
			for (let p = 0, o = v * 3 * N, i = j * 12; p < N; p++, o += 3) { const M = poses[p]; for (let k = 0; k < 3; k++) X[o + k] += w * (M[i + k] * x + M[i + 3 + k] * y + M[i + 6 + k] * z + M[i + 9 + k]); }
		}
	};
	/** the triangles round a point */
	const round = Array.from({ length: n }, () => /** @type {number[]} */ ([])), long = new Float32Array(count);
	for (let t = 0; t < count; t++) { const a = tall[t * 3] * 3, b = tall[t * 3 + 1] * 3; long[t] = Math.hypot(Q[a] - Q[b], Q[a + 1] - Q[b + 1], Q[a + 2] - Q[b + 2]); for (let e = 0; e < 3; e++) round[tall[t * 3 + e]].push(t); }
	for (const v of points) place(v);
	/** how many times its length a triangle is pulled in pose p, in the way it is pulled most, squared */
	const pull = (/** @type {number} */ t, /** @type {number} */ p) => {
		const l = long[t], at = foot[t * 2], h = foot[t * 2 + 1], a = (tall[t * 3] * N + p) * 3, b = (tall[t * 3 + 1] * N + p) * 3, c = (tall[t * 3 + 2] * N + p) * 3;
		let A = 0, D = 0, C = 0;
		for (let k = 0; k < 3; k++) { const u = (X[b + k] - X[a + k]) / l, w = (X[c + k] - X[a + k] - u * l * at) / h; A += u * u; D += u * w; C += w * w; }
		return (A + C) / 2 + Math.sqrt(((A - C) / 2) ** 2 + D * D);
	};
	const torn = (/** @type {number} */ t) => { for (let p = 0; p < N; p++) if (pull(t, p) > TORN * TORN) return true; return false; };
	const start = cur.slice();
	const bad = (/** @type {number} */ v) => {
		let s = 0, g = 0;
		for (const t of round[v]) for (let p = 0; p < N; p++) { const q = pull(t, p); if (q > CALM * CALM) s += (Math.sqrt(q) - CALM) ** 2; }
		for (let j = 0, a = v * B; j < B; j++) g += (cur[a + j] - start[a + j]) ** 2;
		return s + g * HOLD;
	};
	const w0 = new Float32Array(B), o0 = new Uint8Array(B), w1 = new Float32Array(B), o1 = new Uint8Array(B), seen = new Int32Array(count).fill(-1);
	let look = Array.from({ length: count }, (_, t) => t), found = 0, left = 0;
	for (let r = 0; r < ROUNDS && look.length; r++) {
		const at = /** @type {Set<number>} */ (new Set()), again = /** @type {number[]} */ ([]);
		left = 0;
		for (const t of look) if (torn(t)) { left++; for (let e = 0; e < 3; e++) if (may[tall[t * 3 + e]]) at.add(tall[t * 3 + e]); }
		if (!r) found = left;
		// the points round them too: a tear closes by moving what is beside it
		for (const v of [...at]) for (const u of near[v]) if (may[u]) at.add(u);
		for (const v of at) {
			const a = v * B, l = near[v].length;
			let best = bad(v) * 0.999, better = false;
			if (!best || !l) continue;
			w0.set(cur.subarray(a, a + B));
			o0.set(own.subarray(a, a + B));
			// towards each neighbour, and towards all of them
			for (let i = 0; i <= l; i++) for (const f of STEPS) {
				for (let j = 0; j < B; j++) {
					let to = 0;
					if (i < l) to = cur[near[v][i] * B + j];
					else { for (const u of near[v]) to += cur[u * B + j]; to /= l; }
					cur[a + j] = w0[j] + (to - w0[j]) * f;
				}
				keep(a);
				place(v);
				const now = bad(v);
				if (now < best) { best = now; better = true; w1.set(cur.subarray(a, a + B)); o1.set(own.subarray(a, a + B)); }
				own.set(o0, a);
			}
			cur.set(better ? w1 : w0, a);
			own.set(better ? o1 : o0, a);
			place(v);
			if (better) for (const t of round[v]) if (seen[t] !== r) { seen[t] = r; again.push(t); }
		}
		look = again;
	}
	return { found, left };
}
