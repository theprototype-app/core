// @ts-nocheck : saved game progress when the device refuses the write, and an unreadable slot
import { describe, it, expect, vi, beforeEach } from 'vitest';
const disk = new Map();
let full = false;
vi.stubGlobal('localStorage', {
	getItem: (k) => disk.get(k) ?? null,
	setItem: (k, v) => {
		if (full) throw new DOMException('full', 'QuotaExceededError');
		disk.set(k, String(v));
	},
	removeItem: (k) => void disk.delete(k),
	key: (i) => [...disk.keys()][i] ?? null,
	get length() {
		return disk.size;
	}
});
vi.mock('../../src/lib/gameSettings', () => ({ currentGameId: () => 'g' }));
vi.mock('../../src/lib/gameLevels/runtime.js', () => ({ sceneLevelsTable: () => null }));
vi.mock('../../src/lib/gameState', async () => {
	const { writable } = await import('svelte/store');
	return { gameState: writable({ vars: { coins: 5 } }), commitGameState: () => {} };
});
vi.mock('../../src/lib/playSettings', () => ({ runtimeStartsNow: () => [] }));
vi.mock('../../src/lib/kit/runtime.js', () => ({ kit: { doc: () => null, impls: {} } }));
vi.mock('../../src/lib/gameLevels/spawn.js', () => ({ spawnOfObject: () => null, setPlayerSpawn: () => {}, clearPlayerSpawn: () => {}, respawnNow: () => {}, LEVELS_SPAWN_OWNER: 'l' }));
vi.mock('../../src/lib/levels.js', async () => {
	const { writable } = await import('svelte/store');
	return { currentLevel: writable({ name: 'S' }) };
});
const slots = await import('../../src/lib/saveSlots.js');
const cp = await import('../../src/lib/gameLevels/checkpoints.js');
const { saveKey } = await import('../../src/lib/gameLevels/save.js');
const record = { v: 1, game: 'g', level: '', scene: 'S', point: null, kept: { vars: { coins: 1 } }, at: 5 };
beforeEach(() => {
	disk.clear();
	full = false;
});
describe('a checkpoint', () => {
	it('a game with no keep list saves its variables at a checkpoint (as a slot does)', async () => {
		expect((await cp.buildSave()).kept.vars).toEqual({ coins: 5 });
	});
});
