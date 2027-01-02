// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// dataloss-restore: the session-restore copy must not LOOK current when it is older than the last
// change (a write that timed out, a close mid-export). Each snapshot records the last change it
// covers (`changedAt`); the boot compares that with the change stamp in localStorage.
// IndexedDB under node). Runes are shimmed: autosave reaches a few `.svelte.js` modules at import.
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

let autosave, objectsGroup;
beforeAll(async () => {
	({ objectsGroup } = await import('../../src/stores/sceneStore'));
	autosave = await import('../../src/lib/autosave.js');
	autosave.autosaveEnabled.set(true);
});

describe('restore copy older than the last change', () => {
	it('a written snapshot records the last change it covers', async () => {
		stored.clear();
		const group = new THREE.Group();
		group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
		objectsGroup.set(group);
		const started = Date.now();
		await autosave.debugRequestSave();
		const snap = stored.get('latest');
		expect(snap).toBeTruthy();
		// no change since boot: it covers up to when the write STARTED (a change during the export is not in it)
		expect(snap.changedAt).toBeGreaterThanOrEqual(started);
		expect(snap.changedAt).toBeLessThanOrEqual(snap.ts);
		expect(autosave.snapshotCovers(snap)).toBe(snap.changedAt);
	});

	it('a snapshot covering the last change is current', () => {
		expect(autosave.staleSince({ ts: 2000, changedAt: 1500 }, 1500)).toBe(0);
		expect(autosave.staleSince({ ts: 2000, changedAt: 1500 }, 1200)).toBe(0);
	});

	it('a change after the snapshot (timed-out write, close mid-export) makes it stale', () => {
		expect(autosave.staleSince({ ts: 2000, changedAt: 1500 }, 1700)).toBe(1700);
	});

	it('an older snapshot without changedAt is judged by when it was written', () => {
		expect(autosave.staleSince({ ts: 2000 }, 1900)).toBe(0);
		expect(autosave.staleSince({ ts: 2000 }, 2500)).toBe(2500);
	});

	it('no stamp (first run, cleared storage) never calls a copy stale', () => {
		expect(autosave.staleSince({ ts: 2000 }, 0)).toBe(0);
		expect(autosave.staleSince(null, 5000)).toBe(0);
	});
});

// dataloss-index: TWO TABS share 'latest' and the change stamp. A tab whose newest change is OLDER than another
// tab's later change must not put its copy over the newer one, nor move the stamp (the "older copy" notice reads
// it). Counterfactual (origin/main 7c25e6530): the older copy is written and the marker below is gone.
describe('two tabs: an older copy is not written over a newer one', () => {
	it("leaves the other tab's later snapshot and stamp alone", async () => {
		const safe = await import('../../src/lib/safeStorage.js');
		stored.clear();
		const later = Date.now() + 60_000;
		stored.set('latest', { ts: later, changedAt: later, marker: 'other tab' });
		safe.setItem('autosaveChangedAt', String(later));
		const group = new THREE.Group();
		group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
		objectsGroup.set(group);
		await autosave.debugRequestSave();
		expect(stored.get('latest').marker).toBe('other tab');
		expect(safe.getItem('autosaveChangedAt')).toBe(String(later));
		safe.removeItem('autosaveChangedAt');
	});

	it('this tab writes as before when no other tab changed later', async () => {
		const safe = await import('../../src/lib/safeStorage.js');
		safe.removeItem('autosaveChangedAt');
		stored.clear();
		await autosave.debugRequestSave();
		expect(stored.get('latest')?.scene).toBeTruthy();
	});
});
