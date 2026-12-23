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
 * @returns {{parts: any[], lining: any, cut: number, down: number[], limit: any}} `lip` on a part and on the lining: 1 = moves with the jaw, -1 = stays with the head, 0 = by place
 */
export function cutMouth(parts, m) {
	const along = norm(sub(m.lip, m.corner)), c0 = cross(m.side, along), down = norm(c0[1] < 0 ? c0 : c0.map((v) => -v));
	const reach = Math.hypot(...sub(m.lip, m.corner)), gap = m.size * 1.2e-4, mid = dot(m.corner, m.side);
	// where the lower jaw ends: along the middle line under the snout, the crease in front of the chin. The mouth line bends down
	// to it, or the jaw would carry a shelf of snout with it
	let front = Infinity, crease = 0, thick = m.size * 0.02;
	if (m.chin) {
		const x0 = dot(sub(m.chin, m.corner), along), w = reach * 0.05, deep = new Map();
		for (const part of parts) { const P = part.attributes.position.array; for (let i = 0; i < P.length; i += 3) { const p = [P[i], P[i + 1], P[i + 2]], q = sub(p, m.corner), x = dot(q, along), d = dot(q, down); if (Math.abs(dot(p, m.side) - mid) > reach * 0.15 || x < x0 - w * 4 || x > reach * 1.6 || d > reach || d < -reach) continue; const k = Math.floor((x - x0) / w); deep.set(k, Math.max(deep.get(k) ?? -reach, d)); } }
		thick = Math.max(thick, ...[-4, -3, -2, -1, 0].map((k) => deep.get(k) ?? 0));
		// past the chin's steep front the snout runs level again
		for (let k = 0; k < 20; k++) { const d = deep.get(k), e = deep.get(k + 1) ?? deep.get(k + 2); if (d === undefined || e === undefined || d > thick * 0.5 || d - e > thick * 0.12) continue; front = x0 + (k + 0.5) * w; crease = Math.max(0, d); break; }
	}
	/** how far under the straight line the mouth runs at x */
	const dip = (/** @type {number} */ x) => { if (!crease) return 0; const t = Math.max(0, Math.min(1, (x / front - 0.45) / 0.5)); return crease * t * t * (3 - 2 * t); };
	/** every open cut point, by place: the chain round the lips @type {Map<string, {p: number[], x: number, to: Set<string>}>} */
	const chain = new Map();
	let cut = 0;
	const out = parts.map((part) => {
		const P = part.attributes.position.array, n = P.length / 3, T = part.index ?? Uint32Array.from({ length: n }, (_, i) => i);
		const at = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
		const h = new Float32Array(n), x = new Float32Array(n), near = new Uint8Array(n);
		for (let i = 0; i < n; i++) { const q = sub(at(i), m.corner); x[i] = dot(q, along); const d = dot(q, down); h[i] = Math.min(d - dip(x[i]), front - x[i]); near[i] = x[i] > 0 && Math.abs(d) < thick * 1.5 ? 1 : 0; if (Math.abs(h[i]) < gap) h[i] = h[i] < 0 ? -gap : gap; }
		const inMouth = (a, b, c) => Math.max(x[a], x[b], x[c]) > 0 && Math.min(x[a], x[b], x[c]) < reach * 2.2 && !(h[a] > 0 === h[b] > 0 && h[b] > 0 === h[c] > 0);
		const sideOf = /** @type {number[]} */ (Array.from(near, (on, i) => (on ? Math.sign(h[i]) : 0)));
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
				for (const [k, g] of Object.entries(grown)) { const A = part.attributes[k].array, s = g.size; for (let j = 0; j < s; j++) g.extra.push(A[a * s + j] + (A[b * s + j] - A[a * s + j]) * t + (k === 'position' ? (turn ? -along[j] : down[j]) * push : 0)); }
				sideOf.push(Math.sign(push));
				return count++;
			};
			const turn = front - X < dot(sub(at(a), m.corner), down) * (1 - t) + dot(sub(at(b), m.corner), down) * t - dip(X);
			const q = at(a).map((v, j) => v + (at(b)[j] - v) * t), id = place(q);
			if (!chain.has(id)) chain.set(id, { p: q, x: X, turn, to: new Set() });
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
		return { ...part, index: Uint32Array.from(idx), attributes, lip: Int8Array.from(sideOf) };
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
	// what the jaw bone must add to its limits: it stops where the cut turned down
	const limit = Number.isFinite(front) ? { at: m.corner.map((v, j) => v + along[j] * front), dir: along.map((v) => -v), soft: m.size * 1e-6 } : null;
	if (best.length < 5) return { parts: out, lining: null, cut, down, limit };
	const lips = best.map((q) => chain.get(q)), rows = 7, L = lips.length, pos = [], ix = [];
	const half = lips.reduce((x, q) => Math.max(x, Math.abs(dot(q.p, m.side) - mid)), 0);
	const tip = lips.reduce((x, q) => Math.max(x, q.x), -Infinity), shade = /** @type {number[]} */ ([]), belongs = /** @type {number[]} */ ([]);
	for (const s of [-1, 1]) {
		const b0 = pos.length / 3;
		for (const q of lips) for (let r = 0; r < rows; r++) {
			// from the lip to the middle line, pressed up into a palate or down into a floor; flat at the corners
			// the first ring is the lip itself: level and dark; the hollow starts behind it
			const t = r < 2 ? r * 0.14 : 0.14 + ((r - 1) / (rows - 2)) * 0.86, w = (dot(q.p, m.side) - mid) * t, deep = Math.sin((Math.max(0, t - 0.14) / 0.86) * (Math.PI / 2)) * (s < 0 ? half * 0.4 : Math.min(half * 0.3, thick * 0.25)) * Math.max(0, Math.min(1, s < 0 ? q.x / (reach * 0.4) : (q.x / reach - 0.3) / 0.3, ((tip - q.x) / reach - (s < 0 ? 0 : 0.2)) / 0.3)) * Math.min(1, Math.abs(dot(q.p, m.side) - mid) / (half * 0.5));
			const g = q.x > 0 ? gap : 0;
			shade.push(...(r < 2 ? [0.05, 0.03, 0.028] : r < 3 ? [0.16, 0.05, 0.05] : [0.3, 0.09, 0.09]));
			for (let j = 0; j < 3; j++) pos.push(q.p[j] - m.side[j] * w + down[j] * s * deep + (q.turn ? -along[j] : down[j]) * s * g);
			belongs.push(q.x > 0 ? s : 0);
		}
		for (let i = 0; i + 1 < L; i++) for (let r = 0; r + 1 < rows; r++) { const a = b0 + i * rows + r, b = a + 1, c = a + rows, d = c + 1; ix.push(...(s < 0 ? [a, c, b, b, c, d] : [a, b, c, b, d, c])); }
	}
	// the left and the right half meet at the middle line, but their points do not: a zip of thin triangles joins them
	const left = dot(lips[0].p, m.side) > mid ? 1 : -1, turnAt = lips.findIndex((q) => (dot(q.p, m.side) - mid) * left <= 0);
	if (turnAt > 0) for (const s of [0, 1]) {
		const mids = lips.map((_, i) => (s * L + i) * rows + rows - 1), A = mids.slice(0, turnAt), Z = mids.slice(turnAt).reverse(), X = lips.map((q) => q.x), xa = X.slice(0, turnAt), xz = X.slice(turnAt).reverse();
		for (let i = 0, k = 0; i + 1 < A.length || k + 1 < Z.length; ) { const one = k + 1 >= Z.length || (i + 1 < A.length && xa[i + 1] <= xz[k + 1]); ix.push(...(s ? [A[i], Z[k], one ? A[i + 1] : Z[k + 1]] : [A[i], one ? A[i + 1] : Z[k + 1], Z[k]])); if (one) i++; else k++; }
	}
	return { parts: out, lining: { positions: Float32Array.from(pos), index: Uint32Array.from(ix), colors: Float32Array.from(shade), lip: Int8Array.from(belongs) }, cut, down, limit };
}
