// Torn cloth as DRAWN, the pure half (imports nothing): folds rounded off without a grid, torn edges that are
// ragged instead of cut with scissors, and the loose threads along them. The threads are thin geometry in the
// cloth's own material, so every material, shadow and renderer shows them and nothing needs sorting.

/** how much of a cell a torn edge may be eaten away */
const EATEN = 0.34;
/** a loose thread: pieces along it, and its vertices (two a joint, one at the tip) */
const JOINTS = 5;
export const THREAD_VERTS = JOINTS * 2 + 1;

/** threads in a clump, about */
const CLUMP = 7;

/** the same dice for the same place on every device @param {number} i @param {number} k */
const dice = (i, k) => {
	const r = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
	return r - Math.floor(r);
};

/**
 * The rim of a sheet: every particle on an edge only one triangle has, with those beside it on the rim. A square corner
 * nothing tore at is left out: it stays a corner.
 * @param {{particles: ArrayLike<number>, triangles: ArrayLike<number>, torn: ArrayLike<number>}} s
 * @returns {{at: number, by: number[]}[]}
 */
export function rimOf(s) {
	const n = s.particles.length / 3;
	const tris = s.triangles;
	/** @type {Map<number, number[]>} */
	const edges = new Map();
	for (let c = 0; c < tris.length; c++) {
		const [a, b] = [tris[c], tris[c % 3 === 2 ? c - 2 : c + 1]];
		const key = Math.min(a, b) * n + Math.max(a, b);
		if (edges.has(key)) edges.set(key, []);
		else edges.set(key, [a, b]);
	}
	/** @type {Map<number, number[]>} */
	const by = new Map();
	for (const [a, b] of edges.values()) {
		if (a === undefined) continue;
		by.set(a, [...(by.get(a) ?? []), b]);
		by.set(b, [...(by.get(b) ?? []), a]);
	}
	const cut = new Set();
	for (const c of Array.from(s.torn)) cut.add(tris[c]).add(tris[c % 3 === 2 ? c - 2 : c + 1]);
	const p = s.particles;
	const out = [];
	for (const [at, list] of by) {
		if (list.length === 2 && !cut.has(at)) {
			const [u, v] = list.map((k) => [0, 1, 2].map((q) => p[k * 3 + q] - p[at * 3 + q]));
			const l = Math.hypot(u[0], u[1], u[2]) * Math.hypot(v[0], v[1], v[2]) || 1;
			if ((u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / l > -0.6) continue;
		}
		out.push({ at, by: list });
	}
	return out;
}
/**
 * A tear follows the triangles, so its edge is a saw one cell deep. Along the rim that is averaged away (what the average
 * shrinks is put back, as the folds are); the ragged edge and the threads come on top.
 * @param {ReturnType<typeof rimOf>} rim @param {ArrayLike<number>} p particles @param {Float32Array} out p's size, only the rim is written
 * @param {Iterable<number>} pins
 */
export function softenRim(rim, p, out, pins) {
	const once = new Float32Array(p);
	const next = new Float32Array(p);
	/** @param {ArrayLike<number>} from @param {number} i @param {number[]} by @param {number} q */
	const mid = (from, i, by, q) => {
		let sum = 0;
		for (const k of by) sum += from[k * 3 + q];
		return (from[i * 3 + q] + sum / by.length) / 2;
	};
	/** @type {ArrayLike<number>} */
	let from = p;
	// a tear at a slant is a staircase two or three faces long: one round leaves its waves
	for (let round = 0; round < 4; round++) {
		for (const r of rim) for (let q = 0; q < 3; q++) once[r.at * 3 + q] = mid(from, r.at, r.by, q);
		for (const r of rim) for (let q = 0; q < 3; q++) next[r.at * 3 + q] = round % 2 ? 2 * once[r.at * 3 + q] - mid(once, r.at, r.by, q) : mid(once, r.at, r.by, q);
		for (const i of pins) for (let q = 0; q < 3; q++) next[i * 3 + q] = p[i * 3 + q];
		once.set(next);
		from = once.slice();
	}
	for (const r of rim) for (let q = 0; q < 3; q++) out[r.at * 3 + q] = next[r.at * 3 + q];
	for (const i of pins) for (let q = 0; q < 3; q++) out[i * 3 + q] = p[i * 3 + q];
	return out;
}

/**
 * Loose cloth crumples tighter than its triangles can follow, and shows as bent card. Where a particle sticks out of its
 * neighbours by much of a cell it is drawn nearer to them: gentle folds stay as they are, a crease gets a round back.
 * @param {Float32Array} p particles, changed in place @param {ArrayLike<number>} tris @param {Iterable<number>} keep these stay (the rim, the pins)
 */
export function roundCrumples(p, tris, keep) {
	const n = p.length / 3;
	const sum = new Float32Array(n * 5); // xyz, length, how many
	for (let c = 0; c < tris.length; c++) {
		const [a, b] = [tris[c], tris[c % 3 === 2 ? c - 2 : c + 1]];
		const l = Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
		for (const [i, k] of [[a, b], [b, a]]) {
			for (let q = 0; q < 3; q++) sum[i * 5 + q] += p[k * 3 + q];
			sum[i * 5 + 3] += l;
			sum[i * 5 + 4]++;
		}
	}
	for (const i of keep) sum[i * 5 + 4] = 0;
	for (let i = 0; i < n; i++) {
		const many = sum[i * 5 + 4];
		if (!many) continue;
		const d = [0, 1, 2].map((q) => sum[i * 5 + q] / many - p[i * 3 + q]);
		const bend = Math.hypot(d[0], d[1], d[2]) / (sum[i * 5 + 3] / many || 1);
		const w = Math.min(1, Math.max(0, (bend - 0.2) / 0.35)) * 0.75;
		if (w) for (let q = 0; q < 3; q++) p[i * 3 + q] += d[q] * w;
	}
	return p;
}

/**
 * What stays the same until the next rip: which drawn vertex sits where, the uvs and the index.
 * @param {{triangles: Uint32Array, torn: Uint32Array, particles?: ArrayLike<number>}} s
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
	/** 1 on a torn edge, -1 on a thread, 0 elsewhere: where the weave comes apart (clothLook.js) @type {number[]} */
	const loose = [];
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
	/** @param {number} a @param {number} b @param {number} c @param {number} e @param {number[]} at @param {boolean} rim */
	const vertex = (a, b, c, e, at, rim) => {
		const key = Math.min(a, b) + '_' + Math.max(a, b) + '_' + Math.round(at[0] * 1e4) + '_' + Math.round(at[1] * 1e4);
		let v = seen.get(key);
		if (v === undefined) {
			v = eat.length;
			seen.set(key, v);
			spot.push(a, b, c);
			eat.push(e);
			loose.push(rim ? 1 : 0);
			uv.push(at[0], at[1]);
		}
		return v;
	};
	/** @type {{a: number, b: number, c: number, uv: number[]}[]} */
	const edges = [];
	/** the drawn sides that lie on the tear, two vertices each @type {number[]} */
	const sides = [];
	const rag = EATEN * (0.35 + 0.65 * o.fray) * (o.smooth ? 0.15 : 1); // where the weave itself comes apart (clothLook.js) more of it is one bite a cell, a regular wave
	for (let t = 0; t < s.triangles.length; t += 3) {
		const p = [s.triangles[t], s.triangles[t + 1], s.triangles[t + 2]];
		const w = [uvAt(t), uvAt(t + 1), uvAt(t + 2)];
		const corner = p.map((q, k) => vertex(q, q, bite.get(q) ?? q, bite.has(q) ? rag * 0.6 * dice(q, 1) : 0, w[k], bite.has(q)));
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
			return vertex(q, r, p[(k + 2) % 3], open[k] ? rag * dice(q * 31 + r, 2) : 0, [(w[k][0] + w[(k + 1) % 3][0]) / 2, (w[k][1] + w[(k + 1) % 3][1]) / 2], open[k]);
		});
		open.forEach((is, k) => {
			if (is) for (const [a, b] of [[corner[k], half[k]], [half[k], corner[(k + 1) % 3]]]) sides.push(Math.min(a, b), Math.max(a, b));
		});
		index.push(corner[0], half[0], half[2], half[0], corner[1], half[1], half[2], half[1], corner[2], half[0], half[1], half[2]);
	}
	/** in tufts, by where on the cloth it is: some places frayed, some torn clean @param {number} i particle */
	const tuft = (i) => {
		if (!s.particles) return 0.5;
		const [x, y, z] = [s.particles[i * 3], s.particles[i * 3 + 1], s.particles[i * 3 + 2]];
		return 0.5 + 0.25 * Math.sin(x * 17.3 + y * 9.1 + z * 13.7) + 0.25 * Math.sin(y * 23.9 - x * 11.3 + z * 7.9 + 1.7);
	};
	const count = eat.length;
	/** how far a torn edge rolls out of its sheet, and which way: metres, by where it is @type {Float32Array} */
	const curl = new Float32Array(count);
	if (o.smooth)
		for (let v = 0; v < count; v++) {
			if (loose[v] <= 0) continue;
			const w = 2 * tuft(spot[v * 3]) - 1;
			curl[v] = 0.006 * Math.sign(w) * Math.sqrt(Math.abs(w)) * (0.5 + 0.5 * dice(spot[v * 3], 9));
		}
	// ---- threads: a limp, curling ribbon each, that thins to nothing
	const per = o.threads > 0 && edges.length ? Math.min(5, o.threads / edges.length) * Math.min(1, o.fray * 1.6) : 0;
	/** @type {number[]} */
	const thread = [];
	/** @type {number[]} */
	const how = [];
	edges.forEach((e, i) => {
		// real cloth keeps a plain rough line for most of a tear; its threads hang together in clumps, with a stray one between
		const worn = per * 3 * Math.max(0, tuft(e.a) - 0.5);
		const clump = dice(i, 3) < worn / CLUMP;
		// between the clumps a short one or two all along
		const many = clump ? Math.round(CLUMP * (0.7 + 0.6 * dice(i, 5))) : Math.floor(per * 0.55 * dice(i, 6) + dice(i, 7) * 0.9);
		const mid = 0.3 + 0.4 * dice(e.b * 5 + e.a, 20);
		const [lean, bend, size] = [(dice(e.a, 30) - 0.5) * 2.6, dice(e.b * 7 + e.a, 40), dice(e.a * 13 + e.b, 10)];
		for (let k = 0; k < many; k++) {
			const r = dice(e.a * 13 + e.b, 11 + k);
			// those of one clump are about as long as each other and bend the same way
			const long = (clump ? 0.018 + 0.05 * size ** 2 : 0.008 + 0.05 * size ** 4) * (0.25 + 1.1 * r * r) * (0.4 + o.fray * 1.2);
			thread.push(e.a, e.b, e.c);
			how.push(clump ? mid + (dice(e.b, 50 + k) - 0.5) * 0.95 : mid, long, lean + (dice(e.a, 70 + k) - 0.5) * 0.9, Math.min(0.999, bend * 0.8 + 0.2 * dice(e.b, 90 + k)));
			const v = count + (thread.length / 3 - 1) * THREAD_VERTS;
			// facing the way its sheet faces, so the light finds the same side of both
			for (let j = 0; j < JOINTS - 1; j++) index.push(v + j * 2, v + j * 2 + 2, v + j * 2 + 1, v + j * 2 + 1, v + j * 2 + 2, v + j * 2 + 3);
			index.push(v + JOINTS * 2 - 2, v + JOINTS * 2, v + JOINTS * 2 - 1);
			for (let q = 0; q < THREAD_VERTS; q++) uv.push(e.uv[0], e.uv[1]), loose.push(-1);
		}
	});
	const frayed = new Float32Array(count);
	for (let v = 0; v < count; v++) frayed[v] = (tuft(spot[v * 3]) + tuft(spot[v * 3 + 1])) / 2;
	return {
		count,
		/** 0..1, how frayed each vertex's place is: the shader keeps a clean edge where no threads hang */
		frayed,
		/** the sides on the tear, as low * count + high (smooth sheets only) */
		open: new Set(sides.flatMap((v, i) => (i % 2 ? [] : [v * count + sides[i + 1]]))),
		verts: count + (thread.length / 3) * THREAD_VERTS,
		spot: new Uint32Array(spot),
		eat: new Float32Array(eat),
		thread: new Uint32Array(thread),
		how: new Float32Array(how),
		uv: new Float32Array(uv),
		loose: new Float32Array(loose),
		curl,
		index: new Uint32Array(index)
	};
}

/**
 * How near each drawn vertex is to the tear as it is DRAWN: 1 on it, 0 from `wide` on, -1 on a thread. Counted in faces it
 * would jump: the tear runs along the faces in steps, and those steps are drawn straight (softenRim).
 * @param {ReturnType<typeof tornPlan>} plan @param {{triangles: Uint32Array, torn: Uint32Array, particles: ArrayLike<number>}} s
 * @param {any[]} rim rimOf the sheet @param {Iterable<number>} pins @param {number[]} scale @param {number} wide metres
 */
export function nearTear(plan, s, rim, pins, scale, wide) {
	const flat = Float32Array.from(s.particles, (x, i) => x * scale[i % 3]);
	const at = new Float32Array(plan.verts * 3);
	writeTorn({ ...plan, thread: new Uint32Array(0), curl: new Float32Array(plan.count) }, softenRim(rim, flat, flat.slice(), pins), new Float32Array(flat.length), at, new Float32Array(plan.verts * 3));
	const out = plan.loose.slice();
	const box = (/** @type {number} */ x) => Math.floor(x / wide);
	/** the pieces of the tear by where they are @type {Map<string, number[]>} */
	const near = new Map();
	for (let i = 0; i < plan.index.length; i += 3)
		for (let k = 0; k < 3; k++) {
			const [a, b] = [plan.index[i + k], plan.index[i + ((k + 1) % 3)]];
			if (a >= plan.count || b >= plan.count || !plan.open.has(Math.min(a, b) * plan.count + Math.max(a, b))) continue;
			const lo = [0, 1, 2].map((q) => box(Math.min(at[a * 3 + q], at[b * 3 + q]) - wide));
			const hi = [0, 1, 2].map((q) => box(Math.max(at[a * 3 + q], at[b * 3 + q]) + wide));
			for (let x = lo[0]; x <= hi[0]; x++)
				for (let y = lo[1]; y <= hi[1]; y++)
					for (let z = lo[2]; z <= hi[2]; z++) {
						const key = x + '_' + y + '_' + z;
						const list = near.get(key);
						if (list) list.push(a, b);
						else near.set(key, [a, b]);
					}
		}
	for (let v = 0; v < plan.count; v++) {
		const [x, y, z] = [at[v * 3], at[v * 3 + 1], at[v * 3 + 2]];
		const list = near.get(box(x) + '_' + box(y) + '_' + box(z)) ?? [];
		let best = wide * wide;
		for (let i = 0; i < list.length; i += 2) {
			const [a, b] = [list[i] * 3, list[i + 1] * 3];
			const [dx, dy, dz] = [at[b] - at[a], at[b + 1] - at[a + 1], at[b + 2] - at[a + 2]];
			const t = Math.min(1, Math.max(0, ((x - at[a]) * dx + (y - at[a + 1]) * dy + (z - at[a + 2]) * dz) / (dx * dx + dy * dy + dz * dz || 1)));
			best = Math.min(best, (at[a] + dx * t - x) ** 2 + (at[a + 1] + dy * t - y) ** 2 + (at[a + 2] + dz * t - z) ** 2);
		}
		out[v] = 1 - Math.sqrt(best) / wide;
	}
	return out;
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
	for (let v = 0, k = 0; v < count; v++, k += 3) {
		const roll = plan.curl[v];
		if (!roll) continue;
		const [a, b, c] = [spot[k] * 3, spot[k + 1] * 3, spot[k + 2] * 3];
		const out = [0, 1, 2].map((q) => (p[a + q] + p[b + q]) / 2 - p[c + q]);
		const l = Math.hypot(out[0], out[1], out[2]) || 1;
		const lean = Math.max(-0.7, Math.min(0.7, roll * 90));
		let m = 0;
		for (let q = 0; q < 3; q++) {
			pos[k + q] += nrm[k + q] * roll;
			nrm[k + q] -= (out[q] / l) * lean;
			m += nrm[k + q] ** 2;
		}
		m = Math.sqrt(m) || 1;
		for (let q = 0; q < 3; q++) nrm[k + q] /= m;
	}
	for (let i = 0, k = count * 3; i < thread.length / 3; i++, k += THREAD_VERTS * 3) {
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
		const half = 0.0009 + thick * 0.0006;
		// long ones are limp and hang; short ones stand out from the weave
		// it starts well inside the cloth: the edge over it is eaten away unevenly (clothLook.js)
		const root0 = Math.min(ol * 0.75, 0.03);
		const limp = Math.min(1, long / 0.016);
		const coil = long * (0.14 + 0.16 * thick);
		const turns = (1 + 2 * thick) * (lean < 0 ? -1 : 1);
		// one that hangs back past its edge would show the light its other side: its two rims change places
		const [N, U, O] = [[0, 1, 2].map((q) => nr[a + q]), along.map((x) => x / wide), out.map((x) => x / ol)];
		const way = [0, 1, 2].map((q) => O[q] * (1 - limp * 0.55) + U[q] * lean * 0.45 - (q === 1 ? limp * 0.85 : 0));
		const turn = (/** @type {number[]} */ d) => N[0] * (U[1] * d[2] - U[2] * d[1]) + N[1] * (U[2] * d[0] - U[0] * d[2]) + N[2] * (U[0] * d[1] - U[1] * d[0]);
		const flip = turn(way) * turn(O) < 0 ? -1 : 1;
		for (let j = 0; j <= JOINTS; j++) {
			const w = j / JOINTS;
			const go = j ? w * (1 - limp * 0.55 * w) : 0;
			const sink = limp * w * w * 0.85;
			const swing = lean * 0.45 * w;
			const [ca, sa] = [(Math.cos(turns * w + thick * 6) - Math.cos(thick * 6)) * coil, (Math.sin(turns * w + thick * 6) - Math.sin(thick * 6)) * coil];
			const v = k + Math.min(j * 6, (THREAD_VERTS - 1) * 3);
			for (let q = 0; q < 3; q++) {
				const u = along[q] / wide;
				const o = out[q] / ol;
				const n = nr[a + q];
				const at = root[q] + (j ? o * go * long : -o * root0) + u * (swing * long + ca) + n * sa - (q === 1 ? sink * long : 0);
				if (j === JOINTS) pos[v + q] = at;
				else {
					const side = u * half * (1 - w * 0.5) * (j ? flip : 1);
					pos[v + q] = at - side;
					pos[v + 3 + q] = at + side;
				}
			}
		}
		for (let v = 0; v < THREAD_VERTS; v++) for (let q = 0; q < 3; q++) nrm[k + v * 3 + q] = nr[a + q];
	}
}
