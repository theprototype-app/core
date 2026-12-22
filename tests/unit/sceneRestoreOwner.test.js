// 107b-int-3 (claude:9 review of the 1.89 union): scene {action: 'restore'} asks with the CALL's owner (1.88.1
// per-call identity), like open / new: the asking app reads its own restore question; another app reads none.
import { describe, it, expect, vi } from 'vitest';
import { writable } from 'svelte/store';

const H1 = 'aaaaaaaa11111111', H2 = 'bbbbbbbb22222222';
vi.mock('../../src/stores/appStore', () => ({ peers: writable({ openedPeers: new Set() }), showToastById: () => {}, showAskToast: () => {}, showToast: () => {}, pushNotification: () => '' }));
vi.mock('../../src/lib/connectionState', () => ({ sessionHost: writable(null) }));
vi.mock('../../src/lib/objectPermissions', () => ({ isViewer: () => false }));
vi.mock('../../src/lib/levels', () => ({ currentLevel: writable({ name: 'Yard', hash: H2 }), levelItems: () => [], keptPrivate: () => false, levelSceneName: (/** @type {string} */ n) => n }));
vi.mock('../../src/lib/sceneOpenGuard', () => ({ sceneAtRisk: () => true }));
vi.mock('../../src/lib/ai/showTool.js', () => ({ busyCamera: async () => null }));
vi.mock('../../src/lib/projectManifest', () => ({ sceneEntry: () => ({ history: [H1, H2], labels: {} }) }));

const { sceneTool } = await import('../../src/lib/ai/sceneTool.js');

describe('scene restore: the question is the call\'s own', () => {
	it('owner A reads its own restore question; owner B reads no question', async () => {
		const ask = await sceneTool({ action: 'restore', version: H1.slice(0, 8) }, { by: 'Claude', owner: 'conn:a' });
		expect(ask.confirmId).toBeTruthy();
		const other = await sceneTool({ action: 'restore', version: H1.slice(0, 8), confirmId: ask.confirmId }, { by: 'Claude', owner: 'conn:b' });
		expect(other.confirmId).not.toBe(ask.confirmId);
		const mine = await sceneTool({ action: 'restore', version: H1.slice(0, 8), confirmId: ask.confirmId }, { by: 'Claude', owner: 'conn:a' });
		expect(mine.error ?? '').not.toMatch(/no question/);
		expect(mine.confirmId ?? ask.confirmId).toBe(ask.confirmId);
	});
});
