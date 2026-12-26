// @ts-nocheck
// Reset Physics: bodies go back to where the run began, at rest, while the run goes on; spawned copies go.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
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

let physics, scene, flow, shell, store, transient, group, first, second;
let now = 0;
const n = (id, type, data = {}) => ({ id, type, data, position: { x: 0, y: 0 } });
const e = (source, target, targetHandle = null) => ({ id: source + target, source, target, sourceHandle: null, targetHandle });
const tick = (times = 2) => {
	for (let i = 0; i < times; i++) flow.pumpFlowTick((now += 20));
};
const steps = (times) => {
	let t = performance.now();
	for (let i = 0; i < times; i++) loop.step?.((t += 1000 / 60));
};
function box(x) {
	const object = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
	object.position.set(x, 5, 0);
	object.userData.physics = { mode: 'dynamic', mass: 1 };
	group.add(object);
	return object;
}
const graph = (data, wires = []) => store.flowGraphs.set({ scene: { nodes: [n('r', 'onrestart', { pulse: 0.3 }), n('p', 'resetphysics', data)], edges: [e('r', 'p', 'trigger'), ...wires] } });

beforeAll(async () => {
	globalThis.requestAnimationFrame = () => 0;
	physics = await import('../../src/lib/physics.js');
	scene = await import('../../src/stores/sceneStore');
	flow = await import('../../src/lib/flowRuntime.js');
	shell = await import('../../src/lib/gameShell.js');
	store = await import('../../src/stores/flowStore');
	transient = await import('../../src/lib/transientObjects.js');
	globalThis.window = { addEventListener() {}, removeEventListener() {} };
	flow.startFlowRuntime();
	await vi.dynamicImportSettled();
	delete globalThis.window;
	now = performance.now();
}, 90000);
beforeEach(async () => {
	new THREE.Scene().add((group = new THREE.Group()));
	first = box(0);
	second = box(3);
	group.updateMatrixWorld(true);
	scene.objectsGroup.set(group);
});
afterEach(() => {
	if (get(physics.simulating)) physics.stopSimulation({ yielded: true });
	store.flowGraphs.set({ scene: { nodes: [], edges: [] } });
	tick();
});
/** back, and at rest: the tick steps the world too, so it may have begun to fall again, from no speed */
const atStart = (object, x) => {
	expect(object.position.x).toBe(x);
	expect(object.position.y).toBeGreaterThan(4.98);
};
const fallen = async () => {
	tick();
	await physics.toggleSimulation({ play: true });
	steps(30);
	expect(first.position.y).toBeLessThan(4.5);
	expect(second.position.y).toBeLessThan(4.5);
};

it('with nothing wired as target it resets every body, and the run goes on', async () => {
	graph({ what: 'everything' });
	await fallen();
	shell.restartGame();
	tick();
	atStart(first, 0);
	atStart(second, 3);
	expect(get(physics.simulating)).toBe(true);
	steps(30);
	expect(first.position.y).toBeLessThan(4.5);
});
it('what: target moves only that body', async () => {
	graph({ what: 'target', target: second.uuid });
	await fallen();
	shell.restartGame();
	tick();
	atStart(second, 3);
	expect(first.position.y).toBeLessThan(4.5);
});
it('what: target with no target does nothing', async () => {
	graph({ what: 'target' });
	await fallen();
	shell.restartGame();
	tick();
	expect(first.position.y).toBeLessThan(4.5);
});
it('spawned copies go, the way the Reset button takes them', async () => {
	graph({ what: 'everything' });
	await fallen();
	const copy = box(6);
	transient.markTransient(copy, first.uuid);
	expect(physics.physicsAddBody(copy.uuid)).toBe(true);
	shell.restartGame();
	tick();
	expect(group.children).toEqual([first, second]);
	expect(physics.physicsDebug().map((b) => b.uuid).sort()).toEqual([first.uuid, second.uuid].sort());
});
