// @ts-nocheck: module mocks built ad hoc (the checkJs rule for test fixtures)
// Version history's Restore never replaces unsaved work that has no copy: the scene on screen is kept
// as a version first, and when that is skipped (a private scene, a loose file, a guest) or fails, the
// person is asked; a caller with nobody at a dialog gets 'unsaved' and nothing loads.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const calls = [];
const world = { dirty: true, publishOk: true, publishThrows: false, answer: /** @type {any} */ ('open') };

vi.mock('../../src/lib/levels', () => ({
	currentLevel: { subscribe: (fn) => (fn({ name: 'Arena', signature: 'sig' }), () => {}) },
	publishCurrentIfChanged: async () => {
		calls.push('publish');
		if (world.publishThrows) throw new Error('disk full');
		if (world.publishOk) world.dirty = false;
		return world.publishOk;
	},
	restoreSceneVersion: async (name, hash) => {
		calls.push('restore:' + name + ':' + hash);
		return true;
	},
	saveSceneAsLevel: async () => (calls.push('save'), { id: 'x' }),
	travelToLevel: async () => true,
	travelToScene: async () => true
}));
vi.mock('../../src/lib/sceneIdentity', () => ({ recomputeSceneDirty: () => world.dirty }));
vi.mock('../../src/lib/confirmDialog', () => ({
	showChoice: async (q) => {
		calls.push('ask:' + q.title);
		return world.answer;
	}
}));
vi.mock('../../src/lib/explorer', () => ({ activeFolder: { subscribe: (fn) => (fn(null), () => {}) } }));
vi.mock('../../src/lib/peerScenes', () => ({ peerScenes: { subscribe: (fn) => (fn({}), () => {}) } }));
vi.mock('../../src/stores/appStore', () => ({ showToast: () => {} }));
vi.mock('../../src/stores/sceneStore', () => ({ objectsGroup: { subscribe: (fn) => (fn({ children: [{}] }), () => {}) } }));

const guard = await import('../../src/lib/sceneOpenGuard.js');

describe('restore an earlier version, guarded', () => {
	beforeEach(() => {
		calls.length = 0;
		Object.assign(world, { dirty: true, publishOk: true, publishThrows: false, answer: 'open' });
	});

	it('work kept as a version: restores with no question', async () => {
		expect(await guard.restoreVersionGuarded('Arena', 'h1')).toBe(true);
		expect(calls).toEqual(['publish', 'restore:Arena:h1']);
	});

	it('an untouched scene: restores with no question', async () => {
		Object.assign(world, { dirty: false, publishOk: false });
		expect(await guard.restoreVersionGuarded('Arena', 'h1')).toBe(true);
		expect(calls).toEqual(['publish', 'restore:Arena:h1']);
	});

	it('the copy was skipped (private, loose file, guest): asks, and Cancel loads nothing', async () => {
		Object.assign(world, { publishOk: false, answer: null });
		expect(await guard.restoreVersionGuarded('Arena', 'h1')).toBe(false);
		expect(calls).toEqual(['publish', 'ask:Open "Arena (earlier version)"?']);
	});

	it('the copy failed to write: asks, and "Open anyway" restores', async () => {
		Object.assign(world, { publishThrows: true, answer: 'open' });
		expect(await guard.restoreVersionGuarded('Arena', 'h1')).toBe(true);
		expect(calls).toEqual(['publish', 'ask:Open "Arena (earlier version)"?', 'restore:Arena:h1']);
	});

	it('nobody at a dialog (the connected AI): unsaved work stops the restore', async () => {
		Object.assign(world, { publishOk: false });
		expect(await guard.restoreVersionGuarded('Arena', 'h1', { ask: false })).toBe('unsaved');
		expect(calls).toEqual(['publish']);
	});
});
