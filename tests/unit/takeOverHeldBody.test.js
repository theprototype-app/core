// @ts-nocheck
// The page that steps a shared game gives every dynamic object its body, also one that is still the selection of somebody
// who plays: a football stood still for a whole match because the ball was the last thing its maker had made.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { runStartOf } from '../../src/lib/simStart.js';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
vi.mock('$app/navigation', () => ({ goto: () => {}, pushState() {}, replaceState() {}, afterNavigate() {}, beforeNavigate() {} }));
const loop = { step: null };
vi.mock('../../src/lib/flowRuntime.js', async (original) => {
	const real = await original();
	return { ...real, setPostTick: (fn) => ((loop.step = fn), real.setPostTick(fn)) };
});

let physics, scene, flow, app, group, ball, crate;
const steps = (times) => {
	let t = performance.now();
	for (let i = 0; i < times; i++) loop.step?.((t += 1000 / 60));
};
const MAKER = 'maker';
function box(x) {
	const object = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
	object.position.set(x, 5, 0);
	object.userData.physics = { mode: 'dynamic', mass: 1 };
	group.add(object);
	return object;
}
const listed = (object) => physics.physicsDebug().some((row) => row.uuid === object.uuid);
const holds = (...objects) => scene.lockedObjects.set(objects.map((o) => [MAKER, o.uuid]));
/** the maker steps the run here until its page goes, then this page takes it over */
async function takeOver() {
	physics.applySimulate({ running: true, peerId: MAKER, epoch: 1 });
	physics.applySimHandoff({ to: 'me', from: MAKER, velocities: { [ball.uuid]: [2, 0, 0, 0, 0, 0] }, before: {} }, MAKER);
	physics.applySimulate({ running: false, peerId: MAKER, epoch: 1 });
	await vi.waitFor(() => expect(get(physics.simulating)).toBe(true), 5000);
}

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
	crate = box(0);
	ball = box(3);
	group.updateMatrixWorld(true);
	scene.objectsGroup.set(group);
	app.peers.set({ peer: { id: 'me' }, connections: { [MAKER]: { open: true } }, openedPeers: [MAKER], send() {} });
});
afterEach(() => {
	if (get(physics.simulating)) physics.stopSimulation({ yielded: true });
	physics.remoteSimulating.set(null);
	scene.lockedObjects.set([]);
	app.peerPlayModes.set({});
	app.peers.set(null);
});

it('a run taken over keeps the ball its last stepper still has selected, and its speed', async () => {
	holds(ball);
	await takeOver();
	expect(listed(ball)).toBe(true);
	steps(30);
	expect(ball.position.x).toBeGreaterThan(3.5);
	expect(crate.position.y).toBeLessThan(4.5);
});
it('a new run gives a body to what somebody in Play has selected', async () => {
	holds(ball);
	app.peerPlayModes.set({ [MAKER]: 'playing' });
	await physics.toggleSimulation({ play: true });
	expect(listed(ball)).toBe(true);
	steps(30);
	expect(ball.position.y).toBeLessThan(4.5);
});
it('what somebody edits stays still, and falls once it is let go', async () => {
	holds(ball);
	await physics.toggleSimulation({ play: true });
	expect(listed(ball)).toBe(false);
	steps(30);
	expect(ball.position.y).toBe(5);
	expect(crate.position.y).toBeLessThan(4.5);
	scene.lockedObjects.set([]);
	expect(listed(ball)).toBe(true);
	expect(runStartOf(ball.uuid).pos).toEqual([3, 5, 0]); // a save made now writes where it was put
	steps(30);
	expect(ball.position.y).toBeLessThan(4.5);
});
it('it gets its body too when its editor goes into Play', async () => {
	holds(ball);
	await physics.toggleSimulation({ play: true });
	expect(listed(ball)).toBe(false);
	app.peerPlayModes.set({ [MAKER]: 'playing' });
	expect(listed(ball)).toBe(true);
	app.peerPlayModes.set({});
	expect(listed(ball)).toBe(true);
	expect(physics.physicsDebug().filter((row) => row.uuid === ball.uuid)).toHaveLength(1);
});
it('a joint to what was held is there once it is let go', async () => {
	const { sceneJoints } = await import('../../src/lib/joints.js');
	ball.position.x = 1.5;
	ball.updateMatrixWorld(true);
	holds(ball);
	sceneJoints.set([{ id: 'j', type: 'fixed', a: crate.uuid, b: ball.uuid, anchorA: [0.75, 0, 0], anchorB: [-0.75, 0, 0], axis: [0, 1, 0] }]);
	await physics.toggleSimulation({ play: true });
	steps(30);
	expect(crate.position.y).toBeGreaterThan(4.9);
	scene.lockedObjects.set([]);
	steps(30);
	expect(ball.position.y).toBeLessThan(4.7);
	expect(ball.position.x - crate.position.x).toBeCloseTo(1.5, 1);
	sceneJoints.set([]);
});
