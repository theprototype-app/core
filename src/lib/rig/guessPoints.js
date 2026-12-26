// WHERE THE JOINTS OF A FOUR-LEGGED MODEL PROBABLY ARE, and how sure that is (a LEAF: no three; runs in the weights worker).
// bodyShape.js reads the shape; feet, nose, ears, hock and tail show in it, the other joints are put where they usually lie
// between those. The person always sees the points before any bones are made.

import { shapeOf, feetOf, legUp } from './bodyShape.js';
import { FOUR_LEG_POINTS } from './fourLegs.js';

/** @typedef {'found' | 'between' | 'hidden' | 'small' | 'uneven' | 'moved'} Why */
/** @typedef {{ at: number[], sure: number, why: Why }} Guess */
/** @typedef {{ x: number, y: number, o: number, sure: number, why: Why }} Spot forward, up from the ground, out from the middle */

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
	const sx = tip ? out.earBase.x : nose.x - Math.min(reach * 0.45, H * 1.2), top = back(sx), sy = tip ? top - Math.min(H * 0.16, (top - nose.y) * 0.5 + H * 0.05) : (top + nose.y) / 2;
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
const CHAINS = [['shoulder', 'elbow', 'wrist', 'frontPaw', 'frontToe'], ['hip', 'knee', 'hock', 'hindPaw', 'hindToe'], ['neckBase', 'skull', 'nose'], ['earBase', 'earTip'], ['neckBase', 'skull', 'earBase']];

/**
 * @param {{positions: ArrayLike<number>, index?: ArrayLike<number> | null}[]} parts the skin, y up, all in one space
 * @param {{moved?: Record<string, number[]>, forward?: number[]}} [opts] what the person has placed, and where the animal looks
 * @returns {{ok: true, points: Record<string, Guess>, missing: string[], forward: number[], side: number[], sure: number} | {ok: false, error: string}}
 */
export function guessPoints(parts, opts = {}) {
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
	place(points, opts.moved ?? {});
	const missing = [...POINT_ORDER, 'tail0', 'tail1'].filter((k) => !points[k]);
	return { ok: true, points, missing, forward: f, side: s, sure: Math.min(...Object.entries(points).filter(([k]) => k !== 'mouth' && k !== 'jawTip').map(([, p]) => p.sure)) };
}

/** what the person has placed stays; a neighbour goes along by as much as it is unsure @param {Record<string, Guess>} points @param {Record<string, number[]>} moved @param {string[][]} [chains] */
export function place(points, moved, chains = CHAINS) {
	const by = /** @type {Record<string, number[]>} */ ({}), tail = Object.keys(points).filter((k) => k.startsWith('tail')).sort();
	for (const [k, at] of Object.entries(moved)) if (Array.isArray(at) && at.length === 3 && at.every(Number.isFinite)) { if (points[k]) by[k] = at.map((v, e) => v - points[k].at[e]); points[k] = { at: at.slice(), sure: 1, why: 'moved' }; }
	for (const chain of [...chains, tail]) for (const [i, k] of chain.entries()) {
		if (!points[k] || points[k].why === 'moved') continue;
		const next = [i - 1, i + 1].map((j) => by[chain[j]]).filter(Boolean);
		if (next.length) points[k] = { ...points[k], at: points[k].at.map((v, e) => v + mean(next.map((d) => d[e])) * (1 - points[k].sure)) };
	}
}

/** the points as `createBones` takes them @param {Record<string, {at: number[]}>} points */
export function landmarksOf(points) {
	const out = /** @type {Record<string, any>} */ ({}), tail = Object.keys(points).filter((k) => /^tail\d$/.test(k)).sort();
	for (const [k, p] of Object.entries(points)) if (!tail.includes(k)) out[k] = p.at;
	out.tail = tail.map((k) => points[k].at);
	if (points.nose) out.middle = points.nose.at; // the animal may stand anywhere, not only over the zero of its space
	return out;
}
