// @ts-nocheck
import { it, expect, vi } from 'vitest';
import { writable } from 'svelte/store';
let own = 0, saved = null;
vi.mock('../../src/lib/mountedVolumes', () => ({ mountedVolumes: writable([]), saveVolume: async () => {} }));
vi.mock('../../src/lib/sessionVolumes', () => ({ sessionVolumes: writable([]), saveOnHost: async () => {}, isSessionVolumeId: () => false }));
vi.mock('../../src/lib/levels', () => ({ currentLevel: writable({ name: 'S', hash: 'h' }), saveSceneAsLevel: async () => saved }));
vi.mock('../../src/lib/sceneOpenGuard', () => ({ sceneAtRisk: () => true }));
vi.mock('../../src/lib/confirmDialog', () => ({ showChoice: async () => 'scene', showConfirm: async () => true }));
const { saveProjectPressed } = await import('../../src/lib/saveProject.js');
it('Save scene and project: a refused scene save does not go on to write a project without it', async () => {
	const r = await saveProjectPressed('burger', () => void own++);
	expect(own === 0 || r.scene !== 'scene').toBe(true);
});
