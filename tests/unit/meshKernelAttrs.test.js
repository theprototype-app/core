// @ts-nocheck: fixture meshes built ad hoc (the checkJs rule for test fixtures)
// fw-mesh-kernel stage 1b (DESIGN K-attr, BUG-S1/S2/C9): corner attributes have a KIND; colour rides the op mesh,
// the geometry swap, the wire (RGB) and the boolean. The session / agent / wrapper ends are the meshReview ratchets.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import * as csg from 'three-bvh-csg';
import { MeshKernel, attributeKind } from '$lib/meshKernel/index.js';
import * as ops from '$lib/meshOps/index.js';
import { cornerAttributesOf } from '$lib/meshOps/soup.js';
import { preserveColors } from '$lib/meshGeoApply.js';
import { meshGeoMessage } from '$lib/meshCommit.js';
import { booleanGeometry } from '$lib/meshBooleanCore.js';

/** a non-indexed box with one colour (rgb or rgba) on every corner */
function paintedBox(rgba) {
	const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
	const n = g.getAttribute('position').count;
	const a = new Float32Array(n * rgba.length);
	for (let i = 0; i < n; i++) a.set(rgba, i * rgba.length);
	g.setAttribute('color', new THREE.BufferAttribute(a, rgba.length));
	return g;
}
const topTris = (g) => {
	const p = g.getAttribute('position');
	const out = [];
	for (let t = 0; t < p.count / 3; t++) if ([0, 1, 2].every((k) => p.getY(t * 3 + k) > 0.49)) out.push(t);
	return out;
};
const colours = (arr, size) => {
	const set = new Set();
	for (let i = 0; i < arr.length; i += size) set.add(Array.from(arr.subarray(i, i + size)).map((x) => x.toFixed(3)).join(','));
	return [...set].sort();
};

describe('attribute kinds', () => {
	it('names map to kinds', () => {
		expect(['normal', 'uv', 'uv1', 'uv2', 'color', 'color_1', 'skinWeight', 'colour'].map(attributeKind)).toEqual([
			'normal', 'uv', 'uv', 'uv', 'color', 'color', 'generic', 'generic'
		]);
	});
});

describe('kernel: a new face fills colour it was not given from its vertices', () => {
	function twoColours() {
		const m = new MeshKernel({ attributes: { uv: 2, color: 3 } });
		const v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [2, 0, 0], [2, 1, 0]].map((p) => m.addVertex(...p));
		m.addFace([v[0], v[1], v[2], v[3]], { attrs: { color: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0] } });
		return { m, v };
	}
	it('corners on coloured vertices copy them, fresh vertices are white, uv stays zero', () => {
		const { m, v } = twoColours();
		const f = m.addFace([v[1], v[4], v[5], v[2]]);
		const got = m.faceCorners(f).map((c) => m.cornerAttribute(c, 'color'));
		expect(got).toEqual([[1, 0, 0], [1, 1, 1], [1, 1, 1], [1, 0, 0]]);
		expect(m.faceCorners(f).map((c) => m.cornerAttribute(c, 'uv'))).toEqual([[0, 0], [0, 0], [0, 0], [0, 0]]);
	});
	it('counterfactual: given colours win over the vertex fill', () => {
		const { m, v } = twoColours();
		const f = m.addFace([v[1], v[4], v[5], v[2]], { attrs: { color: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1] } });
		expect(m.faceCorners(f).map((c) => m.cornerAttribute(c, 'color'))).toEqual([[0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]]);
	});
	it('a generic attribute copies too, with 0 for a fresh vertex', () => {
		const m = new MeshKernel({ attributes: { weight: 1 } });
		const v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [2, 0, 0]].map((p) => m.addVertex(...p));
		m.addFace([v[0], v[1], v[2]], { attrs: { weight: [5, 6, 7] } });
		const f = m.addFace([v[1], v[3], v[2]]);
		expect(m.faceCorners(f).map((c) => m.cornerAttribute(c, 'weight')[0])).toEqual([6, 0, 7]);
	});
});

describe('op mesh: colour in and out', () => {
	for (const rgba of [[1, 0, 0], [1, 0, 0, 0.25]]) {
		it(`extrude keeps every corner ${rgba.length === 4 ? 'rgba (alpha too)' : 'rgb'}, walls included`, () => {
			const g = paintedBox(rgba);
			expect(Object.keys(cornerAttributesOf(g))).toEqual(['color']);
			const om = ops.beginOp(ops.opMeshFromGeometry(g, null, null));
			ops.extrudeRegion(om, topTris(g), [0, 1, 0], 0.3);
			const out = ops.opOutput(om, { order: 'appearance' });
			expect(out.colorSize).toBe(rgba.length);
			expect(out.colors.length).toBe((out.positions.length / 3) * rgba.length);
			expect(out.positions.length).toBeGreaterThan(g.getAttribute('position').array.length); // walls were added
			expect(colours(out.colors, rgba.length)).toEqual([rgba.map((x) => x.toFixed(3)).join(',')]);
		});
	}
	it('an uncoloured mesh stays uncoloured (byte-identical output shape)', () => {
		const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
		expect(cornerAttributesOf(g)).toBe(null);
		const om = ops.beginOp(ops.opMeshFromGeometry(g, null, null));
		ops.extrudeRegion(om, topTris(g), [0, 1, 0], 0.3);
		const out = ops.opOutput(om, { order: 'appearance' });
		expect(out.colors).toBe(null);
		expect(out.corner).toBe(null);
	});
});

describe('geometry swap and wire', () => {
	it('preserveColors keeps 4-component colours as 4', () => {
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
		preserveColors(g, null, [1, 0, 0, 0.5, 0, 1, 0, 0.5, 0, 0, 1, 0.5]);
		expect(g.getAttribute('color').itemSize).toBe(4);
		expect(g.getAttribute('color').getW(2)).toBe(0.5);
		preserveColors(g, null, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
		expect(g.getAttribute('color').itemSize).toBe(3);
	});
	it('the meshgeo wire sends RGB for an RGBA colour (the field stays 3 per vertex)', () => {
		const msg = meshGeoMessage('u', new Float32Array(9), { colors: [1, 0, 0, 0.5, 0, 1, 0, 0.5, 0, 0, 1, 0.5] });
		expect(Array.from(new Float32Array(msg.colors))).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
		const rgb = meshGeoMessage('u', new Float32Array(9), { colors: [1, 0, 0, 0, 1, 0, 0, 0, 1] });
		expect(Array.from(new Float32Array(rgb.colors))).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
	});
});

describe('boolean: the target colour rides the CSG', () => {
	const I = new THREE.Matrix4();
	const at = (x) => new THREE.Matrix4().makeTranslation(x, x, x);
	it('an uncoloured cutter takes the nearest target colour: every corner red', () => {
		const out = booleanGeometry(csg, paintedBox([1, 0, 0]), I, new THREE.BoxGeometry(1, 1, 1), at(0.5), 'subtract');
		const c = out.getAttribute('color');
		expect(c.count).toBe(out.getAttribute('position').count);
		expect(colours(c.array, 3)).toEqual(['1.000,0.000,0.000']);
	});
	it('a coloured cutter keeps its own colour on the cut walls', () => {
		const out = booleanGeometry(csg, paintedBox([1, 0, 0]), I, paintedBox([0, 0, 1]), at(0.5), 'subtract');
		expect(colours(out.getAttribute('color').array, 3)).toEqual(['0.000,0.000,1.000', '1.000,0.000,0.000']);
	});
	it('BUG-C10 core: a textured target minus an untextured cutter keeps uvs, cut walls at 0,0', () => {
		const cutter = new THREE.BoxGeometry(1, 1, 1);
		cutter.deleteAttribute('uv');
		const out = booleanGeometry(csg, new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), I, cutter, at(0.5), 'subtract');
		const uv = out.getAttribute('uv');
		expect(uv?.count).toBe(out.getAttribute('position').count);
		const nonZero = Array.from(uv.array).some((x) => x !== 0);
		expect(nonZero).toBe(true);
	});
	it('an uncoloured target gives an uncoloured result (unchanged)', () => {
		const out = booleanGeometry(csg, new THREE.BoxGeometry(1, 1, 1), I, paintedBox([0, 0, 1]), at(0.5), 'subtract');
		expect(out.getAttribute('color')).toBeUndefined();
	});
});
