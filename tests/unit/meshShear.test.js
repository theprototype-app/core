// @ts-nocheck - a fixture test (checkJs covers tests/unit)
// Lane mac-edit-mesh-shear: the shear operator (pure maths). The e2e suites (mesh-shear, agent-shear) drive the
// toolbox and edit_mesh; these pin the rule with no browser. Each row says what a wrong operator would give.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { shearMatrix, shearLocalMatrix, shearTris, shearCentre, shearProblem, SHEAR_MAX } from '../../src/lib/meshShear.js';

const v = (x, y, z) => new THREE.Vector3(x, y, z);
const near = (a, b) => expect(a.distanceTo(b)).toBeLessThan(1e-9);
const key = (p) => [p.x, p.y, p.z].map((n) => n.toFixed(4)).join(',');

describe('meshShear: the rule x\' = x + k * (y - y0)', () => {
	it('world frame, pivot at the origin: X moves with Y, Y and Z never change', () => {
		const m = shearMatrix({ axis: 'x', along: 'y', amount: 0.5 });
		near(v(1, 2, 3).applyMatrix4(m), v(2, 2, 3));
		near(v(1, -2, 3).applyMatrix4(m), v(0, -2, 3));
		// counterfactual: the transposed matrix (along/axis swapped) would move Y with X -> (1, 2.5, 3)
		expect(v(1, 2, 3).applyMatrix4(m).y).toBe(2);
	});

	it('the pivot: a point level with it does not move, one above moves by k * height', () => {
		const m = shearMatrix({ axis: 'z', along: 'x', amount: 2, pivot: v(1, 0, 0) });
		near(v(1, 5, 7).applyMatrix4(m), v(1, 5, 7));
		near(v(3, 5, 7).applyMatrix4(m), v(3, 5, 11));
		// counterfactual: ignoring the pivot would move the first point by 2 * 1
	});

	it('a turned frame: the shear runs along the frame\'s axes, not the world\'s', () => {
		// frame turned 90 degrees about Z: its X is world +Y, its Y is world -X
		const quat = new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), Math.PI / 2);
		const m = shearMatrix({ axis: 'x', along: 'y', amount: 1, quat });
		// a point at frame-Y = 1 (world x = -1) moves 1 along frame-X (world +Y)
		near(v(-1, 0, 0).applyMatrix4(m), v(-1, 1, 0));
		// counterfactual: the unturned shear would leave it alone (its world y is 0)
		near(v(-1, 0, 0).applyMatrix4(shearMatrix({ axis: 'x', along: 'y', amount: 1 })), v(-1, 0, 0));
	});

	it('keeps volume: the determinant is 1', () => {
		const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -0.7, 1.1));
		const m = shearMatrix({ axis: 'y', along: 'z', amount: 3.5, quat, pivot: v(2, -1, 4) });
		expect(m.determinant()).toBeCloseTo(1, 9);
	});

	it('a world shear on a turned, moved object lands where the world says, in its own coordinates', () => {
		const o = new THREE.Object3D();
		o.position.set(5, 1, -2);
		o.rotation.set(0.2, 0.9, -0.4);
		o.scale.set(2, 1, 0.5);
		o.updateMatrixWorld(true);
		const spec = { axis: 'x', along: 'y', amount: 0.75, pivot: v(5, 0, 0) };
		const local = shearLocalMatrix(spec, o.matrixWorld);
		const p = v(0.3, 0.8, -1.2);
		const viaLocal = p.clone().applyMatrix4(local).applyMatrix4(o.matrixWorld);
		const viaWorld = p.clone().applyMatrix4(o.matrixWorld).applyMatrix4(shearMatrix(spec));
		near(viaLocal, viaWorld);
	});
});

describe('meshShear: the operator on triangles', () => {
	const box = () => [
		[v(0, 0, 0), v(1, 0, 0), v(1, 1, 0)],
		[v(0, 0, 0), v(1, 1, 0), v(0, 1, 0)]
	];

	it('only picked welded vertices move, and every corner of one vertex lands together', () => {
		const tris = box();
		const picked = new Set([key(v(1, 1, 0)), key(v(0, 1, 0))]);
		const m = shearMatrix({ axis: 'x', along: 'y', amount: 1 });
		const { tris: out, moved } = shearTris(tris, picked, key, m);
		expect(moved).toBe(2);
		near(out[0][2], v(2, 1, 0));
		near(out[1][1], v(2, 1, 0)); // the same welded vertex in the other triangle: no tear
		near(out[1][2], v(1, 1, 0));
		near(out[0][1], v(1, 0, 0)); // not picked
		// the input is left alone (a pure operator)
		near(tris[0][2], v(1, 1, 0));
	});

	it('a pick that is not on the mesh moves nothing', () => {
		const { moved } = shearTris(box(), new Set(['9,9,9']), key, shearMatrix({ axis: 'x', along: 'y', amount: 1 }));
		expect(moved).toBe(0);
	});

	it('the centre is the middle of the bounding box, not the mean', () => {
		near(shearCentre([v(0, 0, 0), v(0, 0, 0), v(0, 0, 0), v(4, 2, 0)]), v(2, 1, 0));
		expect(shearCentre([])).toBe(null);
	});
});

describe('meshShear: the refusals', () => {
	it('names each bad number', () => {
		expect(shearProblem('x', 'y', 0.5)).toBe(null);
		expect(shearProblem('w', 'y', 0.5)).toMatch(/^axis/);
		expect(shearProblem('x', 'q', 0.5)).toMatch(/^along/);
		expect(shearProblem('x', 'x', 0.5)).toMatch(/must differ/);
		expect(shearProblem('x', 'y', NaN)).toMatch(/^amount/);
		expect(shearProblem('x', 'y', SHEAR_MAX + 1)).toMatch(/at most/);
		expect(shearProblem('x', 'y', 0)).toMatch(/changes nothing/);
	});
});
