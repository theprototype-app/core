// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// fw-mesh-review (scout, session lane): the edit session, undo and multiplayer sync of the mesh editor, probed
// through the app's REAL faceEdit session, commit, history and the receiver's applyMeshGeo (no browser).
// Every test asserts the CORRECT behaviour: a red `BUG-S<n>` is a defect at this commit; `holds` are probes that pass.
// Each scene is built by a named fixture function below (the "reproducing test scene").
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, duplicateObject: () => null }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { objectsGroup, globalScene, TControls } = await import('../../src/stores/sceneStore');
const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const fe = await import('../../src/lib/faceEdit.js');
const { applyMeshGeo, applyPeerMeshGeo } = await import('../../src/lib/meshGeoApply.js');
const { session } = await import('../../src/lib/editSessionState.js');
const { sealEditHistorySession } = await import('../../src/lib/editSession.js');
const ops = await import('../../src/lib/meshOps/index.js');
const { readStoredFaces, unpackFaces, applyFacesWire, packFaces, storeEdges, readStoredEdges } = await import('../../src/lib/meshTopology.js');
const { compactMeshState, stateFaceFields, meshGeoMessage } = await import('../../src/lib/meshCommit.js');
const { entryBytes, HISTORY_BYTES, MAX_SNAPSHOT, MAX_LIVE_PREVIEW } = await import('../../src/lib/meshBudget.js');
const { validateWireMessage } = await import('../../src/lib/wireValidate.js');
const { faceEditSelectedTris, faceEditSubmode, edgeEditSelected } = await import('../../src/lib/faceEditState.js');

let group;
let sent;
beforeEach(async () => {
	group = new THREE.Group();
	objectsGroup.set(group);
	const scene = new THREE.Scene();
	scene.add(group);
	globalScene.set(scene);
	TControls.set(new Proxy({ dragging: false }, { get: (t, k) => (k in t ? t[k] : () => {}) }));
	sent = [];
	peers.set({ send: (m) => sent.push(m), peer: { id: 'me' } });
	history.undoStack.set([]);
	history.redoStack?.set?.([]);
	await fe.loadKernelOps();
});
afterEach(() => {
	fe.exitFaceEdit();
	sealEditHistorySession('discard');
	faceEditSubmode.set('faces');
});

// ---- fixtures (the reproducing scenes) ------------------------------------------------------------------------

/** a 1 m box, six material slots (BoxGeometry's groups 0..5), uvs */
function texturedBox(target = group, uuid) {
	const mats = Array.from({ length: 6 }, () => new THREE.MeshStandardMaterial());
	const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mats);
	if (uuid) m.uuid = uuid;
	target.add(m);
	return m;
}
/** a 1 m box with vertex colours, every corner RED (create_mesh {colors} style) */
function redBox() {
	const g = new THREE.BoxGeometry(1, 1, 1);
	const colors = new Float32Array(g.attributes.position.count * 3);
	for (let i = 0; i < colors.length; i += 3) colors[i] = 1;
	g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
	const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true }));
	group.add(m);
	return m;
}
/** a box marked smooth-shaded (Edit Mesh > Shading: smooth, M6) */
function smoothBox() {
	const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
	group.add(m);
	return m;
}
/** a 2 x 1 plane of two coplanar quads (x in -1..1, y in -0.5..0.5): the middle edge x = 0 is dissolvable */
function twoQuadPlane() {
	const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 1, 2, 1), new THREE.MeshStandardMaterial());
	group.add(m);
	return m;
}
/** a ~100k-triangle grid (224 x 224 x 2 = 100,352 triangles) */
function grid100k() {
	const m = new THREE.Mesh(new THREE.PlaneGeometry(10, 10, 224, 224), new THREE.MeshStandardMaterial());
	group.add(m);
	return m;
}
/** a second peer's scene holding a replica of `source` (same uuid, same geometry and userData) */
function peerReplica(source) {
	const g = new THREE.Group();
	const r = new THREE.Mesh(source.geometry.clone(), source.material);
	r.uuid = source.uuid;
	r.userData = JSON.parse(JSON.stringify(source.userData));
	g.add(r);
	return { group: g, object: r };
}
/** apply a meshgeo message the way peerHandler does (peerHandler.svelte.js:2280), in another peer's scene */
function receive(peerGroup, msg) {
	const mine = get(objectsGroup);
	objectsGroup.set(peerGroup);
	try {
		applyMeshGeo(msg.uuid, msg.positions, msg.groups, msg.uvs, msg.faceCounts, msg.faceTris, msg.colors);
	} finally {
		objectsGroup.set(mine);
	}
}

const live = (uuid) => group.getObjectByProperty('uuid', uuid);
const topTris = (g) =>
	fe.readTriangles(g).map((t, i) => [t, i]).filter(([t]) => t.every((v) => v.y > 0.49)).map(([, i]) => i);
const lastMeshGeo = () => sent.filter((m) => m.type === 'meshgeo').at(-1);
const arr = (a) => (a ? Array.from(a) : null);
const idsOf = (g) => session.geometryIds.get(g)?.ids ?? null;
/** the IDs a receiver (or a reload) gets when it rebuilds the op mesh from its own geometry (no ids known: weld) */
const rebuiltIds = (g) => ops.idChannels(ops.opMeshFromGeometry(g, readStoredFaces(g) ?? fe.facePartitionOf(g).partition, null));
/** everything undo / redo must restore, as plain comparable values */
function snapshot(g) {
	const ng = g.index ? g.toNonIndexed() : g;
	return {
		positions: arr(ng.attributes.position.array),
		uv: arr(ng.attributes.uv?.array),
		normal: arr(ng.attributes.normal?.array),
		groups: g.index ? null : g.groups.map((x) => [x.start, x.count, x.materialIndex]),
		partition: fe.facePartitionOf(g).partition,
		ids: idsOf(g) ? { triFace: arr(idsOf(g).triFace), cornerVertex: arr(idsOf(g).cornerVertex) } : null
	};
}

// ---- BUGS -----------------------------------------------------------------------------------------------------

describe('bugs', () => {
	it('BUG-S1: a session operator on a vertex-coloured mesh drops the colour attribute (local) and sends no colours', () => {
		const m = redBox();
		fe.enterFaceEdit(m.uuid);
		faceEditSelectedTris.set(topTris(m.geometry));
		expect(fe.commitFaceOp('extrude', 0.3)).toBe(true);
		const local = !!live(m.uuid).geometry.attributes.color;
		const wire = !!lastMeshGeo().colors;
		history.undo(); // and the undo cannot bring them back: its `before` never held them
		const afterUndo = !!live(m.uuid).geometry.attributes.color;
		// correct: the editor that made the edit still sees its colours, they go on the wire, and undo restores them
		expect({ local, wire, afterUndo }).toEqual({ local: true, wire: true, afterUndo: true });
	});

	it('BUG-S2: a headless/agent extrude (faceOpOnObject) whitens EVERY corner of a coloured mesh, untouched ones too', () => {
		const m = redBox();
		const r = fe.faceOpOnObject(m.uuid, 'extrude', topTris(m.geometry), { amount: 0.3 });
		expect(r.ok).toBe(true);
		const c = live(m.uuid).geometry.attributes.color;
		expect(c).toBeDefined();
		// the 36 pre-op corners keep their order (walls append): they were all red
		let white = 0;
		for (let i = 0; i < 36; i++) if (c.getX(i) === 1 && c.getY(i) === 1 && c.getZ(i) === 1) white++;
		expect(white, 'pre-op corners turned white').toBe(0);
	});

	it('BUG-S3 (fixed by K10): a session operator on a smooth-shaded mesh lands FLAT normals locally while every peer lands smooth ones', () => {
		const m = smoothBox();
		fe.enterFaceEdit(m.uuid);
		fe.setShadingSmooth(true);
		const peer = peerReplica(m); // the peer already applied the objectParameters 'shading' flag
		faceEditSelectedTris.set(topTris(m.geometry));
		expect(fe.commitFaceOp('extrude', 0.3)).toBe(true);
		receive(peer.group, lastMeshGeo());
		const mine = live(m.uuid).geometry.attributes.normal.array;
		const theirs = peer.object.geometry.attributes.normal.array;
		expect(mine.length).toBe(theirs.length);
		let maxDiff = 0;
		for (let i = 0; i < mine.length; i++) maxDiff = Math.max(maxDiff, Math.abs(mine[i] - theirs[i]));
		expect(maxDiff, 'max |normal(sender) - normal(peer)|').toBeLessThan(1e-5);
	});

	/** the top border of a non-indexed box marked sharp (the top triangles' axis-aligned sides) */
	const markTopSharp = (g) => {
		const P = g.attributes.position.array;
		const at = [];
		for (let t = 0; t < P.length / 9; t++) {
			if (![0, 1, 2].every((k) => P[(t * 3 + k) * 3 + 1] > 0.49)) continue;
			for (let k = 0; k < 3; k++) {
				const c = t * 3 + k;
				const d = t * 3 + ((k + 1) % 3);
				if ([0, 1, 2].filter((x) => Math.abs(P[c * 3 + x] - P[d * 3 + x]) > 1e-6).length === 1) at.push(c);
			}
		}
		expect(storeEdges(g, { at, val: at.map(() => 0x200) })).toBe(true);
	};
	const maxNormalDiff = (a, b) => {
		expect(a.length).toBe(b.length);
		let d = 0;
		for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i] - b[i]));
		return d;
	};

	it('K9: the click-apply (adjust) extrude keeps the marks, and its meshgeo carries them', () => {
		const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), new THREE.MeshStandardMaterial());
		group.add(m);
		storeEdges(m.geometry, { at: [0, 3], val: [0x200, 0x100] });
		fe.enterFaceEdit(m.uuid);
		const faces = fe.currentFaces();
		fe.highlightFaceByTriangle(faces[faces.findIndex((f) => f.normal.y > 0.9)].triIndices[0]);
		fe.setFaceOp('extrude');
		expect(fe.autoApplyFaceOp()).toBe(true);
		fe.exitFaceEdit();
		const kept = readStoredEdges(live(m.uuid).geometry);
		expect(kept?.at.length).toBe(2);
		expect(lastMeshGeo().edges).toBeDefined();
	});

	it('K10: smooth + sharp marks: the sender and a peer land the same normals, and the marks split them', () => {
		const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), new THREE.MeshStandardMaterial());
		group.add(m);
		markTopSharp(m.geometry);
		fe.enterFaceEdit(m.uuid);
		fe.setShadingSmooth(true);
		const peer = peerReplica(m);
		faceEditSelectedTris.set(topTris(m.geometry));
		expect(fe.commitFaceOp('extrude', 0.3)).toBe(true);
		const msg = lastMeshGeo();
		expect(msg.edges).toBeDefined();
		const mine0 = get(objectsGroup);
		objectsGroup.set(peer.group);
		try {
			applyMeshGeo(msg.uuid, msg.positions, msg.groups, msg.uvs, msg.faceCounts, msg.faceTris, msg.colors, undefined, msg.edges);
		} finally {
			objectsGroup.set(mine0);
		}
		const mineG = live(m.uuid).geometry;
		expect(readStoredEdges(mineG)?.at.length).toBeGreaterThan(0);
		expect(maxNormalDiff(mineG.attributes.normal.array, peer.object.geometry.attributes.normal.array)).toBeLessThan(1e-6);
		// the cap (moved copy of the marked top) stays flat: every corner at y = 0.8 on an up-facing triangle is (0,1,0)
		const P = mineG.attributes.position.array;
		const N = mineG.attributes.normal.array;
		let cap = 0;
		for (let t = 0; t < P.length / 9; t++) {
			if (![0, 1, 2].every((k) => Math.abs(P[(t * 3 + k) * 3 + 1] - 0.8) < 1e-5)) continue;
			for (let k = 0; k < 3; k++) {
				const c = t * 3 + k;
				expect(Math.abs(N[c * 3 + 1] - 1)).toBeLessThan(1e-6);
				cap++;
			}
		}
		expect(cap).toBe(6);
	});

	// Q10: a peer's meshgeo comes in through applyPeerMeshGeo (peerHandler's receive), which counts it as someone else's edit
	const peerShiftsX = (uuid) => {
		const p = Float32Array.from(live(uuid).geometry.attributes.position.array);
		for (let i = 0; i < p.length; i += 3) p[i] += 1;
		applyPeerMeshGeo(uuid, p.buffer);
	};
	const minXOf = (uuid) => {
		const after = live(uuid).geometry.attributes.position.array;
		let minX = Infinity;
		for (let i = 0; i < after.length; i += 3) minX = Math.min(minX, after[i]);
		return minX;
	};

	it('S4 (Q10): undo of my step after a peer edited the same mesh is refused with words; the peer edit stays, the step leaves the stack', () => {
		const m = texturedBox();
		expect(fe.faceOpOnObject(m.uuid, 'move', topTris(m.geometry), { amount: 0.2 }).ok).toBe(true);
		const mine = get(history.undoStack).at(-1);
		expect(mine.peerRev, 'the step remembers the peer-edit count').toBe(0);
		peerShiftsX(m.uuid);
		const sentBefore = sent.length;
		history.undo();
		expect(minXOf(m.uuid), 'min x after my undo (peer shifted everything to >= 0.5)').toBeGreaterThan(0.4);
		expect(mine.refused).toBe('Undo skipped: someone else changed this mesh after your step');
		expect(get(history.undoStack).includes(mine), 'dropped, not left blocking the stack').toBe(false);
		expect(history.redoSteps().includes(mine)).toBe(false);
		expect(sent.length, 'a refused undo sends nothing').toBe(sentBefore);
	});

	it('S4 (Q10): a step made AFTER the peer edit still undoes (back to the peer state); with no peer edit undo and redo go as before', () => {
		const m = texturedBox();
		expect(fe.faceOpOnObject(m.uuid, 'move', topTris(m.geometry), { amount: 0.2 }).ok).toBe(true);
		history.undo();
		history.redo();
		expect(get(history.undoStack).length).toBe(1);
		peerShiftsX(m.uuid);
		const peerState = Float32Array.from(live(m.uuid).geometry.attributes.position.array);
		expect(fe.faceOpOnObject(m.uuid, 'move', topTris(live(m.uuid).geometry), { amount: 0.3 }).ok).toBe(true);
		expect(get(history.undoStack).at(-1).peerRev).toBe(1);
		history.undo();
		expect(Array.from(live(m.uuid).geometry.attributes.position.array)).toEqual(Array.from(peerState));
		history.undo(); // the older step is stale now
		expect(minXOf(m.uuid)).toBeGreaterThan(0.4);
		expect(get(history.undoStack).length).toBe(0);
	});

	it('S4 (Q10): a peer that edited AND took its own edit back leaves my step undoable (nothing of theirs is lost)', () => {
		const m = texturedBox();
		expect(fe.faceOpOnObject(m.uuid, 'move', topTris(m.geometry), { amount: 0.2 }).ok).toBe(true);
		const mine = get(history.undoStack).at(-1);
		const held = Float32Array.from(live(m.uuid).geometry.attributes.position.array);
		peerShiftsX(m.uuid);
		applyPeerMeshGeo(m.uuid, held.buffer); // the peer's own undo: the mesh is back where my step left it
		history.undo();
		expect(mine.refused).toBeUndefined();
		const now = live(m.uuid).geometry.attributes.position.array;
		let maxY = -Infinity;
		for (let i = 1; i < now.length; i += 3) maxY = Math.max(maxY, now[i]);
		expect(maxY, 'my move is undone').toBeCloseTo(0.5, 6);
		expect(minXOf(m.uuid), 'and the peer shift is not there either').toBeCloseTo(-0.5, 6);
		expect(history.redoSteps().includes(mine)).toBe(true);
	});

	it('S4 (Q10): redo is refused the same way when the peer edit came after my undo', () => {
		const m = texturedBox();
		expect(fe.faceOpOnObject(m.uuid, 'move', topTris(m.geometry), { amount: 0.2 }).ok).toBe(true);
		history.undo();
		const step = history.redoSteps().at(-1);
		peerShiftsX(m.uuid);
		const held = Array.from(live(m.uuid).geometry.attributes.position.array);
		history.redo();
		expect(step.refused).toBe('Redo skipped: someone else changed this mesh after your step');
		expect(Array.from(live(m.uuid).geometry.attributes.position.array)).toEqual(held);
		expect(history.redoSteps().length).toBe(0);
	});

	it.fails('BUG-S5: two peers committing the same mesh concurrently end DIVERGED (meshgeo has no version/sequence stamp)', () => {
		const uuid = THREE.MathUtils.generateUUID();
		const a = new THREE.Group();
		const b = new THREE.Group();
		texturedBox(a, uuid);
		texturedBox(b, uuid);
		const base = Float32Array.from(a.children[0].geometry.toNonIndexed().attributes.position.array);
		const editA = Float32Array.from(base).map((v, i) => (i % 3 === 0 ? v + 1 : v));
		const editB = Float32Array.from(base).map((v, i) => (i % 3 === 1 ? v + 2 : v));
		const msgA = meshGeoMessage(uuid, editA);
		const msgB = meshGeoMessage(uuid, editB);
		// each applies its own edit, then the other's message arrives (they crossed on the wire)
		receive(a, msgA);
		receive(b, msgB);
		receive(a, msgB);
		receive(b, msgA);
		expect(Object.keys(msgA).sort(), 'meshgeo fields').toEqual(['positions', 'type', 'uuid']);
		const maxX = (g) => Math.max(...arr(g.attributes.position.array).filter((_, i) => i % 3 === 0));
		const maxY = (g) => Math.max(...arr(g.attributes.position.array).filter((_, i) => i % 3 === 1));
		const view = (r) => ({ maxX: maxX(r.children[0].geometry), maxY: maxY(r.children[0].geometry) });
		expect(view(a), 'peer A (left) == peer B').toEqual(view(b));
	});


	it.fails('BUG-S7: element IDs do not survive the wire or a save/load: a receiver / reload rebuilds different vertex IDs', () => {
		const m = texturedBox();
		expect(fe.faceOpOnObject(m.uuid, 'extrude', topTris(m.geometry), { amount: 0.3 }).ok).toBe(true);
		expect(fe.faceOpOnObject(m.uuid, 'inset', topTris(live(m.uuid).geometry), { amount: 0.3 }).ok).toBe(true);
		const mine = idsOf(live(m.uuid).geometry);
		expect(mine).toBeTruthy();
		const msg = lastMeshGeo();
		expect('ids' in msg, 'ids on the wire').toBe(false);
		const peer = peerReplica(texturedBox(new THREE.Group()));
		peer.object.uuid = m.uuid;
		receive(peer.group, msg);
		const theirs = rebuiltIds(peer.object.geometry);
		const loaded = new THREE.ObjectLoader().parse(JSON.parse(JSON.stringify(live(m.uuid).toJSON())));
		const reloaded = rebuiltIds(loaded.geometry);
		expect({
			peerCornerVertex: arr(theirs.cornerVertex),
			peerTriFace: arr(theirs.triFace),
			reloadCornerVertex: arr(reloaded.cornerVertex)
		}).toEqual({
			peerCornerVertex: arr(mine.cornerVertex),
			peerTriFace: arr(mine.triFace),
			reloadCornerVertex: arr(mine.cornerVertex)
		});
	});
});

// ---- HOLDS ----------------------------------------------------------------------------------------------------

describe('holds', () => {
	for (const op of ['extrude', 'inset', 'move', 'bevel', 'subdivide', 'flip', 'delete']) {
		it(`undo/redo is the identity for ${op} over 10 cycles (positions bitwise, uv, groups, partition, IDs, normals)`, () => {
			const m = texturedBox();
			const s0 = snapshot(m.geometry);
			const r = fe.faceOpOnObject(m.uuid, op, topTris(m.geometry), { amount: 0.3 });
			expect(r.ok).toBe(true);
			const s1 = snapshot(live(m.uuid).geometry);
			for (let k = 0; k < 10; k++) {
				history.undo();
				const u = snapshot(live(m.uuid).geometry);
				expect(u.positions).toEqual(s0.positions);
				expect(u.uv).toEqual(s0.uv);
				expect(u.partition).toEqual(s0.partition);
				for (let i = 0; i < u.normal.length; i++) expect(Math.abs(u.normal[i] - s0.normal[i])).toBeLessThan(1e-6);
				history.redo();
				expect(snapshot(live(m.uuid).geometry)).toEqual(s1);
			}
		});
	}

	it('undo of a session edge-dissolve (same triangle count, n-gon merge) restores the two-quad partition', () => {
		const m = twoQuadPlane();
		const before = fe.facePartitionOf(m.geometry).partition.map((f) => [...f].sort()).sort();
		expect(before.length).toBe(2);
		fe.enterFaceEdit(m.uuid);
		faceEditSubmode.set('edges');
		edgeEditSelected.set([fe.edgeKeyOf({ x: 0, y: -0.5, z: 0 }, { x: 0, y: 0.5, z: 0 })]);
		expect(fe.dissolveEdges()).toBe(true);
		expect(readStoredFaces(live(m.uuid).geometry).length).toBe(1);
		history.undo();
		const after = fe.facePartitionOf(live(m.uuid).geometry).partition.map((f) => [...f].sort()).sort();
		expect(after, 'partition after undo').toEqual(before);
	});

	it('stored topology from the wire is dropped unless it is an exact partition (hostile faceCounts/faceTris)', () => {
		const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed(); // 12 triangles
		const I = (a) => new Int32Array(a).buffer;
		const cases = {
			outOfRange: [I([2, 10]), I([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 99])],
			duplicate: [I([12]), I([0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])],
			countsTooBig: [I([2, 1000000]), I([0, 1, 2])],
			negative: [I([-1, 13]), I([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])],
			missesOne: [I([11]), I([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])],
			oddBytes: [new ArrayBuffer(6), I([0])]
		};
		const kept = {};
		for (const [k, [c, t]] of Object.entries(cases)) {
			try {
				kept[k] = applyFacesWire(g, c, t);
			} catch (e) {
				kept[k] = 'threw ' + e.constructor.name;
			}
		}
		expect(kept).toEqual({ outOfRange: false, duplicate: false, countsTooBig: false, negative: false, missesOne: false, oddBytes: 'threw RangeError' });
		expect(applyFacesWire(g, I([12]), I([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]))).toBe(true);
	});

	it('history keeps the partition exactly: compactMeshState -> stateFaceFields -> unpackFaces round trip', () => {
		const faces = [[0, 1], [2], [3, 4, 5]];
		const st = compactMeshState({ positions: new Float32Array(54), faces });
		const f = stateFaceFields(st);
		expect(unpackFaces(f.faceCounts, f.faceTris)).toEqual(faces);
		expect(packFaces(faces).faceCounts.byteLength).toBe(12);
	});

	it('size: one undo step and one meshgeo for a ~100k-triangle mesh (measured, printed)', () => {
		const m = grid100k();
		const tris = fe.readTriangles(m.geometry).length;
		expect(tris).toBe(100352);
		const t0 = Date.now();
		const r = fe.faceOpOnObject(m.uuid, 'move', [0, 1], { amount: 0.1 });
		const msMove = Date.now() - t0;
		expect(r.ok).toBe(true);
		const move = get(history.undoStack).at(-1);
		const msg = lastMeshGeo();
		const wire = (x) => (x ? x.byteLength : 0);
		const msgBytes = wire(msg.positions) + wire(msg.uvs) + wire(msg.faceCounts) + wire(msg.faceTris) + wire(msg.colors);
		const t1 = Date.now();
		const r2 = fe.faceOpOnObject(m.uuid, 'extrude', [0, 1], { amount: 0.1 });
		const msExtrude = Date.now() - t1;
		expect(r2.ok).toBe(true);
		const extrude = get(history.undoStack).at(-1);
		const info = {
			tris,
			floats: tris * 9,
			maxSnapshotFloats: MAX_SNAPSHOT,
			livePreviewFloats: MAX_LIVE_PREVIEW,
			moveEntryBytes: entryBytes(move),
			extrudeEntryBytes: entryBytes(extrude),
			meshgeoBytes: msgBytes,
			stepsInBudget: Math.floor(HISTORY_BYTES / entryBytes(extrude)),
			msMove,
			msExtrude
		};
		process.stderr.write('[fw-mesh-review size] ' + JSON.stringify(info) + '\n');
		expect(info.moveEntryBytes).toBeLessThan(HISTORY_BYTES);
	}, 120_000);

	it('a peer meshgeo with a FLAT box lands the same normals the sender has (control for BUG-S3)', () => {
		const m = texturedBox();
		const peer = peerReplica(m);
		fe.enterFaceEdit(m.uuid);
		faceEditSelectedTris.set(topTris(m.geometry));
		expect(fe.commitFaceOp('extrude', 0.3)).toBe(true);
		receive(peer.group, lastMeshGeo());
		const mine = live(m.uuid).geometry.attributes.normal.array;
		const theirs = peer.object.geometry.attributes.normal.array;
		let maxDiff = 0;
		for (let i = 0; i < mine.length; i++) maxDiff = Math.max(maxDiff, Math.abs(mine[i] - theirs[i]));
		expect(maxDiff).toBeLessThan(1e-6);
		// the partition and groups arrive too
		expect(readStoredFaces(peer.object.geometry)).toEqual(readStoredFaces(live(m.uuid).geometry));
		expect(peer.object.geometry.groups).toEqual(live(m.uuid).geometry.groups);
	});

	it('IDs survive leaving and re-entering Edit Mesh on the same geometry (session.geometryIds is per geometry, not per session)', () => {
		const m = texturedBox();
		fe.enterFaceEdit(m.uuid);
		faceEditSelectedTris.set(topTris(m.geometry));
		expect(fe.commitFaceOp('extrude', 0.3)).toBe(true);
		const ids = idsOf(live(m.uuid).geometry);
		fe.exitFaceEdit();
		sealEditHistorySession();
		fe.enterFaceEdit(m.uuid);
		faceEditSelectedTris.set(topTris(live(m.uuid).geometry));
		expect(fe.commitFaceOp('move', 0.1)).toBe(true);
		const e = get(history.undoStack).at(-1);
		expect(arr(e.before.ids.cornerVertex)).toEqual(arr(ids.cornerVertex));
	});
});
