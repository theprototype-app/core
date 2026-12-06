// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// mesh-tools-tail (6 Dec): edit_mesh duplicate / separate / knife, the AI side of the Edit Mesh tools. Harness of meshTools1205.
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
const { geometryTool, knifeArgs } = await import('../../src/lib/ai/geometryTools.js');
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
const tris = (object) => facePartitionOf(object.geometry).tris.length;
const sent = [];
beforeEach(() => {
	sent.length = 0;
	peers.set({ send: (m) => sent.push(m) });
});

describe('mesh-tools-tail: knifeArgs (pure)', () => {
	const TOP = [[-0.2, 0.5, -0.3], [0.2, 0.5, 0.3]];
	it('no along: the axis the points spread least in', () => {
		expect(knifeArgs({ points: TOP })).toEqual({ points: TOP, direction: [0, 1, 0] });
	});
	it('a tie says to give along, and names both fields', () => {
		const r = knifeArgs({ points: [[0, 0, 0], [1, 0, 0]] });
		expect(r.error).toMatch(/give along .* or normal/);
	});
	it('along x | y | z, normal [x, y, z]; a bad one is an error', () => {
		expect(knifeArgs({ points: TOP, along: 'Z' }).direction).toEqual([0, 0, 1]);
		expect(knifeArgs({ points: TOP, normal: [1, 1, 0] }).direction).toEqual([1, 1, 0]);
		expect(knifeArgs({ points: TOP, along: 'normals' }).error).toMatch(/along is/);
		expect(knifeArgs({ points: TOP, normal: [0, 0, 0] }).error).toMatch(/normal is/);
	});
	it('points: 2-20 finite [x, y, z]', () => {
		expect(knifeArgs({ points: [[0, 0, 0]] }).error).toMatch(/2-20/);
		expect(knifeArgs({ points: [[0, 0, 0], [1, NaN, 0]] }).error).toMatch(/2-20/);
		expect(knifeArgs({ points: Array.from({ length: 21 }, (_, i) => [i, 0, 0]) }).error).toMatch(/2-20/);
		expect(knifeArgs({}).error).toMatch(/points/);
	});
});

describe('mesh-tools-tail: duplicate', () => {
	it('distance: the copy lands off its source and stays selected: the next move takes only it', async () => {
		const b = box();
		const r = await edit(b, { ops: [{ op: 'duplicate', select: { normal: 'top' }, distance: 0.25 }, { op: 'move', distance: 0.25 }] });
		expect(r.error).toBeUndefined();
		expect(r.updated[0].ops[0].note).toBeUndefined();
		expect(faces(b)).toBe(7);
		expect(tris(b)).toBe(14);
		b.geometry.computeBoundingBox();
		expect(b.geometry.boundingBox.max.y).toBeCloseTo(1, 5);
		// the source top is still there: two triangles at y = 0.5 facing up
		const flat = facePartitionOf(b.geometry).tris.filter((t) => t.every((c) => Math.abs(c.y - 0.5) < 1e-6));
		expect(flat).toHaveLength(2);
	});
	it('offset [x, y, z]; a bad one is an error', async () => {
		const b = box();
		const r = await edit(b, { ops: [{ op: 'duplicate', select: { normal: 'top' }, offset: [2, 0, 0] }] });
		expect(r.error).toBeUndefined();
		b.geometry.computeBoundingBox();
		expect(b.geometry.boundingBox.max.x).toBeCloseTo(2.5, 5);
		const bad = await edit(box('B2'), { ops: [{ op: 'duplicate', select: { normal: 'top' }, offset: 'up' }] });
		expect(bad.error).toMatch(/duplicate: offset/);
	});
	it('one undo step takes the whole call back; in place = a note that says so', async () => {
		const b = box();
		const r = await edit(b, { ops: [{ op: 'duplicate', select: { normal: 'top' } }] });
		expect(r.updated[0].ops[0].note).toMatch(/exactly on its source/);
		expect(faces(b)).toBe(7);
		history.undo();
		expect(faces(b)).toBe(6);
	});
});

describe('mesh-tools-tail: separate', () => {
	it('the picked faces leave the mesh as a new object, named in created and changed; peers get it', async () => {
		const b = box();
		const r = await edit(b, { ops: [{ op: 'separate', select: { normal: 'top' } }] });
		expect(r.error).toBeUndefined();
		const created = r.updated[0].ops[0].created;
		expect(created.uuid).toBeTruthy();
		const piece = group.children.find((c) => c.uuid === created.uuid);
		expect(piece).toBeTruthy();
		expect(tris(piece)).toBe(2);
		expect(faces(b)).toBe(5);
		expect(r.changed.objects.map((o) => o.uuid)).toEqual([b.uuid, created.uuid]);
		expect(JSON.stringify(sent)).toContain(created.uuid);
	});
	it('ONE undo takes both back (the piece is gone, the source has its faces), redo brings both again', async () => {
		const b = box();
		const r = await edit(b, { ops: [{ op: 'separate', select: { normal: 'top' } }] });
		const uuid = r.updated[0].ops[0].created.uuid;
		history.undo();
		expect(group.children.some((c) => c.uuid === uuid)).toBe(false);
		expect(faces(b)).toBe(6);
		history.redo();
		expect(group.children.some((c) => c.uuid === uuid)).toBe(true);
		expect(faces(b)).toBe(5);
	});
	it('every face: refused, nothing changes', async () => {
		const b = box();
		const r = await edit(b, { ops: [{ op: 'separate', select: 'all' }] });
		expect(r.error).toBeTruthy();
		expect(faces(b)).toBe(6);
		expect(group.children).toHaveLength(1);
	});
});

describe('mesh-tools-tail: knife', () => {
	it('a line on the top, no select, no along: new edges on the top AND the bottom (seen through), nothing removed', async () => {
		const b = box();
		const r = await edit(b, { ops: [{ op: 'knife', points: [[-0.2, 0.5, -0.8], [0.2, 0.5, 0.8]] }] });
		expect(r.error).toBeUndefined();
		expect(tris(b)).toBeGreaterThan(12);
		expect(r.updated[0].ops[0].note).toMatch(/cut \d+ triangles? along 1 segment/);
		b.geometry.computeBoundingBox();
		expect(b.geometry.boundingBox.max.y).toBeCloseTo(0.5, 5);
		expect(b.geometry.boundingBox.min.y).toBeCloseTo(-0.5, 5);
	});
	it('points that do not say the direction: an error before anything runs', async () => {
		const b = box();
		const r = await edit(b, { ops: [{ op: 'extrude', select: { normal: 'top' }, distance: 0.2 }, { op: 'knife', points: [[0, 0, 0], [1, 0, 0]] }] });
		expect(r.error).toMatch(/^ops\[1\] knife: give along/);
		expect(faces(b)).toBe(6);
	});
	it('a line that misses the mesh is an error, the mesh is unchanged', async () => {
		const b = box();
		const r = await edit(b, { ops: [{ op: 'knife', points: [[5, 0.5, 5], [6, 0.5, 6]] }] });
		expect(r.error).toBeTruthy();
		expect(tris(b)).toBe(12);
	});
	it('one undo step', async () => {
		const b = box();
		await edit(b, { ops: [{ op: 'knife', points: [[-0.2, 0.5, -0.8], [0.2, 0.5, 0.8]], along: 'y' }] });
		history.undo();
		expect(tris(b)).toBe(12);
	});
});
