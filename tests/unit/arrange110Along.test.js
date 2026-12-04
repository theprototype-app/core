// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 row 7 (lane 110-arrange): align_objects along a wall or a line at any angle, on a side, spaced, dropped;
// on a real objectsGroup, the real history and a recording peer (the scout's request 4: five lamps along a turned wall).
//
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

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

/** request 4's setup: a 6 x 2.5 x 0.2 wall turned 30 degrees, five lamps scattered in front of it */
function scene4() {
	const wall = box('Wall', [1, 1.25, -2], [6, 2.5, 0.2]);
	wall.rotation.set(0, 0.524, 0);
	wall.updateMatrixWorld(true);
	const spots = [[2, 0.3, 1], [-1, 0.3, 0.5], [0.5, 0.3, 2], [3, 0.3, 0], [-2, 0.3, 1.5]];
	const lamps = spots.map((p, i) => box('Lamp ' + (i + 1), p, [0.3, 0.6, 0.3]));
	return { wall, lamps };
}
const flatCentre = (o) => {
	const b = new THREE.Box3().setFromObject(o);
	const c = b.getCenter(new THREE.Vector3());
	return [c.x, c.z];
};

describe('110 row 7 align_objects along', () => {
	it('request 4: five lamps along a turned wall, in front of it, evenly, in one call and one undo step', async () => {
		const { wall, lamps } = scene4();
		const r = await call('align_objects', { objects: lamps.map((l) => l.uuid), along: wall.uuid, side: 'front', spread: 'even' });
		expect(r.error).toBeUndefined();
		expect(r.moved).toBe(5);
		expect(r.side).toBe('front');
		expect(r.line.length).toBeCloseTo(6, 3);
		expect(steps()).toBe(1);
		// one move per lamp, in the ordinary path
		expect(sent.filter((m) => m.type === 'move').length).toBe(5);
		// the wall's direction and front normal in world XZ
		const d = [Math.cos(0.524), -Math.sin(0.524)];
		const n = [Math.sin(0.524), Math.cos(0.524)];
		const c = [1, -2];
		const proj = lamps.map((l) => {
			const p = flatCentre(l);
			return { t: (p[0] - c[0]) * d[0] + (p[1] - c[1]) * d[1], u: (p[0] - c[0]) * n[0] + (p[1] - c[1]) * n[1] };
		});
		// straight: the same distance out for each, in front of the wall (half its depth + the lamp's half + the gap)
		for (const p of proj) expect(p.u).toBeGreaterThan(0.1 + 0.02);
		const us = proj.map((p) => p.u);
		expect(Math.max(...us) - Math.min(...us)).toBeLessThan(1e-6);
		expect(r.row.out.length).toBe(1);
		// evenly: 6 m / 5 = 1.2 m between neighbours, the row centred on the wall
		const ts = proj.map((p) => p.t).sort((a, b) => a - b);
		for (let i = 1; i < 5; i++) expect(ts[i] - ts[i - 1]).toBeCloseTo(1.2, 5);
		expect(ts[0] + ts[4]).toBeCloseTo(0, 5);
		expect(r.row.steps).toEqual([1.2, 1.2, 1.2, 1.2]);
		// the heights are their own
		for (const l of lamps) expect(l.position.y).toBeCloseTo(0.3, 6);
		// the wall stays
		expect(wall.position.toArray()).toEqual([1, 1.25, -2]);
		expect(r.changed.objects).toBe(5);
		expect(r.changed.bounds.before).toBeTruthy();
		expect(r.changed.bounds.after).toBeTruthy();
		// undo puts every lamp back
		history.undo();
		expect(lamps[0].position.toArray()).toEqual([2, 0.3, 1]);
	});

	it('keeps their order along the line, and the default side is the side they stand on', async () => {
		const { wall, lamps } = scene4();
		const before = lamps.map((l) => flatCentre(l));
		const d = [Math.cos(0.524), -Math.sin(0.524)];
		const rank = (ps) => ps.map((p, i) => ({ i, t: p[0] * d[0] + p[1] * d[1] })).sort((a, b) => a.t - b.t).map((o) => o.i);
		const r = await call('align_objects', { objects: lamps.map((l) => l.uuid), along: wall.uuid });
		expect(r.side).toBe('front');
		expect(rank(lamps.map((l) => flatCentre(l)))).toEqual(rank(before));
	});

	it('back, toward a point, a gap and a spacing in metres', async () => {
		const { wall, lamps } = scene4();
		const r = await call('align_objects', { objects: lamps.map((l) => l.uuid), along: wall.uuid, side: [0, -10], gap: 0.5, spread: 0.8 });
		expect(r.side).toBe('back');
		expect(r.row.steps).toEqual([0.8, 0.8, 0.8, 0.8]);
		// the lamp is square to the world, so across the turned wall it reaches 0.15 x (cos + sin of 30 degrees)
		expect(r.row.out[0]).toBeCloseTo(-(0.1 + 0.5 + 0.15 * (Math.cos(0.524) + Math.sin(0.524))), 3);
	});

	it('along {from, to}: centred on the line; drop rests each on the ground', async () => {
		const a = box('A', [0, 3, 0]);
		const b = box('B', [5, 2, 3]);
		const r = await call('align_objects', { objects: [a.uuid, b.uuid], along: { from: [0, 0], to: [4, 0] }, drop: true });
		expect(r.side).toBe('on');
		expect(flatCentre(a)[1]).toBeCloseTo(0, 6);
		expect(flatCentre(a)[0]).toBeCloseTo(1, 6);
		expect(flatCentre(b)[0]).toBeCloseTo(3, 6);
		expect(a.position.y).toBeCloseTo(0.5, 6);
		expect(b.position.y).toBeCloseTo(0.5, 6);
		expect(steps()).toBe(1);
	});

	it('drop alone, and drop with an axis align, are one undo step each', async () => {
		const a = box('A', [0, 3, 0]);
		const b = box('B', [2, 5, 1]);
		const r = await call('align_objects', { objects: [a.uuid, b.uuid], drop: true });
		expect(r.moved).toBe(2);
		expect(a.position.y).toBeCloseTo(0.5, 6);
		expect(steps()).toBe(1);
		b.position.y = 4;
		b.updateMatrixWorld(true);
		const r2 = await call('align_objects', { objects: [a.uuid, b.uuid], axis: 'x', edge: 'min', drop: true });
		expect(r2.moved).toBe(1);
		expect(b.position.x).toBeCloseTo(0, 6);
		expect(b.position.y).toBeCloseTo(0.5, 6);
		expect(steps()).toBe(2);
	});

	it('refuses what does not fit, changing nothing', async () => {
		const { wall, lamps } = scene4();
		const ids = lamps.map((l) => l.uuid);
		expect((await call('align_objects', { objects: ids, along: wall.uuid, axis: 'x' })).error).toMatch(/not with along/);
		expect((await call('align_objects', { objects: ids, along: { from: [1, 1], to: [1, 1] } })).error).toMatch(/same point/);
		expect((await call('align_objects', { objects: ids, along: 'nope' })).error).toMatch(/no object/);
		expect((await call('align_objects', { objects: ids, along: wall.uuid, side: 'left' })).error).toMatch(/side/);
		expect((await call('align_objects', { objects: ids, along: wall.uuid, spread: 'wide' })).error).toMatch(/spread/);
		expect((await call('align_objects', { objects: ids, axis: 'x', gap: 1 })).error).toMatch(/with along only/);
		expect((await call('align_objects', { objects: [wall.uuid], along: wall.uuid })).error).toMatch(/not the line object/);
		expect(sent.length).toBe(0);
	});
});

describe('110 row 7 the activity line', () => {
	it('says along what, and a drop', async () => {
		const { summarizeToolCall: say } = await import('../../src/lib/agentLogSummary.js');
		expect(say('align_objects', { along: { from: [0, 0], to: [1, 0] } }, { moved: 5 })).toBe('lined up 5 objects along a line');
		expect(say('align_objects', { drop: true }, { moved: 2 })).toBe('dropped 2 objects to the ground');
	});
});

describe('110 row 7 drop after the row is placed', () => {
	it('a lifted object does not land on one still standing in its new slot', async () => {
		const { wall, lamps } = scene4();
		await call('align_objects', { objects: lamps.map((l) => l.uuid), along: wall.uuid, side: 'front' });
		const slot = lamps.map((l) => flatCentre(l));
		// lift two and put them where two others stand, then line them up again with drop
		lamps[0].position.set(slot[3][0], 2, slot[3][1]);
		lamps[1].position.set(slot[4][0], 3, slot[4][1]);
		lamps.forEach((l) => l.updateMatrixWorld(true));
		await call('align_objects', { objects: lamps.map((l) => l.uuid), along: wall.uuid, side: 'front', drop: true });
		for (const l of lamps) expect(l.position.y).toBeCloseTo(0.3, 5);
	});
});
