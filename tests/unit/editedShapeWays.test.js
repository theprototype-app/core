// @ts-nocheck
// A plain shape edited with the app's own tools (the vertex editor, the sculpt brush, the AI's edit_mesh), kept in every
// way the app keeps one, and read back: from the bytes wherever there are bytes. IndexedDB is a map here; the rest is real.
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
globalThis.$state = (v) => v; globalThis.$state.raw = (v) => v;
globalThis.$derived = (v) => v; globalThis.$derived.by = (f) => f();
globalThis.$effect = () => {}; globalThis.$effect.root = (f) => f();
globalThis.FileReader ??= class {
	read(blob, as) { blob.arrayBuffer().then((b) => { this.result = as(b); this.onloadend?.(); }); }
	readAsDataURL(blob) { this.read(blob, (b) => 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + Buffer.from(b).toString('base64')); }
	readAsArrayBuffer(blob) { this.read(blob, (b) => b); }
};
globalThis.ProgressEvent ??= class extends Event { constructor(type, init = {}) { super(type); Object.assign(this, init); } };
const disk = vi.hoisted(() => new Map());
vi.mock('../../src/lib/idb.js', () => ({
	isValueTooLarge: () => false, OP_TIMEOUT_MS: 10_000, withTimeout: (p) => p, debugForceNextTx() {}, debugTimeoutMs() {},
	idbGet: async (k) => structuredClone(disk.get(k)), idbPut: async (k, v) => void disk.set(k, structuredClone(v)), idbDelete: async (k) => void disk.delete(k), idbKeys: async () => [...disk.keys()],
	idbUpdate: async (k, fn) => { const next = fn(structuredClone(disk.get(k))); if (next !== undefined) disk.set(k, structuredClone(next)); return next; }
}));
vi.mock('../../src/lib/shallowHistory.js', () => ({ pushShallow() {}, afterShallowPush: (f) => f(), entryState: () => ({}), currentShallowState: () => ({}) }));
vi.mock('../../src/components/menu/AgentPanels.svelte', () => ({ default: {} }));
await import('../../src/lib/peerHandler.svelte.js');
const { objectsGroup, globalScene, TControls } = await import('../../src/stores/sceneStore');
const meshEdit = await import('../../src/lib/meshEdit.js');
const editSession = await import('../../src/lib/editSession.js');
const sculpt = await import('../../src/lib/terrainSculpt.js');
const act = await import('../../src/lib/objectActions.js');
const history = await import('../../src/lib/history.js');
const sessions = await import('../../src/lib/sessions.js');
const autosave = await import('../../src/lib/autosave.js');
const checkpoints = await import('../../src/lib/checkpoints.js');
const prefabs = await import('../../src/lib/prefabs.js');
const { executeAiTool } = await import('../../src/lib/ai/tools.js');
await editSession.loadKernelOps();
await (await import('../../src/lib/faceEditLazy.js')).loadFaceEdit();

// the vertex editor listens for keys on the window
globalThis.window ??= new EventTarget();

let group;
const fresh = () => {
	const scene = new THREE.Scene(); group = new THREE.Group(); scene.add(group); globalScene.set(scene); objectsGroup.set(group);
	TControls.set({ object: null, attach(o) { this.object = o; }, detach() { this.object = null; }, setMode() {}, addEventListener() {}, removeEventListener() {} });
};
beforeEach(() => { disk.clear(); fresh(); });
afterEach(() => { act.deselectObject(); autosave.restoreAvailable.set(null); });
/** how far each mesh reaches: 0.5 or 1 for the plain shape @param {any} root */
const reaches = (root) => { const out = []; root.updateMatrixWorld(true); root.traverse((o) => { if (o.isMesh) out.push(+Math.max(...o.geometry.attributes.position.array.map(Math.abs)).toFixed(4)); }); return out; };
const parsed = (json) => { const g = new THREE.Group(); for (const o of JSON.parse(JSON.stringify(json)).objects) g.add(new THREE.ObjectLoader().parse(o)); return g; };

const PLAIN = { Box: () => new THREE.BoxGeometry(1, 1, 1), Icosahedron: () => new THREE.IcosahedronGeometry(1) };
const EDITS = {
	'a dragged corner': (m) => { meshEdit.enterEditMode(m.uuid); expect(get(meshEdit.editingObject)).toBeTruthy(); meshEdit.vrBeginHandleDrag(0); meshEdit.vrDragHandleTo({ x: 3, y: 3, z: 3 }); meshEdit.vrEndHandleDrag(); meshEdit.exitEditMode(); },
	'a sculpt stroke': (m) => {
		expect(sculpt.enterSculpt(m.uuid)).not.toBe(false);
		const at = [...m.geometry.attributes.position.array.slice(0, 3)];
		sculpt.beginStroke(m.uuid); for (let i = 0; i < 30; i++) sculpt.applyMeshBrushAt(m.uuid, ...at, 'raise', 1, 1, 0.05);
		sculpt.endStroke(); sculpt.exitSculpt();
	},
	'an AI mesh edit': async (m) => { const r = await executeAiTool('edit_mesh', { object: m.uuid, select: { mode: 'faces', normal: 'up' }, ops: [{ op: 'extrude', distance: 2 }] }); expect(r.error).toBeUndefined(); }
};
/** each gives back what a person finds afterwards @type {Record<string, (m: any) => any>} */
const WAYS = {
	'save': () => parsed(sessions.buildSessionPayload('s', { thumbnail: false })),
	'an exported selection': (m) => parsed(sessions.buildSelectionPayload('s', [m.uuid])),
	'autosave and restore': async () => {
		autosave.autosaveEnabled.set(true); await autosave.saveNow();
		const snapshot = JSON.parse(JSON.stringify(disk.get('latest'))); fresh();
		autosave.restoreAvailable.set({ snapshot, ts: snapshot.ts, objects: snapshot.objects }); await autosave.restoreSnapshot(); return group;
	},
	'a checkpoint': async () => {
		expect(await checkpoints.saveCheckpoint({ name: 'c' })).toBeTruthy();
		const kept = [...disk].filter(([k]) => k.startsWith('checkpoint:')).map(([, v]) => v.payload ?? v)[0]; return parsed(kept);
	},
	'delete and Undo': (m) => { act.deselectObject(); act.deleteObjectsByUuid([m.uuid]); expect(group.children.length).toBe(0); history.undo(); return group; },
	'a duplicate, saved': (m) => { const copy = act.duplicateObject(m.uuid); group.remove(m); expect(group.children.length).toBe(1); expect(copy).toBeTruthy(); return parsed(sessions.buildSessionPayload('s', { thumbnail: false })); },
	'a prefab, placed again': async (m) => { await prefabs.savePrefab(m.uuid, 'p'); const rec = JSON.parse(JSON.stringify(get(prefabs.prefabs).at(-1))); fresh(); prefabs.instantiatePrefab(rec); return group; }
};
for (const [edit, run] of Object.entries(EDITS)) for (const [way, keep] of Object.entries(WAYS)) it(`${edit}: ${way}`, async () => {
	for (const [name, make] of Object.entries(PLAIN)) {
		if (name !== 'Box' && edit === 'an AI mesh edit') continue; // "up" is one face of a box
		disk.clear(); fresh();
		const m = new THREE.Mesh(make(), new THREE.MeshStandardMaterial()); m.name = name; group.add(m);
		const [plain] = reaches(group); await run(m); const [now] = reaches(group);
		expect(now).toBeGreaterThan(plain + 0.01);
		expect(reaches(await keep(m)), name).toEqual([now]);
		act.deselectObject();
	}
});
it('a save in the middle of a sculpt stroke, before the stroke is committed', () => {
	const m = new THREE.Mesh(PLAIN.Icosahedron(), new THREE.MeshStandardMaterial()); group.add(m); const [plain] = reaches(group);
	sculpt.enterSculpt(m.uuid); sculpt.beginStroke(m.uuid);
	const at = [...m.geometry.attributes.position.array.slice(0, 3)];
	for (let i = 0; i < 30; i++) sculpt.applyMeshBrushAt(m.uuid, ...at, 'raise', 1, 1, 0.05);
	const [now] = reaches(group); expect(now).toBeGreaterThan(plain + 0.01);
	expect(reaches(WAYS.save())).toEqual([now]);
	sculpt.endStroke(); sculpt.exitSculpt();
});
