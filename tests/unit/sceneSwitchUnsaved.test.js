// @ts-nocheck
// The AI asks to open another scene while other people are here. The question can stand for a while and the scene goes on
// being edited: what is unsaved is read when the answer is applied, so an edit made meanwhile is never dropped.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';

const now = vi.hoisted(() => ({ unsaved: false, did: [], keeps: true }));
function store() {
	return { peers: writable({ openedPeers: new Set(['p2']) }), showToastById: () => {}, showAskToast: () => {}, withdrawAskToast: () => {}, showToast: () => {}, pushNotification: () => '' };
}
vi.mock('../../src/stores/appStore', store);
vi.mock('../../src/stores/appStore.js', store);
vi.mock('../../src/lib/connectionState', () => ({ sessionHost: writable(null) }));
vi.mock('../../src/lib/objectPermissions', () => ({ isViewer: () => false }));
vi.mock('../../src/lib/ai/showTool.js', () => ({ busyCamera: async () => '' }));
vi.mock('../../src/lib/sceneOpenGuard', () => ({ sceneAtRisk: () => now.unsaved }));
vi.mock('../../src/lib/explorer', () => ({ explorerFolders: writable([]), loadExplorer: async () => {}, activeFolder: writable(null) }));
vi.mock('../../src/lib/agentLogRecorder.js', () => ({ sceneSwitched: () => {} }));
vi.mock('../../src/lib/levels', () => ({
	levelItems: () => [{ id: 'b', name: 'B.tpscene', hash: 'hb', folderId: null }],
	levelSceneName: (n) => n.replace(/\.tpscene$/, ''),
	currentLevel: writable({ name: 'A', hash: 'ha' }),
	keptPrivate: () => false,
	sceneNameTaken: () => false,
	freeSceneName: (n) => n,
	newLevel: async (n) => ({ name: n + '.tpscene', hash: 'hn' }),
	publishCurrentIfChanged: async () => (now.did.push('save'), true),
	saveSceneAsLevel: async () => null,
	travelToLevel: async (hash) => (now.did.push('open ' + hash), true)
}));
vi.mock('../../src/lib/sessions', () => ({ saveSession: async (name) => (now.keeps && now.did.push('keep ' + name), now.keeps) }));
const { sceneTool } = await import('../../src/lib/ai/sceneTool.js');
const { answerNewestAsk } = await import('../../src/lib/ai/personAsk.js');

beforeEach(() => {
	Object.assign(now, { unsaved: false, did: [], keeps: true });
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60000 }); // the gap between two switches is over
});

describe.each([
	['open', { action: 'open', name: 'B' }, 'B', 'hb', 'Open'],
	['new', { action: 'new', name: 'N' }, 'N', 'hn', 'Make it']
])('scene %s with other people here', (_, args, name, hash, yes) => {
	const ctx = { by: 'Claude', owner: 'conn:a' };
	const ask = async () => {
		const question = await sceneTool(args, ctx);
		expect(question.confirmId).toBeTruthy();
		return question.confirmId;
	};

	it('an edit made before the press is kept in Sessions first, and the answer says so', async () => {
		const confirmId = await ask();
		now.unsaved = true;
		expect(answerNewestAsk(yes)).toBe(true);
		const answer = await sceneTool({ ...args, confirmId }, ctx);
		expect(now.did).toEqual(['keep Backup before "' + name + '"', 'open ' + hash]);
		expect(answer).toMatchObject({ opened: name, keptInSessions: 'Backup before "' + name + '"' });
	});

	it('and nothing is opened when it cannot be kept', async () => {
		const confirmId = await ask();
		Object.assign(now, { unsaved: true, keeps: false });
		answerNewestAsk(yes);
		const answer = await sceneTool({ ...args, confirmId }, ctx);
		expect(answer.error).toMatch(/could not be kept/);
		expect(now.did).toEqual([]);
	});

	it('nothing changed: it just opens', async () => {
		const confirmId = await ask();
		answerNewestAsk(yes);
		await sceneTool({ ...args, confirmId }, ctx);
		expect(now.did).toEqual(['open ' + hash]);
	});

	it('Save and open saves', async () => {
		now.unsaved = true;
		const confirmId = await ask();
		answerNewestAsk('Save and open');
		await sceneTool({ ...args, confirmId }, ctx);
		expect(now.did).toEqual(['save', 'open ' + hash]);
	});
});
