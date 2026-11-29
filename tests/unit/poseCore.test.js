// @ts-nocheck — fixture rigs built inline
// 108 C1 — pose by humanoid joint name: the pose clip is a one-key humanoid .tpanim that, bound through the same
// retarget every peer runs, puts the named joints where the call said (on a T-pose AND an A-pose rig), keeps the
// joints an earlier pose set, and refuses a whole call over one bad joint.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { resolveJoint, restOf, checkJoints, buildPoseClip, poseOfClip, directionOf, wordsOf, jointFacts, POSE_TOOL } from '../../src/lib/tpanim/poseCore.js';
import { encodeTpanim, decodeTpanim, tpToThreeClip } from '../../src/lib/tpanim/format.js';
import { guessHumanoidMap } from '../../src/lib/tpanim/humanoidMap.js';
import { makeSnapshot, tpSnapshot, retargetClip } from '../../src/lib/humanoid/retarget.js';

/** a Mixamo-named rig facing +Z (its left at +x); aPose tilts the arms 45 degrees down at rest */
function rig({ aPose = false, yaw = 0 } = {}) {
	const bones = {};
	const mk = (name, parent, x, y, z) => {
		const b = new THREE.Bone();
		b.name = 'mixamorig' + name;
		b.position.set(x, y, z);
		if (parent) bones[parent].add(b);
		bones[name] = b;
	};
	mk('Hips', null, 0, 1, 0);
	mk('Spine', 'Hips', 0, 0.1, 0);
	mk('Spine1', 'Spine', 0, 0.12, 0);
	mk('Spine2', 'Spine1', 0, 0.12, 0);
	mk('Neck', 'Spine2', 0, 0.15, 0);
	mk('Head', 'Neck', 0, 0.1, 0);
	for (const [S, x] of [
		['Left', 1],
		['Right', -1]
	]) {
		mk(S + 'Shoulder', 'Spine2', 0.05 * x, 0.1, 0);
		mk(S + 'Arm', S + 'Shoulder', 0.1 * x, 0, 0);
		mk(S + 'ForeArm', S + 'Arm', 0.25 * x, 0, 0);
		mk(S + 'Hand', S + 'ForeArm', 0.25 * x, 0, 0);
		mk(S + 'UpLeg', 'Hips', 0.1 * x, -0.05, 0);
		mk(S + 'Leg', S + 'UpLeg', 0, -0.45, 0);
		mk(S + 'Foot', S + 'Leg', 0, -0.45, 0);
		mk(S + 'ToeBase', S + 'Foot', 0, -0.05, 0.1);
		if (aPose) bones[S + 'Arm'].rotation.z = -x * (Math.PI / 4);
	}
	const root = new THREE.Group();
	const hipsHolder = new THREE.Group();
	hipsHolder.rotation.y = yaw;
	hipsHolder.name = 'Armature';
	hipsHolder.add(bones.Hips);
	root.add(hipsHolder);
	root.updateMatrixWorld(true);
	// rest rows the way animatedImports captures them (bones + the non-root ancestors holding them)
	const keep = [];
	root.traverse((o) => o !== root && keep.push(o));
	const at = new Map(keep.map((o, i) => [o, i]));
	const nodes = keep.map((o) => ({ name: o.name, parent: at.has(o.parent) ? at.get(o.parent) : -1, t: o.position.toArray(), q: o.quaternion.toArray(), s: o.scale.toArray() }));
	const map = guessHumanoidMap(keep.map((o) => o.name));
	return { root, bones, snap: makeSnapshot(nodes, map), map };
}

/** bind a pose file onto a rig the way a peer does (decode, retarget onto its rest), pose it at t=0 */
function apply(tp, target) {
	const decoded = decodeTpanim(encodeTpanim(tp));
	const clip = retargetClip(tpToThreeClip(decoded), tpSnapshot(decoded), target.snap, { fps: decoded.fps });
	const mixer = new THREE.AnimationMixer(target.root);
	mixer.clipAction(clip).play();
	mixer.setTime(0);
	target.root.updateMatrixWorld(true);
	return { decoded, clip };
}

const wp = (o) => o.getWorldPosition(new THREE.Vector3());
const dir = (a, b) => wp(b).sub(wp(a)).normalize();
/** a direction in the character's frame (x left, y up, z forward) back to the root frame for a yawed rig */
const inFrame = (v, yaw) => new THREE.Vector3(...v).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);

function pose(target, joints, opts) {
	const check = checkJoints(joints, target.map, restOf(target.snap).bones);
	if (!check.ok) throw new Error(check.errors.join('; '));
	return buildPoseClip(restOf(target.snap), check.specs, { date: '2026-11-29', ...opts });
}

describe('108 C1 pose by humanoid joint name', () => {
	it('names: VRM bones in any case, spoken words, sides, and the rig own node names', () => {
		const { map } = rig();
		expect(resolveJoint('rightUpperArm', map)).toBe('rightUpperArm');
		expect(resolveJoint('Right upper arm', map)).toBe('rightUpperArm');
		expect(resolveJoint('left elbow', map)).toBe('leftLowerArm');
		expect(resolveJoint('r_knee', map)).toBe('rightLowerLeg');
		expect(resolveJoint('kneeLeft', map)).toBe('leftLowerLeg');
		expect(resolveJoint('pelvis', map)).toBe('hips');
		expect(resolveJoint('mixamorigLeftForeArm', map)).toBe('leftLowerArm');
		expect(resolveJoint('tail', map)).toBe(null);
	});

	it('directions: words, two words, out / in by side, vectors; nonsense is null', () => {
		expect(directionOf('up', 'head').toArray()).toEqual([0, 1, 0]);
		expect(directionOf('out', 'rightUpperArm').toArray()).toEqual([-1, 0, 0]);
		expect(directionOf('out', 'leftUpperArm').toArray()).toEqual([1, 0, 0]);
		const d = directionOf('up out', 'rightUpperArm');
		expect(d.x).toBeCloseTo(-Math.SQRT1_2, 5);
		expect(d.y).toBeCloseTo(Math.SQRT1_2, 5);
		expect(directionOf('out', 'head')).toBe(null);
		expect(directionOf('sideways-ish', 'leftHand')).toBe(null);
		expect(directionOf([0, 0, 2], 'head').toArray()).toEqual([0, 0, 1]);
		expect(wordsOf(new THREE.Vector3(0, 1, 0))).toBe('up');
		expect(wordsOf(new THREE.Vector3(-0.7, 0.7, 0))).toMatch(/up|right/);
	});

	it('a wave: the right arm points up, the forearm bends in; the file is a humanoid one-key clip of positive length', () => {
		const t = rig();
		const { tp, joints } = pose(t, { rightUpperArm: 'up', rightLowerArm: { point: 'up in' } });
		expect(tp.humanoid).toBeTruthy();
		expect(tp.provenance.tool).toBe(POSE_TOOL);
		const { decoded } = apply(tp, t);
		expect(decoded.duration).toBeGreaterThan(0);
		expect(decoded.humanoid).toBeTruthy();
		expect(dir(t.bones.RightArm, t.bones.RightForeArm).dot(new THREE.Vector3(0, 1, 0))).toBeGreaterThan(0.999);
		const fore = dir(t.bones.RightForeArm, t.bones.RightHand);
		expect(fore.y).toBeCloseTo(Math.SQRT1_2, 3);
		expect(fore.x).toBeCloseTo(Math.SQRT1_2, 3); // in = toward the body's middle = +x for the right arm
		// the left arm and the legs stayed at rest
		expect(dir(t.bones.LeftArm, t.bones.LeftForeArm).dot(new THREE.Vector3(1, 0, 0))).toBeGreaterThan(0.999);
		expect(dir(t.bones.LeftUpLeg, t.bones.LeftLeg).dot(new THREE.Vector3(0, -1, 0))).toBeGreaterThan(0.999);
		expect(joints.find((j) => j.joint === 'rightUpperArm').points).toBe('up');
	});

	it('the same call on an A-pose rig and on a rig turned 90 degrees in its file lands the same way for that rig', () => {
		for (const t of [rig({ aPose: true }), rig({ yaw: Math.PI / 2 })]) {
			const yaw = t.bones.Hips.parent.rotation.y;
			const { tp } = pose(t, { rightUpperArm: 'forward', leftUpperLeg: 'forward' });
			apply(tp, t);
			expect(dir(t.bones.RightArm, t.bones.RightForeArm).dot(inFrame([0, 0, 1], yaw))).toBeGreaterThan(0.999);
			expect(dir(t.bones.LeftUpLeg, t.bones.LeftLeg).dot(inFrame([0, 0, 1], yaw))).toBeGreaterThan(0.999);
		}
	});

	it('rot is degrees about the character axes: +y turns the head to its left, +x nods it down', () => {
		const t = rig();
		apply(pose(t, { head: [0, 90, 0] }).tp, t);
		// the head bone has no child: read its turn from its world quaternion (rest = identity here)
		const f = new THREE.Vector3(0, 0, 1).applyQuaternion(t.bones.Head.getWorldQuaternion(new THREE.Quaternion()));
		expect(f.x).toBeCloseTo(1, 4);
		const t2 = rig();
		apply(pose(t2, { head: [30, 0, 0] }).tp, t2);
		const f2 = new THREE.Vector3(0, 0, 1).applyQuaternion(t2.bones.Head.getWorldQuaternion(new THREE.Quaternion()));
		expect(f2.y).toBeCloseTo(-Math.sin(Math.PI / 6), 4);
	});

	it('hips move: a crouch lowers the hips in metres; reset and "rest" take joints back', () => {
		const t = rig();
		apply(pose(t, { hips: { move: [0, -0.3, 0] }, leftUpperLeg: 'forward' }).tp, t);
		expect(wp(t.bones.Hips).y).toBeCloseTo(0.7, 3);
		const t2 = rig();
		const first = pose(t2, { hips: { move: [0, -0.3, 0] }, leftUpperLeg: 'forward', rightUpperArm: 'up' }).tp;
		const prev = poseOfClip(decodeTpanim(encodeTpanim(first)));
		expect(Object.keys(prev.rot).sort()).toEqual(['leftUpperLeg', 'rightUpperArm']);
		const next = pose(t2, { leftUpperLeg: 'rest', hips: 'rest' }, { prev }).tp;
		apply(next, t2);
		expect(wp(t2.bones.Hips).y).toBeCloseTo(1, 3);
		expect(dir(t2.bones.LeftUpLeg, t2.bones.LeftLeg).dot(new THREE.Vector3(0, -1, 0))).toBeGreaterThan(0.999);
		// the arm the first pose raised is kept
		expect(dir(t2.bones.RightArm, t2.bones.RightForeArm).dot(new THREE.Vector3(0, 1, 0))).toBeGreaterThan(0.999);
	});

	it('a joint pointed after its parent moved aims in the world, not along the old parent line', () => {
		const t = rig();
		const prev = poseOfClip(decodeTpanim(encodeTpanim(pose(t, { rightUpperArm: 'up' }).tp)));
		apply(pose(t, { rightLowerArm: 'forward' }, { prev }).tp, t);
		expect(dir(t.bones.RightArm, t.bones.RightForeArm).dot(new THREE.Vector3(0, 1, 0))).toBeGreaterThan(0.999);
		expect(dir(t.bones.RightForeArm, t.bones.RightHand).dot(new THREE.Vector3(0, 0, 1))).toBeGreaterThan(0.999);
	});

	it('all or nothing: one unknown joint, a joint the rig lacks, or a bad value refuses the whole call', () => {
		const t = rig();
		const mapped = restOf(t.snap).bones;
		const bad = checkJoints({ rightUpperArm: 'up', tail: 'up' }, t.map, mapped);
		expect(bad.ok).toBe(false);
		expect(bad.errors.join()).toMatch(/tail/);
		expect(checkJoints({ jaw: [10, 0, 0] }, t.map, mapped).ok).toBe(false); // no jaw on this rig
		expect(checkJoints({ head: 'sideways' }, t.map, mapped).ok).toBe(false);
		expect(checkJoints({ head: [1, 2] }, t.map, mapped).ok).toBe(false);
		expect(checkJoints({ leftHand: { move: [0, 1, 0] } }, t.map, mapped).ok).toBe(false);
		expect(checkJoints({ leftElbow: 'up', leftLowerArm: 'down' }, t.map, mapped).ok).toBe(false); // named twice
		expect(checkJoints({}, t.map, mapped).ok).toBe(false);
	});

	it('jointFacts says what rest looks like (T-pose vs A-pose)', () => {
		expect(jointFacts(restOf(rig().snap), rig().map).restPose).toMatch(/T-pose/);
		expect(jointFacts(restOf(rig({ aPose: true }).snap), rig().map).restPose).toMatch(/A-pose/);
	});

	it('a clip that is not this tool own pose is not built on', () => {
		const t = rig();
		const tp = pose(t, { head: [0, 30, 0] }).tp;
		expect(poseOfClip({ ...tp, provenance: { tool: 'animate_parts' } })).toBe(null);
		expect(poseOfClip({ ...tp, humanoid: null })).toBe(null);
	});
});
