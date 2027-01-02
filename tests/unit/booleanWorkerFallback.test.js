// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Boolean safety after the worker: (1) a mesh worker that BREAKS mid-cut (often out of memory on a huge mesh) no longer
// hands the same huge cut to the main thread, where it has no deadline and no Cancel; small shapes still fall back.
// (2) with a module engine the scene is asked again after the engine loads: a shape removed meanwhile is not cut.
// Counterfactual: rows 1 and 3 are red on the base tree (big cut runs on 'main'; the engine cuts a removed cutter).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';

vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null, deleteObjectsByUuid: () => {} }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const mb = await import('$lib/meshBoolean.js');
const { registerBooleanBackend } = await import('$lib/meshBooleanCore.js');
const { setSessionWorkerFactoryForTest } = await import('$lib/meshSession.js');

let group;
const realWorker = globalThis.Worker;
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	peers.set({ send: () => {} });
	history.undoStack.set([]);
	history.redoStack?.set?.([]);
	// a worker that starts and then breaks, the way one dies out of memory
	globalThis.Worker = function () {};
	setSessionWorkerFactoryForTest(() => {
		const w = {
			onmessage: null,
			onerror: null,
			terminate() {},
			postMessage() {
				Promise.resolve().then(() => w.onerror?.({ message: 'out of memory' }));
			}
		};
		return w;
	});
});
afterEach(() => {
	globalThis.Worker = realWorker;
});
const mesh = (geometry, x = 0) => {
	const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
	m.position.x = x;
	group.add(m);
	m.updateMatrixWorld(true);
	return m;
};

describe('boolean after a broken worker', () => {
	it('1. big shapes: the cut stops with a reason, this thread does not try them', async () => {
		const a = mesh(new THREE.SphereGeometry(1, 200, 130));
		const b = mesh(new THREE.BoxGeometry(1, 1, 1), 0.8);
		const before = a.geometry;
		const r = await mb.booleanObjectsResult(a.uuid, b.uuid, 'subtract');
		expect(r.ok).toBe(false);
		expect(r.error).toMatch(/too big/);
		expect(a.geometry).toBe(before);
		expect(mb.lastBooleanThread).not.toBe('main');
	});

	it('2. small shapes: this thread still cuts them, as before', async () => {
		const a = mesh(new THREE.BoxGeometry(1, 1, 1));
		const b = mesh(new THREE.BoxGeometry(1, 1, 1), 0.5);
		const r = await mb.booleanObjectsResult(a.uuid, b.uuid, 'subtract');
		expect(r.ok).toBe(true);
		expect(mb.lastBooleanThread).toBe('main');
	});
});

describe('module engine: the scene is asked again after it loads', () => {
	it('3. a cutter removed while the engine loads is not cut', async () => {
		const a = mesh(new THREE.BoxGeometry(1, 1, 1));
		const b = mesh(new THREE.BoxGeometry(1, 1, 1), 0.5);
		const engine = vi.fn(() => null);
		const off = registerBooleanBackend('test-engine', 'Test', async () => {
			group.remove(b);
			return engine;
		});
		try {
			const before = a.geometry;
			const r = await mb.booleanObjectsResult(a.uuid, b.uuid, 'subtract');
			expect(r.ok).toBe(false);
			expect(engine).not.toHaveBeenCalled();
			expect(a.geometry).toBe(before);
		} finally {
			off();
		}
	});
});
