// @ts-nocheck
// modifier-stack (1.96): Mirror, Bevel, Solidify cores (src/lib/meshOps/modifiers.js): counts, normals, closed where expected.
import { describe, it, expect } from 'vitest';
import { evaluateModifiers, polyFromSoup, normalizeModifier, mirrorPoly, solidifyPoly, bevelPoly, soupFromPoly } from '../../src/lib/meshOps/modifiers.js';

/** quads (corner lists into `pts`) as a soup with its partition */
function soupOf(pts, quads, uv = false) {
	const positions = [];
	const uvs = [];
	const faces = [];
	const corners = [
		[0, 0],
		[1, 0],
		[1, 1],
		[0, 1]
	];
	quads.forEach((q, qi) => {
		for (const tri of [
			[0, 1, 2],
			[0, 2, 3]
		])
			for (const k of tri) {
				positions.push(...pts[q[k]]);
				uvs.push(...corners[k]);
			}
		faces.push([qi * 2, qi * 2 + 1]);
	});
	return { positions: new Float32Array(positions), uvs: uv ? new Float32Array(uvs) : null, groups: null, faces, edges: null };
}

function cube(x0 = 0, size = 1) {
	const s = size;
	const pts = [
		[x0, 0, 0],
		[x0 + s, 0, 0],
		[x0 + s, s, 0],
		[x0, s, 0],
		[x0, 0, s],
		[x0 + s, 0, s],
		[x0 + s, s, s],
		[x0, s, s]
	];
	// outward windings
	return soupOf(pts, [
		[0, 3, 2, 1],
		[4, 5, 6, 7],
		[0, 1, 5, 4],
		[2, 3, 7, 6],
		[1, 2, 6, 5],
		[0, 4, 7, 3]
	], true);
}

const plane = (x0 = 0) =>
	soupOf(
		[
			[x0, 0, 0],
			[x0 + 1, 0, 0],
			[x0 + 1, 1, 0],
			[x0, 1, 0]
		],
		[[0, 1, 2, 3]],
		true
	);

/** vertex / face counts and the edge census of an output soup */
function census(out) {
	const pm = polyFromSoup(out);
	const dir = new Map();
	for (const f of pm.F) for (let i = 0; i < f.v.length; i++) dir.set(f.v[i] + '>' + f.v[(i + 1) % f.v.length], (dir.get(f.v[i] + '>' + f.v[(i + 1) % f.v.length]) ?? 0) + 1);
	let open = 0;
	let bad = 0;
	for (const [k, n] of dir) {
		const [a, b] = k.split('>');
		const back = dir.get(b + '>' + a) ?? 0;
		if (n !== 1) bad++;
		else if (back === 0) open++;
		else if (back !== 1) bad++;
	}
	let volume = 0;
	const p = out.positions;
	for (let t = 0; t < p.length; t += 9)
		volume += (p[t] * (p[t + 4] * p[t + 8] - p[t + 5] * p[t + 7]) - p[t + 1] * (p[t + 3] * p[t + 8] - p[t + 5] * p[t + 6]) + p[t + 2] * (p[t + 3] * p[t + 7] - p[t + 4] * p[t + 6])) / 6;
	return { vertices: pm.P.length / 3, faces: pm.F.length, triangles: p.length / 9, open, bad, volume, sizes: pm.F.map((f) => f.v.length).sort((a, b) => a - b) };
}

describe('modifier stack: the soup round trip', () => {
	it('a cube reads as 8 vertices and 6 quads and writes back closed', () => {
		const c = census(soupFromPoly(polyFromSoup(cube())));
		expect(c).toMatchObject({ vertices: 8, faces: 6, triangles: 12, open: 0, bad: 0 });
		expect(c.volume).toBeCloseTo(1, 6);
	});
	it('normalizes entries and drops what it does not know', () => {
		expect(normalizeModifier({ type: 'mirror', axis: 'ZXx' })).toEqual({ type: 'mirror', axis: 'xz', merge: 0.001, clip: false });
		expect(normalizeModifier({ type: 'bevel', segments: 40, limit: 'x' })).toMatchObject({ segments: 6, limit: 'angle', angle: 30 });
		expect(normalizeModifier({ type: 'solidify', offset: 5, off: true })).toMatchObject({ offset: 1, even: true, off: true });
		expect(normalizeModifier({ type: 'twist' })).toBeNull();
	});
});

describe('Mirror', () => {
	it('welds the seam: a quad touching the plane becomes two quads on six vertices, same normal', () => {
		const out = evaluateModifiers(plane(0), [{ type: 'mirror', axis: 'x' }]);
		const c = census(out);
		expect(c).toMatchObject({ vertices: 6, faces: 2, triangles: 4, bad: 0 });
		for (let t = 0; t < out.positions.length; t += 9) {
			const p = out.positions;
			const nz = (p[t + 3] - p[t]) * (p[t + 7] - p[t + 1]) - (p[t + 4] - p[t + 1]) * (p[t + 6] - p[t]);
			expect(nz).toBeGreaterThan(0);
		}
		expect(out.uvs.length).toBe(out.positions.length / 3 * 2);
	});
	it('merge distance pins near vertices onto the plane; 0 leaves a gap', () => {
		expect(census(evaluateModifiers(plane(0.0005), [{ type: 'mirror', axis: 'x' }])).vertices).toBe(6);
		expect(census(evaluateModifiers(plane(0.0005), [{ type: 'mirror', axis: 'x', merge: 0 }])).vertices).toBe(8);
	});
	it('a cube away from the plane gives two closed cubes; two axes give four', () => {
		const c = census(evaluateModifiers(cube(0.5), [{ type: 'mirror', axis: 'x' }]));
		expect(c).toMatchObject({ vertices: 16, faces: 12, open: 0, bad: 0 });
		expect(c.volume).toBeCloseTo(2, 5);
		const pm = mirrorPoly(polyFromSoup(soupOf([[1, 1, 1], [2, 1, 1], [2, 2, 1], [1, 2, 1]], [[0, 1, 2, 3]])), { axis: 'xy', merge: 0.001, clip: false });
		expect(pm.F.length).toBe(4);
	});
	it('clip cuts the far side away first: a centred cube stays one closed cube with a seam', () => {
		const c = census(evaluateModifiers(cube(-0.5), [{ type: 'mirror', axis: 'x', clip: true }]));
		expect(c).toMatchObject({ vertices: 12, faces: 10, open: 0, bad: 0 });
		expect(c.volume).toBeCloseTo(1, 5);
		// without clip the far half is mirrored over the near one (overlapping shells)
		expect(census(evaluateModifiers(cube(-0.5), [{ type: 'mirror', axis: 'x' }])).faces).toBe(12);
	});
	it('carries edge marks to the mirrored side', () => {
		const s = plane(0.5);
		s.edges = { at: [0], val: [512] };
		expect(evaluateModifiers(s, [{ type: 'mirror', axis: 'x' }]).edges.at.length).toBe(2);
	});
});

describe('Solidify', () => {
	it('an open quad becomes a closed slab of the asked thickness', () => {
		const c = census(evaluateModifiers(plane(), [{ type: 'solidify', thickness: 0.1 }]));
		expect(c).toMatchObject({ vertices: 8, faces: 6, triangles: 12, open: 0, bad: 0 });
		expect(c.volume).toBeCloseTo(0.1, 5);
	});
	it('offset places the slab: -1 keeps the surface as the outside, 1 grows outward, 0 is centred', () => {
		const zs = (offset) => {
			const p = evaluateModifiers(plane(), [{ type: 'solidify', thickness: 0.2, offset }]).positions;
			let lo = Infinity;
			let hi = -Infinity;
			for (let i = 2; i < p.length; i += 3) {
				lo = Math.min(lo, p[i]);
				hi = Math.max(hi, p[i]);
			}
			return [Math.round(lo * 1e4) / 1e4, Math.round(hi * 1e4) / 1e4];
		};
		expect(zs(-1)).toEqual([-0.2, 0]);
		expect(zs(1)).toEqual([0, 0.2]);
		expect(zs(0)).toEqual([-0.1, 0.1]);
	});
	it('a closed cube gets an inner shell and no rim; even thickness keeps the walls 0.1 thick', () => {
		const even = census(evaluateModifiers(cube(), [{ type: 'solidify', thickness: 0.1 }]));
		expect(even).toMatchObject({ vertices: 16, faces: 12, open: 0, bad: 0 });
		expect(even.volume).toBeCloseTo(1 - 0.8 ** 3, 4);
		const plain = census(evaluateModifiers(cube(), [{ type: 'solidify', thickness: 0.1, even: false }]));
		expect(plain.volume).toBeLessThan(even.volume - 0.05);
	});
	it('a negative thickness grows the other way and still faces outward', () => {
		const c = census(evaluateModifiers(plane(), [{ type: 'solidify', thickness: -0.1 }]));
		expect(c).toMatchObject({ faces: 6, open: 0, bad: 0 });
		expect(c.volume).toBeCloseTo(0.1, 5);
	});
});

describe('Bevel', () => {
	it('chamfers every edge of a cube: 6 faces + 12 strips + 8 corner triangles, closed', () => {
		const c = census(evaluateModifiers(cube(), [{ type: 'bevel', width: 0.1 }]));
		expect(c).toMatchObject({ vertices: 24, faces: 26, open: 0, bad: 0 });
		expect(c.sizes.filter((n) => n === 3).length).toBe(8);
		// the cube minus 12 edge prisms and the corner pieces: between the rounded and the sharp volume
		expect(c.volume).toBeGreaterThan(0.93);
		expect(c.volume).toBeLessThan(0.99);
	});
	it('segments round the strips on a quarter circle and fan the corners', () => {
		const r = bevelPoly(polyFromSoup(cube()), { width: 0.1, segments: 3, limit: 'none', angle: 30 });
		expect(r.bevelled).toBe(12);
		const out = soupFromPoly(r);
		const c = census(out);
		expect(c).toMatchObject({ vertices: 24 + 48 + 8, faces: 6 + 36 + 72, open: 0, bad: 0 });
		// every point of the strip along the z edge at x = y = 0 lies 0.1 from the axis x = y = 0.1
		const p = out.positions;
		let onArc = 0;
		for (let i = 0; i < p.length; i += 3)
			if (p[i] < 0.1 - 1e-6 && p[i + 1] < 0.1 - 1e-6 && Math.abs(p[i + 2] - 0.1) < 1e-6) {
				expect(Math.hypot(p[i] - 0.1, p[i + 1] - 0.1)).toBeCloseTo(0.1, 5);
				onArc++;
			}
		expect(onArc).toBeGreaterThan(0);
	});
	it('limit by angle skips flat edges; limit by marks takes only marked ones', () => {
		const flat = soupOf(
			[
				[0, 0, 0],
				[1, 0, 0],
				[2, 0, 0],
				[0, 1, 0],
				[1, 1, 0],
				[2, 1, 0]
			],
			[
				[0, 1, 4, 3],
				[1, 2, 5, 4]
			]
		);
		const none = evaluateModifiers(flat, [{ type: 'bevel', width: 0.1 }]);
		expect(census(none)).toMatchObject({ vertices: 6, faces: 2 });
		expect(none.notes[0]).toMatch(/no edge is sharper/);
		expect(bevelPoly(polyFromSoup(cube()), { width: 0.1, segments: 1, limit: 'angle', angle: 30 }).bevelled).toBe(12);
		expect(bevelPoly(polyFromSoup(cube()), { width: 0.1, segments: 1, limit: 'angle', angle: 120 }).bevelled).toBe(0);
		const marked = cube();
		marked.edges = { at: [0], val: [512] }; // the first side of the first triangle: a cube edge
		const r = bevelPoly(polyFromSoup(marked), { width: 0.1, segments: 1, limit: 'marks', angle: 30 });
		expect(r.bevelled).toBe(1);
		const c = census(soupFromPoly(r));
		expect(c).toMatchObject({ vertices: 10, faces: 7, open: 0, bad: 0 });
		expect(c.sizes).toEqual([4, 4, 4, 4, 4, 5, 5]);
	});
	it('holds the width under the shortest edge it touches and says so', () => {
		const out = evaluateModifiers(cube(), [{ type: 'bevel', width: 5, limit: 'none' }]);
		expect(out.notes[0]).toMatch(/width held to 0.45 m/);
		expect(census(out)).toMatchObject({ open: 0, bad: 0 });
	});
	it('keeps uvs and every face normal pointing out of a cube', () => {
		const out = evaluateModifiers(cube(), [{ type: 'bevel', width: 0.1, segments: 2, limit: 'none' }]);
		expect(out.uvs.length).toBe((out.positions.length / 3) * 2);
		const p = out.positions;
		for (let t = 0; t < p.length; t += 9) {
			const e1 = [p[t + 3] - p[t], p[t + 4] - p[t + 1], p[t + 5] - p[t + 2]];
			const e2 = [p[t + 6] - p[t], p[t + 7] - p[t + 1], p[t + 8] - p[t + 2]];
			const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
			const c = [(p[t] + p[t + 3] + p[t + 6]) / 3 - 0.5, (p[t + 1] + p[t + 4] + p[t + 7]) / 3 - 0.5, (p[t + 2] + p[t + 5] + p[t + 8]) / 3 - 0.5];
			expect(n[0] * c[0] + n[1] * c[1] + n[2] * c[2]).toBeGreaterThan(0);
		}
	});
});

describe('the stack', () => {
	it('runs in order: mirror, solidify, bevel on a quad gives one closed bevelled slab', () => {
		const out = evaluateModifiers(plane(0), [
			{ type: 'mirror', axis: 'x' },
			{ type: 'solidify', thickness: 0.2 },
			{ type: 'bevel', width: 0.05, segments: 2 }
		]);
		const c = census(out);
		expect(c).toMatchObject({ open: 0, bad: 0 });
		expect(c.volume).toBeGreaterThan(0.38);
		expect(c.volume).toBeLessThan(0.4);
		expect(out.faces.flat().length).toBe(out.positions.length / 9);
	});
	it('skips an entry that is switched off or unknown', () => {
		const out = evaluateModifiers(plane(), [{ type: 'solidify', thickness: 0.1, off: true }, { type: 'lattice' }]);
		expect(census(out)).toMatchObject({ vertices: 4, faces: 1 });
	});
	it('solidify does not move the cage arrays it was given', () => {
		const s = plane();
		const before = Array.from(s.positions);
		solidifyPoly(polyFromSoup(s), { thickness: 0.3, offset: 1, even: true });
		expect(Array.from(s.positions)).toEqual(before);
	});
});
