// 108 M3 (lane 108-loft): sweep, loft and the result in words — the pure builder, its bounds, the three.js mesh,
// and the checks on a small scene (one floating part, one buried part).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { cleanLoft, loftBudget, buildLoftKernel, buildLoftArrays, orderSections, MAX_TRIANGLES, MAX_RING_POINTS, MAX_SECTIONS } from '../../src/lib/loft/loftCore.js';
import { buildLoftGeometry, LOFT_PARAMS } from '../../src/lib/loft/loftMesh.js';
import { checkBuild, meshOpenness, MAX_NAMES } from '../../src/lib/loft/shapeChecks.js';

const circle = (/** @type {number} */ r, /** @type {number} */ n) => Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * r, Math.sin((i / n) * Math.PI * 2) * r]);
const FLAT = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]; // a section lying flat, facing up
/** signed volume of a non-indexed soup @param {Float32Array} p */
function volume(p) {
	let v = 0;
	for (let i = 0; i < p.length; i += 9) v += (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) / 6;
	return v;
}
/** @param {any} rec */
function watertight(rec) {
	const t = /** @type {any} */ (buildLoftKernel(rec)).mesh.topologyReport();
	return t.closed && t.manifold && t.windingConflicts === 0 && t.boundaryEdges === 0;
}

describe('108 M3 the record', () => {
	it('cleans a hostile record to something bounded', () => {
		const huge = cleanLoft({ mode: 'sweep', profile: circle(1, 5000), path: Array.from({ length: 5000 }, (_, i) => [i, Math.sin(i), 0]), segments: 1e9, twist: 1e9, scaleEnd: -5, bogus: 1 });
		expect(huge.profile.length).toBe(MAX_RING_POINTS);
		expect(huge.path.length).toBe(256);
		expect(huge.twist).toBe(3600);
		expect(huge.scaleEnd).toBe(0.01);
		expect('bogus' in huge).toBe(false);
		expect(loftBudget(huge).triangles).toBeLessThanOrEqual(MAX_TRIANGLES);
		const many = cleanLoft({ mode: 'loft', sections: Array.from({ length: 40 }, (_, i) => ({ pts: circle(1, 400), o: [0, i, 0], q: FLAT })), segments: 999 });
		expect(many.sections.length).toBe(MAX_SECTIONS);
		expect(loftBudget(many).triangles).toBeLessThanOrEqual(MAX_TRIANGLES);
		expect(cleanLoft('nonsense').mode).toBe('sweep');
		expect(cleanLoft({ mode: 'loft', sections: [{ pts: [[NaN, 1]], o: [0, 0, 0] }] }).sections.length).toBe(0);
	});
	it('says what it will build before it builds it', () => {
		for (const rec of [
			{ mode: 'sweep', profile: circle(0.1, 16), path: [[0, 0, 0], [1, 0, 0], [1, 0, 1]], smooth: false, segments: 8 },
			{ mode: 'sweep', profile: circle(0.1, 12), path: circle(1, 12).map(([x, y]) => [x, 0, y]), pathClosed: true, segments: 48 },
			{ mode: 'loft', sections: [{ pts: circle(0.3, 24), o: [0, 0, 0], q: FLAT }, { pts: circle(0.5, 20), o: [0, 0.5, 0], q: FLAT }], segments: 4 },
			{ mode: 'loft', sections: [{ pts: [[0, 0], [1, 0]], o: [0, 0, 0] }, { pts: [[0, 0], [1, 0]], o: [0, 1, 0] }], profileClosed: false, segments: 3 }
		])
			expect(/** @type {any} */ (buildLoftKernel(rec)).info.triangles).toBe(loftBudget(cleanLoft(rec)).triangles);
	});
	it("the actions' caps are the builder's (they are repeated there so the builder stays in the core chunk)", async () => {
		const fs = await import('node:fs');
		const src = fs.readFileSync(new URL('../../src/lib/loft/loftActions.js', import.meta.url), 'utf8');
		const cap = (/** @type {string} */ name) => Number(new RegExp('const ' + name + ' = (\\d+);').exec(src)?.[1]);
		expect(cap('MAX_RING_POINTS')).toBe(MAX_RING_POINTS);
		expect(cap('MAX_SECTIONS')).toBe(MAX_SECTIONS);
		expect(cap('MAX_PATH_POINTS')).toBe(256);
	});
	it('every Inspector row is a key the record keeps', () => {
		const keys = Object.keys(cleanLoft({}));
		for (const row of LOFT_PARAMS) expect(keys).toContain(row.key);
	});
});

describe('108 M3 sweep', () => {
	it('a pipe round a mitred corner is closed, outward and keeps its section', () => {
		const rec = { mode: 'sweep', profile: circle(0.1, 16), path: [[0, 0, 0], [1, 0, 0], [1, 0, 1]], smooth: false, segments: 8 };
		expect(watertight(rec)).toBe(true);
		const a = /** @type {any} */ (buildLoftArrays(rec));
		const area = 0.5 * 16 * 0.01 * Math.sin((Math.PI * 2) / 16);
		// the mitre keeps the wall thickness, so the volume is the section times the centre line's length
		expect(volume(a.positions)).toBeCloseTo(area * 2, 3);
	});
	it('a smooth path, twist and taper still close', () => {
		expect(watertight({ mode: 'sweep', profile: [[-0.1, -0.1], [0.1, -0.1], [0.1, 0.1], [-0.1, 0.1]], path: [[0, 0, 0], [1, 0.5, 0], [2, 0, 1], [3, 1, 1]], twist: 270, scaleEnd: 0.3, segments: 64 })).toBe(true);
		expect(watertight({ mode: 'sweep', profile: circle(0.1, 8), path: [[0, 0, 0], [0, 2, 0]], segments: 4 })).toBe(true); // straight up
	});
	it('a closed path is a ring with no caps, its twist in whole turns', () => {
		const rec = { mode: 'sweep', profile: circle(0.1, 12), path: circle(1, 12).map(([x, y]) => [x, 0, y]), pathClosed: true, twist: 200, segments: 48 };
		const b = /** @type {any} */ (buildLoftKernel(rec));
		expect(b.info.caps).toBe(0);
		expect(watertight(rec)).toBe(true);
		expect(volume(/** @type {any} */ (buildLoftArrays(rec)).positions)).toBeGreaterThan(0);
	});
	it('an open profile is a strip with open edges, no caps', () => {
		const b = /** @type {any} */ (buildLoftKernel({ mode: 'sweep', profile: [[-0.2, 0], [0, 0.1], [0.2, 0]], profileClosed: false, path: [[0, 0, 0], [1, 0, 0]] }));
		expect(b.info.open).toBe(true);
		expect(b.mesh.topologyReport().boundaryEdges).toBeGreaterThan(0);
	});
	it('is deterministic (every peer rebuilds the same mesh from the record)', () => {
		const rec = { mode: 'sweep', profile: circle(0.1, 16), path: [[0, 0, 0], [1, 0.5, 0], [2, 0, 1]], twist: 45 };
		expect(Array.from(/** @type {any} */ (buildLoftArrays(rec)).positions)).toEqual(Array.from(/** @type {any} */ (buildLoftArrays(JSON.parse(JSON.stringify(rec)))).positions));
	});
	it('builds the cap in well under a second', () => {
		const big = cleanLoft({ mode: 'sweep', profile: circle(0.1, 128), path: circle(3, 200).map(([x, y], i) => [x, i * 0.01, y]), segments: 1024 });
		const t0 = performance.now();
		const b = /** @type {any} */ (buildLoftArrays(big));
		expect(b.info.triangles).toBeLessThanOrEqual(MAX_TRIANGLES);
		expect(performance.now() - t0).toBeLessThan(2000);
	});
});

describe('108 M3 loft', () => {
	const vase = {
		mode: 'loft',
		sections: [
			{ pts: circle(0.3, 24), o: [0, 0, 0], q: FLAT },
			{ pts: circle(0.5, 24), o: [0, 0.5, 0], q: FLAT },
			{ pts: circle(0.2, 24), o: [0, 1, 0], q: FLAT }
		]
	};
	it('a vase through three rings is closed and outward', () => {
		expect(watertight(vase)).toBe(true);
		expect(volume(/** @type {any} */ (buildLoftArrays(vase)).positions)).toBeGreaterThan(0.2);
	});
	it('sections of different counts and windings, one turned the other way up, still meet', () => {
		const odd = {
			mode: 'loft',
			sections: [
				{ pts: circle(0.3, 24), o: [0, 0, 0], q: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] },
				{ pts: circle(0.5, 20).reverse(), o: [0, 0.5, 0], q: FLAT },
				{ pts: [[-0.2, -0.2], [0.2, -0.2], [0.2, 0.2], [-0.2, 0.2]], o: [0, 1, 0], q: FLAT }
			]
		};
		expect(watertight(odd)).toBe(true);
		expect(volume(/** @type {any} */ (buildLoftArrays(odd)).positions)).toBeGreaterThan(0);
	});
	it('lines up the start of each ring, so a rotated copy does not corkscrew', () => {
		const ring = circle(0.4, 16);
		const shifted = [...ring.slice(5), ...ring.slice(0, 5)];
		const a = /** @type {any} */ (buildLoftArrays({ mode: 'loft', smooth: false, segments: 1, sections: [{ pts: ring, o: [0, 0, 0], q: FLAT }, { pts: shifted, o: [0, 1, 0], q: FLAT }] }));
		// a straight cylinder: its volume is the section's area times the height
		const area = 0.5 * 16 * 0.16 * Math.sin((Math.PI * 2) / 16);
		expect(volume(a.positions)).toBeCloseTo(area, 3);
	});
	it('a closed loft is a ring with no caps', () => {
		const ringLoft = { mode: 'loft', closed: true, sections: [0, 1, 2, 3].map((k) => ({ pts: circle(0.1, 8), o: [Math.cos((k * Math.PI) / 2), 0, Math.sin((k * Math.PI) / 2)], q: [0, Math.sin((-k * Math.PI) / 4), 0, Math.cos((-k * Math.PI) / 4)] })) };
		expect(/** @type {any} */ (buildLoftKernel(ringLoft)).info.caps).toBe(0);
		expect(watertight(ringLoft)).toBe(true);
	});
	it('puts picked sections in order along the line they make', () => {
		const order = orderSections([{ o: [0, 1, 0], id: 'mid' }, { o: [0, 0, 0], id: 'bottom' }, { o: [0, 2, 0], id: 'top' }].map((s) => s)).map((/** @type {any} */ s) => s.id);
		expect(order).toEqual(['bottom', 'mid', 'top']);
		// level: from the end nearer the first one picked
		const level = orderSections([{ o: [3, 0, 0], id: 'c' }, { o: [1, 0, 0], id: 'a' }, { o: [2, 0, 0], id: 'b' }]).map((/** @type {any} */ s) => s.id);
		expect(level).toEqual(['c', 'b', 'a']);
	});
});

describe('108 M3 the mesh', () => {
	it('carries normals, uvs and the quad partition Edit Mesh opens', () => {
		const g = buildLoftGeometry({ mode: 'sweep', profile: circle(0.1, 8), path: [[0, 0, 0], [1, 0, 0]], smooth: false, segments: 3 });
		const tris = g.attributes.position.count / 3;
		expect(g.attributes.normal).toBeTruthy();
		expect(g.attributes.uv).toBeTruthy();
		const topo = g.userData.__topo;
		expect(topo.tris.length).toBe(tris);
		// sides are quads (two triangles), the caps n-gons
		expect(topo.counts.filter((/** @type {number} */ c) => c === 2).length).toBe(8 * 3);
		expect(topo.counts.filter((/** @type {number} */ c) => c === 6).length).toBe(2);
	});
	it('builds an empty geometry from an empty record (never throws)', () => {
		expect(buildLoftGeometry({}).attributes.position).toBeUndefined();
	});
});

describe('108 M3 the result in words', () => {
	/** @param {string} name @param {number[]} size @param {number[]} at */
	const box = (name, size, at) => {
		const m = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial());
		m.name = name;
		m.position.fromArray(at);
		return m;
	};
	/** a table on the ground, a box floating over it and a box buried in its top */
	function scene() {
		const group = new THREE.Group();
		const top = box('Table top', [1.2, 0.05, 0.8], [0, 0.75, 0]);
		group.add(top);
		for (const [x, z] of [[-0.55, -0.35], [0.55, -0.35], [-0.55, 0.35], [0.55, 0.35]]) group.add(box('Leg', [0.05, 0.725, 0.05], [x, 0.3625, z]));
		const floating = box('Lamp', [0.2, 0.3, 0.2], [0.2, 1.2, 0]);
		const buried = box('Coin', [0.02, 0.01, 0.02], [0, 0.75, 0]);
		group.add(floating, buried);
		group.updateMatrixWorld(true);
		return { group, top, floating, buried };
	}
	it('names the floating part and the buried part', () => {
		const { group, floating, buried } = scene();
		const r = checkBuild(group.children, group);
		expect(r.ok).toBe(false);
		expect(r.floating.map((/** @type {any} */ f) => f.name)).toEqual(['Lamp']);
		expect(r.floating[0].above).toBe('"Table top"');
		expect(r.floating[0].gap).toBeCloseTo(1.05 - 0.775, 1);
		expect(r.inside.map((/** @type {any} */ f) => f.name)).toContain('Coin');
		expect(r.words).toContain('"Lamp" floats');
		expect(r.words).toContain('"Coin" is inside "Table top"');
		// names and counts, never a list of coordinates
		expect(JSON.stringify(r)).not.toMatch(/\[\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\s*,\s*-?\d+\.\d+\s*\][^}]*\[\s*-?\d/);
		expect(r.note).toMatch(/data/);
		void floating;
		void buried;
	});
	it('a part resting on the table is fine, and says so', () => {
		const { group } = scene();
		const cup = box('Cup', [0.08, 0.1, 0.08], [-0.3, 0.825, 0]);
		group.add(cup);
		group.updateMatrixWorld(true);
		const r = checkBuild([cup], group);
		expect(r.ok).toBe(true);
		expect(r.words).toContain('looks right');
	});
	it('says when a part is out of scale with the scene', () => {
		const { group } = scene();
		const giant = box('Giant cup', [12, 12, 12], [5, 6, 5]);
		group.add(giant);
		group.updateMatrixWorld(true);
		const r = checkBuild([giant], group);
		expect(r.scale[0].note).toMatch(/times the scene's typical object/);
	});
	it('counts open edges and loose pieces', () => {
		expect(meshOpenness(new THREE.BoxGeometry(1, 1, 1))).toEqual({ openEdges: 0, holes: 0, pieces: 1 });
		expect(meshOpenness(new THREE.PlaneGeometry(1, 1))).toEqual({ openEdges: 4, holes: 1, pieces: 1 });
		const open = new THREE.Mesh(buildLoftGeometry({ mode: 'sweep', profile: circle(0.1, 8), path: [[0, 0.5, 0], [1, 0.5, 0]], smooth: false, caps: false }), new THREE.MeshStandardMaterial());
		open.name = 'Pipe';
		const group = new THREE.Group();
		group.add(open, box('Post', [0.1, 0.5, 0.1], [0, 0.25, 0]));
		group.updateMatrixWorld(true);
		const r = checkBuild([open], group);
		expect(r.open[0]).toMatchObject({ name: 'Pipe', holes: 2, openEdges: 16, pieces: 1 });
		expect(r.words).toContain('"Pipe" has 2 openings (16 open edges)');
	});
	it('110-defects (8): a camera marker, a text and a listed group\'s children stay out of the lists', () => {
		const group = new THREE.Group();
		const cam = box('Camera', [0.2, 0.2, 0.3], [0, 2, 3]);
		cam.userData.camera = { fov: 50 };
		const text = new THREE.Group();
		text.name = 'Sign';
		text.userData.textPath = true;
		text.add(box('A', [0.1, 0.1, 0.02], [0, 0.05, 0]), box('B', [0.1, 0.1, 0.02], [0.2, 0.05, 0]));
		const fox = new THREE.Group();
		fox.name = 'Fox';
		fox.position.set(2, 1, 0);
		const ear = box('Ear', [0.1, 0.1, 0.1], [0, 0.5, 0]);
		fox.add(box('Body', [0.4, 0.3, 0.6], [0, 0, 0]), ear);
		group.add(cam, text, fox);
		group.updateMatrixWorld(true);
		const r = checkBuild([cam, text, fox, ear], group);
		const named = JSON.stringify([r.floating, r.inside, r.open]);
		expect(named).not.toMatch(/Camera|Sign|"Ear"/);
		expect(r.floating.map((/** @type {any} */ f) => f.name)).toEqual(['Fox']);
	});
	it('caps every list', () => {
		const group = new THREE.Group();
		const parts = Array.from({ length: 30 }, (_, i) => box('Cloud ' + i, [0.1, 0.1, 0.1], [i, 3, 0]));
		group.add(...parts);
		group.updateMatrixWorld(true);
		const r = checkBuild(parts, group);
		expect(r.floating.length).toBe(MAX_NAMES);
		expect(r.words).toContain('20 more parts float');
	});
});
