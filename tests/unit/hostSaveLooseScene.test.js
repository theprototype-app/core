// @ts-nocheck
import { it, expect, vi } from 'vitest';
import { writable } from 'svelte/store';
let saves = 0;
vi.mock('../../src/lib/levels', () => ({ currentLevel: writable({ name: 'Loose', hash: '', unsaved: true, signature: 's' }), levelItems: () => [], saveSceneAsLevel: async (n) => (saves++, { name: n + '.tpscene', hash: 'x' }) }));
vi.mock('../../src/lib/explorer', () => ({ explorerFolders: writable([]) }));
vi.mock('../../src/stores/appStore', () => ({ showToast: () => {} }));
vi.mock('../../src/lib/sceneOpenGuard', () => ({ sceneAtRisk: () => false }));
const { saveSceneOnHost } = await import('../../src/lib/hostSave.js');
it('Save on host of a scene opened from a file (in no library) really saves it', async () => {
	const r = await saveSceneOnHost({}, { by: 'G', role: 'editor', remote: true });
	expect(r.ok).toBe(true);
	expect(saves).toBe(1);
});
