// @ts-nocheck -- library records and a stubbed disk, by hand
// A character prefab written to a file and read back is still a character: the file holds the model itself, so it also
// works on a device that never had it.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
const disk = vi.hoisted(() => ({ map: new Map() }));
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/render/offscreen.js', async (orig) => ({ ...(await orig()), renderOffscreen: () => null }));
vi.mock('../../src/lib/idb', async (orig) => ({
	...(await orig()),
	idbGet: async (k) => disk.map.get(k),
	idbPut: async (k, v) => void disk.map.set(k, v),
	idbDelete: async (k) => void disk.map.delete(k),
	idbUpdate: async (k, fn) => void disk.map.set(k, fn(disk.map.get(k)))
}));
const lib = await import('../../src/lib/prefabs.js');
const ex = await import('../../src/lib/explorer.js');

const element = () => {
	const o = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	o.name = 'Hero';
	return o.toJSON();
};
const bytes = () => new Uint8Array(70000).map((_, i) => (i * 7) % 256).buffer;
const write = (p) => (lib.exportPrefabFile ?? lib.exportPrefab)(p);
const forget = () => (ex.explorerItems.set([]), disk.map.clear());

async function hero() {
	const item = await ex.addItemFromBytes(bytes(), 'Hero.vrm', null, { thumbnail: null });
	return { id: 'p1', name: 'Hero', element: element(), rig: { hash: item.hash, kind: 'vrm', data: { clipRefs: [{ hash: 'c'.repeat(64), name: 'Walk' }], anim: { clip: 'Walk' } } } };
}
beforeEach(() => (forget(), lib.prefabs.set([])));

describe('a character prefab as a file', () => {
	it('comes back with its model and settings on a device that never had them', async () => {
		const p = await hero();
		const json = await write(p);
		forget();
		const back = await lib.importPrefab(json);
		expect(back?.name, 'control').toBe('Hero');
		expect(back.rig?.kind).toBe('vrm');
		expect(back.rig.data).toEqual(p.rig.data);
		const item = ex.itemByHash(back.rig.hash);
		expect(item?.name).toBe('Hero.vrm');
		expect(new Uint8Array(await (await ex.itemBlob(item.id)).arrayBuffer())).toEqual(new Uint8Array(bytes()));
		expect(JSON.stringify(get(lib.prefabs)), 'the library record does not hold the bytes a second time').not.toContain('"file"');
	});
	it('without the model file it still names it: the same library finds it again', async () => {
		const p = await hero();
		const back = await lib.importPrefab(lib.exportPrefab(p));
		expect(back.rig?.hash).toBe(p.rig.hash);
	});
	it('a rig row that is not one is left out, and the prefab still arrives', async () => {
		for (const rig of [5, {}, { hash: 'x', kind: 'exe' }, { hash: 7, kind: 'gltf' }]) {
			const back = await lib.importPrefab(JSON.stringify({ name: 'A', element: element(), rig }));
			expect(back?.name).toBe('A');
			expect(back.rig).toBe(undefined);
		}
	});
	it('settings in the file cannot name another object, parent or file', async () => {
		const p = await hero();
		p.rig.data = { ...p.rig.data, uuid: 'u', parent: 'q', replace: true, override: true, buffer: 1, bytes: 2 };
		const back = await lib.importPrefab(await write(p));
		expect(Object.keys(back.rig?.data ?? {}).sort()).toEqual(['anim', 'clipRefs']);
	});
	it('CONTROL: a plain prefab writes the same file as before', async () => {
		const p = { name: 'Box', element: element(), graphs: { a: 1 } };
		expect(JSON.parse(await write(p))).toEqual(JSON.parse(JSON.stringify({ name: 'Box', element: p.element, graphs: { a: 1 } })));
	});
});
