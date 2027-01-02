// fw-mesh-features stage 3: EDGE MARKS (crease / sharp / seam), the health line and Repair, end to end.
//
//   CREASE   — the top loop of a level-2 box creased at 100%: the subdivided surface reaches the cage top (y = 0.5;
//              counterfactual: below it before), the edit wire draws 4 marked edges, peer B carries the marks and draws
//              the same surface.
//   SHARP    — marked sharp: peer B carries 4 sharp; "select creased" picks the 4; undo takes the sharp marks away
//              on both pages and keeps the crease.
//   DERIVED  — Sharp by angle (30°) over the whole box marks its 12 edges.
//   LOOP CUT — the marks survive a loop cut (crease still 4, the cut vertical sharps are split, not lost).
//   RELOAD   — the marks survive an autosave + reload and still shape the surface.
//   REPAIR   — a cracked box with a flipped face is not clean; Repair welds and flips, says so, health "Mesh is clean";
//              undo brings the problems back.
const h = require('./helpers.cjs');

/** stored mark counts of the object's geometry (__edges), and the surface's max y */
const facts = (page, uuid) =>
	page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', uuid);
		if (!o) return null;
		const val = o.geometry.userData.__edges?.val ?? [];
		let creased = 0;
		let sharp = 0;
		let seams = 0;
		for (const v of val) {
			if (v & 255) creased++;
			if (v & 512) sharp++;
			if (v & 256) seams++;
		}
		const view = s.subdivProp.subdivViewNow();
		const surf = view?.surfaceOf(uuid)?.geometry;
		let maxY = null;
		if (surf) {
			maxY = -Infinity;
			const p = surf.attributes.position.array;
			for (let i = 1; i < p.length; i += 3) maxY = Math.max(maxY, p[i]);
		}
		return { creased, sharp, seams, maxY, subdiv: o.userData.subdiv ?? null, level: o.userData.subdiv?.levels ?? 0 };
	}, uuid);

/** select the box's top loop (axis-aligned edges with both ends at y = top) in edges mode @returns {number} */
const pickTopLoop = (page, top = 0.5) =>
	page.evaluate((top) => {
		const fe = window.__tp.test.v1.faceEdit;
		let u;
		let g;
		fe.faceEditObject.subscribe((v) => (u = v))();
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', u);
		fe.setFaceSubmode('edges');
		const keys = new Set();
		for (const t of fe.readTriangles(o.geometry)) {
			for (let i = 0; i < 3; i++) {
				const a = t[i];
				const b = t[(i + 1) % 3];
				const near = (v) => Math.abs(v - top) < 1e-4;
				const diff = [a.x !== b.x, a.y !== b.y, a.z !== b.z].filter(Boolean).length;
				if (near(a.y) && near(b.y) && diff === 1) keys.add(fe.edgeKeyOf(a, b));
			}
		}
		fe.edgeEditSelected.set([...keys]);
		return keys.size;
	}, top);

const call = (page, name, ...args) => page.evaluate(({ name, args }) => window.__tp.test.v1.faceEdit[name](...args), { name, args });
const undo = (page) => page.evaluate(() => window.__tp.test.v1.history.undo());

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	for (const P of [A, B]) await P.page.evaluate(async () => (await window.__tp.test.v1.subdivProp.loadSubdivView()).setPreviewDropForTest(0));

	const box = await A.page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		s.commandsHandler.sceneCommand('/clear all');
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		await new Promise((r) => setTimeout(r, 300));
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const u = g.children[g.children.length - 1].uuid;
		s.subdivProp.setSubdivision(u, { levels: 2 });
		await s.editSession.loadKernelOps();
		return u;
	});
	for (const P of [A, B]) await h.eventually(() => facts(P.page, box), (f) => f?.maxY !== null && f.maxY > 0.1, `${P === A ? 'A' : 'B'} draws the level-2 surface (premise)`, 20000);
	const f0 = await facts(A.page, box);
	h.check(f0.maxY < 0.49 && f0.creased === 0, `uncreased, the surface stays below the cage top (max y ${f0.maxY?.toFixed(3)}; counterfactual)`);

	// ---------------------------------------------------------------------- CREASE
	await A.page.evaluate((u) => window.__tp.test.v1.faceEdit.enterFaceEdit(u), box);
	const n = await pickTopLoop(A.page);
	h.check(n === 4, `the top loop is 4 edges (premise, ${n})`);
	const rc = await call(A.page, 'markSelectedEdges', { crease: 1 });
	h.check(rc?.changed === 4, `Crease marks 4 edges (${JSON.stringify(rc)})`);
	await h.eventually(() => facts(A.page, box), (f) => f.creased === 4 && Math.abs(f.maxY - 0.5) < 1e-3, 'A: the creased loop pulls the surface to the cage top (y = 0.5)', 15000);
	const md = await call(A.page, 'marksDebug');
	h.check(md.segments === 4 && md.creased === 4, `the edit wire draws the 4 creased edges (${JSON.stringify(md)})`);
	await h.eventually(() => facts(B.page, box), (f) => f?.creased === 4 && Math.abs(f.maxY - 0.5) < 1e-3, 'B carries the 4 creases and draws the same creased surface', 15000);

	// ---------------------------------------------------------------------- SHARP + SELECT + UNDO
	await pickTopLoop(A.page);
	const rs = await call(A.page, 'markSelectedEdges', { sharp: true });
	h.check(rs?.changed === 4, `Mark sharp marks 4 edges (${JSON.stringify(rs)})`);
	await h.eventually(() => facts(B.page, box), (f) => f?.sharp === 4 && f.creased === 4, 'B carries 4 sharp edges', 15000);
	await A.page.evaluate(() => window.__tp.test.v1.faceEdit.edgeEditSelected.set([]));
	const nSel = await call(A.page, 'selectMarkedEdges', 'crease');
	const selLen = await A.page.evaluate(() => { let v; window.__tp.test.v1.faceEdit.edgeEditSelected.subscribe((x) => (v = x))(); return v.length; });
	h.check(nSel === 4 && selLen === 4, `Select creased picks the 4 creased edges (${nSel}, ${selLen} picked)`);
	// the selection step is its own undo step; the next undo takes the sharp marks
	let undos = 0;
	for (; undos < 3; undos++) {
		if ((await facts(A.page, box)).sharp === 0) break;
		await undo(A.page);
	}
	const fu = await facts(A.page, box);
	h.check(fu.sharp === 0 && fu.creased === 4 && undos <= 2, `undo takes the sharp marks away and keeps the crease (${undos} undos, ${JSON.stringify(fu)})`);
	await h.eventually(() => facts(B.page, box), (f) => f?.sharp === 0 && f.creased === 4, 'B follows the undo', 15000);

	// ---------------------------------------------------------------------- DERIVED
	await A.page.evaluate(() => { const fe = window.__tp.test.v1.faceEdit; fe.edgeEditSelected.set([]); fe.setFaceSubmode('faces'); });
	const rd = await call(A.page, 'deriveEdgeMarks', 'sharp-angle', { angle: 30 });
	h.check(rd?.changed === 12, `Sharp by angle (30°) marks the box's 12 edges (${JSON.stringify(rd)})`);
	await h.eventually(() => facts(A.page, box), (f) => f.sharp === 12 && f.creased === 4, 'A stores 12 sharp + 4 creased', 10000);

	// ---------------------------------------------------------------------- LOOP CUT
	// the object-level loop cut (edit_mesh's words): loops around y through every side quad; the session closes first
	const cut = await A.page.evaluate((u) => {
		const fe = window.__tp.test.v1.faceEdit;
		fe.exitFaceEdit();
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const n = g.getObjectByProperty('uuid', u).geometry.attributes.position.count / 3;
		// every face (edit_mesh with no select passes them all), loops around y through the side quads
		const r = fe.meshOpOnObject(u, 'loop_cut', [...Array(n).keys()], { around: 'y', cuts: 1 });
		fe.enterFaceEdit(u);
		return { ready: true, ok: !!r?.ok, error: r?.error ?? null };
	}, box);
	h.check(cut.ready && cut.ok, `a loop cut across the 4 sides commits (${JSON.stringify(cut)})`);
	await h.eventually(() => facts(A.page, box), (f) => f.creased === 4 && f.sharp === 16, 'the marks survive the loop cut (4 creased; 4 cut vertical sharps split in two: 16 sharp)', 10000);
	await h.eventually(() => facts(B.page, box), (f) => f?.creased === 4 && f.sharp === 16, 'B carries the marks after the cut', 15000);

	// ---------------------------------------------------------------------- RELOAD
	await A.page.evaluate(() => window.__tp.test.v1.faceEdit.exitFaceEdit());
	const savedAt = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const t0 = Date.now();
		await s.autosave.saveNow();
		let st;
		s.autosave.autosaveStatus.subscribe((v) => (st = v))();
		return st.lastError ? -1 : st.lastSaveAt >= t0 ? st.lastSaveAt : 0;
	});
	const saved = await facts(A.page, box);
	h.check(savedAt > 0, `the autosave is written (lastSaveAt ${savedAt})`);
	await h.freshReload(A);
	await h.answerRestore(A, 'restore', 20000);
	await A.page.evaluate(async () => (await window.__tp.test.v1.subdivProp.loadSubdivView()).setPreviewDropForTest(0));
	await h.eventually(() => facts(A.page, box), (f) => f?.creased === saved.creased && f.sharp === saved.sharp && f.maxY !== null && Math.abs(f.maxY - 0.5) < 1e-3, 'after a reload the marks are back and the crease still shapes the surface', 60000);

	// ---------------------------------------------------------------------- REPAIR
	const bad = await A.page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		await new Promise((r) => setTimeout(r, 300));
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g.children[g.children.length - 1];
		o.position.x = 3;
		const geo = o.geometry;
		const p = geo.attributes.position;
		// a crack: one corner nudged 3e-4 (an unwelded seam), and the first face's two triangles turned inside out
		p.setX(0, p.getX(0) + 3e-4);
		p.needsUpdate = true;
		if (geo.index) {
			const ix = geo.index;
			for (const t of [0, 1]) {
				const a = ix.getX(t * 3 + 1);
				ix.setX(t * 3 + 1, ix.getX(t * 3 + 2));
				ix.setX(t * 3 + 2, a);
			}
			ix.needsUpdate = true;
		} else {
			for (const t of [0, 1]) {
				const i1 = t * 3 + 1;
				const i2 = t * 3 + 2;
				const v = [p.getX(i1), p.getY(i1), p.getZ(i1)];
				p.setXYZ(i1, p.getX(i2), p.getY(i2), p.getZ(i2));
				p.setXYZ(i2, ...v);
			}
		}
		await s.editSession.loadKernelOps();
		s.faceEdit.enterFaceEdit(o.uuid);
		return { uuid: o.uuid, health: s.faceEdit.measureHealth() };
	});
	h.check(bad.health && !bad.health.clean, `the cracked, flipped box is not clean (premise: ${JSON.stringify(bad.health)})`);
	const rep = await A.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const r = s.faceEdit.repairMeshNow();
		const after = s.faceEdit.measureHealth();
		let line;
		s.faceEdit.meshHealthLine.subscribe((v) => (line = v))();
		return { r: r && { welded: r.welded, slivers: r.slivers, flipped: r.flipped }, after, line };
	});
	h.check(rep.r && rep.r.welded > 0 && rep.r.flipped > 0, `Repair welds and flips (${JSON.stringify(rep.r)}`);
	h.check(rep.after?.clean && rep.line === 'Mesh is clean', `after Repair the health line says "Mesh is clean" ("${rep.line}")`);
	await undo(A.page);
	const back = await A.page.evaluate(() => window.__tp.test.v1.faceEdit.measureHealth());
	h.check(back && !back.clean, `undo brings the problems back (${JSON.stringify(back)})`);

	// ---------------------------------------------------------------------- Q12: BLENDER-ONLY KEYS
	// Ctrl+0-3 (Subdivision level) and Shift+E (crease the picked edges) exist in the Blender preset only: the default
	// keymap has no such rows and the presses do nothing (the counterfactual), the preset binds them, leaving it drops them
	const rows = () =>
		A.page.evaluate(() =>
			window.__tp.test.v1.shortcutsRegistry.shortcuts
				.filter((s) => /^subdiv\.level-[0-3]$|^mesh\.crease$/.test(s.id))
				.map((s) => s.id + '=' + s.keys)
				.sort()
				.join(' ')
		);
	const preset = (id) => A.page.evaluate((id) => window.__tp.test.v1.shortcutsRegistry.setKeymapPreset(id), id);
	const press = async (combo) => {
		await A.page.evaluate(() => /** @type {any} */ (document.activeElement)?.blur?.());
		await A.page.keyboard.press(combo);
		await A.page.waitForTimeout(400);
	};
	await call(A.page, 'exitFaceEdit');
	await A.page.evaluate((u) => window.__tp.test.v1.faceEdit.enterFaceEdit(u), box);
	h.check((await pickTopLoop(A.page)) === 4, 'Q12 premise: the first box is open in Edit Mesh, its top loop picked');
	await call(A.page, 'markSelectedEdges', { crease: 0 });
	const q0 = await facts(A.page, box);
	h.check(q0.creased === 0 && q0.level === 2, `Q12 premise: no crease, Subdivision level 2 (${q0.creased}, ${q0.level})`);
	h.check((await rows()) === '', `Q12 default keymap: no Subdivision level or crease rows ("${await rows()}")`);
	await press('Shift+E');
	await press('Control+1');
	const q1 = await facts(A.page, box);
	h.check(q1.creased === 0 && q1.level === 2, `Q12 default keymap: Shift+E and Ctrl+1 change nothing (counterfactual: ${q1.creased} creased, level ${q1.level})`);
	await preset('blender');
	h.check((await rows()) === 'mesh.crease=Shift+E subdiv.level-0=Ctrl+0 subdiv.level-1=Ctrl+1 subdiv.level-2=Ctrl+2 subdiv.level-3=Ctrl+3', `Q12 Blender preset: the five rows are bound ("${await rows()}")`);
	await press('Shift+E');
	await h.eventually(() => facts(A.page, box), (f) => f?.creased === 4, 'Q12 Blender preset: Shift+E creases the 4 picked edges', 8000);
	await h.eventually(() => facts(B.page, box), (f) => f?.creased === 4, 'Q12 B carries the 4 creased edges', 15000);
	await press('Control+1');
	await h.eventually(() => facts(A.page, box), (f) => f?.level === 1, 'Q12 Blender preset: Ctrl+1 sets Subdivision level 1 (in Edit Mesh, on the open mesh)', 8000);
	await h.eventually(() => facts(B.page, box), (f) => f?.level === 1, 'Q12 B has level 1', 15000);
	await call(A.page, 'exitFaceEdit');
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), box);
	await A.page.waitForTimeout(250);
	await press('Control+3');
	await h.eventually(() => facts(A.page, box), (f) => f?.level === 3, 'Q12 Blender preset: Ctrl+3 sets level 3 on the selected object', 8000);
	await press('Control+0');
	await h.eventually(() => facts(A.page, box), (f) => f?.level === 0, 'Q12 Blender preset: Ctrl+0 turns Subdivision off', 8000);
	await undo(A.page);
	await h.eventually(() => facts(A.page, box), (f) => f?.level === 3, 'Q12 one undo brings level 3 back', 8000);
	await preset('theprototype');
	h.check((await rows()) === '', `Q12 back on the default keymap the rows are gone ("${await rows()}")`);
	await press('Control+1');
	const q2 = await facts(A.page, box);
	h.check(q2.level === 3, `Q12 back on the default keymap Ctrl+1 changes nothing (level ${q2.level})`);

	// ---------------------------------------------------------------------- THE MARKS FOLLOW A LIVE EDIT
	// lane mesh-followups: the marks overlay was built once per edit wire, so a held grab and every vertex move left
	// the coloured lines where the edges had been. Read from the scene: each segment end must sit on a cage vertex.
	const marksNow = (page, uuid) =>
		page.evaluate((uuid) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			const o = g.getObjectByProperty('uuid', uuid);
			const m = o?.children.find((c) => c.name === 'edit-overlay')?.children.find((c) => c.name === 'edit-marks');
			if (!m) return { segments: 0, off: -1, maxY: null };
			const P = o.geometry.attributes.position;
			const cage = new Set();
			for (let i = 0; i < P.count; i++) cage.add(`${P.getX(i)},${P.getY(i)},${P.getZ(i)}`);
			const q = m.geometry.attributes.position;
			let off = 0;
			let maxY = -Infinity;
			for (let i = 0; i < q.count; i++) {
				if (!cage.has(`${q.getX(i)},${q.getY(i)},${q.getZ(i)}`)) off++;
				maxY = Math.max(maxY, q.getY(i));
			}
			return { segments: q.count / 2, off, maxY };
		}, uuid);
	const box2 = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		await new Promise((r) => setTimeout(r, 300));
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const u = g.children[g.children.length - 1].uuid;
		s.faceEdit.enterFaceEdit(u);
		return u;
	});
	const n2 = await pickTopLoop(A.page);
	const rc2 = await call(A.page, 'markSelectedEdges', { crease: 1 });
	const m0 = await marksNow(A.page, box2);
	h.check(n2 === 4 && rc2?.changed === 4 && m0.segments === 4 && m0.off === 0 && Math.abs(m0.maxY - 0.5) < 1e-6, `4 creased top edges are drawn on the cage (premise: ${JSON.stringify(m0)})`);
	// a held face grab: the top face goes up 0.1 per step, written in place
	const grab = await A.page.evaluate((uuid) => {
		const s = window.__tp.test.v1;
		const fe = s.faceEdit;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', uuid);
		fe.setFaceSubmode('faces');
		const P = o.geometry.attributes.position;
		const ix = o.geometry.index;
		const vy = (c) => P.getY(ix ? ix.getX(c) : c);
		const tris = (ix ? ix.count : P.count) / 3;
		let top = -1;
		for (let t = 0; t < tris && top < 0; t++) if ([0, 1, 2].every((k) => Math.abs(vy(t * 3 + k) - 0.5) < 1e-6)) top = t;
		fe.pickFaceUnit(top);
		const ok = fe.beginFaceGrab(fe.currentTargetFace());
		const V3 = o.position.constructor;
		for (let i = 1; i <= 4; i++) fe.applyFaceGrab({ dPos: new V3(0, 0.1 * i, 0) });
		return { ok: ok !== false, top };
	}, box2);
	h.check(grab.ok && grab.top >= 0, `the top face is grabbed and held 0.4 up (premise: ${JSON.stringify(grab)})`);
	// the marks follow on the tick after each write (syncEditMarks), not inside it: wait for that tick, bounded
	await h.eventually(() => marksNow(A.page, box2), (m) => m.segments === 4 && m.off === 0 && Math.abs(m.maxY - 0.9) < 1e-5, 'during the held grab the creased lines sit on the moved edges (y 0.900, 0 ends off the cage; they stayed at y 0.500 before)');
	await call(A.page, 'commitFaceGrab');
	await A.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
	await h.eventually(() => marksNow(A.page, box2), (m) => m.segments === 4 && m.off === 0 && Math.abs(m.maxY - 0.9) < 1e-5, 'and after the grab is committed (4 segments on the cage at y 0.9)');
	// vertex mode: drag one top corner
	await call(A.page, 'exitFaceEdit');
	const from2 = await A.page.evaluate((u) => {
		const me = window.__tp.test.v1.meshEdit;
		me.enterEditMode(u);
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', u);
		const P = o.geometry.attributes.position;
		// the handle at a top corner: try each until one starts at the cage top
		for (let i = 0; i < P.count; i++) {
			const at = me.vrBeginHandleDrag(i)?.toArray() ?? null;
			if (at && Math.abs(at[1] - o.position.y - 0.9) < 1e-4) return at;
			if (at) me.vrEndHandleDrag();
			if (!at) break;
		}
		return null;
	}, box2);
	h.check(Array.isArray(from2), `a top corner handle is held in vertex mode (premise: ${JSON.stringify(from2)})`);
	const m3 = await marksNow(A.page, box2);
	h.check(m3.segments === 4 && m3.off === 0, `vertex mode draws the 4 creased edges on the cage (premise: ${JSON.stringify(m3)})`);
	if (from2) {
		for (let i = 1; i <= 3; i++) {
			await A.page.evaluate(({ from, i }) => window.__tp.test.v1.meshEdit.vrDragHandleTo({ x: from[0] + 0.05 * i, y: from[1] + 0.1 * i, z: from[2] }), { from: from2, i });
			await A.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
		}
		await h.eventually(() => marksNow(A.page, box2), (m) => m.segments === 4 && m.off === 0 && Math.abs(m.maxY - 1.2) < 1e-4, 'during the vertex drag the creased lines follow the corner (y 1.200, 0 ends off the cage)');
		await A.page.evaluate(() => window.__tp.test.v1.meshEdit.vrEndHandleDrag());
		await A.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
		await h.eventually(() => marksNow(A.page, box2), (m) => m.segments === 4 && m.off === 0 && Math.abs(m.maxY - 1.2) < 1e-4, 'and after the drag ends (4 segments on the cage at y 1.2)');
	}
	await A.page.evaluate(() => window.__tp.test.v1.meshEdit.exitEditMode());

	// an autosave takes the edit wire off for as long as it writes and puts it back: a wire rebuilt or closed meanwhile
	// came back too, with the marks of before, and stayed on the object. The save is held open here, so no load is needed.
	const wires = (/** @type {'mark' | 'face' | 'vertex'} */ what) =>
		A.page.evaluate(([u, what]) => {
			const s = window.__tp.test.v1;
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const o = g.getObjectByProperty('uuid', u);
			const count = () => o.children.filter((c) => /^edit-overlay/.test(c.name)).length;
			if (what === 'vertex') s.meshEdit.enterEditMode(u);
			else if (what === 'face') s.faceEdit.enterFaceEdit(u);
			const before = count();
			const saved = s.flowRuntime.parkAnimatedAtBase();
			const during = count();
			if (what === 'mark') s.faceEdit.markSelectedEdges({ crease: 0.5 });
			else if (what === 'face') s.faceEdit.exitFaceEdit();
			else s.meshEdit.exitEditMode();
			saved();
			return { before, during, after: count() };
		}, [box2, what]);
	await A.page.evaluate((u) => window.__tp.test.v1.faceEdit.enterFaceEdit(u), box2);
	h.check((await pickTopLoop(A.page, 0.9)) > 0, 'premise: top edges are picked for a mark during a save');
	const mark = await wires('mark');
	h.check(mark.before === 1 && mark.during === 0 && mark.after === 1, `edges marked during a save: one edit wire, not the old one beside it (${JSON.stringify(mark)})`);
	await A.page.evaluate(() => window.__tp.test.v1.faceEdit.exitFaceEdit());
	for (const what of /** @type {const} */ (['face', 'vertex'])) {
		const r = await wires(what);
		h.check(r.before >= 1 && r.during === 0 && r.after === 0, `${what} editing left during a save: no edit wire stays on the object (${JSON.stringify(r)})`);
	}

	await h.finish(browser);
});
