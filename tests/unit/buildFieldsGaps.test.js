// gaps-ai-build-tools: size in metres and rotationOrder on create_objects / update_objects (shapeBatchCore.js)
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { eulerToXYZ, radiansOf, sizeScale, ROTATION_ORDERS } from '../../src/lib/ai/shapeBatchCore.js';

/** the same turn? compare quaternions (q and -q are one turn) @param {any} a @param {any} b */
function sameTurn(a, b) {
	const qa = new THREE.Quaternion().setFromEuler(a);
	const qb = new THREE.Quaternion().setFromEuler(b);
	return Math.abs(Math.abs(qa.dot(qb)) - 1) < 1e-9;
}

describe('eulerToXYZ', () => {
	it('gives the turn three.js makes for every order', () => {
		const samples = [[0.3, 1.1, -0.4], [Math.PI / 2, 0.2, 0], [0.1, Math.PI / 2, 0.7], [-2.5, -0.9, 3]];
		for (const order of ROTATION_ORDERS)
			for (const r of samples) {
				const xyz = eulerToXYZ(r, order);
				expect(sameTurn(new THREE.Euler(r[0], r[1], r[2], /** @type {any} */ (order)), new THREE.Euler(xyz[0], xyz[1], xyz[2], 'XYZ')), order + ' ' + r).toBe(true);
			}
	});
	it('XYZ comes back as it went in', () => {
		const xyz = eulerToXYZ([0.2, 0.3, 0.4], 'XYZ');
		xyz.forEach((v, i) => expect(v).toBeCloseTo([0.2, 0.3, 0.4][i], 9));
	});
});

describe('radiansOf with rotationOrder', () => {
	it('a yaw then a tilt (YXZ, degrees) becomes XYZ radians and drops the order', () => {
		const out = radiansOf({ rotationDeg: [30, 90, 0], rotationOrder: 'yxz' });
		expect('spec' in out).toBe(true);
		const spec = /** @type {any} */ (out).spec;
		expect(spec.rotationOrder).toBeUndefined();
		expect(spec.rotationDeg).toBeUndefined();
		const r = spec.rotation;
		const want = new THREE.Euler((30 * Math.PI) / 180, Math.PI / 2, 0, 'YXZ');
		expect(sameTurn(want, new THREE.Euler(r[0], r[1], r[2], 'XYZ'))).toBe(true);
		// and it is NOT the same as reading those numbers in XYZ
		expect(sameTurn(new THREE.Euler((30 * Math.PI) / 180, Math.PI / 2, 0, 'XYZ'), new THREE.Euler(r[0], r[1], r[2], 'XYZ'))).toBe(false);
	});
	it('refuses a wrong order, an order alone, and both fields', () => {
		expect(radiansOf({ rotation: [0, 0, 0], rotationOrder: 'ABC' })).toHaveProperty('error');
		expect(radiansOf({ rotationOrder: 'YXZ' })).toHaveProperty('error');
		expect(radiansOf({ rotation: [0, 0, 0], rotationDeg: [0, 0, 0], rotationOrder: 'YXZ' })).toHaveProperty('error');
	});
});

describe('sizeScale', () => {
	it('a 2 m box asked 4 x 1 x 0.5 m gets scale 2, 0.5, 0.25', () => {
		expect(sizeScale([4, 1, 0.5], [2, 2, 2])).toEqual({ scale: [2, 0.5, 0.25], warnings: [] });
	});
	it('null keeps an axis as it is', () => {
		expect(/** @type {any} */ (sizeScale([4, null, 1], [2, 2, 2], [1, 3, 1])).scale).toEqual([2, 3, 0.5]);
	});
	it('a number is the largest side, the shape kept', () => {
		expect(/** @type {any} */ (sizeScale(1, [2, 1, 0.5])).scale).toEqual([0.5, 0.5, 0.5]);
	});
	it('a flat axis is left and said', () => {
		const got = /** @type {any} */ (sizeScale([2, 2, 2], [4, 4, 0]));
		expect(got.scale).toEqual([0.5, 0.5, 1]);
		expect(got.warnings[0]).toMatch(/flat along z/);
	});
	it('refuses zero, negatives and words', () => {
		for (const bad of [[1, 0, 1], [1, -1, 1], 'big', [1, 1], 0]) expect(sizeScale(bad, [1, 1, 1])).toHaveProperty('error');
	});
});
