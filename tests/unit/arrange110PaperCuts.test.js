// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 row 13 (lane 110-arrange): the edit_mesh paper cuts (a) an unknown select.mode is refused and (e) inset
// {distance} is metres, on the 85 handler fixture (a real objectsGroup, the real history, a recording peer).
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

describe('110 row 13a edit_mesh select.mode', () => {
	it('an unknown mode is refused and changes nothing', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		const before = readTriangles(box.geometry).length;
		// 110-int: on the union "edges" is a mode too (110-mesh-words), so the unknown one here is "loops"
		const r = await call('edit_mesh', { object: box.uuid, select: { mode: 'loops', normal: 'up' }, ops: [{ op: 'extrude', distance: 0.5 }] });
		expect(r.error).toMatch(/select\.mode: "faces" \(the default\), "vertices" or "edges"/);
		expect(readTriangles(live(box.uuid).geometry).length).toBe(before);
		expect(sent.length).toBe(0);
		const op = await call('edit_mesh', { object: box.uuid, ops: [{ op: 'extrude', distance: 0.5, select: { mode: 'polygon', all: true } }] });
		expect(op.error).toMatch(/select\.mode/);
		// a mode it knows still works
		const ok = await call('edit_mesh', { object: box.uuid, select: { mode: 'faces', normal: 'up' }, ops: [{ op: 'extrude', distance: 0.5 }] });
		expect(ok.error).toBeUndefined();
	});
});

describe('110 row 13e edit_mesh inset {distance} in metres', () => {
	it('a 2 m top inset by 0.25 m leaves a 1.5 m inner face; amount stays a fraction', async () => {
		const box = prim(new THREE.BoxGeometry(2, 1, 2));
		const r = await call('edit_mesh', { object: box.uuid, select: { normal: 'up' }, ops: [{ op: 'inset', distance: 0.25 }, { op: 'move', distance: 0.1 }] });
		expect(r.error).toBeUndefined();
		// the inset's inner face is what the next op moves: its x span is the inner face's width
		const pos = live(box.uuid).geometry.attributes.position;
		const xs = [];
		for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0.55) xs.push(pos.getX(i));
		expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(1.5, 2);
		const f = prim(new THREE.BoxGeometry(2, 1, 2));
		await call('edit_mesh', { object: f.uuid, select: { normal: 'up' }, ops: [{ op: 'inset', amount: 0.25 }, { op: 'move', distance: 0.1 }] });
		const p2 = live(f.uuid).geometry.attributes.position;
		const x2 = [];
		for (let i = 0; i < p2.count; i++) if (p2.getY(i) > 0.55) x2.push(p2.getX(i));
		expect(Math.max(...x2) - Math.min(...x2)).toBeCloseTo(1.5, 2); // a 0.25 fraction of a 1 m half-width is 0.25 m too
		const bad = await call('edit_mesh', { object: f.uuid, select: { normal: 'up' }, ops: [{ op: 'inset', distance: -1 }] });
		expect(bad.error ?? JSON.stringify(bad)).toMatch(/metres/);
	});
	it('distance is metres on a face of any size (a 4 m face, 0.25 m in)', async () => {
		const box = prim(new THREE.BoxGeometry(4, 1, 4));
		await call('edit_mesh', { object: box.uuid, select: { normal: 'up' }, ops: [{ op: 'inset', distance: 0.25 }, { op: 'move', distance: 0.1 }] });
		const pos = live(box.uuid).geometry.attributes.position;
		const xs = [];
		for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0.55) xs.push(pos.getX(i));
		// the border travels 0.25 m square to each edge, whatever the face's size
		expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(3.5, 2);
	});
});

describe('110 row 13b rotation in radians, or rotationDeg', () => {
	it('a number past a full turn is refused with the way out; rotationDeg is degrees', async () => {
		const { radiansOf, shapePose } = await import('../../src/lib/ai/shapeBatchCore.js');
		expect(radiansOf({ rotation: [0, 90, 0] }).error).toMatch(/degrees\? use rotationDeg/);
		expect(radiansOf({ rotation: [0, -7, 0] }).error).toMatch(/rotationDeg/);
		expect(radiansOf({ rotation: [0, 6.28, 0] }).spec.rotation).toEqual([0, 6.28, 0]);
		const r = radiansOf({ rotationDeg: [0, 90, 0], name: 'x' }).spec;
		expect(r.rotation[1]).toBeCloseTo(Math.PI / 2, 9);
		expect(r.rotationDeg).toBeUndefined();
		expect(radiansOf({ rotation: [0, 1, 0], rotationDeg: [0, 1, 0] }).error).toMatch(/not both/);
		expect(radiansOf({ rotationDeg: [1, 2] }).error).toMatch(/rotationDeg/);
		expect(shapePose({ rotation: [0, 180, 0] }, false).error).toMatch(/rotationDeg/);
		expect(shapePose({ rotationDeg: [0, 180, 0] }, false).rotation[1]).toBeCloseTo(Math.PI, 9);
	});
	it('a geometry create with degrees in rotation makes nothing', async () => {
		const n = group.children.length;
		const r = await call('create_mesh', { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]], rotation: [0, 45, 0] });
		expect(r.error).toMatch(/rotationDeg/);
		expect(group.children.length).toBe(n);
		const ok = await call('create_mesh', { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]], rotationDeg: [0, 45, 0] });
		expect(ok.error).toBeUndefined();
		expect(live(ok.created[0].uuid).rotation.y).toBeCloseTo(Math.PI / 4, 6);
	});
});

describe('110 live array: duplicate {array}', () => {
	it('sets a live array on the object in one undo step, edits it, removes it', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1), 'Post');
		const n = group.children.length;
		const r = await call('duplicate', { uuid: box.uuid, array: { shape: 'circle', count: 8, radius: 4 } });
		expect(r.error).toBeUndefined();
		expect(r.array.mode).toBe('circle');
		expect(r.array.count).toBe(8);
		expect(r.summary).toBe('8 in a circle');
		expect(r.changed.copiesDrawn).toBe(7);
		expect(group.children.length).toBe(n); // drawn copies, no new objects
		expect(sent.some((m) => m.type === 'objectParameters' && m.parameter === 'array' && m.array.count === 8)).toBe(true);
		expect(live(box.uuid).userData.array.radius).toBe(4);
		const again = await call('duplicate', { uuid: box.uuid, array: { mode: 'grid', grid: [3, 1, 2] } });
		expect(again.summary).toBe('3 x 1 x 2 grid (6)');
		expect(again.changed.array).toBe('8 in a circle -> 3 x 1 x 2 grid (6)');
		expect((await call('duplicate', { uuid: box.uuid, array: { mode: 'grid', grid: [3, 1, 2] } })).note).toMatch(/already so/);
		const off = await call('duplicate', { uuid: box.uuid, array: null });
		expect(off.changed.array).toBe('removed');
		expect(live(box.uuid).userData.array).toBeUndefined();
		// one entry per call (the props kind's undo is objectActions', mocked here: the e2e undoes it on a real page)
		expect(get(history.undoStack).length).toBe(3);
		expect(summarizeToolCall('duplicate', { array: { mode: 'line' } }, { summary: '5 in a line' })).toBe('made an array (5 in a line)');
	});
	it('refuses what does not fit', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		expect((await call('duplicate', { uuid: box.uuid, count: 3, array: { count: 3 } })).error).toMatch(/not with array/);
		expect((await call('duplicate', { uuid: box.uuid, array: { mode: 'spiral' } })).error).toMatch(/array\.mode/);
		expect((await call('duplicate', { uuid: box.uuid, array: { mode: 'path', path: 'nope' } })).error).toMatch(/array\.path/);
		expect((await call('duplicate', { uuid: box.uuid, array: [1] })).error).toMatch(/array:/);
	});
});
