// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 (110-named-parts-2): the PERSON'S Edit Mesh tools carry named parts through the kernel's origin map.
// The part bits ride the op mesh's material tag (fMat), so a face made from a part's face (an extrude wall, an inset
// ring, a bevel ring, a loop-cut piece, a subdivide cell, a survivor of a delete) is in its parts; "lost" is left only
// for an output with no ancestor at all. One headless face session per family, on meshParts110's harness.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { stampGeometryParams } = await import('../../src/lib/geometryEdit.js');
const { geometryTool } = await import('../../src/lib/ai/geometryTools.js');
const fe = await import('../../src/lib/faceEdit.js');
const { faceEditSelectedTris, faceEditHighlight } = await import('../../src/lib/faceEditState.js');
const P = await import('../../src/lib/meshParts.js');

let sent = [];
let group;

beforeEach(async () => {
	fe.exitFaceEdit();
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ send: (m) => sent.push(m), peer: { id: 'me' } });
	history.undoStack.set([]);
	history.redoStack?.set?.([]);
	await fe.loadKernelOps();
});

function prim(geometry, name = 'Head') {
	const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
	m.name = name;
	stampGeometryParams(m);
	group.add(m);
	return m;
}
async function edit(object, args) {
	history.beginHistoryBatch();
	try {
		return await geometryTool('edit_mesh', { object: object.uuid, ...args }, () => null);
	} finally {
		history.endHistoryBatch();
	}
}
const live = (o) => group.getObjectByProperty('uuid', o.uuid);
const trisOf = (o, name) => P.partTris(P.readParts(live(o).geometry), name);
const count = (o) => P.triCountOf(live(o).geometry);

/** a 1 m box with the front face named "nose" and the top face named "lid", in a face session with the nose picked */
async function headWithNose() {
	const o = prim(new THREE.BoxGeometry(1, 1, 1));
	expect((await edit(o, { name: 'nose', select: { normal: 'front' } })).ok).toBe(true);
	expect((await edit(o, { name: 'lid', select: { normal: 'top' } })).ok).toBe(true);
	fe.enterFaceEdit(o.uuid);
	const nose = trisOf(o, 'nose');
	faceEditSelectedTris.set([...nose]);
	faceEditHighlight.set(-1);
	return { o, nose, lid: trisOf(o, 'lid') };
}

/** every listed triangle faces +z (the nose side) or is a wall between z 0.5 and the cap */
function frontBounds(o, tris) {
	const g = live(o).geometry.toNonIndexed().attributes.position.array;
	let min = Infinity;
	let max = -Infinity;
	for (const t of tris)
		for (let c = 0; c < 3; c++) {
			const z = g[t * 9 + c * 3 + 2];
			min = Math.min(min, z);
			max = Math.max(max, z);
		}
	return { min, max };
}

function expectNotLost(o) {
	expect(P.lostPartsOf(live(o).geometry)).toEqual([]);
	expect(live(o).geometry.groups.every((g) => g.materialIndex < P.FOLD_STRIDE)).toBe(true); // the fold never lands
}

describe('the person\'s Edit Mesh tools carry parts (110-named-parts-2)', () => {
	it('extrude: the cap and its four walls join the nose; the lid keeps its two triangles', async () => {
		const { o } = await headWithNose();
		expect(fe.commitFaceOp('extrude', 0.3)).toBe(true);
		expectNotLost(o);
		expect(count(o)).toBe(20);
		const nose = trisOf(o, 'nose');
		expect(nose.length).toBe(10); // cap 2 + walls 4 x 2
		expect(frontBounds(o, nose)).toEqual({ min: expect.closeTo(0.5, 5), max: expect.closeTo(0.8, 5) });
		expect(trisOf(o, 'lid').length).toBe(2);
		// the wire carries them, and the undo brings back the parts with the mesh
		expect(sent.filter((m) => m.type === 'meshgeo').pop().partNames).toEqual(['nose', 'lid']);
		history.undo();
		expect(count(o)).toBe(12);
		expect(trisOf(o, 'nose').length).toBe(2);
		expectNotLost(o);
	});

	it('inset: the inner face and the ring around it stay the nose', async () => {
		const { o } = await headWithNose();
		expect(fe.commitFaceOp('inset', 0.2)).toBe(true);
		expectNotLost(o);
		expect(trisOf(o, 'nose').length).toBe(10); // inner 2 + ring 4 x 2
		expect(trisOf(o, 'lid').length).toBe(2);
	});

	it('bevel: the beveled face and its new ring stay the nose', async () => {
		const { o } = await headWithNose();
		expect(fe.bevelFaces(0.1, 1, 1, 'out')).toBe(true);
		expectNotLost(o);
		const nose = trisOf(o, 'nose');
		expect(nose.length).toBeGreaterThan(2);
		expect(frontBounds(o, nose).min).toBeGreaterThan(0.3);
		expect(trisOf(o, 'lid').length).toBe(2);
	});

	it('subdivide: the four cells of the nose stay the nose', async () => {
		const { o } = await headWithNose();
		expect(fe.commitFaceOp('subdivide')).toBe(true);
		expectNotLost(o);
		const nose = trisOf(o, 'nose');
		expect(nose.length).toBe(8);
		expect(frontBounds(o, nose)).toEqual({ min: expect.closeTo(0.5, 5), max: expect.closeTo(0.5, 5) });
	});

	it('loop cut: the pieces a cut makes of the nose and the lid stay theirs', async () => {
		const { o } = await headWithNose();
		expect(fe.commitLoopCut(1)).toBe(true);
		expectNotLost(o);
		expect(count(o)).toBeGreaterThan(12);
		const nose = trisOf(o, 'nose');
		expect(nose.length).toBe(4); // the front quad cut in two
		expect(frontBounds(o, nose)).toEqual({ min: expect.closeTo(0.5, 5), max: expect.closeTo(0.5, 5) });
	});

	it('delete: the survivors keep their parts, the deleted nose is an empty part, not a lost one', async () => {
		const { o } = await headWithNose();
		expect(fe.commitFaceOp('delete')).toBe(true);
		expectNotLost(o);
		expect(count(o)).toBe(10);
		expect(trisOf(o, 'nose')).toEqual([]);
		expect(trisOf(o, 'lid').length).toBe(2);
		expect(P.readParts(live(o).geometry).names).toEqual(['nose', 'lid']);
	});

	it('the live adjust (the toolbox drag): preview, settle, cancel and undo keep the parts', async () => {
		const { o } = await headWithNose();
		expect(fe.beginOpAdjust('extrude', { distance: 0.2 })).toBe(true);
		expectNotLost(o);
		expect(trisOf(o, 'nose').length).toBe(10);
		expect(fe.reapplyOpAdjust({ distance: 0.5 })).toBe(true); // a scrub frame
		expectNotLost(o);
		expect(frontBounds(o, trisOf(o, 'nose')).max).toBeCloseTo(1.0, 5);
		expect(fe.settleOpAdjust()).toBe(true);
		expectNotLost(o);
		expect(trisOf(o, 'nose').length).toBe(10);
		expect(fe.cancelOpAdjust()).toBe(true); // the ✕: the box and its two-triangle nose come back
		expect(count(o)).toBe(12);
		expect(trisOf(o, 'nose').length).toBe(2);
		expectNotLost(o);
		faceEditSelectedTris.set(trisOf(o, 'nose'));
		expect(fe.beginOpAdjust('inset', { distance: 0.3 })).toBe(true);
		fe.endOpAdjust();
		expect(trisOf(o, 'nose').length).toBe(10);
		history.undo();
		expect(count(o)).toBe(12);
		expect(trisOf(o, 'nose').length).toBe(2);
		expectNotLost(o);
	});

	it('an edit elsewhere keeps the nose where it was (extrude the back)', async () => {
		const { o, nose } = await headWithNose();
		const before = frontBounds(o, nose);
		const pos = live(o).geometry.toNonIndexed().attributes.position.array;
		const back = [];
		for (let t = 0; t < count(o); t++) if ([0, 1, 2].every((c) => Math.abs(pos[t * 9 + c * 3 + 2] + 0.5) < 1e-6)) back.push(t);
		expect(back.length).toBe(2);
		faceEditSelectedTris.set(back);
		expect(fe.commitFaceOp('extrude', 0.4)).toBe(true);
		expectNotLost(o);
		const after = trisOf(o, 'nose');
		expect(after.length).toBe(2);
		expect(frontBounds(o, after)).toEqual(before);
		expect(trisOf(o, 'lid').length).toBe(2);
	});
});

describe('lost only without an ancestor', () => {
	it('unfoldWith: a triangle with no ancestor is in no part; plain groups come back as they went', () => {
		const f = P.foldGroups(null, 2, [1, 2]);
		// an operator kept triangle 0, made a triangle with no ancestor (slot 0, below the stride) and kept triangle 1
		const groups = [
			{ start: 0, count: 3, materialIndex: f.groups[0].materialIndex },
			{ start: 3, count: 3, materialIndex: 0 },
			{ start: 6, count: 3, materialIndex: f.groups[1].materialIndex }
		];
		const out = P.unfoldWith({ positions: new Float32Array(27), groups }, ['a', 'b']);
		expect(Array.from(out.parts.bits)).toEqual([1, 0, 2]);
		expect(out.groups).toBe(null);
		const plain = { positions: new Float32Array(9), groups: null };
		expect(P.unfoldWith(plain, ['a'])).toBe(plain);
	});

	it('a swap that brought no parts of its own and changed the count still says them lost', async () => {
		const { o } = await headWithNose();
		fe.exitFaceEdit();
		const g = live(o).geometry;
		const { applyMeshGeo } = await import('../../src/lib/meshGeoApply.js');
		applyMeshGeo(o.uuid, g.toNonIndexed().attributes.position.array.slice(0, 9 * 10));
		expect(P.lostPartsOf(live(o).geometry)).toEqual(['nose', 'lid']);
	});
});
