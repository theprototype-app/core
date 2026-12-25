// HOW MUCH A HELPER BONE SWELLS AS IT BENDS (a LEAF: no three, runs in the weights worker). A helper that turns half as far
// (halfBones.js) still leaves a joint thinner, some more than others: it depends on the shape of the limb there. So each joint
// is bent to a right angle once, on the finished weights, and its helper gets the growth that brings the volume back.

/** the growth at a right angle stays within these; the goal is no loss, not a swollen knee */
const LEAST = -0.12,
	MOST = 0.25;
/** how much of a point this joint must hold to count: skin shared with the belly does count, or the patch loses a side */
const HERE = 0.3;

const sub = (/** @type {ArrayLike<number>} */ a, /** @type {ArrayLike<number>} */ b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** p turned about the unit axis u @param {number[]} p @param {number[]} u @param {number} a radians */
const turn = (p, u, a) => { const c = Math.cos(a), s = Math.sin(a), x = cross(u, p), d = dot(u, p) * (1 - c); return [p[0] * c + x[0] * s + u[0] * d, p[1] * c + x[1] * s + u[1] * d, p[2] * c + x[2] * s + u[2] * d]; };

/**
 * @param {{positions: ArrayLike<number>, index: ArrayLike<number> | null, skinIndex: ArrayLike<number>, skinWeight: ArrayLike<number>}[]} parts
 * @param {{parent: number, head: number[], tail: number[]}[]} bones @param {number[]} halves helper k = bone `bones.length + k`
 * @returns {number[]} per helper its growth at a right angle, 0.1 = a tenth larger
 */
export function plumpOf(parts, bones, halves) {
	const N = bones.length;
	let lo = Infinity, hi = -Infinity;
	for (const p of parts) for (let i = 0; i < p.positions.length; i++) { lo = Math.min(lo, p.positions[i]); hi = Math.max(hi, p.positions[i]); }
	const grid = (hi - lo) * 2e-5 || 1;
	/** every bone with all that hangs on it @type {boolean[][]} */
	const under = halves.map((j) => bones.map((_, k) => { for (let i = k; i >= 0; i = bones[i].parent) if (i === j) return true; return false; }));
	return halves.map((j, k) => {
		const b = bones[j], up = bones[b.parent], u = sub(b.head, up.head), v = sub(b.tail, b.head), lu = Math.hypot(...u), lv = Math.hypot(...v);
		if (!(lu > 0) || !(lv > 0)) return 0;
		let axis = cross(u, v);
		const bend = Math.atan2(Math.hypot(...axis), dot(u, v));
		// a straight limb has no way it bends: any square one
		if (Math.sin(bend) < 0.1) axis = cross(u, Math.abs(u[0]) < lu * 0.7 ? [1, 0, 0] : [0, 0, 1]);
		const l = Math.hypot(...axis), ax = axis.map((x) => x / l), angle = bend > Math.PI / 3 ? -Math.PI / 2 : Math.PI / 2;
		// the skin of this joint: the triangles round it, up to a good half of each bone. Points at one place are one
		/** @type {Map<string, number>} */
		const at = new Map();
		/** @type {number[][]} */
		const P = [];
		const down = /** @type {number[]} */ ([]), half = /** @type {number[]} */ ([]), tris = /** @type {number[]} */ ([]);
		/** nearest to the half bone above the joint, or to the half bone below @param {number[]} d from the joint */
		const near = (d) => {
			const a = Math.max(0, Math.min(1, -dot(d, u) / (lu * lu))), c = Math.max(0, Math.min(1, dot(d, v) / (lv * lv)));
			return Math.hypot(...d.map((x, i) => x + u[i] * a)) < Math.hypot(...d.map((x, i) => x - v[i] * c)) ? a < 0.6 : c < 0.6;
		};
		for (const p of parts) {
			const n = p.index?.length ?? p.positions.length / 3, own = new Map();
			const id = (/** @type {number} */ i) => {
				const had = own.get(i);
				if (had !== undefined) return had;
				const q = [p.positions[i * 3], p.positions[i * 3 + 1], p.positions[i * 3 + 2]], d = sub(q, b.head);
				let below = 0, mid = 0, here = 0;
				for (let e = i * 4; e < i * 4 + 4; e++) { const w = p.skinWeight[e], s = p.skinIndex[e]; if (!w) continue; if (s === N + k) mid += w; else if (under[k][s < N ? s : halves[s - N]]) below += w; if (s === N + k || s === j || s === b.parent || halves[s - N] === b.parent || (s < N ? bones[s].parent : bones[halves[s - N]].parent) === j) here += w; }
				const key = q.map((x) => Math.round(x / grid)).join();
				let r = here > HERE ? (at.get(key) ?? P.length) : -1;
				if (r === P.length) { at.set(key, r); P.push(d); down.push(below); half.push(mid); }
				own.set(i, r);
				return r;
			};
			for (let t = 0; t + 2 < n; t += 3) {
				const [x, y, z] = [0, 1, 2].map((e) => id(p.index ? p.index[t + e] : t + e));
				if (x >= 0 && y >= 0 && z >= 0 && x !== y && y !== z && x !== z && near([0, 1, 2].map((c) => (P[x][c] + P[y][c] + P[z][c]) / 3))) tris.push(x, y, z);
			}
		}
		if (tris.length < 36 || !half.some((w) => w > 0.1)) return 0;
		const A = P.map((p) => turn(p, ax, angle)), H = P.map((p) => turn(p, ax, angle / 2));
		const volume = closed(tris), v0 = volume(P);
		if (!(v0 > 0)) return 0;
		const lost = (/** @type {number} */ g) => 1 - volume(P.map((p, i) => [0, 1, 2].map((c) => p[c] * (1 - down[i] - half[i]) + A[i][c] * down[i] + H[i][c] * half[i] * (1 + g)))) / v0;
		const none = lost(0), more = lost(0.2);
		if (!(none > more)) return 0;
		let g = (none / (none - more)) * 0.2;
		const again = lost(Math.max(LEAST, Math.min(MOST, g)));
		g += (again / (none - more)) * 0.2 * (g > LEAST && g < MOST ? 1 : 0);
		return Math.round(Math.max(LEAST, Math.min(MOST, g)) * 1000) / 1000;
	});
}

/** the volume of a patch of skin, every open edge run closed with a fan to its middle @param {number[]} tris @returns {(X: number[][]) => number} */
function closed(tris) {
	/** @type {Map<string, number[]>} */
	const open = new Map();
	for (let t = 0; t < tris.length; t += 3) for (let e = 0; e < 3; e++) { const i = tris[t + e], j = tris[t + ((e + 1) % 3)], back = j + ',' + i; if (open.has(back)) open.delete(back); else open.set(i + ',' + j, [i, j]); }
	/** @type {Map<number, number>} */
	const up = new Map(), root = (/** @type {number} */ i) => { while (up.get(i) !== i) i = /** @type {number} */ (up.get(i)); return i; };
	for (const [i, j] of open.values()) { for (const x of [i, j]) if (!up.has(x)) up.set(x, x); up.set(root(i), root(j)); }
	/** @type {Map<number, number[]>} */
	const rims = new Map();
	for (const i of up.keys()) { const r = root(i); (rims.get(r) ?? rims.set(r, []).get(r))?.push(i); }
	const caps = [...open.values()].map(([i, j]) => [i, j, root(i)]);
	return (X) => {
		let V = 0;
		for (let t = 0; t < tris.length; t += 3) V += dot(X[tris[t]], cross(X[tris[t + 1]], X[tris[t + 2]]));
		const mid = new Map([...rims].map(([r, l]) => [r, [0, 1, 2].map((c) => l.reduce((s, i) => s + X[i][c], 0) / l.length)]));
		for (const [i, j, r] of caps) V += dot(X[j], cross(X[i], /** @type {number[]} */ (mid.get(r))));
		return V / 6;
	};
}
