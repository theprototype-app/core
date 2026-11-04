import { describe, it, expect } from 'vitest';
import { chainBones, normalizeBones, autoWeights, bonesInBox, restLocals } from '../../src/lib/rig/rigCore.js';

describe('96 rigCore', () => {
	it('chains expand to named, parented bones ending at the tip', () => {
		const r = /** @type {any} */ (chainBones({ name: 'tail', parent: 'hips', from: [0, 0, 0], to: [0, 0, -3], count: 3 }));
		expect(r.bones.map((/** @type {any} */ b) => b.name)).toEqual(['tail1', 'tail2', 'tail3']);
		expect(r.bones[0].parent).toBe('hips');
		expect(r.bones[2].tail).toEqual([0, 0, -3]);
	});
	it('normalize orders parents first, finds tails and refuses loops / unknown parents', () => {
		const r = /** @type {any} */ (normalizeBones([{ name: 'b', parent: 'a', head: [0, 1, 0] }, { name: 'a', head: [0, 0, 0] }]));
		expect(r.bones.map((/** @type {any} */ b) => b.name)).toEqual(['a', 'b']);
		expect(r.bones[0].tail).toEqual([0, 1, 0]);
		expect(r.bones[1].tail[1]).toBeCloseTo(1.6);
		expect(restLocals(r.bones)[1]).toEqual([0, 1, 0]);
		expect(normalizeBones([{ name: 'a', parent: 'b', head: [0, 0, 0] }, { name: 'b', parent: 'a', head: [1, 0, 0] }])).toHaveProperty('error');
		expect(normalizeBones([{ name: 'a', parent: 'zz', head: [0, 0, 0] }])).toHaveProperty('error');
		expect(normalizeBones([{ name: '1bad', head: [0, 0, 0] }])).toHaveProperty('error');
	});
	it('weights: rigid far from joints, blended at the joint, normalised, ≤ 4', () => {
		const { bones } = /** @type {any} */ (normalizeBones([
			{ name: 'a', head: [0, 0, 0] },
			{ name: 'b', parent: 'a', head: [0, 1, 0] },
			{ name: 'c', parent: 'b', head: [0, 2, 0], tail: [0, 3, 0] }
		]));
		const pos = new Float32Array([0.1, 0.5, 0, 0.1, 1.0, 0, 0.1, 2.5, 0]);
		const w = autoWeights(pos, bones);
		const sum = (/** @type {number} */ v) => w.skinWeight[v * 4] + w.skinWeight[v * 4 + 1] + w.skinWeight[v * 4 + 2] + w.skinWeight[v * 4 + 3];
		for (let v = 0; v < 3; v++) expect(sum(v)).toBeCloseTo(1);
		expect(w.skinIndex[0]).toBe(0);
		expect(w.skinWeight[0]).toBeGreaterThan(0.95);
		// at the a/b joint: two bones share it
		expect(w.skinWeight[4]).toBeLessThan(0.75);
		expect(w.skinWeight[5]).toBeGreaterThan(0.25);
		expect(w.skinIndex[8]).toBe(2);
	});
	it('a part only takes the bones that run through it', () => {
		const { bones } = /** @type {any} */ (normalizeBones([
			{ name: 'body', head: [0, 1, 0], tail: [0, 1, 2] },
			{ name: 'leg', parent: 'body', head: [1, 1, 0], tail: [1, 0, 0] }
		]));
		expect(bonesInBox({ min: [0.9, 0, -0.1], max: [1.1, 0.9, 0.1] }, bones)).toEqual([1]);
	});
});
