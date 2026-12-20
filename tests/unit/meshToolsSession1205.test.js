// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// fw-mesh-tools T1 (owner, 5 Dec): keepMode / view on edit_mesh {session}: the person's Edit Mesh stays in the mode
// they chose, and view sets the mode tab. Harness of meshSession110 (real faceEdit session, real history).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/objectActions', () => ({
	moveObjectToGroup: () => {},
	duplicateObject: () => null,
	// boolean_objects deletes its cutter through this
	deleteObjectsByUuid: (ids) =>
		ids.forEach((id) => globalThis.__fwGroup?.getObjectByProperty('uuid', id)?.removeFromParent())
}));
vi.mock('$lib/geometries.svelte', async () =>
	(await import('./helpers/geometriesStub.js')).geometriesStub()
);
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));
// plan 99 K7: these rows test the built-in cut: a build that lists no Mesh booleans module asks nothing first
// (the module question has its own suite, officialModuleGate.test.js)
vi.mock('$lib/moduleIntegrity.js', async (orig) => ({ ...(await orig()), officialEntry: () => null }));

const { objectsGroup, isLocked, globalScene, TControls } =
	await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { stampGeometryParams } = await import('../../src/lib/geometryEdit.js');
const { geometryTool, GEOMETRY_AI_TOOLS } = await import('../../src/lib/ai/geometryTools.js');
const fe = await import('../../src/lib/faceEdit.js');
const me = await import('../../src/lib/meshEdit.js');
const words = await import('../../src/lib/ai/meshWordsCore.js');

let group;

beforeEach(async () => {
	group = new THREE.Group();
	globalThis.__fwGroup = group;
	objectsGroup.set(group);
	// the vertex session needs the scene (its handles) and the gizmo it attaches: a stand-in that does nothing
	const scene = new THREE.Scene();
	scene.add(group);
	globalScene.set(scene);
	TControls.set(new Proxy({ dragging: false }, { get: (t, k) => (k in t ? t[k] : () => {}) }));
	peers.set({ send: () => {}, peer: { id: 'me' } });
	history.undoStack.set([]);
	await fe.loadKernelOps();
});
afterEach(() => {
	me.exitEditMode();
	fe.exitFaceEdit();
	isLocked.set(null);
});

function box(name = 'Crate') {
	const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
	m.name = name;
	stampGeometryParams(m);
	group.add(m);
	return m;
}
/** one call, as agentCore runs one (a history batch); `person` = the connector in the person's tab */
async function call(object, args, person = true) {
	history.beginHistoryBatch();
	try {
		return await geometryTool('edit_mesh', { object: object.uuid, ...args }, () => null, {
			person
		});
	} finally {
		history.endHistoryBatch();
	}
}
const topoOf = (o) => {
	const { tris, partition } = fe.facePartitionOf(o.geometry);
	return words.meshTopo(tris, partition);
};
const topFace = (o) => topoOf(o).faces.find((f) => f.normal[1] > 0.9);

describe("fw-mesh-tools T1: keepMode and view in the person's Edit Mesh", () => {
	it('keepMode: false = an edge op switches their tab to Edges (the behaviour the owner reported, now opt-in)', async () => {
		const b = box();
		await call(b, { session: 'open', select: { normal: 'top' }, ops: [] });
		expect(get(fe.faceEditSubmode)).toBe('faces');
		await call(b, {
			session: 'keep',
			keepMode: false,
			select: { mode: 'edges', border: 'top' },
			ops: [{ op: 'bevel', width: 0.05 }]
		});
		expect(get(fe.faceEditSubmode)).toBe('edges');
	});

	it('keepMode by default (owner Q26): an edge op runs, their tab stays on Faces and no edge pick is lit there', async () => {
		const b = box();
		await call(b, { session: 'open', select: { normal: 'top' }, ops: [] });
		const r = await call(b, {
			session: 'keep',
			select: { mode: 'edges', border: 'top' },
			ops: [{ op: 'bevel', width: 0.05 }]
		});
		expect(r.updated[0].ok).toBe(true);
		expect(topoOf(b).faces.length).toBeGreaterThan(6);
		expect(get(fe.faceEditObject)).toBe(b.uuid);
		expect(get(fe.faceEditSubmode)).toBe('faces');
		expect(get(fe.edgeEditSelected).length).toBe(0);
		expect(r.session.mode).toBe('faces');
	});

	it('keepMode: a vertex transform runs without opening the vertex session (no dots on their screen)', async () => {
		const b = box();
		await call(b, { session: 'open', select: { normal: 'top' }, ops: [] });
		const r = await call(b, {
			session: 'keep',
			keepMode: true,
			select: { mode: 'vertices', box: { min: [-1, 0.4, -1], max: [1, 1, 1] } },
			ops: [{ op: 'transform', offset: [0, 0.25, 0] }]
		});
		expect(r.error).toBeUndefined();
		expect(get(me.editingObject)).toBeFalsy();
		expect(get(fe.faceEditObject)).toBe(b.uuid);
		expect(get(fe.faceEditSubmode)).toBe('faces');
		expect(r.changed.bounds.after.max[1]).toBeCloseTo(0.75, 3);
	});

	it('view: "edges" with ops: [] switches their tab as the Edges tab does; a bad word is refused', async () => {
		const b = box();
		await call(b, { session: 'open', select: { normal: 'top' }, ops: [] });
		const r = await call(b, { session: 'keep', view: 'edges', ops: [] });
		expect(get(fe.faceEditSubmode)).toBe('edges');
		expect(r.session.mode).toBe('edges');
		const bad = await call(b, { session: 'keep', view: 'dots', ops: [] });
		expect(bad.error).toMatch(/view: faces \| edges \| vertices/);
	});

	it('keepMode / view without a person (the local agent) change nothing about the edit', async () => {
		const b = box();
		const r = await call(
			b,
			{
				session: 'keep',
				keepMode: true,
				view: 'faces',
				select: { normal: 'top' },
				ops: [{ op: 'extrude', distance: 0.2 }]
			},
			false
		);
		expect(r.updated[0].ok).toBe(true);
		expect(get(fe.faceEditObject)).toBeFalsy();
	});
});

describe('fw-mesh-tools T7: boolean_objects while Edit Mesh is open', () => {
	const tool = async (name, args) => {
		history.beginHistoryBatch();
		try {
			return await geometryTool(name, args, () => null, { person: true });
		} finally {
			history.endHistoryBatch();
		}
	};

	it('presses Done first (the edits stay), runs the boolean and says both; the answer says closed', async () => {
		const b = box('Wall');
		const cutter = box('Hole');
		cutter.scale.set(0.4, 0.4, 2);
		cutter.updateMatrixWorld(true);
		await call(b, {
			session: 'keep',
			select: { normal: 'top' },
			ops: [{ op: 'extrude', distance: 0.2 }]
		});
		expect(get(fe.faceEditObject)).toBe(b.uuid);
		const r = await tool('boolean_objects', {
			object: b.uuid,
			cutter: cutter.uuid,
			op: 'subtract'
		});
		expect(r.error).toBeUndefined();
		expect(r.note).toMatch(/pressed Done first/);
		expect(get(fe.faceEditObject)).toBeFalsy();
		expect(typeof r.updated[0].closed).toBe('boolean');
		// the extrude the session made is still there under the cut
		const box3 = new THREE.Box3().setFromObject(b);
		expect(box3.max.y).toBeCloseTo(0.7, 3);
	});

	it('refused with nothing changed while the person drags in Edit Mesh', async () => {
		const b = box('Wall');
		const cutter = box('Hole');
		await call(b, { session: 'open', select: { normal: 'top' }, ops: [] });
		TControls.set(new Proxy({ dragging: true }, { get: (t, k) => (k in t ? t[k] : () => {}) }));
		const r = await tool('boolean_objects', {
			object: b.uuid,
			cutter: cutter.uuid,
			op: 'subtract'
		});
		expect(r.refused).toBe(true);
		expect(get(fe.faceEditObject)).toBe(b.uuid);
	});
});

describe('fw-mesh-tools T8: the session block does not repeat the rows', () => {
	it('a preview with limit: 1 lists one row once; session.picked keeps its count', async () => {
		const b = box();
		const r = await call(b, {
			session: 'open',
			select: { normal: 'top', grow: 1 },
			ops: [],
			limit: 1
		});
		expect(r.picked.items.length).toBe(1);
		expect(r.session.picked.count).toBe(r.picked.count);
		expect(r.session.picked.items).toBeUndefined();
	});

	it('an edit answer (no rows above) keeps session.picked as it was', async () => {
		const b = box();
		const r = await call(b, {
			session: 'keep',
			select: { normal: 'top' },
			ops: [{ op: 'inset', amount: 0.2 }]
		});
		expect(r.session.picked.count).toBeGreaterThan(0);
		expect(Array.isArray(r.session.picked.items)).toBe(true);
	});
});

// mesh-tools-tail (6 Dec): separate / knife / duplicate while the person's Edit Mesh is open, and undo + redo over them
describe("mesh-tools-tail: the new ops in the person's Edit Mesh", () => {
	const trisOf = (o) => fe.facePartitionOf(o.geometry).tris.length;
	it('separate with session "close": one step; undo takes both halves back, redo brings both again', async () => {
		const b = box();
		await call(b, { session: 'open', select: { normal: 'top' }, ops: [] });
		await call(b, { session: 'keep', select: { normal: 'right' }, ops: [{ op: 'duplicate', distance: 0.5 }] });
		expect(trisOf(b)).toBe(14);
		const r = await call(b, { session: 'close', select: { normal: 'bottom' }, ops: [{ op: 'separate' }] });
		const uuid = r.updated[0].ops[0].created.uuid;
		expect(get(fe.faceEditObject)).toBe(null);
		expect(trisOf(b)).toBe(12);
		// Done sealed the session INTO this call's step: one undo is the whole Edit Mesh session, oldest step first
		const top = get(history.undoStack).at(-1);
		expect(top.entries.map((e) => e.kind)).toEqual(['session', 'meshgeo', 'create']);
		history.undo();
		expect(group.children.some((c) => c.uuid === uuid)).toBe(false);
		expect(trisOf(b)).toBe(12);
		b.geometry.computeBoundingBox();
		expect(b.geometry.boundingBox.max.x).toBeCloseTo(0.5, 5); // the duplicate is back too: before the session
		history.redo();
		expect(group.children.some((c) => c.uuid === uuid)).toBe(true);
		expect(trisOf(b)).toBe(12);
		b.geometry.computeBoundingBox();
		expect(b.geometry.boundingBox.max.x).toBeCloseTo(1, 5); // the copy stands 0.5 m out again
		expect(b.geometry.boundingBox.min.y).toBeCloseTo(-0.5, 5);
	});
	it('BASE ORDER (an old op too): extrude in the session, then inset + "close": undo = before the session, redo = after the inset', async () => {
		const b = box();
		await call(b, { session: 'keep', select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 0.5 }] });
		const mid = trisOf(b);
		await call(b, { session: 'close', select: { normal: 'top' }, ops: [{ op: 'inset', amount: 0.3 }] });
		const end = trisOf(b);
		expect(end).toBeGreaterThan(mid);
		history.undo();
		expect(trisOf(b)).toBe(12);
		history.redo();
		expect(trisOf(b)).toBe(end);
	});
	it('knife in the open session: their undo takes the cut back, redo brings it again', async () => {
		const b = box();
		await call(b, { session: 'open', select: { normal: 'top' }, ops: [] });
		const r = await call(b, { session: 'keep', ops: [{ op: 'knife', points: [[-0.2, 0.5, -0.8], [0.2, 0.5, 0.8]] }] });
		expect(r.error).toBeUndefined();
		const cut = trisOf(b);
		expect(cut).toBeGreaterThan(12);
		expect(get(fe.faceEditObject)).toBe(b.uuid);
		history.undo();
		expect(trisOf(b)).toBe(12);
		history.redo();
		expect(trisOf(b)).toBe(cut);
	});
});
