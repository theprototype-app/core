// AN EAR MOVES ALONE (a LEAF: no three, runs in the weights worker). The spreading of the weights pulls an ear's hold far over the
// skull, and the brow then moves with every twitch. So: find where the ear stands on the head, give the ear bone all of the ear
// and a short strip of skin round its foot, and everything else back to the head.
import { headOf } from './headStiff.js';

/** the strip round the foot over which the ear lets go, in ear lengths (a long thin ear: in widths of its foot, WIDE of them at most): up the ear, down towards the face, down behind and outside */
const UP = 0.5, FRONT = 0.18, BEHIND = 0.32, WIDE = 1.5;
/** how far from its joint an ear's skin is looked for, and how far below the joint its foot can lie, in ear lengths */
const REACH = 1.6, DEEP = 0.6;
/** an ear has at least this much more skin than the hole it would leave */
const STANDS = 2.2;
/** the sharpest cut lies a little up the ear: its foot is the lowest one that is still this good beside it */
const KEEP = 0.6;
/** the foot is cut by a plane that leans at most this far from straight across the ear (cosine), and so many of them are tried */
const LEAN = 0.6, TRIES = 60;

/** @typedef {ArrayLike<number>} V3 */
const sub = (/** @type {V3} */ a, /** @type {V3} */ b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (/** @type {V3} */ a, /** @type {V3} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (/** @type {number[]} */ a) => { const l = Math.hypot(...a) || 1; return a.map((x) => x / l); };
const smooth = (/** @type {number} */ x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/** how far a point lies from a bone @param {V3} p @param {any} b */
const away = (p, b) => { const d = sub(b.tail, b.head), q = sub(p, b.head), t = Math.max(0, Math.min(1, dot(q, d) / (dot(d, d) || 1))); return Math.hypot(...q.map((x, k) => x - d[k] * t)); };

/** directions round `a`, evenly spread, none leaning further than LEAN @param {number[]} a */
function around(a) {
	const t = unit(Math.abs(a[1]) < 0.9 ? [a[2], 0, -a[0]] : [0, -a[2], a[1]]), u = [a[1] * t[2] - a[2] * t[1], a[2] * t[0] - a[0] * t[2], a[0] * t[1] - a[1] * t[0]];
	return Array.from({ length: TRIES }, (_, i) => { const c = 1 - (i / (TRIES - 1)) * (1 - LEAN), s = Math.sqrt(1 - c * c), q = i * 2.399963; return [0, 1, 2].map((k) => a[k] * c + (t[k] * Math.cos(q) + u[k] * Math.sin(q)) * s); });
}

/**
 * Sorts points from the top down to `low`, over and over for other heights: in two rounds of 2048 boxes, as comparing them
 * for every cut took longer than all the rest. (boxes a four-millionth of the height: far under what a cut can tell)
 * @param {number} M how many points
 */
function byDepth(M) {
	const N = 2048, key = new Uint32Array(M), one = new Uint32Array(M), order = new Uint32Array(M), lo = new Uint32Array(N + 1), hi = new Uint32Array(N + 1);
	return (/** @type {Float64Array} */ h, /** @type {number} */ low) => {
		let high = -Infinity, m = 0;
		for (let i = 0; i < M; i++) if (h[i] > high) high = h[i];
		const fine = (N * N - 1) / (high - low || 1);
		lo.fill(0);
		hi.fill(0);
		for (let i = 0; i < M; i++) if (h[i] >= low) { const k = key[i] = (high - h[i]) * fine; lo[(k & (N - 1)) + 1]++; hi[(k >>> 11) + 1]++; m++; }
		for (let b = 0; b < N; b++) { lo[b + 1] += lo[b]; hi[b + 1] += hi[b]; }
		for (let i = 0; i < M; i++) if (h[i] >= low) one[lo[key[i] & (N - 1)]++] = i;
		for (let o = 0; o < m; o++) { const i = one[o]; order[hi[key[i] >>> 11]++] = i; }
		return { order, m };
	};
}

/**
 * The points of one ear: of all plane cuts below its tip, the one that takes off the most skin and still leaves a small hole.
 * (on down the ear the hole stays small; once the cut reaches the skull it grows at once)
 * @param {{Q: V3, tall: number[], points: number[], from: V3, to: V3, past: (v: number) => boolean}} o tall = the triangles' corners; past = over the middle line
 * @returns {Set<number> | null}
 */
export function earPoints({ Q, tall, points, from, to, past }) {
	const axis = sub(to, from), EL = Math.hypot(...axis), at = (/** @type {number} */ v) => [Q[v * 3], Q[v * 3 + 1], Q[v * 3 + 2]];
	if (!(EL > 0)) return null;
	const some = points.filter((v) => Math.hypot(...sub(at(v), from)) < EL * REACH), M = some.length, slot = new Int32Array(Q.length / 3).fill(-1);
	some.forEach((v, i) => { slot[v] = i; });
	if (M < 8) return null;
	// (joined by triangles only: an ear that is a piece of its own is not followed on to the head it stands on)
	const face = new Float64Array(M * 3), area = new Float64Array(M), rim = new Uint8Array(M), many = new Uint32Array(M + 1);
	for (let t = 0; t < tall.length; t += 3) {
		if (slot[tall[t]] < 0 && slot[tall[t + 1]] < 0 && slot[tall[t + 2]] < 0) continue;
		const q = [slot[tall[t]], slot[tall[t + 1]], slot[tall[t + 2]]];
		const a = at(tall[t]), u = sub(at(tall[t + 1]), a), v = sub(at(tall[t + 2]), a), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
		for (const i of q) if (i >= 0) for (const k of q) if (k < 0) rim[i] = 1; else if (k !== i) many[i + 1]++;
		for (const i of q) if (i >= 0) { area[i] += l / 6; for (let k = 0; k < 3; k++) face[i * 3 + k] += n[k] / 6; }
	}
	// the neighbours of point i: next[first[i]] up to next[last[i]] (one plain list, gone through for every cut, each in it once)
	for (let i = 0; i < M; i++) many[i + 1] += many[i];
	const first = many.slice(), last = many, next = new Uint32Array(first[M]);
	const join = (/** @type {number} */ i, /** @type {number} */ k) => { if (i < 0 || k < 0 || i === k) return; for (let e = first[i]; e < last[i]; e++) if (next[e] === k) return; next[last[i]++] = k; };
	for (let t = 0; t < tall.length; t += 3) for (let e = 0; e < 3; e++) { const i = slot[tall[t + e]], k = slot[tall[t + (e + 1) % 3]]; join(i, k); join(k, i); }
	const P = some.map(at), bone = unit(axis);
	let tip = 0;
	for (let i = 1, d = Infinity; i < M; i++) { const e = Math.hypot(...sub(P[i], to)); if (e < d) { d = e; tip = i; } }
	const h = new Float64Array(M), edge = new Uint8Array(M), sorted = byDepth(M);
	const up = new Int32Array(M), A = new Float64Array(M), H = new Float64Array(M), count = new Int32Array(M);
	const root = (/** @type {number} */ i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
	// pieces of their own that stand on the joint (an ear made apart, or the lining of one) are ear, all of them
	const own = new Set(), seen = new Uint8Array(M);
	for (let i = 0; i < M; i++) if (!seen[i]) {
		const g = new Set([i]), c = [0, 0, 0];
		let all = 0, under = 0, open = false;
		for (const k of g) { seen[k] = 1; if (rim[k]) open = true; all += area[k]; if (dot(sub(P[k], from), bone) < -0.1 * EL) under += area[k]; for (let e = 0; e < 3; e++) c[e] += P[k][e] * area[k]; for (let e = first[k]; e < last[k]; e++) g.add(next[e]); }
		const off = sub(c.map((x) => x / (all || 1)), from), t = dot(off, bone);
		if (!open && under < 0.35 * all && t > 0.1 * EL && t < EL && Math.hypot(...off.map((x, k) => x - bone[k] * t)) < EL * 0.4) for (const k of g) own.add(k);
	}
	if (own.has(tip)) return new Set([...own].map((i) => some[i]));
	const ends = rim.map((x, i) => x || (past(some[i]) ? 1 : 0));
	/** @type {{stands: number, skin: number, n: number[], h: number}[]} */
	const cuts = [];
	for (const n of around(bone)) {
		const low = dot(from, n) - DEEP * EL;
		for (let i = 0; i < M; i++) h[i] = P[i][0] * n[0] + P[i][1] * n[1] + P[i][2] * n[2];
		const { order, m } = sorted(h, low);
		edge.set(ends);
		up.fill(-1);
		for (let o = 0; o < m; o++) {
			const i = order[o];
			up[i] = i; A[i] = area[i]; H[i] = face[i * 3] * n[0] + face[i * 3 + 1] * n[1] + face[i * 3 + 2] * n[2]; count[i] = 1;
			for (let e = first[i], b = i; e < last[i]; e++) if (up[next[e]] >= 0 && up[next[e]] !== b) { const a = root(next[e]); if (a === b) continue; up[a] = b; A[b] += A[a]; H[b] += H[a]; count[b] += count[a]; edge[b] |= edge[a]; }
			if (up[tip] < 0) continue;
			const r = root(tip);
			if (edge[r]) break; // it has run off the place looked at, or over to the other ear: that is the head
			const stands = A[r] / Math.max(Math.abs(H[r]), A[r] * 0.02);
			if (h[tip] - h[i] > EL * 0.5 && count[r] > 5 && stands >= STANDS) cuts.push({ stands, skin: A[r], n, h: h[i] });
		}
	}
	if (!cuts.length) return null;
	const top = cuts.reduce((m, c) => Math.max(m, c.stands), 0), best = cuts.reduce((m, c) => (c.stands >= top * KEEP && c.skin > m.skin ? c : m), { stands: 0, skin: 0, n: [0, 0, 0], h: 0 });
	const { n, h: cut } = best, on = new Set([tip]);
	for (const i of on) for (let e = first[i]; e < last[i]; e++) { const k = next[e]; if (dot(P[k], n) >= cut - 1e-9) on.add(k); }
	return new Set([...on, ...own].map((i) => some[i]));
}

/**
 * Every ear on a head: its bone holds the ear, a short strip round its foot, and nothing else.
 * @param {{Q: V3, cur: Float32Array, B: number, bones: any[], points: number[], near: Iterable<number>[], tall: number[]}} o
 */
export function earHold({ Q, cur, B, bones, points, near, tall }) {
	const who = headOf(bones);
	if (!who) return;
	const ears = bones.filter((b, j) => who.on[j] && /^ear/i.test(b.name) && !b.still), face = unit(sub(bones[who.head].tail, bones[who.head].head));
	for (const b of ears) {
		const j = bones.indexOf(b);
		const others = ears.filter((e) => e !== b), nearer = (/** @type {number} */ v) => { const p = [Q[v * 3], Q[v * 3 + 1], Q[v * 3 + 2]], d = away(p, b); return others.reduce((m, e) => Math.min(m, away(p, e) - d), Infinity); };
		const past = (/** @type {number} */ v) => nearer(v) <= 0;
		const ear = earPoints({ Q, tall, points, from: b.head, to: b.tail, past });
		if (!ear) continue;
		const EL = Math.hypot(...sub(b.tail, b.head)), long = (/** @type {number} */ v, /** @type {number} */ u) => Math.hypot(Q[v * 3] - Q[u * 3], Q[v * 3 + 1] - Q[u * 3 + 1], Q[v * 3 + 2] - Q[u * 3 + 2]);
		/** how far along the skin from `start`, as far as `most` @param {number[]} start @param {number} most @param {(v: number) => boolean} ok */
		const walk = (start, most, ok) => {
			const far = new Map(start.map((v) => [v, 0])), line = start.slice();
			for (const v of line) for (const u of near[v]) { const d = /** @type {number} */ (far.get(v)) + long(v, u); if (ok(u) && d < most && d < (far.get(u) ?? Infinity)) { far.set(u, d); line.push(u); } }
			return far;
		};
		const inside = [...ear], foot = inside.filter((v) => [...near[v]].some((u) => !ear.has(u)));
		const mid = [0, 1, 2].map((k) => foot.reduce((x, v) => x + Q[v * 3 + k], 0) / (foot.length || 1)), wide = (2 * foot.reduce((x, v) => x + Math.hypot(Q[v * 3] - mid[0], Q[v * 3 + 1] - mid[1], Q[v * 3 + 2] - mid[2]), 0)) / (foot.length || 1), S = Math.min(EL, wide * WIDE);
		const above = walk(foot, S * UP, (u) => ear.has(u)), below = walk(foot, S * BEHIND, (u) => !ear.has(u) && !past(u));
		for (const v of points) {
			const a = v * B, was = cur[a + j], own = ear.has(v);
			let w = own ? 1 : 0;
			const d = own ? above.get(v) : below.get(v);
			if (foot.length && d !== undefined) {
				const ahead = dot(unit(sub([Q[v * 3], Q[v * 3 + 1], Q[v * 3 + 2]], b.head)), face), down = S * (BEHIND + (FRONT - BEHIND) * smooth(0.5 + ahead));
				w = smooth((down + (own ? d : -d)) / (down + S * UP));
				// nothing is left of it at the middle line, however near the ears stand
				if (!own) w *= smooth(nearer(v) / (S * BEHIND));
			}
			// what the ear takes comes off all others alike; what it gives back goes to the head
			if (w > was) { const s = (1 - w) / Math.max(1e-9, 1 - was); for (let k = 0; k < B; k++) if (k !== j) cur[a + k] *= s; } else cur[a + who.head] += was - w;
			cur[a + j] = w;
		}
	}
}
