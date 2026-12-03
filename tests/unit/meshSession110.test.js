// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 (110-mesh-session): edit_mesh {session} works in the PERSON'S OWN Edit Mesh (the connector's call,
// opts.person): it opens the session on the object, sets the element mode, lights each op's pick in the session's own
// stores, runs the op, leaves what it made selected, and "close" presses Done (one undo step). select {picked: true}
// starts from the person's own pick. The local agent (no person) keeps the headless edit and is told so.
// The handler runs on a real objectsGroup, the real faceEdit session and the real history. The VERTEX session needs a
// window (meshEdit's handles): its rows are in the e2e (connector-mesh-session-110).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { objectsGroup, isLocked, globalScene, TControls } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { stampGeometryParams } = await import('../../src/lib/geometryEdit.js');
const { geometryTool, GEOMETRY_AI_TOOLS } = await import('../../src/lib/ai/geometryTools.js');
const fe = await import('../../src/lib/faceEdit.js');
const me = await import('../../src/lib/meshEdit.js');
const words = await import('../../src/lib/ai/meshWordsCore.js');
// 110-mesh-session-2: "open" asks show's panel question first; these cases run with This time given (meshSession110b covers the asking)
const grants = await import('../../src/lib/ai/showGrants.js');

let group;

beforeEach(async () => {
	group = new THREE.Group();
	objectsGroup.set(group);
	// the vertex session needs the scene (its handles) and the gizmo it attaches: a stand-in that does nothing
	const scene = new THREE.Scene();
	scene.add(group);
	globalScene.set(scene);
	TControls.set(new Proxy({ dragging: false }, { get: (t, k) => (k in t ? t[k] : () => {}) }));
	peers.set({ send: () => {}, peer: { id: 'me' } });
	history.undoStack.set([]);
	(await import('../../src/lib/ai/showTool.js')).showToolResetForTest(); // show's pacing (6 opens a minute) is per page
	grants.allowForSession('panel', 'The assistant');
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
		return await geometryTool('edit_mesh', { object: object.uuid, ...args }, () => null, { person });
	} finally {
		history.endHistoryBatch();
	}
}
const topoOf = (o) => {
	const { tris, partition } = fe.facePartitionOf(o.geometry);
	return words.meshTopo(tris, partition);
};
const topFace = (o) => topoOf(o).faces.find((f) => f.normal[1] > 0.9);

describe('110 mesh-session: edit_mesh {session} in the person\'s Edit Mesh', () => {
	it('open + a preview: Edit Mesh opens on the object in the mode, the pick is lit as their own', async () => {
		const b = box();
		const r = await call(b, { session: 'open', select: { normal: 'top' }, ops: [] });
		expect(get(fe.faceEditObject)).toBe(b.uuid);
		expect(get(fe.faceEditSubmode)).toBe('faces');
		expect([...get(fe.faceEditSelectedTris)].sort()).toEqual([...topFace(b).tris].sort());
		expect([r.session.open, r.session.object, r.session.mode, r.session.picked.count]).toEqual([true, b.uuid, 'faces', 1]);
		// the edges mode is the toolbox's Edges tab: the same session, the submode switched
		const e = await call(b, { session: 'open', select: { mode: 'edges', border: 'top' }, ops: [] });
		expect(get(fe.faceEditSubmode)).toBe('edges');
		expect(get(fe.edgeEditSelected).length).toBe(4);
		expect([e.session.mode, e.session.picked.count, e.picked.count]).toEqual(['edges', 4, 4]);
		// no history entry for the AI's pick (the edit is the step)
		expect(get(history.undoStack).filter((x) => x.kind === 'selection').length).toBe(0);
	});

	it('keep + an edge bevel: the session re-derives on the edit, the answer reads the mesh as it is now', async () => {
		const b = box();
		const r = await call(b, { session: 'keep', select: { mode: 'edges', normal: 'top' }, ops: [{ op: 'bevel', width: 0.1 }] });
		expect(r.updated[0].ok).toBe(true);
		const t = topoOf(b);
		expect(t.faces.length).toBeGreaterThan(6);
		expect(get(fe.faceEditObject)).toBe(b.uuid);
		expect(r.session.counts).toEqual({ faces: t.faces.length, edges: t.edges.length, vertices: t.vertices.length });
		expect(r.changed.counts.after.faces).toBe(t.faces.length);
	});

	it('keep with no select starts from what the PERSON picked; select {picked: true, grow} goes on from it', async () => {
		const b = box();
		await call(b, { session: 'open', ops: [] });
		const top = topFace(b);
		fe.pickFaceUnit(top.tris[0]); // the person clicks the top face
		const r = await call(b, { session: 'keep', ops: [{ op: 'extrude', distance: 0.5 }] });
		expect(r.updated[0].ops[0]).toMatchObject({ op: 'extrude', faces: 1 });
		const bb = new THREE.Box3().setFromObject(b);
		expect(bb.max.y).toBeCloseTo(1, 5);
		// the extruded cap stays lit (what the op left selected)
		const cap = topoOf(b).faces.find((f) => f.normal[1] > 0.9 && f.centroid[1] > 0.9);
		expect([...get(fe.faceEditSelectedTris)].sort()).toEqual([...cap.tris].sort());
		const g = await call(b, { session: 'keep', select: { picked: true, grow: 1 }, ops: [] });
		expect(g.picked.count).toBe(5); // the cap and the four walls around it
		// the words are checked: their pick is faces
		const bad = await call(b, { select: { picked: true, mode: 'edges' }, ops: [] });
		expect(bad.error).toMatch(/their pick is faces/);
	});

	it('close = Done: the session leaves and the whole session is ONE undo step', async () => {
		const b = box();
		await call(b, { session: 'open', select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 0.2 }] });
		await call(b, { session: 'keep', ops: [{ op: 'inset', amount: 0.3 }] });
		const r = await call(b, { session: 'close' });
		expect(r.session.open).toBe(false);
		expect(get(fe.faceEditObject)).toBe(null);
		expect(get(history.undoStack).filter((x) => x.kind !== 'selection').length).toBe(1);
		history.undo();
		expect(topoOf(b).faces.length).toBe(6);
	});

	it('refusals change nothing: Play, Edit Mesh open on another object, a word that does not exist', async () => {
		const a = box('A');
		const b = box('B');
		const before = b.geometry;
		isLocked.set(true);
		let r = await call(b, { session: 'open', select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 1 }] });
		expect([r.refused, /playing/.test(r.error), b.geometry === before, get(fe.faceEditObject)]).toEqual([true, true, true, null]);
		isLocked.set(null);
		await call(a, { session: 'open', ops: [] });
		r = await call(b, { session: 'open', select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 1 }] });
		expect([r.refused, /open on another object \(A\)/.test(r.error), b.geometry === before, get(fe.faceEditObject)]).toEqual([true, true, true, a.uuid]);
		r = await call(b, { session: 'start', ops: [] });
		expect(r.error).toMatch(/^session: "open"/);
	});

	it('the local agent (no person at its tab): the edit runs headless and the answer says so', async () => {
		const b = box();
		const r = await call(b, { session: 'open', select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 0.5 }] }, false);
		expect(r.updated[0].ok).toBe(true);
		expect(r.note).toMatch(/only in the person's own tab/);
		expect(get(fe.faceEditObject)).toBe(null);
		expect(r.session).toBe(undefined);
	});

	it('the connector\'s scene-tool call (personTab) opens the session too; tpAgent forwards it', async () => {
		const b = box();
		history.beginHistoryBatch();
		let r;
		try {
			r = await geometryTool('edit_mesh', { object: b.uuid, session: 'open', select: { normal: 'top' }, ops: [] }, () => null, { personTab: true });
		} finally {
			history.endHistoryBatch();
		}
		expect([r.session?.open, get(fe.faceEditObject)]).toEqual([true, b.uuid]);
		const src = (await import('node:fs')).readFileSync(new URL('../../src/lib/agent/tpAgent.js', import.meta.url), 'utf8');
		expect(src).toMatch(/extra\.connector \? \{[^}]*personTab: true \}/);
		expect(src).toMatch(/opts\?\.personTab \? \{ personTab: true \}/);
	});

	it('a session closed by the AI is a line of its own (its Done step is what undo_last takes back); a preview is not', async () => {
		const { summarizeToolCall } = await import('../../src/lib/agentLogSummary.js');
		const b = box();
		await call(b, { session: 'open', select: { normal: 'top' }, ops: [{ op: 'extrude', distance: 0.2 }] });
		const r = await call(b, { session: 'close' });
		expect(summarizeToolCall('edit_mesh', { object: b.uuid, session: 'close' }, r, () => 'Crate')).toBe('closed Edit Mesh on Crate (Done)');
		const again = await call(b, { session: 'close' });
		expect(summarizeToolCall('edit_mesh', { object: b.uuid, session: 'close' }, again)).toBe(null);
		expect(summarizeToolCall('edit_mesh', { object: b.uuid, session: 'open', ops: [] }, { object: b.uuid, picked: {}, session: { open: true } })).toBe(null);
	});

	it('the tool text says session and select.picked', () => {
		const tool = GEOMETRY_AI_TOOLS.find((t) => t.function.name === 'edit_mesh').function;
		expect(tool.parameters.properties.session.enum).toEqual(['open', 'keep', 'close']);
		expect(tool.description).toMatch(/session works in THEIR Edit Mesh/);
		expect(tool.description).toMatch(/select \{picked: true/);
	});
});
