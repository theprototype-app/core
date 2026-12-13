// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 (110-data-eyes-2): list_scene near {object}, screenshot {compare: "undo"} / {words: true}, and the
// narrow edit_mesh previews. The pure halves on a real THREE scene; the tool calls run in tests/e2e/agent-data-eyes-2-110.
import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { objectsGroup } from '../../src/stores/sceneStore';
import { sceneFilter, nearGap, boxGap, worldBox } from '../../src/lib/ai/sceneFilter.js';
import { planExtras, wordsRows, frameSpot } from '../../src/lib/agent/screenshotCore.js';
import { previewOf } from '../../src/lib/ai/meshSelectCore.js';
import { beginChanged, endChanged, resetChangedProbe, lastChange } from '../../src/lib/ai/changedProbe.js';

let group;
function box(name, x, size = [1, 1, 1], parent = group) {
	const m = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial());
	m.name = name;
	m.position.set(x, size[1] / 2, 0);
	parent.add(m);
	return m;
}
beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	resetChangedProbe();
});
const near = (self, radius, by) => ({ near: { box: worldBox(self), self, radius, ...(by ? { by } : {}) } });

describe('list_scene near {object}', () => {
	it('keeps what is within radius of the object by the gap between boxes, not itself, its parts or parents', () => {
		const table = box('Table', 0, [2, 1, 1]);
		const leg = box('Leg', 0.2, [0.1, 0.1, 0.1], table);
		const chair = box('Chair', 1.3, [0.5, 1, 0.5]); // its box starts 0.05 from the table's
		const far = box('Far', 6);
		const keep = sceneFilter(near(table, 0.1));
		expect([table, leg, chair, far].filter(keep).map((o) => o.name)).toEqual(['Chair']);
		expect(sceneFilter(near(leg, 0.5))(table)).toBe(false); // a parent is not "around" its part
		expect(sceneFilter(near(table, 4.5))(far)).toBe(true);
	});
	it('each row gets its gap; touching and overlapping are 0', () => {
		const a = box('A', 0);
		const b = box('B', 1);
		const c = box('C', 3);
		const gap = nearGap(near(a, 5));
		expect([gap(b), gap(c)]).toEqual([0, 2]);
		expect(boxGap(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1)), new THREE.Box3(new THREE.Vector3(4, 5, 1), new THREE.Vector3(5, 6, 2)))).toBe(5);
		expect(nearGap({ near: { position: [0, 0, 0], radius: 1 } })).toBeNull();
	});
	it('by origin and by inside still mean what they mean around a point', () => {
		const a = box('A', 0);
		const b = box('B', 2.5);
		expect(sceneFilter(near(a, 1.6, 'origin'))(b)).toBe(false); // B's origin is 2 m from A's box
		expect(sceneFilter(near(a, 2.1, 'origin'))(b)).toBe(true);
		expect(sceneFilter(near(a, 2.4, 'inside'))(b)).toBe(false);
		expect(sceneFilter(near(a, 2.5, 'inside'))(b)).toBe(true);
	});
	it('the point form is unchanged', () => {
		const a = box('A', 0);
		expect(sceneFilter({ near: { position: [0, 0, 0], radius: 1 } })(a)).toBe(true);
		expect(sceneFilter({ near: { position: [5, 0, 0], radius: 1 } })(a)).toBe(false);
	});
});

describe('screenshot compare / words', () => {
	const plan = { view: 'iso', uuids: [] };
	it('planExtras checks compare and words', () => {
		expect(planExtras({ compare: 'undo', words: true }, plan)).toMatchObject({ problem: null, compare: true, words: true });
		expect(planExtras({}, plan)).toMatchObject({ problem: null, compare: false, words: false });
		expect(planExtras({ compare: 'redo' }, plan).problem).toMatch(/compare is "undo"/);
		expect(planExtras({ words: 'yes' }, plan).problem).toMatch(/words is true/);
	});
	it('words rows: name, uuid, share %, where, distance, biggest first, capped', () => {
		expect(frameSpot(0, 0)).toBe('centre');
		expect(frameSpot(-0.8, 0.9)).toBe('top left');
		expect(frameSpot(0.5, -0.1)).toBe('right');
		const rows = wordsRows([{ name: 'Wall', uuid: 'w', share: 0.4123, at: [0.6, 0], distance: 4.26 }, { name: 'Speck', share: 0.0001 }]);
		expect(rows).toEqual({ rows: [{ name: 'Wall', uuid: 'w', share: 41.2, at: 'right', distance: 4.3 }] });
		const many = wordsRows(Array.from({ length: 15 }, (_, i) => ({ name: 'o' + i, share: 0.1 })), 12);
		expect([many.rows.length, many.more]).toEqual([12, 3]);
	});
	it('lastChange = the newest AI edit, its objects before and after; an undo forgets it', () => {
		const a = box('A', 0);
		expect(lastChange()).toBeNull();
		const probe = beginChanged('update_objects', { objects: [{ uuid: a.uuid }] }, { owner: 'agent' }, () => null);
		a.position.x = 2;
		a.updateMatrixWorld(true);
		endChanged(probe, { objects: [{ uuid: a.uuid }] }, { updated: [{ uuid: a.uuid, ok: true }] }, () => null);
		const last = lastChange();
		expect(last.tool).toBe('update_objects');
		expect(last.objects).toHaveLength(1);
		expect(last.objects[0]).toMatchObject({ uuid: a.uuid, name: 'A', before: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] }, after: { min: [1.5, 0, -0.5], max: [2.5, 1, 0.5] } });
		const undo = beginChanged('history', { action: 'undo' }, { owner: 'agent' }, () => null);
		a.position.x = 0;
		a.updateMatrixWorld(true);
		endChanged(undo, {}, { undone: [{ tool: 'update_objects' }] }, () => null);
		expect(lastChange()).toBeNull();
	});
});

describe('edit_mesh previews go narrow', () => {
	const face = (i, normal) => ({ index: i, normal, centroid: [i, 0, 0], tris: [i * 2, i * 2 + 1], slot: i % 2 });
	const faces = Array.from({ length: 130 }, (_, i) => face(i, i < 100 ? [0, 1, 0] : [-1, 0, 0]));
	const vertices = Array.from({ length: 30 }, (_, i) => ({ index: i, position: [0, i, 0] }));
	it('count, summary, 20 rows, more and next', () => {
		const p = previewOf(faces, vertices);
		expect([p.faceCount, p.vertexCount]).toEqual([130, 30]);
		expect(p.faces).toMatchObject({ count: 130, more: 110, next: 20 });
		expect(p.faces.items).toHaveLength(20);
		expect(p.faces.items[0]).toEqual({ index: 0, normal: [0, 1, 0], centroid: [0, 0, 0], triangles: 2 });
		expect(p.faces.summary).toEqual({ triangles: 260, facing: { '+y': 100, '-x': 30 }, box: { min: [0, 0, 0], max: [129, 0, 0] } });
		expect(p.vertices).toMatchObject({ count: 30, more: 10, next: 20, summary: { box: { min: [0, 0, 0], max: [0, 29, 0] } } });
		expect(p.truncated).toBeUndefined();
	});
	it('from and limit page the rows (limit at most 100); a slot list counts per slot', () => {
		const p = previewOf(faces, vertices, true, { from: 120, limit: 5 });
		expect(p.faces.items.map((f) => f.index)).toEqual([120, 121, 122, 123, 124]);
		expect(p.faces.items[0].slot).toBe(0);
		expect(p.faces.summary.slots).toEqual({ 0: 65, 1: 65 });
		expect(previewOf(faces, vertices, false, { limit: 500 }).faces.items).toHaveLength(100);
		expect(previewOf(faces, vertices, false, { from: 25 }).vertices).toMatchObject({ items: [{ index: 25 }, { index: 26 }, { index: 27 }, { index: 28 }, { index: 29 }], more: 0 });
	});
});
