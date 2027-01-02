// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Roadmap 110 (110-mesh-words): edit_mesh's EDGES mode and edge ops, selection by WORDS, the `transform` op, the loop
// cut that goes AROUND an axis, and the pick answered back as data. The handler runs on a real objectsGroup, the real
// history and a recording peer (geometryTools85's harness); the pure core (meshWordsCore) is checked beside it.
// The three scout requests of the lane close the file: one edit_mesh call each, no workaround.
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
const { geometryTool, GEOMETRY_AI_TOOLS } = await import('../../src/lib/ai/geometryTools.js');
const words = await import('../../src/lib/ai/meshWordsCore.js');
const { readTriangles, facePartitionOf, loadKernelOps } = await import('../../src/lib/faceEdit.js');

let sent = [];
let group;

beforeEach(async () => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ send: (m) => sent.push(m) });
	history.undoStack.set([]);
	await loadKernelOps();
});

function prim(geometry, name = 'Thing') {
	const m = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
	m.name = name;
	stampGeometryParams(m);
	group.add(m);
	return m;
}

/** run a tool inside one history batch, as agentCore does per call */
async function call(name, args) {
	history.beginHistoryBatch();
	try {
		return await geometryTool(name, args, () => null);
	} finally {
		history.endHistoryBatch();
	}
}
const edit = (object, args) => call('edit_mesh', { object: object.uuid, ...args });

const keyOf = (v) => `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
const ek = (a, b) => (a < b ? a + '|' + b : b + '|' + a);
/** closed and wound one way: 0 welded edges used other than twice, 0 directed edges walked twice */
function gate(object) {
	const use = new Map();
	const dir = new Set();
	let sameWay = 0;
	let volume = 0;
	for (const t of readTriangles(object.geometry)) {
		volume += t[0].dot(new THREE.Vector3().crossVectors(t[1], t[2])) / 6;
		for (let e = 0; e < 3; e++) {
			const a = keyOf(t[e]);
			const b = keyOf(t[(e + 1) % 3]);
			use.set(ek(a, b), (use.get(ek(a, b)) || 0) + 1);
			if (dir.has(a + '>' + b)) sameWay++;
			dir.add(a + '>' + b);
		}
	}
	let odd = 0;
	for (const n of use.values()) if (n !== 2) odd++;
	return { odd, sameWay, volume };
}
const points = (object) => {
	const seen = new Map();
	for (const t of readTriangles(object.geometry)) for (const v of t) seen.set(keyOf(v), v);
	return [...seen.values()];
};
const topoOf = (object, slots) => {
	const { tris, partition } = facePartitionOf(object.geometry);
	return words.meshTopo(tris, partition, slots);
};
const r3 = (n) => Math.round(n * 1000) / 1000 || 0;

describe('110 mesh-words: the mesh as the words see it (pure core)', () => {
	it('a box: 6 faces, 8 vertices, 12 real edges (no diagonals), each edge with two faces', () => {
		const t = topoOf(prim(new THREE.BoxGeometry(1, 1, 1)));
		expect([t.faces.length, t.vertices.length, t.edges.length]).toEqual([6, 8, 12]);
		expect(t.edges.every((e) => e.faces.length === 2 && e.v.length === 2)).toBe(true);
		expect(t.faceEdges.every((list) => list.length === 4) && t.ringed.every(Boolean)).toBe(true);
		expect(t.faceArea.map(r3)).toEqual([1, 1, 1, 1, 1, 1]);
		expect(t.vertexEdges.every((list) => list.length === 3)).toBe(true);
	});

	it('a face loop goes around: from the top of a box along x it is top, an end, bottom, the other end', () => {
		const t = topoOf(prim(new THREE.BoxGeometry(1, 0.2, 0.2)));
		const top = t.faces.find((f) => f.normal[1] > 0.9).index;
		// the loop AROUND x crosses the edges that run along x
		const pair = words.pairAlong(t, top, 0);
		const loop = words.faceLoop(t, top, pair).map((s) => s.face);
		expect(loop.length).toBe(4);
		expect(loop.every((f) => Math.abs(t.faces[f].normal[0]) < 0.1)).toBe(true);
		// the other one runs over the two end caps
		const other = words.faceLoop(t, top, 1 - pair).map((s) => s.face);
		expect(other.filter((f) => Math.abs(t.faces[f].normal[0]) > 0.9).length).toBe(2);
		// no loop goes around y through the top face (it is square to y)
		expect(words.pairAlong(t, top, 1)).toBe(-1);
	});

	it('an edge loop is the chain end to end, an edge ring the parallel rungs (a 3x3 grid)', () => {
		const t = topoOf(prim(new THREE.PlaneGeometry(3, 3, 3, 3)));
		expect(t.edges.length).toBe(24);
		// an inner edge along x at y = 0.5
		const inner = t.edges.find((e) => Math.abs(e.a[1] - 0.5) < 1e-6 && Math.abs(e.b[1] - 0.5) < 1e-6 && Math.abs(e.a[0] + e.b[0]) < 1e-6).index;
		const loop = words.edgeLoop(t, inner);
		expect(loop.length).toBe(3);
		expect(loop.every((e) => Math.abs(t.edges[e].a[1] - 0.5) < 1e-6 && Math.abs(t.edges[e].b[1] - 0.5) < 1e-6)).toBe(true);
		const ring = words.edgeRing(t, inner);
		expect(ring.length).toBe(4);
		expect(ring.every((e) => Math.abs(t.edges[e].a[0] - t.edges[e].b[0]) > 0.9)).toBe(true);
		// chains: the loop is one open chain of 3; the plane's border one closed loop of 12
		expect(words.edgeChains(t, loop).map((c) => [c.edges.length, c.closed])).toEqual([[3, false]]);
		const border = t.edges.filter((e) => e.faces.length === 1).map((e) => e.index);
		expect(words.edgeChains(t, border).map((c) => [c.edges.length, c.closed, r3(c.length)])).toEqual([[12, true, 12]]);
	});

	it('reads a select with words, and says what is wrong', () => {
		const p = words.parseSelectWords({ mode: 'edges', normal: 'top', border: true, grow: 2, invert: true });
		expect([p.mode, p.words.border, p.words.grow, p.words.invert, p.wordy]).toEqual(['edges', true, 2, true, true]);
		// a word that names its own start needs no filter
		for (const s of [{ loop: 3 }, { ring: 0, mode: 'edges' }, { border: 'top' }, { border: true }, { island: 1 }, { like: 4 }, { world: { box: { min: [0, 0, 0], max: [1, 1, 1] } } }, { newLoop: 1 }])
			expect('error' in words.parseSelectWords(s)).toBe(false);
		// "the top ring of edges" (the scout's own call) is the rim of the faces facing up
		const ring = words.parseSelectWords({ mode: 'edges', ring: 'top' });
		expect([ring.words.border, ring.words.borderNormal, ring.words.ring]).toEqual([true, [0, 1, 0], null]);
		// in faces mode a direction names the axis the loop goes around
		expect(words.parseSelectWords({ all: true, loop: 'x' }).words.loopAxis).toBe(0);
		expect(words.parseSelectWords({ loop: 'top' }, 'edges').words.borderNormal).toEqual([0, 1, 0]);
		expect(words.parseSelectWords({ mode: 'edge', all: true }).error).toMatch(/select\.mode: "faces" \(the default\), "vertices" or "edges"/);
		expect(words.parseSelectWords({ grow: 0, all: true }).error).toMatch(/grow: how many steps/);
		expect(words.parseSelectWords({ loop: 'sideways', all: true }).error).toMatch(/select\.loop/);
		expect(words.parseSelectWords({ like: 'that' }).error).toMatch(/select\.like/);
		expect(words.parseSelectWords({ world: { box: 3 } }).error).toMatch(/WORLD metres/);
		expect(words.parseSelectWords({ invert: true }).error).toMatch(/give indices, normal, box, slot, part or all: true; or a word/);
		expect(words.parseSelectWords({ mode: 'faces', ring: 'top' }).error).toMatch(/ring: an edge word/);
	});

	it('transform: scale, then rotate about the pivot, then the shifts', () => {
		const verts = [{ position: [1, 0, 0], normal: [1, 0, 0] }, { position: [-1, 0, 0], normal: [-1, 0, 0] }];
		const t = (op) => words.transformPoints(verts, words.parseTransform(op)).moved.map((p) => p.map(r3));
		expect(t({ scale: 2 })).toEqual([[2, 0, 0], [-2, 0, 0]]);
		expect(t({ scale: [2, 1, 1], pivot: [1, 0, 0] })).toEqual([[1, 0, 0], [-3, 0, 0]]);
		expect(t({ rotate: { axis: 'y', angle: 90 } })).toEqual([[0, 0, -1], [0, 0, 1]]);
		expect(t({ rotate: { axis: 'z', angle: 90 }, pivot: 'origin', offset: [0, 1, 0] })).toEqual([[0, 2, 0], [0, 0, 0]]);
		expect(t({ along: 'normals', distance: 0.5 })).toEqual([[1.5, 0, 0], [-1.5, 0, 0]]);
		expect(words.parseTransform({}).error).toMatch(/give scale, rotate/);
		expect(words.parseTransform({ rotate: [0, 90, 0] }).error).toMatch(/rotate is \{"axis"/);
		expect(words.parseTransform({ along: 'normals' }).error).toMatch(/needs distance/);
		expect(words.parseTransform({ scale: 2, pivot: 'middle' }).error).toMatch(/pivot is "center"/);
	});
});

describe('110 mesh-words: edit_mesh selects edges, and by words', () => {
	it('"edges" is a mode (it was read as faces without a word), and a wrong mode is said', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		const pick = await edit(box, { select: { mode: 'edges', normal: 'top' }, ops: [] });
		expect([pick.picked.mode, pick.picked.count, pick.edgeCount]).toEqual(['edges', 4, 12]);
		expect((await edit(box, { select: { mode: 'edge', normal: 'top' }, ops: [] })).error).toMatch(/select\.mode/);
		expect((await edit(box, { select: { mode: 'rings', all: true }, ops: [{ op: 'bevel', width: 0.1 }] })).error).toMatch(/select\.mode: "faces" \(the default\), "vertices" or "edges", got "rings"/);
		expect((await edit(box, { ops: [{ op: 'bevel', select: { mode: 'Edges', all: true } }] })).error).toMatch(/ops\[0\]\.select\.mode/);
		expect(get(history.undoStack).length).toBe(0);
	});

	it('the pick comes back as data: count, summary, 20 rows, bounds, length, the loops it holds', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		box.position.set(10, 0, 0);
		const r = (await edit(box, { select: { mode: 'edges', normal: 'top' }, ops: [] })).picked;
		expect(r.summary).toBe('4 of 12 edges, 4 m; 1 closed loop');
		expect(r.items.length).toBe(4);
		expect(Object.keys(r.items[0])).toEqual(['index', 'a', 'b', 'length', 'faces']);
		expect([r.more, r.next, r.length]).toEqual([0, undefined, 4]);
		expect(r.bounds).toEqual({ min: [-0.5, 0.5, -0.5], max: [0.5, 0.5, 0.5] });
		expect(r.worldBounds).toEqual({ min: [9.5, 0.5, -0.5], max: [10.5, 0.5, 0.5] });
		expect(r.loops).toEqual([{ edges: 4, closed: true, length: 4, center: [0, 0.5, 0], edge: r.items[0].index }]);
		// a face pick: its area, and its rim as a loop
		const faces = (await edit(box, { select: { normal: 'top', grow: 1 }, ops: [] })).picked;
		expect([faces.mode, faces.count, faces.area, faces.loops[0].closed, faces.loops[0].edges]).toEqual(['faces', 5, 5, true, 4]);
		expect(faces.summary).toBe('5 of 6 faces, 5 m2; its rim: 1 closed loop');
		// narrow: 20 rows by default, limit up to 100, from = the next page
		const sphere = prim(new THREE.SphereGeometry(1, 16, 12));
		const page = (await edit(sphere, { select: { mode: 'edges', all: true }, ops: [] })).picked;
		expect([page.items.length, page.more, page.next]).toEqual([20, page.count - 20, 20]);
		const next = (await edit(sphere, { select: { mode: 'edges', all: true }, from: page.next, limit: 500, ops: [] })).picked;
		expect([next.items.length, next.items[0].index, next.next]).toEqual([100, 20, 120]);
		// an old-style select keeps its lists and gains the pick's summary (no rows twice)
		const old = await edit(box, { select: { normal: 'top' }, ops: [] });
		// (the old answer as it was: a box corner leans 55 degrees off the top, so the 30 degree default picks no vertex)
		expect([old.selected.faceCount, old.selected.vertexCount, old.picked.count, old.picked.items, old.picked.area]).toEqual([1, 0, 1, undefined, 1]);
	});

	it('border: the rim of the pick; of nothing = the open border; with a direction = the rim of those faces', async () => {
		const cyl = prim(new THREE.CylinderGeometry(0.5, 0.5, 1, 16));
		const t = topoOf(cyl);
		const top = (await edit(cyl, { select: { mode: 'edges', normal: 'top' }, ops: [] })).picked;
		const rim = (await edit(cyl, { select: { mode: 'edges', normal: 'top', border: true }, ops: [] })).picked;
		const word = (await edit(cyl, { select: { mode: 'edges', border: 'top' }, ops: [] })).picked;
		const ring = (await edit(cyl, { select: { mode: 'edges', ring: 'top' }, ops: [] })).picked;
		expect(top.count).toBeGreaterThan(16); // the rim and the cap's spokes
		expect([rim.count, word.count, ring.count]).toEqual([16, 16, 16]);
		expect(rim.loops).toEqual([{ edges: 16, closed: true, length: r3(16 * 2 * 0.5 * Math.sin(Math.PI / 16)), center: [0, 0.5, 0], edge: rim.loops[0].edge }]);
		expect(rim.items.every((e) => e.a[1] === 0.5 && e.b[1] === 0.5 && Math.abs(Math.hypot(e.a[0], e.a[2]) - 0.5) < 2e-3)).toBe(true);
		// a closed mesh has no open border
		expect((await edit(cyl, { select: { mode: 'edges', border: true }, ops: [] })).picked.count).toBe(0);
		// an open one has: a plane's four sides, as edges, as vertices, as faces
		const plane = prim(new THREE.PlaneGeometry(2, 2, 4, 4));
		expect((await edit(plane, { select: { mode: 'edges', border: true }, ops: [] })).picked.summary).toBe('16 of 40 edges, 8 m; 1 closed loop');
		expect((await edit(plane, { select: { mode: 'vertices', border: true }, ops: [] })).picked.count).toBe(16);
		expect((await edit(plane, { select: { all: true, border: true }, ops: [] })).picked.count).toBe(12);
		expect(t.edges.length).toBeGreaterThan(0);
	});

	it('loop and ring; grow, shrink, invert, linked; like; a WORLD box', async () => {
		const plane = prim(new THREE.PlaneGeometry(3, 3, 3, 3));
		const t = topoOf(plane);
		const inner = t.edges.find((e) => Math.abs(e.a[1] - 0.5) < 1e-6 && Math.abs(e.b[1] - 0.5) < 1e-6 && Math.abs(e.a[0] + e.b[0]) < 1e-6).index;
		const pick = async (select, mesh = plane) => (await edit(mesh, { select, ops: [] })).picked;
		expect((await pick({ mode: 'edges', loop: inner })).count).toBe(3);
		expect((await pick({ mode: 'edges', indices: [inner], loop: true })).count).toBe(3);
		expect((await pick({ mode: 'edges', ring: inner })).count).toBe(4);
		// faces: the middle face, grown once = all nine; shrunk back = the middle one; inverted = the other eight
		const middle = t.faces.find((f) => Math.abs(f.centroid[0]) < 1e-6 && Math.abs(f.centroid[1]) < 1e-6).index;
		expect((await pick({ indices: [middle], grow: 1 })).count).toBe(9);
		// shrink drops what touches something unpicked (Edit Mesh's rule: with everything picked nothing does)
		expect((await pick({ all: true, shrink: 1 })).count).toBe(9);
		expect((await pick({ indices: [middle], grow: 1, invert: true })).count).toBe(0);
		const cube = prim(new THREE.BoxGeometry(1, 1, 1));
		expect((await pick({ normal: 'top', grow: 1 }, cube)).count).toBe(5);
		expect((await pick({ normal: 'top', grow: 1, shrink: 1 }, cube)).items.map((f) => r3(f.normal[1]))).toEqual([1]);
		expect((await pick({ indices: [middle], invert: true })).count).toBe(8);
		// a face loop: the row through the middle face along x (the loop around y crosses the edges along y)
		const row = await pick({ indices: [middle], loop: 'y' });
		expect([row.count, row.items.every((f) => Math.abs(f.centroid[1]) < 1e-6)]).toEqual([3, true]);
		// a lone quad lies on two loops: one is taken and the answer says how to name the other
		const lone = await edit(plane, { select: { indices: [middle], loop: true }, ops: [] });
		expect([lone.picked.count, /two loops/.test(lone.note)]).toEqual([3, true]);
		// linked: two boxes in one mesh, one pick, the whole piece
		const a = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
		const b = new THREE.BoxGeometry(1, 1, 1).toNonIndexed().translate(3, 0, 0);
		const both = new THREE.BufferGeometry();
		both.setAttribute('position', new THREE.Float32BufferAttribute([...a.attributes.position.array, ...b.attributes.position.array], 3));
		const two = prim(both);
		expect((await pick({ box: { min: [2, 0.4, -1], max: [4, 1, 1] }, linked: true }, two)).count).toBe(6);
		expect((await pick({ mode: 'vertices', box: { min: [2, 0.4, -1], max: [4, 1, 1] }, linked: true }, two)).count).toBe(8);
		expect((await pick({ mode: 'edges', box: { min: [2, 0.4, -1], max: [4, 1, 1] }, linked: true }, two)).count).toBe(12);
		// like: the faces shaped like this one (sides and area), or by one property
		const slab = prim(new THREE.BoxGeometry(2, 1, 1));
		const st = topoOf(slab);
		const end = st.faces.find((f) => f.normal[0] > 0.9).index;
		expect((await pick({ like: end }, slab)).count).toBe(2);
		expect((await pick({ like: { index: end, by: 'sides' } }, slab)).count).toBe(6);
		expect((await pick({ like: { index: end, by: 'normal' } }, slab)).count).toBe(1);
		const long = st.edges.find((e) => Math.abs(e.a[0] - e.b[0]) > 1.9).index;
		expect((await pick({ mode: 'edges', like: long }, slab)).count).toBe(4);
		expect((await pick({ mode: 'edges', like: { index: long, by: 'direction' } }, slab)).count).toBe(4);
		expect((await pick({ mode: 'vertices', like: 0 }, slab)).count).toBe(8);
		// a WORLD box: the object stands at x = 10, turned a quarter about y; "everything above 0.4 m" is said in world metres
		slab.position.set(10, 0, 0);
		slab.rotation.y = Math.PI / 2;
		const above = await pick({ mode: 'vertices', world: { box: { min: [9, 0.4, -2], max: [11, 2, 2] } } }, slab);
		expect([above.count, above.items.every((v) => v.position[1] === 0.5)]).toEqual([4, true]);
		expect(above.worldBounds).toEqual({ min: [9.5, 0.5, -1], max: [10.5, 0.5, 1] });
		expect((await pick({ mode: 'vertices', world: true, box: { min: [9, 0.4, -2], max: [11, 2, 0] } }, slab)).count).toBe(2);
		// nothing here changed a mesh
		expect(get(history.undoStack).length).toBe(0);
	});

	it('island: the faces of a UV island, numbered as uv_islands numbers them', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		// a three box maps each side onto the whole square: its sides are islands joined at the uv corners
		const all = (await edit(box, { select: { island: 0 }, ops: [] })).picked;
		expect(all.count).toBeGreaterThan(0);
		expect((await edit(box, { select: { island: 99 }, ops: [] })).error).toMatch(/island: 99 out of range; island numbers from uv_islands, 0 to/);
		const bare = new THREE.BufferGeometry();
		bare.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
		expect((await edit(prim(bare), { select: { island: 0 }, ops: [] })).error).toMatch(/no texture coordinates/);
	});
});

describe('110 mesh-words: the edge ops', () => {
	it('bevel on edges that stand alone takes the single-edge bevel; a run is one bevel', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		const t = topoOf(box);
		const upright = t.edges.filter((e) => Math.abs(e.a[1] - e.b[1]) > 0.9).map((e) => e.index);
		const r = await edit(box, { select: { mode: 'edges', indices: upright }, ops: [{ op: 'bevel', width: 0.1 }] });
		expect(r.updated[0].ops[0]).toEqual({ op: 'bevel', edges: 4, note: 'bevelled 4 edges in 1 segment' });
		expect(gate(box)).toMatchObject({ odd: 0, sameWay: 0 });
		expect(r.changed.counts.before).toEqual({ faces: 6, vertices: 8, triangles: 12 });
		expect(r.changed.counts.after.vertices).toBe(16);
		expect(r.changed.bounds.after).toEqual(r.changed.bounds.before);
		expect(get(history.undoStack).length).toBe(1);
		history.undo();
		expect(readTriangles(box.geometry).length).toBe(12);
	});

	it('bevel says what it skipped, and refuses what it cannot do with nothing changed', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		const all = await edit(box, { select: { mode: 'edges', all: true }, ops: [{ op: 'bevel', width: 0.1 }] });
		expect(all.error).toMatch(/bevel: three or more of the picked edges meet at one vertex \(12 edges\)/);
		const plane = prim(new THREE.PlaneGeometry(1, 1, 2, 2));
		expect((await edit(plane, { select: { mode: 'edges', border: true }, ops: [{ op: 'bevel', width: 0.1 }] })).error).toMatch(/a face on one side only/);
		expect(get(history.undoStack).length).toBe(0);
		// a thin box: the width is held under the shortest edge and the answer says so
		const thin = prim(new THREE.BoxGeometry(1, 0.1, 1));
		const r = await edit(thin, { select: { mode: 'edges', normal: 'top' }, ops: [{ op: 'bevel', width: 0.5 }] });
		expect(r.updated[0].ops[0].note).toBe('bevelled 4 edges in 1 segment, width held to 0.045 m (under the shortest edge there)');
	});

	it('dissolve, subdivide, slide, extrude, fill, delete: each through the toolbox\'s own operator', async () => {
		// dissolve the middle line of a 2x1 plane: one face left; a model corner is refused
		const plane = prim(new THREE.PlaneGeometry(2, 1, 2, 1));
		const mid = topoOf(plane).edges.find((e) => e.faces.length === 2).index;
		const d = await edit(plane, { select: { mode: 'edges', indices: [mid] }, ops: [{ op: 'dissolve' }] });
		expect([d.updated[0].ops[0].note, d.updated[0].faces]).toEqual(['dissolved 1 edge', 1]);
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		expect((await edit(box, { select: { mode: 'edges', indices: [0] }, ops: [{ op: 'dissolve' }] })).error).toMatch(/COPLANAR/);
		// subdivide: a vertex at the middle, the two halves stay selected for the next op
		const s = await edit(box, { select: { mode: 'edges', indices: [0] }, ops: [{ op: 'subdivide' }, { op: 'transform', offset: [0, 0, 0.001] }] });
		expect(s.error).toBe(undefined);
		expect(s.updated[0].ops).toEqual([{ op: 'subdivide', edges: 1, note: 'split 1 edge at the middle' }, { op: 'transform', edges: 2, on: 'previous', pivot: s.updated[0].ops[1].pivot, vertices: 3 }]);
		expect(s.changed.counts.after.vertices).toBe(9);
		// slide a loop of a 3-segment box toward its neighbour
		const bar = prim(new THREE.BoxGeometry(3, 1, 1, 3, 1, 1));
		const bt = topoOf(bar);
		const ringEdge = bt.edges.find((e) => Math.abs(e.a[0] - 0.5) < 1e-6 && Math.abs(e.b[0] - 0.5) < 1e-6).index;
		const sl = await edit(bar, { select: { mode: 'edges', loop: ringEdge }, ops: [{ op: 'slide', factor: 0.5 }] });
		expect(sl.updated[0].ops[0]).toEqual({ op: 'slide', edges: 4, note: 'slid 4 vertices' });
		expect(points(bar).filter((v) => Math.abs(v.x - 0.5) < 1e-4).length).toBe(0);
		expect(gate(bar)).toMatchObject({ odd: 0, sameWay: 0 });
		expect((await edit(bar, { select: { mode: 'edges', loop: ringEdge }, ops: [{ op: 'slide' }] })).error).toMatch(/slide: factor from -1 to 1/);
		// extrude: the open border of a plane grows a strip; an inner edge does not
		const sheet = prim(new THREE.PlaneGeometry(1, 1, 1, 1));
		const ex = await edit(sheet, { select: { mode: 'edges', border: true, box: { min: [-1, 0.4, -1], max: [1, 1, 1] } }, ops: [{ op: 'extrude', distance: 0.5 }, { op: 'transform', offset: [0, 0.25, 0] }] });
		expect(ex.error).toBe(undefined);
		expect(ex.updated[0].ops.map((o) => [o.op, o.edges, o.on])).toEqual([['extrude', 1, undefined], ['transform', 1, 'previous']]);
		expect(ex.updated[0].triangles).toBe(4);
		expect((await edit(box, { select: { mode: 'edges', indices: [5] }, ops: [{ op: 'extrude', distance: 0.2 }] })).error).toMatch(/extrudes from a BORDER/);
		// fill: delete the top of a box, then close the hole from one of its border edges
		const open = prim(new THREE.BoxGeometry(1, 1, 1));
		const f = await edit(open, { ops: [{ op: 'delete', select: { normal: 'top' } }, { op: 'fill', select: { mode: 'edges', border: true } }] });
		expect(f.updated[0].ops.map((o) => o.op + ':' + (o.note ?? ''))).toEqual(['delete:', 'fill:filled a 4-edge hole']);
		expect(gate(open)).toMatchObject({ odd: 0, sameWay: 0 });
		// delete: the faces along an edge go
		const cut = prim(new THREE.BoxGeometry(1, 1, 1));
		const del = await edit(cut, { select: { mode: 'edges', indices: [0] }, ops: [{ op: 'delete' }] });
		expect(del.updated[0].faces).toBe(4);
		// an op of another mode is named
		expect((await edit(box, { select: { mode: 'edges', all: true }, ops: [{ op: 'inset', amount: 0.2 }] })).error).toMatch(/"inset" is not a edges op — edges: bevel, dissolve, slide, extrude, subdivide, fill, delete, transform/);
		expect((await edit(box, { select: { mode: 'faces', all: true }, ops: [{ op: 'slide', factor: 0.5 }] })).error).toMatch(/"slide" is not a faces op/);
	});

	it('a failed op takes the whole call back, edge ops included', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		const before = readTriangles(box.geometry).length;
		const r = await edit(box, { ops: [{ op: 'bevel', select: { mode: 'edges', normal: 'top' }, width: 0.1 }, { op: 'dissolve', select: { mode: 'edges', indices: [0] } }, { op: 'fill', select: { mode: 'edges', indices: [1] } }] });
		expect([r.error !== undefined, r.rolledBack]).toEqual([true, true]);
		expect(readTriangles(box.geometry).length).toBe(before);
	});
});

describe('110 mesh-words: transform and the loop cut that goes around', () => {
	it('transform moves the picked elements\' vertices, in every mode, as one undo step', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		// faces: the top, scaled to half about its own middle: a frustum
		const r = await edit(box, { select: { normal: 'top' }, ops: [{ op: 'transform', scale: 0.5 }] });
		expect(r.updated[0].ops[0]).toEqual({ op: 'transform', faces: 1, pivot: [0, 0.5, 0], vertices: 4 });
		expect(points(box).filter((v) => v.y > 0.4).map((v) => [Math.abs(v.x), v.y, Math.abs(v.z)])).toEqual([[0.25, 0.5, 0.25], [0.25, 0.5, 0.25], [0.25, 0.5, 0.25], [0.25, 0.5, 0.25]]);
		expect(r.changed.bounds.before).toEqual(r.changed.bounds.after);
		expect(sent.filter((m) => m.type === 'meshgeo').length).toBe(1);
		history.undo();
		expect(Math.max(...points(box).filter((v) => v.y > 0.4).map((v) => v.x))).toBe(0.5);
		// vertices: turned a quarter about y around the object's origin; edges: along their normals
		await edit(box, { select: { mode: 'vertices', normal: 'top', angle: 60 }, ops: [{ op: 'transform', rotate: { axis: 'y', angle: 45 }, pivot: 'origin' }] });
		expect(r3(Math.max(...points(box).filter((v) => v.y > 0.4).map((v) => v.x)))).toBe(0.707);
		const bar = prim(new THREE.BoxGeometry(1, 0.2, 0.2));
		const out = await edit(bar, { select: { mode: 'edges', box: { min: [0.4, -1, -1], max: [0.6, 1, 1] } }, ops: [{ op: 'transform', along: 'normals', distance: 0.1 }] });
		expect(out.updated[0].ops[0]).toMatchObject({ op: 'transform', edges: 4, vertices: 4 });
		expect(out.changed.bounds.after.max[0]).toBeGreaterThan(0.55);
		// scale 0 on an axis flattens the pick onto the pivot
		const flat = prim(new THREE.SphereGeometry(1, 8, 6));
		await edit(flat, { select: { mode: 'vertices', box: { min: [-2, 0.1, -2], max: [2, 2, 2] } }, ops: [{ op: 'transform', scale: [1, 0, 1], pivot: [0, 0.5, 0] }] });
		expect(points(flat).filter((v) => v.y > 0.1).every((v) => Math.abs(v.y - 0.5) < 1e-4)).toBe(true);
		// a wrong transform is said before anything runs
		const n = get(history.undoStack).length;
		expect((await edit(box, { select: { all: true }, ops: [{ op: 'extrude', distance: 0.1, select: { normal: 'top' } }, { op: 'transform' }] })).error).toMatch(/ops\[1\] transform: give scale/);
		expect(get(history.undoStack).length).toBe(n);
	});

	it('loop_cut around an axis: closed loops, no loose vertices; the old loop cut is as it was', async () => {
		const arm = prim(new THREE.BoxGeometry(1, 0.2, 0.2));
		const r = await edit(arm, { ops: [{ op: 'loop_cut', around: 'x', cuts: 3 }] });
		expect(r.updated[0].ops[0]).toEqual({ op: 'loop_cut', faces: 6, newLoops: 3, note: '3 loops around x through 4 quads' });
		expect([r.updated[0].faces, r.changed.counts.after.vertices]).toEqual([18, 20]);
		expect(gate(arm)).toMatchObject({ odd: 0, sameWay: 0 });
		// three rings at x = -0.25, 0, 0.25, four corners each
		const xs = points(arm).map((v) => r3(v.x));
		for (const x of [-0.25, 0, 0.25]) expect(xs.filter((n) => n === x).length).toBe(4);
		// each new loop is a closed loop of four edges, picked by number from the low end of the axis
		const t = topoOf(arm);
		const loop = (await edit(arm, { select: { mode: 'edges', box: { min: [-0.001, -1, -1], max: [0.001, 1, 1] } }, ops: [] })).picked;
		expect(loop.loops).toEqual([{ edges: 4, closed: true, length: 0.8, center: [0, 0, 0], edge: loop.loops[0].edge }]);
		expect(t.edges.length).toBe(36);
		// one cut, placed: 0.25 from the low end of x
		const one = prim(new THREE.BoxGeometry(1, 0.2, 0.2));
		await edit(one, { select: { normal: 'top' }, ops: [{ op: 'loop_cut', around: 'x', amount: 0.25 }] });
		expect(points(one).filter((v) => r3(v.x) === -0.25).length).toBe(4);
		expect(gate(one)).toMatchObject({ odd: 0, sameWay: 0 });
		// through: the loops cross that edge's ring (here: around y, through an upright edge of a box)
		const box = prim(new THREE.BoxGeometry(1, 1, 1));
		const upright = topoOf(box).edges.find((e) => Math.abs(e.a[1] - e.b[1]) > 0.9).index;
		const th = await edit(box, { ops: [{ op: 'loop_cut', through: upright, cuts: 2 }] });
		expect(th.updated[0].ops[0].note).toBe('2 loops across that edge\'s ring through 4 quads');
		expect(points(box).filter((v) => Math.abs(Math.abs(v.y) - 1 / 6) < 1e-3).length).toBe(8);
		expect(gate(box)).toMatchObject({ odd: 0, sameWay: 0 });
		// refusals: an axis no picked quad runs along; an edge that does not exist; a wrong axis
		expect((await edit(prim(new THREE.BoxGeometry(1, 1, 1)), { select: { normal: 'right' }, ops: [{ op: 'loop_cut', around: 'x' }] })).error).toMatch(/no picked quad has edges running along x/);
		expect((await edit(box, { ops: [{ op: 'loop_cut', through: 999 }] })).error).toMatch(/edge 999 does not exist/);
		expect((await edit(box, { ops: [{ op: 'loop_cut', around: 'up' }] })).error).toMatch(/around is "x", "y" or "z"/);
		// Edit Mesh's own Loop cut is unchanged: across the walk, the flanking faces keep their edge
		const old = prim(new THREE.BoxGeometry(1, 0.2, 0.2));
		const o = await edit(old, { select: { normal: 'top' }, ops: [{ op: 'loop_cut', cuts: 3 }] });
		expect(o.updated[0].ops[0].note).toBe('3 loops across 4 quads');
		expect(gate(old).odd).toBeGreaterThan(0);
	});

	it('newLoop: the n-th loop the last loop cut made, for the next op of the same call', async () => {
		const arm = prim(new THREE.BoxGeometry(1, 0.2, 0.2));
		const r = await edit(arm, { ops: [{ op: 'loop_cut', around: 'x', cuts: 3 }, { op: 'transform', select: { mode: 'edges', newLoop: 2 }, scale: [1, 2, 2] }] });
		expect(r.updated[0].ops[1]).toEqual({ op: 'transform', edges: 4, pivot: [0.25, 0, 0], vertices: 4 });
		expect((await edit(arm, { ops: [{ op: 'transform', select: { mode: 'edges', newLoop: 0 }, scale: 2 }] })).error).toMatch(/no loop_cut with around \/ through ran before this op/);
		expect((await edit(arm, { ops: [{ op: 'loop_cut', around: 'x', select: { all: true } }, { op: 'transform', select: { mode: 'edges', newLoop: 3 }, scale: 2 }] })).error).toMatch(/the last loop_cut made 1 loop \(0\)/);
	});
});

describe('110 mesh-words: the scout\'s requests, one call each', () => {
	it('request 1: "bevel the top edges of this box"', async () => {
		const box = prim(new THREE.BoxGeometry(1, 1, 1), 'Box');
		// the call the scout made first (n4), word for word: it used to raise the top face 10 cm and say ok
		const r = await edit(box, { select: { mode: 'edges', normal: 'top' }, ops: [{ op: 'bevel', width: 0.1, segments: 2 }] });
		expect(r.updated[0].ops).toEqual([{ op: 'bevel', edges: 4, note: 'bevelled 4 edges in 2 segments' }]);
		// read from `changed`, no picture: the box kept its size and gained the strips
		expect(r.changed.bounds.after).toEqual({ min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] });
		expect(r.changed.counts).toEqual({ before: { faces: 6, vertices: 8, triangles: 12 }, after: { faces: 14, vertices: 16, triangles: 28 } });
		expect(gate(box)).toMatchObject({ odd: 0, sameWay: 0 });
		const pts = points(box);
		expect(Math.max(...pts.filter((v) => v.y > 0.4999).map((v) => Math.abs(v.x)))).toBeCloseTo(0.4, 4);
		expect(Math.max(...pts.filter((v) => Math.abs(v.x) > 0.4999).map((v) => v.y))).toBeCloseTo(0.4, 4);
		expect(get(history.undoStack).length).toBe(1);
		history.undo();
		expect(readTriangles(box.geometry).length).toBe(12);
	});

	it('request 6: "select the top ring of edges on this cylinder and bevel it 2 cm"', async () => {
		const cyl = prim(new THREE.CylinderGeometry(0.5, 0.5, 1, 16), 'Cylinder');
		// the scout's own call (n61): select {mode: "edges", ring: "top"} was refused
		const r = await edit(cyl, { select: { mode: 'edges', ring: 'top' }, ops: [{ op: 'bevel', width: 0.02 }] });
		expect(r.updated[0].ops).toEqual([{ op: 'bevel', edges: 16, note: 'bevelled 16 edges in 1 segment' }]);
		expect(gate(cyl)).toMatchObject({ odd: 0, sameWay: 0 });
		expect(r.changed.bounds.after).toEqual(r.changed.bounds.before);
		const pts = points(cyl);
		// a 2 cm chamfer: the wall's top 2 cm down, the cap's rim about 2 cm in (measured across each rim edge)
		expect(Math.max(...pts.filter((v) => Math.hypot(v.x, v.z) > 0.4999).map((v) => v.y))).toBeCloseTo(0.48, 3);
		const capRim = Math.max(...pts.filter((v) => v.y > 0.4999).map((v) => Math.hypot(v.x, v.z)));
		expect(capRim).toBeGreaterThan(0.47);
		expect(capRim).toBeLessThan(0.485);
		expect(get(history.undoStack).length).toBe(1);
	});

	it('request 7: "add three loop cuts around the arm and pull the middle one out"', async () => {
		const arm = prim(new THREE.BoxGeometry(1, 0.2, 0.2), 'Arm');
		const r = await edit(arm, { ops: [{ op: 'loop_cut', around: 'x', cuts: 3 }, { op: 'transform', select: { mode: 'edges', newLoop: 1 }, scale: [1, 1.5, 1.5] }] });
		expect(r.updated[0].ops).toEqual([
			{ op: 'loop_cut', faces: 6, newLoops: 3, note: '3 loops around x through 4 quads' },
			{ op: 'transform', edges: 4, pivot: [0, 0, 0], vertices: 4 }
		]);
		expect(gate(arm)).toMatchObject({ odd: 0, sameWay: 0 });
		// three clean rings, the middle one 1.5 times as wide; the ends as they were
		const ringAt = (x) => points(arm).filter((v) => r3(v.x) === x).map((v) => [r3(Math.abs(v.y)), r3(Math.abs(v.z))]);
		expect(ringAt(0)).toEqual([[0.15, 0.15], [0.15, 0.15], [0.15, 0.15], [0.15, 0.15]]);
		for (const x of [-0.5, -0.25, 0.25, 0.5]) expect(ringAt(x)).toEqual([[0.1, 0.1], [0.1, 0.1], [0.1, 0.1], [0.1, 0.1]]);
		expect(r.changed.bounds).toEqual({ before: { min: [-0.5, -0.1, -0.1], max: [0.5, 0.1, 0.1] }, after: { min: [-0.5, -0.15, -0.15], max: [0.5, 0.15, 0.15] } });
		expect(r.changed.counts.after).toEqual({ faces: 18, vertices: 20, triangles: 36 });
		expect(get(history.undoStack).length).toBe(1);
		history.undo();
		expect(readTriangles(arm.geometry).length).toBe(12);
	});
});

describe('110 mesh-words: ui_state.editing, the person\'s own pick as data', () => {
	it('answers the open mesh, its mode, the armed tool and the pick; nothing when no mesh is open', async () => {
		const { meshEditingView } = await import('../../src/lib/ai/geometryTools.js');
		const editingView = async () => {
			const v = await meshEditingView();
			return v ? { ...v, object: { uuid: v.object, name: group.getObjectByProperty('uuid', v.object)?.name } } : null;
		};
		const state = await import('../../src/lib/faceEditState.js');
		expect(await editingView()).toBe(null);
		const box = prim(new THREE.BoxGeometry(1, 1, 1), 'Crate');
		box.position.set(0, 2, 0);
		const t = topoOf(box);
		const top = t.faces.find((f) => f.normal[1] > 0.9);
		// faces: the session's pick is triangles; the answer is the faces they make, numbered as edit_mesh numbers them
		state.faceEditObject.set(box.uuid);
		state.faceEditSubmode.set('faces');
		state.faceEditSelectedTris.set([...top.tris]);
		state.faceEditOp.set('extrude');
		let e = await editingView();
		expect([e.object.uuid, e.object.name, e.mode, e.tool]).toEqual([box.uuid, 'Crate', 'faces', 'extrude']);
		expect([e.picked.count, e.picked.items[0].index, e.picked.area, e.picked.summary]).toEqual([1, top.index, 1, '1 of 6 faces, 1 m2; its rim: 1 closed loop']);
		expect(e.picked.worldBounds).toEqual({ min: [-0.5, 2.5, -0.5], max: [0.5, 2.5, 0.5] });
		expect(e.counts).toEqual({ faces: 6, edges: 12, vertices: 8 });
		// half a quad is not a face
		state.faceEditSelectedTris.set([top.tris[0]]);
		expect((await editingView()).picked.count).toBe(0);
		// edges: the session's welded keys, as edge numbers; the same numbers an edit_mesh select takes
		state.faceEditSubmode.set('edges');
		const rim = t.faceEdges[top.index];
		state.edgeEditSelected.set(rim.map((i) => t.edges[i].key));
		e = await editingView();
		expect([e.mode, e.tool, e.picked.count, e.picked.loops[0].closed, e.picked.items.map((r) => r.index)]).toEqual(['edges', undefined, 4, true, [...rim].sort((a, b) => a - b)]);
		const same = await edit(box, { select: { mode: 'edges', indices: e.picked.items.map((r) => r.index) }, ops: [] });
		expect(same.picked.summary).toBe(e.picked.summary);
		// closed again
		state.faceEditObject.set(null);
		state.faceEditSubmode.set('faces');
		state.edgeEditSelected.set([]);
		state.faceEditSelectedTris.set([]);
		expect(await editingView()).toBe(null);
	});
});

describe('110 mesh-words: the tool text', () => {
	it('names the new mode, ops and words, and no longer asks for a picture after each change', () => {
		const tool = GEOMETRY_AI_TOOLS.find((t) => t.function.name === 'edit_mesh').function;
		expect(tool.parameters.properties.select.properties.mode.enum).toEqual(['faces', 'vertices', 'edges']);
		for (const op of ['transform', 'slide', 'fill', 'dissolve']) expect(tool.parameters.properties.ops.items.properties.op.enum).toContain(op);
		for (const word of ['loop', 'ring', 'border', 'grow', 'shrink', 'invert', 'linked', 'island', 'world', 'like', 'newLoop']) expect(tool.parameters.properties.select.description).toContain(word);
		// terse-changed-readers (#970): the text promises what the short block carries (the row's triangles; numbers only with verbose)
		expect(tool.description).toMatch(/An edit answers the triangles of each updated row and a short changed \(verbose: true adds/);
		expect(tool.description).not.toMatch(/answers changed: the faces/);
		expect(tool.description).not.toMatch(/screenshot after/i);
	});
});
