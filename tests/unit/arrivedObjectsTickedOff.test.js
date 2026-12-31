// @ts-nocheck
// A guest's announced objects are ticked off as they land, with no editor component on the page: the play page has none,
// so its batch ended only with the 60 s stall, and a pressed Play waited for that.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
// vitest reads .svelte.js files as they are
for (const rune of ['$state', '$derived', '$effect']) globalThis[rune] = (v) => v;
const { objectsGroup, pokeScene } = await import('../../src/stores/sceneStore');
const { loading, loadingcount } = await import('../../src/stores/appStore');
const { createLoader, clearLoadingBatch, lastSyncStats } = await import('../../src/lib/commandsHandler.svelte.js');

let group;
const land = (...ids) => {
	for (const id of ids) {
		const o = new THREE.Object3D();
		o.uuid = id;
		group.add(o);
	}
	objectsGroup.set(group);
};
beforeEach(() => {
	clearLoadingBatch();
	group = new THREE.Group();
	objectsGroup.set(group);
});

describe('announced objects', () => {
	it('each one that lands leaves the list, and the last one ends the batch as complete', async () => {
		await createLoader(3, ['a', 'b', 'c'], 'host');
		expect(get(loading)).toEqual(['a', 'b', 'c']);
		land('a');
		expect(get(loading)).toEqual(['b', 'c']);
		expect(get(loadingcount)).toBe(3);
		land('b', 'c');
		expect(get(loading)).toEqual([]);
		expect(lastSyncStats()).toMatchObject({ objects: 3, complete: true });
	});

	it('an object inside another counts, and one that was here before the announcement', async () => {
		const parent = new THREE.Object3D();
		const child = new THREE.Object3D();
		child.uuid = 'child';
		group.add(parent.add(child));
		await createLoader(2, ['child', 'later'], 'host');
		expect(get(loading)).toEqual(['later']);
		land('later');
		expect(get(loading)).toEqual([]);
	});

	it('something else changing in the scene ticks nothing off', async () => {
		await createLoader(1, ['a'], 'host');
		land('mine');
		pokeScene();
		expect(get(loading)).toEqual(['a']);
	});
});
