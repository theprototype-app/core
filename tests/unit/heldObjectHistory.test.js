// A heavy model's create / delete step holds the object itself and goes back to the peers as raw bytes: its plain-number
// form (a toJSON element) overflows the packer past ~40 000 numbers, and the peers were left with nothing. What is
// heavy is measured on the object; nothing it says about itself (userData, which any peer writes) changes the limits.
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { recordObjectPresence, heldObjectCost, registerHeldSend, undo, redo, undoStack, SNAPSHOT_LIMIT } from '../../src/lib/history.js';
import { historyBytes } from '../../src/lib/meshBudget.js';
import { peers } from '../../src/stores/appStore.js';
import { objectsGroup } from '../../src/stores/sceneStore.js';

const model = (/** @type {number} */ segs) => {
	const g = new THREE.Group();
	g.name = 'Model';
	g.add(new THREE.Mesh(new THREE.SphereGeometry(1, segs, segs), new THREE.MeshStandardMaterial()));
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
	registerHeldSend((object, parentUuid) => void held.push([object, parentUuid]));
	undoStack.set([]);
});

describe('a heavy model in the undo history', () => {
	it('delete, undo, redo, undo: the same object comes back each time, sent as itself, never as numbers', async () => {
		const g = model(150);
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
		const box = new THREE.Group(), g = model(150);
		scene.add(box);
		box.add(g);
		recordObjectPresence('delete', g);
		box.remove(g);
		await undo();
		expect(g.parent).toBe(box);
		expect(held[0][1]).toBe(box.uuid);
	});
	it('counts the bytes it holds', () => {
		const g = model(150);
		scene.add(g);
		recordObjectPresence('create', g);
		const real = heldObjectCost(g)?.bytes ?? 0;
		expect(real).toBeGreaterThan(151 * 151 * 32);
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
	it('a rig, a light or a clip in it: its own restore, as before', () => {
		for (const extra of [new THREE.SkinnedMesh(), new THREE.PointLight(), new THREE.PerspectiveCamera()]) {
			const g = model(150);
			g.add(extra);
			expect(heldObjectCost(g)).toBeNull();
		}
	});
});
