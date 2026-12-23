// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { bodyWeights } from '../../src/lib/rig/bodyWeights.js';
import { holes } from '../../src/lib/rig/holes.js';

// a closed tube along x, 2 long, with a ball at each end
const tube = (rings = 41, around = 20) => {
	const positions = [], index = [];
	for (let i = 0; i < rings; i++) for (let k = 0; k < around; k++) {
		const t = i / (rings - 1), a = (k / around) * Math.PI * 2, r = 0.2 * Math.sqrt(Math.max(0, 1 - Math.pow(Math.abs(t * 2 - 1), 8)));
		positions.push(t * 2 - 1, Math.cos(a) * r, Math.sin(a) * r);
	}
	for (let i = 0; i + 1 < rings; i++) for (let k = 0; k < around; k++) {
		const a = i * around + k, b = i * around + ((k + 1) % around), c = a + around, d = b + around;
		index.push(a, b, c, b, d, c);
	}
	return { name: 'tube', positions: new Float32Array(positions), index: new Uint32Array(index) };
};
const bones = [
	{ name: 'A', parent: null, head: [-1, 0, 0], tail: [0, 0, 0] },
	{ name: 'B', parent: 'A', head: [0, 0, 0], tail: [1, 0, 0] }
];
// bone B turns round z at the middle
const bend = (positions, ofB, deg) => {
	const s = Math.sin((deg * Math.PI) / 180), c = Math.cos((deg * Math.PI) / 180), out = new Float32Array(positions.length);
	for (let v = 0; v < positions.length / 3; v++) {
		const [x, y, z] = positions.slice(v * 3, v * 3 + 3), w = ofB(v);
		out.set([x + (x * c - y * s - x) * w, y + (x * s + y * c - y) * w, z], v * 3);
	}
	return out;
};
const look = (part, posed) => holes([part], [part.positions], [['bend', [posed]]], { size: 2, min: 3 })[0].spots;

describe('holes: the inside of a closed skin must not show in a pose', () => {
	const part = tube();
	it('finds nothing at rest', () => expect(look(part, part.positions)).toEqual([]));
	it('finds nothing where bodyWeights bends the tube', () => {
		const w = bodyWeights([part], bones), one = w.parts?.[0] ?? w[0] ?? w, sum = (v) => [0, 1, 2, 3].reduce((s, k) => s + (one.skinIndex[v * 4 + k] === 1 ? one.skinWeight[v * 4 + k] : 0), 0);
		expect(sum(0)).toBeLessThan(0.05);
		expect(sum(part.positions.length / 3 - 1)).toBeGreaterThan(0.95);
		expect(look(part, bend(part.positions, sum, 50))).toEqual([]);
	});
	it('finds a hole that is torn into the skin', () => {
		const torn = { ...part, index: part.index.slice() }, posed = part.positions.slice();
		// the ring in the middle is pushed out through itself on one side
		for (let v = 20 * 20; v < 21 * 20; v++) if (posed[v * 3 + 1] > 0.05) posed[v * 3] += 0.35;
		expect(look(torn, posed).length).toBeGreaterThan(0);
	});
});
