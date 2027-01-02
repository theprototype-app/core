// @ts-nocheck
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BARE_HOLD_MS, bareHandPose, facingEyes, justBare } from '../../src/lib/vr/handMenuPose.js';

const head = new THREE.Vector3(0, 1.6, 0);
const axis = (q, v) => new THREE.Vector3(...v).applyQuaternion(q);
describe('a menu beside a bare hand', () => {
	it.each([['right', 0.25, -1], ['left', -0.25, 1]])('%s hand: toward the other hand, upright, its front to the eyes', (side, x, toward) => {
		const hand = new THREE.Vector3(x, 1.2, -0.4);
		const pose = bareHandPose(hand, head, side);
		expect(Math.sign(pose.position.x - hand.x)).toBe(toward);
		expect(axis(pose.quaternion, [1, 0, 0]).y).toBeCloseTo(0);
		expect(axis(pose.quaternion, [0, 1, 0]).y).toBeGreaterThan(0.7);
		expect(axis(pose.quaternion, [0, 0, 1]).dot(head.clone().sub(pose.position).normalize())).toBeCloseTo(1);
	});
	it('turns with the person: the other hand is toward +Z when they face +X', () => {
		const hand = new THREE.Vector3(0.4, 1.2, 0.2);
		expect(bareHandPose(hand, head, 'right').position.z).toBeLessThan(hand.z - 0.1);
	});
	it('a lift is straight up, not along the wrist', () => {
		const hand = new THREE.Vector3(0.2, 1.2, -0.4);
		const d = bareHandPose(hand, head, 'right', 0.2).position.sub(bareHandPose(hand, head, 'right').position);
		expect(d.toArray().map((v) => +v.toFixed(6))).toEqual([0, 0.2, 0]);
	});
	it('a hand right under or over the eyes still has an answer', () => {
		for (const y of [0.8, 2.2]) {
			const q = facingEyes(new THREE.Vector3(0, y, 0), head);
			expect(q.toArray().every(Number.isFinite)).toBe(true);
			expect(q.length()).toBeCloseTo(1);
		}
		expect(bareHandPose(new THREE.Vector3(0, 1, 0), head, 'left').position.toArray().every(Number.isFinite)).toBe(true);
	});
	it('a hand called a controller for a moment is still that hand, one that stays a controller is not', () => {
		expect(justBare('right', false, 1000)).toBe(false); // never bare
		expect(justBare('right', true, 2000)).toBe(false); // bare: its own pose, nothing to hold
		expect(justBare('right', false, 2000 + BARE_HOLD_MS - 1)).toBe(true);
		expect(justBare('left', false, 2001)).toBe(false); // each hand for itself
		expect(justBare('right', false, 2000 + BARE_HOLD_MS)).toBe(false);
	});
});
