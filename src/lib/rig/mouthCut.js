// @ts-nocheck
// A2 (prototype) - OPEN THE MOUTH OF A CLOSED SKIN (a LEAF: no three). A body made as one blended surface has no slit
// between its lips, so a jaw bone can only stretch it. This cuts the surface along the mouth line, from one corner round
// the front to the other, and lines the inside, so the jaw opens and nothing shows through.

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * @param {{index: ArrayLike<number> | null, attributes: Record<string, {array: Float32Array, size: number}>}[]} parts `position` in attributes
 * @param {{corner: number[], lip: number[], side: number[], size: number}} m corner and lip on the middle plane, side = the animal's right
 * @returns {{parts: any[], lining: {positions: Float32Array, index: Uint32Array} | null, cut: number, down: number[]}}
 */
export function cutMouth(parts, m) {
	const along = norm(sub(m.lip, m.corner)), c0 = cross(m.side, along), down = norm(c0[1] < 0 ? c0 : c0.map((v) => -v));
	const reach = Math.hypot(...sub(m.lip, m.corner)), gap = m.size * 1.2e-4, mid = dot(m.corner, m.side);
	/** every open cut point, by place: the chain round the lips @type {Map<string, {p: number[], x: number, to: Set<string>}>} */
	const chain = new Map();
	let cut = 0;
	const out = parts.map((part) => {
		const P = part.attributes.position.array, n = P.length / 3, T = part.index ?? Uint32Array.from({ length: n }, (_, i) => i);
		const at = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
		const h = new Float32Array(n), x = new Float32Array(n);
		for (let i = 0; i < n; i++) { const q = sub(at(i), m.corner); h[i] = dot(q, down); x[i] = dot(q, along); if (Math.abs(h[i]) < gap) h[i] = h[i] < 0 ? -gap : gap; }
		const inMouth = (a, b, c) => Math.max(x[a], x[b], x[c]) > 0 && Math.min(x[a], x[b], x[c]) < reach * 2.2 && !(h[a] > 0 === h[b] > 0 && h[b] > 0 === h[c] > 0);
		const grown = Object.fromEntries(Object.entries(part.attributes).map(([k, a]) => [k, { size: a.size, extra: /** @type {number[]} */ ([]) }]));
		let count = n;
		const points = new Map(), idx = [];
		const place = (q) => q.map((v) => Math.round(v / (m.size * 1e-5))).join();
		const split = (a, b) => {
			const key = a < b ? a + ',' + b : b + ',' + a;
			let e = points.get(key);
			if (e) return e;
			if (a > b) [a, b] = [b, a];
			const t = h[a] / (h[a] - h[b]), X = x[a] + (x[b] - x[a]) * t, open = X > 0;
			const add = (/** @type {number} */ push) => {
				for (const [k, g] of Object.entries(grown)) { const A = part.attributes[k].array, s = g.size; for (let j = 0; j < s; j++) g.extra.push(A[a * s + j] + (A[b * s + j] - A[a * s + j]) * t + (k === 'position' ? down[j] * push : 0)); }
				return count++;
			};
			const q = at(a).map((v, j) => v + (at(b)[j] - v) * t), id = place(q);
			if (!chain.has(id)) chain.set(id, { p: q, x: X, to: new Set() });
			e = open ? { up: add(-gap), dn: add(gap), id } : (() => { const i = add(0); return { up: i, dn: i, id }; })();
			points.set(key, e);
			return e;
		};
		for (let t = 0; t < T.length; t += 3) {
			const v = [T[t], T[t + 1], T[t + 2]];
			if (!inMouth(v[0], v[1], v[2])) { idx.push(...v); continue; }
			cut++;
			const k = v.findIndex((_, i) => h[v[i]] > 0 !== h[v[(i + 1) % 3]] > 0 && h[v[i]] > 0 !== h[v[(i + 2) % 3]] > 0), [a, b, c] = [v[k], v[(k + 1) % 3], v[(k + 2) % 3]];
			const ab = split(a, b), ac = split(a, c), one = h[a] > 0 ? 'dn' : 'up', two = h[a] > 0 ? 'up' : 'dn';
			idx.push(a, ab[one], ac[one], ab[two], b, c, ab[two], c, ac[two]);
			if (ab.id !== ac.id) { chain.get(ab.id).to.add(ac.id); chain.get(ac.id).to.add(ab.id); }
		}
		const attributes = Object.fromEntries(Object.entries(part.attributes).map(([k, a]) => { const A = new Float32Array(a.array.length + grown[k].extra.length); A.set(a.array); A.set(grown[k].extra, a.array.length); return [k, { array: A, size: a.size }]; }));
		return { ...part, index: Uint32Array.from(idx), attributes };
	});
	// walk the lips from one corner to the other: the longest run of cut points
	const seen = new Set();
	let best = /** @type {string[]} */ ([]), bl = 0;
	for (const [id, g] of chain) {
		if (seen.has(id)) continue;
		const all = [], go = [id];
		seen.add(id);
		while (go.length) { const q = go.pop(); all.push(q); for (const r of chain.get(q).to) if (!seen.has(r)) { seen.add(r); go.push(r); } }
		if (all.length > bl) { bl = all.length; const ends = all.filter((q) => chain.get(q).to.size === 1); const start = ends[0] ?? all.reduce((a, b) => (chain.get(b).x < chain.get(a).x ? b : a)); const run = [start], used = new Set(run); for (;;) { const nx = [...chain.get(run[run.length - 1]).to].find((q) => !used.has(q)); if (!nx) break; run.push(nx); used.add(nx); } best = run; }
	}
	if (best.length < 5) return { parts: out, lining: null, cut, down };
	const lips = best.map((q) => chain.get(q)), rows = 5, L = lips.length, pos = [], ix = [];
	const half = Math.max(...lips.map((q) => Math.abs(dot(q.p, m.side) - mid)));
	const front = Math.max(...lips.map((q) => q.x));
	for (const s of [-1, 1]) {
		const b0 = pos.length / 3;
		for (const q of lips) for (let r = 0; r < rows; r++) {
			// from the lip to the middle line, pressed up into a palate or down into a floor; flat at the corners
			const t = r / (rows - 1), w = (dot(q.p, m.side) - mid) * t, deep = Math.sin((t * Math.PI) / 2) * half * (s < 0 ? 0.3 : 0.2) * Math.max(0, Math.min(1, q.x / (reach * 0.4), (front - q.x) / (reach * 0.35))) * Math.min(1, Math.abs(dot(q.p, m.side) - mid) / (half * 0.5));
			const g = q.x > 0 ? gap : 0;
			for (let j = 0; j < 3; j++) pos.push(q.p[j] - m.side[j] * w + down[j] * s * (g + deep));
		}
		for (let i = 0; i + 1 < L; i++) for (let r = 0; r + 1 < rows; r++) { const a = b0 + i * rows + r, b = a + 1, c = a + rows, d = c + 1; ix.push(...(s < 0 ? [a, c, b, b, c, d] : [a, b, c, b, d, c])); }
	}
	return { parts: out, lining: { positions: Float32Array.from(pos), index: Uint32Array.from(ix) }, cut, down };
}
