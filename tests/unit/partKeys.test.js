// 199 subpart-anim: an authored animation on an inner node of a model that is saved as its file (its inner
// uuids are each parse's own) is found again by the node's address: after a save is opened, and from a peer.
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../src/stores/sceneStore';
import { setReparsedRootTest, partAddressOf, nodeAtAddress, normalizePartAddress } from '../../src/lib/partKeys.js';
import { animations, editSet, getAnimSet, animationsSnapshot, animationsRestore, resolvePartSets, applyAnimData } from '../../src/lib/animationPreview.js';

const ROOT = 'root-0000';
/** one parse of the model: the same root uuid, fresh inner uuids */
function parse() {
	const root = new THREE.Group();
	root.uuid = ROOT;
	root.name = 'Crate';
	const scene = new THREE.Object3D();
	scene.name = 'Crate';
	const lid = new THREE.Mesh();
	lid.name = 'Lid';
	const base = new THREE.Mesh();
	base.name = 'Base';
	scene.add(lid, base);
	root.add(scene);
	return { root, lid, base };
}
const turn = (/** @type {any} */ set) => {
	set.clips[set.active].tracks = [{ channel: 'rot.z', keys: [{ t: 0, v: 0 }, { t: 1, v: 1.5 }] }];
	return set;
};
/** @type {THREE.Group} */
let group;

beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(/** @type {any} */ (group));
	animations.set({});
	setReparsedRootTest((uuid) => uuid === ROOT);
});

describe('a part address', () => {
	it('names an inner node of a re-parsed model by names and indexes, and nothing else', () => {
		const { root, lid, base } = parse();
		group.add(root);
		expect(partAddressOf(lid)).toEqual({ root: ROOT, path: ['Crate', 'Lid'], at: [0, 0] });
		expect(partAddressOf(base)?.at).toEqual([0, 1]);
		expect(partAddressOf(root)).toBeNull();
		const box = new THREE.Mesh();
		group.add(box);
		expect(partAddressOf(box)).toBeNull();
	});
	it('finds the node in another parse, and by name when the indexes moved', () => {
		const a = parse();
		const address = /** @type {any} */ (partAddressOf(a.lid));
		const b = parse();
		expect(nodeAtAddress(b.root, address)).toBe(b.lid);
		b.root.children[0].children.unshift(new THREE.Object3D()); // a helper landed ahead of the parts
		expect(nodeAtAddress(b.root, address)).toBe(b.lid);
		expect(nodeAtAddress(b.root, { ...address, path: ['Crate', 'Gone'] })).toBeNull();
	});
	it('refuses a malformed address', () => {
		expect(normalizePartAddress({ root: ROOT, path: ['a'], at: [0] })).toEqual({ root: ROOT, path: ['a'], at: [0] });
		expect(normalizePartAddress({ root: ROOT, path: ['a'], at: [-1] })?.at).toEqual([]);
		expect(normalizePartAddress({ root: 5, path: ['a'] })).toBeNull();
		expect(normalizePartAddress({ root: ROOT, path: [] })).toBeNull();
		expect(normalizePartAddress({ root: ROOT, path: [{}] })).toBeNull();
	});
});

describe('keys on a part of a re-parsed model', () => {
	it('are saved with the address and found again after the model is parsed anew', () => {
		const first = parse();
		group.add(first.root);
		editSet(first.lid.uuid, turn);
		const saved = JSON.parse(JSON.stringify(animationsSnapshot()));
		expect(saved[first.lid.uuid].part).toEqual({ root: ROOT, path: ['Crate', 'Lid'], at: [0, 0] });

		// the scene is opened again: the sets are restored first, the model's file is parsed after
		group.remove(first.root);
		animationsRestore(saved);
		expect(resolvePartSets()).toBe(0);
		const second = parse();
		group.add(second.root);
		expect(second.lid.uuid).not.toBe(first.lid.uuid);
		expect(resolvePartSets()).toBe(1);
		expect(getAnimSet(second.lid.uuid)?.clips[/** @type {any} */ (getAnimSet(second.lid.uuid)).active].tracks.length).toBe(1);
		expect(get(animations)[first.lid.uuid]).toBeUndefined();
		// and the next save keeps it, under this parse's uuid
		expect(Object.keys(animationsSnapshot())).toEqual([second.lid.uuid]);
	});
	it('a save made before the set was moved keeps it (never pruned as an orphan while its model stands)', () => {
		const first = parse();
		group.add(first.root);
		editSet(first.lid.uuid, turn);
		const saved = JSON.parse(JSON.stringify(animationsSnapshot()));
		group.remove(first.root);
		const second = parse();
		group.add(second.root);
		animationsRestore(saved);
		expect(Object.keys(animationsSnapshot())).toEqual([second.lid.uuid]);
	});
	it("a peer's set arrives on this page's own node", () => {
		const theirs = parse();
		const address = partAddressOf(theirs.lid);
		const mine = parse();
		group.add(mine.root);
		applyAnimData({ uuid: theirs.lid.uuid, part: address, anim: { clips: { c: { name: 'Turn', duration: 1, loop: 'loop', tracks: [{ channel: 'rot.z', keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }] } }, active: 'c', changedAt: 5 } });
		expect(getAnimSet(mine.lid.uuid)?.clips.c.name).toBe('Turn');
		expect(get(animations)[theirs.lid.uuid]).toBeUndefined();
		applyAnimData({ uuid: theirs.lid.uuid, part: address, anim: null });
		expect(getAnimSet(mine.lid.uuid)).toBeNull();
	});
});

describe('what does not change', () => {
	it('an older save (keyed by uuid, no address) loads as it did, and is not rewritten', () => {
		const box = new THREE.Mesh();
		group.add(box);
		const old = { [box.uuid]: { clips: { c: { name: 'Move', duration: 2, loop: 'loop', tracks: [{ channel: 'pos.x', keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }] } }, active: 'c', changedAt: 3 } };
		animationsRestore(JSON.parse(JSON.stringify(old)));
		expect(resolvePartSets()).toBe(0);
		expect(getAnimSet(box.uuid)?.clips.c.name).toBe('Move');
		expect('part' in /** @type {any} */ (animationsSnapshot())[box.uuid]).toBe(false);
	});
	it('an ordinary object gets no address when it is keyed', () => {
		const box = new THREE.Mesh();
		group.add(box);
		editSet(box.uuid, turn);
		expect('part' in /** @type {any} */ (get(animations))[box.uuid]).toBe(false);
	});
});
