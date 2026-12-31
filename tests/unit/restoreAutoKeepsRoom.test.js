// @ts-nocheck: page stubs built ad hoc
// The automatic restore (the "restore on load" setting) takes the same path as the Restore button: inside a linked
// session the animation keys the session holds stay, and only what the draft has newer goes back.
// Counterfactual: red on the base tree (the draft's store replaced the session's).
// IndexedDB is mocked (none under node); the page is stubbed just enough for startAutosave.
import { expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import * as THREE from 'three';

const stored = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k),
	idbPut: async (k, v) => {
		stored.set(k, v);
	},
	idbDelete: async (k) => {
		stored.delete(k);
	},
	idbKeys: async () => [...stored.keys()]
}));
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));

const { peers } = await import('../../src/stores/appStore');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const clips = await import('../../src/lib/animationPreview.js');
const autosave = await import('../../src/lib/autosave.js');
const physics = await import('../../src/lib/scenePhysics.js');

const OLD = Date.now() - 60000;
const NEW = Date.now() - 5000;
const set = (name, at) => ({ clips: { c: { name, tracks: [], duration: 2 } }, active: 'c', changedAt: at });
const nameOf = (uuid) => get(clips.animations)[uuid]?.clips.c.name;

it('the automatic restore, linked: session keys stay, the draft adds what it has newer', async () => {
	const sent = [];
	// (a gravity of its own makes the copy one that holds work: keys alone are not offered)
	stored.set('latest', { ts: Date.now() - 30000, objects: 0, physics: { ...physics.scenePhysicsSnapshot(), gravity: -2, changedAt: OLD }, animations: { both: set('draft', OLD), draftOnly: set('mine', OLD) } });
	clips.animations.set({ both: set('session', NEW), sessionOnly: set('made meanwhile', NEW) });
	peers.set({ openedPeers: new Set(['guest']), connections: { guest: { open: true } }, send: (m) => sent.push(m) });
	autosave.autoRestoreEnabled.set(true);
	const group = new THREE.Group();
	new THREE.Scene().add(group);
	objectsGroup.set(group);
	// premise: nothing is asked, the restore runs by itself
	let asked = false;
	const off = autosave.restoreAvailable.subscribe((offer) => (asked ||= !!offer));
	vi.stubGlobal('window', { addEventListener() {}, removeEventListener() {} });
	vi.stubGlobal('document', { addEventListener() {}, visibilityState: 'visible' });
	try {
		autosave.startAutosave();
		await autosave.restoreSettled();
	} finally {
		vi.unstubAllGlobals();
		off();
	}
	expect(asked).toBe(false);
	expect(nameOf('draftOnly')).toBe('mine'); // premise: the restore ran
	expect(nameOf('both')).toBe('session');
	expect(nameOf('sessionOnly')).toBe('made meanwhile');
	expect(Object.keys(Object.assign({}, ...sent.filter((m) => m.type === 'animations').map((m) => m.sets)))).toEqual(['draftOnly']);
});
