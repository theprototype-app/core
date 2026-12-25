// @ts-nocheck — a hand-made storage stands in for the browser's
// A game save that the browser could not store is never reported as saved, and the save it was meant to
// replace stays on disk.
import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';

vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));

const disk = new Map();
let full = false;
let slots, checkpoints, save, app, menus;
beforeAll(async () => {
	globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
	globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
	globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
	globalThis.localStorage = {
		getItem: (k) => disk.get(k) ?? null,
		setItem: (k, v) => {
			if (full) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
			disk.set(k, v);
		},
		removeItem: (k) => disk.delete(k),
		key: (i) => [...disk.keys()][i] ?? null,
		get length() {
			return disk.size;
		}
	};
	slots = await import('../../src/lib/saveSlots.js');
	checkpoints = await import('../../src/lib/gameLevels/checkpoints.js');
	save = await import('../../src/lib/gameLevels/save.js');
	menus = await import('../../src/lib/gameMenus');
	app = await import('../../src/stores/appStore');
}, 120000);
afterAll(() => delete globalThis.localStorage);
beforeEach(() => {
	full = false;
	for (const n of [1, 2, 3]) slots.deleteSlot(n);
	disk.clear();
});

const record = (at) => ({ v: 1, level: 'a', at, kept: {} });
const oldKey = () => save.saveKey(slots.slotGameId());

describe('a save slot and a full browser storage', () => {
	it('says the save was not stored, and keeps the old single save', async () => {
		disk.set(oldKey(), JSON.stringify(record(1)));
		full = true;
		const res = await slots.writeSlot(1, { record: record(2), thumb: '' });
		expect(res).toEqual({ ok: false, reason: save.NOT_STORED });
		expect(disk.has(oldKey())).toBe(true);
		// still playable until the tab closes, as the message says
		expect(slots.listSlots()[0].empty).toBe(false);
	});

	it('an earlier save in the slot stays on disk', async () => {
		await slots.writeSlot(2, { record: record(1), thumb: '' });
		const before = disk.get(slots.slotKey(2));
		full = true;
		expect((await slots.writeSlot(2, { record: record(2), thumb: '' })).ok).toBe(false);
		expect(disk.get(slots.slotKey(2))).toBe(before);
	});

	it('with room it stores the slot and retires the old single save', async () => {
		disk.set(oldKey(), JSON.stringify(record(1)));
		expect(await slots.writeSlot(1, { record: record(2), thumb: '' })).toEqual({ ok: true });
		expect(disk.has(slots.slotKey(1))).toBe(true);
		expect(disk.has(oldKey())).toBe(false);
	});

	it('a checkpoint that was not stored is not reported as saved', async () => {
		menus.activeSlot.set(2);
		full = true;
		expect(await checkpoints.saveProgress()).toEqual({ ok: false, reason: save.NOT_STORED });
		menus.activeSlot.set(null);
	});
});
