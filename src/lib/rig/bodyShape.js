// WHAT THE SHAPE OF AN ANIMAL SAYS (a LEAF: no three, runs in the weights worker): which way it is its own mirror image, its back
// and belly line, its feet, and each leg followed upwards. guessPoints.js puts the joints from this.

/** @typedef {{ mid: number, lo: number, hi: number, out: number, n: number }} Slice one height of a leg: its middle, back and front edge, how far out */
const CELLS = 120;

/** points all over the skin, one a cell @param {{positions: ArrayLike<number>, index?: ArrayLike<number> | null}[]} parts */
export function skinPoints(parts) {
	const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
	for (const p of parts) for (let i = 0; i < p.positions.length; i++) { const v = p.positions[i], k = i % 3; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
	const long = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), cell = long / CELLS || 1, seen = new Set(), P = /** @type {number[][]} */ ([]);
	const put = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z) => { const k = Math.floor((x - lo[0]) / cell) * 1e6 + Math.floor((y - lo[1]) / cell) * 1e3 + Math.floor((z - lo[2]) / cell); if (seen.has(k)) return; seen.add(k); P.push([x, y, z]); };
	for (const { positions: V, index } of parts) {
		const n = index?.length ?? V.length / 3;
		for (let t = 0; t + 2 < n; t += 3) {
			const [a, b, c] = [0, 1, 2].map((e) => (index ? index[t + e] : t + e) * 3), long1 = Math.max(...[[a, b], [b, c], [c, a]].map(([i, j]) => Math.hypot(V[i] - V[j], V[i + 1] - V[j + 1], V[i + 2] - V[j + 2])));
			const m = Math.min(200, Math.max(1, Math.ceil(long1 / cell * 1.5)));
			for (let i = 0; i <= m; i++) for (let j = 0; i + j <= m; j++) { const u = i / m, v = j / m, w = 1 - u - v; put(V[a] * w + V[b] * u + V[c] * v, V[a + 1] * w + V[b + 1] * u + V[c + 1] * v, V[a + 2] * w + V[b + 2] * u + V[c + 2] * v); }
		}
	}
	return { P, cell, lo, hi, long };
}

/** the level way in which the body is its own mirror image: {side, mid, same} @param {number[][]} P @param {number} cell */
export function mirrorOf(P, cell) {
	const step = cell * 2, some = P.length > 6000 ? P.filter((_, i) => i % Math.ceil(P.length / 6000) === 0) : P;
	/** @param {number} turn degrees */
	const score = (turn) => {
		const s = [Math.cos((turn * Math.PI) / 180), 0, Math.sin((turn * Math.PI) / 180)], o = P.map((p) => p[0] * s[0] + p[2] * s[2]);
		let l = Infinity, h = -Infinity;
		for (const v of o) { if (v < l) l = v; if (v > h) h = v; }
		const full = new Set(P.map((p, i) => Math.round((p[0] * s[2] - p[2] * s[0]) / step) * 1e6 + Math.round(p[1] / step) * 1e3 + Math.round((o[i] - l) / step)));
		let best = { side: s, mid: (l + h) / 2, same: -1 };
		for (const off of [0, -1, 1, -2, 2]) {
			const mid = (l + h) / 2 + (off * step) / 2;
			let hit = 0;
			for (const p of some) { const q = 2 * mid - (p[0] * s[0] + p[2] * s[2]), k = Math.round((p[0] * s[2] - p[2] * s[0]) / step) * 1e6 + Math.round(p[1] / step) * 1e3, r = Math.round((q - l) / step); if (full.has(k + r) || full.has(k + r - 1) || full.has(k + r + 1)) hit++; }
			if (hit / some.length > best.same + 1e-9) best = { side: s, mid, same: hit / some.length };
		}
		return best;
	};
	let top = score(0), at = 0;
	for (let t = 15; t < 180; t += 15) { const r = score(t); if (r.same > top.same + (t === 90 ? 0 : 0.03)) { top = r; at = t; } }
	for (const d of [-10, -5, 5, 10]) { const r = score(at + d); if (r.same > top.same + 0.03) top = r; }
	return top;
}

/**
 * The body in its own frame: a = along, y = above the ground, o = out from the middle. a grows towards one end, which end is the head is not known yet.
 * @param {{positions: ArrayLike<number>, index?: ArrayLike<number> | null}[]} parts
 */
export function shapeOf(parts) {
	const { P, cell, lo } = skinPoints(parts), m = mirrorOf(P, cell), s = m.side, f = [s[2], 0, -s[0]];
	const B = P.map((p) => ({ a: p[0] * f[0] + p[2] * f[2], y: p[1] - lo[1], o: p[0] * s[0] + p[2] * s[2] - m.mid }));
	let a0 = Infinity, a1 = -Infinity, tall = 0;
	for (const b of B) { a0 = Math.min(a0, b.a); a1 = Math.max(a1, b.a); tall = Math.max(tall, b.y); }
	// the line of the back and of the belly, read in the middle plane where no leg is
	const n = Math.ceil((a1 - a0) / cell) + 1, back = new Float64Array(n).fill(NaN), belly = new Float64Array(n).fill(NaN);
	for (const b of B) if (Math.abs(b.o) < cell * 1.5) { const i = Math.floor((b.a - a0) / cell); if (!(back[i] >= b.y)) back[i] = b.y; if (!(belly[i] <= b.y)) belly[i] = b.y; }
	const read = (/** @type {Float64Array} */ L) => (/** @type {number} */ a) => { const i = Math.round((a - a0) / cell - 0.5); for (let d = 0; d < 6; d++) for (const k of [i - d, i + d]) if (L[k] === L[k] && L[k] !== undefined) return L[k]; return NaN; };
	return { B, cell, a0, a1, tall, ground: lo[1], side: s, along: f, mid: m.mid, same: m.same, back: read(back), belly: read(belly) };
}

/** the feet of one side: groups along the body of what stands on the ground @param {ReturnType<typeof shapeOf>} S @param {number} sign which side */
export function feetOf(S, sign) {
	let low = S.B.filter((b) => b.o * sign > S.cell * 0.5 && b.y < Math.max(S.cell * 2, S.tall * 0.03)).sort((x, y) => x.a - y.a);
	const widest = low.reduce((m, b) => Math.max(m, b.o * sign), 0);
	low = low.filter((b) => b.o * sign > widest * 0.4); // a tail or a belly on the ground lies in the middle
	/** @type {{a0: number, a1: number, out: number, n: number}[]} */
	const out = [];
	let run = /** @type {typeof low} */ ([]);
	const end = () => { if (run.length > 2) out.push({ a0: run[0].a, a1: run[run.length - 1].a, out: run.reduce((x, b) => x + b.o * sign, 0) / run.length, n: run.length }); run = []; };
	for (const b of low) { if (run.length && b.a - run[run.length - 1].a > S.cell * 3) end(); run.push(b); }
	end();
	return out;
}

/** a leg followed up from its foot, a slice a cell @param {ReturnType<typeof shapeOf>} S @param {{a0: number, a1: number, out: number}} foot @param {number} sign @param {number} upTo */
export function legUp(S, foot, sign, upTo) {
	const rows = /** @type {typeof S.B[]} */ ([]);
	for (const b of S.B) if (b.o * sign > 0) (rows[Math.floor(b.y / S.cell)] ??= []).push(b);
	const out = /** @type {Slice[]} */ ([]);
	let mid = (foot.a0 + foot.a1) / 2, wide = foot.a1 - foot.a0;
	for (let i = 0; i * S.cell < upTo; i++) {
		const row = (rows[i] ?? []).slice().sort((x, y) => x.a - y.a);
		// the run of points nearest to where the slice below was
		let best = null, gap = Infinity;
		for (let k = 0; k < row.length; ) { let e = k; while (e + 1 < row.length && row[e + 1].a - row[e].a < S.cell * 2.5) e++; const g = Math.max(row[k].a - mid, mid - row[e].a, 0); if (g < gap && e - k > 1) { gap = g; best = [k, e]; } k = e + 1; }
		if (!best || gap > Math.max(wide, S.cell * 3)) { out.push(out[out.length - 1] ?? { mid, lo: foot.a0, hi: foot.a1, out: foot.out, n: 0 }); continue; }
		const run = row.slice(best[0], best[1] + 1), lo = run[0].a, hi = run[run.length - 1].a;
		mid = (lo + hi) / 2;
		wide = hi - lo;
		out.push({ mid, lo, hi, out: run.reduce((x, b) => x + b.o * sign, 0) / run.length, n: run.length });
	}
	return out;
}
