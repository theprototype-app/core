import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { stepFlySpeed, lookBy, snapshotView, restoreView, lockLossIsCancel, FLY_SPEED_MAX, FLY_SPEED_MIN } from '../../src/lib/flyMode.js';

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

describe('Esc cancels: snapshotView / restoreView', () => {
	it('puts the camera and the orbit target back exactly', () => {
		const camera = new THREE.PerspectiveCamera();
		camera.position.set(1, 2, 3);
		camera.lookAt(0, 0, 0);
		const controls = { target: new THREE.Vector3(0, 0, 0), update() {} };
		const view = snapshotView(camera, controls);
		const q0 = camera.quaternion.clone();
		camera.position.set(9, 9, 9);
		camera.rotateY(1);
		lookBy(camera, controls, 300, 50);
		restoreView(camera, controls, view);
		expect(camera.position.toArray()).toEqual([1, 2, 3]);
		expect(controls.target.toArray()).toEqual([0, 0, 0]);
		expect(camera.quaternion.angleTo(q0)).toBeLessThan(1e-9);
	});
	it('the snapshot is a copy, not the live vectors', () => {
		const camera = new THREE.PerspectiveCamera();
		const controls = { target: new THREE.Vector3(), update() {} };
		const view = snapshotView(camera, controls);
		camera.position.x = 5;
		controls.target.y = 5;
		expect(view?.position.x).toBe(0);
		expect(view?.target.y).toBe(0);
	});
});

describe('lockLossIsCancel', () => {
	it('a lock lost while the page keeps focus is the browser eating Esc: cancel', () => {
		expect(lockLossIsCancel({ hidden: false, focused: true, msSinceBlur: Infinity })).toBe(true);
	});
	it('a tab switch, window switch or a blur right at the loss keeps the view', () => {
		expect(lockLossIsCancel({ hidden: true, focused: false, msSinceBlur: 5 })).toBe(false);
		expect(lockLossIsCancel({ hidden: false, focused: false, msSinceBlur: 5 })).toBe(false);
		expect(lockLossIsCancel({ hidden: false, focused: true, msSinceBlur: 50 })).toBe(false);
	});
});
