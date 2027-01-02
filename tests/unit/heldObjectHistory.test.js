// A model whose JSON is over the history's limit per step had no undo at all: its create / delete step now holds the
// object itself, and it goes back to the peers the way a placed model does. Under the limit the exact JSON stays. What is
// heavy is measured on the object; nothing it says about itself (userData, which any peer writes) changes the limits.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { recordEntry, beginHistoryBatch, endHistoryBatch, historyBatchSize, setAsidePersonSteps, recordObjectPresence, registerHeldModels, undo, redo, undoStack, SNAPSHOT_LIMIT } from '../../src/lib/history.js';
import { heldObjectCost, HELD_OBJECT_LIMIT } from '../../src/lib/heldModels.js';
import { historyBytes } from '../../src/lib/meshBudget.js';
import { peers } from '../../src/stores/appStore.js';
import { objectsGroup } from '../../src/stores/sceneStore.js';

// what heldModels.js sends through (runes: not for a unit test)
vi.mock('../../src/lib/commandsHandler.svelte.js', () => ({ sendObject: () => {}, sendObjects: () => {} }));

const model = (/** @type {number} */ segs) => {
	const g = new THREE.Group();
	g.name = 'Model';
	g.add(new THREE.Mesh(new THREE.BufferGeometry().copy(new THREE.SphereGeometry(1, segs, segs)), new THREE.MeshStandardMaterial()));
	return g;
};
/** @type {any[]} */ let sent = [];
/** @type {any[]} */ let held = [];
/** @type {THREE.Group} */ let scene;
beforeEach(() => {
	sent = [];
	held = [];
	scene = new THREE.Group();
	/** @type {any} */ (objectsGroup).set(scene);
	/** @type {any} */ (peers).set({ peer: { id: 'me' }, connections: {}, send: (/** @type {any} */ m) => sent.push(m) });
	registerHeldModels({ cost: heldObjectCost, limit: HELD_OBJECT_LIMIT, send: (object, parentUuid) => void held.push([object, parentUuid]) });
	undoStack.set([]);
});

describe('a heavy model in the undo history', () => {
	it('delete, undo, redo, undo: the same object comes back each time, sent as itself, never as numbers', async () => {
		const g = model(250);
		scene.add(g);
		recordObjectPresence('delete', g);
		scene.remove(g);
		for (let i = 1; i <= 2; i++) {
			await undo();
			expect(scene.children[0]).toBe(g);
			expect(held).toHaveLength(i);
			expect(held[i - 1]).toEqual([g, null]);
			await redo();
			expect(scene.children).toHaveLength(0);
		}
		expect(sent.map((m) => m.type)).toEqual(['delete', 'delete']);
	});
	it('goes back into the group it stood in', async () => {
		const box = new THREE.Group(), g = model(250);
		scene.add(box);
		box.add(g);
		recordObjectPresence('delete', g);
		box.remove(g);
		await undo();
		expect(g.parent).toBe(box);
		expect(held[0][1]).toBe(box.uuid);
	});
	it('counts the bytes it holds', () => {
		const g = model(250);
		scene.add(g);
		recordObjectPresence('create', g);
		const real = heldObjectCost(g)?.bytes ?? 0;
		expect(real).toBeGreaterThan(251 * 251 * 32);
		expect(historyBytes(get(undoStack))).toBe(real);
	});
	it('a small one keeps its snapshot; a stamp in userData raises nothing', () => {
		const small = model(16);
		scene.add(small);
		recordObjectPresence('delete', small);
		expect(/** @type {any} */ (get(undoStack))[0].snapshot.live).toBeUndefined();
		undoStack.set([]);
		const text = new THREE.Group();
		text.userData = { provenance: { tool: 'build_with_code' }, pad: 'x'.repeat(SNAPSHOT_LIMIT) };
		scene.add(text);
		recordObjectPresence('delete', text);
		expect(get(undoStack)).toHaveLength(0);
	});
	it('under the limit as JSON: the exact element stays, whatever the model has many of', () => {
		const g = model(100);
		scene.add(g);
		recordObjectPresence('delete', g);
		const snap = /** @type {any} */ (get(undoStack))[0].snapshot;
		expect(snap.live).toBeUndefined();
		expect(snap.element.geometries[0]).toBeTruthy();
	});
	it('a fine sphere is its recipe, however many points it draws', () => {
		const g = new THREE.Mesh(new THREE.SphereGeometry(1, 700, 700), new THREE.MeshStandardMaterial());
		scene.add(g);
		recordObjectPresence('delete', g);
		expect(/** @type {any} */ (get(undoStack))[0].snapshot.element).toBeTruthy();
	});
	it('counts userData, nodes and wide pictures too', () => {
		const base = heldObjectCost(model(8))?.bytes ?? 0;
		const said = model(8);
		said.userData.note = 'x'.repeat(1e6);
		expect((heldObjectCost(said)?.bytes ?? 0) - base).toBeGreaterThan(1e6);
		const many = model(8);
		for (let i = 0; i < 500; i++) many.add(new THREE.Group());
		expect((heldObjectCost(many)?.bytes ?? 0) - base).toBeGreaterThan(400e3);
		const wide = model(8);
		/** @type {any} */ (wide.children[0]).material.map = new THREE.DataTexture(new Float32Array(64 * 64 * 4), 64, 64, THREE.RGBAFormat, THREE.FloatType);
		expect((heldObjectCost(wide)?.bytes ?? 0) - base).toBe(64 * 64 * 16);
	});
	it('text on a material or a geometry counts under the same limit; a cube texture has six pictures', () => {
		for (const at of ['material', 'geometry']) {
			const g = model(8);
			/** @type {any} */ (g.children[0])[at].userData.note = 'x'.repeat(SNAPSHOT_LIMIT + 1);
			expect(heldObjectCost(g)).toBeNull();
		}
		const base = heldObjectCost(model(8))?.bytes ?? 0, cube = model(8);
		/** @type {any} */ (cube.children[0]).material.envMap = new THREE.CubeTexture(Array.from({ length: 6 }, () => /** @type {any} */ ({ width: 32, height: 32 })));
		expect((heldObjectCost(cube)?.bytes ?? 0) - base).toBe(6 * 32 * 32 * 4);
	});
	it('what the person did while a call waited is their own step, before the call\'s', () => {
		beginHistoryBatch();
		expect(historyBatchSize()).toBe(0);
		recordEntry({ kind: 'transform', uuid: 'a', before: {}, after: {} });
		setAsidePersonSteps();
		expect(historyBatchSize()).toBe(0);
		recordEntry({ kind: 'transform', uuid: 'b', before: {}, after: {} });
		endHistoryBatch('Claude');
		const [mine, call] = /** @type {any[]} */ (get(undoStack));
		expect([mine.uuid, mine.person, call.kind, call.person]).toEqual(['a', true, 'aibatch', undefined]);
	});
	it('a rig, a light or a clip in it: its own restore, as before', () => {
		for (const extra of [new THREE.SkinnedMesh(), new THREE.PointLight(), new THREE.PerspectiveCamera()]) {
			const g = model(250);
			g.add(extra);
			expect(heldObjectCost(g)).toBeNull();
		}
	});
});
