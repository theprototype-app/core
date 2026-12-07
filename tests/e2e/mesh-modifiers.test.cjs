// modifier-stack (1.96): MIRROR / BEVEL / SOLIDIFY AS A STORED STACK, end to end.
//
//   PROPERTY — a Bevel on a box: the geometry stays the 12-triangle mesh, the view draws the 44-triangle result.
//   PEERS    — B gets the stack (one objectParameters message) and derives the same points itself.
//   UNDO     — one undo clears it on both; redo brings it back.
//   STACK    — Solidify alone, Mirror (clip) alone, and Mirror + Solidify + Bevel in order; an entry switched off.
//   SUBDIV   — a Subdivision over the stack is built from the stack's result (96 quads at level 1).
//   EXPORT   — a GLB of the object carries the result, not the mesh under it; the live object keeps its stack.
//   REFUSAL  — Boolean on an object with modifiers is refused with words.
//   APPLY    — Apply makes the result real: the same point set as the drawn one, stack empty, ONE undo step.
//   UI       — the Inspector's Modifiers section adds, edits, removes and applies an entry.
//   RELOAD   — the stack survives an autosave + reload and is drawn again.
// Counts are DERIVED: chamfering every edge of a cube leaves 6 quads + 12 strips + 8 corner triangles = 44 triangles;
// a closed cube solidified is two shells = 24; a centred cube clipped and mirrored is 8 side quads + 2 caps = 20.
const h = require('./helpers.cjs');

const facts = (page, uuid) =>
	page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g?.getObjectByProperty('uuid', uuid);
		if (!o) return null;
		const view = s.subdivProp.subdivViewNow();
		const st = view?.viewState().find((e) => e.uuid === uuid) ?? null;
		const surface = view?.surfaceOf(uuid) ?? null;
		const geo = o.geometry;
		let info = null;
		s.subdivProp.subdivDisplay.subscribe((m) => (info = m[uuid]?.mods ?? null))();
		return {
			stack: o.userData.modifiers ?? null,
			subdiv: o.userData.subdiv ?? null,
			meshTris: (geo.index ? geo.index.count : geo.attributes.position.count) / 3,
			drawn: !!st?.drawn,
			quads: st?.quads ?? 0,
			tris: surface && st?.drawn ? (surface.geometry.index ? surface.geometry.index.count : surface.geometry.attributes.position.count) / 3 : 0,
			info
		};
	}, uuid);

/** the unique points (1e-4) of the drawn result or of the object's own geometry, sorted */
const points = (page, uuid, which) =>
	page.evaluate(
		({ uuid, which }) => {
			const s = window.__tp?.test.v1;
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const o = g.getObjectByProperty('uuid', uuid);
			const geo = which === 'surface' ? s.subdivProp.subdivViewNow().surfaceOf(uuid).geometry : o.geometry;
			const p = geo.attributes.position.array;
			const set = new Set();
			for (let i = 0; i < p.length; i += 3) set.add([p[i], p[i + 1], p[i + 2]].map((v) => (Math.round(v * 1e4) / 1e4 + 0).toFixed(4)).join(','));
			return [...set].sort();
		},
		{ uuid, which }
	);

const undo = (page) => page.evaluate(() => window.__tp.test.v1.history.undo());
const redo = (page) => page.evaluate(() => window.__tp.test.v1.history.redo());
const setStack = (page, uuid, stack) => page.evaluate(({ uuid, stack }) => window.__tp.test.v1.subdivProp.setModifiers(uuid, stack), { uuid, stack });
const BEVEL = { type: 'bevel', width: 0.1, segments: 1, limit: 'angle', angle: 30 };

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
		return g.children[g.children.length - 1].uuid;
	});
	await h.eventually(() => facts(B.page, box), (f) => !!f, 'B has the box (premise)', 20000);

	// ------------------------------------------------------------------ PROPERTY
	h.check((await setStack(A.page, box, [BEVEL])) === true, 'setModifiers([bevel]) changes the object');
	await h.eventually(() => facts(A.page, box), (f) => f?.drawn && f.tris === 44, 'A draws the bevelled box: 44 triangles = 6 quads + 12 strips + 8 corners', 20000);
	const fa = await facts(A.page, box);
	h.check(fa.meshTris === 12 && fa.stack?.length === 1 && fa.stack[0].type === 'bevel', `the geometry stays the 12-triangle box, the stack is stored (${JSON.stringify(fa.stack)})`);
	h.check(fa.info?.triangles === 44 && fa.info.notes.length === 0, `the Inspector's line reads 44 triangles, no note (${JSON.stringify(fa.info)})`);

	// --------------------------------------------------------------------- PEERS
	await h.eventually(() => facts(B.page, box), (f) => f?.stack?.[0]?.type === 'bevel' && f.drawn && f.tris === 44, 'B got the stack and derives the same 44 triangles', 20000);
	const pa = await points(A.page, box, 'surface');
	const pb = await points(B.page, box, 'surface');
	h.check(pa.length === 24 && pa.join('|') === pb.join('|'), `A and B draw the same points (${pa.length} unique = 24)`);

	// ---------------------------------------------------------------------- UNDO
	await undo(A.page);
	await h.eventually(() => facts(A.page, box), (f) => !f.stack && !f.drawn, 'one undo: A is back to the plain box', 10000);
	await h.eventually(() => facts(B.page, box), (f) => f && !f.stack && !f.drawn, 'B follows the undo', 20000);
	await redo(A.page);
	await h.eventually(() => facts(A.page, box), (f) => f.stack?.length === 1 && f.drawn, 'redo: the bevel is back on A', 10000);
	await h.eventually(() => facts(B.page, box), (f) => f?.stack?.length === 1 && f.drawn, '...and on B', 20000);

	// --------------------------------------------------------------------- STACK
	await setStack(A.page, box, [{ type: 'solidify', thickness: 0.1 }]);
	await h.eventually(() => facts(A.page, box), (f) => f.drawn && f.tris === 24, 'Solidify on a closed box: an inner shell, 24 triangles', 15000);
	await setStack(A.page, box, [{ type: 'mirror', axis: 'x', clip: true }]);
	await h.eventually(() => facts(A.page, box), (f) => f.drawn && f.tris === 20, 'Mirror with clip on a centred box: 8 side quads + 2 caps = 20 triangles', 15000);
	await setStack(A.page, box, [{ type: 'mirror', axis: 'x', clip: true }, { type: 'solidify', thickness: 0.1 }, BEVEL]);
	await h.eventually(() => facts(A.page, box), (f) => f.drawn && f.tris > 88, 'Mirror + Solidify + Bevel draw one result', 15000);
	const three = await facts(A.page, box);
	await h.eventually(() => facts(B.page, box), (f) => f?.stack?.length === 3 && f.drawn && f.tris === three.tris, `B draws the same ${three.tris} triangles for the three-entry stack`, 20000);
	h.check((await points(A.page, box, 'surface')).join('|') === (await points(B.page, box, 'surface')).join('|'), 'and the same points');
	await setStack(A.page, box, [{ type: 'mirror', axis: 'x', clip: true }, { type: 'solidify', thickness: 0.1, off: true }, { ...BEVEL, off: true }]);
	await h.eventually(() => facts(A.page, box), (f) => f.drawn && f.tris === 20, 'entries switched off are skipped: the mirror alone, 20 triangles', 15000);

	// -------------------------------------------------------------------- SUBDIV
	await setStack(A.page, box, [BEVEL]);
	await A.page.evaluate((u) => window.__tp.test.v1.subdivProp.setSubdivision(u, { levels: 1 }), box);
	await h.eventually(() => facts(A.page, box), (f) => f.drawn && f.quads === 96, 'a level-1 Subdivision is built over the bevelled result: 6*4 + 12*4 + 8*3 = 96 quads', 20000);
	await h.eventually(() => facts(B.page, box), (f) => f?.drawn && f.quads === 96, 'B too', 20000);
	await A.page.evaluate((u) => window.__tp.test.v1.subdivProp.setSubdivision(u, null), box);
	await h.eventually(() => facts(A.page, box), (f) => !f.subdiv && f.drawn && f.tris === 44, 'Subdivision off: the bevelled result is drawn again', 15000);

	// -------------------------------------------------------------------- EXPORT
	const glb = await A.page.evaluate(async (u) => {
		const s = window.__tp?.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', u);
		const bytes = await s.fileHandler.gltfBytesFor([o], { binary: true });
		const dv = new DataView(bytes);
		const len = dv.getUint32(12, true);
		const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, len)));
		const tris = json.meshes.flatMap((m) => m.primitives.map((p) => (p.indices !== undefined ? json.accessors[p.indices].count : json.accessors[p.attributes.POSITION].count) / 3));
		const extras = (json.nodes ?? []).map((n) => n.extras ?? {});
		return { tris: tris.reduce((a, b) => a + b, 0), inExtras: extras.some((e) => 'modifiers' in e), liveTris: o.geometry.index.count / 3, liveStack: o.userData.modifiers?.length ?? 0 };
	}, box);
	h.check(glb.tris === 44, `the GLB carries the result: ${glb.tris} triangles = 44`);
	h.check(!glb.inExtras, 'the GLB does not carry the stack (a file read back is a plain mesh)');
	h.check(glb.liveTris === 12 && glb.liveStack === 1, 'the live object keeps its box and its stack');

	// ------------------------------------------------------------------- REFUSAL
	const refused = await A.page.evaluate(async (u) => {
		const s = window.__tp?.test.v1;
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		await new Promise((r) => setTimeout(r, 300));
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const cutter = g.children[g.children.length - 1];
		cutter.position.set(0.5, 0, 0);
		const r = await s.meshBoolean.booleanObjectsResult(u, cutter.uuid, 'subtract');
		s.objectActions?.deleteObjectsByUuid?.([cutter.uuid]);
		return r;
	}, box);
	h.check(refused.ok === false && /Apply the modifiers first/.test(refused.error), `Boolean on an object with modifiers is refused in words ("${refused.error}")`);

	// --------------------------------------------------------------------- APPLY
	const preview = await points(A.page, box, 'surface');
	const depth = () => A.page.evaluate(() => { let n = 0; window.__tp.test.v1.history.undoStack.subscribe((v) => (n = v.length))(); return n; });
	const d0 = await depth();
	const applied = await A.page.evaluate((u) => window.__tp.test.v1.subdivProp.applyModifiers(u), box);
	h.check(applied.ok === true && applied.triangles === 44, `Apply: real geometry, ${applied.triangles} triangles = 44 (${JSON.stringify(applied)})`);
	const fApplied = await facts(A.page, box);
	h.check(!fApplied.stack && !fApplied.drawn && fApplied.meshTris === 44, `the stack is empty and nothing is drawn over the mesh (${JSON.stringify(fApplied)})`);
	const real = await points(A.page, box, 'own');
	h.check(real.length === preview.length && real.join('|') === preview.join('|'), `Apply equals the preview: the same ${real.length} points`);
	h.check((await depth()) === d0 + 1, 'Apply is ONE undo step');
	await h.eventually(() => facts(B.page, box), (f) => f && !f.stack && f.meshTris === 44, 'B holds the applied geometry, stack empty', 20000);
	await undo(A.page);
	await h.eventually(() => facts(A.page, box), (f) => f.meshTris === 12 && f.stack?.length === 1 && f.drawn && f.tris === 44, 'one undo: the box and its live bevel are back', 10000);
	await h.eventually(() => facts(B.page, box), (f) => f && f.meshTris === 12 && f.stack?.length === 1, 'B too', 20000);

	// ------------------------------------------------------------------------ UI
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, true), box);
	const addSolidify = A.page.locator('#modifier-add-solidify');
	await addSolidify.waitFor({ state: 'visible', timeout: 20000 });
	h.check((await A.page.locator('#modifier-0').getAttribute('data-type')) === 'bevel', 'the Inspector lists the stored Bevel as entry 1');
	await addSolidify.click();
	await h.eventually(() => facts(A.page, box), (f) => f.stack?.length === 2 && f.stack[1].type === 'solidify', 'Add > Solidify appends an entry', 10000);
	await h.eventually(() => facts(B.page, box), (f) => f?.stack?.length === 2, 'B follows the section', 20000);
	const thickness = A.page.locator('#modifier-1-thickness');
	await thickness.fill('0.2');
	await thickness.press('Enter');
	await h.eventually(() => facts(A.page, box), (f) => f.stack?.[1]?.thickness === 0.2, 'typing a thickness stores it', 10000);
	await A.page.locator('#modifier-1-up').click();
	await h.eventually(() => facts(A.page, box), (f) => f.stack?.[0]?.type === 'solidify' && f.stack[1].type === 'bevel', 'Up moves the Solidify before the Bevel', 10000);
	await A.page.locator('#modifier-0-remove').click();
	await h.eventually(() => facts(A.page, box), (f) => f.stack?.length === 1 && f.stack[0].type === 'bevel' && f.tris === 44, 'Remove takes it off: the bevel alone again', 10000);
	h.check(/44 triangles/.test((await A.page.locator('#modifiers-info').textContent()) ?? ''), 'the section says 44 triangles');
	await A.page.locator('#modifier-0-apply').click();
	await h.eventually(() => facts(A.page, box), (f) => !f.stack && f.meshTris === 44, 'the entry\'s Apply makes it the mesh', 15000);
	await undo(A.page);
	await h.eventually(() => facts(A.page, box), (f) => f.meshTris === 12 && f.stack?.length === 1, 'undo brings the box and the bevel back', 10000);

	// -------------------------------------------------------------------- RELOAD
	const savedAt = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const t0 = Date.now();
		await s.autosave.saveNow();
		let st;
		s.autosave.autosaveStatus.subscribe((v) => (st = v))();
		return st.lastError ? -1 : st.lastSaveAt >= t0 ? st.lastSaveAt : 0;
	});
	h.check(savedAt > 0, `the autosave is written (lastSaveAt ${savedAt})`);
	await h.freshReload(A);
	await h.answerRestore(A, 'restore', 20000);
	await h.eventually(() => facts(A.page, box), (f) => f?.stack?.[0]?.type === 'bevel' && f.meshTris === 12 && f.drawn && f.tris === 44, 'after a reload the stack is back and drawn over the same box', 60000);

	await h.finish(browser);
});
