// @ts-nocheck
// NODE-01 part D (Logic + Physics families): what each node DOES lives in its definition, not in flowRuntime.
// These rows pin the moved bodies and keep the runtime free of the families' type compares.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import logic from '../../src/lib/nodes/families/logic.js';
import { nodeTickOf, coreRegistryErrors } from '../../src/lib/nodes/index.js';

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
