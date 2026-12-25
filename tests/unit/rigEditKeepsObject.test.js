// @ts-nocheck
// A rig edit rewrites the model's file and parses it again at the same uuid. Everything a person set on
// the OBJECT (its group, physics, colliders, constraints) has to come through that, here and on every peer.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
globalThis.self = globalThis;
globalThis.$state ??= Object.assign((v) => v, { raw: (v) => v });
const anim = await import('../../src/lib/animatedImports');
const { objectsGroup, globalScene } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const { undo, redo } = await import('../../src/lib/history');
await import('../../src/lib/objectActions'); // the undo of an object's rows (always loaded in the app)
const { renameBone } = await import('../../src/lib/rig/rigOps.js');
const { appendAccessor, writeGlb } = await import('../../src/lib/download/glbEdit.js');

const ID = '11111111-2222-4333-8444-555555555555';
const PARENT = '99999999-2222-4333-8444-555555555555';
const ROWS = {
	physics: { type: 'dynamic', mass: 3 },
	colliders: [{ shape: 'box', size: [1, 2, 1] }],
	constraints: [{ id: 'c1', kind: 'limit', bone: 'B', axes: [true, false, false] }]
};

/** one skinned triangle on the bones A > B */
function glb() {
	const doc = { json: { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }] }, bin: new Uint8Array(0) };
	const POSITION = appendAccessor(doc, Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]), 'VEC3');
	Object.assign(doc.json.accessors[POSITION], { min: [0, 0, 0], max: [1, 1, 0] });
	const JOINTS_0 = appendAccessor(doc, Uint16Array.from([0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0]), 'VEC4');
	const WEIGHTS_0 = appendAccessor(doc, Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0]), 'VEC4');
	const inverse = new Float32Array(32);
	new THREE.Matrix4().toArray(inverse, 0);
	new THREE.Matrix4().makeTranslation(0, -1, 0).toArray(inverse, 16);
	const inverseBindMatrices = appendAccessor(doc, inverse, 'MAT4');
	doc.json.nodes = [{ name: 'Armature', children: [1, 3] }, { name: 'A', children: [2] }, { name: 'B', translation: [0, 1, 0] }, { name: 'Skin', mesh: 0, skin: 0 }];
	doc.json.meshes = [{ primitives: [{ attributes: { POSITION, JOINTS_0, WEIGHTS_0 } }] }];
	doc.json.skins = [{ joints: [1, 2], inverseBindMatrices }];
	return writeGlb(doc).buffer;
}

let group, sent;
const root = () => group.getObjectByProperty('uuid', ID);
const hasBone = (name) => !!root()?.getObjectByName(name);
const files = () => sent.filter((m) => m.type === 'objectfile');
const kept = () => ({
	parent: root().parent?.uuid,
	pos: root().position.toArray(),
	physics: root().userData.physics,
	colliders: root().userData.colliders,
	constraints: root().userData.constraints
});
const WANTED = { parent: PARENT, pos: [1, 0, 0], ...ROWS };

function freshScene() {
	anim.dropAllAnimatedImports();
	group = new THREE.Group();
	objectsGroup.set(group);
	const scene = new THREE.Scene();
	scene.add(group);
	globalScene.set(scene);
	const parent = new THREE.Group();
	parent.uuid = PARENT;
	parent.position.set(5, 0, 0);
	group.add(parent);
}

const edit = async () => {
	const bytes = renameBone(anim.animatedImportPayload(ID), 'A', 'Hip');
	expect(await anim.replaceAnimatedBytes(ID, bytes.slice().buffer, { label: 'rename bone' })).toBe(true);
	expect(hasBone('Hip')).toBe(true);
};

beforeEach(async () => {
	sent = [];
	peers.set({ peer: { id: 'me' }, connections: {}, send: (m) => void sent.push(m) });
	freshScene();
	await anim.applyObjectFile({ uuid: ID, name: 'Rig', kind: 'gltf', buffer: glb(), pos: [1, 0, 0], parent: PARENT, userData: structuredClone(ROWS) });
	expect(kept()).toEqual(WANTED); // the premise: it stands in the group with its rows
	sent.length = 0;
});

describe('a rig edit keeps what was set on the object', () => {
	it('here', async () => {
		await edit();
		expect(kept()).toEqual(WANTED);
	});

	it('in the file every peer gets, and on a peer that applies it', async () => {
		await edit();
		expect(files()).toHaveLength(1);
		const message = files()[0];
		expect({ replace: message.replace, parent: message.parent, userData: message.userData }).toEqual({ replace: true, parent: PARENT, userData: expect.objectContaining(ROWS) });
		freshScene();
		await anim.applyObjectFile(message, { inbound: true });
		expect(kept()).toEqual(WANTED);
	});

	it('through undo and redo', async () => {
		await edit();
		sent.length = 0;
		undo();
		await vi.waitFor(() => expect(hasBone('A')).toBe(true));
		expect(kept()).toEqual(WANTED);
		await vi.waitFor(() => expect(files()).toHaveLength(1));
		redo();
		await vi.waitFor(() => expect(hasBone('Hip')).toBe(true));
		expect(kept()).toEqual(WANTED);
		await vi.waitFor(() => expect(files()).toHaveLength(2));
		for (const m of files()) expect({ parent: m.parent, physics: m.userData?.physics }).toEqual({ parent: PARENT, physics: ROWS.physics });
	});

	it('undo gives back the file only: a change made after the edit stays', async () => {
		await edit();
		root().userData.physics = { type: 'static' };
		group.add(root()); // moved out of its group
		undo();
		await vi.waitFor(() => expect(hasBone('A')).toBe(true));
		expect(root().userData.physics).toEqual({ type: 'static' });
		expect(root().parent).toBe(group);
	});

	it('a draft stays a draft through the edit and its undo, and the file never carries the flag', async () => {
		root().userData.__localOnly = true;
		await edit();
		expect(root().userData.__localOnly).toBe(true);
		undo();
		await vi.waitFor(() => expect(hasBone('A')).toBe(true));
		expect(root().userData.__localOnly).toBe(true);
		for (const m of files()) expect(m.userData).not.toHaveProperty('__localOnly');
	});

	it('a model at the scene root names no parent', async () => {
		group.add(root());
		await edit();
		expect(root().parent).toBe(group);
		expect(files()[0]).not.toHaveProperty('parent');
	});
});

describe('the rig tool: remove all on one bone', () => {
	const limit = (id, bone) => ({ id, kind: 'limit', bone, axes: [true, false, false] });
	const ids = () => (root().userData.constraints ?? []).map((c) => c.id);

	it.each([
		['B', ['b'], ['a', 'skin']],
		['A', ['a', 'b'], ['skin']] // the bone and what hangs on it
	])('%s: the constraints of the other bones stay, one undo step brings the rest back', async (object, gone, left) => {
		const { runRig } = await import('../../src/lib/ai/rigToolsRun.js');
		root().userData.constraints = [limit('a', 'A'), limit('b', 'B'), limit('skin', 'Skin')];
		const answer = await runRig({ action: 'remove', object, all: true });
		expect(answer.removed.map((c) => c.id)).toEqual(gone);
		expect(ids()).toEqual(left);
		undo();
		expect(ids()).toEqual(['a', 'b', 'skin']);
	});
});
