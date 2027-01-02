// @ts-nocheck
globalThis.$state = Object.assign((v) => v, { raw: (v) => v, snapshot: (v) => v }); globalThis.$derived = Object.assign((v) => v, { by: (f) => f() }); globalThis.$effect = Object.assign(() => {}, { root: () => () => {} });
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
const w = vi.hoisted(() => ({ asked: [], reply: null, cmds: [], offers: [] }));
vi.mock('../../src/lib/undoToast', () => ({ offerUndo: (o) => w.offers.push(o) }));
vi.mock('../../src/lib/confirmDialog', async (orig) => ({ ...(await orig()), showChoiceEx: async (o) => (w.asked.push(o), w.reply) }));
vi.mock('../../src/lib/commandsHandler.svelte', () => ({ sceneCommand: (c) => w.cmds.push(c), sendObjects: () => {}, clearSceneLocal: () => {} }));
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
await import('../../src/lib/animatedImports.js'); // the app's own load order
const et = new EventTarget(); // after the load: a window there starts the primed reads
globalThis.window ??= new Proxy(globalThis, { get: (t, k) => (['addEventListener', 'removeEventListener', 'dispatchEvent'].includes(k) ? et[k].bind(et) : t[k]) });
const T = await import('../../src/lib/sceneTemplates.js');
const S = await import('../../src/stores/sceneStore.js');
const N = await import('../../src/lib/annotationsHandler.js');
beforeEach(async () => {
	Object.assign(w, { asked: [], reply: null, cmds: [], offers: [] });
	S.objectsGroup.set(new THREE.Group());
	N.annotations.set([{ id: 'n', text: 'keep me' }]);
	const { sceneNoteCount } = await import('../../src/lib/sceneSwitch.js');
	if (sceneNoteCount) await vi.waitFor(() => expect(sceneNoteCount()).toBe(1), { timeout: 8000 });
});
describe('Clear scene and the notes', () => {
	it('a scene with only notes: they are named, and stay when the question is closed', async () => {
		await T.confirmClearScene();
		expect(w.asked[0].message).toBe('1 note will be removed for everyone in the session.');
		expect(w.cmds).toEqual([]);
	});
	it('with objects the notes are named as well', async () => {
		S.objectsGroup.set(new THREE.Group().add(new THREE.Object3D(), new THREE.Object3D()));
		await T.confirmClearScene();
		expect(w.asked[0].message).toMatch(/^2 objects and 1 note will be removed/);
	});
	it('the box unticked: the notes go, and Undo is offered', async () => {
		w.reply = { value: 'clear', checked: false };
		expect(await T.confirmClearScene()).toBe('objects');
		expect(w.cmds).toEqual(['/clear all']);
		expect(w.offers.map((o) => o.text)).toEqual([expect.stringMatching(/^1 note cleared\./)]);
	});
});
