// @ts-nocheck: the app modules around the one under test are stand-ins
// The words read out of the open scene (sessionVolumes readSceneWords) count for that scene only.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writable, get } from 'svelte/store';

const H = 'a'.repeat(64);
const w = vi.hoisted(() => ({ opening: false, text: '', reads: 0, allow: null, answered: 0, refused: 0, group: { children: [] }, clear: [], uses: [] }));

vi.mock('../../src/stores/appStore', () => ({
	peers: writable({ peer: { id: 'me' }, connections: { p1: { open: true, send: (m) => void (m?.type === 'assetmissing' && w.refused++) } } }),
	userdata: writable([]),
	waitingForApproval: writable([]),
	showToast: () => {}
}));
vi.mock('../../src/stores/sceneStore', () => ({ objectsGroup: writable(w.group) }));
vi.mock('../../src/lib/connectionState', () => ({ sessionHost: writable(null) }));
vi.mock('../../src/lib/transientObjects', () => ({ isTransient: () => false }));
vi.mock('../../src/lib/hostSave', () => ({ emptyHostRefusal: () => '' }));
vi.mock('../../src/lib/cloudHooks', () => ({ rolesInfo: writable({}), knownRoleOf: () => 'editor' }));
vi.mock('../../src/lib/shareScope', () => ({ shareScope: writable('none'), setShareScope: () => {} }));
vi.mock('../../src/lib/explorer', () => ({
	explorerItems: writable([]),
	explorerFolders: writable([]),
	addItemFromBytes: () => {},
	createFolder: () => {},
	itemByHash: (h) => ({ id: 'i', hash: h, name: 'f.bin' }),
	itemsByHash: () => []
}));
vi.mock('../../src/lib/projectManifest', () => ({ projectManifest: writable({ scenes: {} }), isScenePrivateHere: () => false, setProjectScenesProbe: () => {}, sendProjectManifest: () => {} }));
vi.mock('../../src/lib/sceneAssets', () => {
	const sceneAssets = writable([]);
	return { sceneAssets, refreshSceneAssetsNow: () => sceneAssets.set(w.uses.map((hash) => ({ hash }))) };
});
vi.mock('../../src/lib/privateHold.js', () => ({ privateOpenInFlight: () => w.opening }));
vi.mock('../../src/lib/levels', () => ({ currentLevel: writable(null), levelItems: () => [], levelSceneName: () => '' }));
vi.mock('../../src/lib/peerScenes', async () => {
	const { currentLevel } = await import('../../src/lib/levels');
	const amPrivate = () => get(currentLevel)?.private === true;
	return { amPrivate, holdsPrivate: () => amPrivate() || w.opening, peerScenes: writable({}), sameRoomOrUnknown: () => true };
});
vi.mock('../../src/lib/sdk/registries.js', () => ({ sceneClearHandlers: w.clear }));
vi.mock('../../src/lib/sceneFilesScope', () => ({ sceneFilesRoomOnly: () => false, sceneFilesScope: writable({ scope: 'session' }) }));
vi.mock('../../src/lib/sessionProjectState', () => ({ activeSessionProject: writable(null), activeProjectId: () => '', setSessionProjectRecord: () => {} }));
vi.mock('../../src/lib/sessionProjectSync', () => ({ initProjectSync: () => {} }));
vi.mock('../../src/lib/sessionProject', async () => ({
	sceneHashesNow: await import('../../src/lib/sceneAssets').then((m) => () => new Set(get(m.sceneAssets).map((e) => e.hash))),
	sessionGuestJoined: () => {},
	hostVouched: () => new Set(),
	onBeforeCaptured: () => {},
	extendBefore: () => {},
	holdUnvouched: () => [],
	releaseHeld: () => {},
	holdingRefs: () => false
}));
vi.mock('../../src/lib/sceneRefTrust', () => ({ sceneRefs: writable('all'), sceneRefsStrict: () => false, setSceneRefs: () => {}, openedFileCarried: () => null }));
vi.mock('../../src/lib/confirmDialog', () => ({ showChoice: () => {} }));
vi.mock('../../src/lib/assetShare', () => ({
	answerAssetRequest: (_from, _data, opts) => {
		w.answered++;
		w.allow = opts.allow;
	},
	answerAssetThumbRequest: () => {},
	recheckSends: () => 0,
	setPushScope: () => {},
	sendAsset: async () => {}
}));
vi.mock('../../src/lib/sessions', () => ({
	buildSessionPayload: () => {
		w.reads++;
		return { note: w.text };
	}
}));

const { currentLevel } = await import('../../src/lib/levels');
const { answerAssetAsk, currentProjection } = await import('../../src/lib/sessionVolumes.js');
const { sceneAssets } = await import('../../src/lib/sceneAssets');
const { explorerItems } = await import('../../src/lib/explorer');
const { shareScope } = await import('../../src/lib/shareScope');

const settle = () => new Promise((r) => setTimeout(r, 0));
/** a scene opens: the old one is cleared, then what stands here, then its record */
function open(text, record) {
	for (const fn of w.clear) fn();
	w.text = text;
	currentLevel.set(record);
}

describe('the words of the open scene', () => {
	let now = 1_000_000;
	beforeEach(() => {
		now += 60_000;
		vi.spyOn(Date, 'now').mockImplementation(() => now);
		Object.assign(w, { opening: false, answered: 0, refused: 0, reads: 0, allow: null });
	});

	it('a file the last scene named is not answered in the next one', async () => {
		open('uses ' + H, { name: 'A', hash: 'h1' });
		await answerAssetAsk('p1', { hash: H });
		expect(w.answered).toBe(1);
		open('nothing', { name: 'B', hash: 'h2' });
		await answerAssetAsk('p1', { hash: H });
		expect([w.answered, w.refused]).toEqual([1, 1]);
	});

	it('a running send stops with the scene that named the file, and goes on through a save', async () => {
		open('uses ' + H, { name: 'A', hash: 'h1' });
		await answerAssetAsk('p1', { hash: H });
		for (const saved of [{ name: 'A', hash: 'h1b' }, { name: 'Other name', hash: 'h1c' }, null, { name: 'First save', hash: 'h1d' }]) {
			currentLevel.set(saved);
			expect(w.allow()).toBe(true);
		}
		open('nothing', { name: 'B', hash: 'h2' });
		expect(w.allow()).toBe(false);
	});

	for (const [label, enter] of [
		['private', () => open('secret ' + H, { name: 'P', hash: 'h3', private: true })],
		['opening privately', () => ((w.opening = true), (w.text = 'secret ' + H))]
	])
		it('a running send does not read a scene that is ' + label, async () => {
			open('uses ' + H, { name: 'A', hash: 'h1' });
			await answerAssetAsk('p1', { hash: H });
			enter();
			now += 6000;
			const before = w.reads;
			expect(w.allow()).toBe(false);
			await settle();
			expect(w.reads).toBe(before);
		});

	it('a private scene read here leaves nothing behind when it is shared in place', async () => {
		open('uses ' + H, { name: 'A', hash: 'h1' });
		await answerAssetAsk('p1', { hash: H });
		open('nothing', { name: 'B', hash: 'h2' });
		// the read starts in an open scene and ends in a private one
		const asked = answerAssetAsk('p1', { hash: H });
		open('secret ' + H, { name: 'P', hash: 'h3', private: true });
		await asked;
		expect(w.answered).toBe(1);
		// Share: the record alone changes, nothing is cleared
		w.text = 'nothing';
		currentLevel.set({ name: 'P', hash: 'h3' });
		await answerAssetAsk('p1', { hash: H });
		expect(w.answered).toBe(1);
	});

	it('a running send still reads the open scene again once the words are old', async () => {
		open('uses ' + H, { name: 'A', hash: 'h1' });
		await answerAssetAsk('p1', { hash: H });
		now += 6000;
		const before = w.reads;
		expect(w.allow()).toBe(true);
		await settle();
		expect(w.reads).toBe(before + 1);
	});
});

describe('the file list of the open scene', () => {
	beforeEach(() => {
		Object.assign(w, { opening: false, answered: 0, refused: 0, text: '', uses: [] });
		explorerItems.set([{ id: 'i', hash: H, name: 'f.bin' }]);
		shareScope.set('scene');
	});

	it('is not shown while a scene is being opened privately', () => {
		open('', { name: 'A', hash: 'h1' });
		sceneAssets.set([{ hash: H }]);
		expect(currentProjection().items.length).toBe(1);
		w.opening = true;
		expect(currentProjection().items).toEqual([]);
	});

	for (const [label, next] of [
		['another scene', { name: 'B', hash: 'h2' }],
		['no scene', null]
	])
		it('is read again when a private scene is left for ' + label, async () => {
			open('', { name: 'P', hash: 'h3', private: true });
			sceneAssets.set([{ hash: H }]);
			w.uses = []; // what stands here now uses nothing; the list has not caught up
			currentLevel.set(next);
			expect(currentProjection().items).toEqual([]);
			await answerAssetAsk('p1', { hash: H });
			expect([w.answered, w.refused]).toEqual([0, 1]);
		});
});
