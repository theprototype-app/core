// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import * as THREE from 'three';
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
vi.mock('../../src/lib/commandsHandler.svelte', () => ({ clearSceneLocal: () => {} }));
vi.mock('../../src/lib/cameraBookmarks', async () => ({ bookmarks: (await import('svelte/store')).writable([]) }));
globalThis.indexedDB ??= {};
const w = vi.hoisted(() => ({ apply: null }));
vi.mock('../../src/lib/idb.js', () => ({ idbGet: async () => undefined, idbPut: async () => {}, idbDelete: async () => {}, idbUpdate: async () => {}, idbKeys: async () => [] }));
vi.mock('../../src/stores/appStore', async (o) => ({ ...(await o()), showToast: () => {} }));
vi.mock('../../src/lib/animatedImports', async (o) => ({ ...(await o()), applyObjectFile: async (d) => w.apply?.(d) }));
vi.mock('../../src/lib/explorer', async (o) => ({ ...(await o()), itemByHash: () => ({ id: 'i' }), itemBlob: async () => new Blob(['x']) }));
const S = await import('../../src/stores/sceneStore.js');
const A = await import('../../src/lib/audioPatch.js');
const P = await import('../../src/lib/prefabs.js');
const mesh = (n) => { const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); m.name = n; return m; };
let group;
beforeEach(() => { group = new THREE.Group(); S.objectsGroup.set(group); P.prefabs.set([]); });
describe('prefabs', () => {
	it('a rig that throws leaves the still copy in the scene', async () => {
		const m = mesh('m');
		const e = await P.addPrefabRecord({ name: 'C', element: m.toJSON(), thumbnail: 'data:,', rig: { hash: 'h', kind: 'gltf', data: {} } });
		w.apply = () => { throw new Error('bad file'); };
		const o = P.instantiatePrefab(e);
		await P.prefabRigsSettled();
		expect(group.children.some((c) => c.uuid === o.uuid)).toBe(true);
	});
});
