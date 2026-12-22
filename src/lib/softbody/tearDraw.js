// Torn cloth as DRAWN, the pure half (imports nothing): folds rounded off without a grid, torn edges that are
// ragged instead of cut with scissors, and the loose threads along them. The threads are thin geometry in the
// cloth's own material, so every material, shadow and renderer shows them and nothing needs sorting.

/** how much of a cell a torn edge may be eaten away */
const EATEN = 0.34;

/** the same dice for the same place on every device @param {number} i @param {number} k */
const dice = (i, k) => {
	const r = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
	return r - Math.floor(r);
};

/**
 * What stays the same until the next rip: which drawn vertex sits where, the uvs and the index.
 * @param {{triangles: Uint32Array, torn: Uint32Array}} s
 * @param {(corner: number) => number[]} uvAt the uv of corner c of the triangle list
 * @param {{fray: number, threads: number, smooth: boolean}} o threads = the most there may be (0 = a hide, not a weave)
 */
export function tornPlan(s, uvAt, o) {
	/** where each vertex is: between a and b (a === b on a corner), eaten towards c by `eat`
	 * @type {number[]} */
	const spot = [];
	/** @type {number[]} */
	const eat = [];
	/** @type {number[]} */
	const uv = [];
	/** @type {number[]} */
	const index = [];
	const torn = new Set(s.torn);
	/** a torn corner is eaten towards the middle of what it still holds @type {Map<number, number>} */
	const bite = new Map();
	for (const c of torn) {
		const [a, b] = [s.triangles[c], s.triangles[c % 3 === 2 ? c - 2 : c + 1]];
		const third = s.triangles[c % 3 === 0 ? c + 2 : c - 1];
		for (const p of [a, b]) if (!bite.has(p)) bite.set(p, third);
	}
	/** @type {Map<string, number>} */
	const seen = new Map();
	/** @param {number} a @param {number} b @param {number} c @param {number} e @param {number[]} at */
	const vertex = (a, b, c, e, at) => {
		const key = Math.min(a, b) + '_' + Math.max(a, b) + '_' + Math.round(at[0] * 1e4) + '_' + Math.round(at[1] * 1e4);
		let v = seen.get(key);
		if (v === undefined) {
			v = eat.length;
			seen.set(key, v);
			spot.push(a, b, c);
			eat.push(e);
			uv.push(at[0], at[1]);
		}
		return v;
	};
	/** @type {{a: number, b: number, c: number, uv: number[]}[]} */
	const edges = [];
	const rag = EATEN * (0.35 + 0.65 * o.fray);
	for (let t = 0; t < s.triangles.length; t += 3) {
		const p = [s.triangles[t], s.triangles[t + 1], s.triangles[t + 2]];
		const w = [uvAt(t), uvAt(t + 1), uvAt(t + 2)];
		const corner = p.map((q, k) => vertex(q, q, bite.get(q) ?? q, bite.has(q) ? rag * 0.6 * dice(q, 1) : 0, w[k]));
		const open = p.map((_, k) => torn.has(t + k));
		open.forEach((is, k) => {
			if (is) edges.push({ a: p[k], b: p[(k + 1) % 3], c: p[(k + 2) % 3], uv: [(w[k][0] + w[(k + 1) % 3][0]) / 2, (w[k][1] + w[(k + 1) % 3][1]) / 2] });
		});
		if (!o.smooth) {
			index.push(...corner);
			continue;
		}
		const half = p.map((q, k) => {
			const r = p[(k + 1) % 3];
			return vertex(q, r, p[(k + 2) % 3], open[k] ? rag * dice(q * 31 + r, 2) : 0, [(w[k][0] + w[(k + 1) % 3][0]) / 2, (w[k][1] + w[(k + 1) % 3][1]) / 2]);
		});
		index.push(corner[0], half[0], half[2], half[0], corner[1], half[1], half[2], half[1], corner[2], half[0], half[1], half[2]);
	}
	const count = eat.length;
	// ---- threads: 7 vertices each, a curling ribbon that thins to nothing
	const per = o.threads > 0 && edges.length ? Math.min(5, o.threads / edges.length) * Math.min(1, o.fray * 1.6) : 0;
	/** @type {number[]} */
	const thread = [];
	/** @type {number[]} */
	const how = [];
	edges.forEach((e, i) => {
		// in tufts: some places frayed, some torn clean
		const many = Math.floor(per * 2 * dice(e.a * 3 + e.b, 4) ** 1.5 + dice(i, 3));
		for (let k = 0; k < many; k++) {
			const r = dice(e.a * 13 + e.b, 10 + k);
			// most are short, a few hang out far
			const long = (0.006 + 0.02 * r + 0.09 * r ** 7) * (0.4 + o.fray * 1.2);
			thread.push(e.a, e.b, e.c);
			how.push((k + dice(e.b, 20 + k)) / many, long, (dice(e.a, 30 + k) - 0.5) * 2.4, dice(e.b * 7 + e.a, 40 + k));
			const v = count + (thread.length / 3 - 1) * 7;
			index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2, v + 2, v + 3, v + 4, v + 3, v + 5, v + 4, v + 4, v + 5, v + 6);
			for (let q = 0; q < 7; q++) uv.push(e.uv[0], e.uv[1]);
		}
	});
	return {
		count,
		verts: count + (thread.length / 3) * 7,
		spot: new Uint32Array(spot),
		eat: new Float32Array(eat),
		thread: new Uint32Array(thread),
		how: new Float32Array(how),
		uv: new Float32Array(uv),
		index: new Uint32Array(index)
	};
}

/**
 * The plan at the cloth's shape now.
 * @param {ReturnType<typeof tornPlan>} plan @param {ArrayLike<number>} p particles, world @param {ArrayLike<number>} nr their normals
 * @param {Float32Array} pos @param {Float32Array} nrm (plan.verts xyz at least)
 */
export function writeTorn(plan, p, nr, pos, nrm) {
	const { spot, eat, thread, how, count } = plan;
	for (let v = 0, k = 0; v < count; v++, k += 3) {
		const [a, b, c] = [spot[k] * 3, spot[k + 1] * 3, spot[k + 2] * 3];
		const e = eat[v];
		if (a === b) {
			for (let q = 0; q < 3; q++) {
				pos[k + q] = p[a + q] + (p[c + q] - p[a + q]) * e;
				nrm[k + q] = nr[a + q];
			}
			continue;
		}
		// the middle of an edge lies on the curve its two normals ask for (a cubic, at one half)
		const d = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
		const wa = (d[0] * nr[a] + d[1] * nr[a + 1] + d[2] * nr[a + 2]) / 8;
		const wb = (d[0] * nr[b] + d[1] * nr[b + 1] + d[2] * nr[b + 2]) / 8;
		let l = 0;
		for (let q = 0; q < 3; q++) {
			const m = (p[a + q] + p[b + q]) / 2 - wa * nr[a + q] + wb * nr[b + q];
			pos[k + q] = m + (p[c + q] - m) * e;
			nrm[k + q] = nr[a + q] + nr[b + q];
			l += nrm[k + q] ** 2;
		}
		l = Math.sqrt(l) || 1;
		for (let q = 0; q < 3; q++) nrm[k + q] /= l;
	}
	for (let i = 0, k = count * 3; i < thread.length / 3; i++, k += 21) {
		const [a, b, c] = [thread[i * 3] * 3, thread[i * 3 + 1] * 3, thread[i * 3 + 2] * 3];
		const [t, long, lean, thick] = [how[i * 4], how[i * 4 + 1], how[i * 4 + 2], how[i * 4 + 3]];
		const along = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
		const wide = Math.hypot(along[0], along[1], along[2]) || 1;
		const root = [0, 1, 2].map((q) => p[a + q] + along[q] * t);
		const mid = [0, 1, 2].map((q) => (p[a + q] + p[b + q]) / 2);
		// out of the sheet, away from the triangle it came from, square to the edge
		const out = [0, 1, 2].map((q) => mid[q] - p[c + q]);
		const s = (out[0] * along[0] + out[1] * along[1] + out[2] * along[2]) / (wide * wide);
		for (let q = 0; q < 3; q++) out[q] -= along[q] * s;
		const ol = Math.hypot(out[0], out[1], out[2]) || 1;
		const half = 0.0005 + thick * 0.0006;
		// long ones are limp and hang; short ones stand out from the weave
		const limp = Math.min(1, long / 0.05);
		const curl = (thick - 0.5) * 0.7;
		for (let q = 0; q < 3; q++) {
			const u = along[q] / wide;
			const o = out[q] / ol;
			const n = nr[a + q];
			const down = q === 1 ? long * limp : 0;
			const side = u * half;
			// it starts inside the ragged edge
			const r0 = root[q] - o * ol * EATEN;
			const r1 = root[q] + (o * 0.4 + u * lean * 0.25 + n * curl * 0.4) * long - down * 0.06;
			const r2 = root[q] + (o * (0.75 - limp * 0.25) + u * lean * 0.6 + n * curl * 0.3) * long - down * 0.35;
			const r3 = root[q] + (o * (0.9 - limp * 0.5) + u * lean * 0.75 - n * curl * 0.3) * long - down * 0.8;
			pos[k + q] = r0 - side;
			pos[k + 3 + q] = r0 + side;
			pos[k + 6 + q] = r1 - side;
			pos[k + 9 + q] = r1 + side;
			pos[k + 12 + q] = r2 - side * 0.7;
			pos[k + 15 + q] = r2 + side * 0.7;
			pos[k + 18 + q] = r3;
			for (let v = 0; v < 7; v++) nrm[k + v * 3 + q] = n;
		}
	}
}
