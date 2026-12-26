// @ts-nocheck
// Spawned copies live for one run. A host that reloads gets the old run's copies back from its guests, and the peer
// that takes a run over did not deal the copies in it: neither may end up with a second set beside the first.
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
vi.mock('$app/navigation', () => ({ goto: () => {}, pushState() {}, replaceState() {}, afterNavigate() {}, beforeNavigate() {} }));

let physics, scene, spawner, transient, group, template;
/** a copy as it arrives from another peer: the marks travel in its userData, the maps of that page do not */
const arrived = () => {
	const copy = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
	copy.position.set(4, 1, 0);
	copy.userData = { physics: { mode: 'dynamic', mass: 1 }, transient: true, spawnedFrom: template.uuid };
	group.add(copy);
	return copy;
};
beforeAll(async () => {
	globalThis.requestAnimationFrame = () => 0;
	physics = await import('../../src/lib/physics.js');
	scene = await import('../../src/stores/sceneStore');
	spawner = await import('../../src/lib/spawner.js');
	transient = await import('../../src/lib/transientObjects.js');
	await vi.dynamicImportSettled();
}, 90000);
beforeEach(() => {
	new THREE.Scene().add((group = new THREE.Group()));
	template = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
	template.position.set(0, 5, 0);
	template.userData.physics = { mode: 'dynamic', mass: 1 };
	group.add(template);
	group.updateMatrixWorld(true);
	scene.objectsGroup.set(group);
	spawner.clearSpawnState();
});
afterEach(() => {
	physics.remoteSimulating.set(null);
	if (get(physics.simulating)) physics.stopSimulation({ yielded: true });
});

it('a new run starts without the copies of the run before it', async () => {
	arrived();
	arrived();
	await physics.toggleSimulation({ play: true });
	expect(get(physics.simulating)).toBe(true);
	expect(group.children).toEqual([template]);
});
it('a run that came from another peer: its copies count toward max alive and go first', async () => {
	await physics.toggleSimulation({ play: true });
	const old = [arrived(), arrived()];
	expect(spawner.spawnFrom('node', template.uuid, { count: 2, maxAlive: 2 }).spawned).toBe(2);
	const copies = transient.transientObjects(group);
	expect(copies).toHaveLength(2);
	expect(copies.some((o) => old.includes(o))).toBe(false);
});
it('two spawners of one template keep their own copies', async () => {
	await physics.toggleSimulation({ play: true });
	spawner.spawnFrom('a', template.uuid, { count: 2, maxAlive: 2 });
	spawner.spawnFrom('b', template.uuid, { count: 2, maxAlive: 2 });
	expect(transient.transientObjects(group)).toHaveLength(4);
	expect(spawner.spawnedBy('a')).toHaveLength(2);
});
