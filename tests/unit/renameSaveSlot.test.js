// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest';
const disk = new Map();
const h = vi.hoisted(() => ({ full: false }));
vi.mock('../../src/lib/safeStorage', async (orig) => ({
	...(await orig()),
	safeStorage: { getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => (h.full ? false : (disk.set(k, String(v)), true)), removeItem: (k) => void disk.delete(k) }
}));
const slots = await import('../../src/lib/saveSlots.js');
const { saveKey } = await import('../../src/lib/gameLevels/save.js');
const old = { v: 1, at: 5, level: 'level-9', kept: { vars: { coins: 99 } } };
const oldKey = () => saveKey(slots.slotGameId());
beforeEach(() => { disk.clear(); h.full = false; });
describe('renaming a saved game', () => {
	it('the save from before slots keeps its game and takes the name', () => {
		disk.set(oldKey(), JSON.stringify(old));
		expect(slots.renameSlot(1, 'My run')).toEqual({ ok: true });
		expect(JSON.parse(disk.get(oldKey()))).toEqual({ ...old, slot: { name: 'My run' } });
		expect(slots.listSlots()[0]).toMatchObject({ n: 1, empty: false, legacy: true, name: 'My run' });
	});
	it('a slot keeps its game, its picture and the other saves', () => {
		disk.set(oldKey(), JSON.stringify(old));
		disk.set(slots.slotKey(2), JSON.stringify({ ...old, level: 'b', slot: { name: 'A', thumb: 't' } }));
		slots.renameSlot(2, 'B');
		expect(JSON.parse(disk.get(slots.slotKey(2)))).toEqual({ ...old, level: 'b', slot: { name: 'B', thumb: 't' } });
		expect(JSON.parse(disk.get(oldKey()))).toEqual(old);
	});
	it('says so when nothing was stored, and an empty slot is not made', () => {
		expect(slots.renameSlot(3, 'X').ok).toBe(false);
		expect(disk.size).toBe(0);
		disk.set(slots.slotKey(2), JSON.stringify(old));
		h.full = true;
		expect(slots.renameSlot(2, 'B').ok).toBe(false);
	});
});
