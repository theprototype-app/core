// @ts-nocheck: fixture rigs built inline (copied from poseCore.test.js)
// card motion clip: a character MOTION by joint name: several pose keys in one humanoid .tpanim, each starting from
// the key before, eased between keys, retargeted like any clip file; a later call edits the keys by time.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { restOf, checkMotionKeys, buildMotionClip, motionOfClip, poseOfClip, MOTION_TOOL } from '../../src/lib/tpanim/poseCore.js';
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

function motion(target, keys, opts) {
	const check = checkMotionKeys(keys, target.map, restOf(target.snap).bones);
	if (!check.ok) throw new Error(check.errors.join('; '));
	return buildMotionClip(restOf(target.snap), check.keys, { date: '2026-12-20', ...opts });
}

/** pose the rig at time `time` of a motion file bound the way a peer binds it */
function at(tp, target, time) {
	const decoded = decodeTpanim(encodeTpanim(tp));
	const clip = retargetClip(tpToThreeClip(decoded), tpSnapshot(decoded), target.snap, { fps: decoded.fps });
	const mixer = new THREE.AnimationMixer(target.root);
	mixer.clipAction(clip).play();
	mixer.setTime(time);
	target.root.updateMatrixWorld(true);
	return decoded;
}

const WAVE = [
	{ t: 0, joints: { rightUpperArm: 'up' } },
	{ t: 0.5, joints: { rightLowerArm: [0, 0, 40] } },
	{ t: 1, joints: { rightLowerArm: [0, 0, -40] } }
];

describe('card motion clip: a character motion by joint name', () => {
	it('a wave: keys hold what earlier keys set, the forearm swings between them, the file is a humanoid motion clip', () => {
		const t = rig();
		const { tp, keys, duration } = motion(t, WAVE);
		expect(tp.humanoid).toBeTruthy();
		expect(tp.provenance.tool).toBe(MOTION_TOOL);
		expect(tp.provenance.keys).toEqual([0, 0.5, 1]);
		expect(duration).toBe(1);
		expect(keys.map((k) => k.t)).toEqual([0, 0.5, 1]);
		// smooth by default: frames are baked between keys
		expect(tp.tracks[0].times.length).toBe(31);
		const b = t.bones;
		const decoded = at(tp, t, 0);
		expect(decoded.duration).toBeCloseTo(1, 5);
		expect(dir(b.RightArm, b.RightForeArm).y).toBeGreaterThan(0.99);
		// at 1 s the upper arm still points up (key 0 holds), the forearm leans the other way from 0.5 s
		at(tp, t, 0.5);
		const mid = dir(b.RightForeArm, b.RightHand);
		at(tp, t, 0.999);
		expect(dir(b.RightArm, b.RightForeArm).y).toBeGreaterThan(0.99);
		const end = dir(b.RightForeArm, b.RightHand);
		expect(Math.sign(mid.x)).toBe(-Math.sign(end.x));
		expect(Math.abs(mid.x)).toBeGreaterThan(0.3);
	});

	it('the same file swings another humanoid (A-pose, turned) by the same amounts', () => {
		const a = rig({ aPose: true, yaw: Math.PI / 2 });
		const { tp } = motion(rig(), WAVE);
		at(tp, a, 0);
		// its arm rests 45 degrees down; the T-pose rig's 90 degree lift leaves it 45 degrees up
		const up = dir(a.bones.RightArm, a.bones.RightForeArm);
		expect(up.y).toBeCloseTo(Math.SQRT1_2, 2);
	});

	it('eases: linear writes only the keys; stepped holds until the next key; hips move is a translation track', () => {
		const t = rig();
		const lin = motion(t, [{ t: 0, joints: { head: [20, 0, 0] }, ease: 'linear' }, { t: 2, joints: { head: [-20, 0, 0] } }]);
		expect(lin.tp.tracks[0].times.length).toBe(2);
		const jump = motion(t, [{ t: 0, joints: { hips: { move: [0, -0.2, 0] } }, ease: 'stepped' }, { t: 0.4, joints: { hips: { move: [0, 0.3, 0] } } }]);
		const tr = jump.tp.tracks.find((x) => x.path === 'translation');
		expect(tr).toBeTruthy();
		at(jump.tp, t, 0.3);
		const low = wp(t.bones.Hips).y;
		at(jump.tp, t, 0.4);
		expect(low).toBeCloseTo(0.8, 2);
		expect(wp(t.bones.Hips).y).toBeCloseTo(1.3, 2);
	});

	it('one key alone holds one frame (a clip of length 0 cannot play)', () => {
		const { tp, duration } = motion(rig(), [{ t: 0, joints: { head: [0, 30, 0] } }]);
		expect(duration).toBeCloseTo(1 / 30, 5);
		expect(tp.tracks[0].times.length).toBe(2);
	});

	it('edit: a later call changes a key at its time, adds a key at a new time, keeps the others', () => {
		const t = rig();
		const first = motion(t, WAVE);
		const prev = motionOfClip(decodeTpanim(encodeTpanim(first.tp)));
		expect(prev.map((p) => p.t)).toEqual([0, 0.5, 1]);
		expect(poseOfClip(first.tp)).toBe(null);
		const second = motion(t, [{ t: 1, joints: { head: [0, 30, 0] } }, { t: 1.5, joints: { rightUpperArm: 'down' } }], { prev });
		expect(second.tp.provenance.keys).toEqual([0, 0.5, 1, 1.5]);
		at(second.tp, t, 0.999);
		const b = t.bones;
		// key 1 kept its arm (from key 0) and its forearm (its own) and gained the head turn
		expect(dir(b.RightArm, b.RightForeArm).y).toBeGreaterThan(0.99);
		at(second.tp, t, 1.499);
		expect(dir(b.RightArm, b.RightForeArm).y).toBeLessThan(-0.99);
	});

	it('refuses the whole call over one bad key, and checks times, eases and limits', () => {
		const t = rig();
		const bones = restOf(t.snap).bones;
		const bad = checkMotionKeys([{ t: 0, joints: { rightUpperArm: 'up' } }, { t: 1, joints: { tail: 'up' } }], t.map, bones);
		expect(bad.ok).toBe(false);
		expect(bad.errors.join()).toMatch(/keys\[1\].*tail/);
		expect(checkMotionKeys([], t.map, bones).ok).toBe(false);
		expect(checkMotionKeys([{ t: -1 }], t.map, bones).errors[0]).toMatch(/seconds/);
		expect(checkMotionKeys([{ t: 21 }], t.map, bones).ok).toBe(false);
		expect(checkMotionKeys([{ t: 0, ease: 'wobbly' }], t.map, bones).errors[0]).toMatch(/ease/);
		expect(checkMotionKeys([{ t: 0 }, { t: 0.001 }], t.map, bones).errors[0]).toMatch(/two keys/);
		expect(checkMotionKeys(Array.from({ length: 41 }, (_, i) => ({ t: i * 0.1 })), t.map, bones).ok).toBe(false);
		// only the table's own ease names (an inherited name like toString would write NaN keys)
		for (const e of ['toString', 'valueOf', 'constructor', '__proto__', 'hasOwnProperty']) expect(checkMotionKeys([{ t: 0, ease: e }], t.map, bones).ok).toBe(false);
		// keys out of order are sorted; a key without joints holds
		const ok = checkMotionKeys([{ t: 1 }, { t: 0, joints: { head: [10, 0, 0] } }], t.map, bones);
		expect(ok.ok && ok.keys.map((k) => k.t)).toEqual([0, 1]);
	});

	it('a clip file from anyone: crafted key times are not this action\'s clip; a merge over 40 keys is refused', () => {
		const t = rig();
		const { tp } = motion(t, WAVE);
		const crafted = (keys, extra = {}) => motionOfClip({ ...tp, provenance: { ...tp.provenance, keys, ...extra } });
		expect(crafted([0, 1e9])).toBe(null);
		expect(crafted([-1, 0])).toBe(null);
		expect(crafted(['0'])).toBe(null);
		expect(crafted([])).toBe(null);
		expect(crafted(Array.from({ length: 41 }, (_, i) => i * 0.1))).toBe(null);
		expect(crafted([0, 0.5], { eases: ['toString', 'linear'] }).map((k) => k.ease)).toEqual(['smooth', 'linear']);
		const long = { ...tp, tracks: [{ ...tp.tracks[0], times: new Float32Array(700) }] };
		expect(motionOfClip(long)).toBe(null);
		const rest = restOf(t.snap);
		const many = checkMotionKeys(Array.from({ length: 40 }, (_, i) => ({ t: i * 0.1 })), t.map, rest.bones);
		const first = buildMotionClip(rest, many.keys, {});
		const more = checkMotionKeys([{ t: 5 }], t.map, rest.bones);
		const over = buildMotionClip(rest, more.keys, { prev: motionOfClip(first.tp) });
		expect(over.error).toMatch(/at most 40 keys/);
	});
});
