// @ts-nocheck
import { it, expect, vi } from 'vitest';
import { writable } from 'svelte/store';
let args = null;
vi.mock('../../src/lib/mountedVolumes', () => ({ mountedVolumes: writable([]), saveVolume: async () => {} }));
vi.mock('../../src/lib/sessionVolumes', () => ({ sessionVolumes: writable([]), saveOnHost: async () => {}, isSessionVolumeId: () => false }));
vi.mock('../../src/lib/levels', () => ({ currentLevel: writable({ name: 'S', hash: 'h' }), saveSceneAsLevel: async (...a) => ((args = a), { hash: 'x', name: 'S.tpscene' }) }));
vi.mock('../../src/lib/explorer', async (o) => ({ ...(await o()), itemByHash: () => ({ id: 'i', hash: 'h', folderId: 'folder-1' }) }));
vi.mock('../../src/lib/sceneOpenGuard', () => ({ sceneAtRisk: () => true }));
vi.mock('../../src/lib/confirmDialog', () => ({ showChoice: async () => 'scene', showConfirm: async () => true }));
const { saveProjectPressed } = await import('../../src/lib/saveProject.js');
it('Save scene and project keeps the scene in its folder', async () => {
	await saveProjectPressed('burger', () => true);
	expect(args[1]).toBe('folder-1');
});
it('a project file that failed to save is told to the caller (Save stays armed)', async () => {
	const ok = await saveProjectPressed('burger', () => true);
	const bad = await saveProjectPressed('burger', async () => false);
	expect(bad).not.toEqual(ok);
});
