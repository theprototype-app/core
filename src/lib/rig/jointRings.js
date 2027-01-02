// MORE EDGES WHERE A LEG BENDS (a LEAF: no three, runs in the weights worker). A coarse leg has one ring of points at the elbow, or none:
// whatever the weights are, its long triangles fold through each other there. So before the weights are made, edges near the joints that get
// a helper are cut in half, but only those that are long for the leg's thickness: a finer model is left as it is. A new point lies on
// the curve the surface has there (as in a PN triangle), so a round leg gets rounder; at a hard edge it lies in the middle.
const sub = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (/** @type {number[]} */ a) => Math.hypot(a[0], a[1], a[2]);

/** an edge that runs further than this along the leg, in thicknesses (radius) of the leg, is cut */
const STEP = 0.9;
/** how far from the joint, in thicknesses */
const REACH = 2.6;
/** the most rounds: each halves what is still too long */
const ROUNDS = 2;
/** corners whose own direction is further than this from the surface's (cosine) stand at a hard edge */
const HARD = 0.8;

/**
 * @param {{index: ArrayLike<number> | null, attributes: Record<string, {array: ArrayLike<number>, size: number}>}[]} parts
 * @param {{parent: number, head: number[], tail: number[]}[]} bones @param {number[]} joints bones whose head is such a joint
 * @returns {{parts: any[], added: number}} the same parts where nothing was cut
 */
export function jointRings(parts, bones, joints) {
	const at = (/** @type {any} */ p, /** @type {number} */ v) => { const P = p.attributes.position.array; return [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]; };
	const limbs = [...new Set(joints.flatMap((j) => [bones[j].parent, j]))].filter((j) => j >= 0), seg = limbs.map((j) => { const d = sub(bones[j].tail, bones[j].head); return { j, h: bones[j].head, d, l2: dot(d, d) || 1e-12 }; });
	const off = (/** @type {number[]} */ q, /** @type {any} */ s) => { const a = sub(q, s.h), t = Math.max(0, Math.min(1, dot(a, s.d) / s.l2)); return len([a[0] - s.d[0] * t, a[1] - s.d[1] * t, a[2] - s.d[2] * t]); };
	// how thick the leg is at each joint: the middle distance of the skin whose nearest leg bone is one of the two that meet there, looked at near it
	const near = joints.map(() => /** @type {number[]} */ ([]));
	const round2 = joints.map((j) => { const h = bones[j].head, r = len(sub(bones[j].tail, h)) * 0.7; return { h, r2: r * r }; });
	for (const p of parts) { const P = p.attributes.position.array; for (let v = 0; v < P.length / 3; v++) {
		const X = P[v * 3], Y = P[v * 3 + 1], Z = P[v * 3 + 2];
		if (!round2.some(({ h, r2 }) => (X - h[0]) ** 2 + (Y - h[1]) ** 2 + (Z - h[2]) ** 2 < r2)) continue;
		const q = [X, Y, Z]; let b = seg[0], bd = Infinity;
		for (const s of seg) { const d = off(q, s); if (d < bd) { bd = d; b = s; } }
		joints.forEach((j, k) => { if ((b.j === j || b.j === bones[j].parent) && (X - round2[k].h[0]) ** 2 + (Y - round2[k].h[1]) ** 2 + (Z - round2[k].h[2]) ** 2 < round2[k].r2) near[k].push(bd); });
	} }
	const places = joints.map((j, k) => { const l = near[k].sort((x, y) => x - y), up = bones[j].parent, u = sub(bones[up].head, bones[j].head), w = sub(bones[j].tail, bones[j].head); return { h: bones[j].head, r: l.length > 5 ? l[l.length >> 1] : 0, dirs: [u.map((x) => x / (len(u) || 1)), w.map((x) => x / (len(w) || 1))] }; }).filter((p) => p.r > 0);
	const key = (/** @type {number[]} */ q) => q.map((x) => Math.round(x * grain)).join(), size = Math.max(...bones.map((b) => len(b.head))) || 1, grain = 1e5 / size;
	let added = 0, now = parts;
	for (let round = 0; round < ROUNDS; round++) {
		/** @type {Map<string, number[]>} */
		const N = new Map(), hard = new Set();
		const { need, far, some } = longEdges(now, places, key);
		if (!need.size) break;
		const tris = (/** @type {any} */ p) => p.index ?? Uint32Array.from({ length: p.attributes.position.array.length / 3 }, (_, i) => i);
		// the points of a cut edge, in every part (a seam's other side may lie in another)
		const marks = now.map((p) => { const P = p.attributes.position.array, o = new Uint8Array(P.length / 3); for (let v = 0; v < o.length; v++) if (places.some((q) => (P[v * 3] - q.h[0]) ** 2 + (P[v * 3 + 1] - q.h[1]) ** 2 + (P[v * 3 + 2] - q.h[2]) ** 2 <= far) && need.has(key(at(p, v)))) o[v] = 1; return o; });
		now.forEach((p, i) => { const T = tris(p), M = marks[i]; for (let t = 0; t < T.length; t += 3) { if (!M[T[t]] && !M[T[t + 1]] && !M[T[t + 2]]) continue; const q = [0, 1, 2].map((e) => at(p, T[t + e])), u = sub(q[1], q[0]), w = sub(q[2], q[0]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; q.forEach((c, x) => { if (!M[T[t + x]]) return; const k = key(c), m = N.get(k); if (m) for (let e = 0; e < 3; e++) m[e] += n[e]; else N.set(k, [...n]); }); } });
		for (const n of N.values()) { const l = len(n) || 1; for (let e = 0; e < 3; e++) n[e] /= l; }
		now.forEach((p, i) => { const A = p.attributes.normal?.array, M = marks[i]; if (A) for (let v = 0; v < A.length / 3; v++) { if (!M[v]) continue; const k = key(at(p, v)), n = N.get(k); if (n && dot(n, [A[v * 3], A[v * 3 + 1], A[v * 3 + 2]]) < HARD) hard.add(k); } });
		/** the new place on an edge, null = it stays whole; asked by place, so both sides of a seam are cut alike @param {number[]} a @param {number[]} b */
		const cutAt = (a, b) => {
			const d = sub(b, a), m = a.map((x, e) => (x + b[e]) / 2), p = places.find((q) => len(sub(m, q.h)) < q.r * REACH + 1e-9 && Math.max(...q.dirs.map((u) => Math.abs(dot(d, u)))) > q.r * STEP);
			if (!p) return null;
			const ka = key(a), kb = key(b);
			if (hard.has(ka) || hard.has(kb)) return m;
			const na = N.get(ka) ?? [0, 0, 0], nb = N.get(kb) ?? [0, 0, 0], x = dot(d, na), y = -dot(d, nb);
			return m.map((v, e) => v - (x * na[e] + y * nb[e]) / 8);
		};
		let cut = 0;
		now = now.map((p, pi) => {
			if (!some[pi]) return p;
			const T = tris(p), out = /** @type {number[]} */ ([]), n0 = p.attributes.position.array.length / 3, more = /** @type {{a: number, b: number, q: number[]}[]} */ ([]), made = new Map();
			const mid = (/** @type {number} */ i, /** @type {number} */ j) => { const k = i < j ? i * n0 + j : j * n0 + i; let v = made.get(k); if (v === undefined) { const [a, b] = i < j ? [i, j] : [j, i], pa = at(p, a), pb = at(p, b), q = key(pa) < key(pb) ? cutAt(pa, pb) : cutAt(pb, pa); v = q ? n0 + more.push({ a, b, q }) - 1 : -1; made.set(k, v); } return v; };
			for (let t = 0; t < T.length; t += 3) {
				let c = [T[t], T[t + 1], T[t + 2]], m = [mid(c[0], c[1]), mid(c[1], c[2]), mid(c[2], c[0])];
				const k = m.filter((v) => v >= 0).length;
				if (!k) { out.push(...c); continue; }
				if (k === 3) { out.push(c[0], m[0], m[2], m[0], c[1], m[1], m[2], m[1], c[2], m[0], m[1], m[2]); continue; }
				const turn = () => { c = [c[1], c[2], c[0]]; m = [m[1], m[2], m[0]]; };
				if (k === 1) { while (m[0] < 0) turn(); out.push(c[0], m[0], c[2], m[0], c[1], c[2]); }
				else { while (m[2] >= 0) turn(); out.push(m[0], c[1], m[1], c[0], m[0], m[1], c[0], m[1], c[2]); }
			}
			if (!more.length) return p;
			cut += more.length;
			const attributes = Object.fromEntries(Object.entries(p.attributes).map(([name, { array, size: s, ...rest }]) => {
				const o = new Float32Array((n0 + more.length) * s); o.set(array);
				more.forEach(({ a, b, q }, i) => { for (let e = 0; e < s; e++) o[(n0 + i) * s + e] = name === 'position' ? q[e] : (array[a * s + e] + array[b * s + e]) / 2; if (name === 'normal') { const w = (n0 + i) * 3, l = Math.hypot(o[w], o[w + 1], o[w + 2]) || 1; for (let e = 0; e < 3; e++) o[w + e] /= l; } });
				return [name, { array: o, size: s, ...rest }];
			}));
			return { ...p, index: Uint32Array.from(out), attributes };
		});
		if (!cut) break;
		added += cut;
	}
	return { parts: now, added };
}

/**
 * The edges that are long for the leg and near a joint: the points they end in, by place, how far those lie from the joint (squared), and which parts have one.
 * @param {any[]} parts @param {{h: number[], r: number, dirs: number[][]}[]} places @param {(q: number[]) => string} key
 */
function longEdges(parts, places, key) {
	const need = new Set(), F = places.map((q) => [...q.h, (q.r * REACH + 1e-9) ** 2, q.r * STEP, ...q.dirs[0], ...q.dirs[1]]);
	let far = 0;
	const some = parts.map((p) => {
		const P = p.attributes.position.array, T = p.index, n = T ? T.length : P.length / 3; let any = false;
		for (let t = 0; t < n; t++) {
			const a = (T ? T[t] : t) * 3, e = t % 3 === 2 ? t - 2 : t + 1, b = (T ? T[e] : e) * 3, dx = P[b] - P[a], dy = P[b + 1] - P[a + 1], dz = P[b + 2] - P[a + 2], x = (P[a] + P[b]) / 2, y = (P[a + 1] + P[b + 1]) / 2, z = (P[a + 2] + P[b + 2]) / 2;
			for (const f of F) {
				if ((x - f[0]) ** 2 + (y - f[1]) ** 2 + (z - f[2]) ** 2 >= f[3] || Math.max(Math.abs(dx * f[5] + dy * f[6] + dz * f[7]), Math.abs(dx * f[8] + dy * f[9] + dz * f[10])) <= f[4]) continue;
				any = true;
				for (const v of [a, b]) { need.add(key([P[v], P[v + 1], P[v + 2]])); far = Math.max(far, (P[v] - f[0]) ** 2 + (P[v + 1] - f[1]) ** 2 + (P[v + 2] - f[2]) ** 2); }
				break;
			}
		}
		return any;
	});
	return { need, far: far * 1.0001, some };
}
