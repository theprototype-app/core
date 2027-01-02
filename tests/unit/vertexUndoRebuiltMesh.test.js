// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Undo of one moved vertex: the vertex it moved, or nothing. Never whatever has its number now.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
globalThis.self ??= globalThis;
globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 0);

// GLTFExporter writes its buffers as data URIs through FileReader, which node does not have
if (typeof globalThis.FileReader === 'undefined') {
	globalThis.FileReader = class {
		readAsDataURL(blob) {
			blob.arrayBuffer().then((buf) => {
				this.result = 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + Buffer.from(buf).toString('base64');
				this.onloadend?.();
			});
		}
		readAsArrayBuffer(blob) {
			blob.arrayBuffer().then((buf) => {
				this.result = buf;
				this.onloadend?.();
			});
		}
	};
}

// and GLTFLoader's FileLoader (reading the data URIs back) reports through ProgressEvent
if (typeof globalThis.ProgressEvent === 'undefined') {
	globalThis.ProgressEvent = class extends Event {
		constructor(type, init = {}) {
			super(type);
			Object.assign(this, init);
		}
	};
}

const stored = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k),
	idbPut: async (k, v) => void stored.set(k, v),
	idbDelete: async (k) => void stored.delete(k),
	idbUpdate: async (k, fn) => (stored.set(k, fn(stored.get(k))), stored.get(k)),
	idbKeys: async () => [...stored.keys()]
}));
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));

let S, H, ME, MG, app;
beforeAll(async () => {
	S = await import('../../src/stores/sceneStore');
	app = await import('../../src/stores/appStore');
	await import('../../src/lib/animatedImports.js');
	H = await import('../../src/lib/history.js');
	ME = await import('../../src/lib/meshEdit.js');
	MG = await import('../../src/lib/meshGeoApply.js');
}, 120000);
let mesh;
const at = () => [...mesh.geometry.attributes.position.array];
const corner = [0.5, 0.5, 0.5];
const moved = [0.9, 0.5, 0.5];
beforeEach(() => {
	H.undoStack.set([]);
	mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
	const g = new THREE.Group();
	g.add(mesh);
	S.objectsGroup.set(g);
	const p = mesh.geometry.attributes.position;
	const indices = [...Array(p.count).keys()].filter((i) => p.getX(i) === 0.5 && p.getY(i) === 0.5 && p.getZ(i) === 0.5);
	ME.applyVerts(mesh.uuid, indices, moved);
	H.recordEntry({ kind: 'verts', uuid: mesh.uuid, indices, before: corner, after: moved, peerRev: MG.peerMeshEdits(mesh.uuid) });
});
it('a mesh another person rebuilt stays as it is, with words', () => {
	const said = [];
	const stop = app.toastStore.subscribe((l) => said.push(JSON.stringify(l)));
	MG.applyMeshGeo(mesh.uuid, [...new THREE.SphereGeometry(3, 6, 4).toNonIndexed().attributes.position.array]);
	const was = at();
	H.undo();
	stop();
	expect(at()).toEqual(was);
	expect(said.join()).toMatch(/someone else changed this mesh/);
});
it('the same mesh with other vertex numbers: the vertex at that place goes back', () => {
	const flat = mesh.geometry.toNonIndexed().attributes.position.array;
	MG.applyMeshGeo(mesh.uuid, [...flat]);
	H.undo();
	const p = mesh.geometry.attributes.position;
	const xs = [...Array(p.count).keys()].map((i) => p.getX(i));
	expect(Math.max(...xs)).toBe(0.5);
});
it('CONTROL: undo and redo of an untouched step', () => {
	const after = at();
	H.undo();
	expect(at()).not.toEqual(after);
	expect(Math.max(...at())).toBe(0.5);
	H.redo();
	expect(at()).toEqual(after);
});
