// @ts-nocheck: plain records
// A mounted project and what happens to it meanwhile: a Refresh under an open text window, another window's save.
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

let M;
const NAME = 'session:p1';
const file = (name, text, hash = 'h-' + text) => ({ name, kind: 'text', folderId: null, hash, blob: new Blob([text]) });
const project = (...items) => ({ id: 'p1', name: 'P', format: 1, objects: [], graphs: {}, library: { folders: [], items } });
const bytes = (text) => ({ buffer: new TextEncoder().encode(text).buffer, hash: 'h-' + text });
const kept = async () => Object.fromEntries(await Promise.all(stored.get(NAME).library.items.map(async (i) => [i.name, await i.blob.text()])));
const idOf = (v, name) => M.volumeItems(v.id).find((i) => i.name === name).id;
beforeEach(async () => {
	stored.clear();
	vi.resetModules();
	M = await import('../../src/lib/mountedVolumes.js');
	stored.set(NAME, project(file('a.txt', 'one'), file('b.txt', 'bee')));
}, 60000);

it('a text window opened before a Refresh still saves into its file', async () => {
	const v = await M.mountVolume('p1');
	const opened = idOf(v, 'a.txt');
	await M.refreshVolume(v.id);
	expect(M.volumeUpdateBytes(v.id, opened, bytes('two'))).toBe(true);
	await M.saveVolume(v.id);
	expect(await kept()).toEqual({ 'a.txt': 'two', 'b.txt': 'bee' });
});
it('a save into a file that is gone says so', async () => {
	const v = await M.mountVolume('p1');
	const opened = idOf(v, 'a.txt');
	M.volumeDeleteItem(v.id, opened);
	expect(M.volumeUpdateBytes(v.id, opened, bytes('two'))).toBe(false);
});
it("another window's rewrite and its new file stay when this one saves, now and at the next save", async () => {
	const v = await M.mountVolume('p1');
	stored.set(NAME, project(file('a.txt', 'theirs'), file('b.txt', 'bee'), file('new.txt', 'added')));
	M.volumeRenameItem(v.id, idOf(v, 'b.txt'), 'b2.txt');
	await M.saveVolume(v.id);
	const want = { 'a.txt': 'theirs', 'b2.txt': 'bee', 'new.txt': 'added' };
	expect(await kept()).toEqual(want);
	M.volumeRenameItem(v.id, idOf(v, 'b2.txt'), 'b3.txt');
	await M.saveVolume(v.id);
	expect(await kept()).toEqual({ 'a.txt': 'theirs', 'b3.txt': 'bee', 'new.txt': 'added' });
});
it('both windows wrote the same file: both texts are there', async () => {
	const v = await M.mountVolume('p1');
	stored.set(NAME, project(file('a.txt', 'theirs'), file('b.txt', 'bee')));
	M.volumeUpdateBytes(v.id, idOf(v, 'a.txt'), bytes('mine'));
	await M.saveVolume(v.id);
	expect(await kept()).toEqual({ 'a.txt': 'mine', 'b.txt': 'bee', 'a (2).txt': 'theirs' });
});
it('CONTROL: a file deleted here is deleted, and saving twice adds nothing', async () => {
	const v = await M.mountVolume('p1');
	M.volumeDeleteItem(v.id, idOf(v, 'b.txt'));
	M.volumeUpdateBytes(v.id, idOf(v, 'a.txt'), bytes('two'));
	await M.saveVolume(v.id);
	await M.saveVolume(v.id);
	expect(await kept()).toEqual({ 'a.txt': 'two' });
});
