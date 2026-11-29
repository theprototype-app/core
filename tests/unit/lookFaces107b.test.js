// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// 107b-faces (roadmap 107 part 2, M1): materials and faces through set_look and edit_mesh, on a real objectsGroup, the
// real history and a recording peer: the direction words, the faces of a slot (filter and read), faces into a slot
// that exists, copying a whole material, tile size in metres and the tiling in every answer.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, selectionTintOriginals: () => null }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const sel = await import('../../src/lib/ai/meshSelectCore.js');
const { lookTool } = await import('../../src/lib/ai/lookTools.js');
const { geometryTool } = await import('../../src/lib/ai/geometryTools.js');
const { materialsOf } = await import('../../src/lib/materialsHandler.js');

let sent = [];
let group;

beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ send: (m) => sent.push(m), connections: {}, peer: { id: 'me' } });
	history.undoStack.set([]);
});

function box(name = 'Box', material = new THREE.MeshStandardMaterial({ color: '#808080' })) {
	const m = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), material);
	m.name = name;
	group.add(m);
	m.updateMatrixWorld(true);
	return m;
}

/** one call in one history batch, as agentCore does */
async function call(name, args) {
	history.beginHistoryBatch();
	try {
		return await lookTool(name, args);
	} finally {
		history.endHistoryBatch('tool');
	}
}
const stack = () => get(history.undoStack);

describe('the face grammar (pure)', () => {
	it('the direction words are the object\'s own axes and the error lists them all', () => {
		expect(sel.directionOf('top')).toEqual([0, 1, 0]);
		expect(sel.directionOf('Front')).toEqual([0, 0, 1]);
		expect(sel.directionOf('right')).toEqual([1, 0, 0]);
		expect(sel.directionOf('back')).toEqual([0, 0, -1]);
		const e = sel.parseSelect({ normal: 'sideways' }).error;
		for (const w of ['top', 'bottom', 'front', 'back', 'right', 'left', "own axes"]) expect(e).toContain(w);
	});
	it('slot: an index, or a name the object resolves; an unknown one is an error', () => {
		const s = sel.parseSelect({ slot: 'Wood' });
		expect(s.slot).toBe('Wood');
		expect(s.slotIndex).toBe(null);
		expect(sel.bindSlot(s, 3, (ref) => (ref === 'Wood' ? 2 : -1))).toBe(null);
		expect(s.slotIndex).toBe(2);
		expect(sel.bindSlot(sel.parseSelect({ slot: 'Glass' }), 3, () => -1)).toMatch(/no material slot "Glass"/);
		expect(sel.bindSlot(sel.parseSelect({ slot: 3 }), 3, () => -1)).toMatch(/no material slot 3/);
		expect(sel.parseSelect({ slot: -1 }).error).toMatch(/select.slot/);
	});
	it('a single material draws every triangle, whatever group index a primitive carries', () => {
		expect(sel.slotOfTri({ mi: 4 }, 1)).toBe(0);
		expect(sel.slotOfTri({ mi: 2 }, 3)).toBe(2);
		expect(sel.slotOfTri({ mi: 7 }, 3)).toBe(0);
	});
	it('facesOf with slots tags each face; applySelect keeps that slot only, never a vertex', () => {
		const t = (y, mi) => Object.assign([new THREE.Vector3(0, y, 0), new THREE.Vector3(1, y, 0), new THREE.Vector3(0, y, 1)], { mi });
		const faces = sel.facesOf([t(0, 0), t(1, 1), t(2, 1)], [[0], [1], [2]], 2);
		expect(faces.map((f) => f.slot)).toEqual([0, 1, 1]);
		const s = sel.parseSelect({ slot: 1 });
		expect(sel.applySelect(faces, s, (f) => f.centroid).picked.map((f) => f.index)).toEqual([1, 2]);
		expect(sel.applySelect([{ index: 0, normal: [0, 1, 0], position: [0, 0, 0] }], s, (v) => v.position).picked).toEqual([]);
		expect(sel.previewOf(faces, [], true).faces.map((f) => f.slot)).toEqual([0, 1, 1]);
		expect(sel.previewOf(faces, []).faces[0].slot).toBeUndefined();
	});
});

describe('faces into a slot that exists', () => {
	it('top gets its own slot, then the bottom joins it: no third slot, one undo step each, a meshgeo message', async () => {
		const o = box();
		const made = await call('set_material', { objects: [o.uuid], faces: { normal: 'top' }, color: '#ff0000' });
		expect(made.updated[0].slot).toBe(1);
		expect(materialsOf(o).length).toBe(2);
		sent = [];
		const moved = await call('set_material', { objects: [o.uuid], faces: { normal: 'bottom' }, slot: 1 });
		expect(moved.updated[0]).toMatchObject({ ok: true, slot: 1, moved: { triangles: 2, from: [0] } });
		expect(moved.updated[0].note).toMatch(/now drawn with slot 1/);
		expect(materialsOf(o).length).toBe(2);
		expect(sent.some((m) => m.type === 'meshgeo')).toBe(true);
		expect(stack().length).toBe(2);
		// the read: which faces each slot draws, and the filter picks exactly them
		const read = await lookTool('get_material', { object: o.uuid });
		expect(read.slots[1].faces.length).toBe(2);
		expect(read.slots[0].faces.length).toBe(4);
		const preview = await geometryTool('edit_mesh', { object: o.uuid, select: { slot: 1 }, ops: [] });
		expect(preview.selected.faces.map((f) => f.index).sort()).toEqual([...read.slots[1].faces].sort());
		expect(preview.selected.faces.every((f) => f.slot === 1)).toBe(true);
		expect(preview.selected.vertices.length).toBe(8);
		// undo takes back the move only
		history.undo();
		const after = await lookTool('get_material', { object: o.uuid });
		expect(after.slots[1].faces.length).toBe(1);
	});
	it('a slot by name, faces already there, and a slot that does not exist', async () => {
		const o = box();
		await call('set_material', { objects: [o.uuid], faces: { normal: 'front' }, slotName: 'Label' });
		expect((await lookTool('list_materials', { objects: [o.uuid] })).objects[0].slots[1].name).toBe('Label');
		const again = await call('set_material', { objects: [o.uuid], faces: { normal: 'front' }, slot: 'Label' });
		expect(again.updated[0].note).toMatch(/already drawn with slot 1/);
		const none = await call('set_material', { objects: [o.uuid], faces: { normal: 'back' }, slot: 5 });
		expect(none.error).toMatch(/no material slot 5/);
		expect(materialsOf(o).length).toBe(2);
	});
	it('the faces of a slot as a filter on set_material (recolour what slot 1 draws, via faces + slot)', async () => {
		const o = box();
		await call('set_material', { objects: [o.uuid], faces: { normal: 'top' } });
		const r = await call('set_material', { objects: [o.uuid], faces: { slot: 1 }, slot: 0 });
		expect(r.updated[0].note).toMatch(/slot 0/);
		expect(r.updated[0].note).toMatch(/Slot 1 now draws no faces/);
	});
	it('edit_mesh: a vertex op with a slot filter is refused before anything runs', async () => {
		const o = box();
		await call('set_material', { objects: [o.uuid], faces: { normal: 'top' } });
		const r = await geometryTool('edit_mesh', { object: o.uuid, ops: [{ op: 'smooth', select: { mode: 'vertices', slot: 1 } }] });
		expect(r.error).toMatch(/select.slot picks faces/);
		const bad = await geometryTool('edit_mesh', { object: o.uuid, select: { slot: 'Nope' }, ops: [] });
		expect(bad.error).toMatch(/no material slot "Nope"/);
	});
});
