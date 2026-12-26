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
const fresh = () => {
	anim.dropAllAnimations();
	box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	box.position.fromArray(A);
	objectsGroup.set(new THREE.Group().add(box));
	undoStack.set([]);
};

describe('a clip that goes lets go of the object', () => {
	beforeEach(fresh);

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

describe('a movement moved to another place while it is on', () => {
	beforeEach(fresh);
	/** as an AI keys a clip again: the object moves for good, then the clip is written and plays */
	const again = (to) => {
		beginHistoryBatch();
		anim.movingRest(box.uuid, () => {
			const before = pose();
			box.position.fromArray(to);
			recordTransform({ uuid: box.uuid, before, after: pose(), rest: true });
		});
		anim.editSet(box.uuid, (set) => ((set.clips[set.active].tracks[0].keys = [{ t: 0, v: to[0] }, { t: 1, v: to[0] }]), set));
		endHistoryBatch('Animate');
		anim.play(box.uuid, null, { from: 0 });
	};
	const next = () => new Promise((r) => setTimeout(r));
	const N = [5, 0, 5];

	for (const how of ['playing', 'paused', 'stopped'])
		it('it is saved at the new place, undo gives the first back, redo the new one: ' + how, async () => {
			animate(K);
			if (how === 'paused') (anim.pause(box.uuid), anim.scrub(box.uuid, 0.5));
			if (how === 'stopped') anim.stop(box.uuid);
			again(N);
			anim.tickAnimationPreview();
			const got = [saved()];
			undo();
			await next();
			got.push(saved());
			redo();
			await next();
			got.push(saved());
			expect(got).toEqual([N, K, N]);
		});

	it('undo leaves the clip playing at the same moment', async () => {
		animate(K);
		again(N);
		const was = { ...get(anim.playback)[box.uuid], at: 12.5 }; // not the moment the first clip began
		anim.playback.update((map) => ({ ...map, [box.uuid]: was }));
		undo();
		await next();
		expect(get(anim.playback)[box.uuid]).toMatchObject({ playing: true, at: was.at, pausedAt: was.pausedAt });
	});
});

describe('an object changed by hand after its clip was stopped', () => {
	beforeEach(fresh);
	const now = () => ({ pos: box.position.toArray(), rot: [box.rotation.x, box.rotation.y, box.rotation.z], scale: box.scale.toArray() });
	/** a gizmo drag, with an autosave in the middle of it */
	const drag = (change) => {
		const before = now();
		change();
		saved();
		recordTransform({ uuid: box.uuid, before, after: now() });
	};

	it('two saves keep where it was dropped and nothing jumps on screen', () => {
		animate(K);
		anim.stop(box.uuid);
		for (const to of [[7, 0, 7], [9, 0, 9]]) {
			drag(() => box.position.fromArray(to));
			expect([saved(), saved(), stands()]).toEqual([to, to, to]);
		}
		undo();
		expect([saved(), stands()]).toEqual([[7, 0, 7], [7, 0, 7]]);
	});

	it('paused half way: the movement goes with it, by as much as the hand moved', () => {
		animate(K);
		anim.pause(box.uuid);
		anim.scrub(box.uuid, 0.5);
		const [, y] = stands();
		drag(() => (box.position.x += 3));
		expect(saved()).toEqual([3, 0, 0]);
		expect(stands()).toEqual([3, y, 0]);
	});

	it('a turn and a size of a clip that keys them are saved too', () => {
		animate(K);
		anim.stop(box.uuid);
		anim.editSet(box.uuid, (set) => (set.clips[set.active].tracks.push({ id: 'r', channel: 'rot.y', keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }, { id: 's', channel: 'scale.x', keys: [{ t: 0, v: 1 }, { t: 1, v: 2 }] }), set));
		anim.repose(box.uuid);
		drag(() => ((box.rotation.y = 0.5), (box.scale.x = 3)));
		const back = anim.parkAuthoredAtBase();
		expect([box.rotation.y, box.scale.x]).toEqual([0.5, 3]);
		back();
		expect([box.rotation.y, box.scale.x]).toEqual([0.5, 3]);
	});

	it('what only moves the picture (the Timeline, physics) is not saved as a hand edit', () => {
		animate(K);
		anim.stop(box.uuid);
		box.position.set(7, 0, 7);
		expect([saved(), stands()]).toEqual([K, [7, 0, 7]]);
	});
});
