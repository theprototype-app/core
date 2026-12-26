// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// A load asked of the room goes ahead when the only person who had not answered is gone.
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
const val = (s) => { let v; s.subscribe((x) => (v = x))(); return v; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let S, app, apply, T;
beforeAll(async () => {
		S = await import('../../src/stores/sceneStore'); 
	for (const m of ['scenePost', 'saveSlots', 'safeStorage', 'autosave', 'shaderGraph', 'explorer', 'sessionZip', 'sessions']) await import(`../../src/lib/${m}.js`);
	apply = await import('../../src/lib/sessionApply.js'); T = await import('../../src/lib/transientObjects'); app = await import('../../src/stores/appStore');
}, 120000);
const boxJson = (name) => { const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); m.name = name; return m.toJSON(); };
const ask = async (people) => {
	S.objectsGroup.set(new THREE.Group());
	const sent = [];
	const peer = { peer: { id: 'me' }, connections: Object.fromEntries(people.map((id) => [id, { open: true }])), openedPeers: new Set(people), send: (m) => sent.push(m) };
	app.peers.set(peer);
	app.userdata.set([['me', 'Me'], ...people.map((id) => [id, id])]);
	await apply.requestLoadPayload({ id: 'y', name: 'Next', format: 1, count: 1, objects: [boxJson('new')], graphs: {} }, { backup: false, outcome: {} });
	const pid = sent.find((m) => m.type === 'sessionproposal').pid;
	return {
		answer: (id) => apply.applySessionAnswer({ type: 'sessionanswer', accept: true, pid, to: 'me', from: id }, id),
		drop: (id) => (delete peer.connections[id], peer.openedPeers.delete(id)),
		offRoster: (id) => app.userdata.update((l) => l.filter((r) => r[0] !== id))
	};
};
const shown = async () => (await wait(600), val(S.objectsGroup).children.map((c) => c.name));
it('the third person leaves after the other accepted: it loads', async () => {
	const r = await ask(['b', 'c']);
	r.answer('b');
	expect(await shown()).toEqual([]); // c still has a say
	r.drop('c');
	r.offRoster('c');
	expect(await shown()).toEqual(['new']);
});
it('the third person leaves first, then the other accepts: it loads', async () => {
	const r = await ask(['b', 'c']);
	r.drop('c');
	r.offRoster('c');
	expect(await shown()).toEqual([]); // b has not said yes
	r.answer('b');
	expect(await shown()).toEqual(['new']);
});
it('a person whose link is only being dialled again still has a say', async () => {
	const r = await ask(['b', 'c']);
	r.drop('c');
	r.answer('b');
	expect(await shown()).toEqual([]);
	r.answer('c');
	expect(await shown()).toEqual(['new']);
});
it('everybody leaves with no yes while this page plays: the game goes on, nothing is loaded', async () => {
	const r = await ask(['b']);
	S.isLocked.set(true);
	r.drop('b');
	r.offRoster('b');
	expect(await shown()).toEqual([]);
	S.isLocked.set(null);
	app.userdata.update((l) => l);
	expect(await shown()).toEqual([]); // the ask is over, not only waiting
});
it('the same while this page edits: it loads, nobody is left to ask', async () => {
	const r = await ask(['b']);
	r.drop('b');
	r.offRoster('b');
	expect(await shown()).toEqual(['new']);
});
