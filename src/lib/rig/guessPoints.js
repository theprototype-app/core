// WHERE THE JOINTS OF A FOUR-LEGGED MODEL PROBABLY ARE, and how sure that is (a LEAF: no three; runs in the weights worker).
// bodyShape.js reads the shape; feet, nose, ears, hock and tail show in it, the other joints are put where they usually lie
// between those. Wings held open are found too: their skin is taken out, the body is read again without it, and the wing
// points are put on that skin. The person always sees the points before any bones are made.

import { shapeOf, feetOf, legUp } from './bodyShape.js';
import { FOUR_LEG_POINTS } from './fourLegs.js';

/** @typedef {'found' | 'between' | 'hidden' | 'small' | 'uneven' | 'moved'} Why */
/** @typedef {{ at: number[], sure: number, why: Why }} Guess */
/** @typedef {{ x: number, y: number, o: number, sure: number, why: Why }} Spot forward, up from the ground, out from the middle */
/** @typedef {{positions: ArrayLike<number>, index?: ArrayLike<number> | null}} Part */

/** below this a point is unsure: shown in orange, with its name */
export const UNSURE = 0.6;
/** the needed points in the order to walk through them (the tail comes after: tail0, tail1, ...) */
export const POINT_ORDER = FOUR_LEG_POINTS;

const NO_LEGS = 'I could not find four legs in this model. Points are guessed for animals that stand on four legs, apart from each other.';
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));
const mean = (/** @type {number[]} */ a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);

/** which end is the head: toes point to it, and it is mostly the higher end @param {any} S @param {any[][]} feet */
function headEnd(S, feet) {
	let toes = 0;
	for (const [i, side] of feet.entries()) for (const f of side) { const leg = legUp(S, f, i ? -1 : 1, S.tall * 0.12), up = leg[leg.length - 1]; if (up) toes += clamp(((f.a0 + f.a1) / 2 - up.mid) / (f.a1 - f.a0 || 1), -0.5, 0.5); }
	const all = feet.flat(), lo = Math.min(...all.map((f) => f.a0)), hi = Math.max(...all.map((f) => f.a1)), third = (hi - lo) / 4;
	let a = 0, b = 0;
	for (const p of S.B) { if (p.a < lo + third) a = Math.max(a, p.y); if (p.a > hi - third) b = Math.max(b, p.y); }
	const high = (b - a) / S.tall, says = toes / all.length + high;
	return { dir: says >= 0 ? 1 : -1, sure: toes * high > 0 ? 1 : clamp(Math.abs(says) * 3, 0.3, 0.8) };
}

/** how far every point of the skin is from `from`, walking over the skin, and by which way @param {{x: number, y: number, o: number}[]} B @param {number} cell @param {number[]} from */
function walkOver(B, cell, from) {
	const key = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ o) => (x + 512) * 1048576 + (y + 512) * 1024 + (o + 512), at = new Map(), G = B.map((b) => [Math.round(b.x / cell), Math.round(b.y / cell), Math.round(b.o / cell)]);
	G.forEach((g, i) => { const k = key(g[0], g[1], g[2]), l = at.get(k); if (l) l.push(i); else at.set(k, [i]); });
	const near = [];
	for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) for (let o = -2; o <= 2; o++) near.push([x, y, o]);
	const D = new Float64Array(B.length).fill(Infinity), prev = new Int32Array(B.length).fill(-1), Q = /** @type {number[][]} */ ([]);
	for (const i of from) { D[i] = 0; (Q[0] ??= []).push(i); }
	for (let q = 0; q < Q.length; q++) for (let n = 0; n < (Q[q]?.length ?? 0); n++) {
		const i = Q[q][n], b = B[i], g = G[i];
		if (Math.floor((D[i] / cell) * 2) < q) continue;
		for (const [x, y, o] of near) for (const j of at.get(key(g[0] + x, g[1] + y, g[2] + o)) ?? []) { const d = D[i] + Math.hypot(B[j].x - b.x, B[j].y - b.y, B[j].o - b.o); if (d < D[j] - 1e-12) { D[j] = d; prev[j] = i; (Q[Math.floor((d / cell) * 2)] ??= []).push(j); } }
	}
	return { D, prev };
}

/** the joints of one leg @param {any} S @param {any} foot @param {number} sign @param {number} dir @param {boolean} front @returns {Record<string, Spot>} */
function legSpots(S, foot, sign, dir, front) {
	const c = S.cell, X = (/** @type {number} */ a) => a * dir, at = (foot.a0 + foot.a1) / 2, x0 = X(at), back = S.back(at), belly = S.belly(at), leg = legUp(S, foot, sign, back);
	const fore = (/** @type {any} */ s) => (dir > 0 ? s.hi : -s.lo), row = (/** @type {number} */ y) => leg[clamp(Math.round(y / c - 0.5), 0, leg.length - 1)], thin = row(belly * 0.35), w = thin.hi - thin.lo;
	// where the leg goes into the body: the slice is suddenly as long as the trunk
	let top = leg.findIndex((s, i) => i * c > belly * 0.5 && s.hi - s.lo > Math.max(w * 5, (foot.a1 - foot.a0) * 2.2));
	if (top < 0) top = Math.round(belly / c);
	const join = top * c, hidden = join < belly * 0.75 || w > belly * 0.5, k = hidden ? 0.5 : 1, toe = Math.max(fore(leg[0]), fore(leg[1] ?? leg[0])), few = leg.slice(0, top).filter((s) => s.n < 4).length > top * 0.4;
	/** @returns {Spot} */
	const spot = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ sure, /** @type {Why} */ why, o = row(Math.min(y, join * 0.9)).out) => ({ x, y, o, sure: sure * k * (few ? 0.7 : 1), why: hidden && sure < 0.9 ? 'hidden' : few ? 'small' : why });
	const L = Math.min(belly, Math.max(join, belly * 0.8)), mid = (/** @type {number} */ y) => X(row(y).mid), pawY = L * 0.14, toeS = spot(toe - (toe - x0) * 0.15, Math.min(L * 0.04, c * 1.5), 0.95, 'found'), paw = spot(mid(pawY), pawY, 0.85, 'found');
	if (front) {
		const y = L * 0.96, e = row(L * 0.82);
		return { shoulder: spot(x0 + L * 0.03, belly + (back - belly) * 0.37, 0.5, 'hidden'), elbow: spot(X(e.mid) - (e.hi - e.lo) * 0.12, y, 0.7, 'found'), wrist: spot(mid(L * 0.45), L * 0.45, 0.65, 'between'), frontPaw: paw, frontToe: toeS };
	}
	// the hock is where the leg reaches furthest back, the knee where it reaches furthest forward above that
	let h = Math.round((L * 0.3) / c), kn = 0;
	for (let i = Math.round((L * 0.3) / c); i * c < L * 0.72; i++) if (X(leg[i].mid) < X(leg[h].mid) + c * 0.15) h = i;
	kn = h;
	for (let i = h; i < Math.min(top, leg.length); i++) if (fore(leg[i]) > fore(leg[kn])) kn = i;
	const bend = (X(leg[kn].mid) - X(leg[h].mid)) / L, clear = bend > 0.12, hy = (h + 0.5) * c, ky = clamp((kn + 0.5) * c, L * 0.88, L * 1.02), kx = fore(leg[kn]) - (leg[kn].hi - leg[kn].lo) * 0.3;
	return { hip: spot(x0 - L * 0.08, belly + (back - belly) * 0.47, 0.45, 'hidden'), knee: spot(clear ? kx : x0 + L * 0.25, ky, clear ? 0.7 : 0.45, clear ? 'found' : 'between'), hock: spot(X(leg[h].mid), hy, clear ? 0.85 : 0.5, clear ? 'found' : 'between'), hindPaw: paw, hindToe: toeS };
}

/** nose, ears, skull and neck @param {any} S @param {any[]} B @param {Record<string, Spot>} J @param {(x: number) => number} back @returns {Record<string, Spot>} */
function headSpots(S, B, J, back) {
	const c = S.cell, H = J.shoulder.y, low = J.elbow.y, ahead = B.filter((b) => b.x > J.frontToe.x && b.y > low), out = /** @type {Record<string, Spot>} */ ({});
	const neck = { x: J.shoulder.x + H * 0.05, y: J.shoulder.y + (back(J.shoulder.x) - J.shoulder.y) * 0.46, o: 0 };
	const tipX = Math.max(...(ahead.length ? ahead : B).map((b) => b.x)), end = (ahead.length ? ahead : B).filter((b) => b.x > tipX - c * 2.5), nose = { x: tipX - c, y: mean(end.map((b) => b.y)), o: 0 };
	const reach = Math.hypot(nose.x - neck.x, nose.y - neck.y), short = reach < H * 0.35;
	out.nose = { ...nose, sure: short ? 0.4 : 0.92, why: short ? 'hidden' : 'found' };
	// ears: what stands above the middle of the head, beside it
	const head = B.filter((b) => b.x > nose.x - reach * 0.85 && b.y > neck.y + (nose.y - neck.y) * 0.3 && b.o > c), rise = (/** @type {any} */ b) => b.y - back(b.x);
	let tip = null;
	for (const b of head) if (rise(b) > c * 1.5 && (!tip || rise(b) > rise(tip))) tip = b;
	if (tip) {
		const t = tip, y = back(t.x), r = rise(t), base = B.filter((b) => b.o > c && Math.abs(b.y - y) < c * 1.5 && Math.abs(b.x - t.x) < r), big = r > c * 4;
		out.earTip = { x: t.x, y: t.y, o: t.o, sure: big ? 0.9 : 0.5, why: big ? 'found' : 'small' };
		out.earBase = { x: base.length ? (t.x + mean(base.map((b) => b.x))) / 2 : t.x, y: y + r * 0.05, o: Math.min(t.o, base.length ? mean(base.map((b) => b.o)) : t.o), sure: big ? 0.75 : 0.45, why: big ? 'found' : 'small' };
	}
	// horns swept back over a long neck: they grow behind the head, so the head is measured from the nose, and the neck starts further out
	const horned = !!tip && rise(tip) > H * 0.4 && reach > H * 1.2 && nose.x - out.earBase.x > H * 0.68;
	if (horned) {
		const x = nose.x - H * 0.68, base = x - H * 0.07;
		Object.assign(out.earBase, { x: base, y: Math.max(out.earBase.y, back(base) - H * 0.04), sure: 0.6 });
		neck.x += H * 0.13;
		neck.y -= H * 0.03;
	}
	const sx = horned ? nose.x - H * 0.68 : tip ? out.earBase.x : nose.x - Math.min(reach * 0.45, H * 1.2), top = back(sx), sy = tip ? top - Math.min(H * 0.16, (top - nose.y) * 0.5 + H * 0.05) : (top + nose.y) / 2;
	out.skull = { x: sx, y: sy, o: 0, sure: tip && out.earTip.sure > 0.6 ? 0.7 : 0.4, why: 'between' };
	if (!tip) {
		// the bones want ears: an animal without them gets two small ones on the sides of its skull
		const wide = Math.max(c, ...B.filter((b) => Math.abs(b.x - sx) < c * 2 && b.y > sy).map((b) => b.o));
		out.earBase = { x: sx, y: (sy + top) / 2, o: wide * 0.6, sure: 0.3, why: 'hidden' };
		out.earTip = { x: sx - H * 0.03, y: top, o: wide * 0.8, sure: 0.3, why: 'hidden' };
	}
	out.neckBase = { ...neck, sure: 0.62, why: 'between' };
	return out;
}

/** the tail from its root to its tip @param {any} S @param {any[]} B @param {Record<string, Spot>} J @param {(x: number) => number} back @returns {Spot[]} */
function tailSpots(S, B, J, back) {
	const c = S.cell, H = J.hip.y, hx = J.hip.x, legBack = Math.min(J.hock.x, J.hindPaw.x, hx) - c, start = /** @type {number[]} */ ([]);
	B.forEach((b, i) => { if (Math.abs(b.x - hx) < c && b.y > J.knee.y) start.push(i); });
	const { D } = walkOver(B, c, start), on = (/** @type {number} */ i) => D[i] < Infinity && B[i].x < hx - H * 0.1 && (B[i].y > J.knee.y * 1.05 || B[i].x < legBack - H * 0.08 || Math.abs(B[i].o) < J.hock.o * 0.35);
	const mine = B.map((_, i) => i).filter(on), far = mine.reduce((m, i) => Math.max(m, D[i]), 0), stub = far < H * 0.45;
	const root = { x: hx - H * 0.22, y: Math.min(back(hx - H * 0.2) - c, H * 1.15) || H * 1.1, o: 0 };
	if (stub) return [{ ...root, sure: 0.4, why: 'between' }, { x: root.x - Math.max(c * 2, far * 0.4), y: root.y - c, o: 0, sure: 0.4, why: 'small' }];
	const slice = (/** @type {number} */ d, wide = c * 1.5) => mine.filter((i) => Math.abs(D[i] - d) < wide), mid = (/** @type {number[]} */ l) => ({ x: mean(l.map((i) => B[i].x)), y: mean(l.map((i) => B[i].y)), o: 0 });
	// it starts where the rump has become narrow
	const wide = (/** @type {number} */ d) => slice(d).reduce((m, i) => Math.max(m, Math.abs(B[i].o)), 0), rump = Math.max(...B.filter((b) => Math.abs(b.x - hx) < c * 2 && b.y > H * 0.9).map((b) => b.o));
	let d0 = H * 0.15;
	while (d0 < H * 0.45 && wide(d0) > rump * 0.6) d0 += c / 2;
	const clear = d0 < H * 0.44, first = slice(d0), n = far - d0 > H * 1.6 ? 5 : far - d0 > H * 0.7 ? 4 : 3, out = /** @type {Spot[]} */ ([]), r = clear && first.length ? mid(first) : root;
	out.push({ x: clamp(r.x, hx - H * 0.4, hx - H * 0.12), y: clear ? (r.y + root.y) / 2 : root.y, o: 0, sure: clear ? 0.75 : 0.5, why: clear ? 'found' : 'between' });
	for (let k = 1; k < n; k++) { const l = slice(d0 + ((far - c - d0) * k) / (n - 1), c * 2); if (l.length) out.push({ ...mid(l), sure: k === n - 1 ? 0.92 : 0.85, why: 'found' }); }
	return out;
}

/** which points belong to one limb, in order: one that is moved takes its unsure neighbours along */
const CHAINS = [['shoulder', 'elbow', 'wrist', 'frontPaw', 'frontToe'], ['hip', 'knee', 'hock', 'hindPaw', 'hindToe'], ['neckBase', 'skull', 'nose'], ['earBase', 'earTip'], ['neckBase', 'skull', 'earBase'], ['wingRoot', 'wingElbow', 'wingWrist', 'wingTip']];

/** the four-legged body alone @param {Part[]} parts @param {{forward?: number[]}} opts @returns {any} */
function bodyPoints(parts, opts) {
	if (!parts.some((p) => p.positions.length >= 9)) return { ok: false, error: 'This object has no surface to read.' };
	const S = shapeOf(parts), feet = [feetOf(S, 1), feetOf(S, -1)];
	if (feet.some((f) => f.length < 2)) return { ok: false, error: NO_LEGS };
	const told = opts.forward && opts.forward[0] * S.along[0] + opts.forward[2] * S.along[2], end = told ? { dir: Math.sign(told), sure: 1 } : headEnd(S, feet), dir = end.dir;
	const x = S.B.map((/** @type {any} */ b) => ({ x: b.a * dir, y: b.y, o: b.o })), back = (/** @type {number} */ v) => S.back(v * dir);
	/** the two legs of one side @param {number} i */
	const side = (i) => { const f = feet[i].slice().sort((p, q) => (q.a0 - p.a0) * dir), sign = i ? -1 : 1; return { ...legSpots(S, f[0], sign, dir, true), ...legSpots(S, f[f.length - 1], sign, dir, false) }; };
	const L = side(0), R = side(1), J = /** @type {Record<string, Spot>} */ ({}), size = S.tall;
	for (const k of Object.keys(L)) {
		const [a, b] = [L[k], R[k]], apart = Math.hypot(a.x - b.x, a.y - b.y, a.o - b.o) / size, odd = apart > 0.06;
		J[k] = odd ? { ...a, sure: Math.min(a.sure, 0.55), why: 'uneven' } : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, o: (a.o + b.o) / 2, sure: Math.min(a.sure, b.sure), why: a.sure <= b.sure ? a.why : b.why };
	}
	if (J.shoulder.x - J.hip.x < (J.shoulder.y + J.hip.y) * 0.12) return { ok: false, error: NO_LEGS };
	Object.assign(J, headSpots(S, x, J, back));
	tailSpots(S, x, J, back).forEach((t, i) => (J['tail' + i] = t));
	const body = Math.min(1, 0.4 + S.same * 0.62) * (end.sure < 1 ? 0.6 + end.sure * 0.4 : 1), f = S.along.map((/** @type {number} */ v) => v * dir || 0), s = S.side;
	const points = /** @type {Record<string, Guess>} */ ({});
	for (const k of [...POINT_ORDER, ...Object.keys(J).filter((n) => n.startsWith('tail'))]) { const p = J[k]; if (p && [p.x, p.y, p.o].every(Number.isFinite)) points[k] = { at: [0, 1, 2].map((e) => f[e] * p.x + s[e] * (S.mid + p.o) + (e === 1 ? S.ground + p.y : 0)), sure: Math.round(clamp(p.sure * body, 0, 1) * 100) / 100, why: p.why }; }
	return { ok: true, points, forward: f, side: s, mid: S.mid, ground: S.ground };
}

const dot = (/** @type {ArrayLike<number>} */ a, /** @type {ArrayLike<number>} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (/** @type {number[]} */ a, /** @type {number[]} */ b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (/** @type {number[]} */ a, /** @type {number[]} */ b) => add(a, b, -1);
const len = (/** @type {number[]} */ a) => Math.hypot(a[0], a[1], a[2]);
const norm = (/** @type {number[]} */ a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * The skin that stands out past the legs, and the skin without it. Toe claws are not wings: they are low and near the leg.
 * @param {Part[]} parts @param {any} g a body guess
 * @returns {{pts: number[][], rest: Part[], all: number, count: number, wide: number}} pts = that skin, all on the animal's right; count of all its corners
 */
function wingSkin(parts, g) {
	const s = g.side, P = g.points, off = (/** @type {number[]} */ p) => dot(p, s) - g.mid;
	const leg = Math.max(...['frontPaw', 'hindPaw', 'shoulder', 'hip'].map((k) => Math.abs(off(P[k].at)))), wide = leg * 1.45, step = wide * 0.05, low = g.ground + (P.shoulder.at[1] - g.ground) * 0.5;
	const pts = /** @type {number[][]} */ ([]), rest = /** @type {Part[]} */ ([]);
	let all = 0, count = 0;
	for (const part of parts) {
		const V = part.positions, n = Math.floor(V.length / 3), out = new Uint8Array(n);
		let c = 0;
		for (let i = 0; i < n; i++) {
			const p = [V[i * 3], V[i * 3 + 1], V[i * 3 + 2]], d = off(p);
			if (Math.abs(d) > wide && !(p[1] < low && Math.abs(d) < leg * 2)) { out[i] = 1; c++; pts.push(d < 0 ? add(p, s, -2 * d) : p); }
		}
		all += n;
		count += c;
		if (!c) { rest.push(part); continue; }
		const I = part.index, m = I?.length ?? n;
		// large triangles have few corners: points along their edges too, so that the outline of the sheet is all there
		for (let t = 0; t + 2 < m; t += 3) {
			const tri = [0, 1, 2].map((e) => (I ? I[t + e] : t + e));
			if (!tri.every((v) => out[v])) continue;
			for (let e = 0; e < 3; e++) {
				const a = tri[e] * 3, b = tri[(e + 1) % 3] * 3, k = Math.min(200, Math.floor(Math.hypot(V[a] - V[b], V[a + 1] - V[b + 1], V[a + 2] - V[b + 2]) / step));
				for (let j = 1; j <= k; j++) { const u = j / (k + 1), p = [V[a] + (V[b] - V[a]) * u, V[a + 1] + (V[b + 1] - V[a + 1]) * u, V[a + 2] + (V[b + 2] - V[a + 2]) * u], d = off(p); pts.push(d < 0 ? add(p, s, -2 * d) : p); }
			}
		}
		if (c > n / 3) continue; // a part that is mostly wing is a wing
		const map = new Int32Array(n).fill(-1), positions = /** @type {number[]} */ ([]), index = /** @type {number[]} */ ([]);
		for (let t = 0; t + 2 < m; t += 3) {
			const tri = [0, 1, 2].map((e) => (I ? I[t + e] : t + e));
			if (tri.some((v) => out[v])) continue;
			for (const v of tri) { if (map[v] < 0) { map[v] = positions.length / 3; positions.push(V[v * 3], V[v * 3 + 1], V[v * 3 + 2]); } index.push(map[v]); }
		}
		if (index.length) rest.push({ positions, index });
	}
	return { pts, rest, all, count, wide };
}

/**
 * The points of one open wing, on its own skin: the tip is its farthest point, the wrist its leading corner, the fingers
 * the far corners of its edge seen from the wrist. Where it leaves the back and the elbow are put between.
 * @param {number[][]} pts @param {any} g a body guess @param {number} wide @returns {Record<string, Guess> | null}
 */
function wingSpots(pts, g, wide) {
	const f = g.forward, s = g.side, P = g.points, off = (/** @type {number[]} */ p) => dot(p, s) - g.mid;
	const sh = P.shoulder.at, body = dot(sub(sh, P.hip.at), f);
	let far = 0, along = 0;
	for (const p of pts) { far = Math.max(far, off(p)); along += dot(p, f); }
	// antlers and horns stand out too: a wing reaches far, and lies behind the shoulder
	if (far < wide * 2.2 || along / pts.length > dot(sh, f)) return null;
	const root = add(add(add(sh, f, -0.17 * body), [0, 1, 0], 0.12 * body), s, -0.55 * off(sh));
	const most = (/** @type {(p: number[]) => number} */ of) => { let top = pts[0], best = -Infinity; for (const p of pts) { const v = of(p); if (v > best) { best = v; top = p; } } return top; };
	const tip = most((p) => len(sub(p, root))), rt = norm(sub(tip, root)), up = add(f, [0, 1, 0]), lead = norm(add(up, rt, -dot(up, rt)));
	const wrist = most((p) => { const d = sub(p, root); return dot(add(d, rt, -dot(d, rt)), lead); });
	const rw = sub(wrist, root), arm = norm(rw), t0 = sub(tip, root), trail = norm(add(t0, arm, -dot(t0, arm)));
	if (len(rw) < wide * 0.5 || len(sub(tip, wrist)) < wide * 0.5) return null;
	const out = /** @type {Record<string, Guess>} */ ({ wingRoot: { at: root, sure: 0.5, why: 'between' }, wingElbow: { at: add(add(root, rw, 0.5), trail, 0.38 * len(rw)), sure: 0.45, why: 'between' }, wingWrist: { at: wrist, sure: 0.65, why: 'found' }, wingTip: { at: tip, sure: 0.8, why: 'found' } });
	// the edge of the sheet, by its angle about the wrist: a finger tip is where the edge is farther than on both sides of it
	// (not where the sheet meets the flank: that corner is no finger)
	const e1 = norm(sub(tip, wrist)), e2 = cross(norm(cross(e1, sub(root, wrist))), e1), reach = len(sub(tip, wrist)), STEP = 0.05, edge = /** @type {{r: number, p: number[], a: number}[]} */ ([]);
	for (const p of pts) {
		const d = sub(p, wrist), r = len(d), a = Math.atan2(dot(d, e2), dot(d, e1)), k = Math.floor(a / STEP);
		if (r >= reach * 0.3 && a >= 0.12 && a <= 2.6 && off(p) > wide * 1.25 && !(edge[k]?.r >= r)) edge[k] = { r, p, a };
	}
	const R = (/** @type {number} */ k) => edge[k]?.r ?? 0, tops = [];
	for (let k = 0; k < edge.length; k++) {
		if (R(k) < reach * 0.35 || off(edge[k].p) < wide * 1.6) continue;
		let top = true, a = R(k), b = R(k);
		for (let j = 1; j <= 3; j++) if (R(k - j) > R(k) || R(k + j) >= R(k)) top = false;
		// the edge must fall away on BOTH sides: where the sheet ends is no finger
		for (let j = 1; j <= 5; j++) { if (R(k - j)) a = Math.min(a, R(k - j)); if (R(k + j)) b = Math.min(b, R(k + j)); }
		if (top && R(k) > 1.06 * Math.max(a, b)) tops.push({ ...edge[k], rise: R(k) / Math.max(a, b, 1e-6) });
	}
	tops.sort((x, y) => y.rise - x.rise).slice(0, 4).sort((x, y) => x.a - y.a).forEach((t, i) => (out['wingFinger' + (i + 1)] = { at: t.p, sure: 0.62, why: 'found' }));
	return out;
}

/**
 * @param {{positions: ArrayLike<number>, index?: ArrayLike<number> | null}[]} parts the skin, y up, all in one space
 * @param {{moved?: Record<string, number[]>, forward?: number[]}} [opts] what the person has placed, and where the animal looks
 * @returns {{ok: true, points: Record<string, Guess>, missing: string[], forward: number[], side: number[], sure: number} | {ok: false, error: string}}
 */
export function guessPoints(parts, opts = {}) {
	if (!parts.some((p) => p.positions.length >= 9)) return { ok: false, error: 'This object has no surface to read.' };
	let g = bodyPoints(parts, opts);
	if (!g.ok) return g;
	const skin = wingSkin(parts, g);
	if (skin.count >= skin.all * 0.01 && skin.rest.some((p) => p.positions.length >= 9)) {
		// wings lead the first reading astray (a wing tip reads as an ear, a hanging edge as a foot): read the body without them
		const bare = bodyPoints(skin.rest, opts), wings = wingSpots(skin.pts, bare.ok ? bare : g, skin.wide);
		if (wings) { if (bare.ok) g = bare; Object.assign(g.points, wings); }
	}
	const { points, forward, side } = g;
	place(points, opts.moved ?? {});
	const missing = [...POINT_ORDER, 'tail0', 'tail1'].filter((k) => !points[k]);
	return { ok: true, points, missing, forward, side, sure: Math.min(...Object.entries(points).filter(([k]) => k !== 'mouth' && k !== 'jawTip').map(([, p]) => p.sure)) };
}

/** what the person has placed stays; a neighbour goes along by as much as it is unsure @param {Record<string, Guess>} points @param {Record<string, number[]>} moved */
function place(points, moved) {
	const by = /** @type {Record<string, number[]>} */ ({}), tail = Object.keys(points).filter((k) => k.startsWith('tail')).sort();
	for (const [k, at] of Object.entries(moved)) if (Array.isArray(at) && at.length === 3 && at.every(Number.isFinite)) { if (points[k]) by[k] = at.map((v, e) => v - points[k].at[e]); points[k] = { at: at.slice(), sure: 1, why: 'moved' }; }
	for (const chain of [...CHAINS, tail]) for (const [i, k] of chain.entries()) {
		if (!points[k] || points[k].why === 'moved') continue;
		const next = [i - 1, i + 1].map((j) => by[chain[j]]).filter(Boolean);
		if (next.length) points[k] = { ...points[k], at: points[k].at.map((v, e) => v + mean(next.map((d) => d[e])) * (1 - points[k].sure)) };
	}
}

/** the points as `createBones` takes them @param {Record<string, {at: number[]}>} points */
export function landmarksOf(points) {
	const out = /** @type {Record<string, any>} */ ({}), tail = Object.keys(points).filter((k) => /^tail\d$/.test(k)).sort();
	const fingers = Object.keys(points).filter((k) => /^wingFinger\d$/.test(k)).sort();
	for (const [k, p] of Object.entries(points)) if (!tail.includes(k) && !fingers.includes(k)) out[k] = p.at;
	out.tail = tail.map((k) => points[k].at);
	if (fingers.length) out.wingFingers = fingers.map((k) => points[k].at);
	if (points.nose) out.middle = points.nose.at; // the animal may stand anywhere, not only over the zero of its space
	return out;
}
