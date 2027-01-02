// @ts-nocheck
// An object a flow effect animates is dynamic: the run starts from a frame of the animation, and Reset has to put back
// the AUTHORED pose.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
vi.mock('$app/navigation', () => ({ goto: () => {}, pushState() {}, replaceState() {}, afterNavigate() {}, beforeNavigate() {} }));
const loop = { step: null };
vi.mock('../../src/lib/flowRuntime.js', async (original) => {
	const real = await original();
	return { ...real, setPostTick: (fn) => ((loop.step = fn), real.setPostTick(fn)) };
});

let physics, scene, flow, store;
const n = (id, type, data) => ({ id, type, data, position: { x: 0, y: 0 } });
let now = 0;
const tick = (times) => {
	for (let i = 0; i < times; i++) flow.pumpFlowTick((now += 20));
};
const steps = (times) => {
	let t = performance.now();
	for (let i = 0; i < times; i++) loop.step?.((t += 1000 / 60));
};
function dynamicBox() {
	const object = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
	object.position.set(0, 5, 0);
	object.userData.physics = { mode: 'dynamic', mass: 1 };
	const root = new THREE.Scene(),
		group = new THREE.Group();
	root.add(group);
	group.add(object);
	group.updateMatrixWorld(true);
	scene.objectsGroup.set(group);
	return object;
}

beforeAll(async () => {
	globalThis.requestAnimationFrame = () => 0;
	physics = await import('../../src/lib/physics.js');
	scene = await import('../../src/stores/sceneStore');
	flow = await import('../../src/lib/flowRuntime.js');
	store = await import('../../src/stores/flowStore');
	globalThis.window = { addEventListener() {}, removeEventListener() {} };
	flow.startFlowRuntime();
	await vi.dynamicImportSettled();
	delete globalThis.window; // the physics engine would read its clock from it
	now = performance.now();
}, 90000);
afterEach(() => {
	if (get(physics.simulating)) physics.stopSimulation({ yielded: true });
	store.flowGraphs.set({ scene: { nodes: [], edges: [] } });
	tick(2);
});

describe('a dynamic object that is also animated', () => {
	it('Reset puts back where it was built, not a frame of the animation', async () => {
		const object = dynamicBox();
		store.flowGraphs.set({ scene: { nodes: [n('b', 'bounce', { height: 2, speed: 3 }), n('o', 'objectselector', { selected: object.uuid })], edges: [{ id: 'e', source: 'b', target: 'o', sourceHandle: null, targetHandle: null }] } });
		// until the bounce shows it well away from where it was built
		await vi.waitFor(() => {
			tick(1);
			expect(Math.abs(object.position.y - 5)).toBeGreaterThan(0.3);
		}, { timeout: 5000, interval: 20 });
		await physics.toggleSimulation({ play: true });
		expect(get(physics.simulating)).toBe(true);
		steps(10);
		physics.resetSimulation();
		expect(object.position.toArray()).toEqual([0, 5, 0]);
	});
});
