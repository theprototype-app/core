// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// The crash copy holds hidden objects too, and they come back hidden. What only this screen hides (isolation)
// comes back shown.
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

let S, app, autosave, actions;
const box = (name) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	m.name = name;
	return m;
};
const shown = () => {
	const out = {};
	get(S.objectsGroup).traverse((o) => o.name && o.name !== 'AuxScene' && (out[o.name] = o.visible));
	return out;
};
beforeAll(async () => {
	S = await import('../../src/stores/sceneStore');
	app = await import('../../src/stores/appStore');
	autosave = await import('../../src/lib/autosave.js');
	actions = await import('../../src/lib/objectActions.js');
	autosave.autosaveEnabled.set(true);
	app.peers.set({ peer: { id: 'me' }, connections: {}, openedPeers: new Map(), send() {} });
}, 120000);
beforeEach(() => stored.clear());

/** save, then restore into an empty scene */
async function roundTrip(...objects) {
	const g = new THREE.Group();
	g.add(...objects);
	S.objectsGroup.set(g);
	const isolated = get(S.objectsGroup).children.filter((o) => o.userData.isolate).map((o) => o.uuid);
	if (isolated.length) actions.isolateObjects(isolated);
	await autosave.saveNow();
	if (isolated.length) actions.clearIsolation();
	const snapshot = structuredClone(stored.get('latest'));
	S.objectsGroup.set(new THREE.Group());
	autosave.restoreAvailable.set({ snapshot });
	await autosave.restoreSnapshot();
	return snapshot;
}

describe('hidden objects and the crash copy', () => {
	it('a hidden object, a hidden child and a hidden multi-material mesh come back, hidden', async () => {
		const hidden = box('hiddenBox');
		hidden.visible = false;
		const parent = new THREE.Group();
		parent.name = 'cart';
		const wheel = box('wheel');
		wheel.visible = false;
		parent.add(box('body'), wheel);
		const multi = new THREE.Mesh(new THREE.BoxGeometry(), Array.from({ length: 6 }, () => new THREE.MeshStandardMaterial()));
		multi.name = 'dice';
		multi.visible = false;
		const snapshot = await roundTrip(box('shown'), hidden, parent, multi);
		expect(snapshot.objects).toBe(4);
		expect(shown()).toMatchObject({ shown: true, hiddenBox: false, cart: true, body: true, wheel: false, dice: false });
	}, 60000);

	it('a draw order set by hand comes back, one of a part and one of a multi-material mesh too', async () => {
		const front = box('front');
		front.renderOrder = 5;
		const parent = new THREE.Group();
		parent.name = 'cart';
		const wheel = box('wheel');
		wheel.renderOrder = -2;
		parent.add(wheel);
		const multi = new THREE.Mesh(new THREE.BoxGeometry(), Array.from({ length: 6 }, () => new THREE.MeshStandardMaterial()));
		multi.name = 'dice';
		multi.renderOrder = 3;
		await roundTrip(front, parent, multi, box('plain'));
		const order = (n) => get(S.objectsGroup).getObjectByName(n).renderOrder;
		expect(['front', 'wheel', 'dice', 'plain'].map(order)).toEqual([5, -2, 3, 0]);
	}, 60000);

	it('isolating an object hides nothing in the copy', async () => {
		const one = box('one');
		one.userData.isolate = true;
		const snapshot = await roundTrip(one, box('two'));
		expect(snapshot.hidden).toEqual([]);
		expect(shown()).toMatchObject({ one: true, two: true });
	}, 60000);
});

it('the last object is deleted and a menu stays: the copy with the object is kept as the earlier one', async () => {
	const { objectsGroup } = await import('../../src/stores/sceneStore');
	const autosave = await import('../../src/lib/autosave.js');
	const hud = await import('../../src/lib/hudDocs.js');
	autosave.autosaveEnabled.set(true);
	const group = new THREE.Group();
	group.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
	objectsGroup.set(group);
	hud.setHudDocFor('scene', { elements: [{ id: 'm', kind: 'text', text: 'Start' }] });
	await autosave.saveNow();
	expect(stored.get('latest').objects).toBe(1);
	group.clear();
	await autosave.saveNow();
	expect(stored.get('latest').objects).toBe(0);
	expect(stored.get('latest-previous').objects).toBe(1);
});
