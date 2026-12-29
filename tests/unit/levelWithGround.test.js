// @ts-nocheck
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { levelWithGround } from '../../src/lib/sim/levelWithGround.js';

const scene = () => {
	const group = new THREE.Group();
	const floor = new THREE.Mesh(new THREE.BoxGeometry(2, 0.2, 2));
	floor.position.y = -0.1;
	group.add(floor);
	group.updateMatrixWorld(true);
	return { group, floor };
};

describe('levelWithGround', () => {
	it('sends no ray when neither world sounds nor an On Impact node asks', () => {
		const { group } = scene();
		const sent = vi.spyOn(THREE.Raycaster.prototype, 'intersectObjects');
		expect(levelWithGround(false, group, { point: [0, 0, 0] }, 0, null)).toBe('');
		expect(sent).not.toHaveBeenCalled();
		sent.mockRestore();
	});
	it('names the floor level with the ground when asked', () => {
		const { group, floor } = scene();
		expect(levelWithGround(true, group, { point: [0, 0, 0] }, 0, null)).toBe(floor.uuid);
	});
});
