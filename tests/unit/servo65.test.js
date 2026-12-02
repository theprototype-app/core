// 65-servo — a joint that moves to a commanded angle on the shared session clock, and a piston's stroke stop
// that stops the joint driving it. The pure half (servoCore), the record (constraintCore), the runtime's base
// rule and the one write path (constraintEdit's stamp).
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { runParkHooks } from '../../src/lib/parkHooks.js';
import { CONSTRAINT_KINDS, normalizeConstraint, normalizeConstraints, dependenciesOf } from '../../src/lib/rig/constraintCore.js';
import {
	normalizeServoFields,
	servoValueAt,
	servoArrival,
	servoCommand,
	commandServo,
	servoState,
	stampServoEdit,
	forgetServos
} from '../../src/lib/rig/servoCore.js';
import {
	tickConstraints,
	markConstraintsDirty,
	resetConstraintRuntimeForTest,
	lastResults,
	setServoCommand,
	servoStatus
} from '../../src/lib/rig/constraintRuntime.js';
import { setConstraintsFor, constraintsOf } from '../../src/lib/rig/constraintEdit.js';
import { runRig, readKind } from '../../src/lib/ai/rigToolsRun.js';
import { RIG_AI_TOOLS, RIG_RECIPES } from '../../src/lib/ai/rigTools.js';
import { undoStack } from '../../src/lib/history.js';

const W = (/** @type {THREE.Object3D} */ o) => o.getWorldPosition(new THREE.Vector3());
const axisW = (/** @type {THREE.Object3D} */ o, /** @type {THREE.Vector3} */ a) => a.clone().applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion())).normalize();
const zDeg = (/** @type {THREE.Object3D} */ o) => THREE.MathUtils.radToDeg(new THREE.Euler().setFromQuaternion(o.quaternion, 'XYZ').z);
/** @param {string} name @param {THREE.Object3D} [parent] @param {number[]} [at] */
function node(name, parent, at = [0, 0, 0]) {
	const n = new THREE.Group();
	n.name = name;
	n.position.fromArray(at);
	parent?.add(n);
	return n;
}
/** one app frame at session time `ms` */
const frame = (/** @type {number} */ ms) => {
	/** @type {any} */ (get(objectsGroup)).updateMatrixWorld(true);
	markConstraintsDirty();
	tickConstraints({ now: ms, session: ms });
	/** @type {any} */ (get(objectsGroup)).updateMatrixWorld(true);
};

/**
 * The hydraulic arm: Shoulder (the joint, at y 1) carries the Arm and the Rod mount (1 m out); the Barrel mount
 * sits on the base under the rod end, so at rest the piston is 1 m long. Turning the shoulder up (+z) lengthens it.
 */
function arm() {
	const group = new THREE.Group();
	const base = node('Base', group);
	const barrel = node('Barrel mount', base, [1, 0, 0]);
	const shoulder = node('Shoulder', group, [0, 1, 0]);
	node('Arm', shoulder, [1.5, 0, 0]);
	const rod = node('Rod mount', shoulder, [1, 0, 0]);
	group.updateMatrixWorld(true);
	objectsGroup.set(/** @type {any} */ (group));
	return { group, base, barrel, shoulder, rod };
}

beforeEach(() => {
	resetConstraintRuntimeForTest();
	forgetServos();
});

describe('servo / stroke records', () => {
	it('adds both kinds at the END of the kind table', () => {
		expect(CONSTRAINT_KINDS.slice(0, 5)).toEqual(['lookat', 'copy', 'limit', 'ik2', 'ikchain']);
		// 107b-int-3: 65-walk merged first, so its kind sits before servo's (each lane appended at the END)
		expect(CONSTRAINT_KINDS.slice(5, 8)).toEqual(['walk', 'servo', 'stroke']);
	});

	it('normalizes a servo: clamps the goal into its range, defaults per mode, never a target', () => {
		const c = /** @type {any} */ (normalizeConstraint({ id: 's', kind: 'servo', value: 400, target: { uuid: 'x' } }));
		expect(c).toMatchObject({ mode: 'angle', axis: 'z', value: 180, from: 180, at: 0, speed: 45, ease: 'smooth', min: -180, max: 180, target: null });
		const l = /** @type {any} */ (normalizeConstraint({ id: 'l', kind: 'servo', mode: 'length', min: 0, max: 0.4, value: 0.25, speed: -3, ease: 'wobble' }));
		expect(l).toMatchObject({ mode: 'length', axis: 'y', value: 0.25, min: 0, max: 0.4, ease: 'smooth' });
		expect(l.speed).toBeGreaterThan(0);
		const r = normalizeServoFields({ min: 30, max: 10 });
		expect(r.max).toBe(30); // max never below min
	});

	it('normalizes a stroke stop and keeps it out of the evaluation order', () => {
		const s = /** @type {any} */ (normalizeConstraint({ id: 'k', kind: 'stroke', target: { uuid: 'a' }, end: { uuid: 'b', bone: 'Rod' }, min: 0.9, max: 0.2 }));
		expect(s).toMatchObject({ target: { uuid: 'a' }, end: { uuid: 'b', bone: 'Rod' }, min: 0.9, max: 0.9 });
		expect(dependenciesOf([s])).toEqual([]);
	});

	it('an older-kind list still round-trips beside the new kinds', () => {
		const list = normalizeConstraints([
			{ id: 'a', kind: 'servo', value: 10 },
			{ id: 'b', kind: 'hover', legs: 6 }, // a newer peer's kind: kept verbatim (walk is a known kind since the 65 union)
			{ id: 'c', kind: 'lookat', target: { uuid: 't' } }
		]);
		expect(list.map((c) => c.kind)).toEqual(['servo', 'hover', 'lookat']);
		expect(list[1]).toEqual({ id: 'b', kind: 'hover', legs: 6 });
	});
});

describe('servo motion on the session clock (servoCore)', () => {
	const cmd = { value: 90, from: 0, at: 1000, speed: 45, ease: 'linear' };

	it('is a pure function of the command and the clock', () => {
		expect(servoArrival(cmd)).toBe(3000);
		expect(servoValueAt(cmd, 500)).toBe(0);
		expect(servoValueAt(cmd, 2000)).toBeCloseTo(45, 9);
		expect(servoValueAt(cmd, 9999)).toBe(90);
		const eased = { ...cmd, ease: 'smooth' };
		expect(servoValueAt(eased, 1200)).toBeLessThan(servoValueAt(cmd, 1200)); // eases in
		expect(servoValueAt(eased, 2000)).toBeCloseTo(45, 9); // symmetric
	});

	it('a flow command starts from where the servo stands at its own stamp; the newer wins', () => {
		const c = /** @type {any} */ (normalizeConstraint({ id: 's', kind: 'servo', value: 0, ease: 'linear' }));
		servoCommand('o|s', c);
		expect(commandServo('o|s', c, { value: 90, at: 1000 })).toBe(true);
		expect(servoState('o|s', c, 2000).value).toBeCloseTo(45, 9);
		// retarget mid-move: from 45 back to 0, at the same speed
		expect(commandServo('o|s', c, { value: 0, at: 2000 })).toBe(true);
		const s = servoState('o|s', c, 2500);
		expect(s.value).toBeCloseTo(22.5, 9);
		expect(s.arrive).toBe(3000);
		// an older command is ignored, the same one again changes nothing
		expect(commandServo('o|s', c, { value: 60, at: 1500 })).toBe(false);
		expect(commandServo('o|s', c, { value: 0, at: 2600 })).toBe(false);
		// a changed RECORD (an edit, an undo, a peer's message) is adopted as it is
		const edited = /** @type {any} */ (normalizeConstraint({ ...c, value: 30, from: 30, at: 2700 }));
		expect(servoState('o|s', edited, 2800).value).toBe(30);
	});

	it('two peers that saw the same stamps agree', () => {
		const c = /** @type {any} */ (normalizeConstraint({ id: 's', kind: 'servo', value: 0 }));
		const peer = () => {
			forgetServos();
			servoCommand('o|s', c);
			commandServo('o|s', c, { value: 120, at: 10_000, speed: 60 });
			commandServo('o|s', c, { value: -30, at: 11_000 });
			return [10_500, 11_000, 11_700, 14_000].map((t) => servoState('o|s', c, t).value);
		};
		expect(peer()).toEqual(peer());
	});

	it('stamps a local goal edit from where the servo stands now', () => {
		const before = /** @type {any} */ (normalizeConstraint({ id: 's', kind: 'servo', value: 90, from: 0, at: 1000, ease: 'linear' }));
		const after = { ...before, value: 0 };
		const st = stampServoEdit('o|s', before, after, 2000);
		expect(st.at).toBe(2000);
		expect(st.from).toBeCloseTo(45, 9);
		// not the goal: nothing restamped
		expect(stampServoEdit('o|s', before, { ...before, speed: 10 }, 2000).at).toBe(1000);
		// a new servo moves from rest (0) to its goal
		expect(stampServoEdit('o|n', null, after, 5000)).toMatchObject({ from: 0, at: 5000 });
	});
});

describe('servo in the runtime', () => {
	it('turns the joint about its own axis from its authored pose, and parks the rest pose for saves', () => {
		const { shoulder } = arm();
		shoulder.rotation.y = 0.5; // an authored turn: the servo adds to it
		shoulder.userData.constraints = [{ id: 's', kind: 'servo', axis: 'z', value: 60, from: 0, at: 1000, speed: 30, ease: 'linear' }];
		frame(500);
		expect(zDeg(shoulder)).toBeCloseTo(0, 6);
		frame(2000); // 1 s at 30 deg/s
		const q30 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.5, 0)).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(30)));
		expect(shoulder.quaternion.angleTo(q30)).toBeLessThan(1e-6);
		for (let t = 2100; t < 2500; t += 100) frame(t); // never compounds
		frame(5000);
		expect(lastResults.get(shoulder.uuid + '|s')).toMatchObject({ ok: true, value: 60 });
		const restore = runParkHooks();
		expect(shoulder.rotation.y).toBeCloseTo(0.5, 9); // a save reads the rest pose
		expect(shoulder.rotation.z).toBeCloseTo(0, 9);
		restore();
		expect(servoStatus(shoulder.uuid, 's', 5000)).toMatchObject({ value: 60, goal: 60, moving: false, arrive: 3000 });
	});

	it('slides along its axis in length mode', () => {
		const { rod } = arm();
		rod.userData.constraints = [{ id: 'l', kind: 'servo', mode: 'length', axis: 'x', min: 0, max: 0.5, value: 0.4, from: 0, at: 0, speed: 0.2, ease: 'linear' }];
		frame(1000);
		expect(rod.position.x).toBeCloseTo(1.2, 6);
		frame(9000);
		expect(rod.position.x).toBeCloseTo(1.4, 6);
	});

	it('a flow command moves it; a later record edit wins', () => {
		const { shoulder } = arm();
		shoulder.userData.constraints = [{ id: 's', kind: 'servo', value: 0, speed: 45, ease: 'linear' }];
		frame(0);
		expect(setServoCommand(shoulder.uuid, 's', { value: 45, at: 1000 })).toBe(true);
		frame(1500);
		expect(zDeg(shoulder)).toBeCloseTo(22.5, 5);
		frame(4000);
		expect(zDeg(shoulder)).toBeCloseTo(45, 5);
		shoulder.userData.constraints = [{ id: 's', kind: 'servo', value: -10, from: -10, at: 5000 }];
		frame(5000);
		expect(zDeg(shoulder)).toBeCloseTo(-10, 5);
	});
});

describe('stroke stop', () => {
	/** the arm with a servo on the shoulder, a stroke stop and the piston's look_at pair */
	function rigged(/** @type {number} */ goal, /** @type {number} */ min = 0.8, /** @type {number} */ max = 1.3) {
		const a = arm();
		a.shoulder.userData.constraints = [
			{ id: 's', kind: 'servo', axis: 'z', value: goal, from: 0, at: 0, speed: 30, ease: 'linear' },
			{ id: 'k', kind: 'stroke', target: { uuid: a.barrel.uuid }, end: { uuid: a.rod.uuid }, min, max }
		];
		a.barrel.userData.constraints = [{ id: 'b', kind: 'lookat', target: { uuid: a.rod.uuid }, aim: '+y' }];
		a.rod.userData.constraints = [{ id: 'r', kind: 'lookat', target: { uuid: a.barrel.uuid }, aim: '-y' }];
		return a;
	}
	const len = (/** @type {any} */ a) => W(a.barrel).distanceTo(W(a.rod));

	it('stops the driving joint at max length, and the pair stays on one line', () => {
		const a = rigged(90);
		frame(10_000); // the servo wants 90 degrees; the piston would be 1.84 m
		expect(len(a)).toBeCloseTo(1.3, 4);
		const r = lastResults.get(a.shoulder.uuid + '|k');
		expect(r).toMatchObject({ ok: true, stopped: true });
		// the barrel aims at the rod end and the rod at the barrel, along one line, AFTER the stop
		const line = W(a.rod).sub(W(a.barrel)).normalize();
		expect(axisW(a.barrel, new THREE.Vector3(0, 1, 0)).angleTo(line)).toBeLessThan(1e-4);
		expect(axisW(a.rod, new THREE.Vector3(0, -1, 0)).angleTo(line.clone().negate())).toBeLessThan(1e-4);
		// a save still reads the rest pose
		const restore = runParkHooks();
		expect(a.shoulder.quaternion.w).toBeCloseTo(1, 9);
		restore();
	});

	it('the piston never over- or under-extends in a sweep', () => {
		const a = rigged(0);
		let worst = 0;
		let held = 0;
		let t = 0;
		for (const goal of [120, -120, 80, -60, 0]) {
			a.shoulder.userData.constraints = [{ ...a.shoulder.userData.constraints[0], value: goal, from: servoStatus(a.shoulder.uuid, 's', t)?.value ?? 0, at: t }, a.shoulder.userData.constraints[1]];
			for (let i = 0; i < 160; i++, t += 50) {
				frame(t);
				const L = len(a);
				worst = Math.max(worst, L - 1.3, 0.8 - L);
				if (lastResults.get(a.shoulder.uuid + '|k')?.stopped) held++;
			}
		}
		expect(worst).toBeLessThan(1e-4);
		expect(held).toBeGreaterThan(50); // it really sat on both stops
	});

	it('a reverse command starts from where the stop holds the joint, not from past it', () => {
		const a = rigged(90);
		frame(10_000); // sent to 90, held near 35 deg
		const held = zDeg(a.shoulder);
		expect(servoStatus(a.shoulder.uuid, 's', 10_000)?.held).toBeCloseTo(held, 3);
		expect(setServoCommand(a.shoulder.uuid, 's', { value: 0, at: 10_000 })).toBe(true);
		frame(10_000);
		expect(zDeg(a.shoulder)).toBeCloseTo(held, 3); // no jump
		frame(10_500); // half a second at 30 deg/s: moving at once, no dead time behind the stop
		expect(zDeg(a.shoulder)).toBeCloseTo(held - 15, 3);
	});

	it('reports a rest pose outside the stroke and leaves the joint alone', () => {
		const a = rigged(30, 1.2, 1.4);
		frame(0);
		expect(lastResults.get(a.shoulder.uuid + '|k')).toMatchObject({ ok: false, reason: 'rest outside stroke' });
	});

	it('runs the joint before the pair whatever the uuids', () => {
		for (let i = 0; i < 6; i++) {
			const a = rigged(90);
			frame(10_000);
			const line = W(a.rod).sub(W(a.barrel)).normalize();
			expect(axisW(a.rod, new THREE.Vector3(0, -1, 0)).angleTo(line.negate())).toBeLessThan(1e-4);
			resetConstraintRuntimeForTest();
		}
	});
});

describe('the one write path stamps a goal edit', () => {
	it('sets from / at on a local edit and stores a received list as it came', () => {
		const { shoulder } = arm();
		setConstraintsFor(shoulder.uuid, [{ id: 's', kind: 'servo', value: 0, from: 0, at: 1 }], { record: false, replicate: false });
		const before = constraintsOf(shoulder.uuid)[0];
		setConstraintsFor(shoulder.uuid, [{ ...before, value: 40 }], { record: false, replicate: false });
		const after = /** @type {any} */ (constraintsOf(shoulder.uuid)[0]);
		expect(after.value).toBe(40);
		expect(after.at).toBeGreaterThan(1);
		expect(after.from).toBe(0);
		setConstraintsFor(shoulder.uuid, [{ ...after, value: 10, at: 7 }], { record: false, replicate: false, stamp: false });
		expect(constraintsOf(shoulder.uuid)[0]).toMatchObject({ value: 10, at: 7 });
	});
});

describe('rig tool: servo and stroke', () => {
	const later = () => Date.now() + 120_000; // the session clock is the wall clock with no peers

	it('lists both kinds and the excavator recipe', () => {
		const fn = RIG_AI_TOOLS[0].function;
		expect(fn.parameters.properties.constraints.items.properties.kind.enum).toEqual(expect.arrayContaining(['servo', 'stroke']));
		expect(fn.description).toContain('EXCAVATOR ARM');
		expect(RIG_RECIPES.excavator_arm).toMatch(/Set Joint Target/);
		expect(readKind('stroke stop')).toBe('stroke');
		expect(readKind('setpoint')).toBe('servo');
	});

	it('builds the arm in one undo step, moves it with `to`, and holds it at the stop', async () => {
		const a = arm();
		const steps = get(undoStack).length;
		const made = /** @type {any} */ (
			await runRig({
				action: 'set',
				constraints: [
					{ object: 'Shoulder', kind: 'servo', axis: 'z', to: 0, speed: 90, ease: 'linear' },
					{ object: 'Shoulder', kind: 'stroke', target: 'Barrel mount', end: 'Rod mount', range: [0.8, 1.3] },
					{ object: 'Barrel mount', kind: 'look_at', target: 'Rod mount', aim: '+y' },
					{ object: 'Rod mount', kind: 'look_at', target: 'Barrel mount', aim: '-y' }
				]
			})
		);
		expect(made.ok).toBe(true);
		expect(get(undoStack).length).toBe(steps + 1);
		const servo = made.set[0];
		expect(servo).toMatchObject({ kind: 'servo', mode: 'angle', axis: 'z', to: 0, speed: 90, range: [-180, 180] });
		expect(made.set[1]).toMatchObject({ kind: 'stroke', end: { object: 'Rod mount' }, range: [0.8, 1.3] });
		const moved = /** @type {any} */ (await runRig({ action: 'set', constraints: [{ object: 'Shoulder', id: servo.id, to: 90 }] }));
		expect(moved.ok).toBe(true);
		expect(get(undoStack).length).toBe(steps + 2);
		const stored = /** @type {any} */ (constraintsOf(a.shoulder.uuid)[0]);
		expect(stored).toMatchObject({ value: 90, from: 0 });
		frame(later());
		expect(W(a.barrel).distanceTo(W(a.rod))).toBeCloseTo(1.3, 4);
		const listed = /** @type {any} */ (await runRig({ action: 'list', object: 'Shoulder' }));
		const words = listed.constraints.map((/** @type {any} */ c) => c.status);
		expect(words[0]).toMatch(/^held by the stroke stop at [\d.]+ deg \(sent to 90 deg\)$/);
		expect(words[1]).toMatch(/^holding at the stop: piston 1\.3 m$/);
	});

	it('refuses what cannot work and warns about a stop that cannot stop anything', async () => {
		arm();
		const t = /** @type {any} */ (await runRig({ action: 'set', constraints: [{ object: 'Shoulder', kind: 'servo', target: 'Base' }] }));
		expect(t.error).toMatch(/servo takes no target/);
		const r = /** @type {any} */ (await runRig({ action: 'set', constraints: [{ object: 'Shoulder', kind: 'stroke', target: 'Barrel mount', end: 'Rod mount' }] }));
		expect(r.error).toMatch(/needs range/);
		const e = /** @type {any} */ (await runRig({ action: 'set', constraints: [{ object: 'Shoulder', kind: 'stroke', target: 'Barrel mount', range: [0, 1] }] }));
		expect(e.error).toMatch(/needs end/);
		const w = /** @type {any} */ (await runRig({ action: 'set', constraints: [{ object: 'Arm', kind: 'stroke', target: 'Barrel mount', end: 'Rod mount', range: [0, 2] }] }));
		expect(w.ok).toBe(true);
		expect(w.warnings.join(' ')).toMatch(/neither end rides "Arm"/);
		const out = /** @type {any} */ (await runRig({ action: 'set', constraints: [{ object: 'Arm', kind: 'servo', mode: 'length', axis: 'x', range: [0, 0.5], to: 2 }] }));
		expect(out.ok).toBe(true);
		expect(out.warnings.join(' ')).toMatch(/outside the range/);
		expect(out.set[0]).toMatchObject({ mode: 'length', to: 0.5, range: [0, 0.5] });
	});
});
