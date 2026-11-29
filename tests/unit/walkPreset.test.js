// 65 walk: "Make it walk" finds the legs of a body in its rest pose (2, 4, 6, 8), the hull, the IK kind, and writes
// the walk first in the stack; a body with no legs gets a clear line.
import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import * as THREE from 'three';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { findLegs } from '../../src/lib/rig/walkPreset.js';
import { makeItWalk } from '../../src/lib/rig/constraintEdit.js';
import { tickConstraints, resetConstraintRuntimeForTest, gaitDebug } from '../../src/lib/rig/constraintRuntime.js';

const require = createRequire(import.meta.url);
const { buildBug } = require('../e2e/gaitFixtures.cjs');

describe('findLegs', () => {
	for (const n of [2, 4, 6, 8]) {
		it(`finds ${n} legs, the hull, ik2 on the feet`, () => {
			const bug = buildBug(THREE, { legs: n, noWalk: true });
			const got = /** @type {any} */ (findLegs(bug));
			expect(got.error).toBeUndefined();
			expect(got.legs.length).toBe(n);
			expect(got.hull).toBe('Bug Hull');
			for (const l of got.legs) {
				expect(l.foot).toMatch(/^Bug Foot [LR]\d$/);
				expect(l.kind).toBe('ik2');
				expect(Math.abs(l.home[1])).toBeLessThan(1e-6);
			}
			expect(got.stride).toBeGreaterThan(0.02);
		});
	}
	it('a box is not a walker: a clear line', () => {
		const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
		box.name = 'Crate';
		const got = /** @type {any} */ (findLegs(box));
		expect(got.error).toMatch(/no legs found/);
	});
	it('ik: chain asked for = ikchain over every joint below the hull', () => {
		const bug = buildBug(THREE, { legs: 6, noWalk: true });
		const got = /** @type {any} */ (findLegs(bug, { ik: 'ikchain' }));
		expect(got.legs.every((/** @type {any} */ l) => l.kind === 'ikchain' && l.count === 3)).toBe(true);
	});
	it('a rigged biped: the feet are the ankles, the hull is the hips', () => {
		const root = new THREE.Group();
		root.name = 'Person';
		const hips = new THREE.Bone();
		hips.name = 'Hips';
		hips.position.set(0, 0.95, 0);
		root.add(hips);
		const spine = new THREE.Bone();
		spine.name = 'Spine';
		spine.position.set(0, 0.5, 0);
		hips.add(spine);
		for (const [side, sx] of /** @type {[string, number][]} */ ([['Left', 1], ['Right', -1]])) {
			const up = new THREE.Bone();
			up.name = side + 'UpLeg';
			up.position.set(sx * 0.1, -0.05, 0);
			hips.add(up);
			const leg = new THREE.Bone();
			leg.name = side + 'Leg';
			leg.position.set(0, -0.42, 0.01);
			up.add(leg);
			const foot = new THREE.Bone();
			foot.name = side + 'Foot';
			foot.position.set(0, -0.4, -0.01);
			leg.add(foot);
			const toe = new THREE.Bone();
			toe.name = side + 'ToeBase';
			toe.position.set(0, -0.06, 0.1);
			foot.add(toe);
			const hand = new THREE.Bone();
			hand.name = side + 'Hand';
			hand.position.set(sx * 0.5, 0.3, 0);
			spine.add(hand);
		}
		const got = /** @type {any} */ (findLegs(root));
		expect(got.error).toBeUndefined();
		expect(got.legs.map((/** @type {any} */ l) => l.foot).sort()).toEqual(['LeftFoot', 'RightFoot']);
		expect(got.hull).toBe('Hips');
	});
});

describe('makeItWalk', () => {
	/** @type {THREE.Group} */
	let group;
	beforeEach(() => {
		resetConstraintRuntimeForTest();
		group = new THREE.Group();
		objectsGroup.set(group);
	});
	it('writes the walk first and an ik2 per leg; it walks', () => {
		const bug = buildBug(THREE, { legs: 6, noWalk: true });
		bug.userData.constraints = [];
		bug.getObjectByName('Bug Hull').userData.constraints = [];
		group.add(bug);
		const res = /** @type {any} */ (makeItWalk(bug.uuid));
		expect(res.ok).toBe(true);
		const list = bug.userData.constraints;
		expect(list[0].kind).toBe('walk');
		expect(list.length).toBe(7);
		expect(list.slice(1).every((/** @type {any} */ c) => c.kind === 'ik2')).toBe(true);
		for (let f = 0; f < 200; f++) {
			bug.position.z = f * 0.006;
			tickConstraints({ now: f * (1000 / 60) });
		}
		const d = gaitDebug()[0];
		expect(d.missing).toEqual([]);
		expect(d.steps).toBeGreaterThan(8);
		// again: the same walk (id kept), no second IK per leg
		const again = /** @type {any} */ (makeItWalk(bug.uuid));
		expect(again.ok).toBe(true);
		expect(again.added).toBe(0);
		expect(bug.userData.constraints.length).toBe(7);
		expect(bug.userData.constraints[0].id).toBe(list[0].id);
	});
	it('keeps IK entries the body already has (on the hull)', () => {
		const bug = buildBug(THREE, { legs: 4, kind: 'ikchain', noWalk: true });
		group.add(bug);
		const res = /** @type {any} */ (makeItWalk(bug.uuid));
		expect(res.ok).toBe(true);
		expect(res.added).toBe(0);
		expect(bug.userData.constraints.length).toBe(1);
	});
});

// ---------------------------------------------------------------------------------------------
// the `rig` tool's walk kind
import { runRig } from '../../src/lib/ai/rigToolsRun.js';
import { RIG_AI_TOOLS, RIG_RECIPES, RIG_KINDS } from '../../src/lib/ai/rigTools.js';
import { summarizeToolCall } from '../../src/lib/agentLogSummary.js';

describe('rig {kind: walk}', () => {
	/** @type {THREE.Group} */
	let group;
	beforeEach(() => {
		resetConstraintRuntimeForTest();
		group = new THREE.Group();
		objectsGroup.set(group);
	});
	it('the kind, its fields and the recipe are in the tool', () => {
		expect(RIG_KINDS).toContain('walk');
		const props = /** @type {any} */ (RIG_AI_TOOLS[0].function.parameters.properties.constraints.items.properties);
		for (const k of ['stride', 'step_height', 'step_time', 'follow', 'mode', 'ik']) expect(props[k]).toBeTruthy();
		expect(RIG_RECIPES.bug_that_crawls).toMatch(/kind: "walk"/);
		expect(RIG_AI_TOOLS[0].function.description).toContain('BUG THAT CRAWLS');
	});
	it('set finds the legs, takes the feel, lists, changes by id; a part or a target is refused', async () => {
		const bug = buildBug(THREE, { legs: 8, noWalk: true });
		bug.userData.constraints = [];
		bug.getObjectByName('Bug Hull').userData.constraints = [];
		group.add(bug);
		const res = /** @type {any} */ (await runRig({ action: 'set', constraints: [{ object: 'Bug', kind: 'walk', step_time: 0.3, mode: 'clock' }] }));
		expect(res.ok).toBe(true);
		expect(res.walk[0]).toMatch(/walks on 8 legs/);
		expect(res.set[0].kind).toBe('walk');
		expect(res.set[0].legs.length).toBe(8);
		expect(res.set[0].mode).toBe('clock');
		expect(res.set[0].step_time).toBe(0.3);
		expect(bug.userData.constraints.length).toBe(9);
		expect(summarizeToolCall('rig', { action: 'set' }, res)).toMatch(/rigged Bug \(walk\)/);
		const id = res.set[0].id;
		const ch = /** @type {any} */ (await runRig({ action: 'set', constraints: [{ object: 'Bug', id, stride: 0.2 }] }));
		expect(ch.ok).toBe(true);
		expect(ch.set[0].stride).toBe(0.2);
		expect(ch.set[0].mode).toBe('clock');
		expect(bug.userData.constraints.length).toBe(9);
		const listed = /** @type {any} */ (await runRig({ action: 'list', object: 'Bug' }));
		expect(listed.constraints.find((/** @type {any} */ c) => c.kind === 'walk').legs.length).toBe(8);
		const part = /** @type {any} */ (await runRig({ action: 'set', constraints: [{ object: 'Bug', part: 'Bug Hull', kind: 'walk' }] }));
		expect(part.error).toMatch(/body itself/);
		const tgt = /** @type {any} */ (await runRig({ action: 'set', constraints: [{ object: 'Bug', kind: 'walk', target: 'Bug' }] }));
		expect(tgt.error).toMatch(/no target/);
	});
	it('a box: nothing changes, the answer says why', async () => {
		const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
		box.name = 'Crate';
		group.add(box);
		const res = /** @type {any} */ (await runRig({ action: 'set', constraints: [{ object: 'Crate', kind: 'walk' }] }));
		expect(res.error).toMatch(/nothing was changed: no legs found/);
		expect(box.userData.constraints).toBeUndefined();
	});
});
