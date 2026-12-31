// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// The first model of a session waits for the glTF writer to load. Whoever waits for the send waits through that too:
// "created" before the mesh has left is how the next edit reached the others first.
import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
globalThis.self ??= globalThis;
globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 0);
vi.mock('$app/navigation', () => ({ goto() {}, pushState() {}, replaceState() {}, beforeNavigate() {}, afterNavigate() {}, onNavigate() {} }));

let ready = false;
let arrive = () => {};
let answer = () => {};
const Writer = class {
	register() {
		return this;
	}
	parse(_element, done) {
		answer = () => done({ asset: {} });
	}
};
vi.mock('../../src/lib/gltfWriter.js', () => ({
	gltfWriterReady: () => ready,
	loadGltfWriter: () => new Promise((resolve) => (arrive = (w) => ((ready = !!w), resolve(w)))),
	newGltfExporter: () => new Writer()
}));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const C = await import('../../src/lib/commandsHandler.svelte');
const { createSendTrack } = await import('../../src/lib/wire/sendTrack.js');
const turn = () => new Promise((r) => setTimeout(r, 5));

/** one model on its way, the writer not loaded yet */
function start() {
	ready = false;
	const group = new THREE.Group();
	const mesh = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3)), new THREE.MeshStandardMaterial());
	group.add(mesh);
	objectsGroup.set(group);
	const [sent, track] = [[], createSendTrack()];
	let done = false;
	void track.done.then(() => (done = true));
	C.sendObject({ open: true, peer: 'p', send: (m) => sent.push(m) }, { children: [mesh] }, undefined, { track });
	track.close(); // the walk has ended, as in sendObjects
	return { group, mesh, sent, done: () => done };
}

describe('the wait for the glTF writer is a part of the send', () => {
	it('done only when the mesh has left: after the writer came and after its export', async () => {
		const s = start();
		await turn();
		expect([s.done(), s.sent.length]).toEqual([false, 0]);
		arrive(Writer);
		await turn();
		expect([s.done(), s.sent.length]).toEqual([false, 0]);
		answer();
		await turn();
		expect(s.done()).toBe(true);
		expect(s.sent.filter((m) => m.type === 'object').length).toBe(1);
	});
	it('a writer that cannot be loaded, or an object deleted meanwhile, does not hold the caller', async () => {
		const lost = start();
		arrive(null);
		await turn();
		expect([lost.done(), lost.sent.length]).toEqual([true, 0]);
		const gone = start();
		gone.group.remove(gone.mesh);
		arrive(Writer);
		await turn();
		expect([gone.done(), gone.sent.length]).toEqual([true, 0]);
	});
});
