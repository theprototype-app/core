// Roadmap 99 K2 row 3: the wire format is unchanged — proved across TWO TREES. One peer runs the
// newest release (OLD_APP_URL, a v1.72.0 tree), the other this branch (APP_URL); both edit ONE mesh
// and after every step both hold the same geometry BYTES (positions + uvs, Float32), the same
// stored face partition and the same material groups.
//   1. branch extrudes (face session -> commitMesh 'session')           old peer applies it
//   2. old peer insets (its own pre-K2 senders)                          branch applies it
//   3. branch commits a positions-only snapshot (commitMeshGeoSnapshot)  old peer applies it
//   4. branch undoes 3 and 1 (the compact history replays through the one sender): the bytes equal
//      the state before each step, on both peers; redo restores step 3's bytes exactly
//   5. the old peer undoes its own inset; the branch follows
//   5g-5j. (99 K4 family 2) face bevel each way, then a branch vertex + edge bevel and an undo
//   5k-5o. (99 K4 family 3) loop cut each way, then a branch knife + connect and an undo
//   5b-5f. (99 K4 family 1) the branch insets and moves on the kernel, the old peer extrudes the result,
//      the branch extrudes that and undoes it: same bytes + partition after each step
//   5f4a-5f4h. (99 K4 family 4, lane 99-ops-b) the two peers alternate: the old peer opens a hole, the branch
//      fills it on the kernel, the branch reopens it and the old peer fills it (soup) on the kernel output,
//      the branch bridges +x/-x and solidifies the opened mesh on the kernel, then undoes: same bytes +
//      partition after each step
//   5f5a-5f5f. (99 K4 family 5) the branch deletes a face, the old peer deletes a rim edge's faces on the kernel output,
//      the branch merges by distance and undoes it, the old peer merges the same mesh and undoes it
//   5f6a-5f6e. (99 K4 family 6) the branch subdivides a face, the old peer subdivides a rim edge of the kernel output,
//      both symmetrize in turn, the branch undoes one
//   5f7a-5f9b. (99 K5/K6, lane 99-live) the branch flips a face on the triangle frame and the old peer flips it back;
//      the branch grabs the +X face (written in place, touched normals only), the old peer's normals match its own
//      full recompute, the branch undoes it, the old peer grabs (soup); the branch sculpts (spatial hash) and undoes
//   5z1-5z3. (fw-mesh-kernel K9) the branch marks two edges and extrudes (meshgeo carries `edges`): the old peer
//      ignores the field (same bytes, no channel) and still insets; its edit comes back without marks (known loss)
//   6. the old peer (the joiner) reloads and rejoins: its mesh comes back equal (two-peer + reload)
//   T1-T5. (Q10 part 2, a revision stamp per mesh) T1 a branch commit carries `rev` + `on`, the release applies it;
//      T2 a release commit (no stamp) counts as n + 1 on the branch; T3 the release rejoins (`revs` ignored) and still
//      edits; T4 the refused stale undo of 4c sends nothing; T5 two branch tabs commit at the same moment while the
//      release watches: the branch tabs end the same, the release after the one re-send (best effort)
// Run: OLD_APP_URL=https://theprototype.app:<old port>/ APP_URL=https://theprototype.app:<branch port>/ npm run -s e2e mesh-commit-two-tree
const path = require('path');
const h = require('./helpers.cjs');

const OLD_URL = process.env.OLD_APP_URL;

/** a second copy of the helpers whose URL is the old tree's (helpers.cjs reads APP_URL at load) */
function helpersFor(url) {
	const file = require.resolve('./helpers.cjs');
	const keep = process.env.APP_URL;
	const cached = require.cache[file];
	delete require.cache[file];
	process.env.APP_URL = url;
	const copy = require(file);
	process.env.APP_URL = keep;
	require.cache[file] = cached;
	return copy;
}

/** the mesh as comparable facts: FNV of the Float32 bytes, the stored partition, the groups */
const FACTS = (uuid) => {
	const s = window.__tp.test.v1;
	let g;
	s.objectsGroup.subscribe((v) => (g = v))();
	const object = g?.getObjectByProperty('uuid', uuid);
	const geometry = object?.geometry;
	if (!geometry?.attributes?.position) return null;
	const fnv = (array) => {
		const u8 = new Uint8Array(Float32Array.from(array).buffer);
		let x = 0x811c9dc5;
		for (let i = 0; i < u8.length; i++) x = Math.imul(x ^ u8[i], 0x01000193) >>> 0;
		return x.toString(16).padStart(8, '0');
	};
	const flat = geometry.index ? geometry.toNonIndexed() : geometry;
	const faces = s.meshTopology.readStoredFaces(geometry);
	return {
		tris: flat.attributes.position.count / 3,
		positions: fnv(flat.attributes.position.array),
		uvs: flat.attributes.uv ? fnv(flat.attributes.uv.array) : null,
		faces: faces ? JSON.stringify(faces) : null,
		groups: JSON.stringify(
			(geometry.groups ?? []).map((x) => [x.start, x.count, x.materialIndex ?? 0])
		),
		// not part of `same` (each peer derives its normals); the K5 steps compare them explicitly
		normals: flat.attributes.normal ? fnv(flat.attributes.normal.array) : null
	};
};
const facts = (peer, uuid) => peer.page.evaluate(FACTS, uuid);
const same = (a, b) =>
	!!a &&
	!!b &&
	a.tris === b.tris &&
	a.positions === b.positions &&
	a.uvs === b.uvs &&
	a.faces === b.faces;
const show = (f) =>
	f
		? `${f.tris} tris pos ${f.positions} uv ${f.uvs} faces ${f.faces ? f.faces.length + ' chars' : 'none'}`
		: 'none';

// ---- Q10 part 2 (a revision stamp per mesh): rows T1-T5 ----
/** Q10_CF=strip: the branch tabs send their commits without the stamp; Q10_CF=noresend: the winner's
 * re-send to older builds is off. Counterfactual runs only: the T rows named in the PR must turn red. */
const Q10_CF = process.env.Q10_CF || '';
/** this page's peer id */
const idOf = (peer) =>
	peer.page.evaluate(() => {
		let p;
		window.__tp.test.v1.peers.subscribe((v) => (p = v))();
		return p?.peer?.id ?? '';
	});
/** a branch page's revision of the mesh ({ n, by }), its drop count and its last "replaced" words */
const revOf = (peer, uuid) =>
	peer.page.evaluate(async (uuid) => {
		const m = await import('/src/lib/meshGeoApply.js');
		const r = m.meshRev(uuid);
		return { n: r.n, by: r.by, stale: m.meshRevStats().stale, replaced: m.meshReplacedNote(uuid) };
	}, uuid);
/** a positions-only commit on `peer` (the vertex tools' path, no session): 'lift' moves y > 0 up, 'push' moves z > 0 out */
const snapshotOp = (peer, uuid, kind) =>
	peer.page.evaluate(
		({ uuid, kind }) => {
			const s = window.__tp.test.v1;
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const position = g.getObjectByProperty('uuid', uuid).geometry.attributes.position;
			const before = Array.from(position.array);
			const after = before.slice();
			const axis = kind === 'lift' ? 1 : 2;
			let moved = 0;
			for (let i = 0; i < after.length; i += 3)
				if (after[i + axis] > 1e-4) {
					after[i + axis] += kind === 'lift' ? 0.13 : 0.17;
					moved++;
				}
			s.faceEdit.commitMeshGeoSnapshot(uuid, before, after);
			return moved;
		},
		{ uuid, kind }
	);
/** the wire tap of a branch page: every `meshgeo` it sends is noted (keys + stamp); with `holdTo` the ones for that
 * peer wait until `window.__q10.release()` (the crossing); Q10_CF=strip takes the stamp off on the way out */
const tapWire = (peer, holdTo, cf) =>
	peer.page.evaluate(
		async ({ holdTo, cf }) => {
			let p;
			window.__tp.test.v1.peers.subscribe((v) => (p = v))();
			const q = (window.__q10 ??= { sent: [], held: [], holdTo: null, raw: null });
			q.holdTo = holdTo;
			if (cf === 'noresend') (await import('/src/lib/meshGeoApply.js')).meshRevHooks.toOld = null;
			if (q.raw) return;
			q.raw = p.sendTo;
			p.sendTo = function (peerId, conn, payload) {
				if (payload?.type === 'meshgeo') {
					if (cf === 'strip') {
						delete payload.rev;
						delete payload.on;
					}
					q.sent.push({ to: peerId, rev: payload.rev ?? null, on: payload.on ?? null, keys: Object.keys(payload).sort().join(',') });
					if (q.holdTo && peerId === q.holdTo) {
						q.held.push([peerId, conn, payload]);
						return true;
					}
				}
				return q.raw.call(this, peerId, conn, payload);
			};
			q.release = () => {
				q.holdTo = null;
				const n = q.held.length;
				for (const a of q.held.splice(0)) q.raw.call(p, ...a);
				return n;
			};
		},
		{ holdTo: holdTo ?? null, cf }
	);
const sentBy = (peer) => peer.page.evaluate(() => window.__q10.sent.splice(0));

/** a face op in a face session on `peer`: pick the face whose normal is `axis`, run `op`, leave */
const faceOp = (peer, uuid, axis, op) =>
	peer.page.evaluate(
		({ uuid, axis, op }) => {
			const fe = window.__tp.test.v1.faceEdit;
			fe.enterFaceEdit(uuid);
			const faces = fe.currentFaces();
			const k = faces.findIndex((f) => f.normal[axis[1]] * (axis[0] === '-' ? -1 : 1) > 0.9);
			if (k < 0) return { ok: false, why: 'no face along ' + axis };
			fe.highlightFaceByTriangle(faces[k].triIndices[0]);
			if (op !== 'bevel') fe.setFaceOp(op);
			// a click auto-applies extrude / inset (the adjust path); Move is the toolbox's Apply (no click op);
			// Bevel is its own command (two segments)
			const ok =
				op === 'bevel'
					? fe.bevelFaces(0.1, 2) !== false
					: op === 'move'
						? fe.commitFaceOp('move', 0.25) !== false
						: fe.autoApplyFaceOp() !== false;
			fe.exitFaceEdit();
			return { ok };
		},
		{ uuid, axis, op }
	);

/**
 * an element bevel on the branch (99 K4 family 2): an edge of a -z triangle (edge mode) or a vertex on the
 * -z side (vertex mode), trying candidates until the bevel accepts one — a refusal leaves the mesh untouched
 */
const elementBevel = (peer, uuid, kind) =>
	peer.page.evaluate(
		({ uuid, kind }) => {
			const s = window.__tp.test.v1;
			const fe = s.faceEdit;
			const me = s.meshEdit;
			let object;
			s.objectsGroup.subscribe((g) => (object = g.getObjectByProperty('uuid', uuid)))();
			if (kind === 'edge') {
				fe.enterFaceEdit(uuid);
				fe.setFaceSubmode('edges');
				const tris = fe.readTriangles(object.geometry);
				for (let ti = 0; ti < tris.length; ti++) {
					const t = tris[ti];
					const n = t[1].clone().sub(t[0]).cross(t[2].clone().sub(t[0])).normalize();
					if (n.z > -0.9) continue;
					const c = t[0].clone().add(t[1]).add(t[2]).multiplyScalar(1 / 3);
					for (let e = 0; e < 3; e++) {
						const mid = t[e].clone().add(t[(e + 1) % 3]).multiplyScalar(0.5);
						const key = fe.pickEdgeAt(ti, c.clone().lerp(mid, 0.95));
						if (!key) continue;
						fe.pickEdge(key, false);
						if (fe.edgeSelectionSize() !== 1) continue;
						if (fe.bevelEdges(0.05, 1, 0) !== false) {
							fe.setFaceSubmode('faces');
							fe.exitFaceEdit();
							return { ok: true, key };
						}
					}
				}
				fe.setFaceSubmode('faces');
				fe.exitFaceEdit();
				return { ok: false, why: 'no -z edge took the bevel' };
			}
			me.enterEditMode(uuid);
			let controls;
			s.TControls.subscribe((c) => (controls = c))();
			let minZ = Infinity;
			const at = [];
			// one handle per welded position
			const pos = object.geometry.attributes.position;
			const keys = new Set();
			for (let v = 0; v < pos.count; v++) keys.add([pos.getX(v), pos.getY(v), pos.getZ(v)].map((n) => Math.round(n * 1e4)).join(','));
			for (let i = 0; i < keys.size; i++) {
				me.selectHandle(i);
				const p = controls.object?.position;
				if (!p) continue;
				at.push({ i, p: p.clone() });
				minZ = Math.min(minZ, p.z);
			}
			for (const { i, p } of at) {
				if (Math.abs(p.z - minZ) > 1e-4) continue;
				me.clearVertexSelection();
				me.selectHandle(i);
				if (me.bevelSelectedVerts(0.05, 0) !== false) {
					me.exitEditMode();
					return { ok: true, handle: i };
				}
			}
			me.exitEditMode();
			return { ok: false, why: 'no -z vertex took the bevel' };
		},
		{ uuid, kind }
	);

/**
 * a cut (99 K4 family 3): a loop cut through the first face whose ring takes it, a knife line through the
 * mesh's middle on screen, or a connect of the first non-neighbour corner pair of one face that takes it
 */
const cutOp = (peer, uuid, kind) =>
	peer.page.evaluate(
		({ uuid, kind }) => {
			const s = window.__tp.test.v1;
			const fe = s.faceEdit;
			fe.enterFaceEdit(uuid);
			fe.setFaceSubmode('faces');
			try {
				if (kind === 'loopcut') {
					// any paired triangle (a quad) anchors a ring: try them in order until one takes the cut
					let object;
					s.objectsGroup.subscribe((g) => (object = g.getObjectByProperty('uuid', uuid)))();
					const n = fe.readTriangles(object.geometry).length;
					for (let t = 0; t < n; t++) {
						fe.highlightFaceByTriangle(t);
						if (!fe.loopCutReady()) continue;
						if (fe.commitLoopCut(1, 0.4) !== false) return { ok: true, anchor: t };
					}
					return { ok: false, why: 'no quad took a loop cut' };
				}
				if (kind === 'knife') {
					let camera;
					s.globalCamera.subscribe((c) => (camera = c))();
					let object;
					s.objectsGroup.subscribe((g) => (object = g.getObjectByProperty('uuid', uuid)))();
					const v = object.getWorldPosition(new s.THREE.Vector3()).project(camera);
					const c = [((v.x + 1) / 2) * window.innerWidth, ((1 - v.y) / 2) * window.innerHeight];
					return { ok: fe.knifePolyline([[c[0] - 700, c[1] + 9], [c[0] + 700, c[1] - 6]]) !== false };
				}
				return { ok: false, why: 'unknown cut ' + kind };
			} finally {
				fe.exitFaceEdit();
			}
		},
		{ uuid, kind }
	);

/** a connect on the branch: two corners of one face that are not neighbours, tried until one is accepted */
const connectOp = (peer, uuid) =>
	peer.page.evaluate((uuid) => {
		const s = window.__tp.test.v1;
		const fe = s.faceEdit;
		let object;
		s.objectsGroup.subscribe((g) => (object = g.getObjectByProperty('uuid', uuid)))();
		const keyOf = (v) => [v.x, v.y, v.z].map((n) => Math.round(n * 1e4)).join(',');
		fe.enterFaceEdit(uuid);
		const tris = fe.readTriangles(object.geometry);
		const faces = fe.currentFaces().map((f) => [...new Set(f.triIndices.flatMap((t) => tris[t].map(keyOf)))]);
		fe.exitFaceEdit();
		for (const keys of faces) {
			if (keys.length < 4) continue;
			for (let i = 0; i < keys.length; i++)
				for (let j = i + 1; j < keys.length; j++) if (fe.connectVertices(uuid, [keys[i], keys[j]])) return { ok: true };
		}
		return { ok: false, why: 'no corner pair took a connect' };
	}, uuid);

/**
 * 99-ops-b families 4-5 in a face session on `peer`: 'delete' the +Y face, 'fill' the hole through one +Y rim edge,
 * 'bridge' the +X and -X faces (one cut), 'solidify' the whole mesh (object granularity, settled); 'fdelete' the -Z
 * face, 'edelete' one +Y rim edge (the faces on it go), 'merge' by distance on a 1.0 grid; family 6: 'subdivide'
 * the -Y face, 'esub' one +Y rim edge, 'symmetrize' across X keeping +X; then leave.
 */
const op4 = (peer, uuid, kind) =>
	peer.page.evaluate(
		({ uuid, kind }) => {
			const s = window.__tp.test.v1;
			const fe = s.faceEdit;
			fe.enterFaceEdit(uuid);
			fe.setFaceSubmode('faces');
			fe.setFaceGranularity('quad');
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const geo = g.getObjectByProperty('uuid', uuid).geometry;
			const tris = fe.readTriangles(geo);
			let top = -Infinity;
			for (const t of tris) for (const v of t) top = Math.max(top, v.y);
			const along = (axis, sign) => {
				const faces = fe.currentFaces();
				let best = -1;
				let far = -Infinity;
				faces.forEach((f, i) => {
					if (f.normal[axis] * sign < 0.9) return;
					const c = f.centroid[axis] * sign;
					if (c > far) {
						far = c;
						best = i;
					}
				});
				return best < 0 ? -1 : faces[best].triIndices[0];
			};
			let ok = false;
			if (kind === 'delete') {
				const t = along('y', 1);
				if (t >= 0) {
					fe.highlightFaceByTriangle(t);
					fe.pickFaceUnit(t);
					ok = fe.commitFaceOp('delete', 0) !== false;
				}
			} else if (kind === 'fdelete') {
				const t = along('z', -1);
				if (t >= 0) {
					fe.highlightFaceByTriangle(t);
					fe.pickFaceUnit(t);
					ok = fe.commitFaceOp('delete', 0) !== false;
				}
			} else if (kind === 'merge') {
				// a coarse grid (cell 1.0): half the box folds onto the other half, dropping what collapses
				ok = fe.mergeByDistance(1.0) !== false;
			} else if (kind === 'subdivide') {
				// the -Y face (the steps before it took the +Y and -Z faces away)
				const t = along('y', -1);
				if (t >= 0) {
					fe.highlightFaceByTriangle(t);
					fe.pickFaceUnit(t);
					ok = fe.commitFaceOp('subdivide', 0) !== false;
				}
			} else if (kind === 'symmetrize') {
				ok = fe.symmetrizeMesh('x', 1) !== false;
			} else if (kind === 'fill' || kind === 'edelete' || kind === 'esub') {
				fe.setFaceSubmode('edges');
				for (let ti = 0; ti < tris.length && !ok; ti++) {
					const t = tris[ti];
					const c = t[0].clone().add(t[1]).add(t[2]).multiplyScalar(1 / 3);
					for (let e = 0; e < 3 && !ok; e++) {
						if (!(Math.abs(t[e].y - top) < 1e-4 && Math.abs(t[(e + 1) % 3].y - top) < 1e-4)) continue;
						const key = fe.pickEdgeAt(ti, c.clone().lerp(t[e].clone().add(t[(e + 1) % 3]).multiplyScalar(0.5), 0.95));
						if (!key) continue;
						fe.pickEdge(key, false);
						ok = (kind === 'fill' ? fe.fillHole() : kind === 'esub' ? fe.subdivideSelectedEdges() : fe.deleteSelectedEdges()) !== false;
						if (!ok) fe.clearEdgeSelection?.();
					}
				}
				fe.setFaceSubmode('faces');
			} else if (kind === 'bridge') {
				const a = along('x', 1);
				const b = along('x', -1);
				if (a >= 0 && b >= 0) {
					fe.toggleFaceSelection(a);
					fe.toggleFaceSelection(b);
					ok = fe.bridgeFaces(1, 0, false) !== false;
				}
			} else if (kind === 'flip' || kind === 'unflip') {
				// 'unflip' = the face a flip turned inside out: it still sits at +X but faces -X
				let t = -1;
				if (kind === 'flip') t = along('x', 1);
				else {
					let far = -Infinity;
					for (const f of fe.currentFaces())
						if (f.normal.x < -0.9 && f.centroid.x > far) (far = f.centroid.x), (t = f.triIndices[0]);
				}
				if (t >= 0) {
					fe.highlightFaceByTriangle(t);
					fe.pickFaceUnit(t);
					ok = fe.commitFaceOp('flip', 0) !== false;
				}
			} else if (kind === 'grab') {
				// 99 K5: the +X face moved 0.1 out in a live drag of 5 frames, then committed
				const t = along('x', 1);
				const fi = t >= 0 ? fe.currentFaces().findIndex((f) => f.triIndices.includes(t)) : -1;
				if (fi >= 0) {
					fe.highlightFaceByTriangle(t);
					fe.pickFaceUnit(t);
					if (fe.beginFaceGrab(fi) !== false) {
						const V3 = fe.currentFaces()[fi].centroid.constructor;
						for (let i = 1; i <= 5; i++) fe.applyFaceGrab({ dPos: new V3(0.02 * i, 0, 0) });
						ok = fe.commitFaceGrab() !== false;
					}
				}
			} else if (kind === 'sculpt') {
				// 99 K6: one raise stroke in mesh mode (the brush finds its vertices through the spatial hash)
				fe.exitFaceEdit();
				const ts = s.terrainSculpt;
				if (ts.enterSculpt(uuid) !== false) {
					ts.sculptRadius.set(0.6);
					ts.sculptStrength.set(0.5);
					ts.sculptOp.set('raise');
					ts.beginStroke(uuid);
					for (let i = 0; i < 6; i++) ts.strokeMove(uuid, 0, 0.1 * i - 0.25, 0.016, 0.5);
					ts.endStroke();
					ts.exitSculpt();
					ok = true;
				}
				return { ok };
			} else if (kind === 'solidify') {
				fe.setFaceGranularity('object');
				fe.selectAllFaces();
				ok = fe.beginOpAdjust('solidify', { thickness: 0.1 }) !== false;
				if (ok) fe.settleOpAdjust();
				fe.setFaceGranularity('quad');
			}
			fe.exitFaceEdit();
			return { ok };
		},
		{ uuid, kind }
	);

/** the peer lets go of the mesh (its selection lock): the other peer may edit it next */
const release = (peer, uuid) =>
	peer.page.evaluate(async (uuid) => {
		const s = window.__tp.test.v1;
		const lc = s.lockControl?.releaseLock ? s.lockControl : await s.lockControl;
		lc?.releaseLock?.(uuid);
	}, uuid);

/** wait until the object is free of locks on this page (the other peer's session ended) */
const unlocked = (peer, uuid) =>
	h.eventually(
		() =>
			peer.page.evaluate((uuid) => {
				const s = window.__tp.test.v1;
				if (!s.lockedObjects) return true;
				let locks;
				s.lockedObjects.subscribe((v) => (locks = v))();
				return !(locks ?? []).some((entry) => entry[1] === uuid);
			}, uuid),
		(free) => free === true,
		`${peer.id ?? 'peer'} sees the mesh unlocked (premise)`,
		20000
	);

h.run(async () => {
	if (!OLD_URL) throw new Error('OLD_APP_URL is not set: this suite needs a second (release) tree');
	const hOld = helpersFor(OLD_URL);
	const browser = await h.launch();
	const L = await h.setupPage(browser, 'L'); // this branch
	const O = await hOld.setupPage(browser, 'O'); // the newest release
	const versions = await Promise.all(
		[L, O].map((p) =>
			p.page.evaluate(
				() =>
					window.__tp?.test?.v1?.appVersion ??
					document.querySelector('meta[name="version"]')?.content ??
					null
			)
		)
	);
	console.log(
		`[two-tree] branch page ${h.URL} (${versions[0]}), release page ${OLD_URL} (${versions[1]})`
	);
	h.check(h.URL !== OLD_URL, 'the two peers load from two different trees (premise)');
	await h.connect(O, L);

	const uuid = await L.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		return g.children[g.children.length - 1].uuid;
	});
	await h.eventually(
		() => facts(O, uuid),
		(f) => !!f && f.tris === 12,
		'the release peer holds the branch box (premise)',
		30000
	);

	const agree = async (label) => {
		let a = null;
		let b = null;
		const ok = await h
			.eventually(
				async () => {
					a = await facts(L, uuid);
					b = await facts(O, uuid);
					return same(a, b);
				},
				(v) => v === true,
				label,
				30000
			)
			.catch(() => false);
		if (!same(a, b)) console.log(`[two-tree] ${label}: branch ${show(a)} | release ${show(b)}`);
		return { ok, facts: a };
	};

	// 1. the branch extrudes
	const start = await facts(L, uuid);
	const ext = await faceOp(L, uuid, '+x', 'extrude');
	h.check(ext.ok, 'branch: extrude ran (premise)');
	const s1 = await agree('1. branch extrude -> the release peer holds the same bytes + partition');
	h.check(
		s1.facts.tris > 12 && !!s1.facts.faces,
		`the extrude changed the mesh and stored a partition (${s1.facts.tris} tris)`
	);

	// 2. the release peer insets (the branch created the box, so it holds the selection lock)
	await release(L, uuid);
	await unlocked(O, uuid);
	const ins = await faceOp(O, uuid, '-x', 'inset');
	h.check(ins.ok, 'release: inset ran (premise)');
	const s2 = await agree('2. release inset -> the branch holds the same bytes + partition');
	h.check(s2.facts.positions !== s1.facts.positions, 'the inset changed the mesh (premise)');

	// 3. the branch commits a positions-only snapshot (the vertex tools' commitMeshGeoSnapshot)
	await release(O, uuid);
	await unlocked(L, uuid);
	await L.page.evaluate((uuid) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const position = g.getObjectByProperty('uuid', uuid).geometry.attributes.position;
		const before = Array.from(position.array);
		// a twist past x > 0.5 (doubles: history and the wire round them to Float32)
		const after = before.slice();
		const a = (7 * Math.PI) / 180;
		for (let i = 0; i < after.length; i += 3)
			if (after[i] > 0.5 + 1e-4) {
				const y = after[i + 1];
				const z = after[i + 2];
				after[i + 1] = y * Math.cos(a) - z * Math.sin(a);
				after[i + 2] = y * Math.sin(a) + z * Math.cos(a);
			}
		s.faceEdit.commitMeshGeoSnapshot(uuid, before, after);
	}, uuid);
	const s3 = await agree('3. branch snapshot commit -> the release peer holds the same bytes');
	h.check(s3.facts.positions !== s2.facts.positions, 'the snapshot changed the mesh (premise)');

	// 4. the branch undoes its snapshot, then its extrude; redo brings the snapshot back
	const undo = (peer, n = 1) =>
		peer.page.evaluate((n) => {
			for (let i = 0; i < n; i++) window.__tp.test.v1.history.undo();
		}, n);
	const redo = (peer) => peer.page.evaluate(() => window.__tp.test.v1.history.redo());
	await undo(L);
	const u1 = await agree('4a. branch undo (snapshot) -> both peers agree');
	h.check(
		u1.facts.positions === s2.facts.positions && u1.facts.faces === s2.facts.faces,
		'4a. ...and hold EXACTLY the bytes before the snapshot'
	);
	await redo(L);
	const r1 = await agree('4b. branch redo -> both peers agree');
	h.check(
		r1.facts.positions === s3.facts.positions,
		'4b. ...and hold EXACTLY the snapshot bytes again'
	);
	// Q10: the extrude is older than the release's inset, so its undo would take the inset away: it is refused
	// with words (the step leaves the stack) and the mesh stays at the bytes before the snapshot, inset kept
	const t4pre = await revOf(L, uuid);
	await undo(L, 2); // the snapshot, then the extrude (the release's inset is not on the branch stack)
	const u2 = await agree('4c. branch undo (snapshot, then the stale extrude) -> both peers agree');
	h.check(
		u2.facts.positions === s2.facts.positions && u2.facts.faces === s2.facts.faces,
		`4c. ...the stale extrude undo is refused: the release's inset stays (${show(u2.facts)} vs ${show(s2.facts)})`
	);
	// T4 (Q10 part 2): of those two undos only the snapshot's went out (one stamped commit); the refused one moved nothing
	const t4 = await revOf(L, uuid);
	h.check(
		Q10_CF === 'strip' || (t4.n === t4pre.n + 1 && t4.by === (await idOf(L))),
		`T4. the refused stale undo sent nothing: the branch revision moved by exactly the snapshot undo (${t4pre.n} -> ${t4.n})`
	);
	await redo(L);
	await agree('4d. branch redo (the snapshot: the refused extrude left the stack) -> both peers agree');

	// 5. the release peer undoes its inset (its own, pre-K2, replay)
	await undo(O);
	await agree('5. release undo (inset) -> the branch follows');

	// 5b-5f. roadmap 99 K4 family 1 (extrude / inset / move on the kernel): the branch runs each op on
	// the kernel, the release peer runs its soup op on the branch's output and the branch its kernel op
	// on the release's output; after every step both peers hold the same bytes + partition
	const s5 = await facts(L, uuid);
	const ins2 = await faceOp(L, uuid, '+y', 'inset');
	h.check(ins2.ok, '5b. branch: inset ran (premise)');
	const s5b = await agree('5b. branch inset (kernel) -> the release peer holds the same bytes + partition');
	h.check(s5b.facts.tris > s5.tris, `5b. ...and the inset added its ring (${s5.tris} -> ${s5b.facts.tris} tris)`);
	const mv = await faceOp(L, uuid, '+y', 'move');
	h.check(mv.ok, '5c. branch: move ran (premise)');
	const s5c = await agree('5c. branch move (kernel) -> the release peer holds the same bytes + partition');
	h.check(
		s5c.facts.tris === s5b.facts.tris && s5c.facts.positions !== s5b.facts.positions,
		'5c. ...and the move moved vertices without changing the triangle count'
	);
	await release(L, uuid);
	await unlocked(O, uuid);
	const ext2 = await faceOp(O, uuid, '-y', 'extrude');
	h.check(ext2.ok, '5d. release: extrude ran on the branch output (premise)');
	await agree('5d. release extrude (soup) on the kernel output -> the branch holds the same bytes + partition');
	await release(O, uuid);
	await unlocked(L, uuid);
	const ext3 = await faceOp(L, uuid, '+z', 'extrude');
	h.check(ext3.ok, '5e. branch: extrude ran on the release output (premise)');
	const s5e = await agree('5e. branch extrude (kernel) on the soup output -> the release peer holds the same bytes + partition');
	h.check(s5e.facts.tris > s5c.facts.tris, '5e. ...and the extrude added walls');
	await undo(L);
	const u5 = await agree('5f. branch undo (kernel extrude) -> both peers agree');
	h.check(u5.facts.tris < s5e.facts.tris, '5f. ...and the extrude is gone');

	// 5g-5j. roadmap 99 K4 family 2 (bevel on the kernel): the branch bevels a face, the release peer bevels
	// the branch's output with its soup code, then the branch bevels a vertex and an edge; both peers agree
	const fb = await faceOp(L, uuid, '+x', 'bevel');
	h.check(fb.ok, '5g. branch: face bevel ran (premise)');
	const s5g = await agree('5g. branch face bevel (kernel) -> the release peer holds the same bytes + partition');
	h.check(s5g.facts.tris > u5.facts.tris, '5g. ...and the bevel added its rings');
	await release(L, uuid);
	await unlocked(O, uuid);
	const fb2 = await faceOp(O, uuid, '-x', 'bevel');
	h.check(fb2.ok, '5h. release: face bevel ran on the branch output (premise)');
	await agree('5h. release face bevel (soup) on the kernel output -> the branch holds the same bytes + partition');
	await release(O, uuid);
	await unlocked(L, uuid);
	const vb = await elementBevel(L, uuid, 'vertex');
	h.check(vb.ok, `5i. branch: vertex bevel ran (premise${vb.why ? ': ' + vb.why : ''})`);
	await agree('5i. branch vertex bevel (kernel) -> the release peer holds the same bytes + partition');
	const eb = await elementBevel(L, uuid, 'edge');
	h.check(eb.ok, `5j. branch: edge bevel ran (premise${eb.why ? ': ' + eb.why : ''})`);
	await agree('5j. branch edge bevel (kernel) -> the release peer holds the same bytes + partition');
	await undo(L);
	await agree('5j. branch undo (kernel edge bevel) -> both peers agree');
	// the vertex bevel leaves every triangle its own face (no quads for a ring): undo it too
	await undo(L);
	const u5j = await agree('5j. branch undo (kernel vertex bevel) -> both peers agree');

	// 5k-5o. roadmap 99 K4 family 3 (the cuts on the kernel): the branch loop cuts, the release peer loop cuts the
	// branch's output with its soup code, then the branch knifes and connects; both peers agree after each, and undo
	const lc = await cutOp(L, uuid, 'loopcut');
	h.check(lc.ok, `5k. branch: loop cut ran (premise${lc.why ? ': ' + lc.why : ''})`);
	const s5k = await agree('5k. branch loop cut (kernel) -> the release peer holds the same bytes + partition');
	h.check(s5k.facts.tris > u5j.facts.tris, '5k. ...and the cut added its band');
	await release(L, uuid);
	await unlocked(O, uuid);
	const lc2 = await cutOp(O, uuid, 'loopcut');
	h.check(lc2.ok, `5l. release: loop cut ran on the branch output (premise${lc2.why ? ': ' + lc2.why : ''})`);
	await agree('5l. release loop cut (soup) on the kernel output -> the branch holds the same bytes + partition');
	await release(O, uuid);
	await unlocked(L, uuid);
	const kn = await cutOp(L, uuid, 'knife');
	h.check(kn.ok, `5m. branch: knife ran (premise${kn.why ? ': ' + kn.why : ''})`);
	const s5m = await agree('5m. branch knife (kernel) -> the release peer holds the same bytes + partition');
	const cn = await connectOp(L, uuid);
	h.check(cn.ok, `5n. branch: connect ran (premise${cn.why ? ': ' + cn.why : ''})`);
	const s5n = await agree('5n. branch connect (kernel) -> the release peer holds the same bytes + partition');
	h.check(s5n.facts.tris === s5m.facts.tris, '5n. ...and the connect kept the triangle count (a face re-split)');
	await undo(L);
	await agree('5o. branch undo (kernel connect) -> both peers agree');

	// 5f0. back to the mesh after 5j for families 4-6: the loop cuts leave T-junctions on the box, and a hole through
	// one is no loop the fill (kernel or release soup alike) can close — so each peer undoes its own cut, newest
	// first (the knife, the release loop cut, the branch loop cut), and both peers must hold 5j's bytes again
	await undo(L);
	await agree('5f0a. branch undo (kernel knife) -> both peers agree');
	await release(L, uuid);
	await unlocked(O, uuid);
	await undo(O);
	await agree('5f0b. release undo (soup loop cut) -> both peers agree');
	await release(O, uuid);
	await unlocked(L, uuid);
	await undo(L);
	const u5f0 = await agree('5f0c. branch undo (kernel loop cut) -> both peers agree');
	h.check(
		u5f0.facts.positions === u5j.facts.positions && u5f0.facts.faces === u5j.facts.faces,
		'5f0c. ...and hold EXACTLY the bytes + partition after 5j'
	);

	// 5f4a-5f4h. lane 99-ops-b family 4 (bridge / fill / solidify on the kernel), alternating with the release peer
	const f4 = async (peer, kind, label) => {
		const other = peer === L ? O : L;
		await release(other, uuid);
		await unlocked(peer, uuid);
		const r = await op4(peer, uuid, kind);
		h.check(r.ok, `${label}: ${kind} ran (premise)`);
		return agree(`${label}: ${peer === L ? 'branch (kernel)' : 'release (soup)'} ${kind} -> both peers hold the same bytes + partition`);
	};
	const s5f4pre = await facts(L, uuid);
	const s5f4a = await f4(O, 'delete', '5f4a');
	h.check(s5f4a.facts.tris < s5f4pre.tris, '5f4a. ...and the release opened a hole');
	const s5f4b = await f4(L, 'fill', '5f4b');
	h.check(s5f4b.facts.tris > s5f4a.facts.tris, '5f4b. ...and the branch capped it');
	await f4(L, 'delete', '5f4c');
	const s5f4d = await f4(O, 'fill', '5f4d');
	h.check(s5f4d.facts.tris === s5f4b.facts.tris, '5f4d. ...the release fill on the kernel output caps it the same size');
	const s5f4e = await f4(L, 'bridge', '5f4e');
	h.check(s5f4e.facts.tris !== s5f4d.facts.tris, '5f4e. ...and the branch tunnel changed the mesh');
	await f4(O, 'delete', '5f4f');
	const s5f4g = await f4(L, 'solidify', '5f4g');
	h.check(s5f4g.facts.tris > s5f4e.facts.tris, '5f4g. ...and the branch solidify added a back and a rim');
	await undo(L);
	const s5f4h = await agree('5f4h. branch undo (kernel solidify) -> both peers agree');
	h.check(s5f4h.facts.tris < s5f4g.facts.tris, '5f4h. ...and the solidify is gone');

	// 5f5a-5f5f. lane 99-ops-b family 5 (merge / dissolve / delete on the kernel)
	const s5f5a = await f4(L, 'fdelete', '5f5a');
	h.check(s5f5a.facts.tris < s5f4h.facts.tris, '5f5a. ...and the branch deleted the -Z face');
	const s5f5b = await f4(O, 'edelete', '5f5b');
	h.check(s5f5b.facts.tris < s5f5a.facts.tris, '5f5b. ...and the release deleted the faces on a rim edge of the kernel output');
	const s5f5c = await f4(L, 'merge', '5f5c');
	h.check(s5f5c.facts.tris < s5f5b.facts.tris, '5f5c. ...and the branch merge dropped the collapsed triangles');
	await undo(L);
	const s5f5d = await agree('5f5d. branch undo (kernel merge) -> both peers agree');
	h.check(s5f5d.facts.positions === s5f5b.facts.positions, '5f5d. ...and hold EXACTLY the bytes before the merge');
	const s5f5e = await f4(O, 'merge', '5f5e');
	// 99 K6: the branch merge clusters by distance (greedy targets through the spatial hash), the release by grid
	// cell, so at a big threshold the two may drop different counts; both must drop some
	h.check(s5f5e.facts.tris < s5f5b.facts.tris, '5f5e. ...the release merge (soup) on the kernel output drops triangles too');
	await undo(O);
	await agree('5f5f. release undo (soup merge) -> both peers agree');

	// 5f6a-5f6e. lane 99-ops-b family 6 (subdivide / symmetrize on the kernel)
	const s5f6a = await f4(L, 'subdivide', '5f6a');
	h.check(s5f6a.facts.tris > s5f5b.facts.tris, '5f6a. ...and the branch subdivided the -Y face');
	const s5f6b = await f4(O, 'esub', '5f6b');
	h.check(s5f6b.facts.tris > s5f6a.facts.tris, '5f6b. ...and the release split a rim edge of the kernel output');
	const s5f6c = await f4(L, 'symmetrize', '5f6c');
	h.check(s5f6c.facts.positions !== s5f6b.facts.positions, '5f6c. ...and the branch symmetrize changed the mesh');
	await f4(O, 'symmetrize', '5f6d');
	await undo(L);
	await agree('5f6e. branch undo (kernel symmetrize) -> both peers agree');

	// 5f7a-5f9b. lane 99-live (K5 live edits, K6 sculpt on the hash)
	const s5f7pre = await facts(L, uuid);
	const s5f7a = await f4(L, 'flip', '5f7a');
	h.check(s5f7a.facts.positions !== s5f7pre.positions, '5f7a. ...and the branch flip (triangle frame) rewound the face');
	const s5f7b = await f4(O, 'unflip', '5f7b');
	h.check(s5f7b.facts.positions === s5f7pre.positions, '5f7b. ...the release flip of the same face restores the bytes');
	const s5f8a = await f4(L, 'grab', '5f8a');
	h.check(s5f8a.facts.positions !== s5f7b.facts.positions, '5f8a. ...and the branch grab (in place) moved the face');
	h.check(
		!!s5f8a.facts.normals && s5f8a.facts.normals === (await facts(O, uuid)).normals,
		'5f8a. ...the release peer (full recompute) holds the same normals as the branch (touched only)'
	);
	await undo(L);
	const s5f8b = await agree('5f8b. branch undo (live grab) -> both peers agree');
	h.check(s5f8b.facts.positions === s5f7b.facts.positions, '5f8b. ...and hold EXACTLY the bytes before the grab');
	const s5f8c = await f4(O, 'grab', '5f8c');
	h.check(s5f8c.facts.positions === s5f8a.facts.positions, '5f8c. ...the release grab (soup) lands the same bytes as the branch grab');
	const s5f9a = await f4(L, 'sculpt', '5f9a');
	h.check(s5f9a.facts.positions !== s5f8c.facts.positions, '5f9a. ...and the branch sculpt stroke (spatial hash) changed the mesh');
	await undo(L);
	const s5f9b = await agree('5f9b. branch undo (sculpt stroke) -> both peers agree');
	h.check(s5f9b.facts.positions === s5f8c.facts.positions, '5f9b. ...and hold EXACTLY the bytes before the stroke');

	// 5z1-5z3. (fw-mesh-kernel K9) the branch marks two edges and extrudes: its meshgeo carries the optional
	// `edges` field; the release peer ignores it (same bytes, no channel) and still edits; its edit comes back
	// without marks, so the branch drops them (the known old-peer loss, written in the changelog)
	const edgeInfo = (peer) =>
		peer.page.evaluate(async (uuid) => {
			const s = window.__tp.test.v1;
			const mt = typeof s.meshTopology?.then === 'function' ? await s.meshTopology : s.meshTopology;
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const geometry = g.getObjectByProperty('uuid', uuid)?.geometry;
			const stored = geometry?.userData?.__edges;
			const read = typeof mt?.readStoredEdges === 'function' ? mt.readStoredEdges(geometry) : undefined;
			return { raw: stored === undefined ? 'absent' : 'present', count: read ? read.at.length : 0 };
		}, uuid);
	const edgeOp = async (peer, label, op) => {
		for (const axis of ['+y', '-y', '+z', '-z']) {
			const r = await faceOp(peer, uuid, axis, op);
			if (r.ok) return true;
		}
		h.check(false, `${label}: ${op} found a face (premise)`);
		return false;
	};
	await release(O, uuid);
	await unlocked(L, uuid);
	const marked = await L.page.evaluate(async (uuid) => {
		const s = window.__tp.test.v1;
		const mt = typeof s.meshTopology?.then === 'function' ? await s.meshTopology : s.meshTopology;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const geometry = g.getObjectByProperty('uuid', uuid).geometry;
		// two sides that are real edges: a side two triangles of the SAME stored face share is that n-gon's diagonal,
		// not an edge, and the kernel rightly drops a mark on it (run 2 marked corners 0 + 3 and kept 1)
		const P = geometry.attributes.position.array;
		const key = (c) => [0, 1, 2].map((x) => Math.round(P[c * 3 + x] * 1e4)).join(',');
		const faces = mt.readStoredFaces(geometry) ?? [];
		const faceOf = new Map();
		faces.forEach((f, i) => f.forEach((t) => faceOf.set(t, i)));
		const sideOf = (c) => [key(c), key(c - (c % 3) + (((c % 3) + 1) % 3))].sort().join('|');
		const inner = new Set();
		for (const f of faces) {
			const seen = new Set();
			for (const t of f)
				for (let k = 0; k < 3; k++) {
					const sd = sideOf(t * 3 + k);
					if (seen.has(sd)) inner.add(sd);
					seen.add(sd);
				}
		}
		const at = [];
		for (let c = 0; c < P.length / 3 && at.length < 2; c++) if (!inner.has(sideOf(c))) at.push(c);
		// the first real side sharp (bit 9), the second a seam (bit 8)
		mt.storeEdges(geometry, { at, val: [0x200, 0x100] });
		return mt.readStoredEdges(geometry)?.at.length ?? 0;
	}, uuid);
	h.check(marked === 2, `5z0. the branch stored two edge marks (premise, ${marked})`);
	const z1pre = await facts(L, uuid);
	await edgeOp(L, '5z1', 'extrude');
	const z1 = await agree('5z1. branch extrude of a marked mesh (meshgeo + edges) -> the release peer holds the same bytes + partition');
	h.check(z1.facts.tris > z1pre.tris, `5z1. ...and the extrude grew the mesh (${z1pre.tris} -> ${z1.facts.tris} tris)`);
	const z1L = await edgeInfo(L);
	h.check(z1L.count === 2, `5z1. ...the branch kept its marks through the kernel op (${z1L.count})`);
	const z1O = await edgeInfo(O);
	h.check(z1O.raw === 'absent', `5z1. ...the release peer ignored the edges field (no channel: ${z1O.raw})`);
	await release(L, uuid);
	await unlocked(O, uuid);
	await edgeOp(O, '5z2', 'inset');
	const z2 = await agree('5z2. release inset of that mesh -> the branch holds the same bytes + partition');
	h.check(z2.facts.positions !== z1.facts.positions, '5z2. ...and the release inset changed the mesh');
	const z2L = await edgeInfo(L);
	h.check(z2L.raw === 'absent' && z2L.count === 0, `5z2. ...the release edit came back without marks: the branch dropped them (${z2L.raw}, ${z2L.count})`);
	await release(O, uuid);
	await unlocked(L, uuid);
	await edgeOp(L, '5z3', 'extrude');
	const z3 = await agree('5z3. branch extrude after the loss -> both peers agree');
	h.check(z3.facts.positions !== z2.facts.positions, '5z3. ...and the branch extrude changed the mesh');

	// T1. a branch commit carries the stamp (`rev`, `on`); the release ignores both and applies it
	await release(L, uuid);
	await unlocked(O, uuid);
	await tapWire(L, null, Q10_CF);
	const idL = await idOf(L);
	const idO = await idOf(O);
	const t1pre = await revOf(L, uuid);
	const t1moved = await snapshotOp(L, uuid, 'lift');
	const t1 = await agree('T1. branch commit with a stamp -> the release peer holds the same bytes + partition');
	h.check(t1moved > 0 && t1.facts.positions !== z3.facts.positions, `T1. ...and the commit changed the mesh (${t1moved} corners)`);
	const t1sent = (await sentBy(L)).filter((m) => m.to === idO);
	const t1rev = await revOf(L, uuid);
	h.check(
		t1sent.length === 1 && t1sent[0].rev === t1pre.n + 1 && t1sent[0].on === t1pre.by,
		`T1. ...the message to the release carried rev ${t1pre.n + 1} on the state it was built on (${JSON.stringify(t1sent.map((m) => [m.rev, m.on === t1pre.by]))})`
	);
	h.check(t1rev.n === t1pre.n + 1 && t1rev.by === idL, `T1. ...and the branch holds that revision as its own (${t1rev.n})`);
	// T2. the release commits (no stamp): the branch applies it in arrival order and counts it as n + 1 by the release
	await edgeOp(O, 'T2', 'inset');
	const t2 = await agree('T2. release commit without a stamp -> the branch holds the same bytes + partition');
	h.check(t2.facts.positions !== t1.facts.positions, 'T2. ...and the release commit changed the mesh');
	const t2rev = await revOf(L, uuid);
	// (a release face op sends its mesh more than once: each unstamped message is one revision)
	h.check(t2rev.n > t1rev.n && t2rev.by === idO, `T2. ...the branch counts it as a newer revision by the release peer (${t1rev.n} -> ${t2rev.n}, by the release: ${t2rev.by === idO})`);
	h.check(t2rev.stale === t1rev.stale && t2rev.replaced === null, 'T2. ...nothing was dropped and nobody was told of a crossing');

	// 6. two-peer + reload: the joiner reloads and rejoins
	const beforeReload = await facts(L, uuid);
	// a plain reload with a long boot wait (a third boot in one browser takes 50-90 s headless)
	await O.page.reload({ waitUntil: 'domcontentloaded' });
	await O.page.waitForFunction(() => !!window.__tp?.test?.v1?.peers, null, { timeout: 150000 });
	await h.eventually(
		() =>
			O.page.evaluate(() => {
				let p;
				window.__tp.test.v1.peers.subscribe((v) => (p = v))();
				return Object.values(p?.connections ?? {}).some((c) => c?.open);
			}),
		(v) => v === true,
		'6. the release peer rejoined after its reload (premise)',
		60000
	);
	const back = await h
		.eventually(
			() => facts(O, uuid),
			(f) => !!f && f.positions === beforeReload.positions,
			'6. ...and holds the branch mesh bytes again',
			60000
		)
		.catch(() => false);
	if (!back)
		console.log(
			`[two-tree] reload: branch ${show(beforeReload)} | release ${show(await facts(O, uuid))}`
		);

	// T3. row 6 with the stamp: the rejoining release got `object` + `revs` and ignored the field; it still edits
	h.check(same(await facts(O, uuid), beforeReload), 'T3. the release holds the branch mesh after its reload: `revs` on the handshake is ignored');
	const idO2 = await idOf(O);
	const t3pre = await revOf(L, uuid);
	await unlocked(O, uuid);
	await edgeOp(O, 'T3', 'inset');
	const t3 = await agree('T3. release commit after the rejoin -> the branch holds the same bytes + partition');
	h.check(t3.facts.positions !== beforeReload.positions, 'T3. ...and that commit changed the mesh');
	const t3rev = await revOf(L, uuid);
	h.check(t3rev.n > t3pre.n && t3rev.by === idO2, `T3. ...counted on the branch as a newer revision by the release peer (${t3pre.n} -> ${t3rev.n})`);

	// T5 (best effort for the release). A SECOND branch tab joins; the two branch tabs commit at the same moment
	// (each one's commit to the other is held on the wire) while the release watches and gets the LOSER's last.
	await release(O, uuid);
	const M = await h.setupPage(browser, 'M');
	await h.connect(M, L);
	const idM = await idOf(M);
	const idL5 = await idOf(L);
	await h.eventually(
		() =>
			M.page.evaluate(() => {
				let p;
				window.__tp.test.v1.peers.subscribe((v) => (p = v))();
				return Object.values(p?.connections ?? {}).filter((c) => c?.open).length;
			}),
		(n) => n >= 2,
		'T5. the second branch tab is linked to both peers (premise)',
		60000
	);
	await h
		.eventually(() => facts(M, uuid), (f) => same(f, t3.facts), 'T5. the second branch tab holds the mesh (premise)', 60000)
		.catch(() => false);
	const t5L = await revOf(L, uuid);
	const t5M = await revOf(M, uuid);
	h.check(
		Q10_CF === 'strip' || (same(await facts(M, uuid), t3.facts) && t5M.n === t5L.n && t5M.by === t5L.by),
		`T5. the joiner took the revision with the object (${t5M.n} vs ${t5L.n}, same author: ${t5M.by === t5L.by})`
	);
	await unlocked(L, uuid);
	await unlocked(M, uuid);
	const [W, Z] = idL5 < idM ? [L, M] : [M, L]; // the lower peer id keeps its edit
	const [idW, idZ] = idL5 < idM ? [idL5, idM] : [idM, idL5];
	await tapWire(W, idZ, Q10_CF);
	await tapWire(Z, idW, Q10_CF);
	await snapshotOp(W, uuid, 'push');
	const wFacts = await facts(W, uuid);
	await h.eventually(() => facts(O, uuid), (f) => same(f, wFacts), 'T5. the release got the first commit (premise)', 20000);
	await snapshotOp(Z, uuid, 'lift');
	const zFacts = await facts(Z, uuid);
	h.check(!same(wFacts, zFacts), 'T5. the two commits differ (premise)');
	await h.eventually(() => facts(O, uuid), (f) => same(f, zFacts), 'T5. the release got the losing commit last: it holds the other mesh (premise)', 20000);
	const before5 = { W: await revOf(W, uuid), Z: await revOf(Z, uuid) };
	h.check(before5.W.n === before5.Z.n && before5.W.by === idW && before5.Z.by === idZ, `T5. both commits are revision ${before5.W.n}, each by its own tab (premise)`);
	const freed = [await W.page.evaluate(() => window.__q10.release()), await Z.page.evaluate(() => window.__q10.release())];
	h.check(freed[0] === 1 && freed[1] === 1, `T5. one commit was held each way (premise, ${freed})`);
	await h
		.eventually(
			async () => [await facts(W, uuid), await facts(Z, uuid)],
			([a, b]) => same(a, wFacts) && same(b, wFacts),
			'T5. branch x branch at the same moment: both branch tabs end on the SAME mesh, the lower peer id\'s commit',
			20000
		)
		.catch(() => false);
	const after5 = { W: await revOf(W, uuid), Z: await revOf(Z, uuid) };
	h.check(after5.Z.n === before5.Z.n && after5.Z.by === idW && after5.W.by === idW, 'T5. ...both hold that revision by the tab whose edit was kept');
	h.check(
		typeof after5.Z.replaced === 'string' && after5.Z.replaced.endsWith('changed this mesh at the same moment: their edit is kept, yours was replaced'),
		`T5. ...the tab whose edit was replaced is told so (${after5.Z.replaced})`
	);
	h.check(after5.W.replaced === null && after5.W.stale === before5.W.stale + 1, `T5. ...the other tab dropped the late commit and is not told "replaced" (${before5.W.stale} -> ${after5.W.stale})`);
	await h
		.eventually(() => facts(O, uuid), (f) => same(f, wFacts), 'T5. (best effort) the watching release ends on the kept mesh too, after the one re-send', 20000)
		.catch(() => false);

	await h.finish(browser);
});
