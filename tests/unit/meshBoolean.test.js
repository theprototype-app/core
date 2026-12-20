// @ts-nocheck — fixture geometry built ad hoc (the checkJs rule for test fixtures)
// B10 (36-mesh-ops): the CSG core — two geometries + world matrices in, the result
// in the TARGET's local frame out. Volumes are DERIVED from the box arithmetic, and
// the closed-in → closed-out rule is the gate (0 open welded edges).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import * as csg from 'three-bvh-csg';
import { booleanGeometry, openEdgeCount, resultSlots, slotOrder, sameLook, registerBooleanBackend, booleanBackend } from '$lib/meshBooleanCore.js';
import { readTriangles } from '$lib/faceEdit.js';

const volume = (tris) => {
	let v = 0;
	for (const t of tris) v += t[0].dot(new THREE.Vector3().crossVectors(t[1], t[2])) / 6;
	return v;
};
const at = (x, y, z, s = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(s, s, s));
const box = () => new THREE.BoxGeometry(1, 1, 1);

describe('booleanGeometry', () => {
	// two unit boxes offset by 0.5 on X overlap in a 0.5 x 1 x 1 slab
	const A = at(0, 0, 0);
	const B = at(0.5, 0, 0);

	it('union = 1 + 1 - 0.5, closed and outward', () => {
		const tris = readTriangles(booleanGeometry(csg, box(), A, box(), B, 'union'));
		expect(volume(tris)).toBeCloseTo(1.5, 4);
		expect(openEdgeCount(tris)).toBe(0);
	});

	it('subtract = 1 - 0.5, closed', () => {
		const tris = readTriangles(booleanGeometry(csg, box(), A, box(), B, 'subtract'));
		expect(volume(tris)).toBeCloseTo(0.5, 4);
		expect(openEdgeCount(tris)).toBe(0);
	});

	it('intersect = the 0.5 slab, closed', () => {
		const tris = readTriangles(booleanGeometry(csg, box(), A, box(), B, 'intersect'));
		expect(volume(tris)).toBeCloseTo(0.5, 4);
		expect(openEdgeCount(tris)).toBe(0);
	});

	it("the result is in the TARGET's local frame, whatever its transform", () => {
		// the same world arrangement, but the target sits at x = 3 scaled x2: its local
		// result must come back half-size and shifted so that, re-placed, it is the same
		const A2 = at(3, 0, 0, 2);
		const B2 = at(3.75, 0, 0, 1); // spans x 3.25..4.25: 0.75 into the target's 2..4
		const local = readTriangles(booleanGeometry(csg, new THREE.BoxGeometry(1, 1, 1), A2, box(), B2, 'subtract'));
		// world volume = 8 - (0.75 * 1 * 1) ; local volume = world / 2^3
		expect(volume(local)).toBeCloseTo((8 - 0.75) / 8, 4);
		expect(openEdgeCount(local)).toBe(0);
		const bounds = new THREE.Box3();
		for (const t of local) for (const v of t) bounds.expandByPoint(v);
		expect(bounds.min.x).toBeCloseTo(-0.5, 4);
		expect(bounds.max.x).toBeCloseTo(0.5, 4); // the cut is a notch, the far face stays
	});

	it('carries uvs when both inputs have them', () => {
		const g = booleanGeometry(csg, box(), A, box(), B, 'subtract');
		expect(g.getAttribute('uv')).toBeTruthy();
		expect(g.index).toBeNull();
	});

	it('counterfactual: the raw library output HAS T-junctions — the repair is load-bearing', () => {
		const a = new csg.Brush(box());
		const b = new csg.Brush(box());
		b.position.x = 0.5;
		a.updateMatrixWorld();
		b.updateMatrixWorld();
		const ev = new csg.Evaluator();
		ev.useGroups = false;
		const raw = ev.evaluate(a, b, csg.SUBTRACTION).geometry;
		expect(openEdgeCount(readTriangles(raw))).toBeGreaterThan(0);
	});

	it('a cylinder bored through a box: the exact polygon-prism hole, still closed', () => {
		const n = 24;
		const r = 0.25;
		// taller than the box, so it pierces both faces; the hole = an n-gon prism of height 1
		const tris = readTriangles(booleanGeometry(csg, box(), A, new THREE.CylinderGeometry(r, r, 2, n), at(0, 0, 0), 'subtract'));
		const hole = (n / 2) * r * r * Math.sin((2 * Math.PI) / n) * 1;
		expect(volume(tris)).toBeCloseTo(1 - hole, 4);
		expect(openEdgeCount(tris)).toBe(0);
	});

	it('disjoint intersect is empty (the wrapper refuses it)', () => {
		const tris = readTriangles(booleanGeometry(csg, box(), A, box(), at(5, 0, 0), 'intersect'));
		expect(tris.length).toBe(0);
	});
});

// wave decision Q9: boolean cut faces wear the cutter's material
describe('Q9: result slots from sources', () => {
	it('subtract: the cut wall comes from the cutter, every other face from the target', () => {
		const g = booleanGeometry(csg, box(), at(0, 0, 0), box(), at(0.5, 0, 0), 'subtract');
		const tris = readTriangles(g);
		const source = g.userData.boolean.source;
		expect(source.length).toBe(tris.length);
		const mi = resultSlots(source, () => 0, () => 1);
		let wall = 0;
		tris.forEach((t, i) => {
			const onWall = t.every((v) => Math.abs(v.x) < 1e-6); // the cutter's -x face at x = 0
			if (onWall) wall++;
			expect(mi[i]).toBe(onWall ? 1 : 0);
		});
		expect(wall).toBeGreaterThan(0);
	});
	it('target triangles keep their own slot; a cutter slot maps through', () => {
		const mi = resultSlots(Int32Array.from([0, 1, -1, -2, 2]), (t) => [0, 2, 1][t], (t) => [3, 4][t]);
		expect(Array.from(mi)).toEqual([0, 2, 3, 4, 1]);
	});
	it('slotOrder: stable, null when already in order', () => {
		expect(slotOrder(Int32Array.from([0, 0, 1, 1, 2]))).toBe(null);
		expect(slotOrder(Int32Array.from([1, 0, 1, 0, 2, 0]))).toEqual([1, 3, 5, 0, 2, 4]);
	});
	it('sameLook: same colour and numbers = one slot; another colour, type or map = a new one', () => {
		const m = (c, extra = {}) => new THREE.MeshStandardMaterial({ color: c, ...extra });
		expect(sameLook(m(0xff0000), m(0xff0000))).toBe(true);
		expect(sameLook(m(0xff0000), m(0x00ff00))).toBe(false);
		expect(sameLook(m(0xff0000), m(0xff0000, { roughness: 0.2 }))).toBe(false);
		expect(sameLook(m(0xff0000), new THREE.MeshBasicMaterial({ color: 0xff0000 }))).toBe(false);
		const tex = new THREE.Texture();
		expect(sameLook(m(0xffffff, { map: tex }), m(0xffffff))).toBe(false);
		expect(sameLook(m(0xffffff, { map: tex }), m(0xffffff, { map: tex.clone() }))).toBe(true);
	});
});

// Plan 99 K7: the evaluate step from outside (the Mesh booleans module), behind the same guards and clean-up
describe('boolean engine (K7)', () => {
	const A = at(0, 0, 0);
	const B = at(0.5, 0, 0);
	/** an engine that answers a subtract with operand A untouched (enough to see it was believed) */
	const echoA = (/** @type {any} */ a) => ({ position: a.position, props: a.props, size: a.size });

	it('an engine answer is used, and the result says which engine made it', () => {
		/** @type {any[]} */
		const seen = [];
		const g = booleanGeometry(csg, box(), A, box(), B, 'subtract', (a, b, op) => {
			seen.push({ a, b, op });
			return echoA(a);
		});
		expect(g.userData.boolean.engine).toBe('module');
		expect(volume(readTriangles(g))).toBeCloseTo(1, 4); // A untouched: the library (0.5) did not run
		expect(seen).toHaveLength(1);
		expect(seen[0].op).toBe('subtract');
		// plain numbers: 12 triangles each, the same prop size, source ids + for A and - for B, last prop
		const { a, b } = seen[0];
		expect(a.position).toBeInstanceOf(Float32Array);
		expect(a.position.length).toBe(108);
		expect(a.props.length).toBe(36 * a.size);
		expect(b.size).toBe(a.size);
		expect(a.props[a.size - 1]).toBe(0);
		expect(b.props[b.size - 1]).toBe(-1);
		expect(Array.from(g.userData.boolean.source)).toEqual(Array.from({ length: 12 }, (_, i) => i));
	});

	it('without an engine the built-in library answers and says so', () => {
		const g = booleanGeometry(csg, box(), A, box(), B, 'subtract');
		expect(g.userData.boolean.engine).toBe('built-in');
		expect(volume(readTriangles(g))).toBeCloseTo(0.5, 4);
	});

	it.each([
		['declines (null)', () => null],
		[
			'throws',
			() => {
				throw new Error('Not manifold');
			}
		],
		['answers half a triangle', (/** @type {any} */ a) => ({ ...echoA(a), position: a.position.slice(0, 100) })],
		['answers the wrong prop size', (/** @type {any} */ a) => ({ ...echoA(a), props: a.props.slice(1) })],
		['answers plain arrays', (/** @type {any} */ a) => ({ position: Array.from(a.position), props: Array.from(a.props), size: a.size })],
		[
			'answers a NaN',
			(/** @type {any} */ a) => {
				const position = a.position.slice();
				position[4] = NaN;
				return { ...echoA(a), position };
			}
		],
		[
			'names a source triangle that never went in',
			(/** @type {any} */ a) => {
				const props = a.props.slice();
				for (let c = 0; c < 3; c++) props[c * a.size + a.size - 1] = 9999;
				return { ...echoA(a), props };
			}
		],
		[
			'gives one triangle two sources',
			(/** @type {any} */ a) => {
				const props = a.props.slice();
				props[a.size + a.size - 1] = 5;
				return { ...echoA(a), props };
			}
		]
	])('an engine that %s falls back to the built-in library', (_, engine) => {
		const g = booleanGeometry(csg, box(), A, box(), B, 'subtract', /** @type {any} */ (engine));
		expect(g.userData.boolean.engine).toBe('built-in');
		expect(volume(readTriangles(g))).toBeCloseTo(0.5, 4);
		expect(openEdgeCount(readTriangles(g))).toBe(0);
	});

	it('an engine cannot change its operands for the fallback (it gets copies)', () => {
		const g = booleanGeometry(csg, box(), A, box(), B, 'subtract', (a) => {
			a.position.fill(0);
			a.props.fill(0);
			return null;
		});
		expect(volume(readTriangles(g))).toBeCloseTo(0.5, 4);
	});

	it('the backend registry: the last registration wins, and an old undo leaves a new one alone', () => {
		expect(booleanBackend()).toBeNull();
		const load = async () => () => null;
		const offA = registerBooleanBackend('a', 'A', load);
		const offB = registerBooleanBackend('b', 'B', load);
		expect(booleanBackend()?.key).toBe('b');
		const offA2 = registerBooleanBackend('a', 'A again', load);
		expect(booleanBackend()?.label).toBe('A again');
		offA(); // the OLD registration's undo
		expect(booleanBackend()?.label).toBe('A again');
		offA2();
		expect(booleanBackend()?.key).toBe('b');
		offB();
		expect(booleanBackend()).toBeNull();
		expect(() => registerBooleanBackend('x', 'X', /** @type {any} */ (null))).toThrow();
	});
});
