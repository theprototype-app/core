// @ts-nocheck
// The bend test inside the whole-body weights: it finds skin that tears when several joints bend together, and mends it.
import { describe, expect, it } from 'vitest';
import { bodyWeights, fourHolder } from '../../src/lib/rig/bodyWeights.js';
import { mendBends, testBends } from '../../src/lib/rig/bendMend.js';

/** an open tube along x from 0 to 3, its points, its neighbours, and its triangles as bodyWeights lists them */
const tube = (rings = 60, around = 16, r = 0.15) => {
	const P = [], I = [], near = [], tall = [], foot = [];
	for (let i = 0; i <= rings; i++) for (let k = 0; k < around; k++) { const a = (k / around) * Math.PI * 2; P.push((i / rings) * 3, Math.cos(a) * r, Math.sin(a) * r); near.push(new Set()); }
	for (let i = 0; i < rings; i++) for (let k = 0; k < around; k++) { const a = i * around + k, b = i * around + ((k + 1) % around); I.push(a, b, a + around, b, b + around, a + around); }
	const at = (v) => P.slice(v * 3, v * 3 + 3), gap = (a, b) => Math.hypot(...at(a).map((x, i) => x - at(b)[i]));
	for (let t = 0; t < I.length; t += 3) {
		const q = I.slice(t, t + 3), e = [0, 1, 2].sort((x, y) => gap(q[y], q[(y + 1) % 3]) - gap(q[x], q[(x + 1) % 3]))[0], [a, b, c] = [q[e], q[(e + 1) % 3], q[(e + 2) % 3]];
		for (const x of q) for (const y of q) if (x !== y) near[x].add(y);
		const d = at(b).map((x, i) => x - at(a)[i]), g = at(c).map((x, i) => x - at(a)[i]), s = d.reduce((m, x, i) => m + x * g[i], 0) / gap(a, b) ** 2;
		tall.push(a, b, c);
		foot.push(s, Math.hypot(...g.map((x, i) => x - d[i] * s)));
	}
	return { Q: new Float32Array(P), index: new Uint32Array(I), near: near.map((s) => Int32Array.from(s)), tris: { tall, foot } };
};
const leg = [0, 1, 2, 3].map((i) => ({ name: 'b' + i, parent: i ? 'b' + (i - 1) : null, head: [i - 1, 0, 0], tail: [i, 0, 0] })), up = [-1, 0, 1, 2];

/** the leg's skin, every point on the bone it lies at: each joint a step from one ring to the next */
const sharp = (t) => { const cur = new Float32Array((t.Q.length / 3) * 4); for (let v = 0; v < t.Q.length / 3; v++) cur[v * 4 + 1 + Math.min(2, Math.floor(t.Q[v * 3] + 1e-6))] = 1; return cur; };
const mended = (t, cur, points = t.near.map((_, v) => v)) => mendBends({ Q: t.Q, cur, B: 4, points, near: t.near, tris: t.tris, poses: testBends(leg, up, [[1, 2, 3]], []), held: (v) => cur.subarray(v * 4, v * 4 + 4), keep: () => {}, own: new Uint8Array(cur.length) });

describe('mending by bending', () => {
	it('skin that tears where the joints bend together tears far less after it, and still belongs whole to its bones', () => {
		const t = tube(), cur = sharp(t), { found, left } = mended(t, cur);
		expect(found).toBeGreaterThan(50);
		expect(left).toBeLessThan(found * 0.1);
		for (let v = 0; v < cur.length; v += 4) expect(cur[v] + cur[v + 1] + cur[v + 2] + cur[v + 3]).toBeCloseTo(1, 3);
	});
	it('skin that does not tear is left as it is', () => {
		const t = tube(), cur = new Float32Array((t.Q.length / 3) * 4).map((_, i) => (i % 4 === 1 ? 1 : 0)), was = cur.slice();
		expect(mended(t, cur)).toEqual({ found: 0, left: 0 });
		expect(cur).toEqual(was);
	});
	it('only the points it was given change', () => {
		const t = tube(), cur = sharp(t), was = cur.slice(), half = t.near.map((_, v) => v).filter((v) => t.Q[v * 3] < 1.5);
		mended({ ...t, tris: { tall: t.tris.tall, foot: t.tris.foot } }, cur, half);
		for (let v = 0; v < cur.length / 4; v++) if (t.Q[v * 3] >= 1.5) expect([...cur.subarray(v * 4, v * 4 + 4)]).toEqual([...was.subarray(v * 4, v * 4 + 4)]);
	});
});

describe('the poses it bends in', () => {
	it('legs swing about the way the skeleton mirrors itself, also when wings make it wider than long', () => {
		const pair = (n, h, t, parent) => [1, -1].map((s) => ({ name: n + s, parent, head: [h[0] * s, h[1], h[2]], tail: [t[0] * s, t[1], t[2]] }));
		const bones = [{ name: 'root', parent: null, head: [0, 1, 0], tail: [0, 1, 0.5] }, ...pair('wing', [0.2, 1, 0.4], [5, 1, 0.4], 'root'), ...pair('hip', [0.2, 1, 0], [0.2, 0.5, 0], 'root'), { name: 'tail', parent: 'root', head: [0, 1, 0], tail: [0, 1, -1] }];
		// what stays where it is under a turn is its axis
		const M = testBends(bones, bones.map((b) => bones.findIndex((c) => c.name === b.parent)), [], [])[0], hip = 3 * 12;
		expect([...M.subarray(hip, hip + 3)].map((x) => Math.round(x * 1e4) / 1e4)).toEqual([1, 0, 0]);
	});
	it('a helper turns half as far as the bone it follows', () => {
		// a line of bones along x bends about z, not about itself
		const M = testBends(leg, up, [[1, 2, 3]], [2])[0], turn = (/** @type {number} */ i) => Math.atan2(M[i * 12 + 1], M[i * 12]), wrap = (/** @type {number} */ a) => Math.atan2(Math.sin(a), Math.cos(a));
		expect(Math.abs(wrap(turn(2) - turn(1)))).toBeGreaterThan(1);
		expect(wrap(turn(4) - turn(1))).toBeCloseTo(wrap(turn(2) - turn(1)) / 2, 4);
	});
});

describe('the four bones a point can hold', () => {
	/** bones 0 to 3 = the trunk, 4 to 7 = a leg from root to tip */
	const run = (/** @type {number[]} */ w, /** @type {number[]} */ has) => { const cur = Float32Array.from(w), own = Uint8Array.from({ length: 8 }, (_, j) => (has.includes(j) ? 1 : 0)); fourHolder(cur, 8, [[4, 5, 6, 7].map((j) => ({ j }))])(own)(0); return [...cur].map((x) => Math.round(x * 100) / 100); };
	it('a neighbour\'s bone is taken while there is room', () => expect(run([0.5, 0.2, 0, 0, 0.3, 0, 0, 0], [0, 4])).toEqual([0.5, 0.2, 0, 0, 0.3, 0, 0, 0]));
	it('and given back when there is none', () => expect(run([0.32, 0.16, 0.16, 0.16, 0.2, 0, 0, 0], [0, 1, 2, 3])).toEqual([0.4, 0.2, 0.2, 0.2, 0, 0, 0, 0]));
	it('a leg takes the bone beside the one it has, never one further on', () => {
		expect(run([0, 0, 0, 0, 0.6, 0.4, 0, 0], [4])).toEqual([0, 0, 0, 0, 0.6, 0.4, 0, 0]);
		expect(run([0, 0, 0, 0, 0.6, 0, 0.4, 0], [4])).toEqual([0, 0, 0, 0, 1, 0, 0, 0]);
	});
	it('what a leg gives up stays on the leg: a paw does not start to hang on the chest', () => expect(run([0.2, 0, 0, 0, 0, 0.3, 0.1, 0.4], [0, 6, 7])).toEqual([0.2, 0, 0, 0, 0, 0, 0.4, 0.4]));
});

describe('whole-body weights with it', () => {
	const t = tube(120, 16);
	it('a leg with its joints close together, folded at all of them at once, is pulled no further than the mending allows', () => {
		// 2.46 without the mending, 2.38 with it
		const heads = [-1, 0, 1, 1.15, 1.3], short = leg.map((b, i) => ({ ...b, head: [heads[i], 0, 0], tail: [i < 3 ? heads[i + 1] : 3, 0, 0] })), bones = short.map((b, i) => ({ ...b, ...(i ? { limb: true } : {}) })), w = bodyWeights([{ positions: t.Q, index: t.index }], bones, { softness: 0.05, halves: [2, 3], ladders: [[1, 2, 3]] }).parts[0];
		const most = Math.max(...Array.from({ length: w.skinWeight.length / 4 }, (_, v) => [0, 1, 2, 3].filter((e) => w.skinWeight[v * 4 + e] > 1e-4).length));
		expect(most).toBeLessThanOrEqual(4);
		for (const M of testBends(short, up, [[1, 2, 3]], [2, 3])) {
			const X = new Float32Array(t.Q.length);
			for (let v = 0; v < X.length / 3; v++) for (let e = 0; e < 4; e++) { const k = w.skinWeight[v * 4 + e], i = w.skinIndex[v * 4 + e] * 12; for (let c = 0; c < 3; c++) X[v * 3 + c] += k * (M[i + c] * t.Q[v * 3] + M[i + 3 + c] * t.Q[v * 3 + 1] + M[i + 6 + c] * t.Q[v * 3 + 2] + M[i + 9 + c]); }
			let worst = 0;
			for (let i = 0; i < t.index.length; i += 3) for (let e = 0; e < 3; e++) { const a = t.index[i + e] * 3, b = t.index[i + ((e + 1) % 3)] * 3, d = (/** @type {Float32Array} */ Y) => Math.hypot(Y[a] - Y[b], Y[a + 1] - Y[b + 1], Y[a + 2] - Y[b + 2]); worst = Math.max(worst, d(X) / d(t.Q)); }
			expect(worst).toBeLessThan(2.42);
		}
	});
	it('a plate that lies along the leg bends as softly as the skin under it', () => {
		// a strip far finer than the skin: each of its points takes the skin nearest to it, so by itself it would go in steps (9.4)
		const P = [], I = [], N = 640;
		for (let i = 0; i <= N; i++) for (const z of [-0.0015, 0.0015]) P.push(0.6 + (i / N) * 1.6, 0.152, z);
		for (let i = 0; i < N; i++) { const a = i * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
		const bones = leg.map((b, i) => ({ ...b, ...(i ? { limb: true } : {}) })), w = bodyWeights([{ positions: t.Q, index: t.index }, { positions: new Float32Array(P), index: new Uint32Array(I) }], bones, { softness: 0.05, halves: [2, 3], ladders: [[1, 2, 3]] });
		expect(w.loose).toBe(1);
		let worst = 0;
		for (const M of testBends(leg, up, [[1, 2, 3]], [2, 3])) {
			const { skinIndex: J, skinWeight: W } = w.parts[1], at = (/** @type {number} */ v) => [0, 1, 2].map((c) => [0, 1, 2, 3].reduce((s, e) => { const i = J[v * 4 + e] * 12; return s + W[v * 4 + e] * (M[i + c] * P[v * 3] + M[i + 3 + c] * P[v * 3 + 1] + M[i + 6 + c] * P[v * 3 + 2] + M[i + 9 + c]); }, 0));
			for (let i = 0; i < N; i++) { const a = at(i * 2), b = at(i * 2 + 2); worst = Math.max(worst, Math.hypot(...a.map((x, k) => x - b[k])) / (1.6 / N)); }
		}
		expect(worst).toBeLessThan(3);
	});
});
