// 99-sculpt: a module's object controls (api.registerObjectControls): rows and handles core shows in
// Inspector > Model and the viewport, cleaned and capped; the handle drag maths (moduleHandles.js).
import { describe, expect, test, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import {
	moduleObjectControls,
	addObjectControls,
	objectControlsFor,
	cleanControlRow,
	cleanControlHandle,
	MAX_CONTROL_ROWS,
	MAX_CONTROL_HANDLES
} from '../../src/lib/moduleWorldItems.js';
import { handleValue, axisParam, commitModuleControl } from '../../src/lib/moduleHandles.js';
import { handEditedUnder, allowRebuildLoss, takeRebuildLoss, REBUILD_LOSES, rebuildLoses } from '../../src/lib/moduleWorldItems.js';


vi.mock('../../src/lib/physics', async () => ({ simulating: (await import('svelte/store')).writable(false) }));
vi.mock('../../src/lib/objectPermissions', () => ({ canEditObject: () => true }));
const confirmAnswer = vi.hoisted(() => ({ value: true, asked: 0 }));
vi.mock('../../src/lib/confirmDialog', async (orig) => ({
	...(/** @type {any} */ (await orig())),
	showConfirm: async () => {
		confirmAnswer.asked++;
		return confirmAnswer.value;
	}
}));

const entry = (/** @type {any} */ over = {}) => ({
	key: 'm:c',
	moduleId: 'm',
	id: 'c',
	label: 'M',
	rows: () => [],
	commit: () => {},
	...over
});

describe('object controls registry', () => {
	test('add replaces by key, the disposer removes only its own entry', () => {
		const a = entry();
		const offA = addObjectControls(a);
		const b = entry();
		const offB = addObjectControls(b);
		expect(get(moduleObjectControls).filter((c) => c.key === 'm:c')).toEqual([b]);
		offA();
		expect(get(moduleObjectControls)).toContain(b);
		offB();
		expect(get(moduleObjectControls)).not.toContain(b);
	});

	test('rows are cleaned: bad kinds, ranges without numbers and keyless rows are left out', () => {
		expect(cleanControlRow({ key: 'k', kind: 'range', min: 0, max: 1, value: 0.5 })).toMatchObject({
			kind: 'range',
			step: 0.01,
			group: ''
		});
		expect(cleanControlRow({ key: 'k', kind: 'range', min: 0, max: 1 })).toBeNull();
		expect(cleanControlRow({ key: 'k', kind: 'script' })).toBeNull();
		expect(cleanControlRow({ kind: 'button' })).toBeNull();
		expect(cleanControlRow({ key: 'k', kind: 'toggle', value: 'yes' })).toMatchObject({
			value: true
		});
		expect(
			cleanControlRow({ key: 'k', kind: 'button', label: 'x'.repeat(500) })?.label.length
		).toBe(80);
	});

	test('a reversed range is put the right way round; a repeated key shows once', () => {
		expect(cleanControlRow({ key: 'k', kind: 'range', min: 5, max: 1, value: 2 })).toMatchObject({ min: 1, max: 5 });
		const long = 'x'.repeat(90);
		const out = objectControlsFor(/** @type {any[]} */ ([entry({ rows: () => [{ key: long + 'a', kind: 'button' }, { key: long + 'b', kind: 'button' }, { key: 'k', kind: 'button' }, { key: 'k', kind: 'button' }] })]), 'u');
		expect(out[0].rows.map((r) => r.key)).toEqual(['x'.repeat(80), 'k']);
	});

	test('a handle must name a range row and have a direction; dir is normalised', () => {
		const rows = /** @type {any[]} */ ([
			cleanControlRow({ key: 'w', kind: 'range', min: 0, max: 5, value: 1 }),
			cleanControlRow({ key: 'b', kind: 'button' })
		]);
		expect(
			cleanControlHandle({ key: 'w', origin: [0.5, 0, 0], dir: [2, 0, 0], perUnit: 2 }, rows)
		).toMatchObject({ dir: [1, 0, 0], perUnit: 2, min: 0, max: 5, value: 1 });
		expect(cleanControlHandle({ key: 'b', origin: [0, 0, 0], dir: [1, 0, 0] }, rows)).toBeNull();
		expect(cleanControlHandle({ key: 'nope', origin: [0, 0, 0], dir: [1, 0, 0] }, rows)).toBeNull();
		expect(cleanControlHandle({ key: 'w', origin: [0, 0, 0], dir: [0, 0, 0] }, rows)).toBeNull();
		expect(cleanControlHandle({ key: 'w', origin: [0, NaN, 0], dir: [1, 0, 0] }, rows)).toBeNull();
		expect(
			cleanControlHandle({ key: 'w', origin: [0, 0, 0], dir: [1, 0, 0], perUnit: 0 }, rows)?.perUnit
		).toBe(1);
	});

	test('objectControlsFor: when, caps, and a module that throws is left out', () => {
		const many = Array.from({ length: 100 }, (_, i) => ({
			key: 'r' + i,
			kind: 'range',
			min: 0,
			max: 1,
			value: 0
		}));
		const list = /** @type {any[]} */ ([
			entry({
				key: 'a',
				when: (/** @type {string} */ u) => u === 'yes',
				rows: () => many,
				handles: () => many.map((r) => ({ key: r.key, origin: [0, 0, 0], dir: [0, 1, 0] }))
			}),
			entry({
				key: 'b',
				rows: () => {
					throw new Error('boom');
				}
			}),
			entry({ key: 'c', rows: () => [] })
		]);
		expect(objectControlsFor(list, 'no')).toEqual([]);
		const out = objectControlsFor(list, 'yes');
		expect(out.map((c) => c.entry.key)).toEqual(['a']);
		expect(out[0].rows.length).toBe(MAX_CONTROL_ROWS);
		expect(out[0].handles.length).toBe(MAX_CONTROL_HANDLES);
	});
});

describe('handle drag maths', () => {
	test('handleValue: perUnit, step snap and clamp', () => {
		const h = { min: 0.05, max: 5, perUnit: 2 };
		expect(handleValue(h, 1, 0.25, 0.01)).toBe(1.5);
		expect(handleValue(h, 1, -10, 0.01)).toBe(0.05);
		expect(handleValue(h, 1, 10, 0.01)).toBe(5);
		expect(handleValue(h, 1, 0.123, 0.01)).toBe(1.25);
	});

	test('axisParam: where a ray passes closest to the handle axis', () => {
		// axis = x through the origin; a ray straight down at x = 0.7 meets it at t = 0.7
		expect(axisParam([0, 0, 0], [1, 0, 0], [0.7, 5, 0], [0, -1, 0])).toBeCloseTo(0.7, 9);
		// a ray from the side, skew: closest point still at x = -0.3
		const r = [0, -Math.SQRT1_2, -Math.SQRT1_2];
		expect(axisParam([0, 0, 0], [1, 0, 0], [-0.3, 2, 2], r)).toBeCloseTo(-0.3, 9);
		// parallel: no answer
		expect(axisParam([0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 0, 0])).toBeNull();
	});
});

describe('a rebuild never drops hand work silently', () => {
	const part = (/** @type {string[]} */ names) => {
		const g = new THREE.Group();
		for (const n of names) {
			const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
			m.name = n;
			g.add(m);
		}
		return g;
	};
	test('same parts, no hand edit: nothing lost', () => {
		expect(rebuildLoses(part(['mesh']), part(['mesh']))).toBe('');
	});
	test('a hand-edited mesh under the part is lost work', () => {
		const p = part(['mesh']);
		p.children[0].userData.vertexEdited = true;
		expect(handEditedUnder(p)).toBe(true);
		expect(rebuildLoses(p, part(['mesh']))).toMatch(/edited by hand/);
	});
	test('an object parented under the part is lost work, named', () => {
		const p = part(['mesh']);
		const lamp = new THREE.Object3D();
		lamp.name = 'Lamp';
		lamp.add(Object.assign(new THREE.Object3D(), { name: 'bulb' }));
		p.add(lamp);
		const why = rebuildLoses(p, part(['mesh']));
		expect(why).toMatch(/"Lamp"/);
		expect(why).not.toMatch(/bulb/);
	});
	test('the pass is one-shot', () => {
		allowRebuildLoss('u1');
		expect(takeRebuildLoss('u1')).toBe(true);
		expect(takeRebuildLoss('u1')).toBe(false);
	});
	test('commit: refused for lost work, asked once, retried with the pass', async () => {
		confirmAnswer.value = true;
		confirmAnswer.asked = 0;
		let calls = 0;
		/** @type {boolean[]} */ const passes = [];
		const commit = async () => {
			calls++;
			const pass = takeRebuildLoss('u2');
			passes.push(pass);
			if (!pass) throw Object.assign(new Error('replaceModel: not rebuilt: x'), { code: REBUILD_LOSES });
		};
		await commitModuleControl('u2', 'Width', commit, () => {});
		expect(confirmAnswer.asked).toBe(1);
		expect(passes).toEqual([false, true]);
		expect(calls).toBe(2);
	});
	test('commit: a no puts the preview back, no second commit; any other failure too', async () => {
		confirmAnswer.value = false;
		confirmAnswer.asked = 0;
		let undone = 0;
		let calls = 0;
		const lossy = async () => {
			calls++;
			throw Object.assign(new Error('replaceModel: not rebuilt: x'), { code: REBUILD_LOSES });
		};
		await commitModuleControl('u3', 'Width', lossy, () => undone++);
		expect([calls, undone, confirmAnswer.asked]).toEqual([1, 1, 1]);
		await commitModuleControl('u3', 'Width', async () => {
			throw new Error('replaceModel: another person is editing that object');
		}, () => undone++);
		expect(undone).toBe(2);
		expect(confirmAnswer.asked).toBe(1);
		expect(takeRebuildLoss('u3')).toBe(false);
	});
});
