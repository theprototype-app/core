import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { stepFlySpeed, lookBy, FLY_SPEED_MAX, FLY_SPEED_MIN } from '../../src/lib/flyMode.js';

describe('stepFlySpeed', () => {
	it('wheel up speeds up, down slows, and one undoes the other', () => {
		expect(stepFlySpeed(1, -100)).toBeCloseTo(1.25);
		expect(stepFlySpeed(stepFlySpeed(1, -100), 100)).toBeCloseTo(1, 2);
	});
	it('stays within the limits', () => {
		expect(stepFlySpeed(FLY_SPEED_MAX, -100)).toBe(FLY_SPEED_MAX);
		expect(stepFlySpeed(FLY_SPEED_MIN, 100)).toBe(FLY_SPEED_MIN);
	});
});

describe('lookBy', () => {
	const rig = () => ({ camera: { position: new THREE.Vector3(1, 2, 3) }, controls: { target: new THREE.Vector3(1, 2, -2), update() {} } });
	it('keeps the camera where it is and the look distance the same', () => {
		const { camera, controls } = rig();
		lookBy(camera, controls, 200, 0);
		expect(camera.position.toArray()).toEqual([1, 2, 3]);
		expect(controls.target.distanceTo(camera.position)).toBeCloseTo(5, 5);
	});
	it('turns right on a mouse move right and looks down on a move down', () => {
		const a = rig();
		lookBy(a.camera, a.controls, 100, 0);
		expect(a.controls.target.x).toBeGreaterThan(1);
		const b = rig();
		lookBy(b.camera, b.controls, 0, 100);
		expect(b.controls.target.y).toBeLessThan(2);
	});
	it('stops short of straight up and down', () => {
		const { camera, controls } = rig();
		lookBy(camera, controls, 0, -100000);
		const dir = controls.target.clone().sub(camera.position).normalize();
		expect(dir.y).toBeLessThan(1);
		expect(dir.y).toBeGreaterThan(0.99);
	});
});
