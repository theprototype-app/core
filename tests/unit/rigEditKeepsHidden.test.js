// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// A rig edit keeps a hidden model hidden, here, for the others and in a save; a file that cannot be read changes nothing.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import * as THREE from 'three';

globalThis.$state = (v) => v;
globalThis.$state.raw = (v) => v;
globalThis.$derived = (v) => v;
globalThis.$derived.by = (f) => f();
globalThis.$effect = () => {};
globalThis.$effect.root = (f) => f();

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

globalThis.self ??= globalThis;
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));
const stored = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k), idbPut: async (k, v) => void stored.set(k, v), idbDelete: async (k) => void stored.delete(k),
	idbUpdate: async (k, fn) => { const v = fn(stored.get(k)); stored.set(k, v); return v; }, idbKeys: async () => [...stored.keys()]
}));
let S, H, A, ME, FE, glb;
const val = (s) => { let v; s.subscribe((x) => (v = x))(); return v; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const find = (u) => val(S.objectsGroup).getObjectByProperty('uuid', u);
beforeAll(async () => {
	S = await import('../../src/stores/sceneStore');
	H = await import('../../src/lib/history.js');
	A = await import('../../src/lib/animatedImports.js');
	ME = await import('../../src/lib/meshEdit.js');
	FE = await import('../../src/lib/faceEdit.js');
	const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
	const root = new THREE.Group(); root.name = 'hero';
	const arm = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); arm.name = 'arm'; root.add(arm);
	const clip = new THREE.AnimationClip('wave', 1, [new THREE.VectorKeyframeTrack('arm.position', [0, 1], [0, 0, 0, 0, 5, 0])]);
	glb = await new GLTFExporter().parseAsync(root, { binary: true, animations: [clip] });
}, 120000);
let n = 0;
const place = async (extra = {}) => {
	const uuid = 'hero-' + ++n;
	await A.applyObjectFile({ uuid, name: 'hero', kind: 'gltf', buffer: glb.slice(0), pos: [1, 0, 0], ...extra });
	expect(find(uuid)).toBeTruthy();
	return uuid;
};
beforeEach(() => { S.objectsGroup.set(new THREE.Group()); H.undoStack.set([]); });
const sentTo = async (fn) => {
	const { peers } = await import('../../src/stores/appStore');
	const sent = [];
	peers.set({ peer: { id: 'me' }, connections: { b: { open: true } }, openedPeers: new Map(), send: (m) => sent.push(m) });
	await fn();
	peers.set(null);
	return sent.filter((m) => m.type === 'objectfile');
};
it('a hidden model stays hidden through a rig edit, its undo, and for the others', async () => {
	const u = await place();
	find(u).visible = false;
	const [msg] = await sentTo(async () => expect(await A.replaceAnimatedBytes(u, glb.slice(0), { label: 'move bone' })).toBe(true));
	expect(find(u).visible).toBe(false);
	expect(msg).toMatchObject({ replace: true, visible: false });
	await A.applyObjectFile(msg, { inbound: true });
	expect(find(u).visible).toBe(false);
	H.undo();
	await wait(300);
	expect(find(u).visible).toBe(false);
});
it('a model hidden only by a layer on this screen is not hidden for the others', async () => {
	const L = await import('../../src/lib/layersRuntime.js');
	const u = await place({ userData: { layer: 'roof' } });
	L.setLayerHidden('roof', true);
	expect(find(u).visible).toBe(false);
	const [msg] = await sentTo(() => A.replaceAnimatedBytes(u, glb.slice(0)));
	expect('visible' in msg).toBe(false);
	L.setLayerHidden('roof', false);
});
it('a hidden model is saved and opened hidden', async () => {
	const u = await place();
	find(u).visible = false;
	const rows = A.animatedImportsSnapshot(val(S.objectsGroup));
	S.objectsGroup.set(new THREE.Group());
	await A.animatedImportsRestore(rows, false);
	expect(find(u).visible).toBe(false);
});
it('a new file that cannot be read leaves the model where it is, with no undo step', async () => {
	const u = await place();
	const before = find(u);
	expect(await A.replaceAnimatedBytes(u, new Uint8Array([1, 2, 3, 4]).buffer)).toBe(false);
	expect(find(u)).toBe(before);
	expect(val(H.undoStack)).toEqual([]);
});
it('two quick undos of two rig edits both happen', async () => {
	const u = await place();
	const next = glb.slice(0);
	await A.replaceAnimatedBytes(u, next);
	await A.replaceAnimatedBytes(u, glb.slice(0));
	H.undo();
	H.undo();
	await wait(400);
	expect(find(u)).toBeTruthy();
	expect(val(H.undoStack)).toEqual([]);
	H.redo();
	await wait(300);
	expect(A.animatedImportPayload(u)).toBe(next); // the file of the first edit, not of the second
});
