// @ts-nocheck
// A2 (prototype) - WEIGHTS FOR A WHOLE BODY (a LEAF: no three). `weightsCore.heatWeights` weighs one mesh alone, seeds from
// the nearest bone and spreads every joint by the same number of steps. Here all the parts of one body are weighed as ONE
// surface: points two parts share get one weight, loose bits (eyes, claws, hair cards) ride on the skin under them, a bone
// may carry limits (planes it fades in behind), and a joint is as soft as the limb is thick.

import { bladeSkin } from './bladeSkin.js';
import { mendBends, testBends } from './bendMend.js';

const EPS = 1e-9;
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
/** how much longer an edge of the skin may get, in its own lengths, when one joint makes a right angle */
const EASE = 1.5;
/** a step of the easing goes this much past the middle: it settles in fewer rounds */
const OVER = 1.5;
/** easing spreads the skin over more bones, a point holds four, and cutting down to four makes new steps: the two take turns */
const TURNS = 10;
/** the rounds of easing in each turn, and at the end, when no point may hold more than four bones */
const ROUNDS = [30, 200];
/** how far a jaw opens, as a share of a right angle */
const JAW = 0.33;
/** a point that gives this much to the trunk or another limb is moved by the first bone of a limb only */
const ROOT = 0.5;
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
	const tris = trisOf(onBody), { tall, foot } = tris;

	const holds = () => Uint8Array.from(cur, (w) => (w > 0 ? 1 : 0));

	/**
	 * No edge may be pulled longer than about 1 + `most` times when one joint makes a right angle: where the weights of two
	 * neighbours are further apart than that they are moved towards each other, a little on both sides, until it holds.
	 * What counts is the share of everything that hangs on a joint, times how far the skin lies from it.
	 */
	const easeSkin = (/** @type {number} */ most, /** @type {number} */ rounds, /** @type {Uint8Array | null} */ own = null) => {
		const keep = keeper(own);
		const up1 = bones.map((b) => bones.findIndex((c) => c.name === b.parent)), depth = bones.map((_, j) => { let d = 0; for (let i = up1[j]; i >= 0; i = up1[i]) d++; return d; });
		const inOrder = bones.map((_, j) => j).sort((a, b) => depth[b] - depth[a]); // tips first
		const turns = new Float32Array(B); // how far it can turn: 1 = a right angle, 0 = its edge is left alone
		for (const j of live) if (up1[j] >= 0) turns[j] = (bones[j].limits ?? []).some((/** @type {any} */ L) => L.fan || L.lip) ? JAW : 1;
		// a plane somebody drew for a bone is an edge they want: left as it is (the preset's own planes are only where a bone starts)
		const drawn = live.filter((j) => bones[j].limits?.length && !bones[j].limb && !bones[j].tube && !bones[j].ear && bones[j].chain === undefined && !bones[j].limits.some((/** @type {any} */ L) => L.fan || L.lip));
		const S = new Float32Array(B), H = bones.map((b) => b.head);
		/** how far S, a step between neighbours of length e at x y z, pulls the skin @type {(x: number, y: number, z: number, e: number) => number} */
		const pulled = (x, y, z, e) => {
			let any = false, most1 = 0;
			for (let j = 0; j < B; j++) if (S[j] > 1e-4 || S[j] < -1e-4) { any = true; break; }
			if (!any) return 0;
			for (const j of drawn) if (Math.abs(S[j]) > 0.01) return 0;
			under.set(S);
			for (const j of inOrder) {
				const d = under[j];
				if (d === 0) continue;
				if (up1[j] >= 0) under[up1[j]] += d;
				if (!turns[j] || (d < 1e-4 && d > -1e-4)) continue;
				const h = H[j], w = (d * turns[j]) ** 2 * ((x - h[0]) ** 2 + (y - h[1]) ** 2 + (z - h[2]) ** 2);
				if (w > most1) most1 = w;
			}
			return (Math.sqrt(most1) * 1.414) / e;
		};
		const under = new Float32Array(B), moved = new Uint8Array(n);
		let list = body;
		for (const v of body) moved[v] = 1;
		for (let round = 0; round < rounds && list.length; round++) {
			/** @type {number[]} */
			const again = [], mark = new Uint8Array(n), hit = (/** @type {number} */ v) => { if (!mark[v]) { mark[v] = 1; again.push(v); } };
			for (const v of list) for (const u of nb[v]) {
				if (moved[u] && u < v) continue; // the pair is done from its other end
				const a = v * B, b = u * B, x = (Q[v * 3] + Q[u * 3]) / 2, y = (Q[v * 3 + 1] + Q[u * 3 + 1]) / 2, z = (Q[v * 3 + 2] + Q[u * 3 + 2]) / 2;
				for (let j = 0; j < B; j++) S[j] = cur[a + j] - cur[b + j];
				const pull1 = pulled(x, y, z, Math.hypot(Q[v * 3] - Q[u * 3], Q[v * 3 + 1] - Q[u * 3 + 1], Q[v * 3 + 2] - Q[u * 3 + 2]) || EPS);
				if (pull1 <= most * 1.02) continue;
				const f = ((1 - most / pull1) / 2) * OVER;
				for (let j = 0; j < B; j++) { const d = S[j] * f; cur[a + j] -= d; cur[b + j] += d; }
				keep(a); keep(b);
				hit(v); hit(u);
			}
			// across a triangle: its top point against the place under it on its long side. In a thin one that is a far shorter way
			// than any of its edges
			for (let t = 0; t < tall.length; t += 3) {
				const a = tall[t], b = tall[t + 1], c = tall[t + 2];
				if (!moved[a] && !moved[b] && !moved[c] && !mark[a] && !mark[b] && !mark[c]) continue;
				const at = foot[(t / 3) * 2], A = a * B, C = b * B, V = c * B;
				for (let j = 0; j < B; j++) S[j] = cur[V + j] - cur[A + j] * (1 - at) - cur[C + j] * at;
				const pull1 = pulled(Q[c * 3], Q[c * 3 + 1], Q[c * 3 + 2], foot[(t / 3) * 2 + 1]);
				if (pull1 <= most * 1.02) continue;
				const f = 1 - most / pull1;
				for (let j = 0; j < B; j++) cur[V + j] -= S[j] * f;
				keep(V);
				hit(c);
			}
			for (const v of list) moved[v] = 0;
			for (const v of again) moved[v] = 1;
			list = again;
		}
		for (const v of list) moved[v] = 0;
	};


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
	// before the easing and the mending, so both see it
	bladeSkin({ Q, cur, B, bones, points: body });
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
	// skin that is partly the trunk's lies at the root of a limb: of that limb only the first bone can move it, not the shin
	// (a belly that hangs on the knee swings twice as far as it should)
	const roots = () => { for (const L of opts.ladders ?? []) {
		if (bones[L[0]].chain !== undefined || !bones.some((b) => b.name === bones[L[0]].parent)) continue;
		for (const v of body) {
			let own = 0;
			for (const j of L) own += cur[v * B + j];
			if (own < 1e-4) continue;
			// a ceiling, not a share taken off: it runs several times and has to say the same each time
			const past = own - cur[v * B + L[0]], most = own * (1 - smooth((1 - own) / ROOT));
			if (past > most) for (let i = 1; i < L.length; i++) { const w = cur[v * B + L[i]] * (1 - most / past); cur[v * B + L[i]] -= w; cur[v * B + L[0]] += w; }
		}
	} };
	// where the jaw pulls the skin most, taken before the easing softens it: a loose piece there has nothing to hold on to
	const jaws = live.filter((j) => bones[j].limits?.some((/** @type {any} */ L) => L.fan || L.lip));
	const pull = new Float32Array(n);
	if (jaws.length) for (const g of skin) for (const v of g.v) for (const u of near[v]) {
		const e = Math.hypot(Q[v * 3] - Q[u * 3], Q[v * 3 + 1] - Q[u * 3 + 1], Q[v * 3 + 2] - Q[u * 3 + 2]) || EPS;
		for (const j of jaws) { const h = bones[j].head, d = Math.abs(cur[v * B + j] - cur[u * B + j]) * Math.hypot(Q[v * 3] - h[0], Q[v * 3 + 1] - h[1], Q[v * 3 + 2] - h[2]) * 0.5 / e; if (1 + d > pull[v]) pull[v] = 1 + d; }
	}
	for (let i = 0; i < TURNS; i++) { roots(); cutToFour(); easeSkin(EASE, ROUNDS[0]); }
	roots();
	cutToFour(true);
	easeSkin(EASE, ROUNDS[1], holds());
	const poses = testBends(bones, bones.map((b) => bones.findIndex((c) => c.name === b.parent)), opts.ladders ?? [], opts.halves ?? []);
	const mend = (/** @type {number[]} */ points, /** @type {{tall: number[], foot: number[]}} */ t) => { const own = holds(); return mendBends({ Q, cur, B, points, near: nb, tris: t, poses, held: (v) => { rungs(v); return row; }, keep: keeper(own), own }); };
	mend(body, tris);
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
			for (const v of g.v) for (let j = 0; j < B; j++) cur[v * B + j] = cur[u * B + j];
			continue;
		}
		const hits = off.map((q) => ({ ...q, ...{ h: nearest(Q[q.v * 3], Q[q.v * 3 + 1], Q[q.v * 3 + 2]) } })), bins = [0, 1, 2, 3, 4].map((i) => hits.some((q) => Math.min(4, Math.floor(q.t * 5)) === i && q.h.d < Math.max(wl, l * 0.03)));
		// a long piece that touches the skin from end to end (a wing's finger, a belly plate) is not held at one end: it bends along
		const along = l > diag * 0.05 && bins.every(Boolean) && hits.every((q) => q.h.d < l * 0.12);
		if (along || (l > wl * 6 && bins.filter(Boolean).length > 3)) { for (const q of hits) for (let j = 0; j < B; j++) cur[q.v * B + j] = cur[q.h.v * B + j]; rides.push(...g.v); continue; }
		const end = (/** @type {typeof hits} */ s) => { const m = [0, 1, 2].map((k) => s.reduce((x, q) => x + q.o[k], 0) / (s.length || 1)); return s.reduce((x, q) => Math.max(x, to(q.o, m)), 0); };
		const A = hits.filter((q) => q.t < 0.2), Z = hits.filter((q) => q.t > 0.8), ra = end(A), rz = end(Z), foot = ra > rz * 1.4 ? A : rz > ra * 1.4 ? Z : hits, sum = new Float64Array(B);
		for (const q of foot.sort((x, y) => x.h.d - y.h.d).slice(0, Math.max(3, foot.length >> 1))) for (let j = 0; j < B; j++) sum[j] += cur[q.h.v * B + j];
		let one = live[0];
		for (const j of live) if (sum[j] > sum[one]) one = j;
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
				if (to(q, c) > l + wide) continue;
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
