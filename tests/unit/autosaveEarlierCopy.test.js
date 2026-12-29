// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// The session-restore copy is no longer ONE key: before a page's first write the copy it replaces is
// kept as the earlier copy, and a smaller copy does not rotate a larger earlier one away.
// Also here: a failed export never writes an object-less copy over a good one.
// IndexedDB is mocked (none under node). Runes are shimmed: autosave reaches a few `.svelte.js` modules at import.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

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

let autosave, objectsGroup, flowGraphs, sceneLoader;
beforeAll(async () => {
	({ objectsGroup } = await import('../../src/stores/sceneStore'));
	({ flowGraphs } = await import('../../src/stores/flowStore'));
	sceneLoader = await import('../../src/lib/sceneLoader');
	autosave = await import('../../src/lib/autosave.js');
	autosave.autosaveEnabled.set(true);
});


const box = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
const sceneOf = (count) => {
	const group = new THREE.Group();
	for (let i = 0; i < count; i++) group.add(box());
	objectsGroup.set(group);
	return group;
};
const DAY = 24 * 3600_000;

describe('the earlier copy', () => {
	beforeEach(() => {
		stored.clear();
		autosave.debugNewBoot?.();
	});

	it("a page's first write keeps the copy it replaces", async () => {
		const last = { ts: Date.now() - 60_000, objects: 5, scene: { nodes: [] } };
		stored.set('latest', last);
		sceneOf(1);
		await autosave.debugRequestSave();
		expect(stored.get('latest').objects).toBe(1);
		expect(stored.get('latest-previous')).toBe(last);
	});

	it('later writes of the same page leave the earlier copy alone', async () => {
		const last = { ts: Date.now() - 60_000, objects: 5, scene: { nodes: [] } };
		stored.set('latest', last);
		sceneOf(1);
		await autosave.debugRequestSave();
		sceneOf(2);
		await autosave.debugRequestSave();
		expect(stored.get('latest').objects).toBe(2);
		expect(stored.get('latest-previous')).toBe(last);
	});

	it('a second reload does not rotate a larger earlier copy away', async () => {
		const big = { ts: Date.now() - 2 * 60_000, objects: 40, scene: { nodes: [] } };
		const small = { ts: Date.now() - 60_000, objects: 1, scene: { nodes: [] } };
		stored.set('latest-previous', big);
		stored.set('latest', small);
		sceneOf(2);
		await autosave.debugRequestSave();
		expect(stored.get('latest').objects).toBe(2);
		expect(stored.get('latest-previous')).toBe(big);
	});

	it('a write while the restore question is open stops it naming a copy that was replaced', async () => {
		const older = { ts: Date.now() - 2 * 60_000, objects: 3, scene: { nodes: [] } };
		const last = { ts: Date.now() - 60_000, objects: 6, scene: { nodes: [] } };
		stored.set('latest-previous', older);
		stored.set('latest', last);
		autosave.restoreAvailable.set({ ts: last.ts, objects: 6, snapshot: last, earlier: { ts: older.ts, objects: 3 } });
		sceneOf(1);
		await autosave.debugRequestSave();
		expect(stored.get('latest-previous')).toBe(last);
		expect(get(autosave.restoreAvailable).earlier).toBe(null);
		autosave.restoreAvailable.set(null);
	});

	it('a copy that holds as much or more takes the place of the earlier one', async () => {
		const older = { ts: Date.now() - 2 * 60_000, objects: 3, scene: { nodes: [] } };
		const last = { ts: Date.now() - 60_000, objects: 6, scene: { nodes: [] } };
		stored.set('latest-previous', older);
		stored.set('latest', last);
		sceneOf(7);
		await autosave.debugRequestSave();
		expect(stored.get('latest-previous')).toBe(last);
	});

	it('the first write of all keeps nothing (there is nothing to keep)', async () => {
		sceneOf(1);
		await autosave.debugRequestSave();
		expect(stored.has('latest-previous')).toBe(false);
		expect(stored.get('latest').objects).toBe(1);
	});

	it('keepsEarlier: the rule', () => {
		const now = 100 * DAY;
		const out = (objects, ts = now - 1000) => ({ ts, objects, scene: {} });
		expect(autosave.keepsEarlier(null, out(3), now)).toBe(false);
		// nothing worth keeping goes out: the earlier copy stays
		expect(autosave.keepsEarlier({ ts: 1, objects: 9 }, { ts: 2, objects: 0, scene: null }, now)).toBe(true);
		expect(autosave.keepsEarlier(null, null, now)).toBe(true);
		// larger and recent stays; larger but old goes; smaller goes
		expect(autosave.keepsEarlier({ ts: now - DAY, objects: 40 }, out(1), now)).toBe(true);
		expect(autosave.keepsEarlier({ ts: now - 8 * DAY, objects: 40 }, out(1), now)).toBe(false);
		expect(autosave.keepsEarlier({ ts: now - DAY, objects: 3 }, out(3), now)).toBe(false);
		// the same copy is not written twice
		expect(autosave.keepsEarlier({ ts: 77, objects: 3 }, out(3, 77), now)).toBe(true);
		// a larger copy the person was shown and passed over rotates like any other
		expect(autosave.keepsEarlier({ ts: now - DAY, objects: 40 }, out(1), now, now - DAY)).toBe(false);
		expect(autosave.keepsEarlier({ ts: now - DAY, objects: 40 }, out(1), now, 12345)).toBe(true);
		// a copy that holds an own version the person was told about stays whatever its size: 7 days, or until passed over
		expect(autosave.keepsEarlier({ ts: now - DAY, objects: 1, own: true }, out(9), now)).toBe(true);
		expect(autosave.keepsEarlier({ ts: now - 8 * DAY, objects: 1, own: true }, out(9), now)).toBe(false);
		expect(autosave.keepsEarlier({ ts: now - DAY, objects: 1, own: true }, out(9), now, now - DAY)).toBe(false);
	});

	it('holdsWork: objects or nodes in any graph', () => {
		expect(autosave.holdsWork(null)).toBe(false);
		expect(autosave.holdsWork({ scene: null, graphs: { scene: { nodes: [] } } })).toBe(false);
		expect(autosave.holdsWork({ scene: {} })).toBe(true);
		expect(autosave.holdsWork({ scene: null, nodes: [{}] })).toBe(true);
		expect(autosave.holdsWork({ scene: null, graphs: { a: { nodes: [{}] } } })).toBe(true);
	});

	it('clearing the saved session removes both copies', async () => {
		stored.set('latest', { ts: 1, objects: 1, scene: {} });
		stored.set('latest-previous', { ts: 0, objects: 2, scene: {} });
		await autosave.clearSavedSession();
		expect(stored.has('latest')).toBe(false);
		expect(stored.has('latest-previous')).toBe(false);
	});
});

describe('a snapshot never replaces a good copy with a broken one', () => {
	beforeEach(() => {
		stored.clear();
		autosave.debugNewBoot?.();
	});

	it('a failed export with objects on screen keeps the copy on disk', async () => {
		const good = { ts: Date.now() - 60_000, objects: 3, scene: { nodes: [] } };
		stored.set('latest', good);
		// a flow node: the old "nothing to save" guard only held for a scene with no nodes at all
		const before = get(flowGraphs);
		flowGraphs.set({ scene: { nodes: [{ id: 'n1', type: 'onStart', position: { x: 0, y: 0 }, data: {} }], edges: [] } });
		const group = sceneOf(2);
		// the exporter fails on this object
		Object.defineProperty(group.children[0], 'geometry', {
			get() {
				throw new Error('export breaks here');
			}
		});
		await autosave.debugRequestSave();
		flowGraphs.set(before);
		expect(stored.get('latest')).toBe(good);
		expect(get(autosave.autosaveStatus).lastError).toBe('export-failed');
	});

	it('an empty scene with flow nodes is still written (that is the scene)', async () => {
		const before = get(flowGraphs);
		flowGraphs.set({ scene: { nodes: [{ id: 'n1', type: 'onStart', position: { x: 0, y: 0 }, data: {} }], edges: [] } });
		sceneOf(0);
		await autosave.debugRequestSave();
		flowGraphs.set(before);
		expect(stored.get('latest')).toBeTruthy();
		expect(stored.get('latest').scene).toBe(null);
	});

	it('the interval and the page-hidden write wait out a scene load', async () => {
		const full = { ts: Date.now() - 60_000, objects: 9, scene: { nodes: [] } };
		stored.set('latest', full);
		sceneOf(2); // the half that has arrived
		const job = sceneLoader.beginLoad('a scene', 9, { phase: 'objects' });
		// before the change both called the plain save (the base has no seam for them)
		(autosave.debugAutoSave ?? autosave.debugRequestSave)();
		await new Promise((r) => setTimeout(r, 50));
		while (autosave.isSaving()) await new Promise((r) => setTimeout(r, 10));
		sceneLoader.endLoad(job);
		expect(stored.get('latest')).toBe(full);
	});
});
