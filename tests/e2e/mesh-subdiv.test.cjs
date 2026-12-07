// fw-mesh-features stage 1: SUBDIVISION AS AN OBJECT PROPERTY, end to end.
//
//   PROPERTY — levels 2 on a box: the geometry stays the 12-triangle cage, the view draws a 96-quad surface.
//   PEERS    — B gets the property (one objectParameters message) and derives the same surface itself.
//   UNDO     — one undo clears it on both; redo brings it back.
//   EXPORT   — a GLB of the object carries the surface (384 corners), not the cage; the live object keeps its cage.
//   REFUSAL  — Boolean on a subdivided object is refused with words, nothing changes.
//   APPLY    — Apply makes the preview real: the same point set as the drawn surface, property off, ONE undo step.
//   UI       — the Inspector's Subdivision row sets the level (Off / 1 / 2 / 3).
//   RELOAD   — the property survives an autosave + reload and is drawn again.
// Counts are DERIVED: a cube cage of 6 quads gives 6 * 4^L quads at level L.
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
		const geo = o.geometry;
		return {
			subdiv: o.userData.subdiv ?? null,
			cageTris: (geo.index ? geo.index.count : geo.attributes.position.count) / 3,
			shown: st?.shown ?? 0,
			quads: st?.quads ?? 0,
			drawn: !!st?.drawn
		};
	}, uuid);

/** the unique points (1e-4) of the drawn surface or of the object's own geometry, sorted */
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
			for (let i = 0; i < p.length; i += 3) set.add([p[i], p[i + 1], p[i + 2]].map((v) => (Math.round(v * 1e4) / 1e4).toFixed(4)).join(','));
			return [...set].sort();
		},
		{ uuid, which }
	);

const undo = (page) => page.evaluate(() => window.__tp.test.v1.history.undo());
const redo = (page) => page.evaluate(() => window.__tp.test.v1.history.redo());

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	// stage 2: pin the preview at its full level (a slow headless renderer would let the real governor lower it)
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
	const set = await A.page.evaluate((u) => window.__tp.test.v1.subdivProp.setSubdivision(u, { levels: 2 }), box);
	h.check(set === true, 'setSubdivision(levels 2) changes the object');
	await h.eventually(() => facts(A.page, box), (f) => f?.drawn && f.shown === 2 && f.quads === 96, 'A draws the level-2 surface: 96 quads = 6 * 4^2', 20000);
	const fa = await facts(A.page, box);
	h.check(fa.cageTris === 12 && fa.subdiv?.levels === 2, `the geometry stays the 12-triangle cage, the property says levels 2 (${JSON.stringify(fa)})`);

	// --------------------------------------------------------------------- PEERS
	await h.eventually(() => facts(B.page, box), (f) => f?.subdiv?.levels === 2 && f.drawn && f.quads === 96, 'B got the property and derives the same 96-quad surface', 20000);
	const pa = await points(A.page, box, 'surface');
	const pb = await points(B.page, box, 'surface');
	h.check(pa.length > 0 && pa.join('|') === pb.join('|'), `A and B draw the same surface points (${pa.length} unique)`);

	// ---------------------------------------------------------------------- UNDO
	await undo(A.page);
	await h.eventually(() => facts(A.page, box), (f) => !f.subdiv && !f.drawn, 'one undo: A is back to the plain cage', 10000);
	await h.eventually(() => facts(B.page, box), (f) => f && !f.subdiv && !f.drawn, 'B follows the undo', 20000);
	await redo(A.page);
	await h.eventually(() => facts(A.page, box), (f) => f.subdiv?.levels === 2 && f.drawn, 'redo: the surface is back on A', 10000);
	await h.eventually(() => facts(B.page, box), (f) => f?.subdiv?.levels === 2 && f.drawn, '...and on B', 20000);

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
		const counts = json.meshes.flatMap((m) => m.primitives.map((p) => json.accessors[p.attributes.POSITION].count));
		const extras = (json.nodes ?? []).map((n) => n.extras ?? {});
		return { counts, subdivInExtras: extras.some((e) => 'subdiv' in e), liveTris: o.geometry.index.count / 3, liveSubdiv: !!o.userData.subdiv };
	}, box);
	h.check(glb.counts.length === 1 && glb.counts[0] === 96 * 4, `the GLB carries the surface: ${glb.counts} corners = 96 quads * 4`);
	h.check(!glb.subdivInExtras, 'the GLB does not carry the property (a file read back is a plain mesh)');
	h.check(glb.liveTris === 12 && glb.liveSubdiv, 'the live object keeps its cage and its property');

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
		const still = !!g.getObjectByProperty('uuid', cutter.uuid);
		s.objectActions?.deleteObjectsByUuid?.([cutter.uuid]);
		return { r, still };
	}, box);
	h.check(refused.r.ok === false && /Apply subdivision first/.test(refused.r.error), `Boolean on a subdivided object is refused in words ("${refused.r.error}")`);
	h.check(refused.still, 'and the cutter is untouched');
	const afterRefusal = await facts(A.page, box);
	h.check(afterRefusal.cageTris === 12 && afterRefusal.subdiv?.levels === 2, 'the subdivided object is untouched');

	// --------------------------------------------------------------------- APPLY
	const preview = await points(A.page, box, 'surface');
	const depth = () => A.page.evaluate(() => { let n = 0; window.__tp.test.v1.history.undoStack.subscribe((v) => (n = v.length))(); return n; });
	const d0 = await depth();
	// Apply keeps the live look: the drawn surface (smooth limit normals) vs the baked mesh (shading rule) -- the
	// viewport before and after, and the normals at every shared point
	const normalsAt = (which) =>
		A.page.evaluate(({ uuid, which }) => {
			const s = window.__tp.test.v1;
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const o = g.getObjectByProperty('uuid', uuid);
			const geo = which === 'surface' ? s.subdivProp.subdivViewNow().surfaceOf(uuid).geometry : o.geometry;
			const p = geo.attributes.position.array, n = geo.attributes.normal.array;
			const m = {};
			for (let i = 0; i < p.length; i += 3) m[[p[i], p[i + 1], p[i + 2]].map((v) => v.toFixed(3)).join(',')] = [n[i], n[i + 1], n[i + 2]];
			return m;
		}, { uuid: box, which });
	const shot = async () => (await A.page.screenshot({ type: 'png' })).toString('base64');
	const pixDiff = (a, b) =>
		A.page.evaluate(async ({ a, b }) => {
			const load = (x) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = 'data:image/png;base64,' + x; });
			const [ia, ib] = await Promise.all([load(a), load(b)]);
			const d = (i) => { const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(0, 0, i.width, i.height).data; };
			const da = d(ia), db = d(ib);
			let sum = 0, n = 0;
			for (let k = 0; k < da.length; k += 4) { const e = Math.abs(da[k] - db[k]) + Math.abs(da[k + 1] - db[k + 1]) + Math.abs(da[k + 2] - db[k + 2]); sum += e; if (e > 24) n++; }
			return { mean: sum / (da.length / 4) / 3, over: n / (da.length / 4) };
		}, { a, b });
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.focusObject(u), box);
	await new Promise((r) => setTimeout(r, 800));
	const liveNormals = await normalsAt('surface');
	const shotBefore = await shot();
	const applied = await A.page.evaluate((u) => window.__tp.test.v1.subdivProp.applySubdivision(u), box);
	h.check(applied.ok === true && applied.triangles === 192, `Apply: real geometry, ${applied.triangles} triangles = 96 quads * 2`);
	const fApplied = await facts(A.page, box);
	h.check(!fApplied.subdiv && !fApplied.drawn && fApplied.cageTris === 192, 'the property is off and nothing is drawn over it');
	const real = await points(A.page, box, 'own');
	h.check(real.length === preview.length && real.join('|') === preview.join('|'), `Apply equals the preview: the same ${real.length} points`);
	h.check((await depth()) === d0 + 1, 'Apply is ONE undo step');
	await new Promise((r) => setTimeout(r, 800));
	const bakedNormals = await normalsAt('own');
	let worstDot = 1, shared = 0;
	for (const k of Object.keys(bakedNormals)) {
		const l = liveNormals[k];
		if (!l) continue;
		shared++;
		const b = bakedNormals[k];
		worstDot = Math.min(worstDot, l[0] * b[0] + l[1] * b[1] + l[2] * b[2]);
	}
	h.check(shared > 50 && worstDot > 0.98, `Apply keeps the live shading: ${shared} shared points, worst normal agreement ${worstDot.toFixed(3)} (faceted would be well under)`);
	const pd = await pixDiff(shotBefore, await shot());
	h.check(pd.mean < 0.25 && pd.over < 0.005, `the viewport before and after Apply matches (mean ${pd.mean.toFixed(2)}, ${(pd.over * 100).toFixed(2)} % of pixels off by > 24)`);
	await h.eventually(() => facts(B.page, box), (f) => f && !f.subdiv && f.cageTris === 192, 'B holds the applied geometry, property off', 20000);
	await undo(A.page);
	await h.eventually(() => facts(A.page, box), (f) => f.cageTris === 12 && f.subdiv?.levels === 2 && f.drawn, 'one undo: the cage and the live surface are back', 10000);
	h.check(await A.page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return !g.getObjectByProperty('uuid', u).userData.shading; }, box), 'the undo also restores the cage shading flag');
	await h.eventually(() => facts(B.page, box), (f) => f && f.cageTris === 12 && f.subdiv?.levels === 2, 'B too', 20000);

	// ------------------------------------------------------------------------ UI
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, true), box);
	const level3 = A.page.locator('#subdiv-level-3');
	await level3.waitFor({ state: 'visible', timeout: 15000 });
	h.check((await A.page.locator('#subdiv-level-2').getAttribute('aria-pressed')) === 'true', 'the Inspector row shows level 2 pressed');
	await level3.click();
	await h.eventually(() => facts(A.page, box), (f) => f.subdiv?.levels === 3 && f.quads === 384, 'clicking 3 draws 384 quads = 6 * 4^3', 15000);
	await h.eventually(() => facts(B.page, box), (f) => f?.subdiv?.levels === 3, 'B follows the row', 20000);
	await A.page.locator('#subdiv-level-0').click();
	await h.eventually(() => facts(A.page, box), (f) => !f.subdiv && !f.drawn, 'Off clears it', 10000);
	await undo(A.page);
	await h.eventually(() => facts(A.page, box), (f) => f.subdiv?.levels === 3, 'undo brings level 3 back', 10000);

	// -------------------------------------------------------------------- RELOAD
	// wait for THE save (a new lastSaveAt), not isDirty: the session's first save re-marks dirty here (probe: a plain
	// box without subdivision does the same; later saves are clean)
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
	await h.eventually(() => facts(A.page, box), (f) => f?.subdiv?.levels === 3 && f.cageTris === 12 && f.drawn && f.quads === 384, 'after a reload the property is back and drawn over the same cage', 60000);

	await h.finish(browser);
});
