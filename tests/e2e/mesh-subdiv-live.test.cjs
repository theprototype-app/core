// fw-mesh-features stage 2: LIVE CAGE EDITING and the self-lowering preview, end to end.
//
//   DRAG     — in Edit Mesh a level-2 box's corner is dragged (the real handle drag, streamed): the surface stays
//              drawn and is refreshed IN PLACE (refresh counter up, no refiner rebuild), and what it draws equals a
//              fresh build of the edited cage (position parity). Counterfactual: the surface did move.
//   PEERS    — B follows the drag from the streamed verts and draws the same points.
//   UNDO     — one undo puts both surfaces back where they were.
//   CAGE     — "Cage only while editing" draws the cage while editing (with words), the surface again when off or
//              outside Edit Mesh.
//   LOWERED  — a preview lowered by its governor shows level 1 with auto quality's words and toast
//              ("Lowered subdivision preview to keep it smooth"); Keep full quality brings level 2 back and holds it.
const h = require('./helpers.cjs');

const state = (page, uuid) =>
	page.evaluate((uuid) => {
		const s = window.__tp?.test.v1;
		const view = s.subdivProp.subdivViewNow();
		const st = view?.viewState().find((e) => e.uuid === uuid) ?? null;
		let disp;
		s.subdivProp.subdivDisplay.subscribe((v) => (disp = v))();
		return { ...(st ?? {}), counts: view?.viewCounts() ?? null, why: disp?.[uuid]?.why ?? '' };
	}, uuid);

/** unique points (1e-4) of the drawn surface, or of a FRESH build of the object's cage at `level` */
const points = (page, uuid, fresh = 0) =>
	page.evaluate(
		({ uuid, fresh }) => {
			const s = window.__tp?.test.v1;
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const o = g.getObjectByProperty('uuid', uuid);
			const view = s.subdivProp.subdivViewNow();
			const geo = fresh ? view.buildSurfaceGeometry(o.geometry, fresh, 'linear', false).geometry : view.surfaceOf(uuid).geometry;
			const p = geo.attributes.position.array;
			const set = new Set();
			for (let i = 0; i < p.length; i += 3) set.add([p[i], p[i + 1], p[i + 2]].map((v) => (Math.round(v * 1e3) / 1e3).toFixed(3)).join(','));
			return [...set].sort();
		},
		{ uuid, fresh }
	);
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const frame = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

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
		return u;
	});
	for (const P of [A, B]) await h.eventually(() => state(P.page, box), (f) => f.drawn && f.shown === 2 && f.quads === 96, `${P === A ? 'A' : 'B'} draws the level-2 surface (premise)`, 20000);
	const start = await points(A.page, box);

	// ---------------------------------------------------------------------- DRAG
	await A.page.evaluate((u) => window.__tp.test.v1.meshEdit.enterEditMode(u), box);
	await frame(A.page);
	const hasTopo = await A.page.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		return !!g.getObjectByProperty('uuid', u).geometry.userData.__topo;
	}, box);
	const s0 = await state(A.page, box);
	h.check(s0.drawn && s0.shown === 2, `in Edit Mesh the surface stays drawn over the cage (${JSON.stringify(s0)})`);
	const from = await A.page.evaluate(() => window.__tp.test.v1.meshEdit.vrBeginHandleDrag(0)?.toArray() ?? null);
	h.check(Array.isArray(from), 'a cage corner handle is picked (premise)');
	for (let i = 1; i <= 8; i++) {
		await A.page.evaluate(
			({ from, i }) => {
				// a plain {x, y, z}: the drag copies it into its own vector
				window.__tp.test.v1.meshEdit.vrDragHandleTo({ x: from[0] + 0.04 * i, y: from[1] + 0.05 * i, z: from[2] });
			},
			{ from, i }
		);
		await frame(A.page);
	}
	const s1 = await state(A.page, box);
	const mid = await points(A.page, box);
	await A.page.evaluate(() => window.__tp.test.v1.meshEdit.vrEndHandleDrag());
	await frame(A.page);
	const s2 = await state(A.page, box);
	h.check(s1.drawn && s1.shown === 2, 'the surface is drawn during the drag');
	h.check(!same(mid, start), 'counterfactual: the drag moved the surface');
	const refreshed = s1.counts.refreshes - s0.counts.refreshes;
	const rebuilt = s1.counts.builds - s0.counts.builds;
	console.log(`drag: stored partition ${hasTopo}, ${refreshed} in-place refreshes, ${rebuilt} rebuilds, last refresh ${s1.counts.lastRefreshMs.toFixed(2)} ms, last build ${s1.counts.lastBuildMs.toFixed(2)} ms`);
	h.check(refreshed >= 3 && rebuilt === 0, `the drag refreshes in place, never rebuilding the refiner (${refreshed} refreshes, ${rebuilt} rebuilds)`);
	const endA = await points(A.page, box);
	const freshA = await points(A.page, box, 2);
	h.check(same(endA, freshA), `the drawn surface equals a fresh build of the edited cage (${endA.length} vs ${freshA.length} points)`);
	h.check(s2.drawn, 'still drawn after the drag ends');

	// --------------------------------------------------------------------- PEERS
	await h.eventually(() => points(B.page, box), (pb) => same(pb, endA), 'B draws the same edited surface (from the streamed verts)', 20000);

	// ---------------------------------------------------------------------- UNDO
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => points(A.page, box), (p) => same(p, start), 'one undo puts A back where it started', 10000);
	await h.eventually(() => points(B.page, box), (p) => same(p, start), 'and B', 20000);

	// ---------------------------------------------------------------------- CAGE
	await A.page.evaluate(() => window.__tp.test.v1.subdivProp.subdivCageOnly.set(true));
	await h.eventually(() => state(A.page, box), (f) => f.shown === 0 && !f.drawn && /Cage only is on/.test(f.why), 'Cage only while editing: the cage is drawn, with words', 10000);
	await A.page.evaluate(() => window.__tp.test.v1.meshEdit.exitEditMode());
	await h.eventually(() => state(A.page, box), (f) => f.shown === 2 && f.drawn, 'outside Edit Mesh the surface is drawn again (the toggle is about editing)', 10000);
	await A.page.evaluate(() => window.__tp.test.v1.subdivProp.subdivCageOnly.set(false));
	const bState = await state(B.page, box);
	h.check(bState.drawn && bState.shown === 2, 'B never saw the toggle (a local preference)');

	// ------------------------------------------------------------------- LOWERED
	await A.page.evaluate(() => window.__tp.test.v1.subdivProp.subdivViewNow().setPreviewDropForTest(1, { auto: true }));
	await h.eventually(() => state(A.page, box), (f) => f.shown === 1 && f.quads === 24 && /lowered to keep it smooth/.test(f.why), 'a lowered preview shows level 1 with auto quality words', 10000);
	await h.eventually(() => h.toastShown(A.page, 'Lowered subdivision preview to keep it smooth'), (v) => v === true, 'the auto quality toast names it', 10000);
	await h.toast(A.page, 'Lowered subdivision preview').getByText('Keep full quality').first().click();
	await h.eventually(() => state(A.page, box), (f) => f.shown === 2 && f.quads === 96, 'Keep full quality brings level 2 back', 10000);
	await A.page.waitForTimeout(3000);
	const held = await state(A.page, box);
	h.check(held.shown === 2, `and holds it while full quality is kept (${held.counts.previewDrop} dropped)`);
	const bl = await state(B.page, box);
	h.check(bl.shown === 2, 'B was never lowered (each device judges its own frames)');

	await h.finish(browser);
});
