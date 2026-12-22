// 96 R2: the bones of the object a Script node runs on (sandbox/guestRig.js + scripts.js), the base they are
// posed over (a stopped script returns them to rest), the IK call into the shipped solver, and the one shared
// phase source api.motion() reads (motionNodes.motionOf).
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import * as THREE from 'three';
import { loadSandbox } from '../../src/lib/sandbox/engine.js';
import {
	compileInGuest,
	runEffectInGuest,
	runValueInGuest,
	applyObjectPatch,
	restoreScriptBones,
	setScriptBoneStage,
	scriptBonesPosed,
	loadScriptIk,
	scriptGuestForTest
} from '../../src/lib/sandbox/scripts.js';
import { runParkHooks } from '../../src/lib/parkHooks.js';
import { applyFollowPath, motionOf, tickMotionNodes, resetMotionNodes } from '../../src/lib/motion/motionNodes.js';

let n = 0;
/** compile in the guest and hand back the key @param {string} body @param {string} [shape] */
function compiled(body, shape = 'effect') {
	const key = 'b' + ++n;
	const error = compileInGuest(key, shape, '"use strict";\n' + body);
	if (error) throw new Error(error);
	return key;
}

/** a rigged leg: Group > (hip > knee > foot) + a skinned strip bound at rest. Rest = heads only, identity turns. */
function leg() {
	const root = new THREE.Group();
	const hip = new THREE.Bone(),
		knee = new THREE.Bone(),
		foot = new THREE.Bone(),
		tail = new THREE.Bone();
	hip.name = 'hip';
	knee.name = 'knee';
	foot.name = 'foot';
	tail.name = 'tail';
	hip.position.set(0, 1, 0);
	knee.position.set(0, -0.5, 0);
	foot.position.set(0, -0.5, 0);
	tail.position.set(0, 1, -0.4);
	hip.add(knee);
	knee.add(foot);
	root.add(hip, tail);
	root.updateMatrixWorld(true);
	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 0, 0, 0.5, 0, 0, 0, 0], 3));
	geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0], 4));
	geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
	const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
	root.add(mesh);
	mesh.bind(new THREE.Skeleton([hip, knee, foot, tail]), new THREE.Matrix4());
	return { root, hip, knee, foot, tail };
}
const run = (/** @type {string} */ key, /** @type {any} */ object, api = {}, time = 0) => runEffectInGuest(key, true, object, null, {}, time, {}, api);
const worldOf = (/** @type {any} */ o) => {
	o.updateWorldMatrix(true, false);
	return new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
};

beforeAll(async () => {
	await loadSandbox();
});
beforeEach(() => {
	setScriptBoneStage(false);
	restoreScriptBones();
});

describe('96 R2: api.bone / api.bones', () => {
	it('lists the bones and turns one; the others are not touched', () => {
		const { root, knee, hip, foot } = leg();
		const names = run(compiled('return api.bones();'), root);
		expect(names).toEqual(['hip', 'knee', 'foot', 'tail']);
		run(compiled("api.bone('knee').rotateX(0.5);"), root);
		expect(knee.quaternion.x).toBeCloseTo(Math.sin(0.25), 6);
		expect(hip.quaternion.toArray()).toEqual([0, 0, 0, 1]);
		expect(foot.quaternion.toArray()).toEqual([0, 0, 0, 1]);
		expect(scriptBonesPosed()).toBe(1);
	});

	it('a bone view reads like three: position, quaternion, rotation, rest, parent; a write to rotation counts', () => {
		const { root, knee } = leg();
		const out = run(
			compiled(
				"const k = api.bone('knee'); const r = { parent: k.parent, pos: k.position.toArray(), rest: k.rest.position.toArray(), missing: api.bone('nope') }; k.rotation.z = 0.3; return r;"
			),
			root
		);
		expect(out).toEqual({ parent: 'hip', pos: [0, -0.5, 0], rest: [0, -0.5, 0], missing: null });
		expect(new THREE.Euler().setFromQuaternion(knee.quaternion).z).toBeCloseTo(0.3, 6);
	});

	it('worldPosition follows the object as the script left it, and the turns above the bone', () => {
		const { root, hip, foot } = leg();
		root.position.set(3, 0, 1);
		const out = run(compiled("object.position.x += 2; object.rotation.y = Math.PI / 2; api.bone('hip').rotateZ(Math.PI / 2); return api.bone('foot').worldPosition().toArray();"), root);
		// what three says for the same pose
		expect(root.position.x).toBe(5);
		expect(hip.quaternion.z).toBeCloseTo(Math.SQRT1_2, 6);
		const real = worldOf(foot);
		expect(out[0]).toBeCloseTo(real.x, 5);
		expect(out[1]).toBeCloseTo(real.y, 5);
		expect(out[2]).toBeCloseTo(real.z, 5);
	});

	it('an object without bones answers null / [], and a value script has no bones to reach', () => {
		const plain = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
		expect(run(compiled("return [api.bone('a'), api.bones()];"), plain)).toEqual([null, []]);
		const key = compiled("return api.bone('knee') ? 1 : 0;", 'value');
		expect(() => runValueInGuest(key, {}, 0, {})).toThrow(/runs ON an object/);
	});

	it('only this object\'s own bones can be written: a bad index or a non-number is dropped', () => {
		const { root, knee } = leg();
		run(compiled('api.bones();'), root); // the host knows the rig
		applyObjectPatch(root, { bn: [[99, 0, 0, 0, 0, 0, 0, 1], [1, NaN, 0, 0, 0, 0, 0, 1], ['1', 0, 0, 0, 0, 0, 0, 1], [1, 0, 0, 0, 1, 0, 0]] });
		expect(knee.position.toArray()).toEqual([0, -0.5, 0]);
		expect(scriptBonesPosed()).toBe(0);
		// and an object the host never read a rig for takes no bone rows at all
		const other = leg();
		applyObjectPatch(other.root, { bn: [[1, 9, 9, 9, 0, 0, 0, 1]] });
		expect(other.knee.position.toArray()).toEqual([0, -0.5, 0]);
	});
});

describe('96 R2 risk 2: a script that stops returns its bones to rest', () => {
	it('every tick starts from the bone\'s own pose, so a constant turn does not add up', () => {
		const { root, knee } = leg();
		const key = compiled("api.bone('knee').rotateX(0.2);");
		for (let i = 0; i < 5; i++) {
			restoreScriptBones(); // what the flow tick does before effects
			run(key, root);
		}
		expect(2 * Math.asin(knee.quaternion.x)).toBeCloseTo(0.2, 6);
	});

	it('the tick after the script is gone, the bones are back where they were', () => {
		const { root, knee, tail } = leg();
		tail.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.4); // an authored pose that is not rest
		const authored = tail.quaternion.toArray();
		run(compiled("api.bone('knee').rotateX(0.7); api.bone('tail').rotateY(0.3); api.bone('tail').position.y += 1;"), root);
		expect(knee.quaternion.x).not.toBe(0);
		expect(tail.position.y).toBe(2);
		expect(restoreScriptBones()).toBe(2);
		expect(knee.quaternion.toArray()).toEqual([0, 0, 0, 1]);
		expect(tail.quaternion.toArray()).toEqual(authored);
		expect(tail.position.y).toBe(1);
		expect(scriptBonesPosed()).toBe(0);
	});

	// a save holds the park for many frames, and the flow tick goes on meanwhile
	it('a tick while a save holds the bones at rest does not leave the old pose on them', () => {
		const { root, knee } = leg();
		run(compiled("api.bone('knee').rotateX(0.7);"), root);
		const letGo = runParkHooks();
		expect(knee.quaternion.toArray()).toEqual([0, 0, 0, 1]);
		restoreScriptBones(); // the tick after the script was stopped
		letGo();
		expect(knee.quaternion.toArray()).toEqual([0, 0, 0, 1]);
		expect(scriptBonesPosed()).toBe(0);
	});

	it('a script that poses a bone again while a save holds it keeps the newer pose, and its base', () => {
		const { root, knee } = leg();
		run(compiled("api.bone('knee').rotateX(0.7);"), root);
		const letGo = runParkHooks();
		restoreScriptBones();
		run(compiled("api.bone('knee').rotateX(0.2);"), root);
		const newer = knee.quaternion.toArray();
		letGo();
		expect(knee.quaternion.toArray()).toEqual(newer);
		restoreScriptBones();
		expect(knee.quaternion.toArray()).toEqual([0, 0, 0, 1]);
	});

	// 96 union: a script that runs in the pose stage (after the mixers) poses its bones there, and the flow tick,
	// its own requestAnimationFrame loop, must not take them back before the frame is drawn
	it('the flow tick leaves a pose-stage script\'s bones alone; the stage takes its own back', () => {
		const a = leg();
		const b = leg();
		const key = compiled("api.bone('knee').rotateX(0.7);");
		run(key, a.root); // posed from the flow tick
		setScriptBoneStage(true);
		run(key, b.root); // posed in the pose stage
		setScriptBoneStage(false);
		expect(scriptBonesPosed()).toBe(2);
		expect(restoreScriptBones(false)).toBe(1); // the flow tick's restore
		expect(a.knee.quaternion.toArray()).toEqual([0, 0, 0, 1]);
		expect(b.knee.quaternion.x).toBeCloseTo(Math.sin(0.35), 6);
		expect(scriptBonesPosed()).toBe(1);
		expect(restoreScriptBones(true)).toBe(1); // preparePoseStage's
		expect(b.knee.quaternion.toArray()).toEqual([0, 0, 0, 1]);
		expect(scriptBonesPosed()).toBe(0);
	});

	it('a staged constant turn does not add up over frames, and a park lifts it like any script pose', () => {
		const { root, knee } = leg();
		const key = compiled("api.bone('knee').rotateX(0.2);");
		for (let i = 0; i < 5; i++) {
			restoreScriptBones(false); // a flow tick in between changes nothing
			restoreScriptBones(true); // preparePoseStage
			setScriptBoneStage(true);
			run(key, root);
			setScriptBoneStage(false);
		}
		expect(2 * Math.asin(knee.quaternion.x)).toBeCloseTo(0.2, 6);
		const back = runParkHooks();
		expect(knee.quaternion.toArray()).toEqual([0, 0, 0, 1]);
		back();
		expect(2 * Math.asin(knee.quaternion.x)).toBeCloseTo(0.2, 6);
	});

	it('a script that throws keeps none of its pose', () => {
		const { root, knee } = leg();
		expect(() => run(compiled("api.bone('knee').rotateX(0.7); throw new Error('boom');"), root)).toThrow(/boom/);
		expect(knee.quaternion.toArray()).toEqual([0, 0, 0, 1]);
		expect(scriptBonesPosed()).toBe(0);
	});

	it('a bone something else moved since keeps that pose', () => {
		const { root, knee } = leg();
		run(compiled("api.bone('knee').rotateX(0.7);"), root);
		knee.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.25); // a clip, a constraint, a rig fix
		const theirs = knee.quaternion.toArray();
		expect(restoreScriptBones()).toBe(0);
		expect(knee.quaternion.toArray()).toEqual(theirs);
	});

	it('two scripts on one bone in one tick share ONE base', () => {
		const { root, knee } = leg();
		run(compiled("api.bone('knee').rotateX(0.3);"), root);
		run(compiled("api.bone('knee').rotateX(0.3);"), root); // reads what the first one left
		expect(2 * Math.asin(knee.quaternion.x)).toBeCloseTo(0.6, 6);
		restoreScriptBones();
		expect(knee.quaternion.toArray()).toEqual([0, 0, 0, 1]);
	});

	it('a serializer that parks reads the bones at their own pose, and the script pose comes back after', () => {
		const { root, knee } = leg();
		run(compiled("api.bone('knee').rotateX(0.7);"), root);
		const posedPose = knee.quaternion.toArray();
		const unpark = runParkHooks();
		expect(knee.quaternion.toArray()).toEqual([0, 0, 0, 1]);
		unpark();
		expect(knee.quaternion.toArray()).toEqual(posedPose);
		expect(restoreScriptBones()).toBe(1); // still known as a script pose
	});
});

describe('96 R2: api.ik solves with the shipped solver (rig/constraintCore.js)', () => {
	it('answers "loading" until the solver chunk is in, then reaches the target and bends toward the pole', async () => {
		const { root, knee, foot } = leg();
		const key = compiled("return api.ik({ chain: ['hip', 'knee', 'foot'], target: [0.3, 0.4, 0.2], pole: [0, 0.5, 2] });");
		const first = run(key, root);
		if (first.loading) expect(first).toMatchObject({ ok: false, loading: true, reached: false });
		await loadScriptIk();
		restoreScriptBones();
		const out = run(key, root);
		expect(out.ok).toBe(true);
		expect(out.reached).toBe(true);
		const at = worldOf(foot);
		expect(at.distanceTo(new THREE.Vector3(0.3, 0.4, 0.2))).toBeLessThan(1e-3);
		expect(worldOf(knee).z).toBeGreaterThan(0.1); // the knee went to the pole's side (+z)
	});

	it('works in world space when the object stands somewhere else and is turned', async () => {
		await loadScriptIk();
		const { root, foot } = leg();
		root.position.set(4, 0.5, -2);
		root.rotation.y = 1.1;
		root.updateMatrixWorld(true);
		const target = new THREE.Vector3(0.1, 0.35, 0.25).applyMatrix4(root.matrixWorld);
		const out = run(compiled('return api.ik({ chain: "foot", length: 2, target: ' + JSON.stringify(target.toArray()) + ' });'), root);
		expect(out.reached).toBe(true);
		expect(worldOf(foot).distanceTo(target)).toBeLessThan(1e-3);
	});

	it('out of reach straightens toward the target and says by how much it misses', async () => {
		await loadScriptIk();
		const { root, foot } = leg();
		const out = run(compiled("return api.ik({ chain: ['hip', 'knee', 'foot'], target: [0, -3, 0] });"), root);
		expect(out.reached).toBe(false);
		expect(out.miss).toBeCloseTo(3, 2); // the leg is 1 long, the target 4 below the hip
		expect(worldOf(foot).y).toBeCloseTo(0, 3);
	});

	it('the answer is a function of the target alone (from rest), so it does not creep frame to frame', async () => {
		await loadScriptIk();
		const { root, hip, knee } = leg();
		const key = compiled("api.ik({ chain: ['hip', 'knee', 'foot'], target: [0.2, 0.3, 0.1], pole: [0, 0.5, 2] });");
		run(key, root);
		const once = [hip.quaternion.toArray(), knee.quaternion.toArray()];
		for (let i = 0; i < 20; i++) run(key, root); // no restore between: the worst case
		expect(hip.quaternion.toArray()).toEqual(once[0]);
		expect(knee.quaternion.toArray()).toEqual(once[1]);
	});

	it('refuses a chain that is not parent to child, and a missing bone, in words', async () => {
		await loadScriptIk();
		const { root } = leg();
		expect(() => run(compiled("api.ik({ chain: ['hip', 'foot'], target: [0, 0, 0] });"), root)).toThrow(/"foot" is not a child of "hip"/);
		expect(() => run(compiled("api.ik({ chain: ['hip', 'shin'], target: [0, 0, 0] });"), root)).toThrow(/no bone "shin"/);
		expect(() => run(compiled("api.ik({ chain: ['hip', 'knee', 'foot'] });"), root)).toThrow(/target/);
	});
});

describe('96 R2: what the guest sends is checked on the host', () => {
	it('a job written by hand (bad indices, a huge chain, a missing pose) is refused in words, never run', async () => {
		await loadScriptIk();
		const { root, hip, knee } = leg();
		// scene code has no name for the bridge, so the hand-written jobs go to the host's ik op directly,
		// while a script runs on the rig (api.keys() is the moment: the host answers it mid-run)
		const g = /** @type {any} */ (scriptGuestForTest());
		const j = { target: [0, 0, 0], root: [0, 0, 0, 0, 0, 0, 1, 1], loc: {} };
		const jobs = [{ ...j, chain: [0, 99] }, { ...j, chain: new Array(5000).fill(0) }, { ...j, chain: [0, 2] }, { ...j, chain: [0, 1, 2] }, { ...j, chain: [0, 1, 2], target: ['x', 0, 0] }, null];
		/** @type {any[]} */
		let out = [];
		const api = {
			keys: () => {
				out = jobs.map((job) => {
					const r = g.ops.ik(job);
					return (r && r.error) || 'ran';
				});
				return {};
			}
		};
		run(compiled(`api.bones(); api.keys();`), root, api);
		expect(out).toHaveLength(6);
		for (const words of out) expect(words).toMatch(/^ik: /);
		expect(out[3]).toMatch(/missing the pose/);
		expect(hip.quaternion.toArray()).toEqual([0, 0, 0, 1]);
		expect(knee.quaternion.toArray()).toEqual([0, 0, 0, 1]);
	});

	it('a bone patch longer than the rig is cut at one row per bone', () => {
		const { root, knee } = leg();
		run(compiled('api.bones();'), root);
		const rows = Array.from({ length: 10000 }, () => [1, 0, -0.5, 0, 0, 0, 0, 1]);
		rows[9999] = [1, 5, 5, 5, 0, 0, 0, 1]; // far past the cut
		applyObjectPatch(root, { bn: rows });
		expect(knee.position.toArray()).toEqual([0, -0.5, 0]);
	});
});

describe('96 R2 risk 1: one shared phase source', () => {
	const PATH = { points: [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]], closed: true, smooth: false, speed: 0.5, align: true };
	/** one peer's view of the same walker over [from, to] at `fps` */
	function peer(/** @type {string} */ name, /** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ fps) {
		const scene = new THREE.Group();
		const o = new THREE.Object3D();
		o.uuid = 'walker';
		scene.add(o);
		let m = null;
		for (let t = from; t <= to + 1e-9; t += 1 / fps) {
			applyFollowPath(o, null, PATH, t, { root: scene, key: name });
			m = motionOf(name, o, t);
			tickMotionNodes();
		}
		// the last frame lands exactly on `to` for every peer (they share the clock, not the frame rate)
		applyFollowPath(o, null, PATH, to, { root: scene, key: name });
		m = motionOf(name, o, to);
		tickMotionNodes();
		return /** @type {NonNullable<typeof m>} */ (m);
	}

	it('a peer there from the start and a late joiner at another frame rate read the SAME distance', () => {
		resetMotionNodes();
		const host = peer('host', 100, 130, 60);
		const joiner = peer('joiner', 129.5, 130, 13);
		expect(host.shared).toBe(true);
		expect(joiner.shared).toBe(true);
		expect(host.distance).toBe(0.5 * 130);
		expect(joiner.distance).toBe(host.distance);
		expect(joiner.speed).toBeGreaterThan(0.3);
	});

	it('an object no shared mover carries falls back to this peer\'s own odometer and says so', () => {
		resetMotionNodes();
		const o = new THREE.Object3D();
		o.uuid = 'pushed';
		let m = motionOf('k', o, 0);
		for (let i = 1; i <= 10; i++) {
			o.position.x = i * 0.1;
			m = motionOf('k', o, i * 0.05);
			tickMotionNodes();
		}
		expect(m.shared).toBe(false);
		expect(m.distance).toBeCloseTo(1, 6);
		expect(m.heading).toBeCloseTo(0, 6);
		expect(m.velocity[0]).toBeGreaterThan(0.5);
	});

	it('a mover that stopped publishing is no longer called shared', () => {
		resetMotionNodes();
		const scene = new THREE.Group();
		const o = new THREE.Object3D();
		o.uuid = 'left-the-path';
		scene.add(o);
		applyFollowPath(o, null, PATH, 5, { root: scene, key: 'p' });
		expect(motionOf('r', o, 5).shared).toBe(true);
		tickMotionNodes();
		tickMotionNodes();
		expect(motionOf('r', o, 5.1).shared).toBe(false);
	});
});
