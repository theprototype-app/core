// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 85 G1-G7: the geometry tool HANDLERS on a real objectsGroup, the real history and a
// recording peer — what each call changes, what it sends (the same messages a person's edit
// sends), and that ONE undo (the call's batch) takes it back. Plus the pure selection / data core.
// Two leaves are mocked only because they reach `geometries.svelte.js` (runes need the svelte
// compiler): objectActions (re-nesting) and physics (the static default).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

// mcp-shapes: a real attach (keeps the world pose, as the app's does), wired below once the stores are loaded
vi.mock('$lib/objectActions', () => ({
	moveObjectToGroup: (uuid, target) => globalThis.__testAttach?.(uuid, target),
	// diorama2: the app's Duplicate in miniature — a clone (geometry SHARED, as Object3D.clone does), fresh uuids, the
	// `duplicate` message and a create entry
	duplicateObject: (uuid, options = {}) => globalThis.__testDuplicate?.(uuid, options)
}));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { stampGeometryParams, applyRemoteGeometry } = await import('../../src/lib/geometryEdit.js');
const { geometryTool, cleanParamPatch, tubeRecordOf } = await import('../../src/lib/ai/geometryTools.js');
const core = await import('../../src/lib/ai/meshSelectCore.js');
const { latheGeometry, extrudeGeometry, cleanExtrude, cleanLathe } = await import('../../src/lib/customGeometries.js');
const { summarizeToolCall } = await import('../../src/lib/agentLogSummary.js');
const { readTriangles } = await import('../../src/lib/faceEdit.js');
globalThis.__testDuplicate = (uuid, options) => {
	const root = get(objectsGroup);
	const source = root.getObjectByProperty('uuid', uuid);
	if (!source) return null;
	const clone = source.clone(true);
	const nodes = [];
	clone.traverse((n) => nodes.push(n));
	nodes.forEach((n) => (n.uuid = crypto.randomUUID()));
	clone.name = options.name || source.name + ' copy';
	if (options.at) clone.position.fromArray(options.at);
	source.parent.add(clone);
	get(peers)?.send({ type: 'duplicate', sourceUuid: uuid, uuids: nodes.map((n) => n.uuid), name: clone.name, pos: clone.position.toArray() });
	history.recordObjectPresence('create', clone);
	return clone;
};
globalThis.__testAttach = (uuid, target) => {
	const root = get(objectsGroup);
	const o = root.getObjectByProperty('uuid', uuid);
	const d = root.getObjectByProperty('uuid', target);
	if (o && d) d.attach(o);
};

/** @type {any[]} */
let sent = [];
let group;

beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ send: (m) => sent.push(m) });
	history.undoStack.set([]);

});

/** a primitive the way createGeometry leaves it: a mesh with its params stamped */
function prim(geometry, name = 'Thing') {
	const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
	m.name = name;
	stampGeometryParams(m);
	group.add(m);
	return m;
}

/** create_objects' createOne, minus the replication the handlers do not own */
function createBase(spec, extra) {
	const g = spec.primitive === 'Lathe' ? new THREE.LatheGeometry() : spec.primitive === 'Extrude' ? new THREE.ExtrudeGeometry() : new THREE.BoxGeometry();
	const m = prim(g, spec.name || spec.primitive);
	history.recordObjectPresence('create', m);
	if (spec.position) m.position.fromArray(spec.position);
	return { uuid: m.uuid, name: m.name, extra };
}

/** run a tool inside one history batch, as agentCore does per call */
async function call(name, args) {
	history.beginHistoryBatch();
	try {
		return await geometryTool(name, args, createBase);
	} finally {
		history.endHistoryBatch('Agent: ' + name);
	}
}

const live = (uuid) => group.getObjectByProperty('uuid', uuid);
const bbox = (o) => new THREE.Box3().setFromBufferAttribute(o.geometry.attributes.position);

describe('G1 set_geometry', () => {
	it('changes params through the geometry message + history kind; one undo restores', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1), 'Wall');
		const r = await call('set_geometry', { updates: [{ uuid: box.uuid, params: { width: 4, height: 2.5 } }] });
		expect(r.updated[0].ok).toBe(true);
		expect(live(box.uuid).geometry.parameters.width).toBe(4);
		expect(sent.find((m) => m.type === 'geometry')).toMatchObject({ uuid: box.uuid, gtype: 'Box', params: { width: 4, height: 2.5 } });
		expect(get(history.undoStack).length).toBe(1);
		history.undo();
		expect(live(box.uuid).geometry.parameters.width).toBe(1);
	});

	it('changes the TYPE in place, keeping uuid / transform / material; undo brings the box back', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		box.position.set(3, 0.5, -2);
		const mat = box.material;
		const r = await call('set_geometry', { updates: [{ uuid: box.uuid, type: 'cylinder', params: { radiusTop: 0.2 } }] });
		expect(r.updated[0]).toMatchObject({ ok: true, from: 'Box', geometry: { type: 'Cylinder', radiusTop: 0.2, radiusBottom: 1 } });
		const o = live(box.uuid);
		expect(o.geometry.type).toBe('CylinderGeometry');
		expect(o.position.toArray()).toEqual([3, 0.5, -2]);
		expect(o.material).toBe(mat);
		expect(sent.at(-1)).toMatchObject({ type: 'geometry', gtype: 'Cylinder' });
		history.undo();
		expect(live(box.uuid).geometry.type).toBe('BoxGeometry');
		expect(live(box.uuid).userData.geometryParams.gtype).toBe('Box');
		history.redo();
		expect(live(box.uuid).geometry.type).toBe('CylinderGeometry');
	});

	it('validates: unknown keys, wrong types, clamps counts and huge sizes with a warning', () => {
		expect(cleanParamPatch('Box', { width: 3, colour: 1 }).errors[0]).toMatch(/colour.*one of width/);
		expect(cleanParamPatch('Cylinder', { openEnded: 'yes' }).errors[0]).toMatch(/true or false/);
		const c = cleanParamPatch('Sphere', { widthSegments: 999, radius: 5000 });
		expect(c.patch).toEqual({ widthSegments: 64, radius: 1000 });
		expect(c.warnings.length).toBe(2);
		// create_objects' positional form maps onto the constructor order
		expect(cleanParamPatch('Box', [2, 3, 4]).patch).toEqual({ width: 2, height: 3, depth: 4 });
	});

	it('diorama2: ONE small minimum for every primitive size (an Octahedron radius clamped to 0.1, a Sphere took 0.006)', () => {
		for (const [type, key] of [['Octahedron', 'radius'], ['Sphere', 'radius'], ['Icosahedron', 'radius'], ['Box', 'width'], ['Torus', 'tube'], ['Capsule', 'radius']]) {
			expect(cleanParamPatch(type, { [key]: 0.006 }).patch[key]).toBe(0.006);
			const tiny = cleanParamPatch(type, { [key]: 0.0001 });
			expect(tiny.patch[key]).toBe(0.001);
			expect(tiny.warnings[0]).toMatch(/0\.001/);
		}
		// a size that may be 0 (a cone's top radius) still may
		expect(cleanParamPatch('Cylinder', { radiusTop: 0 }).patch.radiusTop).toBe(0);
	});

	it('refuses an unknown type, a non-mesh and a mesh with no params', async () => {
		const box = prim(new THREE.BoxGeometry());
		const raw = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)));
		group.add(raw);
		const g = new THREE.Group();
		group.add(g);
		const r = await call('set_geometry', { updates: [{ uuid: box.uuid, type: 'Blob' }, { uuid: raw.uuid, params: { width: 1 } }, { uuid: g.uuid, params: {} }, { uuid: 'nope' }] });
		expect(r.error).toMatch(/nothing was reshaped/);
		expect(r.updated.map((u) => u.error)).toEqual([expect.stringMatching(/type: one of/), expect.stringMatching(/no editable params/), expect.stringMatching(/not a mesh/), expect.stringMatching(/no object/)]);
		expect(get(history.undoStack).length).toBe(0);
	});

	it('G7: a hand-edited object refuses without force; with force it rebuilds and says so', async () => {
		const box = prim(new THREE.BoxGeometry());
		box.userData.vertexEdited = true;
		const r = await call('set_geometry', { updates: [{ uuid: box.uuid, params: { width: 2 } }] });
		expect(r.error).toMatch(/edited by hand.*force: true/);
		expect(live(box.uuid).geometry.parameters.width).toBe(1);
		const f = await call('set_geometry', { updates: [{ uuid: box.uuid, params: { width: 2 }, force: true }] });
		expect(f.updated[0].ok).toBe(true);
		expect(f.updated[0].warnings.join()).toMatch(/hand edits were replaced/);
		expect(live(box.uuid).userData.vertexEdited).toBeUndefined();
	});

	it('the A8 line names what happened', () => {
		expect(summarizeToolCall('set_geometry', {}, { updated: [{ uuid: 'a', ok: true }, { uuid: 'b', ok: true }] }, () => 'Wall')).toBe('reshaped 2 objects (Wall)');
		expect(summarizeToolCall('set_geometry', {}, { updated: [{ uuid: 'a', ok: true, from: 'Box', geometry: { type: 'Cylinder' } }] })).toBe('turned 1 object into Cylinder');
		expect(summarizeToolCall('create_lathe', {}, { created: [{ uuid: 'v', name: 'Vase' }] })).toBe('made a lathe (Vase)');
		expect(summarizeToolCall('edit_mesh', { object: 'x' }, { object: 'x', faces: [] })).toBeNull();
		expect(summarizeToolCall('edit_mesh', {}, { updated: [{ uuid: 'x', ok: true, ops: [{ op: 'extrude' }, { op: 'bevel' }] }] }, () => 'Crate')).toBe('edited the mesh of Crate (extrude, bevel)');
	});
});

describe('G2 create_lathe / G4 extrude_shape', () => {
	it('a lathe from a profile; the points ride the params and survive an Inspector edit', async () => {
		const profile = [[0, 0], [0.4, 0.05], [0.5, 0.5], [0.25, 1], [0.3, 1.2], [0, 1.2]];
		const r = await call('create_lathe', { profile, segments: 32, name: 'Vase' });
		const uuid = r.created[0].uuid;
		const o = live(uuid);
		expect(o.userData.geometryParams).toMatchObject({ gtype: 'Lathe', params: { points: profile, segments: 32 } });
		expect(o.geometry.parameters.points.length).toBe(6);
		const msg = sent.find((m) => m.type === 'geometry');
		expect(msg.params.points).toEqual(profile);
		// the Inspector's row patch keeps the profile
		await call('set_geometry', { updates: [{ uuid, params: { segments: 8 } }] });
		expect(live(uuid).geometry.parameters.points.length).toBe(6);
		expect(live(uuid).geometry.parameters.segments).toBe(8);
		// one call = one undo step: the lathe goes away whole
		history.undo();
		history.undo();
		expect(live(uuid)).toBeUndefined();
	});

	it('refuses a bad profile', async () => {
		expect((await call('create_lathe', { profile: [[0, 0]] })).error).toMatch(/at least 2/);
		expect((await call('create_lathe', { profile: [[-1, 0], [1, 1]] })).error).toMatch(/radius/);
		expect((await call('create_lathe', { profile: [[0, 'a'], [1, 1]] })).error).toMatch(/profile\[0\]/);
		expect(group.children.length).toBe(0);
	});

	it('an extrusion is centred on its depth and cuts its holes; a peer cleans the raw wire', async () => {
		const sign = [[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]];
		const hole = [[-0.2, -0.2], [0.2, -0.2], [0.2, 0.2], [-0.2, 0.2]];
		const r = await call('extrude_shape', { points: sign, holes: [hole], depth: 0.1, bevel: { thickness: 0.01, size: 0.01 } });
		const o = live(r.created[0].uuid);
		const b = bbox(o);
		expect(b.min.z).toBeCloseTo(-0.06, 3);
		expect(b.max.z).toBeCloseTo(0.06, 3);
		expect(o.userData.geometryParams.params).toMatchObject({ depth: 0.1, bevel: true, holes: [hole] });
		const solid = extrudeGeometry({ points: sign, depth: 0.1 });
		const holed = extrudeGeometry({ points: sign, holes: [hole], depth: 0.1 });
		expect(holed.attributes.position.count).toBeGreaterThan(solid.attributes.position.count);
		// a hostile `geometry` message: the builder only ever sees the cleaned set
		applyRemoteGeometry({ uuid: o.uuid, gtype: 'Extrude', params: { points: [[1e9, 0], [0, 'x']], depth: -5 } });
		expect(live(o.uuid).userData.geometryParams.params.depth).toBe(0.001);
		expect(cleanExtrude({ points: [[0, 0], [1, 0]] }).points.length).toBe(4); // under 3 → the default square
		expect(cleanLathe({ points: Array.from({ length: 900 }, (_, i) => [1, i]) }).points.length).toBe(200);
	});

	it('the default Lathe (no points) is still three\'s preset', () => {
		expect(latheGeometry({ segments: 12 }).parameters.points.length).toBe(new THREE.LatheGeometry().parameters.points.length);
	});
});

describe('G3 create_tube', () => {
	it('a tube along a path with per-point radii: the record travels, the object sits at the centre', async () => {
		const path = [[0, 1, 0], [2, 1.5, 0], [4, 1, 1], [6, 1, 3]];
		const r = await call('create_tube', { path, radii: [0.05, 0.1, 0.1, 0.02], name: 'Rail' });
		const o = live(r.created[0].uuid);
		expect(o.name).toBe('Rail');
		expect(o.position.toArray()).toEqual([3, 1.125, 1]);
		expect(o.userData.spline.points.map((p) => p.radius)).toEqual([0.05, 0.1, 0.1, 0.02]);
		expect(sent.map((m) => m.type)).toEqual(['object', 'splineedit']);
		expect(sent[1].spline.points.length).toBe(4);
		// set_geometry on a tube: new radii through the spline path
		const s = await call('set_geometry', { updates: [{ uuid: o.uuid, radius: 0.2 }] });
		expect(s.updated[0].ok).toBe(true);
		expect(live(o.uuid).userData.spline.points.every((p) => p.radius === 0.2)).toBe(true);
		history.undo();
		expect(live(o.uuid).userData.spline.points[1].radius).toBe(0.1);
		history.undo();
		expect(live(o.uuid)).toBeUndefined();
	});

	it('fw-mcp-enhance M5: a ring from a few numbers', () => {
		const e = tubeRecordOf({ ring: { shape: 'ellipse', size: [0.6, 0.5], at: [1, 1.6, 0] }, radius: 0.03 });
		expect(e.error).toBeUndefined();
		expect(e.center).toEqual([1, 1.6, 0]);
		expect(e.record.closed).toBe(true);
		expect(e.record.points.length).toBe(12);
		// on the wall (axis z): every point at z 0, 0.3 wide and 0.25 high from the centre
		expect(e.record.points.every((p) => p.pos[2] === 0)).toBe(true);
		expect(Math.max(...e.record.points.map((p) => p.pos[0]))).toBeCloseTo(0.3, 5);
		expect(Math.max(...e.record.points.map((p) => p.pos[1]))).toBeCloseTo(0.25, 5);
		// flatten cuts the top off as a flat edge, the bottom stays
		const f = tubeRecordOf({ ring: { size: [0.6, 0.5], flatten: 0.2 } });
		expect(Math.max(...f.record.points.map((p) => p.pos[1]))).toBeCloseTo(0.15, 5);
		expect(Math.min(...f.record.points.map((p) => p.pos[1]))).toBeCloseTo(-0.25, 5);
		// flat on the ground (axis y)
		const g = tubeRecordOf({ ring: { shape: 'roundedRect', size: [2, 1], corner: 0.2, axis: 'y' } });
		expect(g.record.points.length).toBe(12);
		expect(g.record.points.every((p) => p.pos[1] === 0)).toBe(true);
		const q = tubeRecordOf({ ring: { shape: 'superellipse', size: 1 } });
		expect(q.record.points.length).toBe(16);
		expect(tubeRecordOf({ ring: { shape: 'star', size: 1 } }).error).toMatch(/ring\.shape/);
		expect(tubeRecordOf({ ring: { size: [1] } }).error).toMatch(/ring\.size/);
		expect(tubeRecordOf({ ring: { size: 1 }, path: [[0, 0, 0], [1, 0, 0]] }).error).toMatch(/not with path/);
	});

	it('M5: samples follow the path length (a 24-point ring is not 12 a span)', () => {
		const ring24 = Array.from({ length: 24 }, (_, i) => [0.27 * Math.cos((i / 24) * Math.PI * 2), 1.6 + 0.24 * Math.sin((i / 24) * Math.PI * 2), 0]);
		const dense = tubeRecordOf({ path: ring24, closed: true, radius: 0.03 });
		expect(dense.record.segmentsPerSpan).toBe(2);
		// a long, sparse path keeps the old smoothness
		expect(tubeRecordOf({ path: [[0, 0, 0], [2, 1, 0], [4, 0, 0]], radius: 0.05 }).record.segmentsPerSpan).toBe(12);
		expect(tubeRecordOf({ path: ring24, closed: true, tubularSegments: 96 }).record.segmentsPerSpan).toBe(4);
		expect(tubeRecordOf({ path: ring24, tubularSegments: 2 }).error).toMatch(/tubularSegments/);
	});

	it('refuses a bad path', () => {
		expect(tubeRecordOf({ path: [[0, 0, 0]] }).error).toMatch(/at least 2/);
		expect(tubeRecordOf({ path: [[0, 0, 0], [1, 1]] }).error).toMatch(/path\[1\]/);
		expect(tubeRecordOf({ path: [[0, 0, 0], [1, 1, 1]], radii: [1] }).error).toMatch(/one positive radius per path point/);
	});
});

/** a unit cube as quads (8 vertices, 6 faces) */
const CUBE = {
	vertices: [[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]],
	faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]]
};

describe('G6 create_mesh', () => {
	it('builds the triangles, stores the quads as faces, sends raw bytes on meshgeo', async () => {
		const r = await call('create_mesh', { ...CUBE, name: 'Crate', position: [0, 0.5, 0] });
		expect(r.created[0]).toMatchObject({ name: 'Crate', triangles: 12, faces: 6 });
		const o = live(r.created[0].uuid);
		expect(o.geometry.attributes.position.count).toBe(36);
		expect(o.geometry.attributes.normal).toBeTruthy();
		expect(sent.map((m) => m.type)).toEqual(['object', 'meshgeo']);
		expect(sent[1].positions).toBeInstanceOf(ArrayBuffer);
		const top = core.applySelect(core.facesOf(readTriangles(o.geometry), [[0, 1], [2, 3], [4, 5], [6, 7], [8, 9], [10, 11]]), core.parseSelect({ normal: 'up' }), (f) => f.centroid).picked;
		expect(top.map((f) => f.index)).toEqual([3]); // wound outward: face 3 (y = +0.5) is the top
		history.undo();
		expect(live(o.uuid)).toBeUndefined();
	});

	it('checks every index and the caps', () => {
		expect(core.meshFromData({ vertices: CUBE.vertices, faces: [[0, 1, 99]] }).error).toMatch(/index 99/);
		expect(core.meshFromData({ vertices: CUBE.vertices, faces: [[0, 1, 1]] }).error).toMatch(/repeated/);
		expect(core.meshFromData({ vertices: CUBE.vertices, faces: [[0, 1]] }).error).toMatch(/3-32/);
		expect(core.meshFromData({ vertices: [[0, 0, 0], [1, 0, 0], [0, 1, NaN]], faces: [[0, 1, 2]] }).error).toMatch(/vertices\[2\]/);
		expect(core.meshFromData({ vertices: CUBE.vertices, faces: CUBE.faces, uvs: [[0, 0]] }).error).toMatch(/one \[u, v\] per vertex/);
		const big = Array.from({ length: core.MESH_MAX_VERTICES + 1 }, () => [0, 0, 0]);
		expect(core.meshFromData({ vertices: big, faces: [[0, 1, 2]] }).error).toMatch(/at most/);
		const ok = core.meshFromData({ ...CUBE, uvs: CUBE.vertices.map(() => [0.5, 0.5]) });
		expect(ok.partition.map((f) => f.length)).toEqual([2, 2, 2, 2, 2, 2]);
		expect(ok.uvs.length).toBe(36 * 2);
	});
});

describe('G5 edit_mesh', () => {
	it('previews faces / vertices with no ops, and changes nothing', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1), 'Crate');
		const p = await call('edit_mesh', { object: box.uuid, ops: [] });
		expect(p.faceCount).toBe(6);
		expect(p.vertexCount).toBe(8);
		const s = await call('edit_mesh', { object: box.uuid, select: { normal: 'up', angle: 60 } });
		expect(s.selected.faces.items.map((f) => f.normal)).toEqual([[0, 1, 0]]);
		expect(s.selected.vertices.count).toBe(4); // a corner's averaged normal is 54.7° off up
		expect(sent.length).toBe(0);
		expect(get(history.undoStack).length).toBe(0);
	});

	it('extrude, inset, extrude: each op goes on with what the last one left selected; one undo', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1), 'Tower');
		const r = await call('edit_mesh', { object: box.uuid, select: { normal: 'up' }, ops: [{ op: 'extrude', distance: 0.5 }, { op: 'inset', amount: 0.3 }, { op: 'extrude', distance: 0.25 }] });
		// the second extrude raises the inset's INNER face only, not the ring around it (5 up-facing faces)
		expect(r.updated[0]).toMatchObject({ ok: true, ops: [{ op: 'extrude', faces: 1 }, { op: 'inset', faces: 1 }, { op: 'extrude', faces: 1 }] });
		expect(bbox(live(box.uuid)).max.y).toBeCloseTo(1.25, 4);
		expect(sent.filter((m) => m.type === 'meshgeo').length).toBe(3);
		expect(live(box.uuid).userData.faceEdited).toBe(true);
		expect(get(history.undoStack).length).toBe(1);
		history.undo();
		expect(bbox(live(box.uuid)).max.y).toBeCloseTo(0.5, 4);
	});

	it('an op with its own select reads the mesh again', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		const r = await call('edit_mesh', { object: box.uuid, select: { normal: 'up' }, ops: [{ op: 'inset', amount: 0.3 }, { op: 'move', distance: 0.2, select: { normal: 'up' } }] });
		expect(r.updated[0].ops).toEqual([{ op: 'inset', faces: 1 }, { op: 'move', faces: 5 }]);
		expect(bbox(live(box.uuid)).max.y).toBeCloseTo(0.7, 4);
	});

	it('bevel / subdivide / delete / flip on faces; closed selections refuse to extrude', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		const tris0 = readTriangles(box.geometry).length;
		const sub = await call('edit_mesh', { object: box.uuid, select: { normal: '+x' }, ops: [{ op: 'subdivide' }] });
		expect(sub.updated[0].triangles).toBe(tris0 + 6);
		const bev = await call('edit_mesh', { object: box.uuid, select: { normal: 'up' }, ops: [{ op: 'bevel', width: 0.1 }] });
		expect(bev.updated[0].ok).toBe(true);
		const closed = prim(new THREE.BoxGeometry());
		const all = await call('edit_mesh', { object: closed.uuid, select: { all: true }, ops: [{ op: 'extrude', distance: 1 }] });
		expect(all.error).toMatch(/CLOSED/);
		const del = await call('edit_mesh', { object: box.uuid, select: { normal: 'down' }, ops: [{ op: 'delete' }] });
		expect(del.updated[0].ok).toBe(true);
		expect(core.facesOf(readTriangles(live(box.uuid).geometry), [[0]]).length).toBe(1);
	});

	it('vertex ops: move a box selection, weld two corners, smooth', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		const top = { mode: 'vertices', box: { min: [-1, 0.4, -1], max: [1, 1, 1] } };
		const m = await call('edit_mesh', { object: box.uuid, select: top, ops: [{ op: 'move', offset: [0, 0.5, 0] }] });
		expect(m.updated[0].ops[0]).toEqual({ op: 'move', vertices: 4 });
		expect(bbox(live(box.uuid)).max.y).toBeCloseTo(1, 4);
		expect(bbox(live(box.uuid)).min.y).toBeCloseTo(-0.5, 4);
		const w = await call('edit_mesh', { object: box.uuid, select: { mode: 'vertices', box: { min: [0.4, 0.9, -1], max: [1, 1.1, 1] } }, ops: [{ op: 'weld' }] });
		expect(w.updated[0].ok).toBe(true);
		expect(core.verticesOf(readTriangles(live(box.uuid).geometry)).length).toBe(7);
		const one = await call('edit_mesh', { object: box.uuid, select: { mode: 'vertices', indices: [0] }, ops: [{ op: 'weld' }] });
		expect(one.error).toMatch(/at least 2/);
	});

	it('says what is wrong: an op of the other mode, an index that does not exist, no selection', async () => {
		const box = prim(new THREE.BoxGeometry());
		expect((await call('edit_mesh', { object: box.uuid, select: { mode: 'faces', all: true }, ops: [{ op: 'weld' }] })).error).toMatch(/not a faces op/);
		expect((await call('edit_mesh', { object: box.uuid, select: { indices: [42] }, ops: [{ op: 'extrude' }] })).error).toMatch(/42 do not exist/);
		expect((await call('edit_mesh', { object: box.uuid, ops: [{ op: 'extrude' }] })).error).toMatch(/no selection/);
		expect((await call('edit_mesh', { object: box.uuid, select: {} })).error).toMatch(/give indices, normal, box, slot, part or all/);
		expect((await call('edit_mesh', { object: 'nope', ops: [] })).error).toMatch(/no object/);
		// 107: a second op failing takes the first back too (all or nothing) and says where it stopped
		const trisBefore = readTriangles(live(box.uuid).geometry).length;
		const half = await call('edit_mesh', { object: box.uuid, select: { normal: 'up' }, ops: [{ op: 'extrude', distance: 0.2 }, { op: 'connect', select: { mode: 'vertices', all: true } }] });
		expect(half.updated).toBeUndefined();
		expect(half).toMatchObject({ rolledBack: true });
		expect(half.error).toMatch(/ops\[1\]/);
		expect(half.note).toMatch(/taken back \(extrude\)/);
		expect(readTriangles(live(box.uuid).geometry).length).toBe(trisBefore);
		// 107: an op with no select of its own goes on with the previous op's selection, top-level select or not
		const chain = await call('edit_mesh', { object: box.uuid, ops: [{ op: 'extrude', select: { normal: 'up' }, distance: 0.2 }, { op: 'inset', amount: 0.3 }, { op: 'extrude', distance: 0.2 }] });
		expect(chain.updated[0]).toMatchObject({ ok: true, ops: [{ op: 'extrude' }, { op: 'inset', on: 'previous' }, { op: 'extrude', on: 'previous' }] });
	});
});

describe('meshSelectCore', () => {
	it('directions, boxes and angles', () => {
		expect(core.directionOf('UP')).toEqual([0, 1, 0]);
		expect(core.directionOf([0, 2, 0])).toEqual([0, 1, 0]);
		expect(core.directionOf([0, 0, 0])).toBeNull();
		expect(core.parseSelect({ angle: 200, all: true }).error).toMatch(/angle/);
		expect(core.parseSelect({ indices: [-1] }).error).toMatch(/whole numbers/);
		expect(core.parseSelect({ box: { min: [0, 0] } }).error).toMatch(/box/);
		// 110-defects (1): an unknown mode is refused, naming the modes (it ran as faces)
		expect(core.parseSelect({ mode: 'edges', all: true }).error).toMatch(/^select\.mode: "faces" or "vertices"/); // 110-int: the 110-arrange wording (same refusal)
		expect(core.parseSelect({ mode: 'vertices', all: true }).all).toBe(true);
		const tris = readTriangles(new THREE.BoxGeometry(1, 1, 1));
		const faces = core.facesOf(tris, tris.map((_, i) => [i]));
		// 90° takes the top and its four side neighbours' half-planes? no: sides are exactly 90° off, cos 0
		expect(core.applySelect(faces, core.parseSelect({ normal: 'up', angle: 89 }), (f) => f.centroid).picked.length).toBe(2);
		expect(core.applySelect(faces, core.parseSelect({ normal: 'up', angle: 90 }), (f) => f.centroid).picked.length).toBe(10);
	});
});

describe('mcp-shapes: create_shape in a group, colours at creation, many in one call', () => {
	/** the agent's repro: a group at [-0.9, 0, 0.9] turned -90 degrees */
	function turnedGroup() {
		const g = new THREE.Group();
		g.name = 'Fox';
		g.position.set(-0.9, 0, 0.9);
		g.rotation.set(0, -Math.PI / 2, 0);
		group.add(g);
		group.updateMatrixWorld(true);
		return g;
	}
	const worldOf = (o) => {
		group.updateMatrixWorld(true);
		return new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
	};

	it('a mesh with parentUuid and no position sits at the group origin, LOCAL identity, and turns with the group', async () => {
		const g = turnedGroup();
		const r = await call('create_mesh', { ...CUBE, parentUuid: g.uuid });
		const o = live(r.created[0].uuid);
		expect(o.parent).toBe(g);
		expect(o.position.toArray()).toEqual([0, 0, 0]);
		expect(o.rotation.y).toBe(0);
		expect(worldOf(o).x).toBeCloseTo(-0.9, 6);
		expect(worldOf(o).z).toBeCloseTo(0.9, 6);
		// vertices are local too: the +x face (0.5) points along the group's local +x = world +z
		const off = await call('create_mesh', { ...CUBE, parentUuid: g.uuid, position: [1, 0, 0] });
		const p = live(off.created[0].uuid);
		expect(p.position.toArray()).toEqual([1, 0, 0]);
		expect(worldOf(p).z).toBeCloseTo(1.9, 6);
		g.rotation.y = 0;
		expect(worldOf(p).x).toBeCloseTo(0.1, 6);
		// the move after nesting is sent (peers attach keeping the world pose, then take the local pose)
		expect(sent.some((m) => m.type === 'move' && m.uuid === p.uuid && m.pos[0] === 1)).toBe(true);
	});

	it('a tube with parentUuid reads its path in the group space', async () => {
		const g = turnedGroup();
		const r = await call('create_tube', { path: [[0, 0, 0], [0, 2, 0]], parentUuid: g.uuid });
		const o = live(r.created[0].uuid);
		expect(o.parent).toBe(g);
		expect(o.position.toArray()).toEqual([0, 1, 0]);
		expect(worldOf(o).x).toBeCloseTo(-0.9, 6);
	});

	it('diorama2: a parentUuid that names nothing is an ERROR and nothing is made (it used to land at the root)', async () => {
		const before = group.children.length;
		const r = await call('create_mesh', { ...CUBE, parentUuid: 'nope' });
		expect(r.error).toMatch(/parentUuid: no object .*has that uuid or name/);
		expect(group.children.length).toBe(before);
		const t = await call('create_tube', { path: [[0, 0, 0], [0, 2, 0]], parentUuid: 'nope' });
		expect(t.error).toMatch(/parentUuid/);
		const b = await call('create_shapes', { shapes: [{ action: 'mesh', mesh: { ...CUBE } }, { action: 'mesh', mesh: { ...CUBE, parentUuid: 'nope' } }] });
		expect(b.error).toMatch(/shapes\[1\].*parentUuid/);
		expect(group.children.length).toBe(before);
	});

	it('diorama2: a plain Object3D (a group an older autosave restored) is a parent; a light is not', async () => {
		const holder = new THREE.Object3D();
		holder.name = 'fox_head';
		holder.position.set(2, 0, 0);
		group.add(holder);
		const r = await call('create_mesh', { ...CUBE, parentUuid: holder.uuid, name: 'eye_l' });
		expect(r.created[0].warnings).toBeUndefined();
		expect(live(r.created[0].uuid).parent).toBe(holder);
		const light = new THREE.PointLight();
		group.add(light);
		const l = await call('create_mesh', { ...CUBE, parentUuid: light.uuid });
		expect(l.error).toMatch(/is a light/);
	});

	it('diorama2: colors with no color = a WHITE material (a palette pastel used to tint the vertex colours)', async () => {
		const colors = CUBE.vertices.map(() => [1, 0, 0]);
		const r = await call('create_mesh', { ...CUBE, colors });
		expect(live(r.created[0].uuid).material.color.getHexString()).toBe('ffffff');
		const own = await call('create_mesh', { ...CUBE, colors, color: '#336699' });
		expect(live(own.created[0].uuid).material.color.getHexString()).toBe('336699');
		const plain = await call('create_mesh', { ...CUBE });
		expect(live(plain.created[0].uuid).material.color.getHexString()).not.toBe('ffffff');
	});

	it('diorama2: colors are sRGB by default, hex strings per vertex, colorSpace "linear" passes numbers through', async () => {
		const half = CUBE.vertices.map(() => [0.5, 0.5, 0.5]);
		const srgb = await call('create_mesh', { ...CUBE, colors: half });
		const c = live(srgb.created[0].uuid).geometry.attributes.color;
		expect(c.getX(0)).toBeCloseTo(core.srgbToLinear(0.5), 5); // 0.214, not 0.5 (washed out)
		const lin = await call('create_mesh', { ...CUBE, colors: half, colorSpace: 'linear' });
		expect(live(lin.created[0].uuid).geometry.attributes.color.getX(0)).toBeCloseTo(0.5, 5);
		const hex = await call('create_mesh', { ...CUBE, colors: CUBE.vertices.map(() => '#ff8000') });
		const h = live(hex.created[0].uuid).geometry.attributes.color;
		expect([h.getX(0), h.getY(0), h.getZ(0)].map((n) => Math.round(n * 1000) / 1000)).toEqual([1, Math.round(core.srgbToLinear(128 / 255) * 1000) / 1000, 0]);
		expect((await call('create_mesh', { ...CUBE, colors: half, colorSpace: 'cmyk' })).error).toMatch(/colorSpace/);
	});

	it('diorama2: a rejected colors / vertices / uvs list says how many entries arrived and the first bad index', async () => {
		const short = await call('create_mesh', { ...CUBE, colors: [[1, 0, 0]] });
		expect(short.error).toMatch(/1 entry arrived, the mesh has 8 vertices/);
		const bad = CUBE.vertices.map(() => [1, 0, 0]);
		bad[5] = [2, 0, 0];
		bad[6] = 'blue';
		expect((await call('create_mesh', { ...CUBE, colors: bad })).error).toMatch(/^colors\[5\] \(the first bad one of 8 entries\).*got \[2,0,0\]/);
		const verts = CUBE.vertices.slice();
		verts[3] = [0, 'x', 0];
		expect((await call('create_mesh', { ...CUBE, vertices: verts })).error).toMatch(/^vertices\[3\] \(the first bad one of 8 entries\)/);
		expect((await call('create_mesh', { ...CUBE, uvs: [[0, 0], [1, 0]] })).error).toMatch(/uvs: 2 entries arrived, the mesh has 8 vertices/);
	});

	it('diorama2: update_mesh patch takes sRGB / hex colours the same way', async () => {
		const r = await call('create_mesh', { ...CUBE, colors: CUBE.vertices.map(() => '#ffffff') });
		const uuid = r.created[0].uuid;
		const p = await call('update_mesh', { uuid, mode: 'patch', offset: 0, vertices: [CUBE.vertices[0]], colors: [[0.5, 0.5, 0.5]] });
		expect(p.updated[0].ok).toBe(true);
		expect(live(uuid).geometry.attributes.color.getX(0)).toBeCloseTo(core.srgbToLinear(0.5), 5);
	});

	it('colors = per-vertex colours on the meshgeo (raw bytes), vertexColors on; flatShading at creation', async () => {
		const colors = CUBE.vertices.map((v) => [v[0] + 0.5, v[1] + 0.5, v[2] + 0.5]);
		const r = await call('create_mesh', { ...CUBE, colors, flatShading: true });
		expect(r.created[0].vertexColors).toBe(true);
		const o = live(r.created[0].uuid);
		expect(o.material.vertexColors).toBe(true);
		expect(o.material.flatShading).toBe(true);
		const c = o.geometry.attributes.color;
		expect(c.count).toBe(36);
		// face 0 = [0, 3, 2, 1] fanned → first corner is vertex 0 = (-0.5,-0.5,-0.5) → black
		expect([c.getX(0), c.getY(0), c.getZ(0)]).toEqual([0, 0, 0]);
		const geo = sent.find((m) => m.type === 'meshgeo');
		expect(geo.colors).toBeInstanceOf(ArrayBuffer);
		expect(new Float32Array(geo.colors).length).toBe(108);
	});

	it('vertex colours stay through an edit (they ride the kernel op since K-attr) and come back on undo', async () => {
		const colors = CUBE.vertices.map(() => [1, 0, 0]);
		const r = await call('create_mesh', { ...CUBE, colors });
		const uuid = r.created[0].uuid;
		const ex = await call('edit_mesh', { object: uuid, select: { normal: 'up' }, ops: [{ op: 'extrude', distance: 0.5 }] });
		expect(ex.updated[0].ok).toBe(true);
		const c = live(uuid).geometry.attributes.color;
		expect(c.count).toBe(live(uuid).geometry.attributes.position.count);
		// fw-mesh-kernel 1b (DESIGN K-attr): vertex colour rides the kernel op, so the extrude keeps red (it used to
		// reset to white when the count changed); every new corner takes its vertex's colour
		expect([c.getX(0), c.getY(0), c.getZ(0)]).toEqual([1, 0, 0]);
		for (let i = 0; i < c.count; i++) expect(c.getY(i), `corner ${i} green`).toBe(0);
		history.undo();
		const back = live(uuid).geometry.attributes.color;
		expect([back.getX(0), back.getY(0), back.getZ(0)]).toEqual([1, 0, 0]);
	});

	it('materials + faceMaterials = a material array and geometry groups that cover every triangle', async () => {
		const r = await call('create_mesh', { ...CUBE, materials: [{ color: '#ff0000' }, { color: '#00ff00', roughness: 0.2, metalness: 1 }], faceMaterials: [0, 0, 1, 1, 0, 1] });
		expect(r.created[0].materials).toBe(2);
		const o = live(r.created[0].uuid);
		expect(Array.isArray(o.material)).toBe(true);
		expect(o.material[1].metalness).toBe(1);
		const groups = o.geometry.groups;
		expect(groups.reduce((n, g) => n + g.count, 0)).toBe(36);
		expect(groups.map((g) => g.materialIndex)).toEqual([0, 1, 0, 1]);
		expect(sent.find((m) => m.type === 'meshgeo').groups).toHaveLength(4);
	});

	it('colour errors name the index', async () => {
		expect((await call('create_mesh', { ...CUBE, colors: CUBE.vertices.map((_, i) => (i === 5 ? [2, 0, 0] : [1, 1, 1])) })).error).toMatch(/colors\[5\]/);
		expect((await call('create_mesh', { ...CUBE, faceMaterials: [0, 0, 0, 0, 0, 0] })).error).toMatch(/give materials too/);
		expect((await call('create_mesh', { ...CUBE, materials: [{}], faceMaterials: [0, 0, 3, 0, 0, 0] })).error).toMatch(/faceMaterials\[2\]/);
		expect((await call('create_mesh', { ...CUBE, materials: [{ color: 'nope!' }] })).error).toMatch(/materials\[0\]\.color/);
		expect((await call('create_mesh', { ...CUBE, materials: [{ shine: 1 }] })).error).toMatch(/not a material field/);
	});

	it('create_shapes: several shapes, uuids in order, ONE undo step takes them all back', async () => {
		const g = turnedGroup();
		const before = get(history.undoStack).length;
		const r = await call('create_shapes', {
			shapes: [
				{ action: 'mesh', mesh: { ...CUBE, name: 'Body', parentUuid: g.uuid } },
				{ action: 'lathe', lathe: { profile: [[0, 0], [0.3, 0.5], [0, 1]], name: 'Vase' } },
				{ action: 'tube', path: [[0, 0, 0], [1, 1, 1]], name: 'Rail' }
			]
		});
		expect(r.uuids).toHaveLength(3);
		expect(r.created.map((c) => [c.index, c.action, c.name])).toEqual([[0, 'mesh', 'Body'], [1, 'lathe', 'Vase'], [2, 'tube', 'Rail']]);
		expect(live(r.uuids[0]).parent).toBe(g);
		expect(get(history.undoStack).length).toBe(before + 1);
		history.undo();
		expect(r.uuids.map(live)).toEqual([undefined, undefined, undefined]);
		expect(summarizeToolCall('create_shapes', {}, r)).toBe('made 3 shapes (Body, Vase +1)');
	});

	it('castShadow / receiveShadow at creation: the Inspector flag path (objectParameters), undone with the shape', async () => {
		const r = await call('create_mesh', { ...CUBE, castShadow: false, receiveShadow: false });
		const o = live(r.created[0].uuid);
		expect([o.castShadow, o.receiveShadow, o.userData.shadow]).toEqual([false, false, false]);
		expect(sent.filter((m) => m.type === 'objectParameters').map((m) => m.parameter)).toEqual(['castShadow', 'receiveShadow']);
		expect((await call('create_tube', { path: [[0, 0, 0], [1, 0, 0]], receiveShadow: 'yes' })).created[0].warnings).toEqual(['receiveShadow: true or false']);
	});

	it('create_shapes checks every entry first: one wrong entry names its index and nothing is made', async () => {
		const count = group.children.length;
		const r = await call('create_shapes', { shapes: [{ action: 'mesh', mesh: CUBE }, { action: 'mesh', mesh: { vertices: CUBE.vertices, faces: [[0, 1, 99]] } }] });
		expect(r.error).toMatch(/^nothing was made — shapes\[1\] \(mesh\): faces\[0\]: index 99/);
		expect(group.children.length).toBe(count);
		expect((await call('create_shapes', { shapes: [{ action: 'cone' }] })).error).toMatch(/shapes\[0\]: action/);
	});
});

describe('85b G9 subdivide + G6b update_mesh', () => {
	it('subdivide: 1 smooths the cube (24 quads, rounded), ONE undo removes it; the cap is checked first', async () => {
		const r = await call('create_mesh', { ...CUBE, subdivide: 1 });
		expect(r.created[0]).toMatchObject({ faces: 24, triangles: 48, subdivided: 1 });
		const o = live(r.created[0].uuid);
		const p = o.geometry.attributes.position;
		let far = 0;
		for (let i = 0; i < p.count; i++) far = Math.max(far, Math.hypot(p.getX(i), p.getY(i), p.getZ(i)));
		expect(far).toBeLessThan(Math.hypot(0.5, 0.5, 0.5) - 0.05);
		expect(get(history.undoStack).length).toBe(1);
		history.undo();
		expect(live(o.uuid)).toBeUndefined();
		expect((await call('create_mesh', { ...CUBE, subdivide: 3 })).error).toMatch(/subdivide: 1 or 2/);
		const big = { vertices: Array.from({ length: 4 * 1500 }, (_, i) => [i % 500, 0, Math.floor(i / 500)]), faces: Array.from({ length: 1500 }, (_, i) => [4 * i, 4 * i + 1, 4 * i + 2, 4 * i + 3]) };
		expect((await call('create_mesh', { ...big, subdivide: 2 })).error).toMatch(/caps are/);
	});
	it('create_shapes checks a subdivide entry the same way', async () => {
		const r = await call('create_shapes', { shapes: [{ action: 'mesh', mesh: { ...CUBE, subdivide: 4 } }] });
		expect(r.error).toMatch(/shapes\[0\].*subdivide/);
	});
	it('update_mesh patch moves vertices from offset as ONE undo step; replace sends a new mesh; refuses a primitive', async () => {
		const r = await call('create_mesh', { ...CUBE, name: 'Block' });
		const uuid = r.created[0].uuid;
		sent = [];
		history.undoStack.set([]);
		const up = await call('update_mesh', { uuid, mode: 'patch', offset: 2, vertices: [[0.5, 1.5, -0.5], [-0.5, 1.5, -0.5]] });
		expect(up.updated[0]).toMatchObject({ ok: true, mode: 'patch', triangles: 12 });
		const o = live(uuid);
		o.geometry.computeBoundingBox();
		expect(o.geometry.boundingBox.max.y).toBeCloseTo(1.5);
		expect(sent.map((m) => m.type)).toContain('meshgeo');
		expect(get(history.undoStack).length).toBe(1);
		history.undo();
		live(uuid).geometry.computeBoundingBox();
		expect(live(uuid).geometry.boundingBox.max.y).toBeCloseTo(0.5);
		const tri = await call('update_mesh', { uuid, mode: 'replace', vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]] });
		expect(tri.updated[0].triangles).toBe(1);
		expect((await call('update_mesh', { uuid, mode: 'patch', offset: 2, vertices: [[0, 0, 0], [1, 1, 1]] })).error).toMatch(/run past/);
		const box = prim(new THREE.BoxGeometry());
		expect((await call('update_mesh', { uuid: box.uuid, vertices: CUBE.vertices, faces: CUBE.faces })).error).toMatch(/set_geometry/);
		expect((await call('update_mesh', { uuid: 'nope', vertices: [] })).error).toMatch(/no object/);
		expect(summarizeToolCall('update_mesh', { uuid }, tri)).toBeTruthy();
	});
	it('a patch on a mesh this tab did not make asks for replace', async () => {
		const m = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3)), new THREE.MeshStandardMaterial());
		group.add(m);
		expect((await call('update_mesh', { uuid: m.uuid, mode: 'patch', vertices: [[0, 0, 1]] })).error).toMatch(/send mode "replace"/);
		const ok = await call('update_mesh', { uuid: m.uuid, vertices: CUBE.vertices, faces: CUBE.faces, subdivide: 1 });
		expect(ok.updated[0]).toMatchObject({ ok: true, subdivided: 1, triangles: 48 });
	});
});

describe('diorama2 duplicate (edit_shape duplicate)', () => {
	/** world-space face normal of triangle t of a mesh */
	const normalOf = (m, t) => {
		m.updateWorldMatrix(true, false);
		const tris = readTriangles(m.geometry);
		const [a, b, c] = tris[t].map((v) => v.clone().applyMatrix4(m.matrixWorld));
		return new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
	};

	it('count + offset: copies in a row, one `duplicate` message each, ONE undo removes them all', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1), 'Post');
		const r = await call('duplicate', { uuid: box.uuid, count: 3, offset: [2, 0, 0] });
		expect(r.created.map((c) => c.position[0])).toEqual([2, 4, 6]);
		expect(sent.filter((m) => m.type === 'duplicate').length).toBe(3);
		expect(group.children.length).toBe(4);
		expect(live(r.created[0].uuid).geometry).toBe(box.geometry); // nothing resent: the copy shares the source's data
		await history.undo();
		expect(group.children.length).toBe(1);
	});

	it('mirror x in a group: the copy lands across the centre line, re-wound so its faces point the mirrored way', async () => {
		const body = new THREE.Group();
		group.add(body);
		const r0 = await call('create_mesh', { name: 'Ear', vertices: [[0.5, 0, 0], [1, 0, 0], [0.6, 1, 0.3]], faces: [[0, 1, 2]], parentUuid: body.uuid, position: [1, 0.5, 0], rotation: [0, 0.4, 0.2] });
		const ear = live(r0.created[0].uuid);
		const n0 = normalOf(ear, 0);
		const p0 = ear.getWorldPosition(new THREE.Vector3());
		sent = [];
		const r = await call('duplicate', { uuid: ear.uuid, mirror: 'x' });
		expect(r.mirror).toBe('x');
		expect(r.rewound).toBe(1);
		const twin = live(r.created[0].uuid);
		expect(twin.parent).toBe(body);
		expect(twin.scale.x).toBeGreaterThan(0); // a proper rotation and a positive scale: the mirror is in the triangles
		const p1 = twin.getWorldPosition(new THREE.Vector3());
		expect(p1.x).toBeCloseTo(-p0.x, 5);
		expect(p1.y).toBeCloseTo(p0.y, 5);
		const n1 = normalOf(twin, 0);
		expect(n1.x).toBeCloseTo(-n0.x, 5);
		expect(n1.y).toBeCloseTo(n0.y, 5);
		expect(n1.z).toBeCloseTo(n0.z, 5);
		// every world corner of the copy is a corner of the source with x negated
		ear.updateWorldMatrix(true, false);
		twin.updateWorldMatrix(true, false);
		const corners = (m) => readTriangles(m.geometry)[0].map((v) => v.clone().applyMatrix4(m.matrixWorld));
		const src = corners(ear).map((v) => [-v.x, v.y, v.z].map((n) => n.toFixed(4)).join());
		for (const v of corners(twin)) expect(src).toContain([v.x, v.y, v.z].map((n) => n.toFixed(4)).join());
		expect(sent.some((m) => m.type === 'meshgeo' && m.uuid === twin.uuid)).toBe(true);
		expect(ear.geometry.attributes.position.count).toBe(3); // the source is untouched
		await history.undo();
		expect(live(twin.uuid)).toBeUndefined();
	});

	it('a Box (and an even-segment cylinder) is its own mirror image: the copy keeps its editable params', async () => {
		const box = prim(new THREE.BoxGeometry(1, 2, 3), 'Crate');
		box.position.set(2, 0, 0);
		const r = await call('duplicate', { uuid: box.uuid, mirror: 'x' });
		expect(r.symmetric).toBe(1);
		const twin = live(r.created[0].uuid);
		expect(twin.geometry.type).toBe('BoxGeometry');
		expect(twin.position.x).toBeCloseTo(-2);
		const { mirrorSymmetric } = await import('../../src/lib/ai/geometryTools.js');
		expect(mirrorSymmetric(new THREE.CylinderGeometry(1, 1, 2, 16), 0)).toBe(true);
		expect(mirrorSymmetric(new THREE.CylinderGeometry(1, 1, 2, 7), 2)).toBe(false);
		expect(mirrorSymmetric(new THREE.ConeGeometry(1, 2, 8), 1)).toBe(false);
	});

	it('refuses what it cannot copy, and a missing parent, before making anything', async () => {
		const box = prim(new THREE.BoxGeometry(), 'B');
		expect((await call('duplicate', { uuid: 'nope' })).error).toMatch(/uuid/);
		expect((await call('duplicate', { uuid: box.uuid, count: 51 })).error).toMatch(/scatter/);
		expect((await call('duplicate', { uuid: box.uuid, mirror: 'w' })).error).toMatch(/mirror/);
		expect((await call('duplicate', { uuid: box.uuid, parentUuid: 'gone' })).error).toMatch(/nothing was made/);
		expect(group.children.length).toBe(1);
	});
});

// 1.92 int: #830's shear and 110-mesh-words' transform share `along` / `pivot` in ONE op schema (a duplicate key
// had let shear's along [x, y, z] hide transform's along "normals")
describe('edit_mesh op schema (1.92 union)', () => {
	it('along takes "normals" (transform) and x | y | z (shear)', async () => {
		const { GEOMETRY_AI_TOOLS } = await import('../../src/lib/ai/geometryTools.js');
		const t = GEOMETRY_AI_TOOLS.find((x) => x.function.name === 'edit_mesh');
		const op = /** @type {any} */ (t).function.parameters.properties.ops.items.properties;
		expect(op.along.enum).toEqual(['normals', 'x', 'y', 'z']);
		expect(op.axis.enum).toEqual(['x', 'y', 'z']);
	});
});
