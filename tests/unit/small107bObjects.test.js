// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 107 part 2 S1 (lane 107b-small), part 2: align / distribute, boolean and convert to mesh through the tools,
// on a real objectsGroup, the real history and a recording peer: the hand edit's messages, one undo step, the person's
// selection left alone, objects someone else holds left out by name.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));
// plan 99 K7: these rows test the built-in cut: a build that lists no Mesh booleans module asks nothing first
// (the module question has its own suite, officialModuleGate.test.js)
vi.mock('$lib/moduleIntegrity.js', async (orig) => ({ ...(await orig()), officialEntry: () => null }));

const { objectsGroup, lockedObjects, selectedObjects } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { geometryTool } = await import('../../src/lib/ai/geometryTools.js');
const { summarizeToolCall } = await import('../../src/lib/agentLogSummary.js');

let sent = [];
let group;
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ peer: { id: 'me' }, send: (m) => sent.push(m) });
	history.undoStack.set([]);
	lockedObjects.set([]);
	selectedObjects.set([]);
});

function box(name, at, size = [1, 1, 1]) {
	const m = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial());
	m.name = name;
	m.position.fromArray(at);
	group.add(m);
	m.updateMatrixWorld(true);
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
const steps = () => get(history.undoStack).length;
const live = (uuid) => group.getObjectByProperty('uuid', uuid);

describe('107b S1 align_objects', () => {
	it('align min on x: every left edge on one line; one move per object in one step; undo puts them back', async () => {
		const a = box('A', [0, 0, 0]);
		const b = box('B', [3, 0, 1], [2, 1, 1]);
		const c = box('C', [-2, 0, 2]);
		const r = await call('align_objects', { objects: [a.uuid, b.uuid, c.uuid], axis: 'x', edge: 'min' });
		expect(r.moved).toBe(2);
		// the group's min x is C's left edge (-2.5); B is 2 wide, so its centre goes to -1.5
		expect(live(a.uuid).position.x).toBeCloseTo(-2, 5);
		expect(live(b.uuid).position.x).toBeCloseTo(-1.5, 5);
		expect(sent.filter((m) => m.type === 'move').length).toBe(2);
		expect(steps()).toBe(1);
		history.undo();
		expect(live(b.uuid).position.x).toBeCloseTo(3, 5);
		expect(summarizeToolCall('align_objects', { axis: 'x' }, r)).toBe('lined up 2 objects');
	});

	it('to = line up WITH an object, which stays; distribute centers spaces 3+ evenly, the outermost stay', async () => {
		const table = box('Table', [5, 0, 0]);
		const cup = box('Cup', [0, 2, 0]);
		const r = await call('align_objects', { objects: [cup.uuid], axis: 'x', to: table.uuid });
		expect(r.moved).toBe(1);
		expect(live(cup.uuid).position.x).toBeCloseTo(5, 5);
		expect(live(table.uuid).position.x).toBeCloseTo(5, 5);
		const p = [box('P1', [0, 0, 0]), box('P2', [1, 0, 0]), box('P3', [9, 0, 0])];
		const d = await call('align_objects', { objects: p.map((o) => o.uuid), axis: 'x', distribute: 'centers' });
		expect(d.moved).toBe(1);
		expect(live(p[1].uuid).position.x).toBeCloseTo(4.5, 5);
		expect(live(p[2].uuid).position.x).toBeCloseTo(9, 5);
	});

	it('refusals change nothing: a bad axis, too few objects, an object someone else holds is left out by name', async () => {
		const a = box('A', [0, 0, 0]);
		const b = box('B', [2, 0, 0]);
		expect((await call('align_objects', { objects: [a.uuid, b.uuid], axis: 'w' })).error).toMatch(/axis/);
		expect((await call('align_objects', { objects: [a.uuid, b.uuid], axis: 'x', distribute: 'centers' })).error).toMatch(/three or more/);
		lockedObjects.set([['peer-ana', b.uuid, Date.now()]]);
		const r = await call('align_objects', { objects: [a.uuid, b.uuid], axis: 'x' });
		expect(r.error).toMatch(/two or more objects .*nobody else is holding/);
		expect(r.skipped[0].uuid).toBe(b.uuid);
		expect(sent.length).toBe(0);
		expect(steps()).toBe(0);
	});
});

describe('107b S1 boolean_objects and convert_to_mesh', () => {
	it('subtract cuts the cutter out (meshgeo + the cutter deleted), ONE undo brings both back', async () => {
		const wall = box('Wall', [0, 1, 0], [4, 2, 0.2]);
		const hole = box('Hole', [0, 1, 0], [1, 1, 1]);
		const r = await call('boolean_objects', { object: wall.uuid, cutter: hole.uuid, op: 'subtract' });
		expect(r.error).toBeUndefined();
		expect(r.updated[0]).toMatchObject({ uuid: wall.uuid, ok: true, op: 'subtract' });
		expect(r.deleted).toEqual([hole.uuid]);
		expect(live(hole.uuid)).toBeUndefined();
		expect(live(wall.uuid).geometry.attributes.position.count).toBeGreaterThan(36);
		expect(sent.some((m) => m.type === 'meshgeo' && m.uuid === wall.uuid)).toBe(true);
		expect(steps()).toBe(1);
		history.undo();
		expect(live(hole.uuid)).toBeTruthy();
		expect(live(wall.uuid).geometry.attributes.position.count).toBe(36);
	});

	it('fw-mesh-kernel K14: an inside-out cutter is turned right way out and the agent is TOLD (warnings)', async () => {
		const wall = box('Wall', [0, 1, 0], [4, 2, 0.2]);
		const hole = box('Hole', [0, 1, 0], [1, 1, 1]);
		const index = hole.geometry.index;
		for (let i = 0; i < index.count; i += 3) {
			const b = index.getX(i + 1);
			index.setX(i + 1, index.getX(i + 2));
			index.setX(i + 2, b);
		}
		const r = await call('boolean_objects', { object: wall.uuid, cutter: hole.uuid, op: 'subtract' });
		expect(r.error).toBeUndefined();
		expect(r.updated[0].openEdges ?? 0).toBe(0);
		expect(r.warnings?.join(' ')).toMatch(/inside out/);
	});

	it('boolean refusals say why: no overlap, a missing cutter, a bad op', async () => {
		const a = box('A', [0, 0, 0]);
		const b = box('B', [10, 0, 0]);
		expect((await call('boolean_objects', { object: a.uuid, cutter: b.uuid, op: 'intersect' })).error).toMatch(/do not overlap/);
		expect((await call('boolean_objects', { object: a.uuid, cutter: 'nope', op: 'union' })).error).toMatch(/cutter/);
		expect((await call('boolean_objects', { object: a.uuid, cutter: b.uuid, op: 'xor' })).error).toMatch(/op/);
		expect(steps()).toBe(0);
	});

	it('convert_to_mesh merges a group into one mesh, keeps the selection, one undo restores the originals', async () => {
		const g = new THREE.Group();
		g.name = 'Chair';
		group.add(g);
		const seat = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 1), new THREE.MeshStandardMaterial({ color: 0xff0000 }));
		const back = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 0.1), new THREE.MeshStandardMaterial({ color: 0x0000ff }));
		back.position.set(0, 0.5, -0.5);
		g.add(seat, back);
		const other = box('Other', [5, 0, 0]);
		selectedObjects.set([other.uuid]);
		const r = await call('convert_to_mesh', { objects: [g.uuid] });
		expect(r.created[0]).toMatchObject({ name: 'Chair (mesh)', meshes: 2, materials: 2 });
		expect(r.deleted).toEqual([g.uuid]);
		expect(live(g.uuid)).toBeUndefined();
		expect(live(r.created[0].uuid).isMesh).toBe(true);
		expect(get(selectedObjects)).toEqual([other.uuid]);
		expect(sent.some((m) => m.type === 'object')).toBe(true);
		expect(steps()).toBe(1);
		history.undo();
		expect(live(g.uuid)).toBeTruthy();
		expect(live(r.created[0].uuid)).toBeUndefined();
		const one = await call('convert_to_mesh', { objects: [other.uuid] });
		expect(one.error).toMatch(/at least 2 meshes/);
	});
});
