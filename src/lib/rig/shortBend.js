// A SHORT BEND (a LEAF: no three, runs in the weights worker). A forearm is straight because there is a bone in it: at a joint that has a
// helper, the two bones share only the skin within ZONE leg radii of it, measured along the leg, and past that one bone holds it all.
// Blended over the whole length instead, a leg bends like a hose and gets thin beside the joint.

/** how far the shared skin runs to each side of the joint, in radii of the leg there */
export const ZONE = 1.25;
const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const smooth = (/** @type {number} */ x) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const un = (/** @type {number[]} */ q) => { const l = Math.hypot(q[0], q[1], q[2]) || 1; return q.map((x) => x / l); };

/**
 * Writes into `cur`. What a limb holds of a point in all stays the same, only which of its bones holds it changes.
 * @param {{Q: ArrayLike<number>, cur: Float32Array, B: number, points: number[], bones: {head: number[], tail: number[]}[], ladders: {j: number, h: number}[][],
 *   dist: (v: number, j: number) => number, R: number[]}} o Q the places, B bones a point in cur, ladders = limbs from root to tip (h = its helper, -1 = none), R = a bone's thickness where the skin does not say
 */
export function shortBend({ Q, cur, B, points, bones, ladders, dist, R }) {
	const long = (/** @type {number} */ j) => Math.hypot(...bones[j].tail.map((x, k) => x - bones[j].head[k]));
	for (const L of ladders) {
		const held = (/** @type {number} */ v) => L.reduce((s, r) => s + cur[v * B + r.j], 0);
		const joints = L.map((q, i) => {
			if (!i || q.h < 0) return null;
			const h = bones[q.j].head, u = un(bones[L[i - 1].j].head.map((x, k) => x - h[k])), w = un(bones[q.j].tail.map((x, k) => x - h[k])), along = un(w.map((x, k) => x - u[k]));
			// how thick the leg is at the joint: the middle distance from the two bones of the skin beside it
			const up = Math.min(long(q.j), long(L[i - 1].j)), l = /** @type {number[]} */ ([]);
			for (const v of points) { const d = h.map((x, k) => Q[v * 3 + k] - x); if (Math.hypot(d[0], d[1], d[2]) <= up * 0.7 && Math.abs(dot(d, along)) <= up * 0.3 && held(v) > 0.6) l.push(Math.min(dist(v, q.j), dist(v, L[i - 1].j))); }
			l.sort((x, y) => x - y);
			return { h, along, r: l.length > 5 ? l[l.length >> 1] : R[q.j] };
		});
		for (const v of points) {
			let sum = 0, at = 0;
			L.forEach((r, i) => { const w = cur[v * B + r.j]; sum += w; at += w * i; });
			if (sum < 1e-4) continue;
			at /= sum;
			// at a shoulder or a hip the trunk has its say: there the weights stay as they are
			const own = smooth((sum - 0.4) / 0.4);
			let to = 0;
			for (let i = 1; i < L.length; i++) {
				const was = Math.max(0, Math.min(1, at - i + 1)), q = joints[i];
				if (!q) { to += was; continue; }
				const here = Math.max(0, Math.min(1, 0.5 + dot(q.h.map((x, k) => Q[v * 3 + k] - x), q.along) / (q.r * ZONE * 2)));
				// only for skin that is near this joint by its weights too: a folded leg has another joint's skin beside it
				to += was + (here - was) * (1 - smooth((Math.abs(at - i + 0.5) - 0.6) / 0.4)) * own;
			}
			const i = Math.min(L.length - 2, Math.floor(to)), t = to - i;
			for (const r of L) cur[v * B + r.j] = 0;
			cur[v * B + L[i].j] = sum * (1 - t);
			cur[v * B + L[i + 1].j] = sum * t;
		}
	}
}
