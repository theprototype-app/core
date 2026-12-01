// Roadmap 110 (110-mesh-kernel-fixes): three faults in the person's own Edit Mesh tools, through the toolbox's own
// buttons (#edge-bevel, #mesh-op-loopcut, #edge-delete, #edge-dissolve), then the same op through edit_mesh
// (executeAiTool, the handler the agent package reaches) on a fresh box: the same mesh.
//   1  edge Bevel on the four top edges of a box bevels all four (it did 2 of 4)
//   2  Loop cut with the four sides picked closes ONE loop around the box at mid height (it sliced each quad across
//      the walk: a piece per quad, T-junctions, never a loop), and the toast says it closed
//   3  edge Delete removes the two quads either side whole (it left half of each: 12 -> 10 triangles)
//   4  edge Dissolve of two picked edges on one face makes ONE face of the three (it skipped the second edge)
// SHOTS_DIR=<dir> saves a picture of each result (the PR's before / after pictures; run on a base tree for "before").
const h = require('./helpers.cjs');

const shoot = async (page, name) => {
	if (!process.env.SHOTS_DIR) return;
	await page.waitForTimeout(400);
	await page.screenshot({ path: require('path').join(process.env.SHOTS_DIR, name + '.png') });
};

/** a fresh 2 m box in edit mode (submode faces | edges); returns its uuid */
const editBox = (page, submode) =>
	page.evaluate((submode) => {
		const s = window.__tp.test.v1;
		s.faceEdit.exitFaceEdit?.();
		s.commandsHandler.sceneCommand('/clear all');
		s.commandsHandler.sceneCommand('/create Box 2 2 2');
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		window.__box = g.children[g.children.length - 1];
		s.faceEdit.enterFaceEdit(window.__box.uuid);
		s.faceEdit.setFaceSubmode(submode);
		return window.__box.uuid;
	}, submode);

/** the box's shape facts: triangles, welded edges used other than twice, vertices on the top plane, faces */
const facts = (page) =>
	page.evaluate(() => {
		const fe = window.__tp.test.v1.faceEdit;
		const tris = fe.readTriangles(window.__box.geometry);
		const keyOf = (v) => [v.x, v.y, v.z].map((n) => Math.round(n * 1e4)).join(',');
		const counts = new Map();
		const verts = new Map();
		for (const t of tris) {
			const keys = t.map(keyOf);
			t.forEach((v, i) => verts.set(keys[i], v));
			for (let e = 0; e < 3; e++) {
				const k = [keys[e], keys[(e + 1) % 3]].sort().join('|');
				counts.set(k, (counts.get(k) ?? 0) + 1);
			}
		}
		const all = [...verts.values()];
		const top = all.filter((v) => v.y > 0.999);
		return {
			tris: tris.length,
			odd: [...counts.values()].filter((n) => n !== 2).length,
			top: top.length,
			topOnRim: top.filter((v) => Math.abs(v.x) > 0.999 || Math.abs(v.z) > 0.999).length,
			midY: all.filter((v) => Math.abs(v.y) < 1e-4).length,
			// the STORED face partition (meshTopology __topo): currentFaces() merges a coplanar 2x2 top into one face
			faces: Array.from(window.__box.geometry.userData.__topo?.counts ?? fe.currentFaces().map((f) => f.triIndices.length)),
			positions: [...verts.keys()].sort().join('/')
		};
	});

/** pick every real edge whose two ends pass `test` (the toolbox's own pickEdgeAt, Ctrl-add) */
const pickEdgesWhere = (page, test) =>
	page.evaluate((src) => {
		const test = new Function('a', 'b', 'return (' + src + ')(a, b)');
		const fe = window.__tp.test.v1.faceEdit;
		fe.clearEdgeSelection();
		const tris = fe.readTriangles(window.__box.geometry);
		const keys = new Set();
		for (let ti = 0; ti < tris.length; ti++) {
			const t = tris[ti];
			const c = t[0].clone().add(t[1]).add(t[2]).multiplyScalar(1 / 3);
			for (let e = 0; e < 3; e++) {
				if (!test(t[e], t[(e + 1) % 3])) continue;
				const mid = t[e].clone().add(t[(e + 1) % 3]).multiplyScalar(0.5);
				const key = fe.pickEdgeAt(ti, c.clone().lerp(mid, 0.95));
				if (!key || keys.has(key)) continue;
				keys.add(key);
				fe.pickEdge(key, true);
			}
		}
		return fe.edgeSelectionSize();
	}, test.toString());

const click = (page, sel) =>
	page.evaluate(async (sel) => {
		document.querySelector(sel).click();
		await new Promise((r) => setTimeout(r, 500));
		const fe = window.__tp.test.v1.faceEdit;
		let st = null;
		fe.opAdjustState.subscribe((v) => (st = v))();
		if (st) fe.settleOpAdjust();
		return !!document.querySelector(sel);
	}, sel);

/** the last toasts' text (the store the toast layer renders) */
const toasts = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		let list = [];
		s.toastStore.subscribe((v) => (list = v))();
		return (list ?? []).map((t) => (typeof t === 'string' ? t : String(t?.text ?? ''))).join(' | ');
	});

/** the same op on a fresh box through edit_mesh; returns the box's facts */
const viaEditMesh = async (page, args) => {
	const uuid = await editBox(page, 'faces');
	await page.evaluate(() => window.__tp.test.v1.faceEdit.exitFaceEdit());
	const r = await page.evaluate(
		async ({ uuid, args }) => {
			const tools = window.__tp.test.v1.aiTools;
			const out = await tools.executeAiTool('edit_mesh', { object: uuid, ...args });
			return typeof out === 'string' ? out : JSON.stringify(out);
		},
		{ uuid, args }
	);
	return { r, f: await facts(page) };
};

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	await A.page.waitForTimeout(500);

	console.log('\n=== 1. edge Bevel on the four top edges ===');
	await editBox(A.page, 'edges');
	await A.page.waitForTimeout(700); // the toolbox renders in edges mode
	const picked = await pickEdgesWhere(A.page, (a, b) => a.y > 0.999 && b.y > 0.999);
	h.check(picked === 4, `premise: the four top edges are picked (${picked})`);
	await click(A.page, '#edge-bevel');
	const b = await facts(A.page);
	h.check(b.top === 4 && b.topOnRim === 0, `1. all four edges bevelled: the top face is inset on every side, no top vertex left on the rim (${b.top} top, ${b.topOnRim} on the rim)`);
	h.check(b.odd === 0, `1. ...closed: every edge on two triangles (${b.odd} not)`);
	h.check(/Bevelled 4 edges/.test(await toasts(A.page)), '1. ...and the toast says 4 edges: ' + (await toasts(A.page)).slice(0, 160));
	await shoot(A.page, '1-bevel-top-edges');
	const e1 = await viaEditMesh(A.page, { select: { mode: 'edges', normal: 'top' }, ops: [{ op: 'bevel', width: 0.1 }] });
	h.check(e1.f.positions === b.positions, '1. edit_mesh bevels the top edges to the same mesh: ' + e1.r.slice(0, 120));

	console.log('\n=== 2. Loop cut with the four sides picked ===');
	await editBox(A.page, 'faces');
	await A.page.waitForTimeout(500);
	await A.page.evaluate(() => {
		const fe = window.__tp.test.v1.faceEdit;
		const sides = fe.currentFaces().filter((f) => Math.abs(f.normal.y) < 0.1);
		fe.clearFaceSelection();
		for (const f of sides) fe.toggleFaceSelection(f.triIndices[0]);
	});
	await click(A.page, '#mesh-op-loopcut');
	const c = await facts(A.page);
	h.check(c.tris === 20, `2. one cut along a 4-quad ring: 12 -> 20 triangles (${c.tris})`);
	h.check(c.midY === 4, `2. ...ONE loop around the box at mid height: 4 new vertices at y = 0 (${c.midY})`);
	h.check(c.odd === 0, `2. ...closed and watertight: no T-junction (${c.odd} edges not on two triangles)`);
	h.check(/closed all the way round/.test(await toasts(A.page)), '2. ...and the toast says the loop closed: ' + (await toasts(A.page)).slice(0, 160));
	await shoot(A.page, '2-loop-cut-around');
	const e2 = await viaEditMesh(A.page, { ops: [{ op: 'loop_cut', around: 'y' }] });
	h.check(e2.f.positions === c.positions && e2.f.tris === c.tris && e2.f.odd === 0, `2. edit_mesh loop_cut around y cuts the same loop: same vertices, ${e2.f.tris} triangles, ${e2.f.odd} open edges: ` + e2.r.slice(0, 120));

	console.log('\n=== 3. edge Delete ===');
	await editBox(A.page, 'edges');
	await A.page.waitForTimeout(500);
	const one = await pickEdgesWhere(A.page, (a, b) => a.y > 0.999 && b.y > 0.999 && a.x > 0.999 && b.x > 0.999);
	h.check(one === 1, `premise: one top edge picked (${one})`);
	await click(A.page, '#edge-delete');
	const d = await facts(A.page);
	h.check(d.tris === 8, `3. the two quads either side go whole: 12 -> 8 triangles (${d.tris}; half quads left 10)`);
	h.check(d.faces.every((n) => n === 2) && d.faces.length === 4, `3. ...every face left is a whole quad (${JSON.stringify(d.faces)})`);
	await shoot(A.page, '3-edge-delete');
	const e3 = await viaEditMesh(A.page, { select: { mode: 'edges', box: { min: [0.99, 0.99, -5], max: [5, 5, 5] } }, ops: [{ op: 'delete' }] });
	h.check(e3.f.tris === 8, '3. edit_mesh edge delete removes the same two quads: ' + e3.r.slice(0, 120));

	console.log('\n=== 4. edge Dissolve, two edges on one face ===');
	await editBox(A.page, 'faces');
	await A.page.waitForTimeout(500);
	// the top face into four quads (the toolbox's Subdivide), then the two edges from its centre to +x and +z
	await A.page.evaluate(() => {
		const fe = window.__tp.test.v1.faceEdit;
		const top = fe.currentFaces().find((f) => f.normal.y > 0.99);
		fe.highlightFaceByTriangle(top.triIndices[0]);
		fe.pickFaceUnit(top.triIndices[0]);
	});
	// setup only (the top into 2x2 quads): the op engine directly, as mesh-newops does
	const sub = await A.page.evaluate(async () => {
		const fe = window.__tp.test.v1.faceEdit;
		const top = fe.currentFaces().find((f) => f.normal.y > 0.99);
		fe.highlightFaceByTriangle(top.triIndices[0]);
		const r = fe.commitFaceOp('subdivide', 1);
		await new Promise((res) => setTimeout(res, 300));
		return { r: String(r), faces: window.__box.geometry.userData.__topo?.counts?.length };
	});
	h.check(sub.faces === 9, `premise: Subdivide made the top 2x2 quads (${JSON.stringify(sub)})`);
	await A.page.evaluate(() => window.__tp.test.v1.faceEdit.setFaceSubmode('edges'));
	const before4 = await facts(A.page);
	const two = await pickEdgesWhere(A.page, (a, b) => {
		const centre = (v) => v.y > 0.999 && Math.abs(v.x) < 1e-4 && Math.abs(v.z) < 1e-4;
		const plusX = (v) => v.y > 0.999 && v.x > 0.999 && Math.abs(v.z) < 1e-4;
		const plusZ = (v) => v.y > 0.999 && v.z > 0.999 && Math.abs(v.x) < 1e-4;
		return (centre(a) && (plusX(b) || plusZ(b))) || (centre(b) && (plusX(a) || plusZ(a)));
	});
	h.check(two === 2, `premise: the two centre edges are picked (${two}; the top has ${before4.faces.length - 5} faces)`);
	await click(A.page, '#edge-dissolve');
	const v = await facts(A.page);
	h.check(v.faces.length === before4.faces.length - 2, `4. the three quads the two edges join are ONE face (${before4.faces.length} -> ${v.faces.length} faces)`);
	h.check(v.odd === before4.odd, `4. ...the surface stays as closed as it was (${before4.odd} -> ${v.odd})`);
	h.check(/Dissolved 2 edges into 1 face/.test(await toasts(A.page)), '4. ...and the toast says so: ' + (await toasts(A.page)).slice(0, 160));
	await shoot(A.page, '4-edge-dissolve');

	await h.finish(browser);
});
