// @ts-nocheck
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { gizmoPoseStep, noGizmoPose } from '../../src/lib/gizmo/poseGate.js';

/** run a list of `change` events over one object; returns which of them send */
function run(steps) {
	const o = new THREE.Object3D();
	let pose = noGizmoPose();
	return steps.map(([x, dragging]) => {
		o.position.x = x;
		const s = gizmoPoseStep(pose, o, dragging);
		pose = s.pose;
		return s.moved;
	});
}

describe('gizmoPoseStep', () => {
	it('sends a drag and the change that ends it', () => {
		expect(run([[0, false], [0, true], [1, true], [2, false], [2, false]])).toEqual([false, false, true, true, false]);
	});
	it('a pose something else rewrote (undo, a peer) is not sent again on hover', () => {
		expect(run([[0, false], [0, true], [3, true], [3, false], [0, false], [0, false]])).toEqual([false, false, true, false, false, false]);
	});
	it('attaching sends nothing', () => {
		expect(run([[5, false]])).toEqual([false]);
	});
});
