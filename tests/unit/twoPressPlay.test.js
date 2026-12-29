// @ts-nocheck
// Two people press Play at the same moment: the start that arrives while this page still loads the engine is the run.
// This page's own start came seconds later before, and took the run away or brought a stopped one back.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
vi.mock('$app/navigation', () => ({ goto: () => {}, pushState() {}, replaceState() {}, afterNavigate() {}, beforeNavigate() {} }));

let physics, scene, flow, app, group;
const OTHER = 'a-lower-id';
function box(x) {
	const object = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
	object.position.set(x, 5, 0);
	object.userData.physics = { mode: 'dynamic', mass: 1 };
	group.add(object);
	return object;
}
let sent;
const claims = () => sent.filter((m) => m.type === 'simulate' && m.running);
const press = () => physics.toggleSimulation({ play: true });
const theirs = (running) => physics.applySimulate({ running, peerId: OTHER, epoch: 1 });

beforeAll(async () => {
	globalThis.requestAnimationFrame = () => 0;
	physics = await import('../../src/lib/physics.js');
	scene = await import('../../src/stores/sceneStore');
	app = await import('../../src/stores/appStore');
	flow = await import('../../src/lib/flowRuntime.js');
	globalThis.window = { addEventListener() {}, removeEventListener() {} };
	flow.startFlowRuntime();
	await vi.dynamicImportSettled();
	delete globalThis.window;
}, 90000);
beforeEach(() => {
	new THREE.Scene().add((group = new THREE.Group()));
	sent = [];
	box(0);
	group.updateMatrixWorld(true);
	scene.objectsGroup.set(group);
	app.peers.set({ peer: { id: 'me' }, connections: { [OTHER]: { open: true } }, openedPeers: [OTHER], send: (m) => sent.push(m) });
});
afterEach(() => {
	if (get(physics.simulating)) physics.stopSimulation({ yielded: true });
	physics.remoteSimulating.set(null);
	app.peers.set(null);
});

it.each(['a-lower-id', 'z-higher-id'])('a start that arrives while ours loads is the run (%s)', async (id) => {
	const pressed = press();
	physics.applySimulate({ running: true, peerId: id, epoch: 1 });
	await pressed;
	expect(get(physics.simulating)).toBe(false);
	expect(get(physics.remoteSimulating)).toBe(id);
	expect(claims()).toHaveLength(0);
});
it('a run that was stopped while ours loads does not come back', async () => {
	const pressed = press();
	theirs(true);
	theirs(false);
	await pressed;
	expect(get(physics.simulating)).toBe(false);
	expect(claims()).toHaveLength(0);
	await press(); // a new press starts one
	expect(get(physics.simulating)).toBe(true);
});
it('two presses here make one world', async () => {
	await Promise.all([press(), press()]);
	expect(get(physics.simulating)).toBe(true);
	expect(claims()).toHaveLength(1);
});
it('starts that cross on the wire still go to the lower id', async () => {
	await press();
	theirs(true);
	expect(get(physics.simulating)).toBe(false);
	expect(get(physics.remoteSimulating)).toBe(OTHER);
});
