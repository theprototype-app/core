// A removed spawned copy gives its geometry back: a scene that deals its pieces again on every Reset
// must not keep the old pieces' geometry on the GPU.
import { beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
/** @type {any} */ (globalThis).self = globalThis;
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/commandsHandler.svelte.js', () => ({ sendObject: () => {}, sendObjects: () => {} }));
const { duplicateObject } = await import('../../src/lib/objectActions.js');
const { removeTransientObject, removeTransientObjects } = await import('../../src/lib/transientObjects.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');

/** @type {any} */ let group;
/** @type {any} */ let template;
const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
const spawn = () => /** @type {any} */ (duplicateObject(template.uuid, { select: false, history: false, transient: true }));
/** counts dispose events @param {any[]} geometries */
const watch = (geometries) => {
	const freed = new Set();
	for (const g of geometries) g.addEventListener('dispose', () => freed.add(g));
	return freed;
};
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	template = new THREE.Group();
	template.add(mesh(), mesh());
	group.add(template);
});
const parts = (/** @type {any} */ o) => o.children.map((/** @type {any} */ c) => c.geometry);

it('a recycled copy frees the geometry of all its parts, never the template\'s', () => {
	const copy = spawn();
	const freed = watch([...parts(copy), ...parts(template)]);
	expect(removeTransientObject(copy.uuid)).toBe(true);
	expect(freed).toEqual(new Set(parts(copy)));
});
it('Stop frees every copy', () => {
	const copies = [spawn(), spawn(), spawn()];
	const freed = watch([...copies.flatMap(parts), ...parts(template)]);
	removeTransientObjects();
	expect(freed).toEqual(new Set(copies.flatMap(parts)));
});
it('a geometry something else still draws with stays', () => {
	const copy = spawn();
	const other = new THREE.Mesh(parts(copy)[0], new THREE.MeshBasicMaterial());
	group.add(other);
	const freed = watch(parts(copy));
	removeTransientObject(copy.uuid);
	expect(freed).toEqual(new Set([parts(copy)[1]]));
});
