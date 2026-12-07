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
const rv = await import('../../src/lib/meshGeoApply.js');
const { toastStore } = await import('../../src/stores/appStore');
const { rolesInfo } = await import('../../src/lib/cloudHooks.js');
const { setTestPlayersGate, canApply } = await import('../../src/lib/cloudHooks.js');
const { session } = await import('../../src/lib/editSessionState.js');
const { sealEditHistorySession } = await import('../../src/lib/editSession.js');
const ops = await import('../../src/lib/meshOps/index.js');
const { readStoredFaces, unpackFaces, applyFacesWire, packFaces, storeEdges, readStoredEdges } = await import('../../src/lib/meshTopology.js');
const { compactMeshState, stateFaceFields, meshGeoMessage, sendMeshGeo } = await import('../../src/lib/meshCommit.js');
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
	rv.clearMeshRevs();
	toastStore.set([]);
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
// ---- Q10 part 2: several peers in one process. Each replica has its own scene, its own stamp table and its own id --------
/** @param {string} id @param {string} uuid */
function replica(id, uuid) {
	const g = new THREE.Group();
	texturedBox(g, uuid);
	return { id, group: g, revs: new Map(), toasts: [], heals: [], newer: [], old: [], timers: [] };
}
/** run `fn` as that peer: its scene, its table, its id, its toasts, its links */
function as(r, fn) {
	const mine = get(objectsGroup);
	const myPeers = get(peers);
	const kept = { ...rv.meshRevHooks };
	const out = [];
	objectsGroup.set(r.group);
	peers.set({ send: (m) => out.push(m), peer: { id: r.id } });
	const table = rv.swapMeshRevs(r.revs);
	const before = get(toastStore).length;
	Object.assign(rv.meshRevHooks, {
		me: () => r.id,
		holder: () => r.holder ?? null,
		newer: (to, uuid, rev) => r.newer.push({ to, uuid, rev: rev.n, by: rev.by }),
		heal: (to, uuid) => r.heals.push({ to, uuid }),
		toOld: (msg) => r.old.push(msg),
		timer: (run, ms) => r.timers.push({ run: () => as(r, run), ms })
	});
	try {
		const result = fn(out);
		r.toasts.push(...get(toastStore).slice(before).map((t) => t.message ?? t.text ?? String(t)));
		return result;
	} finally {
		Object.assign(rv.meshRevHooks, kept);
		rv.swapMeshRevs(table);
		peers.set(myPeers);
		objectsGroup.set(mine);
	}
}
/** that peer commits `positions`: applies locally, then THE sender stamps and sends; returns the wire message */
function commit(r, positions) {
	const uuid = r.group.children[0].uuid;
	return as(r, (out) => {
		applyMeshGeo(uuid, positions);
		sendMeshGeo(uuid, positions);
		return out.at(-1);
	});
}
/** a meshgeo message arrives at that peer on the link from `from`, the way peerHandler hands it over */
function receive(r, msg, from) {
	if (!r.revs) {
		// (a bare scene, pre-stamp probes) apply only
		const mine = get(objectsGroup);
		objectsGroup.set(r);
		try {
			applyMeshGeo(msg.uuid, msg.positions, msg.groups, msg.uvs, msg.faceCounts, msg.faceTris, msg.colors);
		} finally {
			objectsGroup.set(mine);
		}
		return true;
	}
	return as(r, () => rv.receivePeerMeshGeo(from, msg, msg.uuid, msg.positions, msg.groups, msg.uvs, msg.faceCounts, msg.faceTris, msg.colors));
}
const maxOf = (g, axis) => Math.max(...Array.from(g.attributes.position.array).filter((_, i) => i % 3 === axis));
const view = (r) => ({ maxX: maxOf(r.group.children[0].geometry, 0), maxY: maxOf(r.group.children[0].geometry, 1) });
/** two (or more) peers holding the same box, and two different edits of it (A: +1 in x, B: +2 in y) */
function crossing(ids = ['peerA', 'peerB']) {
	const uuid = THREE.MathUtils.generateUUID();
	const [a, b, c] = ids.map((id) => replica(id, uuid));
	const base = Float32Array.from(a.group.children[0].geometry.toNonIndexed().attributes.position.array);
	const editA = Float32Array.from(base).map((v, i) => (i % 3 === 0 ? v + 1 : v));
	const editB = Float32Array.from(base).map((v, i) => (i % 3 === 1 ? v + 2 : v));
	return { a, b, c, uuid, base, editA, editB };
}
const VIEW_A = { maxX: 1.5, maxY: 0.5 };
const VIEW_B = { maxX: 0.5, maxY: 2.5 };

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

	it('BUG-S5 (Q10 part 2, U1): two peers committing the same mesh concurrently end EQUAL, on the lower peer id\'s mesh', () => {
		const { a, b, uuid, editA, editB } = crossing();
		// each commits (applies its own edit, stamps and sends it), then the other's message arrives: they crossed on the wire
		const msgA = commit(a, editA);
		const msgB = commit(b, editB);
		expect([msgA.rev, msgA.on, msgB.rev, msgB.on]).toEqual([1, '', 1, '']);
		expect(receive(a, msgB, b.id), 'the lower id applies nothing').toBe(false);
		expect(receive(b, msgA, a.id)).toBe(true);
		expect(Object.keys(meshGeoMessage(uuid, editA)).sort(), 'meshgeo fields without a session: as before').toEqual(['positions', 'type', 'uuid']);
		expect(view(a), 'peer A (left) == peer B').toEqual(view(b));
		expect(view(a), 'the lower id (A) is kept').toEqual({ maxX: 1.5, maxY: 0.5 });
		expect([a.revs.get(uuid), b.revs.get(uuid)]).toEqual([{ n: 1, by: 'peerA' }, { n: 1, by: 'peerA' }]);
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

// Q10 part 2: the revision stamp on `meshgeo` (design rows U2..U16; U1 is BUG-S5 above) and the "I hold a newer one" answer (N rows)
describe('Q10 part 2: mesh revision stamp', () => {
	const REPLACED = 'peerA changed this mesh at the same moment: their edit is kept, yours was replaced';
	const KEPT = 'peerB edited this mesh at the same moment: your edit is kept';
	const objectMsg = (uuid, extra = {}) => ({ type: 'object', element: { object: { uuid } }, ...extra });

	it('U2: a third peer that gets the two crossed commits in either order ends on the same mesh', () => {
		for (const order of ['AB', 'BA']) {
			const { a, b, c, editA, editB } = crossing(['peerA', 'peerB', 'peerC']);
			const msgA = commit(a, editA);
			const msgB = commit(b, editB);
			receive(a, msgB, b.id);
			receive(b, msgA, a.id);
			if (order === 'AB') expect([receive(c, msgA, a.id), receive(c, msgB, b.id)]).toEqual([true, false]);
			else expect([receive(c, msgB, b.id), receive(c, msgA, a.id)]).toEqual([true, true]);
			expect([view(a), view(b), view(c)], order).toEqual([VIEW_A, VIEW_A, VIEW_A]);
			expect(c.toasts, 'a watcher is told nothing').toEqual([]);
		}
	});

	it('U3: a commit made ON the other one (n + 1, on its author) applies and nobody is told anything', () => {
		const { a, b, uuid, editA, editB } = crossing();
		expect(receive(b, commit(a, editA), a.id)).toBe(true);
		const next = commit(b, editB);
		expect([next.rev, next.on]).toEqual([2, 'peerA']);
		expect(receive(a, next, b.id)).toBe(true);
		expect([view(a), view(b)]).toEqual([VIEW_B, VIEW_B]);
		expect([a.toasts, b.toasts, a.newer, b.newer]).toEqual([[], [], [], []]);
		expect(a.revs.get(uuid)).toEqual({ n: 2, by: 'peerB' });
	});

	it('U4: the loser is told once in words; the undo of its step then answers the part-1 words and sends nothing', () => {
		const { a, b, editA, editB } = crossing();
		const msgA = commit(a, editA);
		commit(b, editB);
		receive(b, msgA, a.id);
		expect(b.toasts).toEqual([REPLACED]);
		// the same on the real session + history ('me' loses to the lower id 'aaa')
		const m = texturedBox();
		expect(fe.faceOpOnObject(m.uuid, 'move', topTris(m.geometry), { amount: 0.2 }).ok).toBe(true);
		const mine = get(history.undoStack).at(-1);
		expect([lastMeshGeo().rev, lastMeshGeo().on]).toEqual([1, '']);
		const theirs = Float32Array.from(live(m.uuid).geometry.attributes.position.array).map((v, i) => (i % 3 === 0 ? v + 1 : v));
		expect(rv.receivePeerMeshGeo('aaa', { rev: 1, on: '' }, m.uuid, theirs.buffer)).toBe(true);
		expect(get(toastStore).at(-1)).toBe('aaa changed this mesh at the same moment: their edit is kept, yours was replaced');
		expect(rv.meshReplacedNote(m.uuid)).toBe(get(toastStore).at(-1));
		const sentBefore = sent.length;
		history.undo();
		expect(mine.refused).toBe('Undo skipped: someone else changed this mesh after your step');
		expect(sent.length).toBe(sentBefore);
	});

	it('U5: the winner is told once per mesh per 5 s; the dropped message is not counted as a peer edit (my undo still goes)', () => {
		const { a, b, uuid, editA, editB } = crossing();
		const msgA = commit(a, editA);
		const msgB = commit(b, editB);
		expect(receive(a, msgB, b.id)).toBe(false);
		expect(receive(a, { ...msgB }, b.id)).toBe(false);
		expect(a.toasts).toEqual([KEPT]);
		expect(view(a)).toEqual(VIEW_A);
		// section 4: my kept commit goes once more, 1 s later, down the links of older builds only, with the SAME stamp
		expect(a.timers.map((t) => t.ms)).toEqual([1000]);
		a.timers[0].run();
		expect(a.old).toEqual([msgA]);
		expect(a.revs.get(uuid)).toEqual({ n: 1, by: 'peerA' });
		const m = texturedBox();
		expect(fe.faceOpOnObject(m.uuid, 'move', topTris(m.geometry), { amount: 0.2 }).ok).toBe(true);
		const mine = get(history.undoStack).at(-1);
		const held = Array.from(live(m.uuid).geometry.attributes.position.array);
		expect(rv.receivePeerMeshGeo('zzz', { rev: 1, on: '' }, m.uuid, new Float32Array(held.length).buffer)).toBe(false);
		expect(Array.from(live(m.uuid).geometry.attributes.position.array)).toEqual(held);
		expect(rv.peerMeshEdits(m.uuid)).toBe(0);
		history.undo();
		expect(mine.refused).toBeUndefined();
	});

	it('U18: a crossing while one side HOLDS the mesh (an edit claim): the holder is kept on every peer; the other side is told "replaced", never "kept"', () => {
		// peerB took the edit claim first; peerA (the lower id, which the stamp alone would keep) lost the tie
		const { a, b, c, uuid, editA, editB } = crossing(['peerA', 'peerB', 'peerC']);
		for (const r of [a, b, c]) r.holder = 'peerB';
		const msgA = commit(a, editA);
		const msgB = commit(b, editB);
		expect(receive(a, msgB, b.id)).toBe(true);
		expect(a.toasts).toEqual(['peerB changed this mesh at the same moment: their edit is kept, yours was replaced']);
		expect(view(a)).toEqual(VIEW_B);
		expect(a.revs.get(uuid)).toEqual({ n: 1, by: 'peerB' });
		// (peerB's gate refuses msgA before the applier; were it to arrive, the holder still keeps its own)
		expect(receive(b, msgA, a.id)).toBe(false);
		expect(view(b)).toEqual(VIEW_B);
		// a watcher that got the loser's commit first still ends on the holder's
		receive(c, msgA, a.id);
		expect(receive(c, msgB, b.id)).toBe(true);
		expect(view(c)).toEqual(VIEW_B);
		expect(c.toasts).toEqual([]);
		// nobody holds it: the lower id, as before (U5's words)
		const x = crossing();
		const mA = commit(x.a, x.editA);
		const mB = commit(x.b, x.editB);
		expect(receive(x.a, mB, x.b.id)).toBe(false);
		expect(x.a.toasts).toEqual([KEPT]);
		expect(receive(x.b, mA, x.a.id)).toBe(true);
		expect(x.b.toasts).toEqual([REPLACED]);
	});

	it('U6: a stamp more than 64 ahead is taken as unstamped: applied, counted as n + 1', () => {
		const { a, b, uuid, editA, editB } = crossing();
		const msgA = commit(a, editA);
		expect(receive(a, { ...meshGeoMessage(uuid, editB), rev: 1 + rv.REV_AHEAD + 1, on: '' }, b.id)).toBe(true);
		expect(view(a)).toEqual(VIEW_B);
		expect(a.revs.get(uuid)).toEqual({ n: 2, by: 'peerB' });
		expect(receive(b, { ...msgA, rev: rv.REV_AHEAD }, a.id), 'exactly 64 ahead is a stamp').toBe(true);
		expect(b.revs.get(uuid)).toEqual({ n: 64, by: 'peerA' });
	});

	it('U7: at the ceiling a commit goes unstamped and a received one applies in arrival order, without a throw', () => {
		const { a, b, uuid, editA, editB } = crossing();
		a.revs.set(uuid, { n: rv.REV_CEIL, by: 'peerB' });
		const msg = commit(a, editA);
		expect('rev' in msg || 'on' in msg).toBe(false);
		expect(a.revs.get(uuid)).toEqual({ n: rv.REV_CEIL, by: 'peerB' });
		expect(receive(a, meshGeoMessage(uuid, editB), b.id)).toBe(true);
		expect(view(a)).toEqual(VIEW_B);
		expect(a.revs.get(uuid)).toEqual({ n: rv.REV_CEIL, by: 'peerB' });
		expect(receive(a, { ...meshGeoMessage(uuid, editA), rev: rv.REV_CEIL + 1 }, 'peerC'), 'past the ceiling = unstamped').toBe(true);
		expect(a.revs.get(uuid).n).toBe(rv.REV_CEIL);
	});

	it('U8: the wire check refuses a bad stamp shape and takes an absent one', () => {
		const uuid = THREE.MathUtils.generateUUID();
		const base = { type: 'meshgeo', uuid, positions: new Float32Array(9).buffer };
		expect(validateWireMessage(base)).toBe(true);
		expect(validateWireMessage({ ...base, rev: 3, on: 'peerA' })).toBe(true);
		for (const rev of [0, -1, 1.5, 2 ** 53, '3', NaN, null]) expect(validateWireMessage({ ...base, rev }), String(rev)).toBe(false);
		expect(validateWireMessage({ ...base, rev: 1, on: 'x'.repeat(65) })).toBe(false);
		expect(validateWireMessage({ ...base, rev: 1, on: 7 })).toBe(false);
		const notice = { type: 'meshnewer', uuid, rev: 4, by: 'peerA' };
		expect(validateWireMessage(notice)).toBe(true);
		for (const bad of [{ rev: 0 }, { rev: '4' }, { by: 3 }, { by: 'x'.repeat(65) }, { uuid: 5 }]) expect(validateWireMessage({ ...notice, ...bad }), JSON.stringify(bad)).toBe(false);
		expect(validateWireMessage({ type: 'object', element: { object: { uuid, type: 'Mesh' } }, uuids: [uuid], revs: [1] })).toBe(false);
	});

	it('U9: a viewer\'s stamped meshgeo is refused by type at the gate in front of the applier (the table is written only there)', () => {
		setTestPlayersGate((peer, type) => !(peer === 'viewer' && type === 'meshgeo'));
		try {
			expect(canApply('viewer', 'meshgeo')).toBe(false);
			expect(canApply('editor', 'meshgeo')).toBe(true);
		} finally {
			setTestPlayersGate(null);
		}
	});

	it('U10: a viewer\'s own local edit is sent unstamped and leaves its table alone, so the next real commit applies on it', () => {
		const { a, b, uuid, editA, editB } = crossing();
		const was = get(rolesInfo);
		rolesInfo.set({ ...(was ?? {}), myRole: 'viewer' });
		let msg;
		try {
			msg = commit(b, editB);
		} finally {
			rolesInfo.set(was);
		}
		expect('rev' in msg).toBe(false);
		expect(b.revs.has(uuid)).toBe(false);
		expect(receive(b, commit(a, editA), a.id)).toBe(true);
		expect(view(b)).toEqual(VIEW_A);
	});

	it('U11: an edit the holder refused: the heal carries the holder\'s stamps and puts the refused sender\'s table back', () => {
		const { a, b, uuid, editA, editB } = crossing();
		commit(b, editB); // A holds the object: A's lock gate refuses it, nothing reaches A's applier
		expect(b.revs.get(uuid)).toEqual({ n: 1, by: 'peerB' });
		const heal = as(a, () => rv.withObjectRevs(objectMsg(uuid, { override: true })));
		expect(heal.revs).toEqual({ [uuid]: [0, ''] });
		as(b, () => rv.adoptObjectRevs(heal, true, a.id));
		expect(b.revs.has(uuid)).toBe(false);
		expect(receive(b, commit(a, editA), a.id), 'the holder\'s next commit applies').toBe(true);
		// a heal from an older build has no stamps: counted as n + 1 by its sender
		as(b, () => rv.adoptObjectRevs(objectMsg(uuid, { override: true }), true, 'old'));
		expect(b.revs.get(uuid)).toEqual({ n: 2, by: 'old' });
	});

	it('U12: the same stamped message twice is applied once, and a repeat is answered with nothing', () => {
		const { a, b, editA } = crossing();
		const msgA = commit(a, editA);
		expect([receive(b, msgA, a.id), receive(b, msgA, a.id)]).toEqual([true, false]);
		expect({ t: b.toasts, n: b.newer }).toEqual({ t: [], n: [] });
	});

	it('U13: an unstamped message (an older build) applies and counts as n + 1 by its sender; a new send is the old keys + rev, on', () => {
		const { a, b, uuid, editA, editB } = crossing();
		const msgA = commit(a, editA);
		expect(Object.keys(msgA).sort()).toEqual(['on', 'positions', 'rev', 'type', 'uuid']);
		expect(new Uint8Array(msgA.positions)).toEqual(new Uint8Array(meshGeoMessage(uuid, editA).positions));
		expect(receive(a, meshGeoMessage(uuid, editB), 'old')).toBe(true);
		expect(view(a)).toEqual(VIEW_B);
		expect(a.revs.get(uuid)).toEqual({ n: 2, by: 'old' });
		expect(a.toasts).toEqual([]);
		expect(receive(b, meshGeoMessage(uuid, editB), 'old')).toBe(true);
		expect(b.revs.get(uuid)).toEqual({ n: 1, by: 'old' });
	});

	it('U14: an undo replay goes through the one sender: stamped n + 1 on my own commit', () => {
		const m = texturedBox();
		expect(fe.faceOpOnObject(m.uuid, 'move', topTris(m.geometry), { amount: 0.2 }).ok).toBe(true);
		history.undo();
		expect([lastMeshGeo().rev, lastMeshGeo().on]).toEqual([2, 'me']);
		history.redo();
		expect([lastMeshGeo().rev, lastMeshGeo().on]).toEqual([3, 'me']);
		expect(rv.meshRev(m.uuid)).toEqual({ n: 3, by: 'me' });
	});

	it('U15: a deleted mesh drops its stamp; the old-build fallback message is built unstamped', () => {
		const { a, uuid, editA } = crossing();
		commit(a, editA);
		as(a, () => rv.dropMeshRev(uuid));
		expect(a.revs.has(uuid)).toBe(false);
		const m = texturedBox();
		rv.setMeshRev(m.uuid, 4, 'me');
		const fallback = { ...meshGeoMessage(m.uuid, editA), vectorFallback: true };
		expect('rev' in fallback).toBe(false);
		expect(rv.meshRev(m.uuid)).toEqual({ n: 4, by: 'me' });
	});

	it('U16: the handshake names only stamped meshes (none = the message as before) and the joiner ends with the sender\'s table', () => {
		const { a, uuid, editA } = crossing();
		const other = THREE.MathUtils.generateUUID();
		const plain = as(a, () => rv.withObjectRevs({ type: 'object', element: { object: { uuid, children: [{ uuid: other }] } } }));
		expect(Object.keys(plain).sort()).toEqual(['element', 'type']);
		commit(a, editA);
		const shake = as(a, () => rv.withObjectRevs({ type: 'object', element: { object: { uuid, children: [{ uuid: other }] } } }));
		expect(shake.revs).toEqual({ [uuid]: [1, 'peerA'] });
		expect(as(a, () => rv.withObjectRevs({ type: 'object', element: {}, uuids: [uuid] })).revs, 'the glTF path names its uuids').toEqual({ [uuid]: [1, 'peerA'] });
		const joiner = replica('peerJ', uuid);
		as(joiner, () => rv.adoptObjectRevs({ ...shake, revs: { ...shake.revs, [other]: [2 ** 40, 'x'], stray: [3, 'peerA'] } }, false, a.id));
		expect([...joiner.revs]).toEqual([[uuid, { n: 1, by: 'peerA' }]]);
		// an object we already hold is not replaced by a handshake, so neither is its stamp
		as(joiner, () => rv.adoptObjectRevs({ ...shake, revs: { [uuid]: [9, 'peerA'] } }, false, a.id));
		expect(joiner.revs.get(uuid)).toEqual({ n: 1, by: 'peerA' });
	});

	// ---- the residual of the design (section 5): ONE peer's stamp walked up by targeted sends -------------------------------
	it('U16b: a stamp is kept only for an object that is here: ids a message names beyond the scene leave the table alone', () => {
		const { a, uuid, editA } = crossing();
		commit(a, editA);
		const ghosts = Array.from({ length: 500 }, (_, i) => 'ghost-' + i);
		/** @type {Record<string, [number, string]>} */
		const revs = { [uuid]: [1, 'peerA'] };
		for (const g of ghosts) revs[g] = [5, 'peerA'];
		const joiner = replica('peerJ', uuid);
		as(joiner, () => rv.adoptObjectRevs({ type: 'object', element: {}, uuids: [uuid, ...ghosts], revs }, false, a.id));
		expect([...joiner.revs]).toEqual([[uuid, { n: 1, by: 'peerA' }]]);
		// a heal names every id: with stamps, and without (an older build's, counted n + 1 by its sender)
		as(joiner, () => rv.adoptObjectRevs({ type: 'object', element: {}, uuids: [uuid, ...ghosts], override: true, revs }, true, a.id));
		as(joiner, () => rv.adoptObjectRevs({ type: 'object', element: {}, uuids: [uuid, ...ghosts], override: true }, true, 'old'));
		as(joiner, () => rv.adoptObjectRevs({ type: 'object', element: { object: { uuid, children: ghosts.map((g) => ({ uuid: g })) } }, override: true }, true, 'old'));
		expect([...joiner.revs]).toEqual([[uuid, { n: 3, by: 'old' }]]);
	});

	it('U16c: a handshake for a mesh held before it arrived leaves that mesh without the stamp (stamped or not), so the next commit still applies', () => {
		const { a, uuid, editA, editB } = crossing();
		const holder = replica('peerJ', uuid); // holds the mesh, never stamped
		/** the receive path: what was here before the message, the apply (nothing: it is held), then the stamps */
		const shakeIn = (msg, override = false) =>
			as(holder, () => {
				const had = rv.heldBeforeObject(msg, override);
				rv.adoptObjectRevs(msg, override, 'peerM', had);
				return had;
			});
		const had = shakeIn({ type: 'object', element: { object: { uuid } }, revs: { [uuid]: [2 ** 31, 'zzz'] } });
		expect(had?.has(uuid)).toBe(true);
		expect(holder.revs.has(uuid), 'no stamp without the geometry it describes').toBe(false);
		expect(receive(holder, commit(a, editA), a.id), 'the next commit of that mesh applies').toBe(true);
		expect(holder.revs.get(uuid)).toEqual({ n: 1, by: 'peerA' });
		expect([holder.newer, holder.heals]).toEqual([[], []]);
		// a mesh that was NOT here before the message takes the stamp it came with
		const fresh = replica('peerK', uuid);
		const gone = fresh.group.children[0];
		fresh.group.remove(gone);
		const msg = { type: 'object', element: { object: { uuid } }, revs: { [uuid]: [4, 'peerA'] } };
		as(fresh, () => {
			const before = rv.heldBeforeObject(msg, false);
			fresh.group.add(gone); // the apply
			rv.adoptObjectRevs(msg, false, a.id, before);
		});
		expect(fresh.revs.get(uuid)).toEqual({ n: 4, by: 'peerA' });
		// a heal replaces the object, so it sets the stamp whatever was held (nothing to look up first)
		expect(as(holder, () => rv.heldBeforeObject({ type: 'object', element: { object: { uuid } }, override: true, revs: { [uuid]: [7, 'peerB'] } }, true))).toBe(null);
		shakeIn({ type: 'object', element: { object: { uuid } }, override: true, revs: { [uuid]: [7, 'peerB'] } }, true);
		expect(holder.revs.get(uuid)).toEqual({ n: 7, by: 'peerB' });
		void editB;
	});

	it('U16d: the wire check and the table agree on the ceiling', async () => {
		const { MESH_REV_CEIL, isMeshRev, isMeshRevBy } = await import('../../src/lib/wireValidate.js');
		expect(MESH_REV_CEIL).toBe(rv.REV_CEIL);
		for (const n of [0, 1, 64, 2 ** 31, 2 ** 31 + 1, 1.5, '3', NaN, null]) expect(isMeshRev(n), String(n)).toBe(rv.validRev(n));
		for (const by of ['', 'peerA', 'x'.repeat(64), 'x'.repeat(65), 7, null]) expect(isMeshRevBy(by), String(by)).toBe(rv.validRevBy(by));
	});

	it('U17: a replaced commit is told to the recorder hook once (mesh, words, name); my next commit of that mesh clears the note', () => {
		/** @type {any[][]} */
		const calls = [];
		rv.meshRevHooks.replaced = (...args) => void calls.push(args);
		try {
			const m = texturedBox();
			expect(fe.faceOpOnObject(m.uuid, 'move', topTris(m.geometry), { amount: 0.2 }).ok).toBe(true);
			const shifted = () => Float32Array.from(live(m.uuid).geometry.attributes.position.array).map((v, i) => (i % 3 === 0 ? v + 1 : v));
			expect(rv.receivePeerMeshGeo('aaa', { rev: 1, on: '' }, m.uuid, shifted().buffer)).toBe(true);
			expect(calls).toEqual([[m.uuid, 'aaa changed this mesh at the same moment: their edit is kept, yours was replaced', 'aaa']]);
			// a commit made ON the kept one is nobody's loss: no second call
			expect(rv.receivePeerMeshGeo('aaa', { rev: 2, on: 'aaa' }, m.uuid, shifted().buffer)).toBe(true);
			expect(calls.length).toBe(1);
			expect(rv.meshReplacedNote(m.uuid)).toBe(calls[0][1]);
			expect(fe.faceOpOnObject(m.uuid, 'move', topTris(live(m.uuid).geometry), { amount: 0.1 }).ok).toBe(true);
			expect(rv.meshReplacedNote(m.uuid)).toBeNull();
		} finally {
			rv.meshRevHooks.replaced = null;
		}
	});

	it('N1: a peer that drops a commit as stale tells its author what it holds (once per 5 s); the author heals it and the next commit applies', () => {
		const { a, b: v, uuid, editA, editB } = crossing(['peerA', 'peerV']);
		const forged = meshGeoMessage(uuid, editB);
		expect(receive(v, { ...forged, rev: 64, on: '' }, 'evil')).toBe(true);
		expect(receive(v, { ...forged, rev: 128, on: '' }, 'evil')).toBe(true);
		expect(v.revs.get(uuid)).toEqual({ n: 128, by: 'evil' });
		const msgA = commit(a, editA);
		expect(receive(v, msgA, a.id), 'the real commit is dropped on the walked peer').toBe(false);
		expect(receive(v, { ...msgA }, a.id)).toBe(false);
		expect(v.newer, 'one notice, on the link of the author').toEqual([{ to: 'peerA', uuid, rev: 128, by: 'evil' }]);
		expect(v.toasts).toEqual([]);
		// the author: its own commit is the live state and the named one is above it -> after the grace, a heal to that peer
		expect(as(a, () => rv.meshNewerNotice(v.id, { uuid, rev: 128, by: 'evil' }))).toBe(true);
		expect(as(a, () => rv.meshNewerNotice(v.id, { uuid, rev: 128, by: 'evil' })), 'one heal per peer and mesh per 5 s').toBe(false);
		expect([a.heals, a.timers.map((t) => t.ms)]).toEqual([[], [rv.REV_NEWER_GRACE_MS]]);
		a.timers[0].run();
		expect(a.heals).toEqual([{ to: 'peerV', uuid }]);
		const heal = as(a, () => rv.withObjectRevs(objectMsg(uuid, { override: true })));
		as(v, () => {
			applyMeshGeo(uuid, editA); // the override replaces the object in place (commandsHandler); here: its geometry
			rv.adoptObjectRevs(heal, true, a.id);
		});
		expect(v.revs.get(uuid)).toEqual({ n: 1, by: 'peerA' });
		expect(view(v)).toEqual(VIEW_A);
		const next = commit(a, editB);
		expect(receive(v, next, a.id), 'the next real commit applies again').toBe(true);
		expect([view(a), view(v)]).toEqual([VIEW_B, VIEW_B]);
	});

	it('N2: a real crossing heals nobody: the loser already holds the winner\'s commit, or gets it inside the grace', () => {
		const { a, b, uuid, editA, editB } = crossing();
		const msgA = commit(a, editA);
		commit(b, editB);
		// the notice overtakes the winner's commit on the loser: scheduled, then the commit lands, then nothing is sent
		expect(as(b, () => rv.meshNewerNotice('peerC', { uuid, rev: 1, by: 'peerA' }))).toBe(true);
		receive(b, msgA, a.id);
		b.timers[0].run();
		expect(b.heals).toEqual([]);
		// and once it holds the winner's commit a notice schedules nothing at all
		expect(as(b, () => rv.meshNewerNotice('peerD', { uuid, rev: 1, by: 'peerA' }))).toBe(false);
		expect(b.timers.length).toBe(1);
	});

	it('N3: the notice is acted on only by the author of the live state, only for a state above its own, only in a valid shape', () => {
		const { a, b, uuid, editA } = crossing();
		const msgA = commit(a, editA);
		receive(b, msgA, a.id);
		const ask = (r, data, from = 'peerX') => as(r, () => rv.meshNewerNotice(from, data));
		expect(ask(b, { uuid, rev: 9, by: 'evil' }), 'not my commit').toBe(false);
		expect(ask(a, { uuid, rev: 1, by: 'peerA' }), 'my own state').toBe(false);
		expect(ask(a, { uuid, rev: 1, by: 'peerZ' }), 'the same n by a higher id is below mine').toBe(false);
		expect(ask(a, { uuid: THREE.MathUtils.generateUUID(), rev: 9, by: 'evil' }), 'a mesh I do not hold').toBe(false);
		for (const bad of [{ uuid, rev: 0, by: 'e' }, { uuid, rev: 2 ** 40, by: 'e' }, { uuid, rev: 9 }, { rev: 9, by: 'e' }, null]) expect(ask(a, bad), JSON.stringify(bad)).toBe(false);
		expect([a.timers, a.heals]).toEqual([[], []]);
		expect(ask(a, { uuid, rev: 1, by: 'aaa' }), 'the same n by a lower id is above mine').toBe(true);
	});
});
