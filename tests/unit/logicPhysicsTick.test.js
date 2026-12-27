// @ts-nocheck
// NODE-01 part D (Logic + Physics families): what each node DOES lives in its definition, not in flowRuntime.
// These rows pin the moved bodies and keep the runtime free of the families' type compares.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import logic from '../../src/lib/nodes/families/logic.js';
import physics from '../../src/lib/nodes/families/physics.js';
import { nodeTickOf, nodeBodyOf, coreBodyTypes, nodeScheduleOf, coreScheduledTypes, coreFireTypes, coreRegistryErrors } from '../../src/lib/nodes/index.js';
import { registryErrors } from '../../src/lib/nodes/registry.js';

const def = (/** @type {string} */ type) => /** @type {any} */ (logic.nodes.find((n) => n.type === type));
const LOGIC_EFFECTS = ['lookat', 'setcolor', 'visibility', 'setuniform', 'constraintweight', 'constrainttarget', 'walkonlegs'];

describe('Logic family: the effect apply lives in the definition', () => {
	it('every Logic effect has a tick; the registry stays clean', () => {
		for (const t of LOGIC_EFFECTS) expect(typeof nodeTickOf(t), t).toBe('function');
		expect(coreRegistryErrors()).toEqual([]);
	});

	it('flowRuntime holds no Logic effect type compare any more', () => {
		const src = readFileSync(new URL('../../src/lib/flowRuntime.js', import.meta.url), 'utf8');
		for (const t of LOGIC_EFFECTS) expect(src.match(new RegExp(`type [!=]== '${t}'`, 'g')) ?? [], t).toEqual([]);
	});

	it('lookat faces a point or a found object, and leaves the object alone otherwise', () => {
		const rt = { lookAtScratch: new THREE.Vector3(), sceneObjects: new THREE.Group() };
		const o = new THREE.Object3D();
		def('lookat').tick({}, { object: o, data: { target: [0, 0, 5] } }, rt);
		expect(o.quaternion.w).toBeCloseTo(1);
		def('lookat').tick({}, { object: o, data: { target: [5, 0, 0] } }, rt);
		const turned = o.quaternion.clone();
		expect(turned.w).not.toBeCloseTo(1);
		const other = new THREE.Object3D();
		other.position.set(0, 0, -5);
		rt.sceneObjects.add(other);
		rt.sceneObjects.updateMatrixWorld(true);
		def('lookat').tick({}, { object: o, data: { target: other.uuid } }, rt);
		expect(o.quaternion.equals(turned)).toBe(false);
		const facing = o.quaternion.clone();
		def('lookat').tick({}, { object: o, data: { target: 'missing' } }, rt);
		def('lookat').tick({}, { object: o, data: {} }, rt);
		expect(o.quaternion.equals(facing)).toBe(true);
	});

	it('setcolor writes a colour string only; visibility follows `on`', () => {
		const o = { visible: true, material: { color: new THREE.Color('#000000') } };
		def('setcolor').tick({}, { object: o, data: { color: '#ff0000' } });
		expect(o.material.color.getHexString()).toBe('ff0000');
		def('setcolor').tick({}, { object: o, data: { color: 3 } });
		expect(o.material.color.getHexString()).toBe('ff0000');
		def('visibility').tick({}, { object: o, data: { on: 0 } });
		expect(o.visible).toBe(false);
		def('visibility').tick({}, { object: o, data: { on: true } });
		expect(o.visible).toBe(true);
	});

	it('the constraint nodes pick by number or id and override locally', () => {
		const set = vi.fn();
		const rt = { setConstraintOverride: set };
		const o = { uuid: 'o1', userData: { constraints: [{ id: 'c1', kind: 'aim' }, { id: 'w', kind: 'walk' }] } };
		def('constraintweight').tick({}, { object: o, data: { constraint: '2', weight: '0.5' } }, rt);
		def('constraintweight').tick({}, { object: o, data: { constraint: 'c1', weight: 'x' } }, rt);
		def('constrainttarget').tick({}, { object: o, data: { constraint: 'c1', target: 't9' } }, rt);
		def('constrainttarget').tick({}, { object: o, data: { constraint: '3', target: 't9' } }, rt);
		def('walkonlegs').tick({}, { object: o, data: { on: 0, pace: 2, mode: 'clock' } }, rt);
		def('walkonlegs').tick({}, { object: o, data: { on: true, pace: -1, mode: 'x' } }, rt);
		expect(set.mock.calls).toEqual([
			['o1', 'w', { weight: 0.5 }],
			['o1', 'c1', { target: { uuid: 't9' } }],
			['o1', 'w', { weight: 0, walk: { pace: 2, mode: 'clock' } }],
			['o1', 'w', { weight: 1, walk: {} }]
		]);
	});

	it('setuniform writes one slot, every slot, or the single shader', () => {
		const write = vi.fn();
		const shader = {
			shaderUniform: (/** @type {any[]} */ ...a) => ['one', ...a],
			slotIdFor: (/** @type {any} */ _o, /** @type {any} */ s) => (s === '1' ? 'slot1' : null),
			shaderUniformsOf: () => ['r1', 'r2']
		};
		const rt = { shaderRef: shader, writeUniformSlot: write };
		const o = { uuid: 'o1' };
		def('setuniform').tick({}, { object: o, data: { uniform: ' u_a ', slot: ' 1 ' } }, rt);
		def('setuniform').tick({}, { object: o, data: { uniform: 'u_a', slot: '9' } }, rt);
		def('setuniform').tick({}, { object: o, data: { uniform: 'u_a' } }, rt);
		def('setuniform').tick({}, { object: o, data: { uniform: '  ' } }, rt);
		delete shader.shaderUniformsOf;
		def('setuniform').tick({}, { object: o, data: { uniform: 'u_b' } }, rt);
		rt.shaderRef = null;
		def('setuniform').tick({}, { object: o, data: { uniform: 'u_b' } }, rt);
		expect(write.mock.calls.map((c) => c[0])).toEqual([['one', 'o1', 'u_a', 'slot1'], 'r1', 'r2', ['one', 'o1', 'u_b']]);
	});
});

describe('Physics family: what a node writes onto a body lives in the definition', () => {
	const BODY = ['mass', 'bounciness', 'friction', 'angularvelocity', 'collider', 'motor'];
	const body = (/** @type {string} */ t) => /** @type {any} */ (physics.nodes.find((n) => n.type === t)).body;
	const none = { edges: [], byId: new Map() };

	it('the six body nodes, in palette order; physics.js keeps no type compare of them', () => {
		expect(coreBodyTypes()).toEqual(BODY);
		for (const t of BODY) expect(typeof nodeBodyOf(t), t).toBe('function');
		const src = readFileSync(new URL('../../src/lib/physics.js', import.meta.url), 'utf8');
		for (const t of BODY) expect(src.match(new RegExp(`type [!=]== '${t}'`, 'g')) ?? [], t).toEqual([]);
	});

	it('the registry refuses a bad body, a body with a tick, a body without needsPhysics', () => {
		const fam = (/** @type {any} */ extra) => [{ group: 'T', nodes: [{ type: 'tx', label: 'Tx', defaults: {}, sockets: { out: 'effect' }, flags: ['needsPhysics'], card: 'AnimationNode', ...extra }] }];
		expect(registryErrors(fam({ body() {} }))).toEqual([]);
		expect(registryErrors(fam({ body: 1 })).join()).toMatch(/body is not a function/);
		expect(registryErrors(fam({ body() {}, tick() {} })).join()).toMatch(/pick one/);
		expect(registryErrors(fam({ body() {}, flags: [] })).join()).toMatch(/needsPhysics/);
	});

	it('mass re-dynamicizes; spin implies mass 1 unless static or set; the defaults hold', () => {
		const e = /** @type {any} */ ({ forceStatic: true });
		body('angularvelocity')({ data: {} }, e, none);
		expect(e).toEqual({ forceStatic: true, angvel: { axis: 'y', speed: 2 } });
		body('mass')({ data: { kg: 4 } }, e, none);
		body('angularvelocity')({ data: { axis: 'x', speed: -1 } }, e, none);
		expect(e).toEqual({ mass: 4, angvel: { axis: 'x', speed: -1 } });
		const f = /** @type {any} */ ({});
		body('angularvelocity')({ data: {} }, f, none);
		body('bounciness')({}, f, none);
		body('friction')({ data: { value: 0 } }, f, none);
		body('motor')({ data: { vel: -2 } }, f, none);
		expect(f).toEqual({ angvel: { axis: 'y', speed: 2 }, mass: 1, restitution: 0.3, friction: 0, motor: { vel: -2, maxForce: 100, side: 'all' } });
	});

	it('collider wins shape, group, scale, sensor and hulls the object wired into `source`', () => {
		const sel = { id: 's', type: 'objectselector', data: { selected: 'u9' } };
		const x = { edges: [{ source: 's', target: 'c', targetHandle: 'source' }], byId: new Map([['s', sel]]) };
		const e = /** @type {any} */ ({ group: 'a' });
		body('collider')({ id: 'c', data: { shape: 'object', group: 'inherit', scale: 2, sensor: true } }, e, x);
		expect(e).toEqual({ group: 'a', collider: 'object', colliderScale: 2, sensor: true, colliderSource: 'u9' });
		const g = /** @type {any} */ ({});
		sel.data.selected = '-None-';
		body('collider')({ id: 'c', data: { group: 'water' } }, g, x);
		expect(g).toEqual({ collider: 'box', group: 'water' });
	});
});

describe('Logic + Music: a derived (scheduled) stamp lives on the definition', () => {
	const sched = (/** @type {string} */ t) => /** @type {any} */ (nodeScheduleOf(t));
	const rt = { num: Number, stampAfter: (/** @type {number} */ a, /** @type {number} */ b) => a > b, handleStamp: vi.fn(() => null) };

	it('Delay, Sequence, On Beat, Euclid and On Lightning are the scheduled types; the runtime keeps no compare of them', () => {
		expect(coreScheduledTypes().sort()).toEqual(['delay', 'euclid', 'onbeat', 'onlightning', 'sequence']);
		expect(coreScheduledTypes(true).sort()).toEqual(['euclid', 'onbeat', 'onlightning']);
		expect([sched('onbeat').beat, sched('euclid').beat]).toEqual(['grid', 'euclid']);
		expect(registryErrors([{ group: 'T', nodes: [{ type: 'tx', label: 'Tx', defaults: {}, sockets: { out: 'event' }, card: 'AnimationNode', eval: null, schedule: { beat: true } }] }]).join()).toMatch(/not grid, euclid or storm/);
		expect(sched('sequence').steps).toEqual(['step1', 'step2', 'step3', 'step4']);
		const src = readFileSync(new URL('../../src/lib/flowRuntime.js', import.meta.url), 'utf8');
		for (const t of ['delay', 'sequence', 'onbeat', 'euclid']) expect(src.match(new RegExp(`type [!=]== '${t}'|\\['${t}'|'${t}'\\]`, 'g')) ?? [], t).toEqual([]);
	});

	it('Delay fires at stamp + seconds; a cancel at or after the trigger drops it, one before does not', () => {
		const node = { id: 'd', data: { seconds: 2 } };
		expect(sched('delay').at(node, null, 10, {}, new Set(), rt)).toBe(12);
		expect(sched('delay').at({ id: 'd', data: { seconds: -3 } }, null, 10, {}, new Set(), rt)).toBe(10);
		expect(sched('delay').at({ id: 'd' }, null, 10, {}, new Set(), rt)).toBe(11);
		rt.handleStamp.mockReturnValueOnce(10);
		expect(sched('delay').at(node, null, 10, {}, new Set(), rt)).toBeNull();
		rt.handleStamp.mockReturnValueOnce(9);
		expect(sched('delay').at(node, null, 10, {}, new Set(), rt)).toBe(12);
		expect(rt.handleStamp).toHaveBeenLastCalledWith(node, 'cancel', {}, expect.any(Set));
	});

	it('Sequence steps add up; step1 defaults to now; an unknown handle has no moment', () => {
		const node = { id: 's', data: { delay1: 0, delay2: 0.5, delay3: 1, delay4: -1 } };
		const at = (/** @type {any} */ h) => sched('sequence').at(node, h, 10, {}, new Set(), rt);
		expect([at(null), at('step1'), at('step2'), at('step3'), at('step4'), at('step9')]).toEqual([10, 10, 10.5, 11.5, 11.5, null]);
	});

	it('the registry refuses a schedule that is neither beat nor at, bad steps, or a non-event source', () => {
		const fam = (/** @type {any} */ extra) => [{ group: 'T', nodes: [{ type: 'tx', label: 'Tx', defaults: {}, sockets: { out: 'event' }, card: 'AnimationNode', eval: null, ...extra }] }];
		expect(registryErrors(fam({ schedule: { at() { return 0; } } }))).toEqual([]);
		expect(registryErrors(fam({ schedule: {} })).join()).toMatch(/a beat or an at/);
		expect(registryErrors(fam({ schedule: { beat: 'grid', at() { return 0; } } })).join()).toMatch(/not both/);
		expect(registryErrors(fam({ schedule: { beat: 'grid', steps: [] } })).join()).toMatch(/steps/);
		expect(registryErrors(fam({ schedule: { beat: 'grid' }, sockets: { out: 'number' }, eval: () => 0 })).join()).toMatch(/only an event source/);
	});
});

describe('Logic: the push consumers (Counter, Latch, Once) keep their log state on the definition', () => {
	const push = (/** @type {string} */ t) => /** @type {any} */ (logic.nodes.find((n) => n.type === t)).trigger.push;
	const live = { roundRetired: () => false };
	const retired = { roundRetired: () => true };

	it('flowRuntime keeps no push compare for them', () => {
		const src = readFileSync(new URL('../../src/lib/flowRuntime.js', import.meta.url), 'utf8');
		const start = src.indexOf('function nextTriggerLog');
		const body = src.slice(start, src.indexOf('\n}\n', start));
		expect(start).toBeGreaterThan(0);
		for (const t of ['counter', 'latch', 'once']) expect(body.match(new RegExp(`type [!=]== '${t}'`, 'g')) ?? [], t).toEqual([]);
	});

	it('Counter counts up / down by step, `op: reset` and a wired reset zero it', () => {
		const c = (/** @type {any} */ data, /** @type {any} */ handle, /** @type {any} */ held) => push('counter')(handle, 5, held, { data }, live);
		expect(c({}, null, undefined)).toEqual({ count: 1, lastT: 5 });
		expect(c({ step: 3 }, 'pulse', { count: 2, lastT: 1 })).toEqual({ count: 5, lastT: 5 });
		expect(c({ op: 'down', step: 2 }, 'pulse', { count: 2, lastT: 1 })).toEqual({ count: 0, lastT: 5 });
		expect(c({ op: 'reset' }, 'pulse', { count: 9, lastT: 1 })).toEqual({ count: 0, lastT: 5 });
		expect(c({ step: 3 }, 'reset', { count: 9, lastT: 1 })).toEqual({ count: 0, lastT: 5 });
	});

	it('Latch: toggle counts parity (a retired round restarts it), set / reset clear it, other handles leave it', () => {
		const held = { count: 3, lastT: 1 };
		expect(push('latch')('toggle', 5, held, {}, live)).toEqual({ count: 4, lastT: 5 });
		expect(push('latch')('toggle', 5, held, {}, retired)).toEqual({ count: 1, lastT: 5 });
		expect(push('latch')('set', 5, held, {}, live)).toEqual({ count: 0, lastT: 5 });
		expect(push('latch')('reset', 5, held, {}, live)).toEqual({ count: 0, lastT: 5 });
		expect(push('latch')(null, 5, held, {}, live)).toBeUndefined();
	});

	it('Once: fires when armed, stays spent, re-arms on a retired round, and rearm deletes the entry', () => {
		expect(push('once')('trigger', 5, undefined, {}, live)).toEqual({ count: 1, lastT: 5 });
		expect(push('once')('trigger', 5, { count: 1, lastT: 1 }, {}, live)).toBeUndefined();
		expect(push('once')('trigger', 5, { count: 1, lastT: 1 }, {}, retired)).toEqual({ count: 1, lastT: 5 });
		expect(push('once')('rearm', 5, { count: 1, lastT: 1 }, {}, live)).toBeNull();
	});
});

describe('Physics: the actions (Impulse, Set Velocity, Joint) fire through their definitions', () => {
	const fire = (/** @type {string} */ t) => /** @type {any} */ (physics.nodes.find((n) => n.type === t)).fire;
	const rtWith = () => {
		const calls = /** @type {any[]} */ ([]);
		const rec = (/** @type {string} */ name) => (/** @type {any[]} */ ...a) => calls.push([name, ...a]);
		return {
			calls,
			num: Number,
			vectorFrom: (/** @type {any} */ wired, /** @type {any} */ dialled) => (Array.isArray(wired) ? wired : dialled),
			toWorldVector: (/** @type {string} */ uuid, /** @type {any} */ v) => ['world', uuid, v],
			physicsRef: { applyImpulse: rec('impulse'), applyTorqueImpulse: rec('torque'), setBodyVelocity: rec('velocity') },
			jointsRef: { createJoint: rec('joint') }
		};
	};

	it('the three are the physics-gate fires; flowRuntime keeps no compare of them', () => {
		expect(coreFireTypes('physics')).toEqual(['impulse', 'setvelocity', 'resetphysics', 'joint']);
		const src = readFileSync(new URL('../../src/lib/flowRuntime.js', import.meta.url), 'utf8');
		for (const t of ['impulse', 'setvelocity', 'resetphysics', 'joint']) expect(src.match(new RegExp(`type [!=]== '${t}'|'${t}'[,\\]]`, 'g')) ?? [], t).toEqual([]);
		expect(registryErrors([{ group: 'T', nodes: [{ type: 'tx', label: 'Tx', defaults: {}, sockets: { out: 'effect' }, card: 'AnimationNode', fire: { gate: 'seen', continuous: () => true, run() {} } }] }]).join()).toMatch(/physics action only/);
	});

	it('Impulse: world or local space, impulse or torque, a wired force wins over the dials', () => {
		const rt = rtWith();
		fire('impulse').run({}, { data: { x: 0, y: 5, z: 0 }, target: 'b1' }, rt);
		fire('impulse').run({}, { data: { force: [1, 2, 3], space: 'local', mode: 'torque' }, target: 'b1' }, rt);
		expect(rt.calls).toEqual([
			['impulse', 'b1', [0, 5, 0]],
			['torque', 'b1', ['world', 'b1', [1, 2, 3]]]
		]);
	});

	it('Set Velocity: linear + angular; continuous only in continuous mode', () => {
		const rt = rtWith();
		fire('setvelocity').run({}, { data: { x: 1, y: 0, z: 0, angular: ['1', 2, 3] }, target: 'b2' }, rt);
		fire('setvelocity').run({}, { data: { linear: [0, 4, 0] }, target: 'b2' }, rt);
		expect(rt.calls).toEqual([
			['velocity', 'b2', [1, 0, 0], [1, 2, 3]],
			['velocity', 'b2', [0, 4, 0], null]
		]);
		expect([fire('setvelocity').continuous({}), fire('setvelocity').continuous({ mode: 'continuous' })]).toEqual([false, true]);
		expect(fire('impulse').continuous).toBeUndefined();
	});

	it('Joint: anchor a defaults to the target, needs a distinct b, a motor only with vel', () => {
		const rt = rtWith();
		fire('joint').run({}, { data: { b: 'b9' }, target: 'b1' }, rt);
		fire('joint').run({}, { data: { a: 'b3', b: 'b9', kind: 'weld', axis: 'x', vel: '2' }, target: 'b1' }, rt);
		fire('joint').run({}, { data: { b: 'b1' }, target: 'b1' }, rt);
		fire('joint').run({}, { data: { b: '-None-' }, target: 'b1' }, rt);
		expect(rt.calls).toEqual([
			['joint', 'revolute', 'b1', 'b9', 'y', null],
			['joint', 'weld', 'b3', 'b9', 'x', { vel: 2, maxForce: 100 }]
		]);
	});
});
