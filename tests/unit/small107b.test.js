// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 107 part 2 S1 (lane 107b-small) — the small voice asks, through the real tool handlers, the real history and a
// recording peer: what each call changes, what it sends (the message a hand edit sends), and that ONE undo takes it back.
// Part 1: the Edit Mesh operators edit_mesh lacked (loop cut, bridge, solidify, symmetrize, cleanup).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { stampGeometryParams } = await import('../../src/lib/geometryEdit.js');
const { geometryTool } = await import('../../src/lib/ai/geometryTools.js');
const fe = await import('../../src/lib/faceEdit.js');
const { readStoredFaces } = await import('../../src/lib/meshTopology.js');

/** @type {any[]} */
let sent = [];
let group;
beforeEach(async () => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ send: (m) => sent.push(m) });
	history.undoStack.set([]);
	await fe.loadKernelOps();
});

function prim(geometry, name = 'Thing') {
	const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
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
		history.endHistoryBatch('Agent: ' + name);
	}
}
const live = (uuid) => group.getObjectByProperty('uuid', uuid);
const tris = (uuid) => fe.readTriangles(live(uuid).geometry).length;
const bbox = (uuid) => new THREE.Box3().setFromBufferAttribute(live(uuid).geometry.attributes.position);
const meshgeos = () => sent.filter((m) => m.type === 'meshgeo').length;
const steps = () => get(history.undoStack).length;
/** a face's index from the preview, by its normal @param {string} uuid @param {number[]} n */
async function faceIndex(uuid, n) {
	const p = await call('edit_mesh', { object: uuid, ops: [] });
	return p.faces.items.find((f) => f.normal.every((x, i) => Math.abs(x - n[i]) < 1e-6)).index;
}

describe('107b S1 edit_mesh: loop cut, bridge, solidify', () => {
	it('loop_cut through a picked quad: a ring around the box, cuts N times, the new loop stays selected; one undo', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1), 'Crate');
		const r = await call('edit_mesh', { object: box.uuid, select: { normal: '+x' }, ops: [{ op: 'loop_cut' }] });
		expect(r.updated[0].ok).toBe(true);
		expect(r.updated[0].ops[0]).toMatchObject({ op: 'loop_cut', faces: 1, note: '1 loop across 4 quads' });
		// four quads split in two: 12 + 8 triangles
		expect(tris(box.uuid)).toBe(20);
		expect(meshgeos()).toBe(1);
		expect(steps()).toBe(1);
		history.undo();
		expect(tris(box.uuid)).toBe(12);
		const two = await call('edit_mesh', { object: box.uuid, select: { normal: '+x' }, ops: [{ op: 'loop_cut', cuts: 2 }] });
		expect(two.updated[0].ok).toBe(true);
		expect(tris(box.uuid)).toBe(28);
	});

	it('loop_cut across = the perpendicular loop; the next op goes on with the new band', async () => {
		const a = prim(new THREE.BoxGeometry(2, 1, 1));
		const b = prim(new THREE.BoxGeometry(2, 1, 1));
		await call('edit_mesh', { object: a.uuid, select: { normal: '+y' }, ops: [{ op: 'loop_cut', amount: 0.25 }] });
		await call('edit_mesh', { object: b.uuid, select: { normal: '+y' }, ops: [{ op: 'loop_cut', amount: 0.25, across: true }] });
		const xs = (uuid) => [...new Set(fe.readTriangles(live(uuid).geometry).flat().map((v) => Math.round(v.x * 100) / 100))].sort((p, q) => p - q);
		const zs = (uuid) => [...new Set(fe.readTriangles(live(uuid).geometry).flat().map((v) => Math.round(v.z * 100) / 100))].sort((p, q) => p - q);
		// one of the two cut along x (a new x value), the other along z: never the same loop
		expect(xs(a.uuid).length + zs(a.uuid).length).toBe(5);
		expect(xs(b.uuid).length + zs(b.uuid).length).toBe(5);
		expect(xs(a.uuid).length).not.toBe(xs(b.uuid).length);
		// the band is selected afterwards: an op with no select of its own moves it (and only it)
		const c = prim(new THREE.BoxGeometry(1, 1, 1));
		const r = await call('edit_mesh', { object: c.uuid, select: { normal: '+x' }, ops: [{ op: 'loop_cut' }, { op: 'delete' }] });
		expect(r.updated[0].ops[1]).toMatchObject({ op: 'delete', on: 'previous' });
		// the band = the ring the cut re-made (the toolbox selects the same): 8 quads; deleting them leaves the two caps
		expect(tris(c.uuid)).toBe(4);
	});

	it('bridge joins two separate picked pieces with a tunnel; one piece or touching faces are refused', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		const top = await faceIndex(box.uuid, [0, 1, 0]);
		const bottom = await faceIndex(box.uuid, [0, -1, 0]);
		const r = await call('edit_mesh', { object: box.uuid, select: { indices: [top, bottom] }, ops: [{ op: 'bridge' }] });
		expect(r.updated[0].ok).toBe(true);
		// both caps go (4 triangles), four tunnel walls come (8)
		expect(tris(box.uuid)).toBe(16);
		expect(steps()).toBe(1);
		const side = await faceIndex(box.uuid, [1, 0, 0]);
		const one = await call('edit_mesh', { object: box.uuid, select: { indices: [side] }, ops: [{ op: 'bridge' }] });
		expect(one.error).toMatch(/TWO separate pieces/);
		expect(tris(box.uuid)).toBe(16);
	});

	it('solidify gives a flat surface a back and a rim', async () => {
		const plane = prim(new THREE.PlaneGeometry(1, 1), 'Sheet');
		const r = await call('edit_mesh', { object: plane.uuid, select: { all: true }, ops: [{ op: 'solidify', distance: 0.1 }] });
		expect(r.updated[0].ok).toBe(true);
		// 2 front + 2 back + 4 rim quads
		expect(tris(plane.uuid)).toBe(12);
		const b = bbox(plane.uuid);
		expect(b.max.z - b.min.z).toBeCloseTo(0.1, 4);
		const zero = await call('edit_mesh', { object: plane.uuid, select: { all: true }, ops: [{ op: 'solidify', distance: 0 }] });
		expect(zero.error).toMatch(/distance from -2 to 2/);
	});
});

describe('107b S1 edit_mesh: symmetrize and cleanup (whole mesh, no select needed)', () => {
	it('symmetrize mirrors the kept half onto the other', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		await call('edit_mesh', { object: box.uuid, select: { normal: '+x' }, ops: [{ op: 'extrude', distance: 0.5 }] });
		expect(bbox(box.uuid).min.x).toBeCloseTo(-0.5, 4);
		const r = await call('edit_mesh', { object: box.uuid, ops: [{ op: 'symmetrize', axis: 'x', keep: '+' }] });
		expect(r.updated[0].ok).toBe(true);
		expect(r.updated[0].ops[0].note).toMatch(/across X, kept the \+ side/);
		expect(bbox(box.uuid).min.x).toBeCloseTo(-1, 4);
		history.undo();
		expect(bbox(box.uuid).min.x).toBeCloseTo(-0.5, 4);
		const bad = await call('edit_mesh', { object: box.uuid, ops: [{ op: 'symmetrize', axis: 'w' }] });
		expect(bad.error).toMatch(/axis x, y or z/);
	});

	it('merge welds vertices closer than the distance; recalc_normals turns an inside-out shell outward', async () => {
		const g = new THREE.BufferGeometry();
		// two triangles of one square; one copy of a shared corner sits 0.4 mm off
		g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1.0004, 1, 0, 0, 1, 0], 3));
		const sheet = prim(g, 'Sheet');
		const r = await call('edit_mesh', { object: sheet.uuid, ops: [{ op: 'merge', distance: 0.001 }] });
		expect(r.updated[0].ok).toBe(true);
		expect(r.updated[0].ops[0].note).toMatch(/merged [1-9]/);
		const again = await call('edit_mesh', { object: sheet.uuid, ops: [{ op: 'merge', distance: 0.001 }] });
		expect(again.error).toMatch(/No vertices closer than 0.001/);

		const inside = new THREE.BoxGeometry(1, 1, 1);
		inside.scale(-1, 1, 1); // a mirror turns the winding inside-out
		const box = prim(inside.toNonIndexed());
		const n = await call('edit_mesh', { object: box.uuid, ops: [{ op: 'recalc_normals' }] });
		expect(n.updated[0].ops[0].note).toBe('flipped 12 triangles');
		const n2 = await call('edit_mesh', { object: box.uuid, ops: [{ op: 'recalc_normals' }] });
		// fw-mesh-tools T4 (owner, 5 Dec): nothing to flip is a note, not a failure that takes a call back
		expect(n2.error).toBeUndefined();
		expect(n2.updated[0].ops[0].note).toMatch(/nothing to do: .*already point outward/);
	});

	it('triangulate and quads rewrite only the faces; undo puts the partition back', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		const t = await call('edit_mesh', { object: box.uuid, ops: [{ op: 'triangulate' }] });
		expect(t.updated[0].faces).toBe(12);
		expect(readStoredFaces(live(box.uuid).geometry).length).toBe(12);
		const q = await call('edit_mesh', { object: box.uuid, ops: [{ op: 'quads' }] });
		expect(q.updated[0].faces).toBe(6);
		history.undo();
		expect(readStoredFaces(live(box.uuid).geometry).length).toBe(12);
		expect(tris(box.uuid)).toBe(12);
	});

	it('all or nothing: a failing op after a whole-mesh op takes the call back', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		const before = steps();
		const r = await call('edit_mesh', { object: box.uuid, ops: [{ op: 'triangulate' }, { op: 'loop_cut' }] });
		expect(r.error).toMatch(/no selection to go on with/);
		expect(r.rolledBack).toBe(true);
		expect(fe.facePartitionOf(live(box.uuid).geometry).partition.length).toBe(6);
		expect(steps()).toBe(before);
	});
});
