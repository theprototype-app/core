// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// fw-mesh-tools (5 Dec, owner's MCP feedback): edit_mesh options the connected AI asked for. T4 onError "skip" (a
// failing op is taken back alone, the rest stay; recalc_normals with nothing to flip is a note), T5 summary after ops,
// T1 keepMode / view (the person's own Edit Mesh mode is left as they set it). Harness of meshWords110.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';

vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/geometries.svelte', async () =>
	(await import('./helpers/geometriesStub.js')).geometriesStub()
);
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { stampGeometryParams } = await import('../../src/lib/geometryEdit.js');
const { geometryTool } = await import('../../src/lib/ai/geometryTools.js');
const { facePartitionOf, loadKernelOps } = await import('../../src/lib/faceEdit.js');

let group;

beforeEach(async () => {
	group = new THREE.Group();
	objectsGroup.set(group);
	peers.set({ send: () => {} });
	history.undoStack.set([]);
	await loadKernelOps();
});

function box(name = 'Box') {
	const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
	m.name = name;
	stampGeometryParams(m);
	group.add(m);
	return m;
}
async function call(name, args) {
	history.beginHistoryBatch();
	try {
		return await geometryTool(name, args, () => null);
	} finally {
		history.endHistoryBatch();
	}
}
const edit = (object, args) => call('edit_mesh', { object: object.uuid, ...args });
const faces = (object) => facePartitionOf(object.geometry).partition.length;

// a box has no triangle pairs to join: `quads` fails on it at run time (after the ops before it ran)
const EXTRUDE_TOP = { op: 'extrude', select: { normal: 'top' }, distance: 0.2 };
const QUADS = { op: 'quads' };
const INSET_BOTTOM = { op: 'inset', select: { normal: 'bottom' }, amount: 0.2 };

describe('fw-mesh-tools T4: onError', () => {
	it('default "stop": one failing op takes the whole call back (unchanged 107 contract)', async () => {
		const b = box();
		const r = await edit(b, { ops: [EXTRUDE_TOP, QUADS, INSET_BOTTOM] });
		expect(r.error).toMatch(/^ops\[1\]/);
		expect(r.rolledBack).toBe(true);
		expect(faces(b)).toBe(6);
	});

	it('"skip": the failing op alone is taken back, the ops before AND after it stay, the answer names it', async () => {
		const b = box();
		const r = await edit(b, { ops: [EXTRUDE_TOP, QUADS, INSET_BOTTOM], onError: 'skip' });
		expect(r.error).toBeUndefined();
		expect(r.updated[0].ok).toBe(true);
		expect(r.updated[0].ops.map((d) => d.op)).toEqual(['extrude', 'inset']);
		expect(r.skipped).toHaveLength(1);
		expect(r.skipped[0].op).toBe(1);
		expect(r.skipped[0].error).toMatch(/quad/);
		expect(r.warning).toMatch(/taken back alone/);
		// extrude: 6 -> 10 faces; inset: +4
		expect(faces(b)).toBe(14);
	});

	it('"skip" with a bad selection in the middle: that op is skipped, the next op goes on', async () => {
		const b = box();
		const r = await edit(b, {
			ops: [EXTRUDE_TOP, { op: 'inset', select: { indices: [999] }, amount: 0.2 }, INSET_BOTTOM],
			onError: 'skip'
		});
		expect(r.skipped.map((k) => k.op)).toEqual([1]);
		expect(faces(b)).toBe(14);
	});

	it('an unknown onError word is refused with the two words', async () => {
		const r = await edit(box(), { ops: [EXTRUDE_TOP], onError: 'ignore' });
		expect(r.error).toMatch(/onError: "stop".*"skip"/);
	});

	it('recalc_normals with nothing to flip is a note, not a failure that takes the earlier ops back', async () => {
		const b = box();
		const r = await edit(b, { ops: [EXTRUDE_TOP, { op: 'recalc_normals' }] });
		expect(r.error).toBeUndefined();
		expect(r.updated[0].ops[1]).toMatchObject({ op: 'recalc_normals' });
		expect(r.updated[0].ops[1].note).toMatch(/nothing to do/);
		expect(faces(b)).toBe(10);
	});
});

describe('fw-mesh-tools T5: summary after ops', () => {
	it('summary: true with ops answers the facts of the mesh AFTER the edit, in the same answer', async () => {
		const b = box();
		const r = await edit(b, { ops: [EXTRUDE_TOP], summary: true });
		expect(r.error).toBeUndefined();
		expect(r.updated[0].faces).toBe(10);
		expect(r.summary).toBeTruthy();
		expect(JSON.stringify(r.summary)).toMatch(/"faces":10\b/);
	});

	it('summary: true without ops is still the plain read', async () => {
		const r = await edit(box(), { summary: true });
		expect(r.updated).toBeUndefined();
		expect(JSON.stringify(r)).toMatch(/"faces":6\b/);
	});
});

// a tunnel through a 1 m cube along z: inset the front and the back, bridge the two inner faces (picked as a LIST)
const CENTRE = (z) => ({ box: { min: [-0.1, -0.1, z - 0.1], max: [0.1, 0.1, z + 0.1] } });
async function tunnel() {
	const b = box('Tunnel');
	const r = await edit(b, {
		ops: [
			{ op: 'inset', select: { normal: 'front' }, amount: 0.3 },
			{ op: 'inset', select: { normal: 'back' }, amount: 0.3 },
			{ op: 'bridge', select: [CENTRE(0.5), CENTRE(-0.5)] }
		]
	});
	return { b, r };
}
const tops = (b, select) => edit(b, { select: { normal: 'top', ...select }, ops: [] });

describe('fw-mesh-tools T3: a list of selects = their union', () => {
	it('two face picks in one select bridge into a tunnel (no index read from an earlier answer)', async () => {
		const { b, r } = await tunnel();
		expect(r.error).toBeUndefined();
		expect(r.updated[0].ops.map((d) => d.op)).toEqual(['inset', 'inset', 'bridge']);
		expect(r.updated[0].ops[2].faces).toBe(2);
		// the floor of the tunnel faces up inside the cube
		expect((await tops(b, {})).picked.count).toBe(2);
	});

	it('a preview of a list answers the union; an item error names its place', async () => {
		const b = box();
		const p = await edit(b, { select: [{ normal: 'top' }, { normal: 'bottom' }], ops: [] });
		expect(p.picked.count).toBe(2);
		const bad = await edit(b, { select: [{ normal: 'top' }, { normal: 'sideways' }], ops: [] });
		expect(bad.error).toMatch(/\[1\]/);
		const mixed = await edit(b, {
			select: [{ normal: 'top' }, { mode: 'edges', border: 'top' }],
			ops: []
		});
		expect(mixed.error).toMatch(/same mode/);
	});
});

describe('fw-mesh-tools T2: outer and largest keep a normal pick out of openings', () => {
	it('outer: the top of the cube, not the tunnel floor (its ray meets the tunnel roof)', async () => {
		const { b } = await tunnel();
		const p = await tops(b, { outer: true });
		expect(p.picked.count).toBe(1);
		expect(p.picked.bounds.min[1]).toBeCloseTo(0.5, 3);
		expect(p.note ?? '').toMatch(/outer left out 1/);
	});

	it('largest: the biggest connected piece of the pick (the top, not the smaller floor)', async () => {
		const { b } = await tunnel();
		const p = await tops(b, { largest: true });
		expect(p.picked.count).toBe(1);
		expect(p.picked.bounds.min[1]).toBeCloseTo(0.5, 3);
	});

	it('a cornice extrude with outer leaves the tunnel floor where it was', async () => {
		const { b } = await tunnel();
		const r = await edit(b, {
			select: { normal: 'top', outer: true },
			ops: [{ op: 'extrude', distance: 0.1 }]
		});
		expect(r.error).toBeUndefined();
		expect((await tops(b, {})).picked.count).toBe(2);
		expect(r.changed.bounds.after.max[1]).toBeCloseTo(0.6, 3);
	});

	it('outer is a faces word', async () => {
		const r = await edit(box(), { select: { mode: 'edges', normal: 'top', outer: true }, ops: [] });
		expect(r.error).toMatch(/outer: a faces word/);
	});
});

describe('fw-mesh-tools T11: a loop or ring by the name summary gives it', () => {
	it('select {mode: "edges", loop: "loop 1"} picks the edges summary counts for loop 1', async () => {
		const b = box();
		await edit(b, { ops: [{ op: 'loop_cut', around: 'y', cuts: 1 }] });
		const facts = await edit(b, { summary: true });
		const s = facts.summary ?? facts;
		expect(s.loops.length).toBeGreaterThan(0);
		const one = s.loops[0];
		const p = await edit(b, { select: { mode: 'edges', loop: one.name }, ops: [] });
		expect(p.error).toBeUndefined();
		expect(p.picked.count).toBe(one.edges);
		const missing = await edit(b, { select: { mode: 'edges', loop: 'loop 99' }, ops: [] });
		expect(missing.error).toMatch(/"loop 99" does not exist: summary names loop 1 to loop/);
	});

	it('select {ring: "ring 1"} picks that ring\'s faces', async () => {
		const b = box();
		const facts = await edit(b, { summary: true });
		const s = facts.summary ?? facts;
		expect(s.rings.length).toBeGreaterThan(0);
		const p = await edit(b, { select: { ring: s.rings[0].name }, ops: [] });
		expect(p.error).toBeUndefined();
		expect(p.picked.count).toBe(s.rings[0].faces);
	});
});

describe('fw-mesh-tools T6: the small words', () => {
	it('rotate {y: 45} turns as {axis: "y", angle: 45} does', async () => {
		const a = box('A');
		const b = box('B');
		const ra = await edit(a, {
			select: { normal: 'top' },
			ops: [{ op: 'transform', rotate: { y: 45 } }]
		});
		const rb = await edit(b, {
			select: { normal: 'top' },
			ops: [{ op: 'transform', rotate: { axis: 'y', angle: 45 } }]
		});
		expect(ra.error).toBeUndefined();
		expect(ra.changed.bounds.after).toEqual(rb.changed.bounds.after);
		expect(ra.changed.bounds.after.max[0]).toBeGreaterThan(0.6);
	});

	it('bisect with no select cuts the whole mesh; clear "above" = outer', async () => {
		const b = box();
		const r = await edit(b, {
			ops: [{ op: 'bisect', point: [0, 0, 0], normal: [0, 1, 0], clear: 'above', fill: true }]
		});
		expect(r.error).toBeUndefined();
		expect(r.changed.bounds.after.max[1]).toBeCloseTo(0, 3);
		const bad = await edit(box('C'), {
			ops: [{ op: 'bisect', point: [0, 0, 0], normal: [0, 1, 0], clear: 'up' }]
		});
		expect(bad.error).toMatch(/clear is "above"/);
	});

	it('subdivide {cuts: 3} says it makes one cut instead of dropping the number', async () => {
		const b = box();
		const r = await edit(b, { select: { normal: 'top' }, ops: [{ op: 'subdivide', cuts: 3 }] });
		expect(r.error).toMatch(/one cut each time/);
		expect(faces(b)).toBe(6);
		const one = await edit(b, { select: { normal: 'top' }, ops: [{ op: 'subdivide' }] });
		expect(one.error).toBeUndefined();
	});

	it('a falloff given as a number is the radius (already so: pinned)', async () => {
		const b = box();
		const r = await edit(b, {
			select: { mode: 'vertices', box: { min: [0.4, 0.4, 0.4], max: [0.6, 0.6, 0.6] } },
			ops: [{ op: 'transform', offset: [0, 0.2, 0], falloff: 2 }]
		});
		expect(r.error).toBeUndefined();
		expect(r.updated[0].ops[0].soft).toBeGreaterThan(0);
	});
});
