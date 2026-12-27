// @ts-nocheck
// Two trigger zones that overlap are not a visit: On Enter / On Exit hear bodies (and the player), never another sensor.
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
vi.mock('$app/navigation', () => ({ goto: () => {}, pushState() {}, replaceState() {}, afterNavigate() {}, beforeNavigate() {} }));
const loop = { step: null, edges: [] };
vi.mock('../../src/lib/flowRuntime.js', async (original) => {
	const real = await original();
	return {
		...real,
		setPostTick: (fn) => ((loop.step = fn), real.setPostTick(fn)),
		fireObjectEnter: (uuid, other) => loop.edges.push(['in', uuid, other]),
		fireObjectExit: (uuid, other) => loop.edges.push(['out', uuid, other])
	};
});

let physics, scene;
let group;
function box(name, y, props) {
	const object = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
	object.name = name;
	object.position.set(0, y, 0);
	object.userData.physics = props;
	group.add(object);
	return object;
}
const run = async (seconds) => {
	group.updateMatrixWorld(true);
	scene.objectsGroup.set(group);
	await physics.toggleSimulation({ play: true });
	expect(get(physics.simulating)).toBe(true);
	let t = performance.now();
	for (let i = 0; i < seconds * 60; i++) loop.step?.((t += 1000 / 60));
};

beforeAll(async () => {
	globalThis.requestAnimationFrame = () => 0;
	physics = await import('../../src/lib/physics.js');
	scene = await import('../../src/stores/sceneStore');
	await vi.dynamicImportSettled();
	new THREE.Scene().add((group = new THREE.Group()));
}, 90000);
afterEach(() => {
	if (get(physics.simulating)) physics.stopSimulation({ yielded: true });
	group.clear();
	loop.edges = [];
});

it('a sensor falling through another sensor fires nothing', async () => {
	box('zone', 3, { mode: 'static', sensor: true });
	const falling = box('falling zone', 6, { mode: 'dynamic', mass: 1, sensor: true });
	await run(1.2);
	expect(falling.position.y).toBeLessThan(2); // premise: it went through
	expect(loop.edges).toEqual([]);
});
it('a body falling through a sensor fires in and out, on both', async () => {
	const zone = box('zone', 3, { mode: 'static', sensor: true });
	const ball = box('ball', 6, { mode: 'dynamic', mass: 1 });
	await run(1.2);
	for (const way of ['in', 'out']) {
		expect(loop.edges).toContainEqual([way, zone.uuid, ball.uuid]);
		expect(loop.edges).toContainEqual([way, ball.uuid, zone.uuid]);
	}
});
