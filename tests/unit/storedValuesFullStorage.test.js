// @ts-nocheck : storage full: values moved between keys must survive a reload
import { describe, it, expect, vi, beforeEach } from 'vitest';
const disk = new Map();
let full = false;
const ls = {
	getItem: (k) => (disk.has(k) ? disk.get(k) : null),
	setItem: (k, v) => {
		if (full) throw new DOMException('full', 'QuotaExceededError');
		disk.set(k, String(v));
	},
	removeItem: (k) => void disk.delete(k),
	key: (i) => [...disk.keys()][i] ?? null,
	get length() {
		return disk.size;
	},
	clear: () => disk.clear()
};
vi.stubGlobal('localStorage', ls);
const fresh = async () => (vi.resetModules(), await import('../../src/lib/gameStorage.js'));
beforeEach(() => {
	disk.clear();
	full = false;
});
describe('storage full during a move', () => {
	it('the one-time move by scene id keeps the value on disk', async () => {
		disk.set('tp:scene:Tower:best', '42');
		full = true;
		let g = await fresh();
		g.adoptLegacySceneValues('Tower', 'id1', { log: () => {} });
		full = false;
		g = await fresh(); // reload
		expect(g.readStored(g.sceneReadKey({ name: 'Tower', id: 'id1' }, 'best'), 'LOST')).toBe(42);
	});
	it('copySceneValues move keeps the value on disk', async () => {
		disk.set('tp:sid:a:best', '7');
		full = true;
		let g = await fresh();
		g.copySceneValues('a', 'b', { move: true });
		full = false;
		g = await fresh();
		expect([g.readStored('tp:sid:a:best'), g.readStored('tp:sid:b:best')]).toContain(7);
	});
});
