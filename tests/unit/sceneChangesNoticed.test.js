// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Work that touches no object counts as work: a panel or an embed list makes the scene changed, a scene with only a
// menu, a note or a panel is asked about before another one opens, and a scene without a look opens without one.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });

const stored = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k),
	idbPut: async (k, v) => void stored.set(k, v),
	idbDelete: async (k) => void stored.delete(k),
	idbUpdate: async (k, fn) => (stored.set(k, fn(stored.get(k))), stored.get(k)),
	idbKeys: async () => [...stored.keys()]
}));
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));

let S, app, levels, panels, hud, post, notes, guard, sw, sessions, panel;
beforeAll(async () => {
	S = await import('../../src/stores/sceneStore');
	S.objectsGroup.set(new THREE.Group());
	app = await import('../../src/stores/appStore');
	app.peers.set({ peer: { id: 'me' }, connections: {}, openedPeers: new Map(), send() {} });
	levels = await import('../../src/lib/levels.js');
	panels = await import('../../src/lib/scenePanels.js');
	const core = await import('../../src/lib/agentPanelCore.js');
	panels.registerScenePanelCore(core); // in the app its lazy chunk does this
	panel = core.normalizeScenePanel({ id: 'p1', spec: core.STARTER_PANEL.spec }).panel;
	hud = await import('../../src/lib/hudDocs.js');
	post = await import('../../src/lib/scenePost.js');
	notes = await import('../../src/lib/annotationsHandler.js');
	sessions = await import('../../src/lib/sessions.js');
	guard = await import('../../src/lib/sceneOpenGuard.js');
	sw = await import('../../src/lib/sceneSwitch.js');
	await sw.primeSetupRefs();
}, 120000);
beforeEach(async () => {
	levels.currentLevel.set(null);
	await sessions.applySession(sessions.emptySessionPayload('x'), { backup: false, quiet: true });
	await panels.scenePanelsRestore(null);
	stored.clear();
});

const sig = (extra = {}) => levels.sceneSignature({ objects: [], hud: null, ...extra });

describe('is the scene changed', () => {
	it('a panel and an embed list count; a scene without them keeps the signature it had', () => {
		expect(sig({ scenePanels: [panel] })).not.toBe(sig());
		expect(sig({ scenePanels: [panel] })).not.toBe(sig({ scenePanels: [{ ...panel, script: 'log(1)' }] }));
		expect(sig({ embed: { events: ['open'], values: [], origins: [] } })).not.toBe(sig());
		expect(sig({ scenePanels: null, embed: null })).toBe(sig());
		expect(sig()).not.toMatch(/scenePanels|embed/);
	});

	it('opening a file and touching nothing is not a change', async () => {
		await panels.scenePanelsRestore([panel]);
		const file = structuredClone(sessions.buildSessionPayload('A', { thumbnail: false }));
		expect(file.scenePanels).toHaveLength(1);
		await panels.scenePanelsRestore(null);
		await sessions.applySession(file, { backup: false, quiet: true });
		await panels.scenePanelsRestore(file.scenePanels);
		expect(levels.sceneSignature(sessions.buildSessionPayload('A', { thumbnail: false }))).toBe(levels.sceneSignature(file));
		// a page list this device never allowed is held back here: no change either
		expect(sig({ embed: { events: ['a'], values: [], origins: ['https://example.org'] } })).toBe(sig({ embed: { events: ['a'], values: [], origins: [] } }));
	});
});

describe('is there work to lose in a scene with no name', () => {
	it('an empty scene has none', () => expect(guard.sceneAtRisk()).toBe(false));
	it('a menu', () => {
		hud.setHudDocFor('scene', { elements: [{ id: 'm', kind: 'text', text: 'Start' }] });
		expect(guard.sceneAtRisk()).toBe(true);
	});
	it('a note', () => {
		notes.annotations.set([{ id: 'n', text: 'hi', position: [0, 0, 0] }]);
		expect(guard.sceneAtRisk()).toBe(true);
	});
	it('a panel', async () => {
		await panels.scenePanelsRestore([panel]);
		expect(guard.sceneAtRisk()).toBe(true);
	});
	it('and it is backed up before another scene replaces it', async () => {
		hud.setHudDocFor('scene', { elements: [{ id: 'm', kind: 'text', text: 'Start' }] });
		expect(await sessions.requestLoadPayload({ ...sessions.emptySessionPayload('Next'), objects: [] })).toBe(true);
		expect([...stored.values()].map((p) => p?.name)).toContain('Backup before "Next"');
	});
});

describe('the look belongs to its scene', () => {
	const look = { enabled: true, effects: [{ id: 'x', kind: 'bloom', enabled: true, params: {} }] };
	it('a scene saved without a look opens without one', async () => {
		post.scenePostRestore(look);
		expect(post.scenePostSnapshot().effects).toHaveLength(1);
		await sessions.applySession({ ...sessions.emptySessionPayload('B'), post: undefined }, { backup: false, quiet: true });
		await vi.waitFor(() => expect(post.scenePostSnapshot()).toBe(null), 3000);
	});
});
