// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// A model a person imports is added whether or not the caller asks when it was sent (`onSent`, the agent import only).
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
globalThis.self ??= globalThis;
globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 0);
// node has no FileReader, which reads the dropped file
globalThis.FileReader ??= class extends EventTarget {
	#read(what) {
		void what.then((result) => {
			this.result = result;
			const e = Object.assign(new Event('load'), {});
			this.onload?.({ target: this });
			this.dispatchEvent(e);
			this.onloadend?.({ target: this });
		});
	}
	readAsText(blob) {
		this.#read(blob.text());
	}
	readAsArrayBuffer(blob) {
		this.#read(blob.arrayBuffer());
	}
};
vi.mock('$app/navigation', () => ({ goto() {}, pushState() {}, replaceState() {}, beforeNavigate() {}, afterNavigate() {}, onNavigate() {} }));

const { objectsGroup, TControls } = await import('../../src/stores/sceneStore');
TControls.set({ attach() {}, detach() {}, addEventListener() {}, removeEventListener() {} });
const app = await import('../../src/stores/appStore');
app.peers.set({ peer: { id: 'me' }, connections: {}, openedPeers: new Map(), send() {} });
await import('../../src/lib/commandsHandler.svelte');
const { importFile } = await import('../../src/lib/fileHandler.svelte');
const obj = () => new File(['o tri\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'], 'tri.obj');

describe('importing a model file', () => {
	for (const [who, asks] of [['a person', false], ['an agent that waits for the send', true]])
		it('adds the model for ' + who, async () => {
			const group = new THREE.Group();
			objectsGroup.set(group);
			let sent = null;
			const uuid = await importFile(obj(), 'tri.obj', 'obj', undefined, undefined, asks ? { onSent: (p) => (sent = p) } : {});
			expect(uuid).toBeTruthy();
			expect(group.getObjectByProperty('uuid', uuid)).toBeTruthy();
			expect(!!sent).toBe(asks);
		});
});
