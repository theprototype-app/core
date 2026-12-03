// @ts-nocheck — mesh fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 (110-data-eyes), scout row 4: mesh facts as data (edit_mesh {summary: true}). Pure core; the meshes are
// the scout's own: the "arm" of request 7 (a box 1 x 0.2 x 0.2 m) cut right (three rings) and cut wrong (the loop
// cut that went across the top and left the front and back uncut).
import { describe, it, expect } from 'vitest';
import { meshFacts, FACTS_MAX_TRIANGLES } from '../../src/lib/ai/meshFactsCore.js';

/** quads [[p0, p1, p2, p3], …] (corners in order) to triangles + a partition (one face per quad) */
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

/** a box from x0 to x1 (y, z from -h to h) as side quads cut at `xs`, wound outward */
function sides(xs, h = 0.1) {
	const quads = [];
	for (let i = 0; i + 1 < xs.length; i++) {
		const [a, b] = [xs[i], xs[i + 1]];
		quads.push([[a, h, -h], [a, h, h], [b, h, h], [b, h, -h]]); // top (+y)
		quads.push([[a, -h, h], [a, -h, -h], [b, -h, -h], [b, -h, h]]); // bottom
		quads.push([[a, -h, h], [b, -h, h], [b, h, h], [a, h, h]]); // front (+z)
		quads.push([[b, -h, -h], [a, -h, -h], [a, h, -h], [b, h, -h]]); // back
	}
	return quads;
}
const caps = (x0, x1, h = 0.1) => [
	[[x1, -h, h], [x1, -h, -h], [x1, h, -h], [x1, h, h]], // right (+x)
	[[x0, -h, -h], [x0, -h, h], [x0, h, h], [x0, h, -h]] // left
];

describe('a plain box', () => {
	const { tris, partition } = soup([...sides([-0.5, 0.5], 0.5), ...caps(-0.5, 0.5, 0.5)]);
	const a = meshFacts(tris, partition, { name: 'Box', primitive: 'Box', shading: 'flat' });

	it('answers in the narrow shape with no items', () => {
		expect([a.count, a.items, a.more, 'next' in a]).toEqual([6, [], 6, false]);
	});

	it('counts, kinds, size, area', () => {
		const s = a.summary;
		expect(s.counts).toEqual({ faces: 6, triangles: 12, vertices: 8, edges: 12 });
		expect(s.kinds).toEqual({ triangles: 0, quads: 6, ngons: 0 });
		expect(s.size).toEqual([1, 1, 1]);
		expect(s.area).toBe(6);
	});

	it('faces grouped by direction, each with its area and where it lies', () => {
		expect(a.summary.directions).toEqual([
			{ direction: 'top', faces: 1, area: 1, at: 'y 0.5' },
			{ direction: 'bottom', faces: 1, area: 1, at: 'y -0.5' },
			{ direction: 'front', faces: 1, area: 1, at: 'z 0.5' },
			{ direction: 'back', faces: 1, area: 1, at: 'z -0.5' },
			{ direction: 'right', faces: 1, area: 1, at: 'x 0.5' },
			{ direction: 'left', faces: 1, area: 1, at: 'x -0.5' }
		]);
	});

	it('closed, one piece, 12 sharp edges, no loop, symmetric three ways, still a primitive', () => {
		const s = a.summary;
		expect([s.closed, s.pieces, s.closedLoops, s.closedRings]).toEqual([true, 1, 0, 3]);
		expect(s.sharp).toEqual({ edges: 12, length: 12, overDeg: 30 });
		expect(s.borders).toEqual({ count: 0, edges: 0 });
		expect(s.loose).toEqual({ vertices: 0 });
		expect(s.symmetric).toEqual(['x', 'y', 'z']);
		expect(s.say).toBe('Box: 6 faces (6 quads), 8 vertices, 12 edges; 1 x 1 x 1 m; closed, 1 piece; no closed edge loop; 12 sharp edges; symmetric across x, y, z; flat shaded; still a Box primitive');
	});
});

describe('scout request 7: three loop cuts around the arm', () => {
	it('cut right: three closed loops around x, named with where they lie', () => {
		const { tris, partition } = soup([...sides([-0.5, -0.25, 0, 0.25, 0.5]), ...caps(-0.5, 0.5)]);
		const s = meshFacts(tris, partition, { name: 'Arm' }).summary;
		expect(s.counts).toEqual({ faces: 18, triangles: 36, vertices: 20, edges: 36 });
		expect(s.closed).toBe(true);
		expect(s.closedLoops).toBe(3);
		expect(s.loops.map((l) => [l.around, l.at, l.edges, l.length])).toEqual([
			['x', -0.25, 4, 0.8],
			['x', 0, 4, 0.8],
			['x', 0.25, 4, 0.8]
		]);
		expect(s.loops[0]).toEqual({ name: 'loop 1', edges: 4, length: 0.8, around: 'x', at: -0.25, centre: [-0.25, 0, 0], size: [0, 0.2, 0.2] });
		// the four bands between the cuts (and the two ends) are rings of faces around x
		expect(s.rings.filter((r) => r.around === 'x').map((r) => [r.faces, r.from, r.to])).toEqual([[4, -0.5, -0.25], [4, -0.25, 0], [4, 0, 0.25], [4, 0.25, 0.5]]);
		expect(s.loose.vertices).toBe(0);
		expect(s.say).toContain('3 closed edge loops: 3 around x (at -0.25, 0, 0.25)');
		expect(s.made).toBe('hand-edited mesh');
	});

	it('cut wrong (across the top and bottom only): no closed loop, loose vertices, open: said without a picture', () => {
		const h = 0.1;
		const quads = [];
		const xs = [-0.5, -0.25, 0, 0.25, 0.5];
		for (let i = 0; i + 1 < xs.length; i++) {
			const [a, b] = [xs[i], xs[i + 1]];
			quads.push([[a, h, -h], [a, h, h], [b, h, h], [b, h, -h]]); // top, cut
			quads.push([[a, -h, h], [a, -h, -h], [b, -h, -h], [b, -h, h]]); // bottom, cut
		}
		quads.push([[-0.5, -h, h], [0.5, -h, h], [0.5, h, h], [-0.5, h, h]]); // front, NOT cut
		quads.push([[0.5, -h, -h], [-0.5, -h, -h], [-0.5, h, -h], [0.5, h, -h]]); // back, NOT cut
		quads.push(...caps(-0.5, 0.5));
		const { tris, partition } = soup(quads);
		const s = meshFacts(tris, partition, { name: 'Arm' }).summary;
		expect(s.closedLoops).toBe(0);
		expect(s.closed).toBe(false);
		expect(s.loose.vertices).toBe(12);
		expect(s.loose.at).toHaveLength(4);
		expect(s.say).toContain('no closed edge loop');
		expect(s.say).toContain("12 loose vertices on a neighbouring face's edge (that face was not cut)");
	});
});

describe('open, parts, big', () => {
	it('a box without its top: one border, closed, with its length and where it lies', () => {
		const all = [...sides([-0.5, 0.5], 0.5), ...caps(-0.5, 0.5, 0.5)];
		const { tris, partition } = soup(all.filter((_, i) => i !== 0));
		const s = meshFacts(tris, partition).summary;
		expect(s.closed).toBe(false);
		expect(s.borders).toEqual({ count: 1, edges: 4, list: [{ edges: 4, length: 4, closed: true, around: 'y', at: 0.5, centre: [0, 0.5, 0], size: [1, 0, 1] }] });
		expect(s.loose.vertices).toBe(0);
		expect(s.say).toContain('OPEN: 1 border, 4 edges');
		expect(s.symmetric).toEqual(['x', 'z']);
	});

	it('two boxes apart are two pieces; a triangle and an n-gon are counted as such', () => {
		const far = sides([2, 3], 0.5).concat(caps(2, 3, 0.5));
		const { tris, partition } = soup([...sides([-0.5, 0.5], 0.5), ...caps(-0.5, 0.5, 0.5), ...far]);
		expect(meshFacts(tris, partition).summary.pieces).toBe(2);
		const v = (x, y, z) => ({ x, y, z });
		const fan = [[v(0, 0, 0), v(1, 0, 0), v(1, 0, 1)], [v(0, 0, 0), v(1, 0, 1), v(0.5, 0, 1.5)], [v(0, 0, 0), v(0.5, 0, 1.5), v(0, 0, 1)], [v(5, 0, 0), v(6, 0, 0), v(5, 0, 1)]];
		const k = meshFacts(fan, [[0, 1, 2], [3]]).summary.kinds;
		expect(k).toEqual({ triangles: 1, quads: 0, ngons: 1 });
	});

	it('parts by name with their faces and area', () => {
		const { tris, partition } = soup([...sides([-0.5, 0.5], 0.5), ...caps(-0.5, 0.5, 0.5)]);
		tris[0].mi = 1;
		tris[1].mi = 1;
		const s = meshFacts(tris, partition, { slotOf: (t) => t.mi ?? 0, slotNames: ['body', 'lid'] }).summary;
		expect(s.parts).toEqual([{ slot: 0, name: 'body', faces: 5, area: 5 }, { slot: 1, name: 'lid', faces: 1, area: 1 }]);
	});

	it('a very big mesh answers the counts and says what it left out', () => {
		const one = [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }];
		const tris = Array.from({ length: FACTS_MAX_TRIANGLES + 1 }, () => one);
		const s = meshFacts(tris, tris.map((_, i) => [i])).summary;
		expect(s.counts.triangles).toBe(FACTS_MAX_TRIANGLES + 1);
		expect('closedLoops' in s).toBe(false);
		expect(s.note).toContain('not worked out');
	});
});
