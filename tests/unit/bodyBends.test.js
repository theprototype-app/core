// @ts-nocheck
// How a body bends: a skull is hard, a leg keeps its thickness, the neck has no helper bone, and a joint with one keeps its volume.
import { describe, expect, it } from 'vitest';
import { bodyWeights } from '../../src/lib/rig/bodyWeights.js';
import { fourLegBones } from '../../src/lib/rig/fourLegs.js';
import { halvesOf, helperBones, laddersOf, thickHalves } from '../../src/lib/rig/halfBones.js';

// a closed tube along x with rings much closer together in the middle, where the joint is: short edges tear first
const tube = (r = 0.2) => {
	const P = [], I = [], X = [], around = 20;
	for (let i = 0; i <= 60; i++) { const t = i / 30 - 1; X.push(t * (0.15 + 0.85 * t * t)); }
	for (const x of X) for (let k = 0; k < around; k++) { const a = (k / around) * Math.PI * 2, q = r * Math.sqrt(Math.max(0, 1 - Math.abs(x) ** 12)); P.push(x, Math.cos(a) * q, Math.sin(a) * q); }
	for (let i = 0; i + 1 < X.length; i++) for (let k = 0; k < around; k++) { const a = i * around + k, b = i * around + ((k + 1) % around); I.push(a, b, a + around, b, b + around, a + around); }
	return { positions: new Float32Array(P), index: new Uint32Array(I) };
};
const limb = (more = {}) => [{ name: 'FUpperL', parent: null, head: [-1, 0, 0], tail: [0, 0, 0], limb: true, ...more }, { name: 'FLowerL', parent: 'FUpperL', head: [0, 0, 0], tail: [1, 0, 0], limb: true, ...more }];
/** the second bone turned round z, its helper (bone 2) half as far */
const bent = (P, w, deg) => {
	const out = new Float32Array(P.length), M = [0, deg, deg / 2].map((d) => [Math.cos((d * Math.PI) / 180), Math.sin((d * Math.PI) / 180)]);
	for (let v = 0; v < P.length / 3; v++) for (let e = 0; e < 4; e++) { const k = w.skinWeight[v * 4 + e], b = w.skinIndex[v * 4 + e], [c, s] = M[b], x = P[v * 3], y = P[v * 3 + 1]; out[v * 3] += k * (x * c - y * s); out[v * 3 + 1] += k * (x * s + y * c); out[v * 3 + 2] += k * P[v * 3 + 2]; }
	return out;
};
const volume = (P, I) => { let s = 0; for (let i = 0; i < I.length; i += 3) { const [a, b, c] = [I[i] * 3, I[i + 1] * 3, I[i + 2] * 3]; s += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) + P[a + 1] * (P[b + 2] * P[c] - P[b] * P[c + 2]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]); } return Math.abs(s / 6); };

describe('whole-body weights: how it bends', () => {
	const t = tube(), bones = limb();
	const share = (w, v, own) => [0, 1, 2, 3].reduce((a, e) => a + (own.includes(w.skinIndex[v * 4 + e]) ? w.skinWeight[v * 4 + e] : 0), 0);
	/** a neck and a head along x, an ear standing at the back of the head */
	const skull = (name = 'Head') => [{ name: 'Neck', parent: null, head: [-1, 0, 0], tail: [0, 0, 0] }, { name, parent: 'Neck', head: [0, 0, 0], tail: [1, 0, 0] }];
	it('a skull is one hard piece from behind the ears to the nose; the neck takes over behind it', () => {
		const front = (b) => { const w = bodyWeights([t], b).parts[0]; let least = 1; for (let v = 0; v < w.skinWeight.length / 4; v++) if (t.positions[v * 3] > -0.04) least = Math.min(least, share(w, v, [1])); return { w, least }; };
		const { w, least } = front(skull());
		expect(least).toBeGreaterThan(0.999);
		// the same body with a joint of another name bends there, so it is the rule that holds the head
		expect(front(skull('FootL')).least).toBeLessThan(0.7);
		let mixed = 0, neck = 0;
		for (let v = 0; v < w.skinWeight.length / 4; v++) { const s = share(w, v, [1]); if (s > 0.1 && s < 0.9) mixed++; if (t.positions[v * 3] < -0.8 && s < 0.01) neck++; }
		expect(mixed).toBeGreaterThan(20);
		expect(neck).toBeGreaterThan(20);
	});
	it('an eye goes with the skull, whatever skin it touches', () => {
		const e = [[0.05, 0.2, 0], [0.09, 0.2, 0], [0.07, 0.24, 0], [0.07, 0.21, 0.03]].flat(), eye = { positions: new Float32Array(e), index: new Uint32Array([0, 1, 2, 0, 1, 3, 1, 2, 3, 0, 2, 3]) };
		const w = bodyWeights([t, eye], skull()).parts[1];
		for (let v = 0; v < 4; v++) expect(share(w, v, [1])).toBeCloseTo(1, 4);
	});
	it('a small spike where hips and tail share the skin stays on it as they bend; one on a leg still follows one bone', () => {
		// a closed cone standing on the top of the tube, right at the joint
		const P = [], I = [], foot = 10;
		for (let k = 0; k < foot; k++) { const a = (k / foot) * Math.PI * 2; P.push(0.012 + 0.018 * Math.cos(a), 0.196, 0.018 * Math.sin(a)); }
		P.push(0.012, 0.29, 0, 0.012, 0.196, 0);
		for (let k = 0; k < foot; k++) { const l = (k + 1) % foot; I.push(k, foot, l, k, l, foot + 1); }
		const spike = { positions: new Float32Array(P), index: new Uint32Array(I) };
		const made = (/** @type {string[]} */ [a, b]) => bodyWeights([t, spike], [{ name: a, parent: null, head: [-1, 0, 0], tail: [0, 0, 0] }, { name: b, parent: a, head: [0, 0, 0], tail: [1, 0, 0] }]).parts;
		const [skin, back] = made(['Hips', 'Tail1']);
		// how far each point of its foot stands from the skin point under it, at rest and bent
		const S = bent(t.positions, skin, 60), F = bent(spike.positions, back, 60);
		const gap = (A, B, v, u) => Math.hypot(A[v * 3] - B[u * 3], A[v * 3 + 1] - B[u * 3 + 1], A[v * 3 + 2] - B[u * 3 + 2]);
		for (let v = 0; v < foot; v++) {
			let u = 0;
			for (let k = 1; k < t.positions.length / 3; k++) if (gap(spike.positions, t.positions, v, k) < gap(spike.positions, t.positions, v, u)) u = k;
			expect(gap(F, S, v, u) - gap(spike.positions, t.positions, v, u)).toBeLessThan(0.02);
		}
		// it keeps its shape: all of it holds one and the same mix
		for (let v = 1; v < P.length / 3; v++) expect(share(back, v, [1])).toBeCloseTo(share(back, 0, [1]), 4);
		const claw = made(['FUpperL', 'FLowerL'])[1];
		for (let v = 0; v < P.length / 3; v++) expect(Math.max(share(claw, v, [0]), share(claw, v, [1]))).toBeCloseTo(1, 4);
	});
	it('a leg keeps its thickness: each shaft goes with its own bone, not with a mix along the leg', () => {
		const index = bones.map((b, i) => ({ ...b, parent: i - 1 })), w = bodyWeights([t], bones, { halves: halvesOf(index), ladders: laddersOf(index) }).parts[0], P = bent(t.positions, w, 90);
		let shaft = 1, thin = Infinity, wide = 0;
		for (let v = 0; v < w.skinWeight.length / 4; v++) {
			const x = t.positions[v * 3];
			if (Math.abs(x) < 0.45 || Math.abs(x) > 0.8) continue;
			shaft = Math.min(shaft, share(w, v, [x > 0 ? 1 : 0]));
			// the lower bone points along y after the turn: how far the skin lies from its bone
			const r = (x > 0 ? Math.hypot(P[v * 3], P[v * 3 + 2]) : Math.hypot(P[v * 3 + 1], P[v * 3 + 2])) / Math.hypot(t.positions[v * 3 + 1], t.positions[v * 3 + 2]);
			thin = Math.min(thin, r); wide = Math.max(wide, r);
		}
		expect(shaft).toBeGreaterThan(0.9);
		expect(thin).toBeGreaterThan(0.93);
		expect(wide).toBeLessThan(1.07);
	});
	it('helpers sit at elbow, wrist, knee and hock, never in the neck, the paw or the tail', () => {
		const p = { nose: [1.3, 0.9, 0], skull: [1, 1, 0], neckBase: [0.7, 0.8, 0], earBase: [1, 1.1, 0.06], earTip: [1, 1.25, 0.08], shoulder: [0.6, 0.7, 0.1], elbow: [0.5, 0.45, 0.1], wrist: [0.55, 0.2, 0.1], frontPaw: [0.55, 0.05, 0.1], frontToe: [0.65, 0.02, 0.1], hip: [-0.4, 0.7, 0.1], knee: [-0.3, 0.45, 0.1], hock: [-0.5, 0.25, 0.1], hindPaw: [-0.45, 0.05, 0.1], hindToe: [-0.35, 0.02, 0.1], tail: [[-0.6, 0.75, 0], [-0.8, 0.7, 0], [-1, 0.6, 0]] };
		const list = fourLegBones(p).bones, index = list.map((b) => ({ ...b, parent: list.findIndex((c) => c.name === b.parent) }));
		expect(halvesOf(index).map((i) => index[i].name).sort()).toEqual(['FFootL', 'FFootR', 'FLowerL', 'FLowerR', 'HFootL', 'HFootR', 'HLowerL', 'HLowerR']);
		// any other skeleton: the line from its root to a head is no limb
		const line = (names, up = -1) => names.map((name, i) => ({ name, parent: i ? up + i : up, head: [i, 0, 0], tail: [i + 1, 0, 0] }));
		expect(halvesOf(line(['spine', 'chest', 'neck', 'skull']))).toEqual([]);
	});




	it('a plane somebody drew for a bone keeps its sharp edge', () => {
		const own = limb({ limb: undefined }); own[1].limits = [{ at: [0, 0, 0], dir: [1, 0, 0], soft: 0.001 }]; own[1].wins = 1e4;
		const w = bodyWeights([t], own, { softness: 0.05 }).parts[0];
		let steep = 0; for (let v = 0; v < w.skinWeight.length / 4; v++) { const s = [0, 1, 2, 3].reduce((a, e) => a + (w.skinIndex[v * 4 + e] === 1 ? w.skinWeight[v * 4 + e] : 0), 0); if (s > 0.1 && s < 0.9) steep++; }
		expect(steep).toBeLessThan(100);
	});
	it('a helper that turns half as far keeps the volume a two-bone joint loses', () => {
		const lost = (w) => 1 - volume(bent(t.positions, w, 90), t.index) / volume(t.positions, t.index), index = bones.map((b, i) => ({ ...b, parent: i - 1 }));
		const plain = lost(bodyWeights([t], bones).parts[0]), half = lost(bodyWeights([t], bones, { halves: halvesOf(index), ladders: laddersOf(index) }).parts[0]);
		expect(plain).toBeGreaterThan(0.02);
		expect(half).toBeLessThan(plain * 0.5);
	});
	it('with helpers the weights still sum to 1, and a limb takes two bones a point at most', () => {
		const index = bones.map((b, i) => ({ ...b, parent: i - 1 })), w = bodyWeights([t], bones, { halves: halvesOf(index), ladders: laddersOf(index) }).parts[0];
		for (let v = 0; v < w.skinWeight.length / 4; v++) { const s = [...w.skinWeight.slice(v * 4, v * 4 + 4)]; expect(s.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 4); expect(s.filter((x) => x > 1e-4).length).toBeLessThanOrEqual(2); }
		expect(helperBones(index, halvesOf(index))).toMatchObject([{ name: 'FLowerL_half', parent: 0, head: [0, 0, 0], half: 'FLowerL' }]);
	});


	it('any skeleton gets helpers along its limbs: not at a fork, a drawn area or a long tail', () => {
		const line = (n, name, from, up, more = {}) => Array.from({ length: n }, (_, i) => ({ name: name + i, parent: i ? from + i - 1 : up, head: [i, 0, 0], tail: [i + 1, 0, 0], ...more }));
		expect(halvesOf(line(3, 'arm', 0, -1))).toEqual([1, 2]);
		expect(halvesOf(line(4, 'leg', 0, -1)), 'not its paw').toEqual([1, 2]);
		expect(halvesOf(line(9, 'tail', 0, -1))).toEqual([]);
		expect(halvesOf(line(3, 'arm', 0, -1, { limits: [{ at: [0, 0, 0], dir: [1, 0, 0] }] }))).toEqual([]);
		expect(halvesOf([...line(3, 'a', 0, -1), { name: 'thumb', parent: 0, head: [1, 0, 0], tail: [1.2, 0, 0] }])).toEqual([1, 2]);
		expect(halvesOf([...line(2, 'a', 0, -1), { name: 'apart', parent: 1, head: [2, 1, 0], tail: [2, 2, 0] }])).toEqual([1]);
	});
	it('a flat limb gets none', () => {
		const index = [[-1, 0], [0, 1]].map(([a, b], i) => ({ name: 'x' + i, parent: i - 1, head: [a, 0, 0], tail: [b, 0, 0] })), flat = t.positions.map((x, i) => (i % 3 === 1 ? x * 0.2 : x));
		expect(thickHalves([t], index, [1])).toEqual([1]);
		expect(thickHalves([{ positions: flat }], index, [1])).toEqual([]);
	});
});
