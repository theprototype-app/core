// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// fix-autosave-stamp: autosave's GLTF export used to write `userData.__uuid` onto every LIVE object
// before the (async) export and delete it in the done callback, so anything that serialised the scene
// in that window — a session save, a peer sync, an undo snapshot, a connector read — carried the stamp
// (contact-switch-106 §3 went red 1 run in 4 on it). The uuid now rides the exporter's own node hook,
// so the live scene is never written. This suite holds the REAL exporter open and serialises inside
// the window, then checks the bytes on disk still carry `extras.__uuid` for the restore to read.
// Mocked: the exporter (to hold its done callback — the export itself is real) and idb (no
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

/** the export's done callback waits for this; the test opens it */
let gate = { promise: Promise.resolve(), open: () => {} };
const held = () => {
	let open;
	const promise = new Promise((r) => (open = r));
	gate = { promise, open };
	return gate;
};
/** set when the exporter has finished reading the tree and is waiting on the gate */
let parsed = null;
vi.mock('three/addons/exporters/GLTFExporter.js', async (importOriginal) => {
	const real = await importOriginal();
	class HeldExporter extends real.GLTFExporter {
		parse(input, onDone, onError, options) {
			const mine = gate;
			super.parse(
				input,
				(result) => {
					parsed?.(result);
					mine.promise.then(() => onDone(result));
				},
				onError,
				options
			);
		}
	}
	return { ...real, GLTFExporter: HeldExporter };
});

/** what the save handed to IndexedDB, by key */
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

let autosave, objectsGroup, objectToJSON;
beforeAll(async () => {
	({ objectsGroup } = await import('../../src/stores/sceneStore'));
	({ objectToJSON } = await import('../../src/lib/slotGroups.js'));
	autosave = await import('../../src/lib/autosave.js');
	autosave.autosaveEnabled.set(true);
});

let group, box, child;
beforeEach(() => {
	stored.clear();
	group = new THREE.Group();
	box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
	box.name = 'box';
	box.userData.physics = { mass: 2 };
	child = new THREE.Mesh(new THREE.SphereGeometry(0.5, 6, 4), new THREE.MeshStandardMaterial());
	child.name = 'child';
	box.add(child);
	group.add(box);
	objectsGroup.set(group);
});

/** start a save, wait until the exporter has read the tree and is held open */
async function saveHeldOpen() {
	const g = held();
	const atParse = new Promise((r) => (parsed = r));
	const saving = autosave.debugRequestSave();
	await atParse;
	parsed = null;
	return { saving, open: g.open };
}

const snapshotOf = () => [...stored.values()].find((v) => v && typeof v === 'object' && v.scene);

describe('autosave export never writes into the live scene', () => {
	it('a save taken while the export is open carries no __uuid', async () => {
		const { saving, open } = await saveHeldOpen();
		// the session save / undo snapshot / prefab serializer
		const element = JSON.stringify(objectToJSON(box));
		// the peer-sync shape (`{type: 'object', element: object.toJSON()}`, stringified on send)
		const wire = JSON.stringify({ type: 'object', element: box.toJSON() });
		// a connector / script read of the live userData
		const live = { ...box.userData };
		const liveChild = { ...child.userData };
		open();
		await saving;
		expect(element).not.toContain('__uuid');
		expect(wire).not.toContain('__uuid');
		expect(live).toEqual({ physics: { mass: 2 } });
		expect(liveChild).toEqual({});
	});

	it('the live userData is exactly what it was after the save', async () => {
		const { saving, open } = await saveHeldOpen();
		open();
		await saving;
		expect(box.userData).toEqual({ physics: { mass: 2 } });
		expect(child.userData).toEqual({});
	});

	it('the saved GLTF still carries every object uuid in its node extras (the restore reads them)', async () => {
		const { saving, open } = await saveHeldOpen();
		open();
		await saving;
		const nodes = snapshotOf()?.scene?.nodes ?? [];
		const byName = Object.fromEntries(nodes.map((n) => [n.name, n.extras]));
		// the same shape older builds wrote: the object's own userData, then __uuid
		expect(byName.box).toEqual({ physics: { mass: 2 }, __uuid: box.uuid });
		expect(byName.child).toEqual({ __uuid: child.uuid });
		expect(Object.keys(byName.box)).toEqual(['physics', '__uuid']);
	});

	it('the restore reads the uuids back from the new bytes AND from a file an older build wrote', async () => {
		const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
		const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
		const { saving, open } = await saveHeldOpen();
		open();
		await saving;
		const fresh = snapshotOf()?.scene;
		// an older build: the stamp on the live userData, a plain export, the stamp removed
		box.traverse((o) => (o.userData.__uuid = o.uuid));
		held().open();
		const old = await new Promise((resolve, reject) => new GLTFExporter().parse(group, resolve, reject));
		box.traverse((o) => delete o.userData.__uuid);
		for (const gltf of [fresh, old]) {
			const result = await new GLTFLoader().parseAsync(JSON.stringify(gltf), '');
			const uuids = {};
			result.scene.traverse((o) => {
				if (o.userData?.__uuid) uuids[o.name] = o.userData.__uuid;
			});
			expect(uuids).toEqual({ box: box.uuid, child: child.uuid });
		}
	});

	it('a stale __uuid already on an object is replaced by its real uuid in the file', async () => {
		box.userData.__uuid = 'stale-from-an-old-peer';
		const { saving, open } = await saveHeldOpen();
		open();
		await saving;
		const nodes = snapshotOf()?.scene?.nodes ?? [];
		expect(nodes.find((n) => n.name === 'box')?.extras?.__uuid).toBe(box.uuid);
	});
});
