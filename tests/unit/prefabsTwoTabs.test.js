// @ts-nocheck: a hand-made storage stands in for the browser's
// The prefab library is one stored list that every tab writes: a write merges, and a failed read never empties it.
import { it, expect, vi, beforeAll, beforeEach, describe } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
globalThis.self ??= globalThis;
globalThis.indexedDB ??= {};
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));
const stored = new Map();
const failOnce = new Set();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => {
		if (failOnce.delete(k)) throw new Error('idb read timed out');
		return structuredClone(stored.get(k));
	},
	idbPut: async (k, v) => void stored.set(k, structuredClone(v)),
	idbDelete: async (k) => void stored.delete(k),
	idbUpdate: async (k, fn) => {
		const v = fn(structuredClone(stored.get(k)));
		if (v !== undefined) stored.set(k, structuredClone(v));
		return stored.get(k);
	},
	idbKeys: async () => [...stored.keys()]
}));

const pre = (id, more = {}) => ({ id, name: id, element: { object: {} }, thumbnail: null, createdAt: 1, ...more });
const ids = () => stored.get('prefabs-v1').map((p) => p.id);
const tab = async () => {
	vi.resetModules();
	return import('../../src/lib/prefabs.js');
};
const file = (name) => JSON.stringify({ name, element: { geometries: [], materials: [], object: { type: 'Group', uuid: name, children: [] } } });
beforeEach(() => {
	stored.clear();
	failOnce.clear();
});

describe('two tabs', () => {
	it('a prefab saved in the other tab stays when this one renames, adds or removes another', async () => {
		stored.set('prefabs-v1', [pre('a'), pre('b')]);
		const A = await tab();
		await A.loadPrefabs();
		stored.set('prefabs-v1', [pre('a'), pre('b'), pre('other')]);
		await A.renamePrefab('a', 'renamed');
		expect(ids()).toEqual(['a', 'b', 'other']);
		expect(get(A.prefabs).map((p) => p.name)).toEqual(['renamed', 'b', 'other']); // and it shows here
		stored.set('prefabs-v1', [...stored.get('prefabs-v1'), pre('later')]);
		await A.removePrefab('b');
		expect(ids()).toEqual(['a', 'other', 'later']);
		await A.importPrefab(file('new'));
		expect(stored.get('prefabs-v1').map((p) => p.name)).toEqual(['renamed', 'other', 'later', 'new']);
	});
	it('one removed in the other tab stays removed; an edit made here wins over the older one there', async () => {
		stored.set('prefabs-v1', [pre('a'), pre('b')]);
		const A = await tab();
		await A.loadPrefabs();
		stored.set('prefabs-v1', [pre('b', { name: 'their name' })]);
		await A.renamePrefab('b', 'my name');
		expect(stored.get('prefabs-v1').map((p) => p.name)).toEqual(['my name']);
		expect(get(A.prefabs)).toHaveLength(1);
	});
});

describe('the list was not read', () => {
	it('a failed read, then a new prefab: the stored ones stay, and are shown again', async () => {
		stored.set('prefabs-v1', [pre('a'), pre('b')]);
		failOnce.add('prefabs-v1');
		const A = await tab();
		await A.loadPrefabs();
		await A.importPrefab(file('new'));
		expect(ids()).toHaveLength(3);
		expect(get(A.prefabs)).toHaveLength(3);
	});
	it('a prefab saved before the library was ever opened adds to it', async () => {
		stored.set('prefabs-v1', [pre('a')]);
		const A = await tab();
		await A.importPrefab(file('new'));
		expect(ids()).toHaveLength(2);
	});
	it('a list stored in parts is read whole before it is written', async () => {
		const idb = await import('../../src/lib/idb.js');
		vi.resetModules();
		vi.doMock('../../src/lib/idb.js', () => ({ ...idb, idbUpdate: async (k, fn) => fn({ __parts: 2 }) }));
		stored.set('prefabs-v1', [pre('a')]);
		const A = await import('../../src/lib/prefabs.js');
		await A.importPrefab(file('new'));
		vi.doUnmock('../../src/lib/idb.js');
		expect(ids()).toHaveLength(2);
	});
});
