// @ts-nocheck
// A2 (prototype) - WEIGHTS FOR A WHOLE BODY (a LEAF: no three). `weightsCore.heatWeights` weighs one mesh alone, seeds from
// the nearest bone and spreads every joint by the same number of steps. Here all the parts of one body are weighed as ONE
// surface: points two parts share get one weight, loose bits (eyes, claws, hair cards) ride on the skin under them, a bone
// may carry limits (planes it fades in behind), and a joint is as soft as the limb is thick.

import { loosePiece } from './loosePiece.js';
import { shortBend } from './shortBend.js';
import { mendBends, testBends } from './bendMend.js';
import { headOf, headStiff } from './headStiff.js';

const EPS = 1e-9;
/** the bones of the back, from neck to tail */
const BACK = /^(Hips|Spine|Chest|Neck\d?|Tail\d+)$/;
/** how much wider a joint away from the trunk is smoothed */
const KNEE = 2;
/** how far round an eye's socket the skin stays with the eye, in socket widths */
const SOCKET = 1;
/** a small loose piece (a tooth, a scale: size as a share of the body) on skin that stretches more than this when the jaw turns
 * half a radian is reported as stray: at the corner of an opened mouth it would stand free on the stretched cheek */
const STRAY = [0.03, 3];
/** an edge with less than this share of the piece's bone would open visibly */
const LOOSE = 0.85;
/** how near a hole's edge must lie to a hard piece to count as covered by it, in sizes of the hole */
const COVER = 0.4;
/** the most rounds of averaging: a finer mesh than this allows for bends a little sharper */
const MOST = 700;
/** trunk distance over limb distance, both in own thicknesses: under the first it is trunk, over the second limb */
const LIMB = [0.85, 1.8];
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** weld points of all parts closer than `tol`, looking into the neighbour cells @param {Float32Array} P @param {number} tol */
function weldAll(P, tol) {
	const n = P.length / 3, id = new Int32Array(n), first = [], cells = new Map(), c = tol * 2;
	for (let i = 0; i < n; i++) {
		const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], X = Math.floor(x / c), Y = Math.floor(y / c), Z = Math.floor(z / c);
		let hit = -1;
		for (let a = -1; a <= 1 && hit < 0; a++) for (let b = -1; b <= 1 && hit < 0; b++) for (let d = -1; d <= 1 && hit < 0; d++)
			for (const w of cells.get((X + a) + ',' + (Y + b) + ',' + (Z + d)) ?? []) { const j = first[w]; if (Math.hypot(P[j * 3] - x, P[j * 3 + 1] - y, P[j * 3 + 2] - z) <= tol) { hit = w; break; } }
		if (hit < 0) { hit = first.length; first.push(i); const k = X + ',' + Y + ',' + Z; const l = cells.get(k); if (l) l.push(hit); else cells.set(k, [hit]); }
		id[i] = hit;
	}
	return { id, first };
}

/** nearest of a set of points (a small k-d tree) @param {Float32Array} Q xyz of welded points @param {ArrayLike<number>} set */
function nearestIn(Q, set) {
	const T = Int32Array.from(set);
	const build = (/** @type {number} */ lo, /** @type {number} */ hi, /** @type {number} */ k) => {
		if (hi - lo < 9) return;
		const mid = (lo + hi) >> 1;
		T.subarray(lo, hi).sort((a, b) => Q[a * 3 + k] - Q[b * 3 + k]);
		build(lo, mid, (k + 1) % 3);
		build(mid + 1, hi, (k + 1) % 3);
	};
	build(0, T.length, 0);
	return (/** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ z, most = Infinity, /** @type {Int32Array | null} */ of = null, not = -1) => {
		const p = [x, y, z];
		let v = -1, bd = most * most;
		const go = (/** @type {number} */ lo, /** @type {number} */ hi, /** @type {number} */ k) => {
			if (hi - lo < 9) { for (let i = lo; i < hi; i++) see(T[i]); return; }
			const mid = (lo + hi) >> 1, d = p[k] - Q[T[mid] * 3 + k], n = (k + 1) % 3;
			see(T[mid]);
			if (d < 0) { go(lo, mid, n); if (d * d < bd) go(mid + 1, hi, n); } else { go(mid + 1, hi, n); if (d * d < bd) go(lo, mid, n); }
		};
		const see = (/** @type {number} */ u) => { const d = (Q[u * 3] - x) ** 2 + (Q[u * 3 + 1] - y) ** 2 + (Q[u * 3 + 2] - z) ** 2; if (d < bd && (!of || of[u] !== not)) { bd = d; v = u; } };
		go(0, T.length, 0);
		return { v, d: Math.sqrt(bd) };
	};
}

/**
 * @param {{positions: Float32Array, index: ArrayLike<number> | null}[]} parts all in the space of the bone heads
 * @param {any[]} bones {head, tail, limits?, wins?, radius?, still?}; still = never moves skin
 * @param {{softness?: number, small?: number, halves?: number[], ladders?: number[][]}} [opts] halves = bones whose joint has a helper that turns
 *   half as far (halfBones.js), helper k is bone `bones.length + k`; ladders = the limbs they stand in, each root to tip
 */
export function bodyWeights(parts, bones, opts = {}) {
	const soft = opts.softness ?? 0.9;
	const total = parts.reduce((n, p) => n + p.positions.length, 0), P = new Float32Array(total), base = [];
	let o = 0;
	for (const p of parts) { base.push(o / 3); P.set(p.positions, o); o += p.positions.length; }
	const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < total; i++) { const k = i % 3; if (P[i] < lo[k]) lo[k] = P[i]; if (P[i] > hi[k]) hi[k] = P[i]; }
	const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
	const { id, first } = weldAll(P, diag * 2e-5);
	// which side of a cut mouth a point was made for (mouthCut): the jaw's lip planes do not have to guess
	const lip = new Int8Array(first.length);
	parts.forEach((p, k) => { if (p.lip) for (let i = 0; i < p.lip.length; i++) if (p.lip[i]) lip[id[base[k] + i]] = p.lip[i]; });
	const n = first.length, Q = new Float32Array(n * 3);
	first.forEach((i, w) => { for (let k = 0; k < 3; k++) Q[w * 3 + k] = P[i * 3 + k]; });
	const near = Array.from({ length: n }, () => new Set()), up = new Int32Array(n).map((_, i) => i), area = new Float64Array(n);
	const root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
	parts.forEach((p, k) => {
		const T = p.index, m = (T ? T.length : p.positions.length / 3) / 3;
		for (let t = 0; t < m; t++) {
			const [a, b, c] = [0, 1, 2].map((e) => id[base[k] + (T ? T[t * 3 + e] : t * 3 + e)]);
			if (a === b || b === c || a === c) continue;
			near[a].add(b).add(c); near[b].add(a).add(c); near[c].add(a).add(b);
			up[root(b)] = root(a); up[root(c)] = root(a);
			const u = [0, 1, 2].map((e) => Q[b * 3 + e] - Q[a * 3 + e]), v = [0, 1, 2].map((e) => Q[c * 3 + e] - Q[a * 3 + e]);
			area[a] += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
		}
	});
	const pieces = new Map();
	for (let v = 0; v < n; v++) { const r = root(v), g = pieces.get(r) ?? { v: [], area: 0 }; g.v.push(v); g.area += area[v]; pieces.set(r, g); }
	const list = [...pieces.values()], most = list.reduce((m, g) => Math.max(m, g.area), 0);
	// skin = what has a shape of its own (a head or an ear made apart too); loose = eyes, claws, whiskers, hair cards
	const isSkin = (/** @type {any} */ g) => g.area >= most * (opts.small ?? 0.002);
	// a piece of its own that no bone runs through (a horn, a tooth, an eye) is hard, however large
	const span = (/** @type {any} */ g) => { const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity]; for (const v of g.v) for (let k = 0; k < 3; k++) { a[k] = Math.min(a[k], Q[v * 3 + k]); b[k] = Math.max(b[k], Q[v * 3 + k]); } return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); };
	const hasBone = (/** @type {any} */ g) => {
		const find = nearestIn(Q, g.v);
		return bones.some((b) => { if (b.still) return false; const l = Math.hypot(...[0, 1, 2].map((k) => b.tail[k] - b.head[k])); let n = 0; for (let i = 1; i <= 7; i++) if (find(b.head[0] + ((b.tail[0] - b.head[0]) * i) / 8, b.head[1] + ((b.tail[1] - b.head[1]) * i) / 8, b.head[2] + ((b.tail[2] - b.head[2]) * i) / 8, l * 0.3).v >= 0) n++; return n >= 4; });
	};
	const whole = new Set(list.filter((g) => isSkin(g) && g.area < most * 0.25 && !hasBone(g)));
	const skin = list.filter((g) => isSkin(g) && !whole.has(g)), loose = list.filter((g) => !isSkin(g) || whole.has(g));
	const body = skin.flatMap((g) => g.v), onBody = new Uint8Array(n);
	for (const v of body) onBody[v] = 1;

	/** each triangle as its long side a, b and the point over it; where under that point the side is met (0 to 1), and how high it stands */
	const trisOf = (/** @type {Uint8Array} */ on) => {
	const tall = /** @type {number[]} */ ([]), foot = /** @type {number[]} */ ([]);
	parts.forEach((p, k) => {
		const T = p.index, m = T ? T.length : p.positions.length / 3;
		for (let t = 0; t < m; t += 3) {
			const q = [0, 1, 2].map((e) => id[base[k] + (T ? T[t + e] : t + e)]);
			if (!on[q[0]] || q[0] === q[1] || q[1] === q[2] || q[0] === q[2]) continue;
			let best = 0, l = 0;
			for (let e = 0; e < 3; e++) { const a = q[e] * 3, b = q[(e + 1) % 3] * 3, d = (Q[a] - Q[b]) ** 2 + (Q[a + 1] - Q[b + 1]) ** 2 + (Q[a + 2] - Q[b + 2]) ** 2; if (d > l) { l = d; best = e; } }
			const a = q[best], b = q[(best + 1) % 3], c = q[(best + 2) % 3], d = [0, 1, 2].map((i) => Q[b * 3 + i] - Q[a * 3 + i]), g = [0, 1, 2].map((i) => Q[c * 3 + i] - Q[a * 3 + i]), at = (d[0] * g[0] + d[1] * g[1] + d[2] * g[2]) / l;
			const h = Math.hypot(g[0] - d[0] * at, g[1] - d[1] * at, g[2] - d[2] * at);
			// (one that is all but a line has no area to tear)
			if (h > Math.sqrt(l) * 0.01) { tall.push(a, b, c); foot.push(at, h); }
		}
	});
	return { tall, foot };
	};
	const tris = trisOf(onBody);

	const holds = () => Uint8Array.from(cur, (w) => (w > 0 ? 1 : 0));

	// how thick is the limb round each bone: the middle distance of the points nearest to it
	const seg = bones.map((b) => { const d = [0, 1, 2].map((k) => b.tail[k] - b.head[k]); return { d, l2: d[0] ** 2 + d[1] ** 2 + d[2] ** 2 }; });
	const dist = (v, j) => { const h = bones[j].head, { d, l2 } = seg[j], x = Q[v * 3] - h[0], y = Q[v * 3 + 1] - h[1], z = Q[v * 3 + 2] - h[2], t = l2 > 0 ? Math.max(0, Math.min(1, (x * d[0] + y * d[1] + z * d[2]) / l2)) : 0; return Math.hypot(x - d[0] * t, y - d[1] * t, z - d[2] * t); };
	// how far along a bone the point lies, 0 to 1
	const along = (v, j) => { const h = bones[j].head, { d, l2 } = seg[j]; return l2 > 0 ? Math.max(0, Math.min(1, ((Q[v * 3] - h[0]) * d[0] + (Q[v * 3 + 1] - h[1]) * d[1] + (Q[v * 3 + 2] - h[2]) * d[2]) / l2)) : 0; };
	const plane = (v, L) => {
		if (L.lip && lip[v]) return lip[v] > 0 ? 1 : 0;
		const d = (Q[v * 3] - L.at[0]) * L.dir[0] + (Q[v * 3 + 1] - L.at[1]) * L.dir[1] + (Q[v * 3 + 2] - L.at[2]) * L.dir[2];
		if (L.fan) {
			// behind the mouth's corner the edge opens like a fan, so the cheek bends instead of splitting
			const back = -((Q[v * 3] - L.at[0]) * L.fan[0] + (Q[v * 3 + 1] - L.at[1]) * L.fan[1] + (Q[v * 3 + 2] - L.at[2]) * L.fan[2]), s = back * 1.4;
			if (s > L.soft) return smooth((d + s / 2) / s);
		}
		return smooth(d / Math.max(EPS, L.soft));
	};
	const gate = (v, j) => { let g = 1; for (const L of bones[j].limits ?? []) { g *= plane(v, L); if (!g) return 0; } return g; };
	const live = bones.map((b, j) => j).filter((j) => !bones[j].still);
	const far = bones.map(() => /** @type {number[]} */ ([]));
	for (const v of body) { let b = -1, bd = Infinity; for (const j of live) { const d = dist(v, j); if (d < bd && gate(v, j) > 0) { bd = d; b = j; } } if (b >= 0) far[b].push(bd); }
	const R = bones.map((b, j) => b.radius ?? (far[j].length ? far[j].sort((x, y) => x - y)[Math.floor(far[j].length * (b.tube || b.limb ? 0.35 : 0.5))] : Math.sqrt(seg[j].l2) * 0.3));

	// a tube narrows from its own thickness to the next bone's
	const next1 = bones.map((b) => bones.findIndex((c) => c.parent === b.name && (c.tube || c.limb)));
	const thick = (v, j) => { const c = next1[j]; return c < 0 ? R[j] : R[j] + (Math.min(R[j], R[c]) * 1.2 - R[j]) * along(v, j); };

	const core = live.filter((j) => !bones[j].wins);
	const trunk = (v) => { let m = Infinity; for (const j of core) m = Math.min(m, dist(v, j) / Math.max(EPS, R[j])); return m; };

	const B = bones.length, W = new Float32Array(n * B), wide = new Float32Array(n);
	for (const v of body) {
		let sum = 0, wins = 0;
		for (const j of live) {
			const g = gate(v, j);
			if (!g) continue;
			const w = 1 / Math.max(dist(v, j) / Math.max(EPS, R[j]), 0.12) ** 5;
			// a bone that wins takes its share of the point outright; what its limits leave goes to the others
			if (bones[j].wins) {
				// a limb and the trunk each claim the skin that lies about one thickness away: the thigh is the leg's, the belly beside it the body's
				const near1 = dist(v, j) / Math.max(EPS, thick(v, j)), t = (bones[j].tube ? 1 - smooth((near1 - bones[j].tube[0]) / (bones[j].tube[1] - bones[j].tube[0])) : 1) * (bones[j].limb ? smooth((trunk(v) / Math.max(EPS, near1) - LIMB[0]) / (LIMB[1] - LIMB[0])) : 1);
				if (!t) continue;
				W[v * B + j] = w * g * t;
				wins += w;
			} else W[v * B + j] = w * g;
			sum += w * g;
		}
		if (wins > 0) {
			let g = 0, rest = 0;
			for (const j of live) if (bones[j].wins) g += W[v * B + j]; else rest += W[v * B + j];
			const share = rest > 0 ? g / wins : 1; // 0..1, how far inside its limits
			for (const j of live) W[v * B + j] *= bones[j].wins ? share / Math.max(EPS, g) : (1 - share) / Math.max(EPS, rest);
		} else if (sum > 0) for (const j of live) W[v * B + j] /= sum;
		else { let b = live[0], bd = Infinity; for (const j of live) { const d = dist(v, j); if (d < bd) { bd = d; b = j; } } W[v * B + b] = 1; }
		for (const j of live) wide[v] += W[v * B + j] * R[j];
	}
	// two pieces of skin that lie against each other (a head set into a neck) spread into each other
	const nearest = nearestIn(Q, body);
	if (skin.length > 1) {
		const piece = new Int32Array(n).fill(-1), links = [];
		skin.forEach((g, i) => { for (const v of g.v) piece[v] = i; });
		for (const v of body) {
			let e = 0;
			for (const u of near[v]) e = Math.max(e, Math.hypot(Q[v * 3] - Q[u * 3], Q[v * 3 + 1] - Q[u * 3 + 1], Q[v * 3 + 2] - Q[u * 3 + 2]));
			const hit = nearest(Q[v * 3], Q[v * 3 + 1], Q[v * 3 + 2], e, piece, piece[v]);
			if (hit.v >= 0) links.push(v, hit.v);
		}
		for (let i = 0; i < links.length; i += 2) { near[links[i]].add(links[i + 1]); near[links[i + 1]].add(links[i]); }
	}
	// spread over the surface: as wide as the limb is thick, however fine the mesh is
	const edge = new Float32Array(n), nb = near.map((s) => Int32Array.from(s));
	// a knee or a hock takes twice that: a leg is thin, and a deep bend over a short stretch folds the skin behind it inside out
	const softAt = new Float32Array(n).fill(soft);
	if (bones.some((b) => b.limb)) for (const v of body) softAt[v] = soft * (1 + (KNEE - 1) * smooth((trunk(v) - 1.8) / 1.35));
	let need = 0;
	for (const v of body) { let s = 0; for (const u of nb[v]) s += Math.hypot(Q[v * 3] - Q[u * 3], Q[v * 3 + 1] - Q[u * 3 + 1], Q[v * 3 + 2] - Q[u * 3 + 2]); edge[v] = s / (nb[v].length || 1); need = Math.max(need, (softAt[v] * wide[v]) ** 2 / Math.max(EPS, edge[v] ** 2)); }
	const steps = Math.max(1, Math.min(MOST, Math.ceil(need / 0.8)));
	// `steps` rounds of averaging, done in about its square root: the same power of the averaging step, written as a short
	// Chebyshev sum (what is left out weighs under a thousandth)
	const rounds = Math.min(steps, Math.ceil(Math.sqrt(2 * steps * Math.log(2000)))), part = new Float64Array(rounds + 1);
	let c = 1;
	for (let i = 1, half = (steps - (steps % 2)) / 2; i <= half; i++) c *= (half + (steps % 2) + i) / i / 4; // C(steps, half) / 2^(2 half)
	if (steps % 2) c /= 2;
	for (let k = steps % 2; k <= rounds; k += 2) { part[k] = (k ? 2 : 1) * c; c *= (steps - k) / (steps + k + 2); }
	const whole1 = part.reduce((x, y) => x + y, 0), rate = new Float32Array(n);
	for (const v of body) rate[v] = Math.min(0.8, (softAt[v] * wide[v]) ** 2 / Math.max(EPS, edge[v] ** 2) / steps);
	const cur = new Float32Array(W.length);
	let was = W, now = W.slice(), next = new Float32Array(W.length);
	for (let k = 0; k <= rounds; k++) {
		if (k) {
			const two = k > 1 ? 2 : 1;
			for (const v of body) {
				const r = rate[v], l = nb[v], f = (two * r) / (l.length || 1), a = v * B;
				for (let j = 0; j < B; j++) next[a + j] = now[a + j] * two * (1 - r) - (two > 1 ? was[a + j] : 0);
				for (const u of l) for (let j = 0, b = u * B; j < B; j++) next[a + j] += now[b + j] * f;
			}
			[was, now, next] = [now, next, was];
		}
		if (part[k]) { const f = part[k] / whole1; for (const v of body) for (let j = 0, a = v * B; j < B; j++) cur[a + j] += now[a + j] * f; }
	}
	// a leg with a `ring` comes out of the body as a tube (a bird's: its thigh lies inside the body). Round the place where it comes out the
	// spreading leaves a wide band of belly that half follows the leg, a tent at every step. So there the share is set outright: within
	// ring[0] of the bone (in the leg's own thicknesses) the skin is the leg's, beyond ring[1] the body's, and along the bone the leg takes
	// over within ring[2] thicknesses below the place where the tube starts. The belly keeps its own shape; further down the leg nothing changes
	for (const j of live) {
		const rg = bones[j].limb ? bones[j].ring : null;
		if (!rg) continue;
		const own = [j];
		for (let c = j; ;) { const p = bones.findIndex((b) => b.name === bones[c].parent); if (p < 0 || !bones[p].limb) break; own.push(p); c = p; }
		for (let c = j; ;) { const k = bones.findIndex((b) => b.parent === bones[c].name && b.limb); if (k < 0) break; own.push(k); c = k; }
		// where the tube starts: the highest place along the bone that has skin close round it
		const ts = [];
		for (const v of body) if (gate(v, j) > 0.5 && dist(v, j) / Math.max(EPS, thick(v, j)) < rg[0]) ts.push(along(v, j));
		if (!ts.length) continue;
		ts.sort((x, y) => x - y);
		const t0 = ts[Math.floor(ts.length * 0.03)], long = Math.sqrt(seg[j].l2);
		for (const v of body) {
			const a = v * B, g = gate(v, j);
			let L = 0, top = 0, all = 0;
			for (const k of own) { L += cur[a + k]; top = Math.max(top, cur[a + k]); }
			// not where another bone of the leg leads (the foot below the hock), and not above the leg's own limits
			if (!g || (L > 1e-6 && cur[a + j] < top)) continue;
			for (const k of live) all += cur[a + k];
			if (!(all > 1e-6)) continue;
			const th = Math.max(EPS, thick(v, j)), down = (along(v, j) - t0) * long / th, was = L / all;
			const tube = Math.min(1, g * 1.5) * (1 - smooth((dist(v, j) / th - rg[0]) / (rg[1] - rg[0]))) * smooth(down / rg[2]);
			// only where the leg leaves the body: 2.5 to 4 thicknesses further down it is as the spreading left it
			const T = was + (tube - was) * (1 - smooth((down - 2.5) / 1.5));
			if (L < 1e-6 && T < 1e-6) continue;
			const rest = all - L;
			if (L > 1e-6) for (const k of own) cur[a + k] *= T * all / L; else cur[a + j] = T * all;
			if (rest > 1e-6) { for (const k of live) if (!own.includes(k)) cur[a + k] *= (1 - T) * all / rest; }
			else if (T < 1) { let b = core[0], bd = Infinity; for (const k of core) { const d = dist(v, k) / Math.max(EPS, R[k]); if (d < bd) { bd = d; b = k; } } cur[a + b] += (1 - T) * all; }
		}
	}
	const stiff = headStiff({ Q, cur, B, bones, points: body, lip });
	// beside a leg the trunk keeps two bones, or five of about the same weight meet at the groin and four slots cannot hold them.
	// Which two: the place on the spine (hips 0, spine 1, chest 2 ...) that the weights point to, shared by the bones on either side of it
	const spine = live.filter((j) => bones[j].chain !== undefined).sort((x, y) => bones[x].chain - bones[y].chain), legs = live.filter((j) => bones[j].limb);
	if (legs.length && spine.length > 2) for (const v of body) {
		const a = v * B;
		let leg = 0, all = 0, at = 0;
		for (const j of legs) leg += cur[a + j];
		spine.forEach((j, i) => { all += cur[a + j]; at += cur[a + j] * i; });
		const f = smooth(leg / 0.15);
		if (!f || all < 1e-4) continue;
		at /= all;
		// and of the legs the two strongest: what the third has comes off all of them and goes to the trunk (not at a knee, where no trunk is)
		let l0 = 0, l1 = 0, l2 = 0;
		for (const j of legs) { const w = cur[a + j]; if (w > l0) { l2 = l1; l1 = l0; l0 = w; } else if (w > l1) { l2 = l1; l1 = w; } else if (w > l2) l2 = w; }
		const off = l2 * smooth(all / 0.3);
		if (off > 1e-4) for (const j of legs) { const w = Math.min(cur[a + j], off); cur[a + j] -= w; all += w; }
		const was1 = spine.reduce((x, j) => x + cur[a + j], 0) || 1;
		spine.forEach((j, i) => { cur[a + j] = (cur[a + j] / was1 * (1 - f) + Math.max(0, 1 - Math.abs(at - i)) * f) * all; });
	}
	/** the limbs with their helpers: helper k is bone B + k */
	const ladders = (opts.halves ?? []).length ? (opts.ladders ?? []).map((/** @type {number[]} */ L) => L.map((j) => { const k = opts.halves.indexOf(j); return { j, h: k < 0 ? -1 : B + k }; })).filter((L) => L.some((r) => r.h >= 0)) : [], all = B + (opts.halves?.length ?? 0), row = new Float32Array(all);
	/** what the bones and helpers hold of a point, a limb on two rungs beside each other at most, into `row` */
	const rungs = (/** @type {number} */ v) => {
		row.fill(0);
		for (let j = 0; j < B; j++) row[j] = cur[v * B + j];
		for (const L of ladders) {
			let sum1 = 0, at = 0;
			for (let i = 0; i < L.length; i++) { sum1 += row[L[i].j]; at += row[L[i].j] * i; row[L[i].j] = 0; }
			if (sum1 < 1e-5) continue;
			at /= sum1;
			const i = Math.min(L.length - 2, Math.floor(at)), t = at - i, h = L[i + 1].h;
			if (h < 0) { row[L[i].j] += sum1 * (1 - t); row[L[i + 1].j] += sum1 * t; }
			else { const m = Math.min(t, 1 - t); row[L[i].j] += sum1 * (1 - t - m); row[L[i + 1].j] += sum1 * (t - m); row[h] += sum1 * 2 * m; }
		}
	};
	const keeper = fourHolder(cur, B, ladders);
	const above = new Map(ladders.flatMap((L) => L.flatMap((x, i) => (x.h >= 0 && i ? [[x.h, [L[i - 1].j, x.j]]] : []))));
	/** cut to the four a point can hold, in the bones' own numbers again; `all1` = write back the points that hold fewer too, a limb on two rungs */
	const cutToFour = (all1 = false) => {
		for (const v of body) {
			rungs(v);
			const top = [-1, -1, -1, -1, -1];
			for (let j = 0; j < all; j++) { if (row[j] <= 0) continue; let q = j; for (let k = 0; k < 5; k++) if (top[k] < 0 || row[q] > row[top[k]]) { const x = top[k]; top[k] = q; q = x; if (q < 0) break; } }
			const fifth = top[4] < 0 ? 0 : row[top[4]];
			if (fifth < 1e-4 && !all1) continue;
			let sum = 0;
			for (let k = 0; k < 4; k++) if (top[k] >= 0) sum += row[top[k]] - fifth;
			if (sum < 0.05) continue;
			for (let j = 0; j < B; j++) cur[v * B + j] = 0;
			for (let k = 0; k < 4; k++) { if (top[k] < 0) break; const w = (row[top[k]] - fifth) / sum, two = above.get(top[k]); if (two) for (const j of two) cur[v * B + j] += w / 2; else cur[v * B + top[k]] += w; }
		}
	};
	// where the jaw pulls the skin most, taken before the mending: a loose piece there has nothing to hold on to
	const jaws = live.filter((j) => bones[j].limits?.some((/** @type {any} */ L) => L.fan || L.lip));
	const pull = new Float32Array(n);
	if (jaws.length) for (const g of skin) for (const v of g.v) for (const u of near[v]) {
		const e = Math.hypot(Q[v * 3] - Q[u * 3], Q[v * 3 + 1] - Q[u * 3 + 1], Q[v * 3 + 2] - Q[u * 3 + 2]) || EPS;
		for (const j of jaws) { const h = bones[j].head, d = Math.abs(cur[v * B + j] - cur[u * B + j]) * Math.hypot(Q[v * 3] - h[0], Q[v * 3 + 1] - h[1], Q[v * 3 + 2] - h[2]) * 0.5 / e; if (1 + d > pull[v]) pull[v] = 1 + d; }
	}
	if (ladders.length) shortBend({ Q, cur, B, points: body, bones, ladders, dist, R });
	cutToFour(ladders.length > 0);
	const poses = testBends(bones, bones.map((b) => bones.findIndex((c) => c.name === b.parent)), opts.ladders ?? [], opts.halves ?? []);
	const mend = (/** @type {number[]} */ points, /** @type {{tall: number[], foot: number[]}} */ t) => { const own = holds(); return mendBends({ Q, cur, B, points, near: nb, tris: t, poses, held: (v) => { rungs(v); return row; }, keep: keeper(own), own }); };
	mend(body.filter((v) => !stiff[v]), tris);
	/** pieces that bend along with the skin under them */
	const rides = /** @type {number[]} */ ([]);
	// the holes in the skin: every closed run of open edges, the lips of a cut mouth left out
	const openings = (() => {
		const own = new Uint8Array(n), used = new Map(), to = new Map(), out = [];
		for (const g of skin) for (const v of g.v) own[v] = 1;
		parts.forEach((p, k) => {
			const T = p.index, m = T ? T.length : p.positions.length / 3;
			for (let t = 0; t < m; t += 3) {
				const q = [0, 1, 2].map((e) => id[base[k] + (T ? T[t + e] : t + e)]);
				if (!own[q[0]] || q[0] === q[1] || q[1] === q[2] || q[0] === q[2]) continue;
				for (let e = 0; e < 3; e++) { const a = Math.min(q[e], q[(e + 1) % 3]), b = Math.max(q[e], q[(e + 1) % 3]); used.set(a * n + b, (used.get(a * n + b) ?? 0) + 1); }
			}
		});
		for (const [e, c] of used) if (c === 1) { const a = Math.floor(e / n), b = e % n; if (lip[a] || lip[b]) continue; (to.get(a) ?? to.set(a, []).get(a)).push(b); (to.get(b) ?? to.set(b, []).get(b)).push(a); }
		const seen = new Set();
		for (const a of to.keys()) if (!seen.has(a)) {
			const run = [a];
			seen.add(a);
			for (let i = 0; i < run.length; i++) for (const b of to.get(run[i])) if (!seen.has(b)) { seen.add(b); run.push(b); }
			out.push(run);
		}
		return out;
	})();
	// loose bits ride on the skin: a speck or a flat card (a scale, a hair) takes the skin's weights where it touches, a strut
	// lying along the skin (a wing's finger) bends with it, and a solid thing held at one end (a horn, a fang, a claw, an eye)
	// is hard: it follows ONE bone, the one that leads the skin at its thick end
	// (the largest first: a scale beside an eye takes the skin as the eye left it)
	const lay = loosePiece({ Q, B, cur, poses, held: (v) => { rungs(v); return row; } });
	for (const g of loose.sort((x, y) => y.area - x.area)) {
		const l = span(g), at = (/** @type {number} */ v) => [Q[v * 3], Q[v * 3 + 1], Q[v * 3 + 2]], to = (/** @type {number[]} */ p, /** @type {number[]} */ q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
		const c = [0, 1, 2].map((k) => g.v.reduce((x, v) => x + Q[v * 3 + k], 0) / g.v.length), away = (/** @type {number[]} */ p) => { let m = -1, w = p; for (const v of g.v) { const q = at(v), d = to(q, p); if (d > m) { m = d; w = q; } } return w; };
		const a = away(c), b = away(a), ab = [0, 1, 2].map((k) => b[k] - a[k]), L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1;
		// off the long axis: how wide, and how thick across that
		const off = g.v.map((v) => { const q = at(v).map((x, k) => x - a[k]), t = (q[0] * ab[0] + q[1] * ab[1] + q[2] * ab[2]) / L2; return { v, t, o: q.map((x, k) => x - ab[k] * t) }; });
		const far1 = off.reduce((x, y) => (Math.hypot(...y.o) > Math.hypot(...x.o) ? y : x)).o, wl = Math.hypot(...far1) || 1, n3 = [ab[1] * far1[2] - ab[2] * far1[1], ab[2] * far1[0] - ab[0] * far1[2], ab[0] * far1[1] - ab[1] * far1[0]], nl = Math.hypot(...n3) || 1;
		let t0 = Infinity, t1 = -Infinity;
		for (const q of off) { const d = (q.o[0] * n3[0] + q.o[1] * n3[1] + q.o[2] * n3[2]) / nl; if (d < t0) t0 = d; if (d > t1) t1 = d; }
		const flat = t1 - t0 < wl * 0.3 && l < diag * 0.12;
		if (flat || (l < diag * 0.018 && wl > l * 0.3)) {
			let u = -1, d = Infinity;
			for (const v of g.v) { const h = nearest(Q[v * 3], Q[v * 3 + 1], Q[v * 3 + 2], d); if (h.v >= 0 && h.d < d) { d = h.d; u = h.v; } }
			if (l > diag * 0.01 && lay(g.v, g.v.map((v) => nearest(Q[v * 3], Q[v * 3 + 1], Q[v * 3 + 2], l * 0.5).v))) continue;
			for (const v of g.v) for (let j = 0; j < B; j++) cur[v * B + j] = cur[u * B + j];
			continue;
		}
		const hits = off.map((q) => ({ ...q, ...{ h: nearest(Q[q.v * 3], Q[q.v * 3 + 1], Q[q.v * 3 + 2]) } })), bins = [0, 1, 2, 3, 4].map((i) => hits.some((q) => Math.min(4, Math.floor(q.t * 5)) === i && q.h.d < Math.max(wl, l * 0.03)));
		// a long piece that touches the skin from end to end (a wing's finger, a belly plate) is not held at one end: it bends along
		// what lies on the head or the jaw is as hard as they are
		const who = headOf(bones), skull = who && hits.reduce((x, q) => { for (let j = 0; j < B; j++) if (who.on[j]) x += cur[q.h.v * B + j]; return x; }, 0) > hits.length * 0.97;
		const along = !skull && l > diag * 0.05 && bins.every(Boolean) && hits.every((q) => q.h.d < l * 0.12);
		if (along || (!skull && l > wl * 6 && bins.filter(Boolean).length > 3)) { for (const q of hits) for (let j = 0; j < B; j++) cur[q.v * B + j] = cur[q.h.v * B + j]; rides.push(...g.v); continue; }
		const end = (/** @type {typeof hits} */ s) => { const m = [0, 1, 2].map((k) => s.reduce((x, q) => x + q.o[k], 0) / (s.length || 1)); return s.reduce((x, q) => Math.max(x, to(q.o, m)), 0); };
		const A = hits.filter((q) => q.t < 0.2), Z = hits.filter((q) => q.t > 0.8), ra = end(A), rz = end(Z), foot = ra > rz * 1.4 ? A : rz > ra * 1.4 ? Z : hits, sum = new Float64Array(B);
		for (const q of foot.sort((x, y) => x.h.d - y.h.d).slice(0, Math.max(3, foot.length >> 1))) for (let j = 0; j < B; j++) sum[j] += cur[q.h.v * B + j];
		let one = live[0];
		for (const j of live) if (sum[j] > sum[one]) one = j;
		// a tongue lies in the lower jaw, whichever lip is nearer: a long piece in front of the corner of the mouth, between the two
		if (skull && who.jaw >= 0 && one === who.head) {
			const J = bones[who.jaw], JL = Math.hypot(...[0, 1, 2].map((k) => J.tail[k] - J.head[k])), side = (/** @type {number} */ j) => { let m = Infinity; for (const v of body) if (stiff[v] && cur[v * B + j] > 0.5) m = Math.min(m, to(at(v), c)); return m; };
			const h0 = bones[who.head], d1 = [0, 1, 2].map((k) => h0.tail[k] - h0.head[k]), d2 = [0, 1, 2].map((k) => J.tail[k] - J.head[k]), over = [d1[1] * d2[2] - d1[2] * d2[1], d1[2] * d2[0] - d1[0] * d2[2], d1[0] * d2[1] - d1[1] * d2[0]], ol = Math.hypot(...over), aside = ol ? Math.abs(over.reduce((x, y, k) => x + y * (c[k] - J.head[k]), 0)) / ol : Infinity;
			if (aside < JL * 0.06 && l > JL * 0.3 && dist(g.v[0], who.jaw) < JL * 0.35 && side(who.jaw) < JL * 0.12 && side(who.head) < JL * 0.12) one = who.jaw;
		}
		// a small spike on the back or the tail, where two bones share the skin: all of it takes the mix at its foot, or it comes off as they bend
		const all = sum.reduce((x, y) => x + y, 0) || 1;
		if (!skull && l < diag * 0.06 && sum[one] < all * 0.95 && live.reduce((x, j) => x + (BACK.test(bones[j].name) ? sum[j] : 0), 0) > all * 0.9) {
			const four = [...live].sort((x, y) => sum[y] - sum[x]).slice(0, 4), t = four.reduce((x, j) => x + sum[j], 0);
			for (const v of g.v) { cur.fill(0, v * B, v * B + B); for (const j of four) cur[v * B + j] = sum[j] / t; }
			continue;
		}
		for (const v of g.v) for (let j = 0; j < B; j++) cur[v * B + j] = j === one ? 1 : 0;
		// a hole in the skin that a hard piece covers (an eye in its socket) goes with that piece, or a slit opens under
		// the eye when the cheek follows the jaw
		for (const hole of openings) {
			if (hole.length < 6) continue;
			const P = hole.map(at), size = P.reduce((m, p) => Math.max(m, to(p, P[0])), 0), wide = size * SOCKET;
			if (l < size * 0.7 || l > size * 3 || P.filter((p) => g.v.some((u) => to(at(u), p) < size * COVER)).length < P.length * 0.9) continue;
			// (nothing to do where the edge already moves with it: the coat round a fox's eye stays as smooth as it was)
			if (hole.every((v) => cur[v * B + one] > LOOSE)) continue;
			for (const s of skin) for (const v of s.v) {
				const q = at(v);
				if (stiff[v] || to(q, c) > l + wide) continue;
				let d = Infinity;
				for (const p of P) d = Math.min(d, to(q, p));
				const f = 1 - smooth(d / wide);
				if (f > 0) for (let j = 0; j < B; j++) cur[v * B + j] += ((j === one ? 1 : 0) - cur[v * B + j]) * f;
			}
		}
	}
	// (each of their points took the skin nearest to it, and two points beside each other can meet quite different skin)
	if (rides.length) { const on = new Uint8Array(n); for (const v of rides) on[v] = 1; mend(rides, trisOf(on)); }
	const stray = new Uint8Array(n);
	if (jaws.length) for (const g of loose) if (span(g) < diag * STRAY[0]) {
		let d = Infinity, u = -1;
		for (const v of g.v) { const h = nearest(Q[v * 3], Q[v * 3 + 1], Q[v * 3 + 2], d); if (h.v >= 0 && h.d < d) { d = h.d; u = h.v; } }
		if (u >= 0 && [...near[u]].reduce((m, v) => Math.max(m, pull[v]), pull[u]) > STRAY[1]) for (const v of g.v) stray[v] = 1;
	}
	// four a point
	const J4 = new Uint16Array(n * 4), W4 = new Float32Array(n * 4);
	for (let v = 0; v < n; v++) {
		let sum = 0;
		rungs(v);
		for (let k = 0; k < 4; k++) { let b = -1, bw = 1e-4; for (let j = 0; j < all; j++) if (row[j] > bw) { bw = row[j]; b = j; } if (b < 0) break; J4[v * 4 + k] = b; W4[v * 4 + k] = bw; sum += bw; row[b] = 0; }
		// what the fifth bone has comes off all four, so a bone fades out before it is dropped: cut off plainly, neighbours
		// drop different bones and the skin steps
		if (W4[v * 4 + 3] > 0) {
			let fifth = 0;
			for (let j = 0; j < all; j++) if (row[j] > fifth) fifth = row[j];
			if (sum - fifth * 4 > sum * 0.05) { sum = 0; for (let k = 0; k < 4; k++) sum += W4[v * 4 + k] -= fifth; }
		}
		for (let k = 0; k < 4; k++) W4[v * 4 + k] /= sum || 1;
		if (!sum) { J4[v * 4] = live[0]; W4[v * 4] = 1; }
	}
	return {
		// per part, 1 for the points of stray pieces: the caller decides whether to leave them out
		stray: parts.map((p, k) => Uint8Array.from({ length: p.positions.length / 3 }, (_, i) => stray[id[base[k] + i]])),
		steps, pieces: skin.length, loose: loose.length, radius: R,
		parts: parts.map((p, k) => { const m = p.positions.length / 3, a = new Uint16Array(m * 4), w = new Float32Array(m * 4); for (let i = 0; i < m; i++) for (let e = 0; e < 4; e++) { a[i * 4 + e] = J4[id[base[k] + i] * 4 + e]; w[i * 4 + e] = W4[id[base[k] + i] * 4 + e]; } return { skinIndex: a, skinWeight: w }; })
	};
}

/**
 * With `own`, the bones each point holds, a point stays within the four it can hold: a neighbour's bone is taken while there
 * is room for it (on a limb only the rung beside the one it has), and what finds no room goes back to the others.
 * Without that, a point is stuck with the bones it came with, and the skin steps where its neighbours have others.
 * @param {Float32Array} cur the weights, B a point @param {number} B @param {{j: number}[][]} ladders the limbs from root to tip
 * @returns {(own: Uint8Array | null) => (at: number) => void} at = where the point's weights begin
 */
export function fourHolder(cur, B, ladders) {
	const ladderOf = Array.from({ length: B }, (_, j) => ladders.findIndex((L) => L.some((r) => r.j === j)));
	return (own) => (a) => {
		if (!own) return;
		let fresh = false, sum = 0, was = 0;
		for (let j = 0; j < B; j++) { if (cur[a + j] < 1e-5) own[a + j] = 0; else if (!own[a + j]) fresh = true; }
		if (fresh) {
			/** how many rungs of a limb the point holds */
			const rungsOf = (/** @type {{j: number}[]} */ L) => L.reduce((c, r) => c + own[a + r.j], 0);
			let used = ladders.reduce((c, L) => c + Math.min(2, rungsOf(L)), 0);
			for (let j = 0; j < B; j++) if (own[a + j] && ladderOf[j] < 0) used++;
			while (used < 4) {
				let b = -1, bw = 1e-4;
				for (let j = 0; j < B; j++) if (!own[a + j] && cur[a + j] > bw) {
					if (ladderOf[j] >= 0) { const L = ladders[ladderOf[j]], i = L.findIndex((r) => r.j === j), c = rungsOf(L); if (c > 1 || (c === 1 && !(i > 0 && own[a + L[i - 1].j]) && !(i < L.length - 1 && own[a + L[i + 1].j]))) continue; }
					bw = cur[a + j];
					b = j;
				}
				if (b < 0) break;
				own[a + b] = 1;
				used++;
			}
		}
		// what a limb's bone has to give up stays on that limb, at the nearest rung: shared out to all, it would hang a paw on the chest
		for (const L of ladders) for (let i = 0; i < L.length; i++) { const x = a + L[i].j; if (own[x] || !cur[x]) continue; let to = -1; for (let k = 0; k < L.length; k++) if (own[a + L[k].j] && (to < 0 || Math.abs(k - i) < Math.abs(to - i))) to = k; if (to >= 0) { cur[a + L[to].j] += cur[x]; cur[x] = 0; } }
		for (let j = 0; j < B; j++) { was += cur[a + j]; if (!own[a + j]) cur[a + j] = 0; else sum += cur[a + j]; }
		if (sum > 1e-6) for (let j = 0; j < B; j++) cur[a + j] *= was / sum;
	};
}
