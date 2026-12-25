// @ts-nocheck
import { it, expect, vi } from 'vitest';
import { get } from 'svelte/store';
const store = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => store.get(k), idbPut: async (k, v) => void store.set(k, v), idbDelete: async (k) => void store.delete(k),
	idbUpdate: async (k, fn) => { const n = fn(store.get(k)); if (n !== undefined) store.set(k, n); return store.get(k); },
	idbKeys: async () => [...store.keys()]
}));
const t = await import('../../src/lib/tpenvProject.js');
it('two looks saved close together are both kept', async () => {
	await t.saveProjectLook('Base', { preset: 'night' });
	await Promise.all([t.saveProjectLook('A', { preset: 'night' }), t.saveProjectLook('B', { preset: 'sunset' })]);
	await t.readProjectTpenv();
	expect(Object.keys(get(t.projectLooks)).sort()).toEqual(['A', 'B', 'Base']);
});
