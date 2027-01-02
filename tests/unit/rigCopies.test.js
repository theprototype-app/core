// A duplicated rigged model is a rigged model: its own bones, its file (so it saves and reaches peers as one), its clips.
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import * as THREE from 'three';
import { get } from 'svelte/store';
/** @type {any} */ (globalThis).self = globalThis;
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/commandsHandler.svelte.js', () => ({ sendObject: () => {}, sendObjects: () => {} }));
vi.mock('../../src/lib/ktx2Twins', async () => {
	const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
	return { parseGltfSceneSafe: (/** @type {any} */ b) => new Promise((r, j) => new GLTFLoader().parse(b, '', r, j)) };
});
const anim = await import('../../src/lib/animatedImports');
const { duplicateObject, applyRemoteDuplicate } = await import('../../src/lib/objectActions.js');
const { objectsGroup, selectedObject } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const { rememberArrays } = await import('../../src/lib/cinematic/mainContext.js');

const file = fs.readFileSync(new URL('../../static/avatars/knight.glb', import.meta.url));
const bytes = () => file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
/** @type {any} */ let group;
/** @type {any[]} */ let sent;
const find = (/** @type {string} */ uuid) => group.getObjectByProperty('uuid', uuid);
async function place(extra = {}) {
	await anim.applyObjectFile({ uuid: 'rig-1', name: 'Knight', buffer: bytes(), ...extra });
	return find('rig-1');
}
/** @param {any} root @returns {any[]} */
const skins = (root) => {
	/** @type {any[]} */
	const out = [];
	root.traverse((/** @type {any} */ o) => o.isSkinnedMesh && out.push(o));
	return out;
};
const under = (/** @type {any} */ o, /** @type {any} */ root) => {
	for (; o; o = o.parent) if (o === root) return true;
	return false;
};
/** a model with one clip that holds its arm at y = 4 @param {string} name '' = the part has no name: its track holds the uuid */
function clipped(name = 'arm') {
	const o = new THREE.Group();
	const arm = new THREE.Group();
	arm.name = name;
	o.add(arm);
	group.add(o);
	anim.registerAnimatedImport(o, [new THREE.AnimationClip('Go', 1, [new THREE.NumberKeyframeTrack((name || arm.uuid) + '.position[y]', [0, 1], [4, 4])])], bytes());
	return o;
}
// a copy's materials start a lazy part of the app: let it land, or it loads after this file is torn down
afterAll(() => vi.dynamicImportSettled());
beforeEach(() => {
	anim.dropAllAnimatedImports();
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	/** @type {any} */ (peers).set({ peer: { id: 'me' }, connections: {}, send: (/** @type {any} */ m) => sent.push(m) });
});

describe('a duplicated rigged model', () => {
	it('stands on its own bones, here and for a peer', async () => {
		const root = await place();
		const copy = duplicateObject(root.uuid, { select: false });
		const uuids = sent.find((m) => m.type === 'duplicate').uuids.map((/** @type {string} */ u) => 'peer-' + u);
		applyRemoteDuplicate(root.uuid, uuids, 'Knight copy', [3, 0, 0]);
		const theirs = find('peer-' + copy.uuid);
		for (const c of [copy, theirs]) {
			expect(skins(c).length).toBe(skins(root).length);
			for (const mesh of skins(c)) for (const bone of mesh.skeleton.bones) expect(under(bone, c)).toBe(true);
			expect(new Set(skins(c).map((m) => m.skeleton)).size).toBe(new Set(skins(root).map((m) => m.skeleton)).size);
			expect(anim.hasAnimatedImport(c.uuid)).toBe(true);
			expect(anim.clipInfo(c.uuid)).toEqual(anim.clipInfo(root.uuid));
		}
		for (const mesh of skins(root)) for (const bone of mesh.skeleton.bones) expect(under(bone, root)).toBe(true);
	});
	it('is saved with its file, also from inside a duplicated group', async () => {
		const box = new THREE.Group();
		group.add(box);
		const root = await place({ parent: box.uuid });
		expect(root.parent).toBe(box);
		const copy = duplicateObject(box.uuid, { select: false });
		const saved = anim.animatedImportsSnapshot(group);
		expect(saved.map((e) => e.parent)).toEqual([box.uuid, copy.uuid]);
		expect(saved[1].bytes.length).toBe(saved[0].bytes.length);
	});
	it.each(['arm', ''])('plays what the first one plays, on its own (part "%s")', (name) => {
		const o = clipped(name);
		anim.setAnimationState(o.uuid, { clip: 'Go', playing: true });
		anim.tickAnimatedMixers();
		const copy = duplicateObject(o.uuid, { select: false });
		expect(copy.children[0].position.y).toBe(0); // from rest, not from the frame it was copied in
		anim.setAnimationState(o.uuid, { playing: false });
		o.children[0].position.y = 0;
		anim.tickAnimatedMixers();
		expect(copy.children[0].position.y).toBe(4);
		expect(o.children[0].position.y).toBe(0);
	});
	it('a part copied without its bones stays on the model they are in', async () => {
		const root = await place();
		const part = skins(root).find((m) => !m.skeleton.bones.some((/** @type {any} */ b) => under(b, m)));
		const copy = duplicateObject(part.uuid, { select: false });
		expect(copy.skeleton).toBe(part.skeleton);
		expect(anim.hasAnimatedImport(copy.uuid)).toBe(false);
	});
});

describe('new bytes for a model', () => {
	it('a file that cannot be read leaves the model as it was', async () => {
		const root = await place();
		expect(await anim.replaceAnimatedBytes(root.uuid, new ArrayBuffer(64))).toBe(false);
		expect(find('rig-1')).toBe(root);
		expect(anim.hasAnimatedImport('rig-1')).toBe(true);
	});
	it('the selection goes over to the model now standing', async () => {
		const root = await place();
		/** @type {any} */ (selectedObject).set(root);
		expect(await anim.replaceAnimatedBytes(root.uuid, bytes())).toBe(true);
		expect(find('rig-1')).not.toBe(root);
		expect(get(selectedObject)).toBe(find('rig-1'));
	});
	it('deleted while the file is read: it does not come back', async () => {
		const root = await place();
		const job = anim.replaceAnimatedBytes(root.uuid, bytes());
		group.remove(root);
		expect(await job).toBe(false);
		expect(find('rig-1')).toBeUndefined();
	});
});

describe('bone numbers in the Cinematic view', () => {
	it('a copy and a snapshot made there keep the 16 bit kind; leaving takes the overrides off', () => {
		const backend = { attributeUtils: { createAttribute: (/** @type {any} */ a) => void (a.array = new Uint32Array(a.array)) } };
		const back = rememberArrays({ backend });
		const g = new THREE.BufferGeometry();
		g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array([1, 2, 3, 4]), 4));
		const a = /** @type {any} */ (g.attributes.skinIndex);
		backend.attributeUtils.createAttribute(a);
		expect(a.array).toBeInstanceOf(Uint32Array);
		expect(g.clone().attributes.skinIndex.array).toEqual(new Uint16Array([1, 2, 3, 4]));
		expect(/** @type {any} */ (g.toJSON()).data.attributes.skinIndex.type).toBe('Uint16Array');
		expect(back()).toBe(1);
		expect(a.array).toEqual(new Uint16Array([1, 2, 3, 4]));
		expect(Object.hasOwn(a, 'clone') || Object.hasOwn(a, 'toJSON')).toBe(false);
	});
});
