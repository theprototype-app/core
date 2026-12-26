// @ts-nocheck
// The lock of a deleted object goes; an object that is replaced under its own id keeps it.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
globalThis.self ??= globalThis;
globalThis.$state = (v) => v;
globalThis.$state.raw = (v) => v;
globalThis.$derived = (v) => v;
globalThis.$derived.by = (f) => f();
globalThis.$effect = () => {};
globalThis.$effect.root = (f) => f();
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));
const sc = await import('../../src/stores/sceneStore');
const app = await import('../../src/stores/appStore');
const cmd = await import('../../src/lib/commandsHandler.svelte.js');
const acts = await import('../../src/lib/objectActions');
const hist = await import('../../src/lib/history');
const LH = await import('../../src/lib/lockHeld');
const { rowsOfLiving, GONE_GRACE_MS, stillArriving } = await import('../../src/lib/lockDeleted');
const { shareObject, moveToLocalObjects, markLocalOnly, draftUuids } = await import('../../src/lib/objectPermissions');

let group, sent;
const box = (uuid) => { const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); m.uuid = uuid; return m; };
const ids = (rows) => rows.map((r) => r[1]).sort();
const table = () => ids(get(sc.lockedObjects));
const newcomer = () => ids(rowsOfLiving([...get(sc.lockedObjects), ...LH.myLockRows()]));
const later = () => vi.advanceTimersByTimeAsync(GONE_GRACE_MS * 2 + 200);
let run = 0;
let U;
beforeEach(() => {
	vi.useFakeTimers();
	run++;
	U = (n) => `${n}-${run}`;
	group = new THREE.Group();
	sent = [];
	const g = new THREE.Group();
	g.uuid = U('group');
	g.add(box(U('kid')));
	group.add(box(U('a')), box(U('b')), g);
	sc.objectsGroup.set(group);
	app.peers.set({ peer: { id: 'me' }, connections: {}, send: (m) => sent.push(m) });
	LH.myLocks.set(new Map());
	sc.lockedObjects.set([['p', U('a'), 1], ['p', U('kid'), 1], ['q', U('b'), 1]]);
	hist.undoStack.set([]);
});
afterEach(async () => {
	await later(); // the module's own timer ends with the test
	vi.useRealTimers();
});

it('a peer deletes: a newcomer never hears of it, then the row goes', async () => {
	await cmd.deleteObject(U('a'));
	expect(newcomer()).toEqual([U('b'), U('kid')]);
	await later();
	expect(table()).toEqual([U('b'), U('kid')]);
});
it('a deleted group takes the locks of what was inside', async () => {
	await cmd.deleteObject(U('group'));
	expect(newcomer()).toEqual([U('a'), U('b')]);
	await later();
	expect(table()).toEqual([U('a'), U('b')]);
});
it('a claim that comes after the deletion is not handed on either', async () => {
	await cmd.deleteObject(U('a'));
	await later();
	sc.lockedObjects.update((rows) => [...rows, ['p', U('a'), 2]]);
	expect(newcomer()).toEqual([U('b'), U('kid')]);
});
it('a lock of an object that is only not here yet is handed on', () => {
	sc.lockedObjects.update((rows) => [...rows, ['p', U('soon'), 2]]);
	expect(newcomer()).toContain(U('soon'));
});
it('Clear leaves none, a late claim included', async () => {
	cmd.clearSceneLocal({ shared: true });
	expect(table()).toEqual([]);
	sc.lockedObjects.set([['p', U('kid'), 3]]);
	expect(newcomer()).toEqual([]);
});
it('back in a scene that was left a moment ago: the lock told meanwhile stays', async () => {
	const back = box(U('a'));
	cmd.clearSceneLocal();
	await vi.advanceTimersByTimeAsync(GONE_GRACE_MS - 500);
	sc.lockedObjects.set([['p', U('a'), 9]]); // the holder tells it again, the scene is still being read
	await later();
	group.add(back);
	expect(table()).toEqual([U('a')]);
	expect(newcomer()).toEqual([U('a')]);
});
it('a copy of a draft is a draft at once: the gate knows it before its lock is sent', () => {
	const draft = box(U('draft'));
	group.add(draft);
	markLocalOnly(draft);
	draftUuids(); // the list is fresh when the copy is made
	const seen = [];
	app.peers.set({ peer: { id: 'me' }, connections: {}, send: (m) => seen.push([m.type, draftUuids().has(m.uuid), m.uuid === draft.uuid]) });
	acts.duplicateObject(draft.uuid);
	expect(seen.find((m) => m[0] === 'lock')).toEqual(['lock', true, false]);
});
it('a replace (the same id deleted and added) keeps the hold', async () => {
	await cmd.deleteObject(U('a'));
	group.add(box(U('a')));
	expect(newcomer()).toContain(U('a'));
	await later();
	expect(table()).toContain(U('a'));
});
it('a replace whose new file is still being read keeps the hold', async () => {
	let reading = true;
	const waits = (uuid) => reading && uuid === U('a');
	stillArriving.add(waits);
	await cmd.deleteObject(U('a'));
	await later();
	expect(table()).toContain(U('a'));
	group.add(box(U('a')));
	reading = false;
	await later();
	expect(table()).toContain(U('a'));
	stillArriving.delete(waits);
});
it('group and ungroup: what moved out of a removed group keeps its hold', async () => {
	group.add(group.getObjectByProperty('uuid', U('kid')));
	await cmd.deleteObject(U('group'));
	await later();
	expect(table()).toContain(U('kid'));
});
it('our own delete, its undo and its redo', async () => {
	LH.myLocks.set(new Map([[U('own'), 1]]));
	group.add(box(U('own')));
	acts.deleteObjectsByUuid([U('own')]);
	expect(newcomer()).not.toContain(U('own'));
	hist.undo();
	sc.lockedObjects.update((rows) => [...rows, ['p', U('own'), 5]]);
	await later();
	expect(table()).toContain(U('own'));
	hist.redo();
	expect(newcomer()).not.toContain(U('own'));
	await later();
	expect(table()).not.toContain(U('own'));
});
it('an object taken out of the room and shared again says who holds it', () => {
	const o = group.getObjectByProperty('uuid', U('a'));
	sc.lockedObjects.set([]);
	LH.myLocks.set(new Map([[U('a'), 1]]));
	moveToLocalObjects(o);
	sent.length = 0;
	shareObject(o);
	expect(sent.map((m) => m.type)).toEqual(['object', 'lock']);
	expect(sent[1].uuids).toContain(U('a'));
});
