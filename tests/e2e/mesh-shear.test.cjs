// Edit Mesh SHEAR in the toolbox (lane mac-edit-mesh-shear, base #778's gizmo frames).
//
// A person picks faces / edges / vertices, sets move axis + along axis + amount, and presses Shear: every picked
// vertex moves along the gizmo's `axis` by `amount` times its distance from the GIZMO'S POINT along the gizmo's
// `along` axis, in the frame the gizmo shows (World = unturned, Local = the pick's own frame). One undo step,
// one meshgeo message: a peer converges to the same mesh.
//
// Every expected position is DERIVED in-test from the seated gizmo's own pose (read off TransformControls just
// before the press) and the mesh before; each row also states the answer a WRONG frame / pivot would give and
// asserts the mesh is not that.
//   1  the pane: the button in all three modes, the options, the pick-first hint, axis / along never equal
//   2  faces, World, a turned box: the world frame about the gizmo's point
//   3  faces, Local, one side face: the face's own frame (Z = its normal), not the world's
//   4  vertices (the button click itself applies), World
//   5  edges: the picked edge's two ends
//   6  one undo step restores the mesh exactly; the pick survives
//   7  a peer converges byte for byte
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/mesh-shear.test.cjs
const h = require('./helpers.cjs');

/** the mesh as a canonical string (local positions) */
const soup = (page, uuid) =>
	page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const object = g.getObjectByProperty('uuid', uuid);
		if (!object) return '';
		return s.faceEdit
			.trisToPositions(s.faceEdit.readTriangles(object.geometry))
			.map((n) => n.toFixed(4))
			.join(',');
	}, uuid);

/** a fresh 1 x 1 x 1 box; `turn` sets its rotation on THIS page (the shear writes local positions either way) */
const freshBox = (page, turn) =>
	page.evaluate((turn) => {
		const s = window.__tp?.test.v1;
		s.faceEdit.exitFaceEdit?.();
		s.meshEdit.exitEditMode?.();
		s.commandsHandler.sceneCommand('/clear all');
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g.children[g.children.length - 1];
		if (turn) {
			o.rotation.set(turn[0], turn[1], turn[2]);
			o.position.set(0.3, 1.2, -0.4);
			o.updateMatrixWorld(true);
		}
		return o.uuid;
	}, turn);

/**
 * Read the seated gizmo's pose and the mesh (world), run `press` in the page, then the mesh after.
 * Returns {seated, pivot, X, Y, Z, before, after} (world arrays; X / Y / Z = the gizmo's axes).
 */
const pressAndRead = (page, uuid, pressSelector) =>
	page.evaluate(
		async ({ uuid, pressSelector }) => {
			const s = window.__tp.test.v1;
			const T = s.THREE;
			let g;
			let tc;
			s.objectsGroup.subscribe((v) => (g = v))();
			s.TControls.subscribe((v) => (tc = v))();
			const o = g.getObjectByProperty('uuid', uuid);
			const worldOf = () => {
				o.updateMatrixWorld(true);
				// triangle-corner order (an indexed primitive expanded), the order the first edit's soup keeps
				const p = o.geometry.attributes.position;
				const idx = o.geometry.index;
				const out = [];
				for (let c = 0; c < (idx ? idx.count : p.count); c++) out.push(new T.Vector3().fromBufferAttribute(p, idx ? idx.getX(c) : c).applyMatrix4(o.matrixWorld).toArray());
				return out;
			};
			const proxy = tc?.object ?? null;
			const seated = !!proxy && proxy !== o;
			let pivot = null;
			let q = new T.Quaternion();
			if (seated) {
				proxy.updateMatrixWorld(true);
				pivot = proxy.getWorldPosition(new T.Vector3()).toArray();
				q = proxy.getWorldQuaternion(new T.Quaternion());
			}
			const axis = (v) => new T.Vector3(...v).applyQuaternion(q).toArray();
			const before = worldOf();
			document.querySelector(pressSelector).click();
			await new Promise((r) => setTimeout(r, 150));
			return { seated, pivot, X: axis([1, 0, 0]), Y: axis([0, 1, 0]), Z: axis([0, 0, 1]), before, after: worldOf() };
		},
		{ uuid, pressSelector }
	);

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addS = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** the largest distance, vertex by vertex (Infinity when the two do not even have the same corners) */
const worst = (got, want) => (got.length !== want.length ? Infinity : got.reduce((m, v, i) => Math.max(m, dist(v, want[i])), 0));
/** the expected mesh: picked (by a predicate on the BEFORE world position) moves along M by k * ((p - pivot) . A) */
const expect = (before, picked, pivot, M, A, k) => before.map((p) => (picked(p) ? addS(p, M, k * dot(sub(p, pivot), A)) : p));

const setParams = (page, axis, along, amount) =>
	page.evaluate(
		({ axis, along, amount }) => {
			const mt = window.__tp.test.v1.meshToolParams;
			mt.shearAxis.set(axis);
			mt.shearAlong.set(along);
			mt.shearAmount.set(amount);
		},
		{ axis, along, amount }
	);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate(async () => {
		// the stores the suite reaches (lazy debug hooks)
		const s = window.__tp.test.v1;
		void s.meshToolParams;
		void s.faceEdit;
		void s.meshEdit;
	});

	// ================================================================ 1. the pane
	let uuid = await freshBox(A.page, null);
	await A.page.evaluate((uuid) => {
		const s = window.__tp.test.v1;
		s.meshToolParams.resetToolParams();
		s.faceEdit.enterFaceEdit(uuid);
		s.faceEdit.setFaceSubmode('faces');
		s.faceEdit.clearFaceSelection?.();
	}, uuid);
	await A.page.waitForTimeout(400);
	const soup0 = await soup(A.page, uuid);
	h.check((await A.page.locator('#mesh-op-shear').count()) === 1, '1. the faces Operations grid has Shear (#mesh-op-shear)');
	await A.page.click('#mesh-op-shear');
	await A.page.waitForTimeout(300);
	h.check((await A.page.locator('#shear-params').count()) === 1 && (await A.page.locator('#shear-amount').count()) === 1, '1. pressing it opens the Shear options (move / along / amount)');
	h.check((await soup(A.page, uuid)) === soup0, '1. with nothing picked it changes nothing');
	// axis and along can never be the same: choosing along = the move axis swaps them
	await A.page.click('#shear-along-x');
	await A.page.waitForTimeout(100);
	let p = await A.page.evaluate(() => window.__tp.test.v1.meshToolParams.toolParams());
	h.check(p.shearAlong === 'x' && p.shearAxis === 'y', `1. along X while moving X swaps them (axis ${p.shearAxis}, along ${p.shearAlong})`);
	for (const mode of ['edges', 'vertices']) {
		await A.page.evaluate(
			({ uuid, mode }) => {
				const s = window.__tp.test.v1;
				if (mode === 'edges') s.faceEdit.setFaceSubmode('edges');
				else {
					s.faceEdit.exitFaceEdit();
					s.meshEdit.enterEditMode(uuid);
					s.meshEdit.clearVertexSelection();
				}
			},
			{ uuid, mode }
		);
		await A.page.waitForTimeout(400);
		h.check((await A.page.locator('#mesh-op-shear').count()) === 1, `1. the ${mode} row has Shear too`);
	}
	await A.page.click('#mesh-op-shear');
	await A.page.waitForTimeout(300);
	const hint = await A.page.evaluate(() => document.querySelector('#mesh-op-hint')?.textContent || '');
	h.check(/pick vertices first/i.test(hint) && (await soup(A.page, uuid)) === soup0, `1. vertices, nothing picked: the pick-first hint ("${hint.trim()}"), nothing changed`);
	await A.page.evaluate(() => window.__tp.test.v1.meshEdit.exitEditMode());

	// ============================================== 2. faces, World, a turned box
	const TURN = [0.4, 0.6, -0.3];
	uuid = await freshBox(A.page, TURN);
	await A.page.evaluate((uuid) => {
		const fe = window.__tp.test.v1.faceEdit;
		fe.faceGizmoSpace.set('world');
		fe.enterFaceEdit(uuid);
		fe.setFaceSubmode('faces');
		fe.selectAllFaces();
		fe.setFaceOp('move');
		fe.attachFaceGizmo();
	}, uuid);
	await setParams(A.page, 'x', 'y', 0.5);
	await A.page.waitForTimeout(300);
	let r = await pressAndRead(A.page, uuid, '#mesh-op-shear');
	h.check(r.seated && dist(r.X, [1, 0, 0]) < 1e-6, `2. premise: the gizmo is seated, unturned (World) (seated ${r.seated})`);
	let want = expect(r.before, () => true, r.pivot, r.X, r.Y, 0.5);
	const centre = r.before.reduce((c, v) => addS(c, v, 1 / r.before.length), [0, 0, 0]);
	const wrongPivot = expect(r.before, () => true, [0, 0, 0], r.X, r.Y, 0.5);
	h.check(worst(r.after, want) < 1e-4 && worst(r.after, wrongPivot) > 0.1, `2. every corner: world X += 0.5 x its world height above the gizmo's point (worst ${worst(r.after, want).toExponential(2)}; about the world origin it would be off by ${worst(r.after, wrongPivot).toFixed(3)}; centre ${centre.map((v) => v.toFixed(2))})`);
	const turnedX = await A.page.evaluate((uuid) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', uuid);
		return [new s.THREE.Vector3(1, 0, 0).applyQuaternion(o.getWorldQuaternion(new s.THREE.Quaternion())).toArray(), new s.THREE.Vector3(0, 1, 0).applyQuaternion(o.getWorldQuaternion(new s.THREE.Quaternion())).toArray()];
	}, uuid);
	const objectFrame = expect(r.before, () => true, r.pivot, turnedX[0], turnedX[1], 0.5);
	h.check(worst(r.after, objectFrame) > 0.05, `2. counterfactual: the object's own frame would be off by ${worst(r.after, objectFrame).toFixed(3)}`);
	const afterWorldSoup = await soup(A.page, uuid);

	// ======================================= 6 (on row 2). one undo step, exact
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await A.page.waitForTimeout(300);
	const undone = await A.page.evaluate((uuid) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', uuid);
		o.updateMatrixWorld(true);
		const p = o.geometry.attributes.position;
		const idx = o.geometry.index;
		const out = [];
		for (let c = 0; c < (idx ? idx.count : p.count); c++) out.push(new s.THREE.Vector3().fromBufferAttribute(p, idx ? idx.getX(c) : c).applyMatrix4(o.matrixWorld).toArray());
		return { out, picked: s.faceEdit.faceSelectionInfo?.()?.tris ?? -1 };
	}, uuid);
	h.check(worst(undone.out, r.before) < 1e-6, `6. ONE undo restores the mesh exactly (worst ${worst(undone.out, r.before).toExponential(2)})`);
	h.check(undone.picked === 12, `6. the face pick survives the shear and its undo (${undone.picked} triangles picked)`);
	await A.page.evaluate(() => window.__tp.test.v1.history.redo());
	await A.page.waitForTimeout(300);
	h.check((await soup(A.page, uuid)) === afterWorldSoup, '6. redo brings the same shear back');

	// ================================== 3. faces, Local, one side face: its own frame
	uuid = await freshBox(A.page, TURN);
	await A.page.evaluate((uuid) => {
		const fe = window.__tp.test.v1.faceEdit;
		fe.faceGizmoSpace.set('local');
		fe.enterFaceEdit(uuid);
		fe.setFaceSubmode('faces');
		const faces = fe.currentFaces();
		const side = faces.findIndex((f) => f.normal.x > 0.9);
		fe.pickFaceUnit(faces[side].triIndices[0]);
		fe.setFaceOp('move');
		fe.attachFaceGizmo();
	}, uuid);
	await setParams(A.page, 'z', 'x', 0.8);
	await A.page.waitForTimeout(300);
	r = await pressAndRead(A.page, uuid, '#mesh-op-shear');
	const ownX = await A.page.evaluate((uuid) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', uuid);
		return new s.THREE.Vector3(1, 0, 0).applyQuaternion(o.getWorldQuaternion(new s.THREE.Quaternion())).toArray();
	}, uuid);
	h.check(r.seated && dist(r.Z, ownX) < 1e-4, `3. premise: Local on the +X side face = Z along that face's normal (off ${r.seated ? dist(r.Z, ownX).toExponential(2) : 'not seated'})`);
	// the side face's four corners: the box's own +X side, i.e. furthest along the object's X
	const onSide = (q) => dot(sub(q, r.pivot), ownX) > -1e-4;
	want = expect(r.before, onSide, r.pivot, r.Z, r.X, 0.8);
	const moved = r.before.filter((q, i) => dist(q, r.after[i]) > 1e-4).length;
	const worldInstead = expect(r.before, onSide, r.pivot, [0, 0, 1], [1, 0, 0], 0.8);
	h.check(worst(r.after, want) < 1e-4 && moved > 0, `3. the side face leans out along its own normal by 0.8 x the distance along the gizmo's X (worst ${worst(r.after, want).toExponential(2)}, ${moved} vertex entries moved)`);
	h.check(worst(r.after, worldInstead) > 0.05, `3. counterfactual: the world frame would be off by ${worst(r.after, worldInstead).toFixed(3)}`);

	// ==================================== 4. vertices: the button press applies, World
	uuid = await freshBox(A.page, TURN);
	await A.page.evaluate((uuid) => {
		const s = window.__tp.test.v1;
		s.faceEdit.faceGizmoSpace.set('world');
		s.meshEdit.enterEditMode(uuid);
		s.meshEdit.clearVertexSelection();
		s.meshEdit.selectAllVerts();
	}, uuid);
	await setParams(A.page, 'y', 'z', -0.6);
	await A.page.waitForTimeout(400);
	r = await pressAndRead(A.page, uuid, '#mesh-op-shear');
	h.check(r.seated && dist(r.Y, [0, 1, 0]) < 1e-6, `4. premise: the vertex gizmo is seated, unturned (seated ${r.seated})`);
	want = expect(r.before, () => true, r.pivot, r.Y, r.Z, -0.6);
	h.check(worst(r.after, want) < 1e-4 && worst(r.after, r.before) > 0.05, `4. every vertex: world Y -= 0.6 x its world Z from the gizmo's point (worst ${worst(r.after, want).toExponential(2)})`);
	const vsel = await A.page.evaluate(() => window.__tp.test.v1.meshEdit.vertexSelectionSize ? (() => { let n; window.__tp.test.v1.meshEdit.vertexSelectionSize.subscribe((v) => (n = v))(); return n; })() : -1);
	h.check(vsel === 8, `4. the vertex pick stays (${vsel} of 8)`);
	await A.page.evaluate(() => window.__tp.test.v1.meshEdit.exitEditMode());

	// ================================================ 5. edges: the two ends of one edge
	uuid = await freshBox(A.page, null);
	const edge = await A.page.evaluate((uuid) => {
		const fe = window.__tp.test.v1.faceEdit;
		fe.faceGizmoSpace.set('world');
		fe.enterFaceEdit(uuid);
		fe.setFaceSubmode('edges');
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const tris = fe.readTriangles(g.getObjectByProperty('uuid', uuid).geometry);
		const t = tris[0];
		const centroid = t[0].clone().add(t[1]).add(t[2]).multiplyScalar(1 / 3);
		const mid = t[0].clone().add(t[1]).multiplyScalar(0.5);
		const key = fe.pickEdgeAt(0, centroid.clone().lerp(mid, 0.95));
		fe.pickEdge(key);
		fe.setFaceOp('move');
		fe.attachFaceGizmo?.();
		return { key, ends: fe.edgeEndpoints(key).map((q) => [q.x, q.y, q.z]) };
	}, uuid);
	// the edge's ends differ along some axis: lean along the one they differ least in, driven by the one they differ most in
	const d = sub(edge.ends[1], edge.ends[0]).map(Math.abs);
	const names = ['x', 'y', 'z'];
	const alongI = d.indexOf(Math.max(...d));
	const axisI = d.indexOf(Math.min(...d)) === alongI ? (alongI + 1) % 3 : d.indexOf(Math.min(...d));
	await setParams(A.page, names[axisI], names[alongI], 1);
	await A.page.waitForTimeout(300);
	r = await pressAndRead(A.page, uuid, '#mesh-op-shear');
	const unit = (i) => [0, 1, 2].map((k) => (k === i ? 1 : 0));
	// the box is at the origin, unturned: object space = world space
	const isEnd = (q) => edge.ends.some((e) => dist(e, q) < 1e-4);
	const pivotE = r.seated ? r.pivot : edge.ends[0].map((v, k) => (v + edge.ends[1][k]) / 2);
	want = expect(r.before, isEnd, pivotE, unit(axisI), unit(alongI), 1);
	h.check(worst(r.after, want) < 1e-4 && worst(r.after, r.before) > 0.1, `5. the edge's two ends lean ${names[axisI]} by their ${names[alongI]} from the gizmo's point, nothing else moves (worst ${worst(r.after, want).toExponential(2)}, seated ${r.seated})`);
	await A.page.evaluate(() => window.__tp.test.v1.faceEdit.exitFaceEdit());

	// ===================================================== 7. a peer converges
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	uuid = await freshBox(A.page, null);
	await h.eventually(() => soup(B.page, uuid), (s) => s.length > 0, '7. premise: B received the box', 20000);
	await A.page.evaluate((uuid) => {
		const fe = window.__tp.test.v1.faceEdit;
		fe.faceGizmoSpace.set('world');
		fe.enterFaceEdit(uuid);
		fe.setFaceSubmode('faces');
		fe.selectAllFaces();
		fe.setFaceOp('move');
		fe.attachFaceGizmo();
	}, uuid);
	await setParams(A.page, 'x', 'y', 0.7);
	// the Shear pane up WITHOUT the grid button (which would already apply): the pane's own Apply commits
	await A.page.evaluate(() => window.__tp.test.v1.meshToolParams.focusTool('shear'));
	await A.page.waitForTimeout(300);
	const before7 = await soup(A.page, uuid);
	await A.page.click('#mesh-shear-apply');
	await A.page.waitForTimeout(300);
	const mine = await soup(A.page, uuid);
	h.check(mine !== before7, '7. A sheared the box with the pane\'s Apply while connected');
	await h.eventually(async () => (await soup(B.page, uuid)) === mine, (same) => same === true, '7. B converges to byte for byte the same sheared mesh', 20000);
	h.check((await soup(B.page, uuid)) === mine, '7. B holds the sheared mesh');
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(async () => (await soup(B.page, uuid)) === before7, (same) => same === true, '7. A\'s one undo reaches B too', 20000);
	h.check((await soup(B.page, uuid)) === before7, '7. after A\'s undo B is back to the box');
	await A.page.evaluate(() => window.__tp.test.v1.faceEdit.exitFaceEdit());

	await h.finish(browser);
});
