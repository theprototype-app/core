// @ts-nocheck
// 2.11.1: copies of a kit piece were drawn together before the program for that was made, and the picture stood still for it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';

const w = vi.hoisted(() => ({ asked: [], pass: null, source: null }));
vi.mock('../../src/lib/packRefs', () => ({
	kitMeshSource: () => w.source,
	warmPrograms: (probe) => new Promise((done) => w.asked.push({ probe, done }))
}));
vi.mock('../../src/lib/lod', () => ({ registerBatchPass: (pass) => (w.pass = pass), lodEnabled: { subscribe: () => () => {} } }));
import { objectsGroup, globalScene } from '../../src/stores/sceneStore';
import { startKitInstancing, scanForKitInstancing, kitInstancingStats } from '../../src/lib/kitInstancing.js';

vi.stubGlobal('window', globalThis.window ?? globalThis);
const settle = () => new Promise((r) => setImmediate(r));
let group, material, camera;
/** how many copies one picture hides because they are drawn together */
const together = () => {
	w.pass.before(camera);
	const n = group.children.filter((o) => !o.children[0].visible).length;
	w.pass.after();
	return n;
};
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
	w.asked = [];
	material = new THREE.MeshStandardMaterial();
	const geometry = new THREE.BoxGeometry();
	w.source = { geometry, version: 0, material, template: { geometry, material } };
	group = new THREE.Group();
	for (let i = 0; i < 4; i++) {
		const root = new THREE.Group();
		root.userData.packRef = { url: 'stone' };
		root.add(new THREE.Mesh(geometry, material));
		root.position.set(i * 0.5, 0, 0);
		group.add(root);
	}
	const scene = new THREE.Scene();
	scene.add(group);
	scene.updateMatrixWorld(true);
	camera = new THREE.PerspectiveCamera();
	camera.position.z = 10;
	camera.updateMatrixWorld(true);
	globalScene.set(scene);
	startKitInstancing();
	objectsGroup.set(group);
	scanForKitInstancing();
});
afterEach(() => {
	objectsGroup.set(null);
	scanForKitInstancing();
	vi.useRealTimers();
});

describe('copies of a kit piece', () => {
	it('are drawn one by one until the program that draws them together is made', async () => {
		expect(kitInstancingStats().candidates).toBe(4);
		expect(w.asked.length).toBe(1);
		expect(together()).toBe(0);
		w.asked[0].done();
		await settle();
		expect(together()).toBe(4);
	});
	it('wait for the wet program when the material got wet meanwhile', async () => {
		material.needsUpdate = true;
		w.asked[0].done();
		await settle();
		expect(w.asked.length).toBe(2);
		expect(together()).toBe(0);
		w.asked[1].done();
		await settle();
		expect(together()).toBe(4);
	});
	it('never wait for good', () => {
		vi.advanceTimersByTime(4100);
		expect(together()).toBe(4);
	});
});
