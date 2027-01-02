// 111 DEFORM x SUBDIVISION — the order rule, in the browser: stored mesh -> (modifiers) -> subdivision -> lattice.
// A subdivided object draws a derived surface (subdivView.js) in place of its cage. The lattice bends WHAT IS DRAWN,
// so that surface follows the cage's lattice in every pass:
//   bend    the lit frame and the Wireframe view (an override pass) change when the lattice points move
//   mask    the selection outline's mask rises with the bend
//   parity  Apply subdivision under a live lattice keeps the shape: the frame (silhouette and shadow; one flat colour,
//           because Apply subdivision itself changes the shading of a box, with or without a lattice) and the mask
//   cull    the surface is not culled by its unbent bounds
// Run: APP_URL=https://localhost:<port>/ OUT_DIR=<dir> node tests/e2e/lattice-subdiv.test.cjs   (DUMP=1 keeps red frames)
const fs = require('fs');
const path = require('path');
const { h, watchConsole, primitive, frames, lat, lookFrom, installPage } = require('./lib/lattice.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const bad = [];
	watchConsole(page, bad);
	await page.addStyleTag({ content: '.tp-toast, #cinematic-hint, [id^="toast"] { visibility: hidden !important; }' });
	await installPage(page);
	const ev = (fn, arg) => page.evaluate(fn, arg);
	const deselect = () => ev(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
	const select = (uuid) => ev((u) => window.__tp.test.v1.objectActions.applySelectionSet([u]), uuid);
	const grab = async () => {
		await frames(page, 8);
		return h.grabFrame(A);
	};
	const delta = async (a, b) => (await h.frameDelta(page, a, b, 12)).changed;
	const keep = (row, a, b) => {
		if (!process.env.DUMP || !process.env.OUT_DIR) return;
		const dir = path.join(process.env.OUT_DIR, 'frames');
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(path.join(dir, row + '-a.png'), a);
		fs.writeFileSync(path.join(dir, row + '-b.png'), b);
	};
	const viewMode = (mode) => ev((mode) => window.__tp.test.v1.viewMode.set(mode), mode);
	const litView = (await ev(() => window.__lx.read(window.__tp.test.v1.viewMode))) || 'shaded';
	const surface = (uuid) =>
		ev((u) => {
			const s = window.__tp.test.v1;
			const view = s.subdivProp.subdivViewNow();
			const m = view?.surfaceOf?.(u) ?? null;
			const o = window.__lx.read(s.objectsGroup).getObjectByProperty('uuid', u);
			return { drawn: !!m && m.visible, culled: m ? m.frustumCulled : null, level: s.subdivProp.subdivOf(o)?.levels ?? 0, lattice: !!o.userData.lattice, verts: o.geometry.attributes.position.count };
		}, uuid);
	const mask = async () => {
		await frames(page, 12);
		return ev(() => window.__outlineMask?.() ?? null);
	};
	const near = (a, b, tol) => Math.abs(a - b) <= tol;
	const UP = { 2: [0, 1.6, 0], 3: [0, 1.6, 0], 6: [0, 1.6, 0], 7: [0, 1.6, 0] };
	const ZERO = { 2: [0, 0, 0], 3: [0, 0, 0], 6: [0, 0, 0], 7: [0, 0, 0] };

	const box = await primitive(page, { primitive: 'Box', name: 'Cage', position: [0, 1, 0] });
	await ev((u) => window.__lx.basic(u, 0xd08040), box);
	await lookFrom(page, [3, 4, 9], [0, 2, 0]);
	await ev(async (u) => {
		const s = window.__tp.test.v1;
		await s.subdivProp.loadSubdivView();
		s.subdivProp.setSubdivision(u, { levels: 2 });
	}, box);
	await h.eventually(() => surface(box), (f) => f.drawn && f.level === 2, 'premise: the level-2 surface is drawn in place of the cage', 20000);
	const made = await lat(page, 'latticeActions', 'addLattice', box, { n: [2, 2, 2] });
	h.check(!!made && (await surface(box)).lattice, 'premise: the subdivided object takes a lattice');
	await deselect();

	// ---- bend: what is drawn follows the points, lit and as an override pass
	const lit0 = await grab();
	await viewMode('wireframe');
	const wire0 = await grab();
	await viewMode(litView);
	await lat(page, 'latticeActions', 'setLatticePoints', box, UP);
	const lit1 = await grab();
	await viewMode('wireframe');
	const wire1 = await grab();
	await viewMode(litView);
	const litMoved = await delta(lit0, lit1);
	const wireMoved = await delta(wire0, wire1);
	h.check(litMoved > 3000, `bend.1 the lit surface follows the lattice (${litMoved} px change when the top goes up)`);
	h.check(wireMoved > 1500, `bend.2 the Wireframe view draws the bent surface (${wireMoved} px change)`);
	const f = await surface(box);
	h.check(f.drawn && f.culled === false, `cull.1 the surface of a deformed cage is never culled by its unbent bounds (frustumCulled ${f.culled})`);

	// ---- mask: the selection outline rises with the bend
	await lat(page, 'latticeActions', 'setLatticePoints', box, ZERO);
	await select(box);
	const m0 = await mask();
	await lat(page, 'latticeActions', 'setLatticePoints', box, UP);
	const m1 = await mask();
	h.check(!!m0 && !!m1 && m0.count > 0.002 && m1.top - m0.top > 0.08, `mask.1 the outline's mask follows the bend (top ${m0?.top.toFixed(3)} -> ${m1?.top.toFixed(3)} of the view, ${((m0?.count ?? 0) * 100).toFixed(2)} % -> ${((m1?.count ?? 0) * 100).toFixed(2)} %)`);
	await deselect();

	// ---- parity: Apply subdivision under the live lattice keeps the look
	const before = await surface(box);
	await ev((u) => window.__tp.test.v1.subdivProp.applySubdivision(u), box);
	await h.eventually(() => surface(box), (s) => s.level === 0 && s.verts > before.verts && s.lattice, `parity premise: subdivision applied (a real mesh, more than the cage's ${before.verts} vertices), the lattice still on`, 20000);
	const lit2 = await grab();
	await select(box);
	const m2 = await mask();
	await deselect();
	const litPar = await delta(lit1, lit2);
	if (litPar >= Math.max(400, litMoved * 0.03)) keep('subdiv-lit', lit1, lit2);
	h.check(litPar < Math.max(400, litMoved * 0.03), `parity.1 the live surface under the lattice has the applied mesh's silhouette and shadow (${litPar} px differ, against ${litMoved} px of bend)`);
	h.check(!!m1 && !!m2 && near(m2.count, m1.count, m1.count * 0.03) && near(m2.top, m1.top, 0.008) && near(m2.left, m1.left, 0.008) && near(m2.right, m1.right, 0.008), `parity.2 and its outline mask (${((m1?.count ?? 0) * 100).toFixed(3)} % against ${((m2?.count ?? 0) * 100).toFixed(3)} % of the mask)`);

	h.check(bad.length === 0, 'console: no shader or program error in the whole run (' + bad.length + (bad[0] ? ': ' + bad[0].slice(0, 300) : '') + ')');
	await h.finish(browser);
});
