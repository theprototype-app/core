import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { solveIk } from '../../src/lib/rig/ikCore.js';

// a straight leg hanging down from a hip at y=1: hip -> knee (0.5) -> ankle (0.5)
const leg = () => ({
	chain: [0, 1, 2],
	par: [-1, 0, 1],
	base: [[0, 0, 0, 0, 0, 0, 1, 1], null, null],
	root: [0, 0, 0, 0, 0, 0, 1, 1],
	loc: { 0: [0, 1, 0, 0, 0, 0, 1], 1: [0, -0.5, 0, 0, 0, 0, 1], 2: [0, -0.5, 0, 0, 0, 0, 1] },
	rest: { 0: [0, 1, 0, 0, 0, 0, 1], 1: [0, -0.5, 0, 0, 0, 0, 1], 2: [0, -0.5, 0, 0, 0, 0, 1] }
});
/** world position of the ankle after applying the solved rotations @param {any} job @param {any} q */
function ankle(job, q) {
	const qa = new THREE.Quaternion().fromArray(q[0]), qb = new THREE.Quaternion().fromArray(q[1]);
	const knee = new THREE.Vector3(0, -0.5, 0).applyQuaternion(qa).add(new THREE.Vector3(0, 1, 0));
	return new THREE.Vector3(0, -0.5, 0).applyQuaternion(qa.clone().multiply(qb)).add(knee);
}

describe('96 ikCore', () => {
	it('two-bone: reaches a reachable target, the knee bends toward the pole', () => {
		const job = { ...leg(), target: [0, 0.3, 0.2], pole: [0, 0.5, 1] };
		const r = /** @type {any} */ (solveIk(job));
		expect(r.miss).toBeLessThan(1e-4);
		expect(ankle(job, r.q).distanceTo(new THREE.Vector3(0, 0.3, 0.2))).toBeLessThan(1e-4);
		const knee = new THREE.Vector3(0, -0.5, 0).applyQuaternion(new THREE.Quaternion().fromArray(r.q[0])).add(new THREE.Vector3(0, 1, 0));
		expect(knee.z).toBeGreaterThan(0.1); // toward +z, where the pole is
		const flipped = /** @type {any} */ (solveIk({ ...leg(), target: [0, 0.3, 0.2], pole: [0, 0.5, -1] }));
		expect(new THREE.Vector3(0, -0.5, 0).applyQuaternion(new THREE.Quaternion().fromArray(flipped.q[0])).z).toBeLessThan(0);
	});
	it('two-bone: out of reach = straight toward it, miss reported', () => {
		const r = /** @type {any} */ (solveIk({ ...leg(), target: [0, -2, 0] }));
		expect(r.miss).toBeGreaterThan(0.9);
	});
	it('CCD on a 4-bone chain, with a cone limit honoured', () => {
		const job = {
			chain: [0, 1, 2, 3],
			par: [-1, 0, 1, 2],
			base: [[0, 0, 0, 0, 0, 0, 1, 1], null, null, null],
			root: [0, 0, 0, 0, 0, 0, 1, 1],
			loc: { 0: [0, 0, 0, 0, 0, 0, 1], 1: [0, 0, -0.3, 0, 0, 0, 1], 2: [0, 0, -0.3, 0, 0, 0, 1], 3: [0, 0, -0.3, 0, 0, 0, 1] },
			rest: {},
			target: [0.4, 0.3, -0.6],
			limits: { 1: 20 }
		};
		const r = /** @type {any} */ (solveIk(job));
		expect(r.miss).toBeLessThan(0.05);
		const q1 = new THREE.Quaternion().fromArray(r.q[1]);
		expect((2 * Math.acos(Math.min(1, Math.abs(q1.w))) * 180) / Math.PI).toBeLessThanOrEqual(20.01);
	});
});
