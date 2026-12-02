// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 (110-named-parts): a NAMED PART = faces saved on the mesh under a name. The pure store (meshParts:
// storage, carry, wire, the fold through the slot tag) and edit_mesh's fields (name / forget / rename / parts:
// "suggest", select {part}), on a real objectsGroup, the real history and a recording peer (meshWords110's harness).
// The scout's run (11.1) is replayed as a part instead of a slot: name, edit elsewhere, edit the part, fail half way.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';

vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { stampGeometryParams } = await import('../../src/lib/geometryEdit.js');
const { geometryTool } = await import('../../src/lib/ai/geometryTools.js');
const { lookTool } = await import('../../src/lib/ai/lookTools.js');
const { loadKernelOps } = await import('../../src/lib/faceEdit.js');
const { applyMeshGeo } = await import('../../src/lib/meshGeoApply.js');
const P = await import('../../src/lib/meshParts.js');
const { suggestParts } = await import('../../src/lib/ai/meshPartsCore.js');
const { meshTopo } = await import('../../src/lib/ai/meshWordsCore.js');
const { facePartitionOf } = await import('../../src/lib/faceEdit.js');

let sent = [];
let group;

beforeEach(async () => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ send: (m) => sent.push(m) });
	history.undoStack.set([]);
	history.redoStack?.set?.([]);
	await loadKernelOps();
});

function prim(geometry, name = 'Thing', material = new THREE.MeshStandardMaterial()) {
	const m = new THREE.Mesh(geometry, material);
	m.name = name;
	stampGeometryParams(m);
	group.add(m);
	return m;
}
async function call(name, args) {
	history.beginHistoryBatch();
	try {
		return name === 'set_material' ? await lookTool(name, args) : await geometryTool(name, args, () => null);
	} finally {
		history.endHistoryBatch();
	}
}
const edit = (object, args) => call('edit_mesh', { object: object.uuid, ...args });
const live = (o) => group.getObjectByProperty('uuid', o.uuid);
const part = (r, name) => (r.parts ?? r.updated?.[0]?.parts ?? []).find((p) => p.name === name);

describe('meshParts: the pure store', () => {
	it('saves, adds, removes, renames and forgets; a face can be in two parts', () => {
		let p = P.withPart(null, 6, 'nose', [0, 1]);
		p = P.withPart(p, 6, 'face', [1, 2, 3]);
		expect(p.names).toEqual(['nose', 'face']);
		expect(P.partTris(p, 'nose')).toEqual([0, 1]);
		expect(P.partTris(p, 'face')).toEqual([1, 2, 3]);
		p = P.withPart(p, 6, 'nose', [4], 'add');
		expect(P.partTris(p, 'nose')).toEqual([0, 1, 4]);
		p = P.withPart(p, 6, 'nose', [0], 'remove');
		expect(P.partTris(p, 'nose')).toEqual([1, 4]);
		p = P.withPart(p, 6, 'nose', [5]);
		expect(P.partTris(p, 'nose')).toEqual([5]);
		const r = P.renamedPart(p, 'nose', 'snout');
		expect(r.names).toEqual(['snout', 'face']);
		expect(P.renamedPart(p, 'nose', 'face').error).toMatch(/already has a part "face"/);
		const f = P.withoutPart(r, 'snout');
		expect(f.names).toEqual(['face']);
		expect(P.partTris(f, 'face')).toEqual([1, 2, 3]); // the higher bit moved down
		expect(P.withoutPart(f, 'nose').error).toMatch(/no part "nose".*"face"/);
		expect(P.withPart(null, 6, '  ', [0]).error).toMatch(/name/);
	});

	it('stores on the geometry, carries a same-count swap, says LOST otherwise', () => {
		const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
		expect(P.storeParts(g, P.withPart(null, 12, 'top', [4, 5]))).toBe(true);
		expect(P.readParts(g).names).toEqual(['top']);
		const same = g.clone();
		same.userData = {}; // clone() SHARES userData with its source
		expect(P.carryParts(same, g)).toBe('carried');
		expect(P.partTris(P.readParts(same), 'top')).toEqual([4, 5]);
		const fewer = new THREE.BufferGeometry();
		fewer.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9 * 3), 3));
		expect(P.carryParts(fewer, g)).toBe('lost');
		expect(P.readParts(fewer)).toBe(null);
		expect(P.lostPartsOf(fewer)).toEqual(['top']);
		// a stale tag someone else's copy kept (wrong count) reads as lost, never as the wrong triangles
		fewer.userData.__parts = { names: ['top'], bits: [1, 1] };
		expect(P.readParts(fewer)).toBe(null);
		expect(P.lostPartsOf(fewer)).toEqual(['top']);
	});

	it('the wire fields and the history state round-trip; malformed names are refused', () => {
		const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
		P.storeParts(g, P.withPart(null, 12, 'nose', [8, 9]));
		const w = P.partWireFields(g);
		expect(w.partNames).toEqual(['nose']);
		expect(w.partBits).toBeInstanceOf(ArrayBuffer);
		const back = P.partsFromWire(w.partNames, new Uint8Array(w.partBits));
		const h = g.clone();
		h.userData = {};
		expect(P.applyPartsState(h, back)).toBe(true);
		expect(P.partTris(P.readParts(h), 'nose')).toEqual([8, 9]);
		expect(P.partsFromWire([{ evil: 1 }], w.partBits)).toBe(null);
		expect(P.partsFromWire(['x'.repeat(41)], w.partBits)).toBe(null);
		const s = P.partsStateOf(g);
		expect(s.bits).toBeInstanceOf(Int32Array);
	});

	it('fold and unfold: slot and part bits come back exactly', () => {
		const groups = [{ start: 0, count: 9, materialIndex: 0 }, { start: 9, count: 9, materialIndex: 2 }];
		const bits = [0, 1, 3, 0, 2, 2];
		const f = P.foldGroups(groups, 6, bits);
		expect(P.isFolded(f.groups)).toBe(true);
		const u = P.unfoldGroups(f.groups, 6, f.combos);
		expect(Array.from(u.bits)).toEqual(bits);
		expect(u.groups).toEqual([{ start: 0, count: 9, materialIndex: 0 }, { start: 9, count: 9, materialIndex: 2 }]);
		const z = P.foldGroups(null, 2, [1, 0]);
		expect(P.unfoldGroups(z.groups, 2, z.combos).groups).toBe(null); // all slot 0 = no groups
	});
});

describe('edit_mesh: named parts (the scout 11.1 run, as a part)', () => {
	it('name the front face; edit elsewhere; edit the part; a call that fails half way; undo', async () => {
		const o = prim(new THREE.BoxGeometry(1, 1, 1), 'Head');
		const named = await edit(o, { name: 'nose', select: { normal: 'front' } });
		expect(named.ok).toBe(true);
		expect(part(named, 'nose')).toMatchObject({ faces: 1, triangles: 2, area: 1 });
		expect(named.changed.counts.before).toEqual(named.changed.counts.after);
		// it replicates: the meshgeo carries the part as two sibling fields
		const msg = sent.filter((m) => m.type === 'meshgeo').pop();
		expect(msg.partNames).toEqual(['nose']);
		expect(new Int32Array(msg.partBits).filter((b) => b).length).toBe(2);
		// the summary lists it
		const sum = await edit(o, {});
		expect(sum.parts).toEqual([expect.objectContaining({ name: 'nose', faces: 1 })]);

		// edit ELSEWHERE: subdivide the back, inset the top
		const away = await edit(o, { ops: [{ op: 'subdivide', select: { normal: 'back' } }, { op: 'inset', amount: 0.2, select: { normal: 'top' } }] });
		expect(away.updated[0].ok).toBe(true);
		expect(part(away, 'nose')).toMatchObject({ faces: 1, triangles: 2, area: 1 });

		// edit THE PART: inset it, extrude what the inset left picked
		const grown = await edit(o, { select: { part: 'nose' }, ops: [{ op: 'inset', amount: 0.1 }, { op: 'extrude', distance: 0.3 }] });
		expect(grown.updated[0].ok).toBe(true);
		const nose = part(grown, 'nose');
		expect(nose.faces).toBe(9); // the inset ring (4), the four walls and the cap
		expect(nose.bounds.min[2]).toBeCloseTo(0.5, 5);
		expect(nose.bounds.max[2]).toBeCloseTo(0.8, 5);
		expect(live(o).geometry.groups.every((g) => g.materialIndex < P.FOLD_STRIDE)).toBe(true); // the fold never lands

		// a call that fails half way takes everything back, the part too
		const before = JSON.stringify(part(await edit(o, {}), 'nose'));
		const bad = await edit(o, { select: { part: 'nose' }, ops: [{ op: 'extrude', distance: 0.1 }, { op: 'bridge' }] });
		expect(bad.error ?? bad.updated?.[0]?.error).toBeTruthy();
		expect(JSON.stringify(part(await edit(o, {}), 'nose'))).toBe(before);
		// the rollback's replay told the peers the parts too (it used to send the mesh alone: the peer marked them lost)
		expect(sent.filter((m) => m.type === 'meshgeo').pop().partNames).toEqual(['nose']);

		// make "the nose longer" by name, then undo it: the part comes back with the mesh
		const longer = await edit(o, { ops: [{ op: 'move', distance: 0.2, select: { part: 'nose', normal: 'front' } }] });
		expect(longer.updated[0].ok).toBe(true);
		expect(part(longer, 'nose').bounds.max[2]).toBeCloseTo(1.0, 5);
		history.undo();
		expect(part(await edit(o, {}), 'nose').bounds.max[2]).toBeCloseTo(0.8, 5);
		expect(sent.filter((m) => m.type === 'meshgeo').pop().partNames).toEqual(['nose']);
	});

	it('select {part} works in every select: faces, edges, vertices, set_material; unknown and lost parts are said', async () => {
		const o = prim(new THREE.BoxGeometry(2, 2, 2), 'Box');
		await edit(o, { name: 'lid', select: { normal: 'top' } });
		await edit(o, { name: 'lid', select: { normal: 'front' }, how: 'add' });
		const faces = await edit(o, { select: { part: 'lid' }, limit: 20 });
		expect(faces.picked.count).toBe(2);
		const edges = await edit(o, { select: { mode: 'edges', part: 'lid' } });
		expect(edges.picked.count).toBe(7); // two faces sharing one edge
		const verts = await edit(o, { select: { mode: 'vertices', part: 'lid' }, limit: 20 });
		expect(verts.picked.count).toBe(6);
		const mat = await call('set_material', { objects: [o.uuid], faces: { part: 'lid' }, slotName: 'Lid' });
		expect(mat.error).toBeUndefined();
		const unknown = await edit(o, { select: { part: 'nose' } });
		expect(unknown.error).toMatch(/no part "nose" \(it has "lid"\)/);
		// a person's edit that does not carry parts (here a swap with fewer triangles): the summary SAYS so
		const g = live(o).geometry;
		const pos = g.toNonIndexed().attributes.position.array.slice(0, 9 * 10);
		applyMeshGeo(o.uuid, pos);
		const after = await edit(o, {});
		expect(after.parts).toBeUndefined();
		expect(after.partsLost).toEqual(['lid']);
		expect((await edit(o, { select: { part: 'lid' } })).error).toMatch(/was lost/);
	});

	it('forget and rename are one undo step each; the slot names ride the summary', async () => {
		const o = prim(new THREE.BoxGeometry(1, 1, 1), 'Box');
		await edit(o, { name: 'a', select: { normal: 'top' } });
		const ren = await edit(o, { name: 'a', rename: 'b' });
		expect(ren.parts.map((p) => p.name)).toEqual(['b']);
		const gone = await edit(o, { forget: 'b' });
		expect(gone.parts).toBeUndefined();
		expect(sent.filter((m) => m.type === 'meshgeo').pop().partNames).toEqual([]); // peers clear theirs
		history.undo();
		expect((await edit(o, {})).parts.map((p) => p.name)).toEqual(['b']);
		expect((await edit(o, { name: 'x', ops: [{ op: 'flip' }] })).error).toMatch(/not with ops/);
	});

	it('parts: "suggest" guesses by creases on a box (named by facing) and by shells; saves nothing', async () => {
		const o = prim(new THREE.BoxGeometry(1, 1, 1), 'Box');
		const s = await edit(o, { parts: 'suggest' });
		expect(s.by).toBe('creases');
		expect(s.suggested.map((p) => p.name).sort()).toEqual(['back', 'bottom', 'front', 'left', 'right', 'top']);
		expect(live(o).geometry.userData.__parts).toBeUndefined();
		// two shells mirrored across x = 0: left and right
		const a = new THREE.BoxGeometry(0.5, 0.5, 0.5).toNonIndexed().translate(1, 0, 0);
		const b = new THREE.BoxGeometry(0.5, 0.5, 0.5).toNonIndexed().translate(-1, 0, 0);
		const both = new THREE.BufferGeometry();
		both.setAttribute('position', new THREE.BufferAttribute(new Float32Array([...a.attributes.position.array, ...b.attributes.position.array]), 3));
		const { tris, partition } = facePartitionOf(both);
		const g = suggestParts(meshTopo(tris, partition), tris);
		expect(g.by).toBe('shells');
		expect(g.parts.map((p) => p.name).sort()).toEqual(['left shell', 'right shell']);
	});
});
