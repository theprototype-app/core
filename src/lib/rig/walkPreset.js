// 65 WALK — "MAKE IT WALK": find the legs of a body in its REST pose and write the walk. The pure half (`findLegs`)
// takes a three tree and answers the legs, the hull and the feel; `planWalk` builds the new stack; constraintEdit's
// `makeItWalk` writes it (the Inspector's own path: one `objectParameters` 'constraints' message, one undo step). No
// write here, so the module rides constraintEdit's chunk (an exported game's file count is at its ceiling).
//
// WHAT A LEG IS. The body's skeleton is its bones when it has any, else its nodes that are joints: every group / empty,
// and a mesh with parts inside it (a leaf mesh is skin: the recipe builds a leg as pivot groups with the boxes inside),
// plus a leaf mesh hanging from a mesh (a leg built as nested meshes). A leg is a branch whose lowest tip is near the
// lowest point of all the tips, off the body's middle line, and at least two joints below the hull. In each leg the
// foot is the joint whose two segments above it are longest, less how far it is off the ground (so the ankle beats the
// toe tip, and the toe beats the ankle when the toe is the long one).
// WHICH IK. `ik2` (two-bone, 2.8x cheaper than the chain, its knee predictable) on the foot's two joints, with the auto
// pole the walk gives it (knees up and out); `ikchain` over every joint below the hull when the leg has three or more
// and its last two segments are under 60 % of its length (a long spider leg whose hip segment matters).
// THE HULL is the deepest node every leg hangs from, inside the body (not the body itself: the body is its mover's).

import * as THREE from 'three';
import { runParkHooks } from '../parkHooks';
import { makeConstraint, MAX_CONSTRAINTS } from './constraintCore.js';
import { MAX_LEGS, WALK_DEFAULTS } from './gaitCore.js';
import { ikEntryFor } from './gaitRuntime.js';

/** @param {any} n */
const isHelper = (n) => !!n?.userData?.isHelper || n?.name === 'constraint-helper' || !!n?.userData?.transient;

/** @param {THREE.Object3D} body @returns {(n: any) => boolean} */
function jointTest(body) {
	let bones = false;
	body.traverse((n) => {
		if (/** @type {any} */ (n).isBone) bones = true;
	});
	if (bones) {
		const deform = deformingBones(body);
		return deform ? (n) => !!n.isBone && deform.has(n) : (n) => !!n.isBone;
	}
	return (n) => {
		if (n === body || isHelper(n) || n.isLight || n.isCamera) return false;
		const kids = n.children.filter((/** @type {any} */ c) => !isHelper(c));
		if (!n.isMesh) return true;
		if (kids.length) return true;
		return !!n.parent?.isMesh && n.parent !== body;
	};
}

/**
 * The bones that move the skin, and the bones they hang from; null when no skinned mesh weights any bone. A rig's
 * control bones (an exported IK-foot, a knee pole, a heel roll: skin joints that no vertex follows) are not legs.
 * @param {THREE.Object3D} body @returns {Set<THREE.Object3D> | null}
 */
function deformingBones(body) {
	/** @type {Set<THREE.Object3D>} */
	const out = new Set();
	body.traverse((/** @type {any} */ m) => {
		const idx = m.isSkinnedMesh ? m.geometry?.attributes?.skinIndex : null;
		const w = m.isSkinnedMesh ? m.geometry?.attributes?.skinWeight : null;
		const list = m.skeleton?.bones;
		if (!idx || !w || !list) return;
		for (let v = 0; v < idx.count; v++)
			for (let k = 0; k < idx.itemSize; k++) if (w.getComponent(v, k) > 0) {
				const b = list[idx.getComponent(v, k)];
				if (b) out.add(b);
			}
	});
	if (!out.size) return null;
	for (const b of [...out]) for (let p = b.parent; p && p !== body; p = p.parent) out.add(p);
	return out;
}

/** the first node named `name` inside `root` (the runtime's nodeIn rule) @param {THREE.Object3D} root @param {string} name
 * @returns {THREE.Object3D | null} */
function nodeNamed(root, name) {
	/** @type {THREE.Object3D | null} */
	let found = null;
	root.traverse((n) => {
		if (found || n === root || !name) return;
		if (n.name === name) found = n;
	});
	return /** @type {THREE.Object3D | null} */ (found);
}

/**
 * @typedef {{foot: string, home: [number, number, number], kind: 'ik2' | 'ikchain', count: number, length: number}} FoundLeg
 * @typedef {{legs: FoundLeg[], hull: string, stride: number, stepHeight: number, stepTime: number, follow: number}} FoundWalk
 */

const r4 = (/** @type {number} */ v) => Math.round(v * 1e4) / 1e4 + 0;

/**
 * The legs of `body` in its current pose (call it parked: the rest pose). Positions are in the BODY's frame and units.
 * @param {THREE.Object3D} body @param {{ik?: 'auto' | 'ik2' | 'ikchain'}} [opts]
 * @returns {FoundWalk | {error: string}}
 */
export function findLegs(body, opts = {}) {
	body.updateWorldMatrix(true, true);
	const inv = new THREE.Matrix4().copy(body.matrixWorld).invert();
	const local = (/** @type {THREE.Object3D} */ n) => n.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
	const isJoint = jointTest(body);
	/** @type {THREE.Object3D[]} */
	const joints = [];
	body.traverse((n) => {
		if (n !== body && isJoint(n)) joints.push(n);
	});
	const tips = joints.filter((n) => !n.children.some((c) => isJoint(c)));
	/** the joints from `n` up to the body (n first, the body excluded) @param {THREE.Object3D} n */
	const path = (n) => {
		/** @type {THREE.Object3D[]} */
		const out = [];
		for (let p = n; p && p !== body; p = /** @type {THREE.Object3D} */ (p.parent)) out.push(p);
		return out;
	};
	const pos = new Map(joints.map((n) => [n, local(n)]));
	const P = (/** @type {THREE.Object3D} */ n) => /** @type {THREE.Vector3} */ (pos.get(n) ?? local(n));
	// the body's extent (its boxes) for "low" and "off the middle"
	const box = new THREE.Box3();
	body.traverse((/** @type {any} */ n) => {
		if (!n.isMesh || isHelper(n)) return;
		if (!n.geometry.boundingBox) n.geometry.computeBoundingBox();
		box.union(n.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, n.matrixWorld)));
	});
	for (const n of joints) box.expandByPoint(P(n));
	const size = box.getSize(new THREE.Vector3());
	const lowY = Math.min(...tips.map((n) => P(n).y));
	const lowCut = lowY + Math.max(size.y * 0.15, 1e-4);
	const midCut = Math.max(size.x * 0.03, 1e-4);
	const low = tips.filter((n) => P(n).y <= lowCut && Math.abs(P(n).x) > midCut);
	if (low.length < 2)
		return { error: 'no legs found: a leg is a chain of at least three parts (hip, knee, foot) hanging below the body, on either side of its middle. Build each joint as a pivot group, or pick a rigged model' };
	// the hull: the deepest node every low tip hangs from, inside the body
	const paths = low.map(path);
	/** @type {THREE.Object3D | null} */
	let hull = null;
	for (const cand of paths[0].slice().reverse()) {
		if (paths.every((p) => p.includes(cand)) && !low.includes(cand)) hull = cand;
		else break;
	}
	/** a leg = the low tips under one child of the hull (or of the body); keep the lowest, then the most lateral */
	const top = (/** @type {THREE.Object3D} */ n) => {
		const p = path(n);
		const i = hull ? p.indexOf(hull) : p.length;
		return p[i - 1];
	};
	/** @type {Map<THREE.Object3D, THREE.Object3D>} */
	const byBranch = new Map();
	for (const t of low) {
		const b = top(t);
		if (!b || b === t) continue;
		const had = byBranch.get(b);
		if (!had || P(t).y < P(had).y - 1e-6 || (Math.abs(P(t).y - P(had).y) <= 1e-6 && Math.abs(P(t).x) > Math.abs(P(had).x))) byBranch.set(b, t);
	}
	/** @type {FoundLeg[]} */
	const legs = [];
	/** @type {string[]} */
	const problems = [];
	for (const [branch, tip] of byBranch) {
		// the chain from the branch top down to the tip (top first)
		const chain = path(tip);
		const cut = chain.indexOf(branch);
		const down = chain.slice(0, cut + 1).reverse(); // branch ... tip
		if (down.length < 3) continue; // a tip with fewer than two joints above it inside the leg
		// the foot: the joint (with two joints above it in the leg) whose two segments are longest, less its height
		let best = -1, score = -Infinity;
		for (let i = 2; i < down.length; i++) {
			const s = P(down[i]).distanceTo(P(down[i - 1])) + P(down[i - 1]).distanceTo(P(down[i - 2])) - (P(down[i]).y - lowY);
			if (s > score + 1e-9) (score = s), (best = i);
		}
		// a rigged foot whose last bone points FORWARD, down toward the ground (a toe: the Knight's runs 46 degrees
		// down and ahead), is a toe: the ankle above it is the foot and the toe rides it (the walk keeps the sole on the
		// ground: gaitRuntime's tipUp). Two-bone IK then reaches the ankle exactly; a CCD chain over hip, knee and ankle
		// to the toe missed by centimetres and folded the knee (65-walk-biped). A bug's last segment points out or down
		if (/** @type {any} */ (down[best]).isBone && best >= 3) {
			const seg = P(down[best]).clone().sub(P(down[best - 1]));
			if (Math.abs(seg.z) > Math.max(Math.abs(seg.x), 0.5 * Math.abs(seg.y))) best--;
		}
		const foot = down[best];
		if (!foot.name) {
			problems.push('a foot has no name');
			continue;
		}
		if (nodeNamed(body, foot.name) !== foot) {
			problems.push('two parts are named "' + foot.name + '"');
			continue;
		}
		let length = 0;
		for (let i = 1; i <= best; i++) length += P(down[i]).distanceTo(P(down[i - 1]));
		const lastTwo = P(down[best]).distanceTo(P(down[best - 1])) + P(down[best - 1]).distanceTo(P(down[best - 2]));
		const auto = best >= 3 && lastTwo < 0.6 * length ? 'ikchain' : 'ik2';
		const kind = opts.ik === 'ik2' || opts.ik === 'ikchain' ? opts.ik : auto;
		const count = kind === 'ik2' ? 2 : Math.min(16, best);
		const f = P(foot);
		legs.push({ foot: foot.name, home: [r4(f.x), r4(f.y), r4(f.z)], kind, count, length: kind === 'ik2' ? lastTwo : length });
	}
	if (legs.length < 2) return { error: 'no legs found' + (problems.length ? ': ' + [...new Set(problems)].join('; ') + ' (rename them)' : ': each leg needs a hip, a knee and a foot (three parts in a chain) below the body') };
	if (legs.length > MAX_LEGS) return { error: legs.length + ' legs found: a walk takes at most ' + MAX_LEGS };
	const h = /** @type {THREE.Object3D | null} */ (hull);
	if (h && (!h.name || nodeNamed(body, h.name) !== h)) hull = null; // an unnamed hull: the body does not tilt
	legs.sort((a, b) => Math.sign(a.home[0]) - Math.sign(b.home[0]) || b.home[2] - a.home[2]);
	const L = legs.reduce((s, l) => s + l.length, 0) / legs.length;
	return {
		legs,
		hull: /** @type {THREE.Object3D | null} */ (hull)?.name ?? '',
		stride: r4(Math.max(0.02, L * 0.3)),
		stepHeight: r4(L * 0.13),
		stepTime: r4(Math.min(0.8, Math.max(0.1, 0.25 * Math.sqrt(L)))),
		follow: WALK_DEFAULTS.follow
	};
}

/**
 * PLAN the walk on a body without writing it: the walk entry FIRST in its stack, an IK entry per leg (a leg that already
 * has one keeps it), the rest of `list` kept. Reruns keep the walk's id and its feel unless `reset`. `feel` = stride,
 * stepHeight, stepTime, follow, mode to set.
 * @param {THREE.Object3D} body @param {any[]} list the body's current stack (normalized)
 * @param {{ik?: 'auto' | 'ik2' | 'ikchain', reset?: boolean, feel?: Record<string, any>}} [opts]
 * @returns {{next: any[], walkId: string, legs: FoundLeg[], hull: string, added: number} | {error: string}}
 */
export function planWalk(body, list, opts = {}) {
	// the rest pose: every constrained node (a walking leg, the lifted hull) parked on its authored pose
	const restore = runParkHooks();
	let found;
	/** @type {Map<string, any>} */
	const existingIk = new Map();
	try {
		found = findLegs(body, opts);
		if (!('error' in found))
			for (const l of found.legs) {
				const foot = nodeNamed(body, l.foot);
				const hit = foot ? ikEntryFor(body, foot) : null;
				if (hit) existingIk.set(l.foot, hit);
			}
	} finally {
		restore?.();
	}
	if ('error' in found) return found;
	const taken = new Set(list.map((c) => c.id));
	const old = list.find((c) => c.kind === 'walk');
	/** @type {any} */
	const walk = {
		...(old && !opts.reset ? old : makeConstraint('walk', taken)),
		kind: 'walk',
		hull: found.hull,
		legs: found.legs.map((l) => ({ foot: l.foot, home: l.home })),
		...(old && !opts.reset ? {} : { stride: found.stride, stepHeight: found.stepHeight, stepTime: found.stepTime, follow: found.follow }),
		...(opts.feel ?? {})
	};
	taken.add(walk.id);
	/** @type {any[]} */
	const legsIk = [];
	for (const l of found.legs) {
		const hit = existingIk.get(l.foot);
		if (hit && !(opts.ik && opts.ik !== 'auto' && hit.c.kind !== opts.ik)) continue;
		const c = /** @type {any} */ (makeConstraint(l.kind, taken));
		taken.add(c.id);
		legsIk.push({ ...c, bone: l.foot, target: null, ...(l.kind === 'ikchain' ? { count: l.count, iterations: 10 } : {}), name: 'Leg ' + l.foot });
	}
	// a leg whose IK is replaced (a different kind asked for) loses its old entry on the body
	const replaced = new Set(legsIk.map((c) => c.bone));
	const rest = list.filter((c) => c.kind !== 'walk' && !((c.kind === 'ik2' || c.kind === 'ikchain') && replaced.has(c.bone)));
	const next = [walk, ...rest, ...legsIk];
	if (next.length > MAX_CONSTRAINTS) return { error: 'this body would need ' + next.length + ' constraints (the walk and one per leg): an object takes at most ' + MAX_CONSTRAINTS + '. Remove some first' };
	return { next, walkId: walk.id, legs: found.legs, hull: found.hull, added: legsIk.length };
}
