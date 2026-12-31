// WHERE THE JOINTS OF A BIRD PROBABLY ARE, and how sure that is (a LEAF: no three; runs in the weights worker beside
// guessPoints.js). The bird stands with its wings spread. A wing is the thin sheet beyond the body's side: its tip, its front
// edge and the bend of that edge (the wrist) show in the shape; so do the feet, the beak and the end of the tail. Elbow,
// knee and hip lie under feathers and are put where they usually are. The person sees the points before any bones are made.

import { shapeOf, feetOf, legUp } from './bodyShape.js';
import { BIRD_POINTS } from './bird.js';
import { guessPoints, place } from './guessPoints.js';

/** @typedef {import('./guessPoints.js').Guess} Guess */
/** @typedef {{ x: number, y: number, o: number, sure: number, why: import('./guessPoints.js').Why }} Spot forward, up from the ground, out from the middle */

/** the needed points of a bird in the order to walk through them (the tail comes after: tail0, tail1, ...) */
export const BIRD_ORDER = BIRD_POINTS;
export const NO_WINGS = 'I could not find spread wings on this model. Points are guessed for a bird that stands with its wings held out to the sides.';
const NEITHER = 'I could not find four legs or spread wings in this model. Points are guessed for animals that stand on four legs, apart from each other, and for birds that stand with their wings held out to the sides.';
const NO_FEET = 'I could not find two feet on the ground under this model. Points are guessed for a bird that stands on its legs.';
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));
const mean = (/** @type {number[]} */ a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);

/** which points belong together: one that is moved takes its unsure neighbours along */
const CHAINS = [['wingShoulder', 'wingElbow', 'wingWrist', 'wingTip'], ['hip', 'knee', 'hock', 'hindPaw', 'hindToe'], ['neckBase', 'skull', 'nose']];

/**
 * The belly line without the feet. A bird's feet often stand under its middle (webbed ones reach it), just where the belly is
 * read: there the line would drop to the ground, and the body would seem twice as deep as it is.
 * @param {any} S @param {{a0: number, a1: number}[]} feet @returns {(a: number) => number}
 */
function bellyClear(S, feet) {
	const c = S.cell, from = Math.min(...feet.map((f) => f.a0)) - c * 2, to = Math.max(...feet.map((f) => f.a1)) + c * 2, a = S.belly(from - c), b = S.belly(to + c);
	return (x) => { const y = S.belly(x); if (x < from || x > to || !(y < Math.min(a, b) * 0.6)) return y; return a + ((b - a) * (x - from)) / (to - from); };
}

/**
 * @param {{positions: ArrayLike<number>, index?: ArrayLike<number> | null}[]} parts the skin, y up, all in one space
 * @param {{moved?: Record<string, number[]>, forward?: number[]}} [opts] what the person has placed, and where the bird looks
 * @returns {{ok: true, kind: 'bird', points: Record<string, Guess>, missing: string[], forward: number[], side: number[], sure: number} | {ok: false, error: string}}
 */
export function guessBirdPoints(parts, opts = {}) {
	if (!parts.some((p) => p.positions.length >= 9)) return { ok: false, error: 'This object has no surface to read.' };
	const S = shapeOf(parts), c = S.cell, n = Math.ceil((S.a1 - S.a0) / c) + 1;
	// how thick the body is from back to belly, in the middle
	let thick = 0;
	for (let i = 0; i < n; i++) { const t = S.back(S.a0 + (i + 0.5) * c) - S.belly(S.a0 + (i + 0.5) * c); if (t > thick) thick = t; }
	// each column (along, out): from its lowest to its highest point. A wing or a tail feather is thin there, a body or a leg is not
	const lo = new Map(), hi = new Map();
	let far = 0;
	for (const b of S.B) { const k = Math.floor((b.a - S.a0) / c) * 4096 + Math.floor(Math.abs(b.o) / c); if (!(lo.get(k) <= b.y)) lo.set(k, b.y); if (!(hi.get(k) >= b.y)) hi.set(k, b.y); far = Math.max(far, Math.abs(b.o)); }
	const bins = Math.floor(far / c) + 1, deep = new Float64Array(bins);
	for (const [k, y] of hi) { const o = k % 4096; deep[o] = Math.max(deep[o], y - lo.get(k)); }
	let sb = -1;
	for (let i = 1; i + 2 < bins && sb < 0; i++) if (deep[i] < thick * 0.4 && deep[i + 1] < thick * 0.4 && deep[i + 2] < thick * 0.4) sb = i;
	const W = sb * c, span = far - W, long = S.a1 - S.a0;
	if (sb < 0 || !(thick > 0) || span < long * 0.35 || span < W * 1.2) return { ok: false, error: NO_WINGS };
	const feet = [1, -1].map((sign) => feetOf(S, sign).filter((f) => f.out < W + span * 0.25).sort((p, q) => q.n - p.n)[0]);
	if (!feet[0] || !feet[1]) return { ok: false, error: NO_FEET };
	const under = bellyClear(S, /** @type {any[]} */ (feet));
	thick = 0;
	for (let i = 0; i < n; i++) { const t = S.back(S.a0 + (i + 0.5) * c) - under(S.a0 + (i + 0.5) * c); if (t > thick) thick = t; }
	// which end is the head: the toes point to it, it is the higher end, and the wings sit before the legs
	const told = opts.forward && opts.forward[0] * S.along[0] + opts.forward[2] * S.along[2];
	let dir = 1, endSure = 1;
	if (told) dir = Math.sign(told);
	else {
		let toes = 0, a = 0, b = 0, wingA = 0, wingN = 0;
		for (const [i, f] of feet.entries()) { const leg = legUp(S, f, i ? -1 : 1, S.tall * 0.12), up = leg[leg.length - 1]; if (up) toes += clamp(((f.a0 + f.a1) / 2 - up.mid) / (f.a1 - f.a0 || 1), -0.5, 0.5) / 2; }
		for (const p of S.B) { if (p.a < S.a0 + long / 4) a = Math.max(a, p.y); if (p.a > S.a1 - long / 4) b = Math.max(b, p.y); if (Math.abs(p.o) > W + span * 0.3) { wingA += p.a; wingN++; } }
		const high = (b - a) / S.tall, ahead = (wingA / (wingN || 1) - mean(feet.map((f) => (f.a0 + f.a1) / 2))) / long, says = toes + high + ahead * 2;
		dir = says >= 0 ? 1 : -1;
		endSure = [toes, high, ahead].every((v) => v * dir >= 0) ? 1 : clamp(Math.abs(says) * 3, 0.3, 0.8);
	}
	const X = (/** @type {number} */ a) => a * dir, back = (/** @type {number} */ x) => S.back(x * dir), belly = (/** @type {number} */ x) => under(x * dir);
	const B = S.B.map((b) => ({ x: b.a * dir, y: b.y, o: Math.abs(b.o) })), J = /** @type {Record<string, Spot>} */ ({});
	/** @returns {Spot} */
	const spot = (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ o, /** @type {number} */ sure, /** @type {Spot['why']} */ why) => ({ x, y, o, sure, why });

	// ---- the wing: its front edge from the body's side to the tip
	const edge = /** @type {{x: number, y: number, o: number}[]} */ ([]), rows = /** @type {typeof B[]} */ ([]);
	for (const b of B) if (b.o >= W) (rows[Math.floor((b.o - W) / c)] ??= []).push(b);
	for (const [i, r] of rows.entries()) { if (!r || r.length < 2) continue; const lead = Math.max(...r.map((b) => b.x)), front = r.filter((b) => b.x > lead - c * 1.5); edge.push({ x: lead, y: mean(front.map((b) => b.y)), o: W + (i + 0.5) * c }); }
	const tipPts = B.filter((b) => b.o > far - c * 1.5), tip = { x: mean(tipPts.map((b) => b.x)), y: mean(tipPts.map((b) => b.y)), o: far - c * 0.5 };
	const first = edge[Math.min(2, edge.length - 1)], chordAt = (/** @type {{x: number, o: number}} */ e) => { const r = rows[Math.floor((e.o - W) / c)] ?? []; return e.x - Math.min(...r.filter((b) => Math.abs(b.y - first.y) < thick).map((b) => b.x), e.x); };
	const chord = chordAt(first), sh = { x: first.x - chord * 0.13, y: first.y, o: W * 0.75 };
	// the wrist: where the front edge stands furthest before the straight line from shoulder to tip
	let wr = null, most = c * 0.75;
	for (const e of edge) { const t = (e.o - W) / span; if (t < 0.3 || t > 0.65) continue; const over = e.x - (first.x + (tip.x - first.x) * t); if (over > most) { most = over; wr = e; } }
	// a spread wing mostly has its wrist as the foremost point of the front edge; a wing whose edge runs on forward to the hand has only the bend
	const fore = edge.reduce((m, e) => (e.x > m.x ? e : m), edge[0]), ft = (fore.o - W) / span;
	if (ft >= 0.25 && ft <= 0.65 && fore.x - (first.x + (tip.x - first.x) * ft) > c * 0.75) wr = fore;
	const clear = !!wr, at = (/** @type {number} */ t) => edge.reduce((m, e) => (Math.abs((e.o - W) / span - t) < Math.abs((m.o - W) / span - t) ? e : m), edge[0]);
	wr ??= at(0.5);
	const wrist = { x: wr.x - chord * 0.08, y: wr.y, o: wr.o }, el = at(((wr.o - W) / span) * 0.4);
	J.wingShoulder = spot(sh.x, sh.y, sh.o, 0.62, 'between');
	J.wingElbow = spot(el.x - chord * 0.35, el.y, el.o, 0.5, 'hidden');
	J.wingWrist = spot(wrist.x, wrist.y, wrist.o, clear ? 0.75 : 0.5, clear ? 'found' : 'between');
	J.wingTip = spot(tip.x, tip.y, tip.o, 0.92, 'found');

	// ---- a leg: the bare part stands under the belly, the knee and the hip lie in the feathers
	const legs = feet.map((foot, i) => {
		const sign = i ? -1 : 1, mid = (foot.a0 + foot.a1) / 2, x0 = X(mid), L = under(mid), top = S.back(mid), leg = legUp(S, foot, sign, L);
		const row = (/** @type {number} */ y) => leg[clamp(Math.round(y / c - 0.5), 0, leg.length - 1)], fore = (/** @type {any} */ s) => (dir > 0 ? s.hi : -s.lo), thin = row(L * 0.3), w = Math.max(thin.hi - thin.lo, c);
		// where the bare leg ends: the slice is suddenly much longer (feathers, or the body itself)
		let join = leg.findIndex((s, k) => k * c > L * 0.3 && s.hi - s.lo > w * 2.6);
		if (join < 0) join = leg.length;
		const bare = Math.min(join * c, L), toe = Math.max(fore(leg[0]), fore(leg[1] ?? leg[0])), footLong = foot.a1 - foot.a0;
		// the hock is where the leg reaches furthest back; a leg that stands straight has it at the top of its bare part
		let h = Math.round((L * 0.2) / c);
		for (let i = h; i * c < Math.min(bare, L * 0.8) && i < leg.length; i++) if (X(leg[i].mid) < X(leg[h].mid) + c * 0.15) h = i;
		let fwd = -Infinity;
		for (let i = h + 1; i * c < L * 0.92 && i < leg.length; i++) fwd = Math.max(fwd, X(leg[i].mid));
		const bent = fwd - X(leg[h].mid) > L * 0.12 && h * c > L * 0.25, short = !bent && bare < L * 0.45;
		const hockY = bent ? (h + 0.5) * c : short ? L * 0.5 : Math.min(bare, L * 0.8), shin = row(hockY), hx = X(shin.mid) - (bent ? w * 0.25 : 0);
		// the foot joint: the lowest slice that is leg and no longer toes
		let a = leg.findIndex((sl) => sl.hi - sl.lo < footLong * 0.5);
		if (a < 0 || a * c > L * 0.3) a = Math.round((L * 0.08) / c);
		return {
			hindToe: spot(toe - (toe - x0) * 0.15, Math.min(L * 0.04, c * 1.5), foot.out, 0.95, 'found'),
			hindPaw: spot(X(leg[a].mid), Math.max((a - 0.5) * c, c), leg[a].out, 0.85, 'found'),
			hock: spot(hx, hockY, shin.out, bent ? 0.8 : short ? 0.45 : 0.6, bent ? 'found' : short ? 'hidden' : 'between'),
			knee: spot(hx + L * 0.42, L + (top - L) * 0.06, shin.out, 0.45, 'hidden'),
			hip: spot(hx + L * 0.07, L + (top - L) * 0.4, shin.out * 0.8, 0.45, 'hidden')
		};
	});
	const size = S.tall;
	for (const k of Object.keys(legs[0])) {
		const [a, b] = legs.map((l) => /** @type {Record<string, Spot>} */ (l)[k]), odd = Math.hypot(a.x - b.x, a.y - b.y, a.o - b.o) / size > 0.06;
		J[k] = odd ? { ...a, sure: Math.min(a.sure, 0.55), why: 'uneven' } : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, o: (a.o + b.o) / 2, sure: Math.min(a.sure, b.sure), why: a.sure <= b.sure ? a.why : b.why };
	}

	// ---- neck, head and beak, read along the middle: the neck is where the body has become thin, the head the swelling after it
	const body = B.filter((b) => b.o < c * 1.5), tipX = Math.max(...body.map((b) => b.x)), endX = Math.min(...body.map((b) => b.x));
	const deepAt = (/** @type {number} */ x) => back(x) - belly(x), mid = (/** @type {number} */ x) => (back(x) + belly(x)) / 2;
	const beak = body.filter((b) => b.x > tipX - c * 2), nose = { x: tipX - c * 0.5, y: mean(beak.map((b) => b.y)) };
	let nx = NaN;
	for (let x = Math.max(sh.x, J.hindToe.x); x < tipX - c * 2 && nx !== nx; x += c) if (deepAt(x) < thick * 0.62) nx = x;
	const reach = tipX - (nx === nx ? nx : sh.x);
	// across the neck, not straight down: a neck that rises would look thick
	const across = (/** @type {number} */ x) => deepAt(x) / Math.hypot(1, (mid(x + c) - mid(x - c)) / (2 * c));
	let neckX = nx === nx ? nx : sh.x + reach * 0.25, thinX = neckX, headX = NaN;
	for (let x = neckX; x < neckX + reach * 0.6; x += c) if (across(x) < across(thinX)) thinX = x;
	for (let x = thinX + c; x < tipX - reach * 0.2 && headX !== headX; x += c) if (across(x) > across(thinX) * 1.12) headX = x;
	const head = headX === headX && nx === nx;
	if (head) {
		// a neck that shows: it starts where the body ends, the head is the swelling
		J.neckBase = spot(neckX, mid(neckX), 0, 0.65, 'between');
		J.skull = spot(headX, mid(headX), 0, 0.7, 'between');
	} else {
		// no neck to see: the head sits on the body, the neck lies in the chest feathers behind and below it
		const sx = nx === nx ? nx + (tipX - nx) * 0.1 : tipX - reach * 0.45, bx = sx - thick * 0.55;
		J.skull = spot(sx, mid(sx), 0, nx === nx ? 0.55 : 0.45, 'between');
		J.neckBase = spot(bx, mid(bx) + thick * 0.18, 0, 0.45, 'hidden');
	}
	J.nose = spot(nose.x, nose.y, 0, reach < size * 0.12 ? 0.5 : 0.92, reach < size * 0.12 ? 'hidden' : 'found');

	// ---- the tail: from where the body has become thin behind the legs to its end
	const legX = Math.min(J.hip.x, J.hock.x, J.hindPaw.x);
	let tx = NaN;
	for (let x = legX - c; x > endX + c * 2 && tx !== tx; x -= c) if (deepAt(x) < thick * 0.5) tx = x;
	const rootX = tx === tx ? tx : legX - (legX - endX) * 0.35, last = body.filter((b) => b.x < endX + c * 2), endY = mean(last.map((b) => b.y)), tailLong = rootX - endX;
	const tail = [spot(rootX, mid(rootX), 0, tx === tx ? 0.7 : 0.45, tx === tx ? 'found' : 'between')];
	if (tailLong > long * 0.3) { const x = (rootX + endX) / 2; tail.push(spot(x, mid(x), 0, 0.8, 'found')); }
	tail.push(spot(endX + c * 0.5, endY, 0, tailLong < c * 3 ? 0.4 : 0.9, tailLong < c * 3 ? 'small' : 'found'));
	tail.forEach((t, i) => (J['tail' + i] = t));

	const whole = Math.min(1, 0.4 + S.same * 0.62) * (endSure < 1 ? 0.6 + endSure * 0.4 : 1), f = S.along.map((/** @type {number} */ v) => v * dir || 0), s = S.side;
	const points = /** @type {Record<string, Guess>} */ ({});
	for (const k of [...BIRD_ORDER, ...Object.keys(J).filter((q) => q.startsWith('tail'))]) { const p = J[k]; if (p && [p.x, p.y, p.o].every(Number.isFinite)) points[k] = { at: [0, 1, 2].map((e) => f[e] * p.x + s[e] * (S.mid + p.o) + (e === 1 ? S.ground + p.y : 0)), sure: Math.round(clamp(p.sure * whole, 0, 1) * 100) / 100, why: p.why }; }
	place(points, opts.moved ?? {}, CHAINS);
	const missing = [...BIRD_ORDER, 'tail0', 'tail1'].filter((k) => !points[k]);
	return { ok: true, kind: 'bird', points, missing, forward: f, side: s, sure: Math.min(...Object.values(points).map((p) => p.sure)) };
}

/**
 * The points of a body of either kind. Without `kind` the shape decides: four legs first, and a bird when no four legs are found.
 * @param {Parameters<typeof guessPoints>[0]} parts @param {{moved?: Record<string, number[]>, forward?: number[], kind?: 'four-legs' | 'bird'}} [opts]
 */
export function guessBody(parts, opts = {}) {
	if (opts.kind === 'bird') return guessBirdPoints(parts, opts);
	const four = guessPoints(parts, opts);
	if (four.ok) return { ...four, kind: /** @type {const} */ ('four-legs') };
	if (opts.kind === 'four-legs') return four;
	const bird = guessBirdPoints(parts, opts);
	return bird.ok ? bird : { ok: /** @type {const} */ (false), error: NEITHER };
}
