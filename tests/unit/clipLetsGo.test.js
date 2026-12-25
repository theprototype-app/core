// @ts-nocheck: scene fixtures read as plain data
// A clip that keys an object's place holds the pose it stood in before. When the clip goes (undo, a peer, the last one
// deleted, another scene opened) that stored pose has to go with it, or the next save puts the object back there.
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../src/stores/sceneStore';
import * as anim from '../../src/lib/animationPreview.js';
import { beginHistoryBatch, endHistoryBatch, recordTransform, undo, redo, undoStack } from '../../src/lib/history.js';

let box;
const pose = () => ({ pos: box.position.toArray(), rot: [0, 0, 0], scale: [1, 1, 1] });
const stands = () => box.position.toArray();
/** what every save and autosave does around its read; @returns where the file says the object stands */
const saved = () => {
	const back = anim.parkAuthoredAtBase();
	const at = stands();
	back();
	return at;
};
/** as an AI keys a movement: the object goes to the first key and the clip is written, one step */
const animate = (to) => {
	beginHistoryBatch();
	const before = pose();
	box.position.fromArray(to);
	recordTransform({ uuid: box.uuid, before, after: pose() });
	const key = (axis, up) => ({ id: axis, channel: 'pos.' + axis, keys: [{ t: 0, v: to['xyz'.indexOf(axis)] }, { t: 1, v: to['xyz'.indexOf(axis)] + up }] });
	anim.editSet(box.uuid, (set) => {
		const clip = set.clips[set.active];
		clip.duration = 1;
		clip.tracks = [key('x', 0), key('y', 1), key('z', 0)];
		return set;
	});
	endHistoryBatch('Animate');
	anim.play(box.uuid, null, { from: 0 });
	anim.tickAnimationPreview();
};
const A = [2, 0.5, 0], K = [0, 0, 0];

describe('a clip that goes lets go of the object', () => {
	beforeEach(() => {
		anim.dropAllAnimations();
		box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		box.position.fromArray(A);
		objectsGroup.set(new THREE.Group().add(box));
		undoStack.set([]);
	});

	it('undo, redo and undo again: each save has the place the object is seen at', () => {
		animate(K);
		undo();
		expect([stands(), saved(), stands()]).toEqual([A, A, A]);
		redo();
		expect([stands(), saved(), stands()]).toEqual([K, K, K]);
		undo();
		expect([stands(), saved(), stands()]).toEqual([A, A, A]);
	});

	it('undo after the clip was stopped', () => {
		animate(K);
		anim.stop(box.uuid);
		undo();
		expect([saved(), stands()]).toEqual([A, A]);
	});

	it('somebody else undoes it: the clip goes, then the move arrives', () => {
		animate(K);
		anim.applyAnimData({ uuid: box.uuid, anim: null });
		box.position.fromArray(A);
		expect([saved(), stands()]).toEqual([A, A]);
	});

	it('a place given by hand after Stop stays when somebody else takes the clip away', () => {
		animate(K);
		anim.stop(box.uuid);
		box.position.set(7, 0, 7);
		anim.applyAnimData({ uuid: box.uuid, anim: null });
		expect([saved(), stands()]).toEqual([[7, 0, 7], [7, 0, 7]]);
	});

	it('deleting the only clip leaves nothing behind', () => {
		animate(K);
		anim.deleteClip(box.uuid, get(anim.animations)[box.uuid].active);
		box.position.set(3, 0, 3);
		expect(saved()).toEqual([3, 0, 3]);
	});

	it('another scene with the same object keeps its own place', () => {
		animate(K);
		anim.dropAllAnimations();
		box.position.fromArray(A);
		expect([saved(), stands()]).toEqual([A, A]);
	});
});
