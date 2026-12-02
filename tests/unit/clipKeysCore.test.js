// @ts-nocheck — fixture rigs built inline
// 108 clip-keys — a clip FILE as authored keys: the bound clip a model plays becomes node channels on its root,
// dense baked tracks thinned within the stated tolerance, Euler rotations continuous across wraps and the gimbal,
// joints that never move left out, and the keys sampled back land on the original pose.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { reduceIndices, continuousEulers, clipToKeyTracks, keysSummary, sampleTimes, ROT_TOL_DEG, POS_TOL } from '../../src/lib/tpanim/clipKeysCore.js';
import { nodeChannel, parseNodeChannel } from '../../src/lib/nodeChannel.js';
import { sampleLegacyKeys } from '../../src/lib/curveCore.js';

function rig() {
	const root = new THREE.Group();
	root.name = 'Ana';
	const hips = new THREE.Bone();
	hips.name = 'Hips';
	hips.position.set(0, 1, 0);
	const arm = new THREE.Bone();
	arm.name = 'RightArm';
	arm.position.set(-0.2, 0.4, 0);
	const leg = new THREE.Bone();
	leg.name = 'LeftLeg';
	leg.position.set(0.1, -0.5, 0);
	root.add(hips);
	hips.add(arm, leg);
	root.updateMatrixWorld(true);
	const rest = new Map([hips, arm, leg].map((b) => [b, { p: b.position.toArray(), q: b.quaternion.toArray(), s: b.scale.toArray() }]));
	return { root, hips, arm, leg, rest: (n) => rest.get(n) ?? null };
}

/** a dense baked quaternion track: `fn(t)` -> a quaternion, sampled at fps */
function denseQuat(name, duration, fps, fn) {
	const times = [];
	const values = [];
	for (let i = 0; i <= Math.round(duration * fps); i++) {
		const t = i / fps;
		times.push(t);
		values.push(...fn(t).toArray());
	}
	return new THREE.QuaternionKeyframeTrack(name + '.quaternion', times, values);
}

/** the quaternion the keys give a node at t */
function keyedQuat(tracks, node, t) {
	const v = ['x', 'y', 'z'].map((a) => sampleLegacyKeys(tracks.find((tr) => tr.channel === nodeChannel(node.name, 'rot.' + a))?.keys, t) ?? 0);
	return new THREE.Quaternion().setFromEuler(new THREE.Euler(v[0], v[1], v[2], node.rotation.order));
}

const deg = (r) => (r * 180) / Math.PI;

describe('node channels', () => {
	it('name a node and a channel, the last slash splitting', () => {
		expect(nodeChannel('mixamorigRightArm', 'rot.x')).toBe('@mixamorigRightArm/rot.x');
		expect(parseNodeChannel('@a/b/rot.z')).toEqual({ node: 'a/b', channel: 'rot.z' });
		expect(parseNodeChannel('rot.x')).toBeNull();
		expect(parseNodeChannel('@/rot.x')).toBeNull();
		expect(parseNodeChannel('@arm/')).toBeNull();
	});
});

describe('reduceIndices', () => {
	it('keeps a straight line as its two ends and a constant as one key', () => {
		const t = [0, 1, 2, 3, 4];
		expect(reduceIndices(t, [0, 1, 2, 3, 4], 1e-6)).toEqual([0, 4]);
		expect(reduceIndices(t, [5, 5, 5.0001, 5, 5], 0.001)).toEqual([0]);
	});
	it('keeps every sample within the tolerance of the line between kept keys', () => {
		const t = Array.from({ length: 121 }, (_, i) => i / 60);
		const v = t.map((x) => Math.sin(x * 5) * 0.7);
		const tol = 0.01;
		const kept = reduceIndices(t, v, tol);
		expect(kept.length).toBeLessThan(40);
		expect(kept[0]).toBe(0);
		expect(kept[kept.length - 1]).toBe(120);
		const keys = kept.map((i) => ({ t: t[i], v: v[i] }));
		for (let i = 0; i < t.length; i++) expect(Math.abs(sampleLegacyKeys(keys, t[i]) - v[i])).toBeLessThanOrEqual(tol + 1e-12);
	});
});

describe('continuousEulers', () => {
	it('does not jump at the 180 degree wrap', () => {
		const qs = [];
		for (let a = 150; a <= 230; a += 5) qs.push(...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (a * Math.PI) / 180).toArray());
		const [x] = continuousEulers(qs);
		for (let i = 1; i < x.length; i++) expect(Math.abs(deg(x[i] - x[i - 1]) - 5)).toBeLessThan(1e-6);
	});
	it('stays continuous through the gimbal (a turn about Y past 90 degrees, with a little X)', () => {
		const qs = [];
		const truth = [];
		for (let a = 60; a <= 130; a += 2) {
			const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, (a * Math.PI) / 180, 0.1));
			qs.push(...q.toArray());
			truth.push(q);
		}
		const [x, y, z] = continuousEulers(qs);
		for (let i = 1; i < x.length; i++) {
			expect(Math.abs(x[i] - x[i - 1]) + Math.abs(y[i] - y[i - 1]) + Math.abs(z[i] - z[i - 1])).toBeLessThan(0.3);
			const back = new THREE.Quaternion().setFromEuler(new THREE.Euler(x[i], y[i], z[i]));
			expect(deg(back.angleTo(truth[i]))).toBeLessThan(1e-4);
		}
	});
});

describe('clipToKeyTracks', () => {
	it('turns a dense baked wave into a few keys within the tolerance, and leaves a still joint out', () => {
		const { root, arm, leg, rest } = rig();
		const wave = denseQuat('RightArm', 2, 60, (t) => new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.sin(t * Math.PI) * 2.6)));
		const still = denseQuat('LeftLeg', 2, 60, () => leg.quaternion.clone());
		const clip = new THREE.AnimationClip('Wave', 2, [wave, still]);
		const { tracks, duration, stats } = clipToKeyTracks(clip, root, { rest });
		expect(duration).toBe(2);
		expect(tracks.map((t) => t.channel).sort()).toEqual(['@RightArm/rot.x', '@RightArm/rot.y', '@RightArm/rot.z']);
		expect(stats.nodes).toBe(1);
		expect(stats.atRest).toBe(1);
		expect(stats.keys).toBeLessThan(60);
		expect(stats.samples).toBe(3 * 121);
		expect(stats.maxRotErrDeg).toBeLessThanOrEqual(3 * ROT_TOL_DEG);
		// the keys, sampled where the take had no sample, still land on it
		const interp = wave.createInterpolant();
		for (const t of [0.013, 0.5, 0.77, 1.234, 1.99]) {
			const q = new THREE.Quaternion().fromArray(interp.evaluate(t));
			expect(deg(keyedQuat(tracks, arm, t).angleTo(q))).toBeLessThan(3 * ROT_TOL_DEG);
		}
		expect(keysSummary(stats)).toMatch(/^\d+ keys on 1 joint \(from 363 samples, within 0\.5 degrees and 1 mm per axis; 1 joint that never moves left out\)$/);
	});

	it('keeps a pose clip of two keys as one key per axis, and its sparse slerp within the tolerance', () => {
		const { root, arm, rest } = rig();
		const up = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -Math.PI / 2));
		const pose = new THREE.QuaternionKeyframeTrack('RightArm.quaternion', [0, 1 / 30], [...up.toArray(), ...up.toArray()]);
		const { tracks, stats } = clipToKeyTracks(new THREE.AnimationClip('Pose', 1 / 30, [pose]), root, { rest });
		expect(tracks).toHaveLength(3);
		for (const t of tracks) expect(t.keys).toHaveLength(1);
		expect(deg(keyedQuat(tracks, arm, 0).angleTo(up))).toBeLessThan(1e-3);
		expect(stats.keys).toBe(3);
		// two far-apart keys of a big turn: the euler line would drift from the slerp, the 30 fps grid holds it
		const a = new THREE.Quaternion();
		const b = new THREE.Quaternion().setFromEuler(new THREE.Euler(1.2, 0.9, -0.7));
		const sweep = new THREE.QuaternionKeyframeTrack('RightArm.quaternion', [0, 1], [...a.toArray(), ...b.toArray()]);
		const big = clipToKeyTracks(new THREE.AnimationClip('Sweep', 1, [sweep]), root, { rest });
		const interp = sweep.createInterpolant();
		for (let t = 0; t <= 1; t += 0.05) expect(deg(keyedQuat(big.tracks, arm, t).angleTo(new THREE.Quaternion().fromArray(interp.evaluate(t))))).toBeLessThan(3 * ROT_TOL_DEG);
	});

	it('measures a position in world units (a rig scaled to centimetres) and skips what it cannot key', () => {
		const { root, hips, rest } = rig();
		root.scale.setScalar(0.01);
		root.updateMatrixWorld(true);
		hips.position.set(0, 100, 0);
		const r = (n) => (n === hips ? { p: [0, 100, 0], q: [0, 0, 0, 1], s: [1, 1, 1] } : rest(n));
		const times = Array.from({ length: 31 }, (_, i) => i / 30);
		// a bob of 5 cm = 5 local units; a 0.05-unit wobble (0.5 mm) is under the tolerance
		const bob = new THREE.VectorKeyframeTrack('Hips.position', times, times.flatMap((t) => [0.05 * Math.sin(t * 40), 100 + 5 * Math.sin(t * Math.PI), 0]));
		const vis = new THREE.BooleanKeyframeTrack('Hips.visible', [0], [true]);
		const ghost = new THREE.QuaternionKeyframeTrack('Nobody.quaternion', [0], [0, 0, 0, 1]);
		const { tracks, stats } = clipToKeyTracks(new THREE.AnimationClip('Bob', 1, [bob, vis, ghost]), root, { rest: r });
		const x = tracks.find((t) => t.channel === '@Hips/pos.x');
		const y = tracks.find((t) => t.channel === '@Hips/pos.y');
		expect(x.keys).toHaveLength(1);
		expect(y.keys.length).toBeGreaterThan(2);
		expect(stats.maxPosErr).toBeLessThanOrEqual(Math.sqrt(3) * POS_TOL + 1e-9); // per axis
		expect(stats.skipped).toHaveLength(2);
	});

	it('samples a track on its own keys and a 30 fps grid', () => {
		expect(sampleTimes([0, 0.01, 1], 1).length).toBe(32);
	});
});
