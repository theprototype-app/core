// @ts-nocheck — fixture rig built inline
// 96 union-2 (R5.6, claude:9's ruling): the clip-layers R5.6 one-in-ten red, read deterministically. The pose stage puts a
// staged part (a bone a Script moves) back on its BASE before the mixers, and three's PropertyMixer writes a channel only
// when its mixed value differs from the last frame's. A frame whose clock repeats (the pose is a pure function of the
// synced clock) therefore left the bone on its base, and the script added its offset to the base, not to the clip: one
// frame of base + offset, a visible flicker. forceMixerWriteOn (called from preparePoseStage) makes the mixer write it.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { forceMixerWriteOn } from '../../src/lib/animatedImports';

function rig() {
	const root = new THREE.Group();
	const head = new THREE.Bone();
	head.name = 'Head';
	const leg = new THREE.Bone();
	leg.name = 'Leg';
	root.add(head, leg);
	const Y = new THREE.Vector3(0, 1, 0);
	const q = (a) => new THREE.Quaternion().setFromAxisAngle(Y, a).toArray();
	// a walk-like clip: both bones turn 0 -> 1 rad about Y over a second
	const clip = new THREE.AnimationClip('Walk', 1, [
		new THREE.QuaternionKeyframeTrack('Head.quaternion', [0, 1], [...q(0), ...q(1)]),
		new THREE.QuaternionKeyframeTrack('Leg.quaternion', [0, 1], [...q(0), ...q(1)])
	]);
	const mixer = new THREE.AnimationMixer(root);
	const action = mixer.clipAction(clip);
	action.play();
	/** one frame of the stage, as Scene's task runs it: preparePoseStage (base back on, then the fix), the mixer at the
	 * clock's t (tickAnimatedMixers' action.time + update(0)), runPoseStage (the script adds 0.5 rad about X). Returns
	 * the head as the mixer left it (the script's `base`) and as drawn. */
	const frame = (t, force) => {
		head.rotation.set(0, 0, 0);
		if (force) forceMixerWriteOn(mixer, head);
		action.time = t;
		mixer.update(0);
		const clipPose = head.quaternion.clone();
		head.rotation.x += 0.5;
		return { clipPose, drawn: head.quaternion.clone() };
	};
	const want = (t) => new THREE.Quaternion().setFromAxisAngle(Y, t);
	return { head, leg, mixer, frame, want };
}

describe('96 union-2 R5.6: a staged bone on a frame whose mixed value repeats', () => {
	it('THE READING REPRODUCES: without the fix the second frame shows the base + the offset', () => {
		const { frame, want } = rig();
		const a = frame(0.3, false);
		expect(a.clipPose.angleTo(want(0.3))).toBeLessThan(1e-3);
		const b = frame(0.3, false); // the clock did not move: three skips the write
		expect(b.clipPose.angleTo(want(0.3))).toBeGreaterThan(0.29); // the base (identity), 0.3 rad off the clip
	});

	it('with forceMixerWriteOn the mixer writes every frame: clip + offset on a repeated, a moving and a looped clock', () => {
		const { frame, want } = rig();
		const ref = new THREE.Euler();
		for (const t of [0.3, 0.3, 0.3, 0.31, 0.31, 0.32, 0.99, 0.99]) {
			const f = frame(t, true);
			expect(f.clipPose.angleTo(want(t))).toBeLessThan(1e-3);
			ref.setFromQuaternion(want(t));
			ref.x += 0.5;
			expect(f.drawn.angleTo(new THREE.Quaternion().setFromEuler(ref))).toBeLessThan(1e-3);
		}
	});

	it('touches only the staged part (three internals pinned: PropertyMixer.binding.node, buffer = accumulators at valueSize and 2 x valueSize)', () => {
		const { head, leg, mixer } = rig();
		mixer.update(0);
		const pms = mixer._bindings;
		const forHead = pms.filter((p) => p.binding?.node === head);
		const forLeg = pms.filter((p) => p.binding?.node === leg);
		expect(forHead.length).toBe(1);
		expect(forLeg.length).toBe(1);
		expect(forHead[0].valueSize).toBe(4);
		forceMixerWriteOn(mixer, head);
		expect(Number.isNaN(forHead[0].buffer[4]) && Number.isNaN(forHead[0].buffer[8])).toBe(true);
		expect([...forLeg[0].buffer].some((v) => Number.isNaN(v))).toBe(false);
		expect(() => forceMixerWriteOn(null, head)).not.toThrow();
	});
});
