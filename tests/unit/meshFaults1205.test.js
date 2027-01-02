// @ts-nocheck — mesh fixtures built ad hoc (the checkJs rule for test fixtures)
// fw-mesh-tools (DESIGN 8.3 step 1): the facts summary names bad faces by index (flipped, zero-area, non-manifold);
// BUG-B3: create_mesh's subdivide size is exact on open meshes; edit_mesh subdivide_smooth's size is known first.
import { describe, it, expect } from 'vitest';
import { meshFacts } from '../../src/lib/ai/meshFactsCore.js';
import { subdivisionSize, smoothSubdivideTriangles, catmullClark } from '../../src/lib/ai/worldToolsCore.js';

function soup(quads) {
	const tris = [];
	const partition = [];
	for (const q of quads) {
		const v = q.map(([x, y, z]) => ({ x, y, z }));
		partition.push([tris.length, tris.length + 1]);
		tris.push([v[0], v[1], v[2]], [v[0], v[2], v[3]]);
	}
	return { tris, partition };
}
const h = 0.5;
const box = () => [
	[[-h, h, -h], [-h, h, h], [h, h, h], [h, h, -h]],
	[[-h, -h, h], [-h, -h, -h], [h, -h, -h], [h, -h, h]],
	[[-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]],
	[[h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h]],
	[[h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h]],
	[[-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h]]
];

describe('bad faces', () => {
	it('a clean box has no faults', () => {
		const { tris, partition } = soup(box());
		const a = meshFacts(tris, partition, {});
		expect(a.summary.faults).toBeUndefined();
		expect(a.summary.say).not.toContain('BAD FACES');
	});
	it('one flipped face is named by index', () => {
		const q = box();
		q[4] = [...q[4]].reverse();
		const { tris, partition } = soup(q);
		const s = meshFacts(tris, partition, {}).summary;
		expect(s.faults.flipped).toEqual({ count: 1, faces: [4] });
		expect(s.say).toContain('1 flipped (faces 4)');
	});
	it('a zero-area face and a non-manifold fin are named', () => {
		const q = box();
		q.push([[0, h, 0], [0, h, 0], [0, h, 0], [0, h, 0]]);
		q.push([[-h, h, h], [h, h, h], [h, 2, h], [-h, 2, h]]); // a fin on the top-front edge: 3 faces there
		const { tris, partition } = soup(q);
		const f = meshFacts(tris, partition, {}).summary.faults;
		expect(f.zeroArea.faces).toEqual([6]);
		expect(f.nonManifold.faces).toEqual([0, 2, 7]);
	});
	it('lists at most 20 indices with the full count', () => {
		const q = [];
		for (let i = 0; i < 25; i++) q.push([[i, 0, 0], [i, 0, 0], [i, 0, 0], [i, 0, 0]]);
		const f = meshFacts(soup(q).tris, soup(q).partition, {}).summary.faults;
		expect(f.zeroArea.count).toBe(25);
		expect(f.zeroArea.faces).toHaveLength(20);
	});
});

describe('BUG-B3 subdivision size', () => {
	const quad = { vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], faces: [[0, 1, 2, 3]] };
	const cube = {
		vertices: [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
		faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]]
	};
	it('an open quad: 9 vertices after one level, 25 after two (was 7)', () => {
		expect(subdivisionSize(quad, 1)).toEqual({ vertices: 9, faces: 4 });
		expect(subdivisionSize(quad, 2)).toEqual({ vertices: 25, faces: 16 });
	});
	it('matches what Catmull-Clark makes, open and closed', () => {
		for (const m of [quad, cube]) for (const l of [1, 2]) {
			const out = catmullClark(m, l);
			expect(subdivisionSize(m, l)).toEqual({ vertices: out.vertices.length, faces: out.faces.length });
		}
	});
	it('edit_mesh subdivide_smooth triangles: a cube of quads, all picked', () => {
		const six = Array(6).fill(2);
		expect(smoothSubdivideTriangles(12, six, 1)).toBe(48);
		expect(smoothSubdivideTriangles(12, six, 3)).toBe(768);
		expect(smoothSubdivideTriangles(12, [2], 2)).toBe(10 + 32);
	});
});
