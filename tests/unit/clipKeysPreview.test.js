// @ts-nocheck
// 108 clip-keys — node channels PLAY and BAKE: an authored clip on a model's root poses the named node inside it
// (and puts it back on reset), and clipToThreeClip bakes those channels into tracks on that node (Save as clip file).
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { poseAt, clipToThreeClip, channelLabel, isRotChannel, channelValue, channelApplies, normalizeClip } from '../../src/lib/animationPreview.js';
import { clipToKeyTracks } from '../../src/lib/tpanim/clipKeysCore.js';

function model() {
	const root = new THREE.Group();
	root.name = 'Ana';
	const arm = new THREE.Bone();
	arm.name = 'RightArm';
	arm.position.set(-0.2, 1.4, 0);
	root.add(arm);
	return { root, arm };
}

describe('node channels in the Animation window', () => {
	it('label, rotation and value read through to the node', () => {
		const { root, arm } = model();
		arm.rotation.z = 0.5;
		expect(channelLabel('@RightArm/rot.z')).toBe('RightArm Rotation Z');
		expect(isRotChannel('@RightArm/rot.z')).toBe(true);
		expect(isRotChannel('@RightArm/pos.z')).toBe(false);
		expect(channelValue(root, '@RightArm/rot.z')).toBeCloseTo(0.5);
		expect(channelApplies(root, '@RightArm/rot.z')).toBe(true);
		expect(channelApplies(root, '@Nobody/rot.z')).toBe(false);
	});

	it('poses the node, leaves the root alone, and puts the node back from its base', () => {
		const { root, arm } = model();
		const clip = normalizeClip({ name: 'Wave', duration: 1, tracks: [{ channel: '@RightArm/rot.z', keys: [{ t: 0, v: 0 }, { t: 1, v: 1 }] }], source: { hash: 'abc', name: 'Ana - Wave.tpanim' } });
		expect(clip.source).toEqual({ hash: 'abc', name: 'Ana - Wave.tpanim' });
		const base = { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1], visible: true, materials: [] };
		poseAt(root, clip, 0.5, base);
		expect(arm.rotation.z).toBeCloseTo(0.5);
		expect(root.rotation.z).toBe(0);
		poseAt(root, { ...clip, tracks: [] }, 0, base);
		expect(arm.rotation.z).toBe(0);
	});

	it('a clip opened as keys bakes back onto the same nodes', () => {
		const { root, arm } = model();
		const times = Array.from({ length: 31 }, (_, i) => i / 30);
		const q = (t) => new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3 * t, 0, -1.4 * t));
		const src = new THREE.AnimationClip('Raise', 1, [new THREE.QuaternionKeyframeTrack('RightArm.quaternion', times, times.flatMap((t) => q(t).toArray()))]);
		const { tracks } = clipToKeyTracks(src, root);
		const baked = clipToThreeClip(root, normalizeClip({ name: 'Raise', duration: 1, tracks }), { nodesOnly: true });
		expect(baked.tracks.map((t) => t.name)).toEqual(['RightArm.quaternion']);
		const interp = baked.tracks[0].createInterpolant();
		for (const t of [0, 0.33, 0.8, 1]) expect((new THREE.Quaternion().fromArray(interp.evaluate(t)).angleTo(q(t)) * 180) / Math.PI).toBeLessThan(1.5);
	});
});
