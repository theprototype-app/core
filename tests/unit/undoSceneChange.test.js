// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Undo stays inside the scene that is open: opening another one forgets the steps of the one before, and the Undo
// after Clear scene brings the steps back together with the scene.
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
const offers = [];
vi.mock('../../src/lib/undoToast', async (importOriginal) => ({ ...(await importOriginal()), offerUndo: (o) => void offers.push(o) }));
let reply = { value: 'clear', checked: false };
vi.mock('../../src/lib/confirmDialog', async (importOriginal) => ({ ...(await importOriginal()), showChoiceEx: async () => reply }));

let S, app, history, hud, hudSync, sessions, fmt, templates;
const box = (name) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	m.name = name;
	return m;
};
const names = () => get(S.objectsGroup).children.map((o) => o.name).sort();
const hudIds = () => (get(hud.hudDocs).scene?.elements ?? []).map((e) => e.id);
const text = (id) => ({ elements: [{ id, kind: 'text', text: id }] });
beforeAll(async () => {
	S = await import('../../src/stores/sceneStore');
	app = await import('../../src/stores/appStore');
	S.objectsGroup.set(new THREE.Group());
	history = await import('../../src/lib/history.js');
	hud = await import('../../src/lib/hudDocs.js');
	(await import('../../src/lib/hudSync.js')).startHudSync();
	sessions = await import('../../src/lib/sessions.js');
	fmt = await import('../../src/lib/sessionFormat.js');
	templates = await import('../../src/lib/sceneTemplates.js');
	app.peers.set({ peer: { id: 'me' }, connections: {}, openedPeers: new Map(), send() {} });
}, 120000);

let sceneB;
/** scene A on screen with two steps to undo (a HUD edit and a deleted box); scene B as a payload */
beforeEach(() => {
	offers.length = 0;
	const g = get(S.objectsGroup);
	g.clear();
	g.add(box('b'));
	hud.hudDocsRestore({ scene: text('hudB') }, true, false);
	sceneB = structuredClone(fmt.buildSessionPayload('B', { thumbnail: false }));
	g.clear();
	g.add(box('a1'), box('a2'));
	history.forgetHistory();
	hud.setHudDocFor('scene', text('hudA'));
	history.recordObjectPresence('delete', g.children[1]);
	g.remove(g.children[1]);
	expect(get(history.undoStack)).toHaveLength(2);
});

describe('undo and a change of scene', () => {
	it('undo after opening another scene leaves that scene alone', async () => {
		expect(await sessions.applySession(sceneB, { backup: false, quiet: true })).toBe(true);
		history.undo();
		history.undo();
		history.redo();
		expect(names()).toEqual(['b']);
		expect(hudIds()).toEqual(['hudB']);
	});

	it('steps made in the new scene undo as usual', async () => {
		await sessions.applySession(sceneB, { backup: false, quiet: true });
		const b = get(S.objectsGroup).children[0];
		history.recordObjectPresence('delete', b);
		get(S.objectsGroup).remove(b);
		history.undo();
		expect(names()).toEqual(['b']);
	});

	for (const everything of [false, true])
		it('Clear scene ' + (everything ? '(everything)' : '(objects)') + ' and its Undo: the scene and its steps are back', async () => {
			reply = { value: 'clear', checked: everything };
			expect(await templates.confirmClearScene()).toBe(everything ? 'everything' : 'objects');
			expect(names()).toEqual([]);
			expect(offers).toHaveLength(1);
			expect(await offers[0].undo()).toBe(true);
			expect(names()).toEqual(['a1']);
			expect(get(history.undoStack)).toHaveLength(2);
			history.undo();
			expect(names()).toEqual(['a1', 'a2']);
		});
});
