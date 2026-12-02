// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// 107b-faces (roadmap 107 part 2, M1): materials and faces through set_look and edit_mesh, on a real objectsGroup, the
// real history and a recording peer: the direction words, the faces of a slot (filter and read), faces into a slot
// that exists, copying a whole material, tile size in metres and the tiling in every answer.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, selectionTintOriginals: () => null, refreshMemberTint: () => {} }));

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
		expect(sel.previewOf(faces, [], true).faces.items.map((f) => f.slot)).toEqual([0, 1, 1]);
		expect(sel.previewOf(faces, []).faces.items[0].slot).toBeUndefined();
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
		expect(preview.selected.faces.items.map((f) => f.index).sort()).toEqual([...read.slots[1].faces].sort());
		expect(preview.selected.faces.items.every((f) => f.slot === 1)).toBe(true);
		expect(preview.selected.vertices.count).toBe(8);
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

describe('copy a whole material: the planner (pure)', async () => {
	const { copyMaterialsPayload } = await import('../../src/lib/ai/lookToolsCore.js');
	let n = 0;
	const newId = () => 'id' + n++;
	const src = () => ({
		materials: [
			{ uuid: 's0', name: 'Wood', color: 1, map: 'ts0', userData: { slot: { id: 'srcslot' }, mapSources: { normalMap: 'h' } } },
			{ uuid: 's1', name: 'Fabric', color: 2 }
		],
		textures: [{ uuid: 'ts0', image: 'is0', repeat: [4, 4] }],
		images: [{ uuid: 'is0', url: 'data:wood' }],
		mapDataUrls: ['data:wood', null],
		mapSources: ['woodhash', null],
		groups: []
	});
	const one = () => ({ materials: [{ uuid: 't0', name: 'Mine', color: 9, map: 'tt0', userData: { slot: { id: 'tslot', off: true } } }], textures: [{ uuid: 'tt0', image: 'it0' }], images: [{ uuid: 'it0', url: 'data:old' }], mapDataUrls: ['data:old'], mapSources: [null], groups: [{ start: 0, count: 6, materialIndex: 0 }, { start: 6, count: 6, materialIndex: 1 }] });
	it('slot by slot onto a one-material target: the target slot keeps its uuid, name and slot data; the rest is appended on slot-0 groups', () => {
		const r = copyMaterialsPayload(one(), src(), { newId, vertexCount: 36 });
		expect(r.pairs).toEqual([[0, 0], [1, 1]]);
		expect(r.appended).toEqual([1]);
		const [a, b] = r.payload.materials;
		expect(a).toMatchObject({ uuid: 't0', name: 'Mine', color: 1, userData: { slot: { id: 'tslot', off: true }, mapSources: { normalMap: 'h' } } });
		expect(b).toMatchObject({ name: 'slot1', color: 2 });
		expect(b.userData.slot).toBeUndefined();
		expect(b.uuid).not.toBe('s1');
		// its own texture (never the source's uuid), the image shared, the old map pruned
		expect(a.map).not.toBe('ts0');
		expect(r.payload.textures.map((t) => t.uuid)).toEqual([a.map]);
		expect(r.payload.textures[0]).toMatchObject({ image: 'is0', repeat: [4, 4] });
		expect(r.payload.images.map((i) => i.uuid)).toEqual(['is0']);
		expect(r.payload.mapDataUrls).toEqual(['data:wood', null]);
		expect(r.payload.mapSources).toEqual(['woodhash', null]);
		expect(r.payload.groups).toEqual([{ start: 0, count: 36, materialIndex: 0 }]);
	});
	it('a one-slot look dresses every target slot, each with its own texture; from.slot / slot narrow it', () => {
		const target = { materials: [{ uuid: 'a' }, { uuid: 'b' }, { uuid: 'c' }], textures: [], images: [], groups: [] };
		const r = copyMaterialsPayload(structuredClone(target), src(), { fromSlot: 0, newId, vertexCount: 0 });
		expect(r.pairs).toEqual([[0, 0], [1, 0], [2, 0]]);
		const maps = r.payload.materials.map((m) => m.map);
		expect(new Set(maps).size).toBe(3);
		expect(r.payload.materials.map((m) => m.uuid)).toEqual(['a', 'b', 'c']);
		const only = copyMaterialsPayload(structuredClone(target), src(), { fromSlot: 1, toSlot: 2, newId, vertexCount: 0 });
		expect(only.pairs).toEqual([[2, 1]]);
		expect(only.kept).toEqual([0, 1]);
		expect(copyMaterialsPayload(structuredClone(target), src(), { toSlot: 1, newId, vertexCount: 0 }).error).toMatch(/give from.slot/);
		expect(copyMaterialsPayload(structuredClone(target), src(), { fromSlot: 5, newId, vertexCount: 0 }).error).toMatch(/from.slot/);
	});
	it('a slot-list source onto a longer list: the extra target slots keep their look', () => {
		const target = { materials: [{ uuid: 'a', color: 7 }, { uuid: 'b', color: 7 }, { uuid: 'c', color: 7 }], textures: [], images: [], groups: [] };
		const r = copyMaterialsPayload(target, src(), { newId, vertexCount: 0 });
		expect(r.kept).toEqual([2]);
		expect(r.payload.materials.map((m) => m.color)).toEqual([1, 2, 7]);
		expect(r.payload.groups).toEqual([]);
	});
});

describe('copy a whole material: the tool', () => {
	it('copies colour and numbers, one materials message and one undo step; the source is untouched', async () => {
		const chair = box('Chair', new THREE.MeshStandardMaterial({ color: '#884422', roughness: 0.3, metalness: 0.7 }));
		const table = box('Table');
		const keepUuid = table.material.uuid;
		const r = await call('set_material', { objects: [table.uuid], from: chair.uuid });
		expect(r.updated[0]).toMatchObject({ ok: true, copied: { from: chair.uuid, slots: [{ slot: 0, from: 0 }] } });
		expect(r.updated[0].note).toMatch(/Chair's look/);
		expect('#' + table.material.color.getHexString()).toBe('#884422');
		expect(table.material.roughness).toBeCloseTo(0.3);
		expect(table.material.metalness).toBeCloseTo(0.7);
		expect(table.material.uuid).toBe(keepUuid);
		expect(table.material).not.toBe(chair.material);
		expect(sent.filter((m) => m.type === 'objectParameters' && m.parameter === 'materials').map((m) => m.uuid)).toEqual([table.uuid]);
		expect(stack().length).toBe(1);
		history.undo();
		expect('#' + table.material.color.getHexString()).toBe('#808080');
		expect('#' + chair.material.color.getHexString()).toBe('#884422');
	});
	it('107b-int-2 (faces Q1/Q2 ruling): a copy onto a material shared with duplicates names how many objects changed', async () => {
		const chair = box('Chair', new THREE.MeshStandardMaterial({ color: '#884422' }));
		const shared = new THREE.MeshStandardMaterial({ color: '#808080' });
		const table = box('Table', shared);
		const twin = box('Table twin', shared);
		(await import('../../src/lib/materialSharing')).linkMaterials(table, twin); // what a duplicate does
		const r = await call('set_material', { objects: [table.uuid], from: chair.uuid });
		expect(r.updated[0]).toMatchObject({ ok: true, objectsChanged: 2, alsoChanged: ['Table twin'] });
		expect(r.updated[0].note).toMatch(/2 objects changed in all/);
		expect('#' + twin.material.color.getHexString()).toBe('#884422');
		const lone = box('Lone');
		const r2 = await call('set_material', { objects: [lone.uuid], from: chair.uuid });
		expect(r2.updated[0].objectsChanged).toBe(1);
		expect(r2.updated[0].note).not.toMatch(/objects changed in all/);
	});
	it('a slot-list source onto a plain box: two slots, faces still on slot 0, then faces + slot uses the second', async () => {
		const chair = box('Chair', new THREE.MeshStandardMaterial({ color: '#884422' }));
		await call('set_material', { objects: [chair.uuid], faces: { normal: 'top' }, color: '#2244aa' });
		const crate = box('Crate');
		const r = await call('set_material', { objects: [crate.uuid], from: chair.uuid });
		expect(materialsOf(crate).length).toBe(2);
		expect(r.updated[0].note).toMatch(/Slot 1 came with it and draws no faces/);
		expect(crate.geometry.groups.every((g) => g.materialIndex === 0)).toBe(true);
		const moved = await call('set_material', { objects: [crate.uuid], faces: { normal: 'top' }, slot: 1 });
		expect(moved.updated[0].moved.triangles).toBe(2);
		expect('#' + materialsOf(crate)[1].color.getHexString()).toBe('#2244aa');
	});
	it('one slot of the source onto one slot here; refusals say why and change nothing', async () => {
		const chair = box('Chair', new THREE.MeshStandardMaterial({ color: '#884422' }));
		await call('set_material', { objects: [chair.uuid], faces: { normal: 'top' }, color: '#2244aa', slotName: 'Seat' });
		const crate = box('Crate');
		await call('set_material', { objects: [crate.uuid], faces: { normal: 'front' } });
		const before = stack().length;
		const r = await call('set_material', { objects: [crate.uuid], from: { object: chair.uuid, slot: 'Seat' }, slot: 0 });
		expect('#' + materialsOf(crate)[0].color.getHexString()).toBe('#2244aa');
		expect('#' + materialsOf(crate)[1].color.getHexString()).toBe('#808080');
		expect(r.updated[0].copied.slots).toEqual([{ slot: 0, from: 1 }]);
		expect(stack().length).toBe(before + 1);
		expect((await call('set_material', { objects: [crate.uuid], from: chair.uuid, color: 'red' })).error).toMatch(/whole look/);
		expect((await call('set_material', { objects: [crate.uuid], from: 'nope' })).error).toMatch(/no object/);
		expect((await call('set_material', { objects: [chair.uuid], from: chair.uuid })).error).toMatch(/the object the look comes from/);
		expect((await call('set_material', { objects: [crate.uuid], from: { object: chair.uuid, slot: 'Glass' } })).error).toMatch(/from.slot/);
		expect(stack().length).toBe(before + 1);
	});
});

describe('copy a textured material', () => {
	it('the copy has its own texture with the same tiling; retiling it leaves the source alone', async () => {
		const tex = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]), 2, 2);
		tex.repeat.set(3, 3);
		tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
		tex.needsUpdate = true;
		const floor = box('Floor', new THREE.MeshStandardMaterial({ map: tex }));
		const rug = box('Rug');
		const r = await call('set_material', { objects: [rug.uuid], from: floor.uuid });
		expect(r.updated[0].slots[0].tiling).toEqual([3, 3]);
		expect(rug.material.map?.isTexture).toBe(true);
		expect(rug.material.map).not.toBe(floor.material.map);
		const t = await call('set_uv', { objects: [rug.uuid], tiling: 6 });
		expect(t.updated[0].slots[0].tiling).toEqual([6, 6]);
		expect(floor.material.map.repeat.x).toBe(3);
	});
});

describe('tile size in metres', async () => {
	const { uvMetres, parseTileSize } = await import('../../src/lib/ai/lookToolsCore.js');
	it('uvMetres: a 2 m x 1 m quad mapped 0..1 is 2 m per u and 1 m per v; a mixed set says it is uneven', () => {
		const quad = (w, h, s = 1) => [
			{ p: [[0, 0, 0], [w, 0, 0], [w, h, 0]], uv: [[0, 0], [s, 0], [s, s]] },
			{ p: [[0, 0, 0], [w, h, 0], [0, h, 0]], uv: [[0, 0], [s, s], [0, s]] }
		];
		const m = uvMetres(quad(2, 1));
		expect(m.perUv[0]).toBeCloseTo(2);
		expect(m.perUv[1]).toBeCloseTo(1);
		expect(m.spread).toBeCloseTo(0);
		expect(uvMetres([...quad(2, 1), ...quad(2, 1, 4)]).spread).toBeGreaterThan(0.25);
		expect(uvMetres([{ p: [[0, 0, 0], [1, 0, 0], [2, 0, 0]], uv: [[0, 0], [1, 0], [0, 1]] }])).toBe(null);
		expect(parseTileSize(0.3).tileSize).toEqual([0.3, 0.3]);
		expect(parseTileSize([0, 1]).error).toMatch(/tileSize/);
	});
	function texturedBox(name, w = 4, h = 2, d = 2) {
		const tex = new THREE.DataTexture(new Uint8Array(16).fill(200), 2, 2);
		tex.needsUpdate = true;
		const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ map: tex }));
		m.name = name;
		group.add(m);
		m.updateMatrixWorld(true);
		return m;
	}
	it('set_uv tileSize: a box side 4 m wide and 2 m tall with 0.5 m bricks tiles 8 x 4 on the front; the answer reads it back', async () => {
		const wall = texturedBox('Wall');
		// the front faces only, mapped flat, so the measure is exactly the front's 4 x 2 m
		const front = await call('set_uv', { objects: [wall.uuid], faces: { normal: 'front' }, tileSize: 0.5 });
		expect(front.updated[0].tiling).toEqual([8, 4]);
		// the whole slot: a box's six sides map 0..1 at three sizes (4x2, 2x2, 4x2), so the scale is an average
		const r = await call('set_uv', { objects: [wall.uuid], tileSize: 1 });
		expect(r.updated[0].tileSize).toEqual([1, 1]);
		expect(r.updated[0].slots[0].tileMetres[0]).toBeCloseTo(1, 1);
		expect(r.updated[0].note).toMatch(/different scales/);
		// scale counts: the same box twice as big needs twice the tiling for the same brick
		const big = texturedBox('Big');
		big.scale.set(2, 2, 2);
		big.updateMatrixWorld(true);
		const f2 = await call('set_uv', { objects: [big.uuid], faces: { normal: 'front' }, tileSize: 0.5 });
		expect(f2.updated[0].tiling).toEqual([16, 8]);
		expect((await call('set_uv', { objects: [wall.uuid], tileSize: 1, tiling: 2 })).error).toMatch(/give one/);
	});
	it('the tiling and its metres in the other answers: set_material, list_materials, get_material, uv_unwrap', async () => {
		const wall = texturedBox('Wall', 2, 2, 2);
		await call('set_uv', { objects: [wall.uuid], tiling: 4 });
		const set = await call('set_material', { objects: [wall.uuid], roughness: 0.5 });
		expect(set.updated[0].tiling).toEqual([4, 4]);
		expect(set.updated[0].tileMetres).toEqual([0.5, 0.5]);
		const list = await lookTool('list_materials', { objects: [wall.uuid] });
		expect(list.objects[0].slots[0].tiling).toEqual([4, 4]);
		const one = await lookTool('get_material', { object: wall.uuid });
		expect(one.slots[0].tileMetres).toEqual([0.5, 0.5]);
		const un = await call('uv_unwrap', { objects: [wall.uuid], method: 'box' });
		expect(un.updated[0].slots[0].tiling).toEqual([4, 4]);
		expect(un.updated[0].slots[0].tileMetres).toBeTruthy();
		const plain = box('Plain');
		expect((await call('set_material', { objects: [plain.uuid], color: 'red' })).updated[0].tiling).toBeUndefined();
	});
});
