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

describe('objects put inside a rigged model', () => {
	const put = (seat, at = [1, 2, 3]) => {
		const o = new THREE.Group();
		o.position.fromArray(at);
		o.name = 'guest';
		seat.add(o);
		return o;
	};
	const move = async (name = 'Hip') => anim.replaceAnimatedBytes(ID, renameBone(anim.animatedImportPayload(ID), 'A', name).slice().buffer, { label: 'rename bone' });
	const landed = (n) => vi.waitFor(() => expect(files()).toHaveLength(n));

	it('live through an edit, its undo and its redo: the same object, in the same place', async () => {
		const box = put(root());
		const inside = put(box);
		const held = put(root().getObjectByName('B'));
		const same = () => {
			expect(group.getObjectByProperty('uuid', box.uuid)).toBe(box);
			expect(box.parent).toBe(root());
			expect(inside.parent).toBe(box);
			expect(held.parent).toBe(root().getObjectByName('B'));
			expect([box, held].map((o) => o.position.toArray())).toEqual([[1, 2, 3], [1, 2, 3]]);
			expect(group.children.map((o) => o.uuid)).toEqual([PARENT]); // nothing left behind
			expect(root().parent.children).toHaveLength(1);
		};
		sent.length = 0;
		expect(await move()).toBe(true);
		same();
		undo();
		await landed(2);
		same();
		redo();
		await landed(3);
		same();
	});

	it('another rigged model lives through it as well, with its file', async () => {
		const RIDER = '55555555-2222-4333-8444-555555555555';
		await anim.applyObjectFile({ uuid: RIDER, name: 'rider', kind: 'gltf', buffer: glb(), parent: ID });
		const rider = group.getObjectByProperty('uuid', RIDER);
		expect(rider.parent).toBe(root());
		await move();
		expect(group.getObjectByProperty('uuid', RIDER)).toBe(rider);
		expect(rider.parent).toBe(root());
		expect(anim.hasAnimatedImport(RIDER)).toBe(true);
	});

	it('one on a bone that is deleted stays in the model, where it stood', async () => {
		const { deleteBone } = await import('../../src/lib/rig/rigOps.js');
		const held = put(root().getObjectByName('B'));
		group.updateMatrixWorld(true);
		const stood = held.getWorldPosition(new THREE.Vector3()).toArray();
		await anim.replaceAnimatedBytes(ID, deleteBone(anim.animatedImportPayload(ID), 'B').slice().buffer);
		expect(held.parent).toBe(root());
		held.getWorldPosition(new THREE.Vector3()).toArray().forEach((v, i) => expect(v).toBeCloseTo(stood[i], 5));
	});

	it('on a peer that gets the new file too, and one moved or taken out while it is read keeps that', async () => {
		const [box, out] = [put(root()), put(root())];
		sent.length = 0;
		await move();
		const file = files()[0];
		const reading = anim.applyObjectFile({ ...file, buffer: file.buffer.slice(0) }, { inbound: true });
		expect(group.getObjectByProperty('uuid', box.uuid)).toBe(box); // still in the scene meanwhile
		box.position.x = 9;
		group.add(out);
		await reading;
		expect([box.parent, box.position.x, out.parent]).toEqual([root(), 9, group]);
	});

	it('a model deleted while its new file is read takes them with it', async () => {
		const box = put(root());
		sent.length = 0;
		const file = { uuid: ID, replace: true, kind: 'gltf', buffer: anim.animatedImportPayload(ID).slice(0), parent: PARENT };
		const reading = anim.applyObjectFile(file, { inbound: true });
		root().removeFromParent(); // as the delete of a peer does
		anim.forgetArriving(ID);
		await reading;
		expect(root()).toBeUndefined();
		expect(group.getObjectByProperty('uuid', box.uuid)).toBeUndefined();
	});
});

it('a hidden model stays hidden through an edit and its undo, here and on a peer that gets the file', async () => {
	root().visible = false;
	sent.length = 0;
	await edit();
	expect(root().visible).toBe(false);
	undo();
	await vi.waitFor(() => expect(files()).toHaveLength(2));
	expect(root().visible).toBe(false);
	expect(files().map((f) => f.visible)).toEqual([false, false]);
	await anim.applyObjectFile({ ...files()[0], buffer: files()[0].buffer.slice(0) }, { inbound: true });
	expect(root().visible).toBe(false);
	root().visible = true;
	expect(await anim.replaceAnimatedBytes(ID, anim.animatedImportPayload(ID))).toBe(true);
	expect(root().visible).toBe(true);
	expect('visible' in files().at(-1)).toBe(false);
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

describe('constraints follow a bone that is renamed or deleted', () => {
	const OTHER = '77777777-2222-4333-8444-555555555555';
	const limit = (id, bone) => ({ id, kind: 'limit', bone, axes: [true, false, false] });
	const leg = (foot) => ({ foot, home: [0, 0, 0] });
	const own = () => (root().userData.constraints ?? []).map((c) => [c.id, c.bone ?? '']);
	const walk = () => root().userData.constraints.find((c) => c.kind === 'walk');
	const other = () => group.getObjectByProperty('uuid', OTHER);
	const aims = () => other().userData.constraints.map((c) => [c.id, c.target?.bone ?? '', c.pole?.bone ?? '', c.end?.bone ?? '']);
	const steps = () => get(undoStack).length;
	let rig, undoStack;

	beforeEach(async () => {
		rig = await import('../../src/lib/rig/rigFixes.js');
		({ undoStack } = await import('../../src/lib/history'));
		rig.closeSession('');
		root().userData.constraints = [limit('a', 'A'), limit('b', 'B'), { id: 'w', kind: 'walk', hull: 'B', legs: [leg('A'), leg('B')] }, limit('b2', 'B')];
		const box = new THREE.Group();
		box.uuid = OTHER;
		box.userData.constraints = [
			{ id: 't', kind: 'lookat', target: { uuid: ID, bone: 'B' } },
			{ id: 'p', kind: 'ik2', target: { uuid: ID, bone: 'A' }, pole: { uuid: ID, bone: 'B' } },
			{ id: 's', kind: 'stroke', target: { uuid: ID }, end: { uuid: ID, bone: 'B' } },
			{ id: 'x', kind: 'lookat', target: { uuid: PARENT, bone: 'B' } } // another object's B
		];
		group.add(box);
		sent.length = 0;
	});

	it('rename: every constraint that named it names the new one, in one step, here and for peers', async () => {
		const before = steps();
		expect(await rig.renameBone(ID, 'B', 'Left Hand')).toBe(true);
		const name = root().getObjectByName('Left_Hand')?.name; // as the parser writes it
		expect(name).toBe('Left_Hand');
		const wantOwn = [['a', 'A'], ['b', name], ['w', ''], ['b2', name]];
		const wantAims = [['t', name, '', ''], ['p', 'A', name, ''], ['s', '', '', name], ['x', 'B', '', '']];
		expect(own()).toEqual(wantOwn);
		expect({ hull: walk().hull, feet: walk().legs.map((l) => l.foot) }).toEqual({ hull: name, feet: ['A', name] });
		expect(aims()).toEqual(wantAims);
		expect(steps()).toBe(before + 1);
		expect(files()).toHaveLength(1);
		expect(files()[0].userData.constraints.map((c) => [c.id, c.bone])).toEqual(wantOwn);
		const params = sent.filter((m) => m.type === 'objectparams' && m.parameter === 'constraints');
		expect(params.map((m) => m.uuid)).toEqual([OTHER]); // the model's own list rides its file

		undo();
		await vi.waitFor(() => expect(files()).toHaveLength(2));
		expect(hasBone('B')).toBe(true);
		expect(own()).toEqual([['a', 'A'], ['b', 'B'], ['w', ''], ['b2', 'B']]);
		expect({ hull: walk().hull, feet: walk().legs.map((l) => l.foot) }).toEqual({ hull: 'B', feet: ['A', 'B'] });
		expect(aims()).toEqual([['t', 'B', '', ''], ['p', 'A', 'B', ''], ['s', '', '', 'B'], ['x', 'B', '', '']]);
		redo();
		await vi.waitFor(() => expect(files()).toHaveLength(3));
		expect(own()).toEqual(wantOwn);
		expect(aims()).toEqual(wantAims);
	});

	it('delete: its constraints go and come back in their places; the rest, and aims at it, are left alone', async () => {
		const before = steps();
		const aimed = aims();
		expect(await rig.deleteBone(ID, 'B')).toBe(true);
		expect(hasBone('B')).toBe(false);
		expect(own()).toEqual([['a', 'A'], ['w', '']]);
		expect(files()[0].userData.constraints.map((c) => c.id)).toEqual(['a', 'w']);
		expect(aims()).toEqual(aimed);
		expect(steps()).toBe(before + 1);
		undo();
		await vi.waitFor(() => expect(files()).toHaveLength(2));
		expect(own()).toEqual([['a', 'A'], ['b', 'B'], ['w', ''], ['b2', 'B']]);
		redo();
		await vi.waitFor(() => expect(files()).toHaveLength(3));
		expect(own()).toEqual([['a', 'A'], ['w', '']]);
	});

	it('undo leaves what was changed since', async () => {
		await rig.renameBone(ID, 'B', 'Hand');
		root().userData.constraints = [...root().userData.constraints.filter((c) => c.id !== 'a'), { ...limit('late', 'A'), mute: true }];
		undo();
		await vi.waitFor(() => expect(files()).toHaveLength(2));
		expect(own()).toEqual([['b', 'B'], ['w', ''], ['b2', 'B'], ['late', 'A']]);
	});

	it('an object that hangs on the bone follows a rename, its undo and its redo', async () => {
		const spec = (uuid) => ({ uuid, socket: 'B', offset: [0, 0, 0, 0, 0, 0, 1] });
		const sword = new THREE.Group();
		const lamp = new THREE.Group();
		group.add(sword, lamp);
		anim.attachToSocket(sword.uuid, null, null, { spec: spec(ID), record: false });
		anim.attachToSocket(lamp.uuid, null, null, { spec: spec(PARENT), record: false }); // another model's B
		sent.length = 0;
		const held = () => [sword, lamp].map((o) => o.userData.attachTo.socket);
		const before = steps();
		await rig.renameBone(ID, 'B', 'Left Hand');
		expect(held()).toEqual(['Left_Hand', 'B']);
		expect(sent.filter((m) => m.parameter === 'attachTo').map((m) => [m.uuid, m.attachTo.socket])).toEqual([[sword.uuid, 'Left_Hand']]);
		expect(steps()).toBe(before + 1);
		undo();
		await vi.waitFor(() => expect(files()).toHaveLength(2));
		expect(held()).toEqual(['B', 'B']);
		redo();
		await vi.waitFor(() => expect(files()).toHaveLength(3));
		expect(held()).toEqual(['Left_Hand', 'B']);
	});

	it('the humanoid map follows a rename, its undo and its redo, in the file every peer gets', async () => {
		root().userData.character = { map: { hips: 'A', spine: 'B' } };
		const map = () => root().userData.character.map;
		await rig.renameBone(ID, 'B', 'Hand');
		expect(map()).toEqual({ hips: 'A', spine: 'Hand' });
		undo();
		await vi.waitFor(() => expect(files()).toHaveLength(2));
		expect(map()).toEqual({ hips: 'A', spine: 'B' });
		redo();
		await vi.waitFor(() => expect(files()).toHaveLength(3));
		expect(map()).toEqual({ hips: 'A', spine: 'Hand' });
		expect(files().map((f) => f.character.map.spine)).toEqual(['Hand', 'B', 'Hand']);
		await rig.renameBone(ID, 'Hand', 'Left Hand'); // the name as the parser writes it, which the map is read by
		expect(map().spine).toBe('Left_Hand');
	});
});

describe('edits that come close together', () => {
	it('a rename and an edit after it, both undone at once: the constraints name the bone that is there', async () => {
		const rig = await import('../../src/lib/rig/rigFixes.js');
		const bone = () => root().userData.constraints[0].bone;
		await rig.renameBone(ID, 'B', 'Hand');
		await rig.moveBone(ID, 'A', [0, 0.5, 0]);
		await rig.renameBone(ID, 'A', 'Hip');
		expect(bone()).toBe('Hand');
		sent.length = 0;
		undo();
		undo();
		undo();
		await vi.waitFor(() => expect(files()).toHaveLength(3));
		expect([hasBone('A'), hasBone('B'), bone()]).toEqual([true, true, 'B']);
		redo();
		redo();
		redo();
		await vi.waitFor(() => expect(files()).toHaveLength(6));
		expect([hasBone('Hip'), hasBone('Hand'), bone()]).toEqual([true, true, 'Hand']);
	});

	it('a copy made while the new file is read here gets the new file too, and keeps what is its own', async () => {
		sent.length = 0;
		const old = anim.animatedImportPayload(ID);
		await edit();
		const { buffer, ...file } = files()[0];
		await anim.applyObjectFile({ ...structuredClone(file), buffer: old.slice(0), replace: true }, { inbound: true });
		expect(hasBone('A')).toBe(true);
		const reading = anim.applyObjectFile({ ...structuredClone(file), buffer: buffer.slice(0) }, { inbound: true });
		const twins = new Map();
		const copy = root().clone(true);
		const pair = (a, b) => (twins.set(a, b), a.children.forEach((c, i) => pair(c, b.children[i])));
		pair(root(), copy);
		copy.name = 'Second';
		copy.position.x = 4;
		group.add(copy);
		anim.copyAnimatedImports(twins);
		await reading;
		const now = () => group.getObjectByProperty('uuid', copy.uuid);
		await vi.waitFor(() => expect(now().getObjectByName('Hip')).toBeTruthy());
		expect([now().name, now().position.x, root().name]).toEqual(['Second', 4, file.name]);
		expect(new Uint8Array(anim.animatedImportPayload(copy.uuid))).toEqual(new Uint8Array(buffer));
	});

	it('undo of a rig edit takes the edit off the record of how the model was made', async () => {
		const rig = await import('../../src/lib/rig/rigFixes.js');
		const made = () => (root().userData.provenance ?? []).map((p) => p.model);
		root().userData.provenance = [{ tool: 'import', model: 'GLB', date: '2026-01-01T00:00:00Z' }];
		sent.length = 0;
		await rig.renameBone(ID, 'B', 'Hand');
		expect(made()).toEqual(['GLB', 'rename bone']);
		undo();
		await vi.waitFor(() => expect(files()).toHaveLength(2));
		expect(made()).toEqual(['GLB']);
		redo();
		await vi.waitFor(() => expect(files()).toHaveLength(3));
		expect(made()).toEqual(['GLB', 'rename bone']);
		expect(files().map((f) => f.provenance.length)).toEqual([2, 1, 2]);
	});

	it('what somebody sets on the model while its new file is read here is newer than the file', async () => {
		sent.length = 0;
		await edit();
		const { buffer, ...file } = files()[0];
		const read = async (change) => {
			const reading = anim.applyObjectFile({ ...structuredClone(file), buffer: buffer.slice(0) }, { inbound: true });
			change(root());
			await reading;
			return root();
		};
		const after = await read((o) => {
			o.name = 'New name';
			o.position.x = 7;
			o.visible = false;
			o.userData.physics = { type: 'static' };
			o.userData.fur = { preset: 'fox' };
			o.userData.character = { map: { head: 'B' } };
			delete o.userData.colliders;
		});
		expect(after.userData).toMatchObject({ physics: { type: 'static' }, fur: { preset: 'fox' }, character: { map: { head: 'B' } }, constraints: ROWS.constraints });
		expect([after.name, after.position.x, after.visible, 'colliders' in after.userData]).toEqual(['New name', 7, false, false]);
		file.visible = false;
		expect((await read((o) => (o.visible = true))).visible).toBe(true);
		expect((await read((o) => group.add(o))).parent).toBe(group); // taken out of its group
		// nothing set meanwhile: the file has the word, also over what stood here before
		root().userData.physics = { type: 'kinematic' };
		expect((await read(() => {})).userData.physics).toEqual(ROWS.physics);
	});
});

describe('an object an older version let stand inside a model', () => {
	const box = (name, at = [0, 1, 0]) => {
		const o = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		o.name = name;
		o.position.fromArray(at);
		return o;
	};
	/** the still copy of the model a crash copy (or a group in a save) holds, with what stood inside */
	const twin = () => {
		const copy = root().clone(true);
		copy.uuid = ID;
		return copy;
	};
	const restore = async (still) => {
		const entry = anim.animatedImportEntry(root());
		const bytes = Buffer.from(anim.animatedImportPayload(ID)).toString('base64');
		root().removeFromParent();
		anim.dropAnimatedImport(ID);
		group.add(still);
		await anim.animatedImportsRestore([{ ...entry, bytes }], false);
	};

	it('is kept when the file takes the place of the still copy, follows its part, and is an object of its own', async () => {
		const still = twin();
		const [hat, lamp, group2] = [box('Hat'), box('Lamp_2'), new THREE.Group()];
		group2.name = 'Bag';
		group2.add(box('Strap'));
		still.getObjectByName('B').add(hat);
		still.add(lamp, group2);
		await restore(still);
		expect([hat, lamp, group2].map((o) => o.parent)).toEqual([group, group, group]);
		expect([hat, lamp, group2].map((o) => [o.userData.attachTo.uuid, o.userData.attachTo.socket])).toEqual([[ID, 'B'], [ID, ''], [ID, '']]);
		expect(hat.userData.attachTo.offset.slice(0, 3).map((v) => +v.toFixed(4))).toEqual([0, 1, 0]);
		expect(group.children.filter((o) => o.isMesh || o.name === 'Bag')).toHaveLength(3); // no still part of the model beside it
		expect(root().getObjectByName('Skin')).toBeTruthy();
	});

	it('a part of the model is never taken for one, whatever the writer did to its name', async () => {
		const still = twin();
		const skin = still.getObjectByName('Skin');
		const plain = box('Skin_1');
		skin.parent.add(plain);
		skin.removeFromParent();
		const before = group.children.length;
		await restore(still);
		expect(group.children.length).toBe(before);
		expect(plain.parent).not.toBe(group);
	});

	it('one a person on an older version puts inside follows here', () => {
		const hat = box('Hat', [0, 3, 0]);
		root().getObjectByName('B').attach(hat);
		expect(anim.hangOnModel(hat.uuid)).toBe(true);
		expect([hat.parent, hat.userData.attachTo.socket]).toEqual([group, 'B']);
		expect(anim.hangOnModel(hat.uuid)).toBe(false);
		expect(anim.hangOnModel(root().getObjectByName('Skin').uuid)).toBe(false); // its own part stays
	});
});
