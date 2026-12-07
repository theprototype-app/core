// 1.96 values-by-scene-id: Stored Values are keyed by the scene's manifest id, not its name.
// Two scenes that share a name stay apart, a rename keeps its values, the old name-keyed
// values move once (to the scene opened first after the update) and a duplicate carries them.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
	sceneValueKey,
	sceneReadKey,
	sceneStorageKey,
	adoptLegacySceneValues,
	copySceneValues,
	readStored,
	writeStored,
	debugResetGameStorage
} from '../../src/lib/gameStorage.js';
import { safeStorage, debugResetStorage } from '../../src/lib/safeStorage.js';
import { normalizeManifest, mergeManifests } from '../../src/lib/projectManifest.js';

beforeEach(() => {
	for (const key of safeStorage.keys()) safeStorage.removeItem(key);
	debugResetStorage();
	debugResetGameStorage();
});

describe('values by scene id', () => {
	it('two scenes with the same name keep their own values', () => {
		const a = { name: 'Arcade', id: 'id-a' };
		const b = { name: 'Arcade', id: 'id-b' };
		writeStored(sceneValueKey(a, 'best'), 7);
		writeStored(sceneValueKey(b, 'best'), 2);
		expect(readStored(sceneReadKey(a, 'best'))).toBe(7);
		expect(readStored(sceneReadKey(b, 'best'))).toBe(2);
		expect(sceneValueKey(a, 'best')).toBe('tp:sid:id-a:best');
	});

	it('a rename keeps the values (same id, new name)', () => {
		writeStored(sceneValueKey({ name: 'Arcade', id: 'id-a' }, 'best'), 9);
		expect(readStored(sceneReadKey({ name: 'Arcade 2', id: 'id-a' }, 'best'))).toBe(9);
	});

	it('a scene with no id keeps the old name key', () => {
		expect(sceneValueKey({ name: 'Loose', id: null }, 'best')).toBe(sceneStorageKey('Loose', 'best'));
		expect(sceneValueKey(null, 'best')).toBe('tp:scene:untitled:best');
	});
});

describe('the one-time move of name-keyed values', () => {
	it('moves every value to the first scene opened under that name, and the next starts empty', () => {
		safeStorage.setItem('tp:scene:Arcade:best', '5');
		safeStorage.setItem('tp:scene:Arcade:level', '"3"');
		const log = vi.fn();
		expect(adoptLegacySceneValues('Arcade', 'id-new', { log })).toBe(2);
		expect(log).toHaveBeenCalledTimes(1);
		expect(String(log.mock.calls[0][0])).toContain('another scene with that name starts with none');
		expect(safeStorage.getItem('tp:scene:Arcade:best')).toBe(null);
		expect(readStored(sceneReadKey({ name: 'Arcade', id: 'id-new' }, 'best'))).toBe(5);
		expect(readStored(sceneReadKey({ name: 'Arcade', id: 'id-new' }, 'level'))).toBe('3');
		// the other scene with that name gets nothing
		expect(readStored(sceneReadKey({ name: 'Arcade', id: 'id-other' }, 'best'), 'none')).toBe('none');
	});

	it('runs once: an older build writing the old key later is read back only by the scene that took the name', () => {
		safeStorage.setItem('tp:scene:Arcade:best', '5');
		sceneValueKey({ name: 'Arcade', id: 'id-new' }, 'best'); // the move runs on first use
		safeStorage.setItem('tp:scene:Arcade:extra', '11'); // an older tab writes by name afterwards
		debugResetGameStorage();
		expect(adoptLegacySceneValues('Arcade', 'id-new')).toBe(0); // the marker says the move ran
		expect(readStored(sceneReadKey({ name: 'Arcade', id: 'id-new' }, 'extra'))).toBe(11); // fallback
		expect(readStored(sceneReadKey({ name: 'Arcade', id: 'id-other' }, 'extra'), 'none')).toBe('none');
	});

	it('an id key that already holds a value keeps it', () => {
		safeStorage.setItem('tp:sid:id-a:best', '20');
		safeStorage.setItem('tp:scene:Arcade:best', '5');
		adoptLegacySceneValues('Arcade', 'id-a', { log: () => {} });
		expect(readStored(sceneReadKey({ name: 'Arcade', id: 'id-a' }, 'best'))).toBe(20);
	});
});

describe('duplicate and id hand-over', () => {
	it('a duplicate starts with a copy of its source values; the source keeps its own', () => {
		writeStored('tp:sid:src:best', 4);
		expect(copySceneValues('src', 'dup')).toBe(1);
		writeStored('tp:sid:dup:best', 6);
		expect(readStored('tp:sid:src:best')).toBe(4);
		expect(readStored('tp:sid:dup:best')).toBe(6);
	});

	it('move hands values to the id a merge chose', () => {
		writeStored('tp:sid:old:best', 4);
		copySceneValues('old', 'new', { move: true });
		expect(readStored('tp:sid:new:best')).toBe(4);
		expect(safeStorage.getItem('tp:sid:old:best')).toBe(null);
	});
});

describe('the manifest id', () => {
	it('an entry from before 1.96 takes its first version hash, the same on every peer', () => {
		const m = normalizeManifest({ scenes: { Arcade: { history: ['h1', 'h2'], pinned: [] } } });
		expect(/** @type {any} */ (m.scenes.Arcade).id).toBe('h:h1');
	});

	it('an id survives a rename and a gated export (history cut to the pointer)', () => {
		const m = normalizeManifest({ scenes: { A: { history: ['h1', 'h2'], pinned: [], id: 'x1' } } });
		const gated = normalizeManifest({ scenes: { B: { ...m.scenes.A, history: ['h2'] } } });
		expect(/** @type {any} */ (gated.scenes.B).id).toBe('x1');
	});

	it('two entries with one id get distinct ids', () => {
		const m = normalizeManifest({ scenes: { A: { history: ['h1'], pinned: [] }, B: { history: ['h1'], pinned: [] } } });
		expect(/** @type {any} */ (m.scenes.A).id).not.toBe(/** @type {any} */ (m.scenes.B).id);
	});

	it('two peers that minted different ids agree on one, whoever merges', () => {
		const mine = { changedAt: 1, scenes: { A: { history: ['h1'], pinned: [], id: 'zz' } } };
		const theirs = { changedAt: 2, scenes: { A: { history: ['h1'], pinned: [], id: 'aa' } } };
		expect(/** @type {any} */ (mergeManifests(mine, theirs).doc.scenes.A).id).toBe('aa');
		expect(/** @type {any} */ (mergeManifests(theirs, mine).doc.scenes.A).id).toBe('aa');
	});
});
