// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { distance, thinGrid } from '../../../src/lib/settle/settleCore.js';
import { settle, clusters, soilFor, MAX_TRIANGLES } from '../../../src/lib/settle/settlePatch.js';

const box = (x, y, z, w, h, d) => {
	const c = [];
	for (const s of [0, 1]) for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) c.push([x + (a - 0.5) * w, y + s * h, z + (b - 0.5) * d]); // prettier-ignore
	const quads = [[0, 1, 2, 3], [7, 6, 5, 4], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]]; // prettier-ignore
	const tris = new Float32Array(quads.flatMap(([a, b, e, f]) => [a, b, e, a, e, f]).flatMap((i) => c[i]));
	return { tris, min: [x - w / 2, y, z - d / 2], max: [x + w / 2, y + h, z + d / 2] };
};
const plain = (size = 20, h = () => 0) => {
	const pos = [];
	const s = size / 2;
	for (const [x, z] of [[-s, -s], [-s, s], [s, s], [-s, -s], [s, s], [s, -s]]) pos.push(x, h(x, z), z); // prettier-ignore
	return { pos: new Float32Array(pos), nor: new Float32Array(pos.map((_, i) => (i % 3 === 1 ? 1 : 0))), uv: null, col: null };
};

describe('settle into the ground', () => {
	it('measures distance', () => {
		const d = distance(new Uint8Array([1, 0, 0, 0, 0, 0]), 3, 2);
		expect(d[2]).toBeCloseTo(2);
		expect(d[4]).toBeCloseTo(Math.SQRT2);
	});
	it('thins a flat grid to two triangles', () => {
		expect(thinGrid(16, () => 0)().length).toBe(6);
	});
	it('banks earth against a crate, dark at the foot, ground colour under the rim', () => {
		const crate = box(0, 0, 0, 1, 1, 1);
		const r = settle([crate], plain());
		expect(r.index.length / 3).toBeGreaterThan(500);
		expect(r.index.length / 3).toBeLessThan(MAX_TRIANGLES);
		let high = 0;
		let rim = 0;
		for (let i = 0; i < r.position.length; i += 3) {
			const [x, y, z] = r.position.slice(i, i + 3);
			expect(Number.isFinite(x + y + z + r.normal[i] + r.color[i])).toBe(true);
			high = Math.max(high, y);
			if (y < -0.0055) {
				rim++;
				for (let c = 0; c < 3; c++) expect(r.color[i + c]).toBeCloseTo(1, 1);
			}
		}
		expect(high).toBeGreaterThan(0.03);
		expect(high).toBeLessThan(0.25);
		expect(rim).toBeGreaterThan(10);
	});
	it('sinks a thing once: settling it again moves nothing', () => {
		const down = -settle([box(0, 0, 0, 1, 1, 1)], plain()).moves.values().next().value;
		expect(down).toBeGreaterThan(0.005);
		expect(down).toBeLessThan(0.05);
		expect(Math.abs(settle([box(0, -down, 0, 1, 1, 1)], plain()).moves.values().next().value)).toBeLessThan(1e-4);
	});
	it('leaves alone what hangs in the air and what is pinned', () => {
		const r = settle([box(0, 2, 0, 1, 1, 1)], plain());
		expect(r.near.size).toBe(0);
		expect(r.index.length).toBe(0);
		const pinned = { ...box(0, 0, 0, 1, 1, 1), fixed: true };
		expect(settle([pinned], plain()).moves.get(pinned)).toBe(0);
	});
	it('follows a slope', () => {
		const slope = (x) => 0.2 * x;
		const r = settle([box(0, 0, 0, 0.6, 0.6, 0.6)], plain(20, slope));
		for (let i = 0; i < r.position.length; i += 3) expect(r.position[i + 1] - slope(r.position[i])).toBeGreaterThan(-0.4);
		expect(r.near.size).toBe(1);
	});
	it('keeps things far apart in patches of their own, and answers how near a point is', () => {
		const a = box(-5, 0, 0, 1, 1, 1);
		const b = box(5, 0, 0, 1, 1, 1);
		expect(clusters([a, b]).length).toBe(2);
		expect(clusters([a, box(-4.2, 0, 0, 0.5, 0.5, 0.5)]).length).toBe(1);
		const r = settle([a, b], plain());
		expect(r.nearness(5, 0)).toBe(0);
		expect(r.nearness(0, 0)).toBeGreaterThan(1);
	});
	it('stays under the inside floor of a hollow thing', () => {
		const tray = box(0, 0, 0, 1, 0.01, 1);
		const r = settle([tray], plain(), { crumbs: false });
		for (let i = 0; i < r.position.length; i += 3)
			if (Math.abs(r.position[i]) < 0.45 && Math.abs(r.position[i + 2]) < 0.45) expect(r.position[i + 1]).toBeLessThan(0.01);
	});
	it('turns grass to brown earth and darkens the rest', () => {
		const s = soilFor([0.05, 0.2, 0.03]);
		expect(s[0]).toBeGreaterThan(s[1]);
		expect(soilFor([0.6, 0.55, 0.4])[1]).toBeLessThan(0.4);
	});
});
