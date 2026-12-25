// Undo and redo of a rigged model's delete / import bring back the model itself: its clips play, its file is saved and sent.
import { beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
/** @type {any} */ (globalThis).self = globalThis;
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
const groups = vi.hoisted(() => /** @type {any[]} */ ([]));
vi.mock('../../src/lib/commandsHandler.svelte.js', () => ({ sendObject: () => {}, sendObjects: (/** @type {any} */ _to, /** @type {any} */ o) => groups.push(o) }));
const anim = await import('../../src/lib/animatedImports');
const { deleteObjectsByUuid } = await import('../../src/lib/objectActions.js');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const { undo, redo, undoStack, recordEntry } = await import('../../src/lib/history.js');
await import('../../src/lib/heldModels.js');

/** @type {any} */ let group;
/** @type {any[]} */ let sent;
/** @param {any} parent @param {number} [points] */
function clipped(parent, points = 0) {
	const o = new THREE.Group();
	const arm = new THREE.Group();
	arm.name = 'arm';
	o.add(arm);
	if (points) {
		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points * 3).fill(0.123456), 3));
		const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
		const bone = new THREE.Bone();
		mesh.add(bone);
		mesh.bind(new THREE.Skeleton([bone]));
		o.add(mesh);
	}
	parent.add(o);
	anim.registerAnimatedImport(o, [new THREE.AnimationClip('Go', 1, [new THREE.NumberKeyframeTrack('arm.position[y]', [0, 1], [4, 5])])], new ArrayBuffer(128));
	return o;
}
// the clip runs from 4 to 5 (a mixer writes only what changed)
const armY = async (/** @type {string} */ uuid) => {
	const arm = group.getObjectByProperty('uuid', uuid).getObjectByName('arm');
	arm.position.y = 0;
	await new Promise((r) => setTimeout(r, 5)); // the clock moves on, so the value differs
	anim.tickAnimatedMixers();
	return Math.floor(arm.position.y);
};
const play = (/** @type {string} */ uuid) => anim.setAnimationState(uuid, { clip: 'Go', playing: true });
beforeEach(() => {
	anim.dropAllAnimatedImports();
	group = new THREE.Group();
	new THREE.Scene().add(group);
	objectsGroup.set(group);
	sent = [];
	groups.length = 0;
	/** @type {any} */ (peers).set({ peer: { id: 'me' }, connections: {}, send: (/** @type {any} */ m) => sent.push(m) });
	undoStack.set([]);
});

it('delete, undo, redo, undo: it plays, and peers get its file', async () => {
	const o = clipped(group);
	for (let i = 0; i < 2; i++) {
		if (i) await redo();
		else deleteObjectsByUuid([o.uuid]);
		expect(group.children).toHaveLength(0);
		sent.length = 0;
		await undo();
		expect(sent.map((m) => m.type)).toContain('objectfile');
		expect(sent.map((m) => m.type)).not.toContain('object');
		play(o.uuid);
		expect(await armY(o.uuid)).toBe(4);
	}
});
it('a very big one has its undo step too', async () => {
	const o = clipped(group, 400000);
	deleteObjectsByUuid([o.uuid]);
	expect(get(undoStack)).toHaveLength(1);
	await undo();
	expect(group.children[0]).toBe(o);
});
it('inside a deleted group, beside a lamp: the model in it is alive again', async () => {
	const box = new THREE.Group();
	group.add(box);
	const o = clipped(box);
	box.add(new THREE.PointLight());
	deleteObjectsByUuid([box.uuid]);
	await undo();
	expect(groups).toEqual([box]);
	play(o.uuid);
	expect(await armY(o.uuid)).toBe(4);
	expect(anim.animatedImportsSnapshot(group)).toHaveLength(1);
});
it('its mixer was dropped meanwhile: the model gets a new one', async () => {
	const o = clipped(group);
	play(o.uuid);
	deleteObjectsByUuid([o.uuid]);
	anim.dropAnimatedImport(o.uuid);
	await undo();
	expect(anim.hasAnimatedImport(o.uuid)).toBe(true);
	expect(anim.animationState(o.uuid)?.playing).toBe(true);
	expect(await armY(o.uuid)).toBe(4);
});
it('import undone and redone: turn, scale, rows and parent are as they were, and the next redo finds it', async () => {
	const box = new THREE.Group();
	group.add(box);
	const o = clipped(box);
	anim.recordAnimatedImport(o);
	o.rotation.y = 1;
	o.scale.setScalar(2);
	o.userData.physics = { type: 'fixed' };
	const at = (/** @type {number} */ x) => ({ pos: [x, 0, 0], rot: [0, 1, 0], scale: [2, 2, 2] });
	recordEntry({ uuid: o.uuid, before: at(0), after: at(3) });
	o.position.x = 3;
	undo();
	undo();
	expect(box.children).toHaveLength(0);
	redo();
	redo();
	expect(box.children[0]).toBe(o);
	expect([o.position.x, o.rotation.y, o.scale.x, o.userData.physics]).toEqual([3, 1, 2, { type: 'fixed' }]);
	expect(sent.filter((m) => m.type === 'objectfile')).toHaveLength(1);
});
it('a deleted model is not posed any more', () => {
	const o = clipped(group);
	play(o.uuid);
	deleteObjectsByUuid([o.uuid]);
	o.children[0].position.y = 0;
	anim.tickAnimatedMixers();
	expect(o.children[0].position.y).toBe(0);
});
