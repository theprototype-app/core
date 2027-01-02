// @ts-nocheck
// HAIR IS DRAWN AS PREPARED (src/lib/render/shadowBetween.js), also when its shadow is drawn in between: the order of WebGPURenderer.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { drawnAsPrepared } from '../../src/lib/render/shadowBetween.js';
import { growHair } from '../../src/lib/hair/hairStrands.js';
import { hairOf } from '../../src/lib/hair/hairCore.js';

const eye = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 100);
eye.position.set(0, 0, 5);
eye.updateMatrixWorld(true);
const sun = new THREE.OrthographicCamera(-9, 9, 9, -9, 0.1, 50);
sun.position.set(0, 0, 9);
sun.updateMatrixWorld(true);

describe('a shadow drawn in between', () => {
	it('two parts that share their numbers: the outer one has its own again', () => {
		let shared = 0;
		const part = (n) => ({ onBeforeRender: (_r, _s, camera) => void (shared = n + camera), onAfterRender: () => void (shared = -1) });
		const [a, b] = [part(10), part(20)];
		drawnAsPrepared([a, b], () => {
			const was = shared;
			return () => void (shared = was);
		});
		a.onBeforeRender(0, 0, 1);
		for (const part of [a, b]) {
			part.onBeforeRender(0, 0, 2);
			part.onAfterRender();
			expect(shared).toBe(11);
		}
		a.onAfterRender();
		expect(shared).toBe(-1); // alone, the last word is its own
		a.onBeforeRender(0, 0, 1); // this one is never drawn
		a.onBeforeRender(0, 0, 1);
		a.onAfterRender();
		expect(shared).toBe(-1);
	});
	it('a head of hair keeps the count and the scale of its picture', () => {
		const scene = new THREE.Scene();
		const head = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshStandardMaterial());
		scene.add(head);
		const hair = growHair(head, head, hairOf({ length: 1, density: 0.05 }), 'pc', 1);
		scene.add(hair.mesh);
		const renderer = { getRenderTarget: () => null, getDrawingBufferSize: (v) => v.set(1920, 1080) };
		const { mesh } = hair;
		const state = () => [mesh.geometry.instanceCount, mesh.strandUniforms.hsView.value.x];
		mesh.onBeforeRender(renderer, scene, eye);
		const prepared = state();
		expect(prepared[0]).toBeGreaterThan(0);
		mesh.onBeforeRender(renderer, scene, sun);
		expect(state()).not.toEqual(prepared);
		mesh.onAfterRender(renderer, scene, sun);
		expect(state()).toEqual(prepared);
		mesh.onAfterRender(renderer, scene, eye);
	});
});
