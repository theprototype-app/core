// A spawner's template may stand inside a group; its copies then stand there too. They live for one run like any other
// copy: Stop takes them away, and no save, selection file or model entry holds them.
import { beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
/** @type {any} */ (globalThis).self = globalThis;
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/commandsHandler.svelte.js', () => ({ sendObject: () => {}, sendObjects: () => {} }));
const anim = await import('../../src/lib/animatedImports');
const { duplicateObject } = await import('../../src/lib/objectActions.js');
const { removeTransientObjects, transientUuids, inTransient } = await import('../../src/lib/transientObjects.js');
const { buildSessionPayload, buildSelectionPayload } = await import('../../src/lib/sessionFormat.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');

/** @type {any} */ let group;
/** @type {any} */ let box;
/** @type {any} */ let crate;
/** @type {any} */ let rig;
/** @type {any[]} */ let sent;
const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
const spawn = (/** @type {any} */ o) => duplicateObject(o.uuid, { select: false, history: false, transient: true });
beforeEach(() => {
	anim.dropAllAnimatedImports();
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	/** @type {any} */ (peers).set({ peer: { id: 'me' }, connections: {}, send: (/** @type {any} */ m) => sent.push(m) });
	box = new THREE.Group();
	crate = mesh();
	rig = new THREE.Group();
	box.add(crate, rig);
	group.add(box, mesh());
	anim.registerAnimatedImport(rig, [], new ArrayBuffer(64));
});

it('Stop takes them away, here and for peers; the template stays', () => {
	const top = spawn(group.children[1]);
	const inside = spawn(crate);
	expect(inside.parent).toBe(box);
	expect(new Set(transientUuids())).toEqual(new Set([top.uuid, inside.uuid]));
	sent.length = 0;
	expect(removeTransientObjects()).toHaveLength(2);
	expect(sent.filter((m) => m.type === 'delete').map((m) => m.uuid).sort()).toEqual([top.uuid, inside.uuid].sort());
	expect(box.children).toEqual([crate, rig]);
	expect(group.children).toHaveLength(2);
});
it('a save made while the world runs leaves them out, and does not touch the scene', () => {
	const copies = [spawn(crate), spawn(rig), spawn(group.children[1])];
	expect(copies.every(inTransient) && !inTransient(crate)).toBe(true);
	for (const payload of [buildSessionPayload('x', { thumbnail: false }), buildSelectionPayload('x', [box.uuid])]) {
		const text = JSON.stringify(payload);
		for (const c of copies) expect(text).not.toContain(c.uuid);
		expect(text).toContain(crate.uuid);
		expect(payload.animated.map((/** @type {any} */ e) => e.uuid)).toEqual([rig.uuid]);
	}
	expect(copies.map((c) => !!c.parent)).toEqual([true, true, true]);
});
