// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// ONE ANSWER to "does this scene hold anything somebody made" (format/sceneFields.js column `work`), and everybody who
// used to count objects asks it: the crash copy, a checkpoint restore, the question before a load, joining a host.
import { it, expect, vi, beforeAll, beforeEach, describe } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
globalThis.self ??= globalThis;
globalThis.indexedDB ??= {};
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));
const stored = new Map();
const failOnce = new Set();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => {
		if (failOnce.delete(k)) throw new Error('idb read timed out');
		return structuredClone(stored.get(k));
	},
	idbPut: async (k, v) => void stored.set(k, structuredClone(v)),
	idbDelete: async (k) => void stored.delete(k),
	idbUpdate: async (k, fn) => {
		const v = fn(structuredClone(stored.get(k)));
		if (v !== undefined) stored.set(k, structuredClone(v));
		return stored.get(k);
	},
	idbKeys: async () => [...stored.keys()]
}));
import { SCENE_FIELDS, workKeysOf } from '../../src/lib/format/sceneFields.js';

const L = {};
beforeAll(async () => {
	L.scene = await import('../../src/stores/sceneStore');
	L.scene.objectsGroup.set(new THREE.Group());
	L.app = await import('../../src/stores/appStore');
	for (const [name, file] of Object.entries({
		sessions: 'sessions', format: 'sessionFormat', capture: 'sceneCapture', checkpoints: 'checkpoints', autosave: 'autosave', hud: 'hudDocs', notes: 'annotationsHandler',
		panels: 'scenePanels', panelCore: 'agentPanelCore', post: 'scenePost', env: 'environment', phys: 'scenePhysics', music: 'sceneMusic', embed: 'embedHook', clock: 'musicClock',
		game: 'gameState', seq: 'sequences', shader: 'shaderGraph', handshake: 'sessionHandshake'
	}))
		L[name] = await import(`../../src/lib/${file}.js`);
	L.chats = await import('../../src/lib/chat/tpchatStore.js');
	L.flow = await import('../../src/stores/flowStore');
	L.panels.registerScenePanelCore(L.panelCore); // in the app its lazy chunk does this
}, 120000);

const panel = () => L.panelCore.normalizeScenePanel({ id: 'p1', spec: L.panelCore.STARTER_PANEL.spec }).panel;
const menu = () => L.hud.setHudDocFor('scene', { elements: [{ id: 'm', kind: 'text', text: 'my long menu' }] });
const box = () => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	m.name = 'box';
	return m;
};
const node = { id: 'n', type: 'number', position: { x: 0, y: 0 }, data: { type: 'number' } };
const kept = (text) => [...stored].filter(([, v]) => JSON.stringify(v ?? null).includes(text)).map(([k]) => k);

/** how a person makes each kind of work, through the store that owns it */
const MAKE = {
	objects: () => get(L.scene.objectsGroup).add(box()),
	graphs: () => L.flow.restoreGraphs({ scene: { nodes: [node], edges: [] } }),
	shaderGraphs: () => L.shader.setShaderGraphFor(L.shader.SCENE_GRAPH_KEY ?? 'scene', { nodes: [{ id: 'o', type: 'output', position: { x: 0, y: 0 }, data: {} }], edges: [] }, { silent: true }),
	annotations: () => L.notes.annotations.set([{ id: 'n', text: 'hi', position: [0, 0, 0] }]),
	post: () => L.post.scenePostRestore({ enabled: true, effects: [{ id: 'x', kind: 'bloom', enabled: true, params: {} }] }),
	environment: () => L.env.environmentRestore({ preset: 'sunset', exposure: 1 }),
	physics: () => L.phys.scenePhysicsRestore({ gravity: 1.6 }),
	music: () => L.music.musicRestore({ hash: 'h', name: 'song', playing: false }),
	embed: () => L.embed.embedRestore({ events: ['open'], values: [], origins: [] }),
	transport: () => L.clock.transportRestore({ bpm: 90 }),
	hud: menu,
	game: () => L.game.gameStateRestore({ state: 'playing', round: 2 }),
	sequences: () => L.seq.sequencesRestore({ s: { id: 's', name: 'Intro' } }),
	scenePanels: () => L.panels.scenePanelsRestore([panel()]),
	chats: () => L.chats.chatsRestore([{ id: 'c', title: 'Plan', createdAt: 1, messages: [{ id: 'a', role: 'user', text: 'hi' }] }], null),
	chatRefs: () => L.chats.chatsRestore(null, [{ key: 'k', hash: 'abc', name: 'pic', mime: 'image/png' }])
};
/** listed as work, and never there without an object or in a scene made today */
const NOT_MADE_ALONE = { animated: 'an object', nodeDefs: 'read from older files', nodes: 'read from older files', edges: 'read from older files' };

const reset = async () => {
	L.app.peers.set({ peer: { id: 'me' }, connections: {}, openedPeers: new Map(), send() {} });
	L.scene.objectsGroup.set(new THREE.Group());
	await L.sessions.applySession(L.sessions.emptySessionPayload('x'), { backup: false, quiet: true });
	await L.panels.scenePanelsRestore(null);
	L.notes.annotations.set([]);
	L.shader.shaderGraphs.set({});
	L.embed.embedRestore(null);
	stored.clear();
};
beforeEach(reset);

describe('the table answers for every field', () => {
	it('each row says it is work, or says in words why not', () => {
		for (const row of SCENE_FIELDS) expect(row.work === true || (typeof row.work === 'string' && row.work.length > 5), row.key).toBe(true);
	});
	it('each field that is work can be made below, or says why it cannot', () => {
		// a new kind of content lands here: add how a person makes it, and the test after this one proves it counts
		const work = SCENE_FIELDS.filter((r) => r.work === true).map((r) => r.key);
		expect([...Object.keys(MAKE), ...Object.keys(NOT_MADE_ALONE)].sort()).toEqual([...work].sort());
	});
	it('an empty scene, as it is started and as it is saved, holds none', () => {
		expect(L.format.sceneHasWork()).toBe(false);
		expect(L.capture.holdsAnyWork(L.sessions.buildSessionPayload('x', { thumbnail: false }))).toBe(false);
		expect(workKeysOf({ graphs: { scene: { nodes: [], edges: [] } }, objects: [], hud: null, name: 'x', modules: [{ id: 'm' }] })).toEqual([]);
	});
	for (const key of Object.keys(MAKE))
		it('only ' + key + ': the scene holds work, on screen and in its save', async () => {
			await MAKE[key]();
			expect(L.format.sceneHasWork()).toBe(true);
			expect(L.capture.holdsAnyWork(L.sessions.buildSessionPayload('x', { thumbnail: false }))).toBe(true);
		});
});

describe('who asks', () => {
	it('the crash copy: a scene with only a menu has one, and it is offered', async () => {
		L.autosave.autosaveEnabled.set(true);
		menu();
		await L.autosave.saveNow();
		expect(kept('my long menu')).toContain('latest');
		expect(L.autosave.holdsWork(stored.get('latest'))).toBe(true);
	});
	it('the crash copy: an empty scene never replaces it', async () => {
		stored.set('latest', { ts: 1, objects: 3, scene: { asset: {} } });
		await L.autosave.saveNow();
		expect(stored.get('latest').objects).toBe(3);
	});
	it('a checkpoint restore keeps the scene it replaces when that is only a menu', async () => {
		get(L.scene.objectsGroup).add(box());
		const row = await L.checkpoints.saveCheckpoint({ name: 'one', quiet: true });
		L.scene.objectsGroup.set(new THREE.Group());
		menu();
		expect(await L.checkpoints.restoreCheckpoint(row.id)).toBe('applied');
		expect(kept('my long menu').some((k) => k.startsWith('checkpoint:'))).toBe(true);
	});
	it('a checkpoint restore keeps panel work made since the last checkpoint', async () => {
		get(L.scene.objectsGroup).add(box());
		await L.checkpoints.saveCheckpoint({ name: 'one', quiet: true });
		await L.panels.scenePanelsRestore([panel()]);
		const copy = await L.checkpoints.saveCheckpoint({ name: 'Before restoring', auto: true, quiet: true, backup: true });
		expect(copy.name).toBe('Before restoring');
		expect(stored.get('checkpoint:' + copy.id).scenePanels).toHaveLength(1);
	});
	it('joining a host with only a menu keeps it in Sessions, once', async () => {
		menu();
		for (const kind of ['objects', 'nodes', 'objects']) L.handshake.deferUntilShareChoice(kind, 'host', { otherCount: 4, fromHost: true });
		await new Promise((r) => setTimeout(r, 50));
		expect(kept('my long menu').filter((k) => k.startsWith('session:'))).toHaveLength(1);
	});
});
