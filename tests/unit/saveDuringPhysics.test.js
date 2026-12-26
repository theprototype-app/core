// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// The real physics engine: a box falls, and a save during the run, after Stop and after Undo has the right place.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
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
		readAsText(blob) {
			blob.text().then((text) => {
				this.result = text;
				this.onload?.({ target: this });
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

let S, P, H, format, box;
/** the renderer does this for every frame */
const drawn = () => box.updateMatrix();
const height = () => (drawn(), format.buildSessionPayload('x', { thumbnail: false }).objects[0].object.matrix[13]);
beforeAll(async () => {
	S = await import('../../src/stores/sceneStore');
	await import('../../src/lib/animatedImports.js');
	H = await import('../../src/lib/history.js');
	P = await import('../../src/lib/physics.js');
	format = await import('../../src/lib/sessionFormat.js');
	await P.warmup();
	const root = new THREE.Group();
	box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	box.position.set(0, 50, 0);
	root.add(box);
	new THREE.Scene().add(root);
	S.objectsGroup.set(root);
	// physics steps at the end of the flow tick, and that starts only on a page
	const none = () => {};
	globalThis.addEventListener ??= none;
	globalThis.removeEventListener ??= none;
	globalThis.document ??= { addEventListener: none, removeEventListener: none, visibilityState: 'visible', hidden: false, createElement: () => ({ style: {}, getContext: () => null }) };
	globalThis.window = globalThis;
	(await import('../../src/lib/flowRuntime.js')).startFlowRuntime();
	await vi.dynamicImportSettled();
	P.setPhysicsFor(box.uuid, { mode: 'dynamic' });
}, 120000);
afterEach(async () => {
	P.stopSimulation({ reset: true });
	await vi.dynamicImportSettled();
});
const falls = async () => {
	await P.toggleSimulation();
	expect(get(P.simulating), 'premise: the run began').toBe(true);
	await vi.waitFor(() => expect(box.position.y).toBeLessThan(49.5), { timeout: 8000, interval: 5 });
};

it('during the run the start, after Stop the present place, after Undo the start again', async () => {
	await falls();
	expect(height()).toBe(50);
	expect(box.position.y, 'the scene goes on').toBeLessThan(49.5);
	P.stopSimulation();
	const lies = box.position.y;
	expect(height()).toBeCloseTo(lies, 5);
	H.undo();
	expect([box.position.y, height()]).toEqual([50, 50]);
}, 60000);
it('put somewhere by hand during the run: saved there', async () => {
	await falls();
	const pose = () => ({ pos: box.position.toArray(), rot: [0, 0, 0], scale: [1, 1, 1] });
	const before = pose();
	box.position.set(6, 30, 0);
	H.recordTransform({ uuid: box.uuid, before, after: pose() });
	drawn();
	const saved = format.buildSessionPayload('x', { thumbnail: false }).objects[0].object.matrix.slice(12, 15);
	P.resetSimulation();
	expect(saved).toEqual([6, 30, 0]);
}, 60000);
