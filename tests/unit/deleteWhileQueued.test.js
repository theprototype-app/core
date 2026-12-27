// @ts-nocheck
// An object made and removed while a big load is still landing stays removed on the joiner too.
import { it, expect, vi } from 'vitest';
vi.mock('$app/navigation', () => ({ goto() {}, pushState() {}, replaceState() {}, beforeNavigate() {}, afterNavigate() {}, onNavigate() {} }));
vi.hoisted(() => { const s = (v) => v; s.raw = (v) => v; s.snapshot = (v) => v; globalThis.$state = s; const e = () => {}; e.root = () => () => {}; globalThis.$effect = e; globalThis.$derived = Object.assign((v) => v, { by: (f) => f() }); });
import * as THREE from 'three';
const { APPLY } = await import('../../src/lib/wire/apply.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const C = await import('../../src/lib/commandsHandler.svelte');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const conn = { peer: 'H', open: true };
function world() { const g = new THREE.Group(); objectsGroup.set(g); return g; }
it('an object deleted while it waits in the ingest queue stays deleted', async () => {
	const w = world();
	const uuids = Array.from({ length: 30000 }, (_, i) => 'u' + i);
	APPLY.loading({}, conn, { type: 'loading', count: uuids.length, uuids });
	expect(C.ingestGateOpen()).toBe(true);
	const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); m.uuid = 'u0'; 
	APPLY.object({}, conn, { type: 'object', element: m.toJSON() }, () => {});
	APPLY.delete({}, conn, { type: 'delete', uuid: 'u0' }, () => {});
	C.resolveIngestGate('all');
	await sleep(100);
	expect(w.children.map((c) => c.uuid)).toEqual([]);
});
it('a removed group takes the parts that still wait for it', async () => {
	const w = world(); const g = new THREE.Group(); g.uuid = 'g1'; w.add(g);
	const uuids = Array.from({ length: 30000 }, (_, i) => 'v' + i);
	APPLY.loading({}, conn, { type: 'loading', count: uuids.length, uuids });
	for (const [id, groupuuid] of [['v0', 'g1'], ['v1', undefined]]) {
		const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); m.uuid = id;
		void C.createObject({ element: m.toJSON() }, null, false, groupuuid, undefined, undefined, undefined, 'H');
	}
	APPLY.delete({}, conn, { type: 'delete', uuid: 'g1' }, () => {});
	C.resolveIngestGate('all');
	await sleep(100);
	expect(w.children.map((c) => c.uuid)).toEqual(['v1']);
});
it('an object removed while its file is being read does not land', async () => {
	const w = world();
	const gltf = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'n' }] };
	const made = C.createObject({ element: gltf }, ['f0'], false, undefined, undefined, undefined, undefined, 'H');
	APPLY.delete({}, conn, { type: 'delete', uuid: 'f0' }, () => {});
	await made; await sleep(50);
	expect(w.children.length).toBe(0);
});
it('made again after the removal, it is there', async () => {
	const w = world(); const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); m.uuid = 'again';
	APPLY.delete({}, conn, { type: 'delete', uuid: 'again' }, () => {});
	APPLY.object({}, conn, { type: 'object', element: m.toJSON() }, () => {});
	await sleep(50);
	expect(w.children.map((c) => c.uuid)).toEqual(['again']);
});
