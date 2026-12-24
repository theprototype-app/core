// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { seamPicture, seamOnThing, SEAM_W, SEAM_H } from '../../../src/lib/settle/settleSeam.js';
import { settle } from '../../../src/lib/settle/settlePatch.js';

const SOIL = [0.1, 0.07, 0.04];
const wall = (columns, rows, size) => {
	const t = [];
	for (let i = 0; i < columns; i++)
		for (let j = 0; j < rows; j++) {
			const [x, y, X, Y] = [i * size, j * size, (i + 1) * size, (j + 1) * size];
			t.push(x, y, 0, X, y, 0, X, Y, 0, x, y, 0, X, Y, 0, x, Y, 0);
		}
	return new Float32Array(t);
};
const seam = () => ({ position: [], normal: [], uv: [] });
const row = (px, j) => {
	let light = 0;
	let alpha = 0;
	for (let i = 0; i < SEAM_W; i++) {
		light += px[(j * SEAM_W + i) * 4] / SEAM_W;
		alpha += px[(j * SEAM_W + i) * 4 + 3] / SEAM_W;
	}
	return { light, alpha };
};

describe('the seam between a thing and the ground', () => {
	it('is dark and thick at the touch and gone at the far edge', () => {
		const px = seamPicture(SOIL, [0.2, 0.2, 0.1]);
		expect(px.length).toBe(SEAM_W * SEAM_H * 4);
		expect(row(px, 0).alpha).toBeGreaterThan(215);
		expect(row(px, 127).alpha).toBeLessThan(2);
		expect(row(px, 0).light).toBeLessThan(row(px, 60).light);
	});
	it('climbs a wall no higher than the band and faces the same way', () => {
		const out = seam();
		seamOnThing(out, wall(10, 10, 0.1), 0, 0.1, () => 0);
		expect(out.position.length).toBeGreaterThan(0);
		expect(out.uv.length / 2).toBe(out.position.length / 3);
		for (let i = 0; i < out.position.length; i += 3) {
			expect(out.position[i + 1]).toBeLessThan(0.25);
			expect(out.normal[i + 2]).toBeGreaterThan(0.9);
		}
	});
	it('keeps to its allowance on a very fine thing', () => {
		const out = seam();
		seamOnThing(out, wall(400, 40, 0.005), 0, 0.1, () => 0, 300);
		expect(out.position.length / 9).toBeLessThanOrEqual(300 * 2.5 + 4);
	});
	it('comes with a settled thing, all numbers real', () => {
		const tris = wall(10, 10, 0.1);
		const back = tris.map((v, i) => (i % 3 === 2 ? -1 : v));
		const s = 10;
		const pos = new Float32Array([-s, 0, -s, -s, 0, s, s, 0, s, -s, 0, -s, s, 0, s, s, 0, -s]);
		const r = settle(
			[{ tris: new Float32Array([...tris, ...back]), min: [0, 0, -1], max: [1, 1, 0] }],
			{ pos, nor: pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), uv: null, col: null }
		);
		expect(r.seam.position.length).toBeGreaterThan(0);
		for (const a of ['position', 'normal', 'uv']) expect(Array.from(r.seam[a]).every(Number.isFinite)).toBe(true);
	});
});
