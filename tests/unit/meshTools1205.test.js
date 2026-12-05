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
