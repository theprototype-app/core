// @ts-nocheck
// An AI's own page and its ceiling of 10000 objects: what is here already is not counted twice, and only what was
// refused is dropped.
import { it, expect, vi, beforeEach } from 'vitest';
vi.mock('$app/navigation', () => ({ goto() {}, pushState() {}, replaceState() {}, beforeNavigate() {}, afterNavigate() {}, onNavigate() {} }));
vi.hoisted(() => { const s = (v) => v; s.raw = (v) => v; s.snapshot = (v) => v; globalThis.$state = s; const e = () => {}; e.root = () => () => {}; globalThis.$effect = e; globalThis.$derived = Object.assign((v) => v, { by: (f) => f() }); });
vi.mock('../../src/lib/agent/agentMode.js', async (orig) => ({ ...(await orig()), agentRequested: () => true }));
import * as THREE from 'three';
const { APPLY } = await import('../../src/lib/wire/apply.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const C = await import('../../src/lib/commandsHandler.svelte');
const conn = { peer: 'H', open: true };
const ids = (p, n) => Array.from({ length: n }, (_, i) => p + i);
const announce = (uuids) => APPLY.loading({}, conn, { type: 'loading', count: uuids.length, uuids });
const sendGroup = (uuid) => APPLY.group({}, conn, { type: 'group', name: uuid, uuid, pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] }, () => {});
let w;
/** a world that holds these already */
function world(uuids = []) {
	w = new THREE.Group();
	for (const u of uuids) { const o = new THREE.Object3D(); o.uuid = u; w.add(o); }
	objectsGroup.set(w);
}
const has = (u) => !!w.getObjectByProperty('uuid', u);
beforeEach(() => { C.dropIngestQueue(); world(); });

it('a rejoin: the same scene announced again is not counted twice', () => {
	const scene = ids('a', 5100);
	world(scene);
	announce(scene);
	expect(C.sceneTooBig()).toBe(null);
	expect(C.partOfTooBig('a7')).toBe(false);
});
it('a rejoin with more than fits: only what is new is refused, what is here still takes its changes', () => {
	const here = ids('a', 9000);
	world(here);
	announce([...here, ...ids('b', 2000)]);
	expect(C.sceneTooBig()).toMatchObject({ here: 9000, more: 2000, total: 11000, limit: 10000 });
	expect(C.partOfTooBig('a7')).toBe(false);
	expect(C.partOfTooBig('b7')).toBe(true);
});
it('a second refused arrival does not let the rest of the first in', () => {
	world(ids('a', 9500));
	announce(ids('b', 600));
	announce(ids('c', 700));
	sendGroup('b1');
	sendGroup('c1');
	expect([has('b1'), has('c1')]).toEqual([false, false]);
	expect(C.sceneTooBig()).toMatchObject({ here: 9500, more: 1300, total: 10800 });
});
it('a refused arrival that is announced again and fits now comes in, another one stays out', () => {
	world(ids('a', 9500));
	announce(ids('b', 600));
	announce(ids('c', 700));
	for (const o of w.children.slice(0, 1000)) w.remove(o);
	announce(ids('b', 600));
	sendGroup('b1');
	sendGroup('c1');
	expect([has('b1'), has('c1')]).toEqual([true, false]);
	expect(C.sceneTooBig()).toMatchObject({ more: 700 });
});
