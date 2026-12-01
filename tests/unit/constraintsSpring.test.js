// 96 R6 (lane mac-96-constraints): the two constraint kinds with state between frames.
//   follow — DAMPED FOLLOW: copy's pose, reached with a lag of `damp` seconds, frame-rate independent;
//   spring — SPRING CHAIN: the tip and `count` joints above it swing on the jiggle node's own bone spring
//            (sim/jiggleRuntime springBoneStep), settle where every peer settles, never drift the base.
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { runParkHooks } from '../../src/lib/parkHooks.js';
import { normalizeConstraint, applyConstraint, nodesWritten, CONSTRAINT_KINDS, FOLLOW_DAMP } from '../../src/lib/rig/constraintCore.js';
import { JIGGLE_DEFAULTS } from '../../src/lib/sim/jiggleCore.js';
import { tickConstraints, markConstraintsDirty, resetConstraintRuntimeForTest, lastResults } from '../../src/lib/rig/constraintRuntime.js';

beforeEach(() => resetConstraintRuntimeForTest());

const yaw = (/** @type {THREE.Quaternion} */ q) => new THREE.Euler().setFromQuaternion(q, 'YXZ').y;

/** a leader that turns, and a follower beside it (plain objects) */
function pair() {
	const group = new THREE.Group();
	const leader = new THREE.Mesh();
	const follower = new THREE.Mesh();
	follower.position.set(1, 0, 0);
	group.add(leader, follower);
	group.updateMatrixWorld(true);
	objectsGroup.set(/** @type {any} */ (group));
	return { group, leader, follower };
}

/** a model with a root bone and a tail of `n` bones along -z, 0.12 m each */
function tailModel(n = 4) {
	const group = new THREE.Group();
	const model = new THREE.Group();
	model.name = 'Fox';
	const root = new THREE.Bone();
	root.name = 'hips';
	model.add(root);
	let parent = root;
	/** @type {THREE.Bone[]} */
	const tail = [];
	for (let i = 1; i <= n; i++) {
		const b = new THREE.Bone();
		b.name = 'tail' + i;
		b.position.set(0, 0, -0.12);
		parent.add(b);
		tail.push(b);
		parent = b;
	}
	group.add(model);
	group.updateMatrixWorld(true);
	objectsGroup.set(/** @type {any} */ (group));
	return { group, model, root, tail };
}

/** run the runtime for `seconds` at `fps` (now in ms), calling `each(t)` before every frame @param {number} seconds @param {number} fps */
function run(seconds, fps, start = 1000, each = (/** @type {number} */ _t) => {}) {
	const step = 1000 / fps;
	let now = start;
	for (let t = 0; t < seconds * 1000; t += step) {
		each(t / 1000);
		now += step;
		tickConstraints({ now });
	}
	return now;
}

describe('normalize: follow and spring', () => {
	it('are known kinds with clamped fields and defaults', () => {
		expect(CONSTRAINT_KINDS).toContain('follow');
		expect(CONSTRAINT_KINDS).toContain('spring');
		const f = /** @type {any} */ (normalizeConstraint({ id: 'f', kind: 'follow', target: { uuid: 't' } }));
		expect([f.rotation, f.position, f.damp, f.offset]).toEqual([true, [false, false, false], FOLLOW_DAMP, null]);
		const f2 = /** @type {any} */ (normalizeConstraint({ id: 'f', kind: 'follow', damp: 99, position: [true, 'x', true], rotation: false }));
		expect([f2.damp, f2.position, f2.rotation]).toEqual([5, [true, false, true], false]);
		expect(/** @type {any} */ (normalizeConstraint({ id: 'f', kind: 'follow', damp: -1 })).damp).toBe(0.01);
		const s = /** @type {any} */ (normalizeConstraint({ id: 's', kind: 'spring' }));
		expect([s.count, s.stiffness, s.damping, s.gravity, s.maxOffset]).toEqual([3, JIGGLE_DEFAULTS.stiffness, JIGGLE_DEFAULTS.damping, JIGGLE_DEFAULTS.gravity, JIGGLE_DEFAULTS.maxOffset]);
		const s2 = /** @type {any} */ (normalizeConstraint({ id: 's', kind: 'spring', count: 40, stiffness: 1e6, damping: -3, gravity: 'x' }));
		expect([s2.count, s2.stiffness, s2.damping, s2.gravity]).toEqual([15, 2000, 0, JIGGLE_DEFAULTS.gravity]);
		expect(/** @type {any} */ (normalizeConstraint({ id: 's', kind: 'spring', count: -2 })).count).toBe(0);
	});

	it('a spring writes the tip and its joints; count 0 is the tip alone', () => {
		const { tail } = tailModel();
		const c = /** @type {any} */ (normalizeConstraint({ id: 's', kind: 'spring', bone: 'tail4', count: 3 }));
		expect(nodesWritten(tail[3], c)).toEqual(tail);
		expect(nodesWritten(tail[3], { ...c, count: 0 })).toEqual([tail[3]]);
	});
});

describe('follow (damped follow)', () => {
	it('without a memo it is a plain copy of the rotation (a bake, an export)', () => {
		const { leader, follower } = pair();
		leader.rotation.y = 1;
		leader.updateMatrixWorld(true);
		const c = /** @type {any} */ (normalizeConstraint({ id: 'f', kind: 'follow', target: { uuid: leader.uuid } }));
		const r = applyConstraint(follower, c, () => leader, {});
		expect(r.ok).toBe(true);
		expect(yaw(follower.quaternion)).toBeCloseTo(1, 5);
		expect(follower.position.x).toBe(1); // position channels off by default
	});

	it('trails a turning target by `damp` seconds, frame-rate independent, and arrives', () => {
		const at = (/** @type {number} */ fps) => {
			resetConstraintRuntimeForTest();
			const { leader, follower } = pair();
			follower.userData.constraints = [{ id: 'f', kind: 'follow', target: { uuid: leader.uuid }, damp: 0.25 }];
			markConstraintsDirty();
			const fresh = () => leader.updateMatrixWorld(true); // the renderer refreshes targets every frame
			let now = run(0.1, fps, 1000, fresh); // settled on the leader at rest
			leader.rotation.y = 1; // the head turns at once
			const half = /** @type {number[]} */ ([]);
			now = run(0.25, fps, now, fresh);
			half.push(yaw(follower.quaternion));
			run(2, fps, now, fresh);
			half.push(yaw(follower.quaternion));
			return half;
		};
		const [lag30, end30] = at(30);
		const [lag120, end120] = at(120);
		// after one time constant: 1 - e^-1 = 63 % of the way (slerp over 1 rad is close to linear)
		expect(lag30).toBeGreaterThan(0.55);
		expect(lag30).toBeLessThan(0.7);
		expect(Math.abs(lag30 - lag120)).toBeLessThan(0.03);
		expect(end30).toBeCloseTo(1, 2);
		expect(end120).toBeCloseTo(1, 2);
		expect(lastResults.get([...lastResults.keys()][0])?.ok).toBe(true);
	});

	it('trails the target position too when asked, keeping the offset; a teleport snaps', () => {
		const { leader, follower } = pair();
		const c = /** @type {any} */ (
			normalizeConstraint({ id: 'f', kind: 'follow', target: { uuid: leader.uuid }, position: [true, true, true], offset: [1, 0, 0, 0, 0, 0, 1, 1, 1, 1], damp: 0.5 })
		);
		const memo = {};
		applyConstraint(follower, c, () => leader, { memo, dt: 1 / 60 });
		expect(follower.position.x).toBeCloseTo(1, 5);
		leader.position.x = 1;
		leader.updateMatrixWorld(true);
		follower.position.set(1, 0, 0); // back on its base, as the runtime does each frame
		follower.updateMatrixWorld(true);
		applyConstraint(follower, c, () => leader, { memo, dt: 0.1 });
		expect(follower.position.x).toBeGreaterThan(1.1);
		expect(follower.position.x).toBeLessThan(1.5);
		leader.position.x = 50; // a teleport
		leader.updateMatrixWorld(true);
		applyConstraint(follower, c, () => leader, { memo, dt: 1 / 60 });
		expect(follower.position.x).toBeCloseTo(51, 5);
	});
});

describe('spring (spring chain on the jiggle bone spring)', () => {
	it('is not run without the runtime (no solver handed in): nothing moves', () => {
		const { tail } = tailModel();
		const c = /** @type {any} */ (normalizeConstraint({ id: 's', kind: 'spring', bone: 'tail4', gravity: 1 }));
		expect(applyConstraint(tail[3], c, () => null, {})).toEqual({ ok: false, reason: 'not run here' });
		expect(tail.every((b) => b.quaternion.equals(new THREE.Quaternion()))).toBe(true);
	});

	it('a moving body leaves the tail behind; standing still it settles back on the base', () => {
		const { model, tail } = tailModel();
		model.userData.constraints = [{ id: 's', kind: 'spring', bone: 'tail4', count: 3, gravity: 0, damping: 0.3 }];
		markConstraintsDirty();
		let now = run(0.2, 60);
		expect(tail.every((b) => Math.abs(b.quaternion.w) > 0.9999)).toBe(true); // at rest: no swing
		// the body moves +x: the tail tips lag toward -x, so the tail turns about y
		now = run(0.3, 60, now, (t) => {
			model.position.x = t * 2;
		});
		const tipWorld = tail[3].getWorldPosition(new THREE.Vector3());
		const restTip = new THREE.Vector3(model.position.x, 0, -0.48);
		expect(tipWorld.x).toBeLessThan(restTip.x - 0.02);
		expect(lastResults.get(model.uuid + '|s')?.ok).toBe(true);
		run(6, 60, now); // each link rings off its parent's swing: the chain takes ~4 s to settle at damping 0.3
		for (const b of tail) expect(Math.abs(b.quaternion.w)).toBeGreaterThan(0.9999);
	});

	it('a slow frame is not a fling: at 3 fps the tail swings about as far as at 10 fps', () => {
		/** @param {number} fps */
		const worst = (fps) => {
			resetConstraintRuntimeForTest();
			const { model, tail } = tailModel();
			model.userData.constraints = [{ id: 's', kind: 'spring', bone: 'tail4', count: 3, gravity: 0, damping: 0.5 }];
			markConstraintsDirty();
			let now = run(0.2, fps);
			let off = 0;
			run(2, fps, now, (t) => {
				model.position.x = t * 1.4; // the fox's pace on its path
				model.updateMatrixWorld(true);
				const tip = tail[3].getWorldPosition(new THREE.Vector3());
				off = Math.max(off, Math.hypot(tip.x - model.position.x, tip.z + 0.48));
			});
			return off;
		};
		const capped = worst(10); // 0.1 s frames: the step covers each frame exactly
		const slow = worst(3);
		expect(capped).toBeGreaterThan(0.05);
		// measured: 10 fps 0.19 m, 3 fps 0.18 m; without the carry a 0.33 s frame flung the tip 0.37 m
		expect(slow).toBeLessThan(capped * 1.3);
	});

	it('gravity sags it to the same pose at any frame rate (a late joiner settles where the host is)', () => {
		const sag = (/** @type {number} */ fps) => {
			resetConstraintRuntimeForTest();
			const { model, tail } = tailModel();
			model.userData.constraints = [{ id: 's', kind: 'spring', bone: 'tail4', count: 3, gravity: 1, damping: 0.6 }];
			markConstraintsDirty();
			run(4, fps);
			return tail[3].getWorldPosition(new THREE.Vector3());
		};
		const a = sag(60), b = sag(144);
		expect(a.y).toBeLessThan(-0.02); // it hangs
		expect(a.distanceTo(b)).toBeLessThan(0.005);
	});

	it('never becomes the authored pose: a park shows the base, a removed spring lets go', () => {
		const { model, tail } = tailModel();
		model.userData.constraints = [{ id: 's', kind: 'spring', bone: 'tail4', count: 3, gravity: 1 }];
		markConstraintsDirty();
		run(1, 60);
		expect(Math.abs(tail[0].quaternion.w)).toBeLessThan(0.9999);
		const restore = runParkHooks();
		expect(tail.every((b) => b.quaternion.equals(new THREE.Quaternion()))).toBe(true);
		restore();
		model.userData.constraints = [];
		markConstraintsDirty();
		tickConstraints({ now: 99999 });
		expect(tail.every((b) => b.quaternion.equals(new THREE.Quaternion()))).toBe(true);
	});

	it('a chain longer than the bones above the tip says so', () => {
		const { model } = tailModel(2);
		model.userData.constraints = [{ id: 's', kind: 'spring', bone: 'tail2', count: 6 }];
		markConstraintsDirty();
		run(0.05, 60);
		expect(lastResults.get(model.uuid + '|s')).toEqual({ ok: false, reason: 'chain too short' });
	});
});
