// @ts-nocheck: snapshots and payloads built ad hoc
// What this device keeps of a private scene (the autosave's copy, a Sessions backup, a checkpoint) comes back private: nothing
// of it is sent while it loads, and the record says private when it is on screen. The marks outlive a reload; an open that
// stops takes its sky and look with it; an AI's restore never proposes such a scene to the session.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

const disk = vi.hoisted(() => new Map());
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
vi.mock('../../src/components/menu/AgentPanels.svelte', () => ({ default: {} })); // the scene panels' core loads it
// a rune file: its clear, as the real one ends an open that stopped (privateSceneCleared)
vi.mock('../../src/lib/commandsHandler.svelte', async () => {
	const { objectsGroup } = await import('../../src/stores/sceneStore');
	const { privateSceneCleared } = await import('../../src/lib/privateHold.js');
	const { peers } = await import('../../src/stores/appStore');
	const { get } = await import('svelte/store');
	const clearSceneLocal = () => {
		get(objectsGroup)?.clear();
		privateSceneCleared();
	};
	return { clearSceneLocal, sceneCommand: (c) => c === '/clear all' && (clearSceneLocal(), get(peers)?.send({ type: 'clearscene' })), ...Object.fromEntries(['sendObjects', 'sendObject', 'createObject', 'lockRestore', 'applyClearScene', 'checkLocks', 'healObjectTo', 'noteLoadFailed', 'handleDisconnected', 'quietLeaveOnce'].map((n) => [n, () => {}])) };
});
vi.mock('../../src/lib/idb', async (orig) => ({
	...(await orig()),
	idbGet: async (k) => disk.get(k),
	idbPut: async (k, v) => void disk.set(k, structuredClone(v)),
	idbDelete: async (k) => void disk.delete(k)
}));

const { peers } = await import('../../src/stores/appStore');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const autosave = await import('../../src/lib/autosave.js');
const { currentLevel } = await import('../../src/lib/levels');
const { holdsPrivate } = await import('../../src/lib/peerScenes');
const manifest = await import('../../src/lib/projectManifest');
const env = await import('../../src/lib/environment.js');
const post = await import('../../src/lib/scenePost');
const physics = await import('../../src/lib/scenePhysics.js');
const hold = await import('../../src/lib/privateHold.js');
const sessions = await import('../../src/lib/sessions');
const { persistSession, parseSessionJson } = await import('../../src/lib/sessionFormat.js');
const explorer = await import('../../src/lib/explorer');
const { sceneTool } = await import('../../src/lib/ai/sceneTool.js');

/** @type {{type: string, held: boolean}[]} */
let sent = [];
const openSends = () => sent.filter((m) => !m.held).map((m) => m.type);
const guest = () => ({
	peer: { id: 'me' },
	openedPeers: new Set(['guest']),
	connections: { guest: { open: true } },
	// (our own row is no content: only one that names the scene counts)
	send: (m) => void ((m.type === 'atscene' && !JSON.stringify(m).includes('Vault')) || sent.push({ type: m.type, held: holdsPrivate() }))
});
const box = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());

beforeEach(() => {
	disk.clear();
	sent = [];
	objectsGroup.set(new THREE.Group());
	currentLevel.set(null);
	manifest.resetSessionScope();
	peers.set(guest());
});

const offer = (snapshot) => autosave.restoreAvailable.set({ snapshot: { objects: 0, ...snapshot } });
const gravity = { gravity: -3, changedAt: Date.now() + 5000 };

describe('Restore previous session', () => {
	it('a private scene comes back private and sends nothing', async () => {
		offer({ keptPrivate: 'Vault', physics: gravity });
		await autosave.restoreSnapshot();
		expect(get(currentLevel)).toMatchObject({ name: 'Vault', private: true, hash: '' });
		expect(get(physics.scenePhysicsState_).gravity).toBe(-3);
		expect(openSends()).toEqual([]);
		expect(manifest.isScenePrivateHere('Vault')).toBe(true);
	});
	it('what the session put here meanwhile is not mixed into it', async () => {
		get(objectsGroup).add(box());
		offer({ keptPrivate: 'Vault', physics: gravity });
		await autosave.restoreSnapshot();
		expect(get(objectsGroup).children.length).toBe(0);
		expect(openSends()).toEqual([]);
	});
	it('an ordinary scene is restored as before: sent, and not private', async () => {
		offer({ physics: gravity });
		await autosave.restoreSnapshot();
		expect(get(currentLevel)).toBe(null);
		expect(openSends()).toContain('scenephysics');
	});
});

describe('the copies this device keeps', () => {
	it('a Sessions backup of a private scene is marked; its download is not', async () => {
		currentLevel.set({ hash: 'h', name: 'Vault', private: true });
		const saved = await persistSession({ id: 's1', name: 'Backup', objects: [] });
		expect(saved.keptPrivate).toBe('Vault');
		expect(sessions.exportSession(saved)).not.toContain('keptPrivate');
	});
	it('…loaded with people here it opens private, asks nobody and sends nothing', async () => {
		const payload = sessions.emptySessionPayload('Backup');
		const applied = await sessions.requestLoadPayload({ ...payload, keptPrivate: 'Vault', physics: gravity }, { backup: false, quiet: true });
		expect(applied).toBe(true);
		expect(get(currentLevel)).toMatchObject({ name: 'Vault', private: true });
		expect(openSends()).toEqual([]);
	});
	it('…and the mark survives the store it is kept in', async () => {
		currentLevel.set({ hash: 'h', name: 'Vault', private: true });
		await persistSession({ ...sessions.emptySessionPayload('Backup'), id: 's2' });
		currentLevel.set({ hash: 'i', name: 'Hall' });
		expect(await sessions.requestLoadSession('s2')).toBe(true);
		expect(get(currentLevel)).toMatchObject({ name: 'Vault', private: true });
		expect(openSends()).toEqual([]);
	});
	it('…an ordinary one is still the proposal', async () => {
		const outcome = {};
		await sessions.requestLoadPayload(sessions.emptySessionPayload('Backup'), { backup: false, quiet: true, outcome });
		expect(outcome.proposed).toBe(true);
		expect(openSends()).toContain('sessionproposal');
	});
});

describe('a private open that stops', () => {
	it('takes the sky and the look it had set with it, before a newer load sets its own', () => {
		env.environment.set({ ...get(env.environment), preset: 'studio', changedAt: 5 });
		post.postStacks.set({});
		let live = true;
		const end = hold.beginPrivateOpen('S', () => live, sessions.keepLook());
		hold.privateSceneCleared();
		env.environmentRestore({ preset: 'night' }, false);
		post.postStacks.set({ scene: { enabled: true, effects: [{ type: 'bloom' }], changedAt: 9 } });
		live = false;
		hold.privateSceneCleared();
		expect(get(env.environment)).toMatchObject({ preset: 'studio', changedAt: 5 });
		expect(get(post.postStacks)).toEqual({});
		env.environmentRestore({ preset: 'night' }, false);
		end();
		expect(get(env.environment).preset).toBe('night');
	});
	it('superseded before its own clear it has set nothing: the newer load keeps its sky', () => {
		const end = hold.beginPrivateOpen('S', () => false, sessions.keepLook());
		env.environmentRestore({ preset: 'night' }, false);
		end();
		expect(get(env.environment).preset).toBe('night');
		expect(hold.privateOpenInFlight()).toBe(false);
	});
	it('over another that stopped: what was there before the first comes back', () => {
		env.environment.set({ ...get(env.environment), preset: 'studio', changedAt: 5 });
		let a = true;
		const endA = hold.beginPrivateOpen('A', () => a, sessions.keepLook());
		hold.privateSceneCleared();
		env.environmentRestore({ preset: 'night' }, false);
		a = false;
		endA();
		let b = true;
		const endB = hold.beginPrivateOpen('B', () => b, sessions.keepLook());
		hold.privateSceneCleared();
		env.environmentRestore({ preset: 'dawn' }, false);
		b = false;
		hold.privateSceneCleared();
		endB();
		expect(get(env.environment)).toMatchObject({ preset: 'studio', changedAt: 5 });
	});
	it('superseded by a load that is then declined: no mark stays, and the people here are asked for their scene', async () => {
		const { claimLoad, endLoad, isLive, beginLoad } = await import('../../src/lib/sceneLoader');
		const { openKeptPrivate } = await import('../../src/lib/levels');
		const asked = [];
		peers.set({ ...guest(), requestFullState: (c) => asked.push(c) });
		const job = beginLoad('kept', 0, { phase: 'reading' });
		let claim;
		const done = await openKeptPrivate('Vault', () => isLive(job), async () => {
			hold.privateSceneCleared();
			claim = claimLoad('other');
			return null;
		});
		expect(done).toBe(null);
		expect(hold.privateOpenInFlight()).toBe(true);
		endLoad(claim);
		await vi.waitFor(() => expect(asked.length).toBe(1));
		expect(hold.privateOpenInFlight()).toBe(false);
		expect(get(currentLevel)).toBe(null);
	});
	for (const applies of [false, true])
		it('superseded by a load that ' + (applies ? 'replaces the scene: nobody is asked' : 'is then declined, its Cancel clearing the scene: the people here are asked'), async () => {
			const { claimLoad, endLoad, isLive, beginLoad, onCancel } = await import('../../src/lib/sceneLoader');
			const { openKeptPrivate } = await import('../../src/lib/levels');
			const asked = [];
			peers.set({ ...guest(), requestFullState: (c) => asked.push(c) });
			const job = beginLoad('kept', 0, { phase: 'objects' });
			let claim;
			await openKeptPrivate('Vault', () => isLive(job), async () => {
				hold.privateSceneCleared();
				onCancel(() => hold.privateSceneCleared()); // as sessionApply's: its clear ends the mark
				claim = claimLoad('other');
				return null;
			});
			if (applies) {
				claim.orphaned = [];
				hold.privateSceneCleared();
			}
			endLoad(claim);
			await new Promise((r) => setTimeout(r, 50));
			expect(asked.length).toBe(applies ? 0 : 1);
			expect(hold.privateOpenInFlight()).toBe(false);
		});
	it('stopped before its clear, with a scene still here: nobody is asked', async () => {
		const { openKeptPrivate } = await import('../../src/lib/levels');
		const asked = [];
		peers.set({ ...guest(), requestFullState: (c) => asked.push(c) });
		get(objectsGroup).add(box());
		await openKeptPrivate('Vault', () => false, async () => null);
		await new Promise((r) => setTimeout(r, 50));
		expect(asked).toEqual([]);
		expect(get(objectsGroup).children.length).toBe(1);
	});
	it('one that opened keeps them', () => {
		let undone = 0;
		const end = hold.beginPrivateOpen('S', () => true, () => undone++);
		hold.privateSceneCleared();
		end(true);
		hold.privateSceneCleared();
		expect(undone).toBe(0);
	});
});

describe("an AI's restore of a version", () => {
	const versions = () => {
		explorer.explorerItems.set([{ id: 'v', name: 'Vault.tpscene', kind: 'scene', hash: 'b'.repeat(32), folderId: null }]);
		manifest.projectManifest.set({ ...get(manifest.projectManifest), scenes: { Vault: { history: ['a'.repeat(32), 'b'.repeat(32)], at: 1 } } });
	};
	const restore = () => sceneTool({ action: 'restore', name: 'Vault', version: 'a'.repeat(12) }, { by: 'An AI' });
	it('of a scene kept private is refused while the session is in another one', async () => {
		versions();
		manifest.setScenePrivateHere('Vault', true);
		currentLevel.set({ hash: 'c'.repeat(32), name: 'Hall' });
		expect(await restore()).toMatchObject({ refused: true, error: expect.stringContaining('kept private') });
	});
	it('of an ordinary scene still asks', async () => {
		versions();
		currentLevel.set({ hash: 'c'.repeat(32), name: 'Hall' });
		expect(JSON.stringify(await restore())).not.toContain('kept private');
	});
});

describe('a scene open privately', () => {
	const doc = () => ({ ...get(manifest.projectManifest), scenes: { Vault: { history: ['h'], at: 1 }, Hall: { history: ['i'], at: 1 } } });
	it('stays out of the project the session is sent, through a moment with nobody here', () => {
		manifest.setScenePrivateHere('Vault', true);
		currentLevel.set({ hash: 'h', name: 'Vault', private: true });
		manifest.resetSessionScope();
		expect(Object.keys(manifest.outboundManifest(doc()).scenes)).toEqual(['Hall']);
		currentLevel.set({ hash: 'i', name: 'Hall' });
		expect(manifest.isScenePrivateHere('Vault')).toBe(true);
	});
	it('is not what a file says it is', () => {
		const file = JSON.stringify({ ...sessions.emptySessionPayload('F'), keptPrivate: 'Main' });
		expect(parseSessionJson(file).keptPrivate).toBe(undefined);
	});
});

/** A scene with something of every kind that a load tells the others about @param {string} name */
const fullScene = (name) => {
	const [a, b] = [box(), box()];
	const at = Date.now() + 5000;
	return {
		...sessions.emptySessionPayload(name),
		count: 2,
		objects: [a, b].map((o) => ((o.name = 'Secret'), o.toJSON())),
		animations: { [a.uuid]: { clips: { c1: { name: 'Secret', duration: 1, tracks: [] } }, changedAt: at } },
		graphs: { scene: { nodes: [{ id: 'n1', type: 'spin', position: { x: 0, y: 0 }, data: { type: 'spin' } }], edges: [] } },
		shaderGraphs: { s1: { id: 's1', name: 'Secret', nodes: [], edges: [], changedAt: at } },
		annotations: [{ id: 'a1', text: 'Secret', position: [0, 0, 0] }],
		joints: [{ id: 'j1', type: 'fixed', a: a.uuid, b: b.uuid }],
		chat: [{ id: 'c1', name: 'me', text: 'Secret', at }],
		environment: { preset: 'night', changedAt: at },
		post: { scene: { enabled: true, effects: [{ type: 'bloom' }], changedAt: at } },
		physics: { ...gravity },
		music: { url: 'https://example.test/secret.mp3', playing: true, changedAt: at },
		transport: { bpm: 90, playing: true, changedAt: at },
		patch: { cables: [{ id: 'p1', from: { uuid: a.uuid, port: 'out' }, to: { uuid: b.uuid, port: 'in' } }], changedAt: at },
		hud: { scene: { screens: [{ id: 'main', name: 'Secret' }], changedAt: at } },
		sequences: { q1: { id: 'q1', name: 'Secret', tracks: [], duration: 1, changedAt: at } },
		scenePanels: [{ id: 'w1', spec: { title: 'Secret', controls: [{ type: 'button', id: 'b', label: 'Go' }] } }],
		chats: [{ id: 'chat-secret-1', title: 'Secret', messages: [] }],
		game: { state: 'playing', vars: { secret: 1 }, changedAt: at },
		seed: 12345
	};
};
/** a session with somebody in it that writes down EVERY call, also what the holding back behind it would stop */
const watched = async () => {
	for (const [file, start] of [['hudSync', 'startHudSync'], ['gameSync', 'startGameSync'], ['shaderSync', 'startShaderSync'], ['sequenceSync', 'startSequenceSync']]) (await import('../../src/lib/' + file + '.js'))[start]();
	/** @type {string[]} */
	const calls = [];
	const down = { open: true, send: (/** @type {any} */ m) => void calls.push('direct:' + m?.type) };
	const real = guest();
	const peer = new Proxy({ ...real, connections: { guest: down } }, {
		get: (o, k) => (k in o && k !== 'send' ? o[k] : typeof k === 'string' && /^(send|broadcast|request|stream)/.test(k) ? (/** @type {any} */ m) => void ((m?.type === 'atscene' && !JSON.stringify(m).includes('Vault') && !JSON.stringify(m).includes('Secret')) || calls.push(typeof m?.type === 'string' ? m.type : k)) : o[k])
	});
	peers.set(/** @type {any} */ (peer));
	return calls;
};

describe('a whole private scene opened with people here', () => {
	const later = () => new Promise((r) => setTimeout(r, 400));
	it('the control: the same scene, not private, does tell them', async () => {
		const calls = await watched();
		await sessions.applySession(fullScene('Hall'), { backup: false, quiet: true });
		await later();
		const kinds = 'clearscene environment scenepost object animations seed nodes scenephysics music soundedits transport patch hud seq scenepanels tpchat game jointcreate'.split(' ');
		expect(kinds.filter((k) => !calls.includes(k))).toEqual([]);
	});
	it('nothing of it is even handed to the session, and it is on screen here', async () => {
		const calls = await watched();
		const applied = await sessions.requestLoadPayload({ ...fullScene('Backup'), keptPrivate: 'Vault' }, { backup: false, quiet: true });
		await later();
		expect(applied).toBe(true);
		expect(get(objectsGroup).children.length).toBe(2);
		expect(get(currentLevel)).toMatchObject({ name: 'Vault', private: true });
		expect(calls).toEqual([]);
	});
});

describe('the marks of private scenes', () => {
	const boot = async (store) => {
		const on = {};
		vi.stubGlobal('sessionStorage', { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v), removeItem: (k) => delete store[k] });
		vi.stubGlobal('window', { addEventListener: (t, fn) => (on[t] = fn) });
		vi.resetModules();
		const m = await import('../../src/lib/projectManifest');
		vi.unstubAllGlobals();
		return { m, leave: () => (vi.stubGlobal('sessionStorage', { setItem: (k, v) => (store[k] = v), removeItem: (k) => delete store[k] }), on.pagehide?.(), vi.unstubAllGlobals()) };
	};
	it('outlive a reload, so the session is not told the name when its people link again', async () => {
		const store = {};
		const a = await boot(store);
		a.m.setScenePrivateHere('Vault', true);
		a.leave();
		const b = await boot(store);
		expect(b.m.isScenePrivateHere('Vault')).toBe(true);
		const doc = { ...get(b.m.projectManifest), scenes: { Vault: { history: ['h'], at: 1 }, Hall: { history: ['i'], at: 1 } } };
		expect(Object.keys(b.m.outboundManifest(doc).scenes)).toEqual(['Hall']);
	});
	it('…but not one long after, nor a mark that was taken off', async () => {
		const store = { 'tp:privatescenes': JSON.stringify({ at: Date.now() - 3600_000, names: ['Vault'] }) };
		const a = await boot(store);
		expect(a.m.isScenePrivateHere('Vault')).toBe(false);
		a.m.setScenePrivateHere('Vault', true);
		a.m.setScenePrivateHere('Vault', false);
		a.leave();
		expect(store).toEqual({});
	});
});
