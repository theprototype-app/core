// 107b K1 — the `rig` tool: constraints set, read and removed by tool on plain child parts and on bones, solved by the
// real runtime (102 M7). The two worked builds of the tool's help (hydraulic arm, leg reaches a point) are built here
// as plain part trees and checked by their geometry after a frame.
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { undoStack } from '../../src/lib/history.js';
import { tickConstraints, resetConstraintRuntimeForTest, markConstraintsDirty } from '../../src/lib/rig/constraintRuntime.js';
import { runRig, placeOf, resolveRef, readKind, toolKind, statusWords } from '../../src/lib/ai/rigToolsRun.js';
import { RIG_AI_TOOLS, RIG_RECIPES, RIG_KINDS } from '../../src/lib/ai/rigTools.js';
import { personToolReads } from '../../src/lib/ai/personToolNames.js';
import { summarizeToolCall } from '../../src/lib/agentLogSummary.js';

const W = (/** @type {THREE.Object3D} */ o) => o.getWorldPosition(new THREE.Vector3());
/** the world direction of a node's local axis @param {THREE.Object3D} o @param {THREE.Vector3} axis */
const axisW = (o, axis) => axis.clone().applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion())).normalize();
/** @param {string} name @param {THREE.Object3D} [parent] @param {number[]} [at] */
function node(name, parent, at = [0, 0, 0]) {
	const n = new THREE.Group();
	n.name = name;
	n.position.fromArray(at);
	parent?.add(n);
	return n;
}
/** one frame as the app runs it: the render has refreshed every world matrix, then the constraints pass */
const frame = (/** @type {number} */ t) => {
	/** @type {any} */ (get(objectsGroup)).updateMatrixWorld(true);
	markConstraintsDirty();
	tickConstraints({ now: t });
	/** @type {any} */ (get(objectsGroup)).updateMatrixWorld(true);
};

/** the hydraulic arm of the help text, as plain parts: Base{Barrel mount}, Shoulder{Arm, Rod mount} */
function arm() {
	const group = new THREE.Group();
	const base = node('Base', group);
	const barrel = node('Barrel mount', base, [1, 0.5, 0]);
	const shoulder = node('Shoulder', group, [0, 1, 0]);
	node('Arm', shoulder, [1.5, 0, 0]);
	const rod = node('Rod mount', shoulder, [2, 0, 0]);
	group.updateMatrixWorld(true);
	objectsGroup.set(/** @type {any} */ (group));
	return { group, base, barrel, shoulder, rod };
}

/** the leg of the help text: Body{Hip{Knee{Ankle}}} hanging straight down, a target and a pole */
function leg() {
	const group = new THREE.Group();
	const body = node('Body', group, [0, 2, 0]);
	const hip = node('Hip', body);
	const knee = node('Knee', hip, [0, -0.5, 0]);
	const ankle = node('Ankle', knee, [0, -0.5, 0]);
	const target = node('Foot target', group, [0.4, 1.3, 0.2]);
	const pole = node('Knee pole', group, [0, 1.5, 2]);
	group.updateMatrixWorld(true);
	objectsGroup.set(/** @type {any} */ (group));
	return { group, body, hip, knee, ankle, target, pole };
}

beforeEach(() => resetConstraintRuntimeForTest());

describe('rig tool: the hydraulic arm on plain child parts', () => {
	it('aims barrel and rod at each other, clamps the shoulder, all in ONE undo step', async () => {
		const { barrel, shoulder, rod } = arm();
		const before = get(undoStack).length;
		const res = await runRig({
			action: 'set',
			constraints: [
				{ object: 'Barrel mount', kind: 'look_at', target: 'Rod mount', aim: '+y' },
				{ object: 'Rod mount', kind: 'look_at', target: 'Barrel mount', aim: '-y' },
				{ object: 'Shoulder', kind: 'limit', z: [0, 60] }
			]
		});
		expect(res.ok, JSON.stringify(res)).toBe(true);
		expect(res.set.map((/** @type {any} */ s) => s.kind)).toEqual(['look_at', 'look_at', 'limit']);
		expect(get(undoStack).length).toBe(before + 1); // three objects, one step
		// each constraint lives on the part it poses (their uuids are shared by every peer)
		expect(barrel.userData.constraints[0]).toMatchObject({ kind: 'lookat', bone: '', aim: '+y', target: { uuid: rod.uuid } });
		expect(shoulder.userData.constraints[0]).toMatchObject({ kind: 'limit', axes: [false, false, true], min: [-45, -45, 0], max: [45, 45, 60] });
		// turn the shoulder past its stop: it holds at 60, and the piston stays on one line
		shoulder.rotation.z = THREE.MathUtils.degToRad(80);
		for (let i = 0; i < 3; i++) frame(100 + i);
		const ez = new THREE.Euler().setFromQuaternion(shoulder.quaternion, 'XYZ').z;
		expect(THREE.MathUtils.radToDeg(ez)).toBeCloseTo(60, 3);
		const line = W(rod).sub(W(barrel)).normalize();
		expect(axisW(barrel, new THREE.Vector3(0, 1, 0)).dot(line)).toBeGreaterThan(0.9999);
		expect(axisW(rod, new THREE.Vector3(0, -1, 0)).dot(line.clone().negate())).toBeGreaterThan(0.9999);
		// the authored pose stays authored: the shoulder's base keeps the 80 the person typed
		const read = runRig({ action: 'list', object: 'Shoulder' });
		const got = await read;
		expect(got.constraints[0]).toMatchObject({ kind: 'limit', z: [0, 60], status: 'active' });
	});

	it('answers each status after a frame and lists the whole scene', async () => {
		arm();
		const res = await runRig({ action: 'set', constraints: [{ object: 'Barrel mount', kind: 'look_at', target: 'Rod mount', aim: '+y' }] });
		frame(5);
		const all = await runRig({ action: 'list' });
		expect(all.objects).toHaveLength(1);
		expect(all.objects[0]).toMatchObject({ object: 'Barrel mount', in: 'Base' });
		expect(all.objects[0].constraints[0]).toMatchObject({ id: res.set[0].id, kind: 'look_at', target: { object: 'Rod mount' }, status: 'on target' });
		// the object read lists its constraints and those of its parts
		const one = await runRig({ action: 'list', object: 'Base' });
		expect(one.constraints[0]).toMatchObject({ on: 'Barrel mount', kind: 'look_at' });
		expect(one.parts).toEqual(['Barrel mount']);
	});
});

describe('rig tool: a leg reaches a point (two-bone IK on plain parts)', () => {
	it('bends hip and knee so the ankle is on the target, the knee toward the pole', async () => {
		const { ankle, target, knee, pole, hip } = leg();
		const res = await runRig({ action: 'set', constraints: [{ object: 'Ankle', kind: 'two_bone_ik', target: 'Foot target', pole: 'Knee pole' }] });
		expect(res.ok, JSON.stringify(res)).toBe(true);
		frame(10);
		expect(W(ankle).distanceTo(W(target))).toBeLessThan(1e-3);
		// the knee bends toward the pole's side (+z)
		const mid = W(hip).add(W(ankle)).multiplyScalar(0.5);
		expect(W(knee).z - mid.z).toBeGreaterThan(0.05);
		expect(W(pole).z).toBeGreaterThan(0);
		const read = await runRig({ action: 'list', object: 'Ankle' });
		expect(read.constraints[0]).toMatchObject({ kind: 'two_bone_ik', pole: { object: 'Knee pole' }, status: 'on target' });
	});

	it('says how far out of reach the target is', async () => {
		const { target, ankle } = leg();
		target.position.set(0, -3, 0); // 5 m below the hip, the leg is 1 m long
		const res = await runRig({ action: 'set', constraints: [{ object: 'Ankle', kind: 'two_bone_ik', target: 'Foot target' }] });
		frame(20);
		const read = await runRig({ action: 'list', object: 'Ankle' });
		expect(read.constraints[0].status).toMatch(/^out of reach by 4\.0\d m$/);
		expect(W(ankle).y).toBeCloseTo(1, 2); // straight down, as far as it goes
		expect(res.set[0].id).toBe(read.constraints[0].id);
	});

	it('refuses an IK tip without enough parents, and names how to fix it', async () => {
		leg();
		const res = await runRig({ action: 'set', constraints: [{ object: 'Body', kind: 'two_bone_ik', target: 'Foot target' }] });
		expect(res.error).toMatch(/2 parents above it: "Body" has 0\. Nest the parts \(set_pivot/);
	});

	it('warns when a part sits inside an unevenly stretched object (the turn shears)', async () => {
		const { barrel, base } = arm();
		base.scale.set(1, 0.25, 0.5);
		const res = await runRig({ action: 'set', constraints: [{ object: 'Barrel mount', kind: 'look_at', target: 'Rod mount' }] });
		expect(res.ok).toBe(true);
		expect(res.warnings[0]).toMatch(/^"Base", which "Barrel mount" sits inside, is stretched unevenly \(scale 1, 0.25, 0.5\)/);
		expect(barrel.userData.constraints).toHaveLength(1);
	});

	it('warns when a joint has a set_pivot point the solver will not use', async () => {
		const { knee } = leg();
		knee.userData.origin = [0, 0.1, 0];
		const res = await runRig({ action: 'set', constraints: [{ object: 'Ankle', kind: 'two_bone_ik', target: 'Foot target' }] });
		expect(res.ok).toBe(true);
		expect(res.warnings[0]).toMatch(/Knee has a set_pivot point: .*set_pivot \{group: true\} group/);
	});
});

describe('rig tool: kinds, changes, limits and atomic calls', () => {
	it('parent keeps today\'s offset and follows; copy with position only', async () => {
		const { group } = arm();
		const lamp = node('Lamp', group, [3, 3, 0]);
		group.updateMatrixWorld(true);
		const was = W(lamp);
		const res = await runRig({ action: 'set', constraints: [{ object: 'Lamp', kind: 'parent', target: 'Shoulder' }] });
		expect(res.set[0].kind).toBe('parent');
		expect(lamp.userData.constraints[0].offset).toHaveLength(10);
		frame(1);
		expect(W(lamp).distanceTo(was)).toBeLessThan(1e-4); // stays where it is …
		const shoulder = /** @type {any} */ (group.getObjectByName('Shoulder'));
		shoulder.position.x += 1;
		frame(2);
		expect(W(lamp).x).toBeCloseTo(was.x + 1, 4); // … then follows
		const c = await runRig({ action: 'set', constraints: [{ object: 'Lamp', id: res.set[0].id, rotation: false }] });
		expect(c.set[0]).toMatchObject({ kind: 'parent', rotation: false });
	});

	it('changes one by id, and a kind cannot change', async () => {
		arm();
		const res = await runRig({ action: 'set', constraints: [{ object: 'Shoulder', kind: 'limit', z: [0, 60] }] });
		const id = res.set[0].id;
		const ch = await runRig({ action: 'set', constraints: [{ object: 'Shoulder', id, z: [-10, 30], weight: 0.5 }] });
		expect(ch.set[0]).toMatchObject({ id, z: [-10, 30], weight: 0.5 });
		const bad = await runRig({ action: 'set', constraints: [{ object: 'Shoulder', id, kind: 'look_at' }] });
		expect(bad.error).toMatch(/a kind cannot change/);
	});

	it('one bad entry writes nothing at all', async () => {
		const { barrel } = arm();
		const before = get(undoStack).length;
		const res = await runRig({
			action: 'set',
			constraints: [
				{ object: 'Barrel mount', kind: 'look_at', target: 'Rod mount' },
				{ object: 'Rod mount', kind: 'look_at' }
			]
		});
		expect(res.error).toMatch(/^nothing was changed: #2 look_at needs a target/);
		expect(barrel.userData.constraints).toBeUndefined();
		expect(get(undoStack).length).toBe(before);
	});

	it('explains every refusal in words', async () => {
		arm();
		const say = async (/** @type {any} */ c) => (await runRig({ action: 'set', constraints: [c] })).error;
		expect(await say({ object: 'Nope', kind: 'limit', z: [0, 1] })).toMatch(/no object "Nope" has that uuid or name/);
		expect(await say({ object: 'Shoulder', kind: 'wiggle' })).toMatch(/kind: one of look_at, copy, parent, limit, two_bone_ik, ik_chain/);
		expect(await say({ object: 'Shoulder', kind: 'limit' })).toMatch(/limit needs an axis/);
		expect(await say({ object: 'Shoulder', kind: 'limit', z: [60, 0] })).toMatch(/min 60 is above max 0/);
		expect(await say({ object: 'Shoulder', kind: 'limit', z: [0, 60], target: 'Base' })).toMatch(/limit takes no target/);
		expect(await say({ object: 'Shoulder', kind: 'look_at', target: 'Shoulder' })).toMatch(/cannot aim at or follow itself/);
		expect(await say({ object: 'Shoulder', part: 'Elbow', kind: 'limit', z: [0, 1] })).toMatch(/has no part or bone "Elbow"\. It has: Arm, Rod mount/);
		expect((await runRig({ action: 'dance' })).error).toMatch(/action: list/);
	});

	it('holds an object to 16 constraints', async () => {
		arm();
		const sixteen = Array.from({ length: 16 }, () => ({ object: 'Shoulder', kind: 'limit', z: [0, 60] }));
		expect((await runRig({ action: 'set', constraints: sixteen })).ok).toBe(true);
		const more = await runRig({ action: 'set', constraints: [{ object: 'Shoulder', kind: 'limit', x: [0, 1] }] });
		expect(more.error).toMatch(/has 16 constraints, the most an object takes/);
	});

	it('removes by id, by part and all; the call is one undo step', async () => {
		const { barrel, shoulder } = arm();
		const res = await runRig({
			action: 'set',
			constraints: [
				{ object: 'Barrel mount', kind: 'look_at', target: 'Rod mount' },
				{ object: 'Rod mount', kind: 'look_at', target: 'Barrel mount' },
				{ object: 'Shoulder', kind: 'limit', z: [0, 60] }
			]
		});
		const [b] = res.set;
		expect((await runRig({ action: 'remove', object: 'Base' })).error).toMatch(/say which: ids/);
		const r1 = await runRig({ action: 'remove', object: 'Base', ids: [b.id] });
		expect(r1.removed).toEqual([expect.objectContaining({ object: 'Barrel mount', id: b.id, kind: 'look_at' })]);
		expect(barrel.userData.constraints).toBeUndefined();
		const r2 = await runRig({ action: 'remove', object: 'Shoulder', part: 'Rod mount' });
		expect(r2.removed.map((/** @type {any} */ x) => x.object)).toEqual(['Rod mount']);
		const before = get(undoStack).length;
		const r3 = await runRig({ action: 'remove', object: 'Shoulder', all: true });
		expect(r3.removed.map((/** @type {any} */ x) => x.kind)).toEqual(['limit']);
		expect(shoulder.userData.constraints).toBeUndefined();
		expect(get(undoStack).length).toBe(before + 1);
		expect((await runRig({ action: 'remove', object: 'Shoulder', all: true })).error).toMatch(/nothing to remove/);
	});

	it('removes by part an entry the Inspector stored on the parent by name', async () => {
		const { shoulder, base } = arm();
		shoulder.userData.constraints = [{ id: 'x1', kind: 'lookat', bone: 'Rod mount', target: { uuid: base.uuid } }];
		const r = await runRig({ action: 'remove', object: 'Shoulder', part: 'Rod mount' });
		expect(r.removed).toEqual([expect.objectContaining({ object: 'Shoulder', id: 'x1', part: 'Rod mount' })]);
	});
});

describe('rig tool: bones of a rigged import are stored on the model by name', () => {
	/** a rigged model: Root{Armature{Hips{Leg{Foot}}}} of bones; only the root's uuid is shared */
	function rig() {
		const group = new THREE.Group();
		const root = node('Hero', group);
		const hips = new THREE.Bone();
		hips.name = 'Hips';
		const legB = new THREE.Bone();
		legB.name = 'Leg';
		legB.position.y = -0.5;
		const foot = new THREE.Bone();
		foot.name = 'Foot';
		foot.position.y = -0.5;
		root.add(hips);
		hips.add(legB);
		legB.add(foot);
		const ball = node('Ball', group, [1, 0, 0]);
		group.updateMatrixWorld(true);
		return { group, root, foot, ball };
	}
	const rigged = (/** @type {any} */ o) => o.name === 'Hero';

	it('a bone (by its own name or as a part) resolves to the root + bone name; a target bone likewise', () => {
		const { group, root, foot } = rig();
		const a = /** @type {any} */ (resolveRef(group, 'Hero', 'Foot'));
		expect(a.node).toBe(foot);
		expect(placeOf(a.node, group, rigged)).toMatchObject({ owner: root, bone: 'Foot' });
		const b = /** @type {any} */ (resolveRef(group, 'Foot'));
		expect(placeOf(b.node, group, rigged)).toMatchObject({ owner: root, bone: 'Foot' });
		// the model itself, and a plain object, are their own owners
		expect(placeOf(root, group, rigged)).toMatchObject({ owner: root, bone: '' });
	});

	it('refuses an unnamed or a twice-named part of a rigged model', () => {
		const { group, root, foot } = rig();
		const twin = new THREE.Bone();
		twin.name = 'Foot';
		root.add(twin);
		expect(/** @type {any} */ (placeOf(twin, group, rigged)).error).toMatch(/two parts of "Hero" are named "Foot"/);
		const anon = new THREE.Bone();
		foot.add(anon);
		expect(/** @type {any} */ (placeOf(anon, group, rigged)).error).toMatch(/has no name/);
	});

	it('on a skeleton that is not an import, bones solve as parts (two-bone IK on bones)', async () => {
		const { group, foot, ball } = rig();
		objectsGroup.set(/** @type {any} */ (group));
		ball.position.set(0.3, -0.6, 0.1);
		group.updateMatrixWorld(true);
		const res = await runRig({ action: 'set', constraints: [{ object: 'Hero', part: 'Foot', kind: 'two_bone_ik', target: 'Ball' }] });
		expect(res.ok, JSON.stringify(res)).toBe(true);
		frame(30);
		expect(W(foot).distanceTo(W(ball))).toBeLessThan(1e-3);
		const read = await runRig({ action: 'list', object: 'Hero' });
		expect(read.bones).toEqual(['Hips', 'Leg', 'Foot']);
	});
});

describe('rig tool: words, schema and scope', () => {
	it('reads kind aliases and says stored kinds back', () => {
		expect(['lookat', 'IK', 'chain', 'follow', 'Two Bone IK'].map(readKind)).toEqual(['look_at', 'two_bone_ik', 'ik_chain', 'parent', 'two_bone_ik']);
		expect(toolKind({ kind: 'copy', offset: [0] })).toBe('parent');
		expect(toolKind({ kind: 'copy', offset: null })).toBe('copy');
		expect(toolKind({ kind: 'ik2' })).toBe('two_bone_ik');
		expect(statusWords({ kind: 'ik2', mute: false }, { ok: true, miss: 0.123 })).toBe('out of reach by 0.12 m');
		expect(statusWords({ kind: 'lookat', mute: true }, undefined)).toBe('muted');
	});

	it('the schema lists every kind and the help carries both recipes', () => {
		const fn = RIG_AI_TOOLS[0].function;
		expect(fn.name).toBe('rig');
		expect(/** @type {any} */ (fn.parameters.properties.constraints).items.properties.kind.enum).toEqual(RIG_KINDS);
		expect(fn.description).toContain(RIG_RECIPES.hydraulic_arm);
		expect(fn.description).toContain(RIG_RECIPES.leg_reaches_point);
		for (const k of ['look_at', 'copy', 'parent', 'limit', 'two_bone_ik', 'ik_chain']) expect(fn.description).toContain(k);
	});

	it('the agent log says a set and a remove in words, and a list writes no line', () => {
		const set = { ok: true, set: [{ object: 'Barrel mount', kind: 'look_at' }, { object: 'Rod mount', kind: 'look_at' }, { object: 'Shoulder', kind: 'limit' }] };
		expect(summarizeToolCall('rig', { action: 'set' }, set)).toBe('rigged Barrel mount, Rod mount +1 (look at, limit)');
		expect(summarizeToolCall('rig', { action: 'remove' }, { ok: true, removed: [{}, {}] })).toBe('removed 2 constraints');
		expect(summarizeToolCall('rig', { action: 'list' }, { objects: [] })).toBeNull();
	});

	it('list is a read under a read-scoped connection; set and remove are not', () => {
		expect(personToolReads('rig', { action: 'list' })).toBe(true);
		expect(personToolReads('rig', { action: 'set' })).toBe(false);
		expect(personToolReads('rig', { action: 'remove' })).toBe(false);
	});
});

describe('rig tool: 96 R6 damped_follow and spring_chain', () => {
	it('damped_follow keeps the offset, trails the target, then settles on it', async () => {
		const { group } = arm();
		const lamp = node('Lamp', group, [3, 3, 0]);
		group.updateMatrixWorld(true);
		const was = W(lamp);
		const res = await runRig({ action: 'set', constraints: [{ object: 'Lamp', kind: 'damped_follow', target: 'Shoulder', position: true, damp: 0.25 }] });
		expect(res.ok, JSON.stringify(res)).toBe(true);
		expect(res.set[0]).toMatchObject({ kind: 'damped_follow', position: true, rotation: true, damp: 0.25 });
		expect(lamp.userData.constraints[0]).toMatchObject({ kind: 'follow', damp: 0.25 });
		let t = 1000;
		frame(t);
		expect(W(lamp).distanceTo(was)).toBeLessThan(1e-4); // stays where it is
		const shoulder = /** @type {any} */ (group.getObjectByName('Shoulder'));
		shoulder.position.x += 1;
		frame((t += 16));
		const lag = W(lamp).x - was.x;
		expect(lag).toBeGreaterThan(0.01); // it moves …
		expect(lag).toBeLessThan(0.5); // … but trails
		for (let i = 0; i < 180; i++) frame((t += 16));
		expect(W(lamp).x).toBeCloseTo(was.x + 1, 2); // and settles at the offset
		shoulder.position.x += 1;
		frame((t += 2000)); // a frame after a hidden-tab gap: it is where its target is, it does not crawl from the old place
		expect(W(lamp).x).toBeCloseTo(was.x + 2, 3);
		const read = await runRig({ action: 'list', object: 'Lamp' });
		expect(read.constraints[0]).toMatchObject({ kind: 'damped_follow', status: 'following' });
	});

	it('spring_chain takes no target, swings when the object moves and comes back to rest', async () => {
		const group = new THREE.Group();
		const body = node('Body', group, [0, 1, 0]);
		const t1 = node('T1', body, [0, 0, -0.3]);
		const t2 = node('T2', t1, [0, 0, -0.3]);
		const t3 = node('T3', t2, [0, 0, -0.3]);
		node('T4', t3, [0, 0, -0.3]);
		group.updateMatrixWorld(true);
		objectsGroup.set(/** @type {any} */ (group));
		const bad = await runRig({ action: 'set', constraints: [{ object: 'T3', kind: 'spring_chain', target: 'Body' }] });
		expect(bad.error).toMatch(/spring_chain takes no target/);
		const res = await runRig({ action: 'set', constraints: [{ object: 'T3', kind: 'spring_chain', joints: 2, damping: 0.5, gravity: 0 }] });
		expect(res.ok, JSON.stringify(res)).toBe(true);
		expect(res.set[0]).toMatchObject({ kind: 'spring_chain', joints: 2, damping: 0.5, gravity: 0 });
		expect(t3.userData.constraints[0]).toMatchObject({ kind: 'spring', count: 2 });
		let t = 1000;
		for (let i = 0; i < 30; i++) frame((t += 16));
		const rest = [t1, t2, t3].map((n) => n.quaternion.clone());
		let swing = 0;
		for (let i = 0; i < 20; i++) {
			body.position.x += 0.04; // 2.5 m/s sideways
			frame((t += 16));
			swing = Math.max(swing, ...[t1, t2, t3].map((n, k) => n.quaternion.angleTo(rest[k])));
		}
		expect(swing).toBeGreaterThan(0.02); // the tail swings
		for (let i = 0; i < 400; i++) frame((t += 16));
		const after = Math.max(...[t1, t2, t3].map((n, k) => n.quaternion.angleTo(rest[k])));
		expect(after).toBeLessThan(0.01); // and settles back
		const read = await runRig({ action: 'list', object: 'T3' });
		expect(read.constraints[0]).toMatchObject({ kind: 'spring_chain', status: 'active' });
		const j = await runRig({ action: 'set', constraints: [{ object: 'T3', id: res.set[0].id, joints: 20 }] });
		expect(j.error).toMatch(/joints: 0-15/);
	});

	it('reads the new kinds and their aliases', () => {
		expect(readKind('damped follow')).toBe('damped_follow');
		expect(readKind('lag')).toBe('damped_follow');
		expect(readKind('jiggle')).toBe('spring_chain');
		expect(toolKind({ kind: 'follow' })).toBe('damped_follow');
		expect(toolKind({ kind: 'spring' })).toBe('spring_chain');
		expect(RIG_KINDS.slice(-2)).toEqual(['damped_follow', 'spring_chain']);
	});
});
