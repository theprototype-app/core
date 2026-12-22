// @ts-nocheck
// The puddles' mirror (weather/wetMirror.js): which ground it lies on, and that its lookup finds what the eye would see there.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { groundLevels, mirrorCamera } from '../../src/lib/weather/wetMirror.js';
import { wetDefines } from '../../src/lib/weather/wetShader.js';

const mesh = (size, at, rot = [0, 0, 0]) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(...size));
	m.position.set(...at);
	m.rotation.set(...rot);
	m.updateMatrixWorld(true);
	return m;
};

describe('groundLevels', () => {
	it('takes the level the most area lies on, not the tallest thing', () => {
		const l = groundLevels([mesh([4, 6, 4], [0, 3, 0]), mesh([20, 0.2, 10], [0, -0.1, 0]), mesh([20, 0.16, 2], [0, 0.08, -6])]);
		expect(l.map((x) => +x.y.toFixed(3))).toEqual([0, 0.16, 6]);
		expect(l[0].area).toBeCloseTo(200);
	});
	it('a slope is no mirror', () => {
		expect(groundLevels([mesh([10, 0.1, 10], [0, 0, 0], [0.4, 0, 0])])).toEqual([]);
	});
	it('counts the tiles of an instanced floor', () => {
		const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.1, 1), undefined, 30);
		for (let i = 0; i < 30; i++) m.setMatrixAt(i, new THREE.Matrix4().makeTranslation(i, 0.5, 0));
		m.updateMatrixWorld(true);
		const l = groundLevels([m]);
		expect(l[0].y).toBeCloseTo(0.55);
		expect(l[0].area).toBeCloseTo(30);
	});
	it('a broken transform is left out', () => {
		const m = mesh([10, 1, 10], [0, 0, 0]);
		m.matrixWorld.elements[13] = Infinity;
		expect(groundLevels([m])).toEqual([]);
	});
});

describe('mirrorCamera', () => {
	for (const [name, offset] of [['a plain view', null], ['one tile of a photo', [1600, 900, 800, 0, 800, 450]]])
		it(`finds a thing where the eye sees its reflection: ${name}`, () => {
			const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 200);
			if (offset) cam.setViewOffset(...offset);
			cam.position.set(1, 2.2, 6);
			cam.lookAt(0.4, 0.6, -2);
			cam.rotateZ(0.1);
			cam.updateMatrixWorld(true);
			const y = 0.3;
			const out = new Float32Array(24);
			const into = new THREE.PerspectiveCamera();
			mirrorCamera(into, cam, y, out);
			const thing = new THREE.Vector3(0.9, 2.1, -3);
			// where the ray from the eye to the mirrored thing meets the ground
			const below = new THREE.Vector3(thing.x, 2 * y - thing.y, thing.z);
			const t = (cam.position.y - y) / (cam.position.y - below.y);
			const ground = cam.position.clone().lerp(below, t);
			const at = new THREE.Vector4(ground.x, ground.y, ground.z, 1).applyMatrix4(new THREE.Matrix4().fromArray(out, 0));
			const drawn = thing.clone().project(into);
			expect(at.x / at.w).toBeCloseTo(drawn.x * 0.5 + 0.5, 4);
			expect(at.y / at.w).toBeCloseTo(drawn.y * 0.5 + 0.5, 4);
			expect(drawn.z).toBeGreaterThan(-1);
			// under the ground is cut away
			expect(new THREE.Vector3(0.9, y - 0.2, -3).project(into).z).toBeLessThan(-1);
			expect([...out.slice(16, 21)].map((v) => +v.toFixed(3))).toEqual([1, 2.2, 6, 1, 0.3]);
		});
});

it('only the computer look carries the mirror', () => {
	expect(wetDefines(true, true)).not.toHaveProperty('TP_WET_MIRROR');
	expect(wetDefines(false, true)).toHaveProperty('TP_WET_MIRROR');
	expect(wetDefines(false, false)).not.toHaveProperty('TP_WET_MIRROR');
});
