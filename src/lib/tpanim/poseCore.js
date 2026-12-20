// 108 C1 (108-characters) — POSE BY HUMANOID JOINT NAME, the PURE half (three's math only: the unit suite runs it
// in node). A pose is a HUMANOID `.tpanim` clip holding one key (the form every peer since roadmap 57 binds: VRM
// normalized bones, one file plays on any mapped humanoid through the retarget), written from the character's OWN
// rest pose — so on that character the retarget's rest and facing correction is exactly identity and the angles mean
// what they say, while the same file on another humanoid swings that one's limbs by the same amounts.
//
// THE CHARACTER'S FRAME: x = its left, y = up, z = forward (the rest basis retarget.js measures: hips → head is up,
// right → left hip is left), snapped to the nearest axes so an upright model gives exact numbers.
//   · rot [x, y, z] degrees = a turn of the joint relative to its parent, about those axes as the parent carries them:
//     +x bends forward (a head nods, a spine bows), +y turns to the character's left, +z leans to its right.
//   · point "up" | "down" | "forward" | "back" | "left" | "right" | "out" | "in" (or two of them, "up out", or
//     [x, y, z] in that frame) = swing the joint so its bone points that way: an arm or leg by its bone (to the next
//     joint), the head, neck, spine and hips by where their front faces. "out" = away from the body on that side.
//   · "rest" = back to the rest pose. hips {move: [x, y, z]} metres (a crouch moves the hips down).
// A new pose of the same clip name starts from the one it replaces (named joints change, the rest stay) unless
// reset. Everything is checked before anything is built: one unknown joint = nothing changes (the caller writes
// nothing either).

import * as THREE from 'three';
import { VRM_HUMAN_BONES, humanParentIn } from './humanoidBones.js';
import { humanoidSig, TPANIM_FORMAT } from './format.js';
import { restBasis, snapAxisAligned } from '../humanoid/retarget.js';

export const POSE_TOOL = 'pose';
export const POSE_CLIP = 'Pose';
const FPS = 30;
const MAX_JOINTS = 60;

/** @param {any} s */
const compact = (s) => String(s ?? '').toLowerCase().replace(/[\s_\-.:]/g, '');

/** spoken joint words -> the VRM bone (per side) */
const SIDE_WORDS = {
	arm: 'UpperArm', upperarm: 'UpperArm', bicep: 'UpperArm',
	forearm: 'LowerArm', lowerarm: 'LowerArm', elbow: 'LowerArm',
	hand: 'Hand', wrist: 'Hand',
	shoulder: 'Shoulder', clavicle: 'Shoulder', collar: 'Shoulder',
	leg: 'UpperLeg', upperleg: 'UpperLeg', thigh: 'UpperLeg', hip: 'UpperLeg', upleg: 'UpperLeg',
	lowerleg: 'LowerLeg', knee: 'LowerLeg', shin: 'LowerLeg', calf: 'LowerLeg',
	foot: 'Foot', ankle: 'Foot', toes: 'Toes', toe: 'Toes', eye: 'Eye'
};
/** @type {Record<string, string>} */
const ALIASES = { pelvis: 'hips', hips: 'hips', hip: 'hips', root: 'hips', torso: 'spine', waist: 'spine', belly: 'spine', back: 'spine', chest: 'chest', upperchest: 'upperChest', neck: 'neck', head: 'head', jaw: 'jaw' };
for (const [w, b] of Object.entries(SIDE_WORDS))
	for (const side of ['left', 'right']) {
		ALIASES[side + w] = side + b;
		ALIASES[w + side] = side + b;
		ALIASES[side[0] + w] = side + b;
	}
const VRM_BY_COMPACT = new Map(VRM_HUMAN_BONES.map((b) => [b.toLowerCase(), b]));

/** joints whose `point` means where their FRONT faces (no bone direction to aim) */
const FACING = new Set(['hips', 'spine', 'chest', 'upperChest', 'neck', 'head', 'jaw', 'leftEye', 'rightEye']);
/** the next joint a bone points at (first that is mapped) */
const NEXT = /** @type {Record<string, string[]>} */ ({
	leftShoulder: ['leftUpperArm'], rightShoulder: ['rightUpperArm'],
	leftUpperArm: ['leftLowerArm'], rightUpperArm: ['rightLowerArm'],
	leftLowerArm: ['leftHand'], rightLowerArm: ['rightHand'],
	leftHand: ['leftMiddleProximal', 'leftIndexProximal'], rightHand: ['rightMiddleProximal', 'rightIndexProximal'],
	leftUpperLeg: ['leftLowerLeg'], rightUpperLeg: ['rightLowerLeg'],
	leftLowerLeg: ['leftFoot'], rightLowerLeg: ['rightFoot'],
	leftFoot: ['leftToes'], rightFoot: ['rightToes']
});

/** direction words in the character's frame (x left, y up, z forward) */
const DIRS = /** @type {Record<string, number[]>} */ ({ up: [0, 1, 0], down: [0, -1, 0], forward: [0, 0, 1], front: [0, 0, 1], ahead: [0, 0, 1], back: [0, 0, -1], backward: [0, 0, -1], behind: [0, 0, -1], left: [1, 0, 0], right: [-1, 0, 0] });

/**
 * Which VRM bone a spoken or model joint name is, or null. Order: a VRM bone name (any case, spaces or
 * underscores), a word ("left elbow", "r_knee", "pelvis"), then the character's own node name.
 * @param {string} name @param {Record<string, string>} map VRM bone -> node name
 */
export function resolveJoint(name, map) {
	const c = compact(name);
	if (!c) return null;
	const vrm = VRM_BY_COMPACT.get(c) ?? ALIASES[c];
	if (vrm) return vrm;
	for (const [bone, node] of Object.entries(map ?? {})) if (node === name || compact(node) === c) return bone;
	return null;
}

/**
 * The rest pose of a rig snapshot (retarget.js makeSnapshot: root-space rows + the humanoid map): per mapped bone
 * its root-space position, and the character's basis.
 * @param {{nodes: {name: string, parent: number, t: number[], q: number[], s: number[]}[], index: Map<string, number>, map: Record<string, string>}} snap
 */
export function restOf(snap) {
	/** @type {THREE.Matrix4[]} */
	const M = [];
	snap.nodes.forEach((n, i) => {
		const m = new THREE.Matrix4().compose(new THREE.Vector3().fromArray(n.t), new THREE.Quaternion().fromArray(n.q), new THREE.Vector3().fromArray(n.s));
		if (n.parent >= 0 && n.parent < i) m.premultiply(M[n.parent]);
		M.push(m);
	});
	/** @type {Map<string, THREE.Vector3>} */
	const pos = new Map();
	for (const bone of VRM_HUMAN_BONES) {
		const i = snap.index.get(snap.map[bone] ?? '');
		if (i !== undefined) pos.set(bone, new THREE.Vector3().setFromMatrixPosition(M[i]));
	}
	const basis = snapAxisAligned(restBasis(/** @type {any} */ (snap), /** @type {any} */ ({ M })));
	return { pos, basis, bones: VRM_HUMAN_BONES.filter((b) => pos.has(b)) };
}

/** @typedef {{rot?: number[], point?: string | number[], move?: number[], rest?: boolean}} JointSpec */

/**
 * One joint's value as the tool takes it: "up" (point), [x, y, z] (rot), "rest", or {point, rot, move}.
 * @param {any} v @returns {JointSpec | string} a spec, or an error text
 */
function specOf(v) {
	if (v === 'rest' || v === null) return { rest: true };
	if (typeof v === 'string') return { point: v };
	if (Array.isArray(v)) return { rot: v };
	if (v && typeof v === 'object') {
		/** @type {JointSpec} */
		const out = {};
		if (v.rest === true) out.rest = true;
		if (v.point !== undefined) out.point = v.point;
		if (v.rot !== undefined) out.rot = v.rot;
		if (v.move !== undefined) out.move = v.move;
		if (!Object.keys(out).length) return 'give point, rot, move or "rest"';
		return out;
	}
	return 'give a direction ("up"), rot degrees [x, y, z], or "rest"';
}

/**
 * A direction in the character's frame from words ("up", "up out", "forward-left") or [x, y, z].
 * @param {string | number[]} p @param {string} bone (for out / in) @returns {THREE.Vector3 | null}
 */
export function directionOf(p, bone) {
	if (Array.isArray(p)) {
		const v = new THREE.Vector3(Number(p[0]) || 0, Number(p[1]) || 0, Number(p[2]) || 0);
		return v.lengthSq() > 1e-9 ? v.normalize() : null;
	}
	const side = bone.startsWith('left') ? 1 : bone.startsWith('right') ? -1 : 0;
	const v = new THREE.Vector3();
	const words = String(p ?? '').toLowerCase().split(/[\s,+\-/]+|and/).filter(Boolean);
	if (!words.length) return null;
	for (const w of words) {
		if (w === 'out' || w === 'outward' || w === 'side' || w === 'sideways') {
			if (!side) return null;
			v.x += side;
		} else if (w === 'in' || w === 'inward' || w === 'across') {
			if (!side) return null;
			v.x -= side;
		} else if (DIRS[w]) v.add(new THREE.Vector3().fromArray(DIRS[w]));
		else return null;
	}
	return v.lengthSq() > 1e-9 ? v.normalize() : null;
}

const r3 = (/** @type {number} */ x) => Math.round(x * 1000) / 1000;

/** the closest words for a direction in the character's frame ("up", "down, forward", "left") @param {THREE.Vector3} d */
export function wordsOf(d) {
	/** @type {[number, string][]} */
	const parts = [
		[d.y, d.y > 0 ? 'up' : 'down'],
		[d.z, d.z > 0 ? 'forward' : 'back'],
		[d.x, d.x > 0 ? 'left' : 'right']
	];
	const out = parts.filter(([v]) => Math.abs(v) >= 0.38).sort((a, b) => Math.abs(b[0]) - Math.abs(a[0]));
	return out.map(([, w]) => w).join(', ') || 'level';
}

/**
 * The joints of an earlier pose clip (this tool's), as normalized local rotations, to build on.
 * @param {import('./format.js').TpClip | null | undefined} tp
 * @returns {{rot: Record<string, number[]>, hips: number[] | null} | null}
 */
export function poseOfClip(tp) {
	if (!tp?.humanoid || tp.provenance?.tool !== POSE_TOOL) return null;
	/** @type {Record<string, number[]>} */
	const rot = {};
	/** @type {number[] | null} */
	let hips = null;
	for (const [bone, node] of Object.entries(tp.humanoid)) {
		const tr = tp.tracks.find((t) => t.node === node && t.path === 'rotation');
		if (tr && tr.values.length >= 4) rot[bone] = Array.from(tr.values.slice(0, 4));
		if (bone === 'hips') {
			const tt = tp.tracks.find((t) => t.node === node && t.path === 'translation');
			if (tt && tt.values.length >= 3) hips = Array.from(tt.values.slice(0, 3));
		}
	}
	return { rot, hips };
}

/**
 * Check a whole pose call before anything is built: every joint name known AND on this character, every value
 * readable. All or nothing.
 * @param {Record<string, any>} joints @param {Record<string, string>} map @param {string[]} mapped the bones the rig has
 * @returns {{ok: true, specs: Map<string, JointSpec>} | {ok: false, errors: string[]}}
 */
export function checkJoints(joints, map, mapped) {
	const errors = [];
	/** @type {Map<string, JointSpec>} */
	const specs = new Map();
	const entries = joints && typeof joints === 'object' && !Array.isArray(joints) ? Object.entries(joints) : [];
	if (!entries.length) return { ok: false, errors: ['joints: {jointName: "up" | [x, y, z] | "rest" | {point, rot, move}}, e.g. {rightUpperArm: "up", rightLowerArm: [0, 0, 30]}'] };
	if (entries.length > MAX_JOINTS) return { ok: false, errors: ['joints: at most ' + MAX_JOINTS + ' in one pose'] };
	const has = new Set(mapped);
	for (const [name, raw] of entries) {
		const bone = resolveJoint(name, map);
		if (!bone) {
			errors.push('"' + String(name).slice(0, 40) + '" is not a humanoid joint name');
			continue;
		}
		if (!has.has(bone)) {
			errors.push(bone + ': this character has no such bone mapped');
			continue;
		}
		const spec = specOf(raw);
		if (typeof spec === 'string') {
			errors.push(bone + ': ' + spec);
			continue;
		}
		if (spec.rot !== undefined && !(Array.isArray(spec.rot) && spec.rot.length === 3 && spec.rot.every((n) => Number.isFinite(Number(n))))) errors.push(bone + ': rot is [x, y, z] degrees');
		if (spec.point !== undefined && !directionOf(spec.point, bone)) errors.push(bone + ': point "' + String(spec.point).slice(0, 30) + '" is not a direction (up, down, forward, back, left, right' + (/^(left|right)/.test(bone) ? ', out, in' : '') + ', or [x, y, z])');
		if (spec.move !== undefined && (bone !== 'hips' || !(Array.isArray(spec.move) && spec.move.length === 3 && spec.move.every((n) => Number.isFinite(Number(n)) && Math.abs(Number(n)) <= 10)))) errors.push(bone + ': move is for hips only, [x, y, z] metres (at most 10)');
		if (specs.has(bone)) errors.push(bone + ': named twice');
		specs.set(bone, spec);
	}
	return errors.length ? { ok: false, errors } : { ok: true, specs };
}

/**
 * The joint turns of one pose: the normalized local rotation per bone (identity = rest), the world change per bone,
 * and the hips move (root frame, null = none). `prev` = the pose it starts from (null = rest). Pure.
 * @param {ReturnType<typeof restOf>} rest @param {Map<string, JointSpec>} specs @param {{rot: Record<string, number[]>, hips: number[] | null} | null} prev
 */
function solvePose(rest, specs, prev) {
	const { pos, basis, bones } = rest;
	const B = basis;
	const Bi = B.clone().invert();
	const has = (/** @type {string} */ b) => pos.has(b);
	/** normalized local rotation per bone (identity = rest) @type {Map<string, THREE.Quaternion>} */
	const local = new Map();
	/** world change per bone @type {Map<string, THREE.Quaternion>} */
	const D = new Map();
	const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(B);
	/** the rest direction a joint aims with (root frame) @param {string} b */
	const aimOf = (b) => {
		if (FACING.has(b)) return forward.clone();
		const next = (NEXT[b] ?? []).find(has);
		const from = /** @type {THREE.Vector3} */ (pos.get(b));
		if (next) return /** @type {THREE.Vector3} */ (pos.get(next)).clone().sub(from).normalize();
		// a hand with no fingers: carry on the forearm's line
		const parent = humanParentIn(b, has);
		return parent ? from.clone().sub(/** @type {THREE.Vector3} */ (pos.get(parent))).normalize() : forward.clone();
	};
	let hipsMove = prev?.hips ? new THREE.Vector3().fromArray(prev.hips).sub(/** @type {THREE.Vector3} */ (pos.get('hips'))) : null;
	for (const b of bones) {
		const parent = humanParentIn(b, has);
		const Dp = parent ? /** @type {THREE.Quaternion} */ (D.get(parent)) : new THREE.Quaternion();
		const spec = specs.get(b);
		let q = prev?.rot[b] ? new THREE.Quaternion().fromArray(prev.rot[b]).normalize() : new THREE.Quaternion();
		if (spec) {
			q = new THREE.Quaternion();
			if (spec.point !== undefined) {
				const want = /** @type {THREE.Vector3} */ (directionOf(spec.point, b)).applyQuaternion(B);
				const cur = aimOf(b).applyQuaternion(Dp);
				const swing = new THREE.Quaternion().setFromUnitVectors(cur.normalize(), want.normalize());
				q = Dp.clone().invert().multiply(swing).multiply(Dp);
			}
			if (spec.rot !== undefined) {
				const d = THREE.MathUtils.degToRad;
				const e = new THREE.Quaternion().setFromEuler(new THREE.Euler(d(Number(spec.rot[0])), d(Number(spec.rot[1])), d(Number(spec.rot[2])), 'XYZ'));
				q.multiply(B.clone().multiply(e).multiply(Bi));
			}
			if (b === 'hips' && spec.move) hipsMove = new THREE.Vector3(...spec.move.map(Number)).applyQuaternion(B);
			if (spec.rest) {
				q = new THREE.Quaternion();
				if (b === 'hips') hipsMove = null;
			}
		}
		local.set(b, q.normalize());
		D.set(b, Dp.clone().multiply(q));
	}
	return { local, D, hipsMove, aimOf };
}

/** the clip's nodes: one per mapped bone (offsets from the character's rest, rest rotations identity) @param {ReturnType<typeof restOf>} rest */
function restNodes(rest) {
	const { pos, bones } = rest;
	const has = (/** @type {string} */ b) => pos.has(b);
	const at = new Map(bones.map((b, i) => [b, i]));
	/** @type {import('./format.js').TpNode[]} */
	const nodes = bones.map((b) => {
		const parent = humanParentIn(b, has);
		const p = /** @type {THREE.Vector3} */ (pos.get(b));
		const off = parent ? p.clone().sub(/** @type {THREE.Vector3} */ (pos.get(parent))) : p.clone();
		return { name: b, parent: parent ? /** @type {number} */ (at.get(parent)) : -1, t: off.toArray().map(r6), r: [0, 0, 0, 1], s: [1, 1, 1] };
	});
	return { at, nodes };
}

/**
 * Build the pose clip. `rest` from restOf(snapshot); `specs` from checkJoints; `prev` = poseOfClip of the clip it
 * replaces (null = from rest). Pure.
 * @param {ReturnType<typeof restOf>} rest @param {Map<string, JointSpec>} specs
 * @param {{name?: string, prev?: ReturnType<typeof poseOfClip>, date?: string}} [opts]
 * @returns {{tp: import('./format.js').TpClip, joints: {joint: string, points: string}[], posed: string[]}}
 */
export function buildPoseClip(rest, specs, opts = {}) {
	const { pos, basis, bones } = rest;
	const Bi = basis.clone().invert();
	const { local, D, hipsMove, aimOf } = solvePose(rest, specs, opts.prev ?? null);
	const { at, nodes } = restNodes(rest);
	// TWO keys holding the same value: a decoded clip's length is its last key time, and a clip of length 0 cannot
	// play (three's loop divides by it) — on any build since 57
	const times = Float32Array.from([0, 1 / FPS]);
	/** @type {import('./format.js').TpTrack[]} */
	const tracks = [];
	for (const b of bones) {
		const q = /** @type {THREE.Quaternion} */ (local.get(b));
		if (Math.abs(q.x) < 1e-7 && Math.abs(q.y) < 1e-7 && Math.abs(q.z) < 1e-7) continue;
		if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
		tracks.push({ node: /** @type {number} */ (at.get(b)), path: 'rotation', times, values: Float32Array.from([...q.toArray(), ...q.toArray()]), interp: 'LINEAR' });
	}
	if (hipsMove && hipsMove.lengthSq() > 1e-10) {
		const p = /** @type {THREE.Vector3} */ (pos.get('hips')).clone().add(hipsMove).toArray();
		tracks.unshift({ node: /** @type {number} */ (at.get('hips')), path: 'translation', times, values: Float32Array.from([...p, ...p]), interp: 'LINEAR' });
	}
	/** @type {Record<string, number>} */
	const humanoid = {};
	bones.forEach((b, i) => (humanoid[b] = i));
	const posed = bones.filter((b) => tracks.some((t) => t.node === at.get(b) && t.path === 'rotation'));
	const joints = [...specs.keys()].map((b) => ({ joint: b, points: wordsOf(aimOf(b).applyQuaternion(/** @type {THREE.Quaternion} */ (D.get(b))).applyQuaternion(Bi)) }));
	return {
		tp: {
			name: String(opts.name || POSE_CLIP).slice(0, 80),
			duration: 1 / FPS,
			fps: FPS,
			frames: 1,
			loop: true,
			rootMotion: 'inplace',
			nodes,
			tracks,
			humanoid,
			sig: humanoidSig(bones),
			provenance: { tool: POSE_TOOL, version: String(TPANIM_FORMAT), date: opts.date ?? new Date().toISOString().slice(0, 10) },
			tpExtras: true
		},
		joints,
		posed
	};
}

/** @param {number} x */
function r6(x) {
	return Math.round(x * 1e6) / 1e6;
}

/** the facts the answer gives about a rig before posing it (`joints` read) @param {ReturnType<typeof restOf>} rest @param {Record<string, string>} map */
export function jointFacts(rest, map) {
	const Bi = rest.basis.clone().invert();
	const up = new THREE.Vector3(0, 1, 0);
	const arm = (/** @type {string} */ s) => {
		const a = rest.pos.get(s + 'UpperArm');
		const b = rest.pos.get(s + 'LowerArm');
		if (!a || !b) return null;
		const d = b.clone().sub(a).normalize().applyQuaternion(Bi);
		return Math.round(THREE.MathUtils.radToDeg(d.angleTo(up.clone().negate())));
	};
	const l = arm('left');
	return {
		joints: rest.bones.map((b) => (map[b] && map[b] !== b ? b + ' (' + map[b] + ')' : b)),
		// 90 = a T-pose (arms level), about 45 = an A-pose: what "rest" looks like for this character
		armsFromSide: l,
		restPose: l === null ? 'unknown' : l >= 75 ? 'T-pose (arms level at rest)' : l <= 20 ? 'arms down at rest' : 'A-pose (arms ' + l + ' degrees from the sides at rest)',
		height: r3((rest.pos.get('head')?.y ?? 0) - Math.min(rest.pos.get('leftFoot')?.y ?? 0, rest.pos.get('rightFoot')?.y ?? 0))
	};
}

// ── card motion clip: a character MOTION over time by joint name (a wave, a nod, a jump) ──
// The same humanoid .tpanim shape as a pose (written from the character's own rest, so it retargets to any humanoid),
// with several keys. Each key is a pose that starts from the key before it (joints a key does not name hold);
// `ease` is the curve from that key to the next, baked at 30 fps (an older peer plays it like any clip file).
// The key times and eases ride in `provenance`, so a later motion call on the same clip edits its keys.

export const MOTION_TOOL = 'motion';
export const MOTION_CLIP = 'Motion';
const MAX_KEYS = 40;
const MAX_SECONDS = 20;
/** @type {Record<string, (u: number) => number>} */
const EASES = {
	smooth: (u) => u * u * (3 - 2 * u),
	linear: (u) => u,
	'ease-in': (u) => u * u,
	'ease-out': (u) => 1 - (1 - u) * (1 - u),
	stepped: () => 0
};
const sameT = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) < 0.5 / FPS;
/** an ease name of the table's own (never an inherited name like toString) @param {any} e */
const easeOk = (e) => typeof e === 'string' && Object.hasOwn(EASES, e);

/** @typedef {{rot: Record<string, number[]>, hips: number[] | null}} PoseState */
/** @typedef {{t: number, specs: Map<string, JointSpec>, ease: string}} MotionKey */

/**
 * Check a whole motion call before anything is built: every key's time, ease and joints. All or nothing.
 * A key with no joints holds the pose of the key before it.
 * @param {any} keys @param {Record<string, string>} map @param {string[]} mapped
 * @returns {{ok: true, keys: MotionKey[]} | {ok: false, errors: string[]}}
 */
export function checkMotionKeys(keys, map, mapped) {
	if (!Array.isArray(keys) || !keys.length) return { ok: false, errors: ['keys: [{t: seconds, joints: {jointName: "up" | [x, y, z] | "rest" | {point, rot, move}}, ease}], e.g. a wave: [{t: 0, joints: {rightUpperArm: "up out"}}, {t: 0.4, joints: {rightLowerArm: [0, 0, 30]}}, {t: 0.8, joints: {rightLowerArm: [0, 0, -30]}}]'] };
	if (keys.length > MAX_KEYS) return { ok: false, errors: ['keys: at most ' + MAX_KEYS + ' in one call'] };
	/** @type {string[]} */
	const errors = [];
	/** @type {MotionKey[]} */
	const out = [];
	keys.forEach((k, i) => {
		const at = 'keys[' + i + ']';
		const t = Number(k?.t);
		if (!k || typeof k !== 'object' || !Number.isFinite(t) || t < 0 || t > MAX_SECONDS) {
			errors.push(at + ': t is seconds, 0 to ' + MAX_SECONDS);
			return;
		}
		const ease = k.ease === undefined ? 'smooth' : String(k.ease);
		if (!easeOk(ease)) errors.push(at + ': ease is ' + Object.keys(EASES).join(', '));
		if (out.some((o) => sameT(o.t, t))) errors.push(at + ': two keys at ' + t + ' s');
		const empty = k.joints === undefined || (k.joints && typeof k.joints === 'object' && !Array.isArray(k.joints) && !Object.keys(k.joints).length);
		if (empty) {
			out.push({ t, specs: new Map(), ease });
			return;
		}
		const c = checkJoints(k.joints, map, mapped);
		if (!c.ok) errors.push(...c.errors.map((e) => at + ': ' + e));
		else out.push({ t, specs: c.specs, ease });
	});
	return errors.length ? { ok: false, errors } : { ok: true, keys: out.sort((a, b) => a.t - b.t) };
}

/**
 * The keys of an earlier motion clip (this tool's), to edit: per key its time, ease and pose. null = not a motion clip.
 * @param {import('./format.js').TpClip | null | undefined} tp
 * @returns {{t: number, ease: string, state: PoseState}[] | null}
 */
export function motionOfClip(tp) {
	const pv = tp?.provenance;
	if (!tp?.humanoid || pv?.tool !== MOTION_TOOL || !Array.isArray(pv.keys)) return null;
	// a clip file can come from anyone: only key times this action could have written (a crafted list = not ours)
	if (pv.keys.length < 1 || pv.keys.length > MAX_KEYS || !pv.keys.every((t) => typeof t === 'number' && Number.isFinite(t) && t >= 0 && t <= MAX_SECONDS)) return null;
	if (tp.tracks.some((tr) => tr.times.length > MAX_SECONDS * FPS + MAX_KEYS + 2)) return null;
	const eases = Array.isArray(pv.eases) ? pv.eases : [];
	return pv.keys.map((t0, i) => {
		const t = Number(t0);
		/** @type {PoseState} */
		const state = { rot: {}, hips: null };
		for (const [bone, node] of Object.entries(tp.humanoid ?? {})) {
			for (const tr of tp.tracks) {
				if (tr.node !== node || (tr.path !== 'rotation' && tr.path !== 'translation')) continue;
				const j = Array.from(tr.times).findIndex((x) => sameT(x, t));
				if (j < 0) continue;
				if (tr.path === 'rotation') state.rot[bone] = Array.from(tr.values.slice(j * 4, j * 4 + 4));
				else if (bone === 'hips') state.hips = Array.from(tr.values.slice(j * 3, j * 3 + 3));
			}
		}
		return { t, ease: easeOk(eases[i]) ? String(eases[i]) : 'smooth', state };
	});
}

/**
 * Build the motion clip. `keys` from checkMotionKeys; `prev` = motionOfClip of the clip it edits (null = new): a key at
 * the time of an earlier key changes that key's named joints, a key at a new time starts from the key before it. Pure.
 * @param {ReturnType<typeof restOf>} rest @param {MotionKey[]} keys
 * @param {{name?: string, prev?: ReturnType<typeof motionOfClip>, loop?: boolean, date?: string}} [opts]
 * @returns {{tp: import('./format.js').TpClip, keys: {t: number, ease: string, joints: {joint: string, points: string}[]}[], posed: string[], duration: number} | {error: string}}
 */
export function buildMotionClip(rest, keys, opts = {}) {
	const { pos, basis, bones } = rest;
	const Bi = basis.clone().invert();
	const prev = opts.prev ?? [];
	const times = [...new Set([...prev.map((p) => p.t), ...keys.map((k) => k.t)])].sort((a, b) => a - b).filter((t, i, a) => i === 0 || !sameT(t, a[i - 1]));
	if (times.length > MAX_KEYS) return { error: 'a motion holds at most ' + MAX_KEYS + ' keys: this call would make ' + times.length + ' (reset: true starts again)' };
	/** @type {{t: number, ease: string, local: Map<string, THREE.Quaternion>, hips: THREE.Vector3 | null}[]} */
	const states = [];
	/** @type {{t: number, ease: string, joints: {joint: string, points: string}[]}[]} */
	const report = [];
	/** @type {PoseState | null} */
	let last = null;
	for (const t of times) {
		const k = keys.find((x) => sameT(x.t, t));
		const old = prev.find((p) => sameT(p.t, t));
		/** @type {PoseState | null} */
		const base = old?.state ?? last;
		const specs = k?.specs ?? new Map();
		const { local, D, hipsMove, aimOf } = solvePose(rest, specs, base);
		const hips = hipsMove && hipsMove.lengthSq() > 1e-10 ? /** @type {THREE.Vector3} */ (pos.get('hips')).clone().add(hipsMove) : null;
		const ease = k?.ease ?? old?.ease ?? 'smooth';
		states.push({ t, ease, local, hips });
		if (k) report.push({ t, ease, joints: [...specs.keys()].map((b) => ({ joint: b, points: wordsOf(aimOf(b).applyQuaternion(/** @type {THREE.Quaternion} */ (D.get(b))).applyQuaternion(Bi)) })) });
		/** @type {Record<string, number[]>} */
		const rot = {};
		for (const [b, q] of local) rot[b] = q.toArray();
		last = { rot, hips: hips ? hips.toArray() : null };
	}
	// the sample times: each key, and every frame between two keys unless the ease is linear (three slerps between)
	/** @type {{t: number, i: number, u: number}[]} */
	const samples = [];
	for (let i = 0; i < states.length - 1; i++) {
		const a = states[i].t;
		const b = states[i + 1].t;
		const n = states[i].ease === 'linear' ? 1 : Math.max(1, Math.round((b - a) * FPS));
		for (let s = 0; s < n; s++) samples.push({ t: a + ((b - a) * s) / n, i, u: s / n });
	}
	const lastS = states[states.length - 1];
	samples.push({ t: lastS.t, i: states.length - 1, u: 0 });
	// one key alone: hold it one frame (a clip of length 0 cannot play)
	if (samples.length === 1) samples.push({ t: lastS.t + 1 / FPS, i: states.length - 1, u: 0 });
	const sampleTimes = Float32Array.from(samples.map((s) => r6(s.t)));
	const { at, nodes } = restNodes(rest);
	/** @type {import('./format.js').TpTrack[]} */
	const tracks = [];
	for (const b of bones) {
		const qs = states.map((s) => /** @type {THREE.Quaternion} */ (s.local.get(b)).clone());
		if (qs.every((q) => Math.abs(q.x) < 1e-7 && Math.abs(q.y) < 1e-7 && Math.abs(q.z) < 1e-7)) continue;
		// the short way between keys, and a positive w on the first
		if (qs[0].w < 0) qs[0].set(-qs[0].x, -qs[0].y, -qs[0].z, -qs[0].w);
		for (let i = 1; i < qs.length; i++) if (qs[i].dot(qs[i - 1]) < 0) qs[i].set(-qs[i].x, -qs[i].y, -qs[i].z, -qs[i].w);
		const values = new Float32Array(samples.length * 4);
		const q = new THREE.Quaternion();
		samples.forEach((s, j) => {
			const next = qs[Math.min(s.i + 1, qs.length - 1)];
			q.copy(qs[s.i]).slerp(next, EASES[states[s.i].ease](s.u));
			values.set(q.toArray(), j * 4);
		});
		tracks.push({ node: /** @type {number} */ (at.get(b)), path: 'rotation', times: sampleTimes, values, interp: 'LINEAR' });
	}
	if (states.some((s) => s.hips)) {
		const home = /** @type {THREE.Vector3} */ (pos.get('hips'));
		const hs = states.map((s) => s.hips ?? home.clone());
		const values = new Float32Array(samples.length * 3);
		const v = new THREE.Vector3();
		samples.forEach((s, j) => {
			v.copy(hs[s.i]).lerp(hs[Math.min(s.i + 1, hs.length - 1)], EASES[states[s.i].ease](s.u));
			values.set(v.toArray(), j * 3);
		});
		tracks.unshift({ node: /** @type {number} */ (at.get('hips')), path: 'translation', times: sampleTimes, values, interp: 'LINEAR' });
	}
	/** @type {Record<string, number>} */
	const humanoid = {};
	bones.forEach((b, i) => (humanoid[b] = i));
	const duration = r6(samples[samples.length - 1].t);
	return {
		tp: {
			name: String(opts.name || MOTION_CLIP).slice(0, 80),
			duration,
			fps: FPS,
			frames: Math.max(1, Math.round(duration * FPS)),
			loop: opts.loop !== false,
			rootMotion: 'inplace',
			nodes,
			tracks,
			humanoid,
			sig: humanoidSig(bones),
			provenance: { tool: MOTION_TOOL, version: String(TPANIM_FORMAT), date: opts.date ?? new Date().toISOString().slice(0, 10), keys: states.map((s) => r6(s.t)), eases: states.map((s) => s.ease) },
			tpExtras: true
		},
		keys: report,
		posed: bones.filter((b) => tracks.some((t) => t.node === at.get(b) && t.path === 'rotation')),
		duration
	};
}
