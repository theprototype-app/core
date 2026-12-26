// HOW A SCALE OR A FUR CARD LIES ON THE SKIN (a LEAF: no three, runs in the weights worker). A loose flat piece covers a stretch of
// skin. With the weights of the one point at its root it stands up like a spike in a fold; as stiff as a board, with the average of
// all that skin, its tip still lifts off a sharp elbow and leaves a bare patch. So it bends a little with the skin, as
// far as that does not pull it out of shape in the test poses (bendMend).

/** how much of its own skin each point takes, the rest is the average: tried from the most */
const BEND = [0.5, 0.35, 0.2, 0.1, 0];
/** no two points of a piece may be pulled further apart than this many times, or pressed closer than this share: it crumples */
const MOST = 1.8, LEAST = 0.5;
/** skin that is this much alike under all of a piece can not pull it */
const ALIKE = 0.02;

/**
 * @param {{ Q: Float32Array, B: number, cur: Float32Array, poses: Float32Array[], held: (v: number) => ArrayLike<number> }} o
 * Q: the points; cur: B weights a point, changed in place; held: what bones and helpers hold of a point
 */
export function loosePiece({ Q, B, cur, poses, held }) {
	const N = poses.length, sum = new Float64Array(B), w = new Float64Array(B);
	/** a point's weights: `f` of the skin under it (-1: none near), the rest the average, its four strongest bones */
	const put = (/** @type {number} */ v, /** @type {number} */ under, /** @type {number} */ f) => {
		for (let j = 0; j < B; j++) w[j] = under < 0 ? sum[j] : sum[j] * (1 - f) + cur[under * B + j] * f;
		let all = 0;
		cur.fill(0, v * B, v * B + B);
		for (let e = 0; e < 4; e++) { let t = 0; for (let j = 1; j < B; j++) if (w[j] > w[t]) t = j; if (w[t] <= 0) break; cur[v * B + t] = w[t]; all += w[t]; w[t] = 0; }
		for (let j = 0; j < B; j++) cur[v * B + j] /= all;
	};
	const pulled = (/** @type {number[]} */ v) => {
		const X = new Float32Array(v.length * N * 3);
		v.forEach((u, i) => {
			const row = held(u), x = Q[u * 3], y = Q[u * 3 + 1], z = Q[u * 3 + 2];
			for (let j = 0; j < row.length; j++) if (row[j] > 1e-4) for (let p = 0, b = j * 12; p < N; p++) { const M = poses[p], o = (i * N + p) * 3; for (let k = 0; k < 3; k++) X[o + k] += row[j] * (M[b + k] * x + M[b + 3 + k] * y + M[b + 6 + k] * z + M[b + 9 + k]); }
		});
		for (let a = 0; a < v.length; a++) for (let c = a + 1; c < v.length; c++) {
			const s = v[a] * 3, t = v[c] * 3, d = (Q[s] - Q[t]) ** 2 + (Q[s + 1] - Q[t + 1]) ** 2 + (Q[s + 2] - Q[t + 2]) ** 2;
			for (let p = 0; p < N; p++) { const o = (a * N + p) * 3, q = (c * N + p) * 3; const e = (X[o] - X[q]) ** 2 + (X[o + 1] - X[q + 1]) ** 2 + (X[o + 2] - X[q + 2]) ** 2; if (e > d * MOST * MOST || e < d * LEAST * LEAST) return true; }
		}
		return false;
	};
	/** @param {number[]} v the piece's points @param {number[]} under the skin point under each, -1 for none @returns {boolean} false: no skin near, nothing done */
	return (v, under) => {
		const on = under.filter((u) => u >= 0);
		if (!on.length) return false;
		sum.fill(0);
		for (const u of on) for (let j = 0; j < B; j++) sum[j] += cur[u * B + j] / on.length;
		const alike = on.every((u) => { for (let j = 0; j < B; j++) if (Math.abs(cur[u * B + j] - sum[j]) > ALIKE) return false; return true; });
		for (const f of BEND) { v.forEach((p, i) => put(p, under[i], f)); if (alike || !f || !pulled(v)) break; }
		return true;
	};
}
