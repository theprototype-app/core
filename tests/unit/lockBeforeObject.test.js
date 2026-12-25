// @ts-nocheck
// A peer selects what it just added while our copy is still being read: its old lock goes, the new one holds.
import { it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
globalThis.$state = (v) => v;
const h = vi.hoisted(() => ({ selected: [] }));
vi.mock('../../src/lib/objectActions', () => ({ selectObject: (u) => h.selected.push(u), applySelectionSet: () => {}, deselectObject: () => {} }));
const lc = await import('../../src/lib/lockControl.js');
const app = await import('../../src/stores/appStore.js');
const sc = await import('../../src/stores/sceneStore.js');
const LH = await import('../../src/lib/lockHeld.js');
let sent;
const obj = (u) => { const o = new THREE.Object3D(); o.uuid = u; return o; };
beforeEach(() => {
	sent = []; h.selected.length = 0;
	const g = new THREE.Group(); g.add(obj('box')); sc.objectsGroup.set(g);
	sc.lockedObjects.set([]); LH.myLocks.set(new Map());
	app.peers.set({ peer: { id: 'b' }, connections: {}, send: (m) => sent.push(m) });
});
it('control: a lock set of an object that is here replaces the old one', () => {
	get(sc.objectsGroup).add(obj('model'));
	lc.applyRemoteLock({ uuid: 'box', uuids: ['box'], ats: [Date.now()] }, 'a');
	lc.applyRemoteLock({ uuid: 'model', uuids: ['model'], ats: [Date.now()] }, 'a');
	expect(get(sc.lockedObjects).map((l) => l[1])).toEqual(['model']);
});
it('lock for an object still being parsed: the old lock is let go', () => {
	lc.applyRemoteLock({ uuid: 'box', uuids: ['box'], ats: [Date.now()] }, 'a');
	lc.applyRemoteLock({ uuid: 'model', uuids: ['model'], ats: [Date.now()] }, 'a'); // import: object message still parsing
	get(sc.objectsGroup).add(obj('model')); // lands
	lc.applyUnlock({ uuid: 'model' }, 'a'); // a deselects
	expect(get(sc.lockedObjects)).toEqual([]);
});
it('the new object is known as held by the sender', () => {
	lc.applyRemoteLock({ uuid: 'model', uuids: ['model'], ats: [Date.now()] }, 'a');
	get(sc.objectsGroup).add(obj('model'));
	expect(LH.heldByOther('model')).toBe(true);
});
