// @ts-nocheck
// Card 2101: the pause between two AI saves says what is true. Only a real save starts the 5 s pause ("a save just
// ran"); a failed one starts 1 s and its reason is told again; a save still running has its own words.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';

const S = vi.hoisted(() => ({ asked: 0, viewer: false, host: null, volumes: null, answer: null }));
function store() {
	return { peers: writable({ openedPeers: new Set() }), showToastById: () => {}, showAskToast: () => {}, withdrawAskToast: () => {}, showToast: () => {}, pushNotification: () => '' };
}
const answer = () => (S.asked++, S.answer());
vi.mock('../../src/stores/appStore', store);
vi.mock('../../src/stores/appStore.js', store);
vi.mock('../../src/lib/connectionState', () => ({ sessionHost: (S.host = writable(null)) }));
vi.mock('../../src/lib/objectPermissions', () => ({ isViewer: () => S.viewer }));
vi.mock('../../src/lib/explorer', () => ({ explorerFolders: writable([]), loadExplorer: async () => {}, activeFolder: writable(null) }));
vi.mock('../../src/lib/agentLogRecorder.js', () => ({ sceneSwitched: () => {} }));
vi.mock('../../src/lib/hostSave', () => ({ saveSceneOnHost: answer }));
vi.mock('../../src/lib/sessionVolumes', () => ({ sessionVolumes: (S.volumes = writable([])), saveOnHost: answer }));
vi.mock('../../src/lib/export/publishCheckData.js', () => ({ publishCheckData: async () => ({ rows: [] }) }));
const { sceneTool } = await import('../../src/lib/ai/sceneTool.js');
await import('../../src/lib/sessionVolumes'); // its store exists before the first test fills it

const save = () => sceneTool({ action: 'save', name: 'A' }, { by: 'Claude', owner: 'conn:a' });
const later = (ms) => vi.setSystemTime(Date.now() + ms);
const saved = async () => ({ ok: true, name: 'A', file: 'A.tpscene' });
const refused = async () => ({ ok: false, error: 'a different scene is already called "A": pick another name' });

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60000 }); // every pause of the test before is over
	Object.assign(S, { asked: 0, viewer: false, answer: saved });
	S.host.set(null);
	S.volumes.set([]);
});

describe('scene save: the pause between two saves', () => {
	it('after a real save: 5 s, "a save just ran"', async () => {
		expect(await save()).toMatchObject({ saved: true });
		later(4900);
		expect((await save()).error).toBe('a save just ran: wait a few seconds before saving again');
		expect(S.asked).toBe(1);
		later(200);
		expect(await save()).toMatchObject({ saved: true });
	});

	it('after a refused save: the reason and the wait, never "a save just ran", and it goes through after 1 s', async () => {
		S.answer = refused;
		expect((await save()).error).toMatch(/already called/);
		S.answer = saved;
		later(500);
		const { error } = await save();
		expect(error).toMatch(/^the last save failed: a different scene is already called "A": pick another name\. Try again in 1 second$/);
		expect(S.asked).toBe(1);
		later(600);
		expect(await save()).toMatchObject({ saved: true });
		// and that real save starts the long pause again
		later(1100);
		expect((await save()).error).toMatch(/^a save just ran/);
	});

	it('tries inside the short pause do not make it longer', async () => {
		S.answer = refused;
		await save();
		S.answer = saved;
		for (let i = 0; i < 3; i++) (later(300), await save());
		expect(S.asked).toBe(1);
		later(150);
		expect(await save()).toMatchObject({ saved: true });
	});

	it('a save that throws counts as failed', async () => {
		S.answer = async () => {
			throw new Error('disk full');
		};
		await expect(save()).rejects.toThrow('disk full');
		S.answer = saved;
		expect((await save()).error).toMatch(/^the last save failed: disk full\. Try again/);
		later(1100);
		expect(await save()).toMatchObject({ saved: true });
	});

	it('while one runs, however long: "a save is still running", one at a time', async () => {
		let end;
		S.answer = () => new Promise((r) => (end = r));
		const first = save();
		await vi.waitFor(() => expect(end).toBeTruthy());
		later(30000);
		expect((await save()).error).toMatch(/^a save is still running/);
		expect(S.asked).toBe(1);
		end({ ok: true, name: 'A' });
		expect(await first).toMatchObject({ saved: true });
		// the pause counts from the END of the save
		later(4000);
		expect((await save()).error).toMatch(/^a save just ran/);
	}, 5000);

	it('a guest: no offer from the host yet, then a refusal by the host, then saved', async () => {
		S.host.set('h1');
		expect((await save()).error).toMatch(/does not offer saving on it yet/);
		expect((await save()).error).toMatch(/^the last save failed: the host does not offer saving on it yet.*Try again in 1 second$/);
		later(1100);
		S.volumes.set([{ id: 'v', peerId: 'h1' }]);
		S.answer = async () => ({ ok: false, error: "the host's scene is private" });
		expect((await save()).error).toBe("the host's scene is private");
		expect((await save()).error).toMatch(/^the last save failed: the host's scene is private\. Try/);
		expect(S.asked).toBe(1);
		later(1100);
		S.answer = saved;
		expect(await save()).toMatchObject({ saved: true, onHost: true });
	});

	it('a viewer is refused before anything, and starts no pause', async () => {
		S.viewer = true;
		expect(await save()).toMatchObject({ refused: true, role: 'viewer' });
		S.viewer = false;
		expect(await save()).toMatchObject({ saved: true });
	});
});
