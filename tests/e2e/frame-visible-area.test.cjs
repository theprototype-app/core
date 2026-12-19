// Frame in the visible area (Settings > Interface): with the setting ON, Focus / Frame centre the
// object in the part of the 3D view the edge panels (side columns, bottom dock) leave free.
//   1  OFF (default): F centres the object on the whole canvas, no view offset on the camera
//   2  ON + right column open: F puts the object at the free rect's centre (px tolerance)
//   3  opening the bottom dock glides the object up to the new centre (no jump), closing glides back
//   4  a user orbit ends the follow: the next panel change leaves the object where it is
//   5  the AI's camera frame (show) centres the same way; show panels answers visibleArea
//   6  OFF again: the view offset is gone and F centres on the canvas
// Counterfactual: with noteFrame a no-op (setting ignored) check 2 lands at the canvas centre.
// Run: APP_URL=https://localhost:5435/ npm run e2e -- frame-visible-area
const h = require('./helpers.cjs');

const v1 = (page, fn, arg) => page.evaluate(fn, arg);
const state = (page) =>
	page.evaluate(() => {
		const T = window.__tp.test.v1;
		const get = (s) => { let v; s.subscribe((x) => (v = x))(); return v; };
		const cam = get(T.globalCamera);
		const r = get(T.globalRenderer).domElement.getBoundingClientRect();
		const g = get(T.sidebars.geometry);
		const o = T.selectedObject ? get(T.selectedObject) : null;
		const p = o.getWorldPosition(o.position.clone());
		const v = p.clone().project(cam);
		return {
			x: r.left + (v.x * 0.5 + 0.5) * r.width,
			y: r.top + (-v.y * 0.5 + 0.5) * r.height,
			cx: r.left + r.width / 2,
			cy: r.top + r.height / 2,
			// the free rect's centre from the panels' own numbers
			fx: (g.freeLeft + (window.innerWidth - g.freeRight)) / 2 - 0,
			fy: (window.innerHeight - (get(T.bottomDock.bottomInset) || 0)) / 2,
			offset: !!cam.view?.enabled
		};
	});
const near = (a, b, tol = 8) => Math.abs(a - b) <= tol;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.addObjects.spawnAtPoint('/create Box 1 1 1', [3, 0.5, 0]));
	await page.waitForTimeout(500);
	const focus = async () => {
		await page.evaluate(() => window.__tp.test.v1.objectActions.focusObject());
		await page.waitForTimeout(1000);
	};
	await page.evaluate(() => window.__tp.test.v1.sidebars.toggleSidebar('right', true));
	await page.waitForTimeout(600);

	// 1 off
	await focus();
	let s = await state(page);
	h.check(!s.offset && near(s.x, s.cx) && near(s.y, s.cy), `1 off: centred on the canvas, no offset (${Math.round(s.x)},${Math.round(s.y)} vs ${Math.round(s.cx)},${Math.round(s.cy)})`);

	// 2 on
	await page.evaluate(() => window.__tp.test.v1.viewPrefs.setViewPrefs({ frameInVisibleArea: true }));
	await focus();
	s = await state(page);
	h.check(s.offset && near(s.x, s.fx) && near(s.y, s.fy) && s.fx < s.cx - 20, `2 on: centred in the free rect (${Math.round(s.x)},${Math.round(s.y)} vs ${Math.round(s.fx)},${Math.round(s.fy)})`);

	// 3 a panel opening / closing glides the object to the new centre (recorded frame by frame in the page)
	const record = (act) =>
		page.evaluate(
			(act) =>
				new Promise((resolve) => {
					const T = window.__tp.test.v1;
					const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
					const cam = get(T.globalCamera);
					const r = get(T.globalRenderer).domElement.getBoundingClientRect();
					const o = get(T.selectedObject);
					const out = [];
					const t0 = performance.now();
					new Function('T', act)(T);
					const tick = () => {
						const v = o.getWorldPosition(o.position.clone()).project(cam);
						out.push({ x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height });
						if (performance.now() - t0 < 800) requestAnimationFrame(tick);
						else resolve(out);
					};
					requestAnimationFrame(tick);
				}),
			act
		);
	const largestStep = (pts, key, start) => Math.max(...[start, ...pts.map((p) => p[key])].slice(1).map((v, i) => Math.abs(v - [start, ...pts.map((p) => p[key])][i])));
	// the dock in OVERLAY mode (a pushing dock resizes the canvas itself, which is already centred)
	await page.evaluate(() => window.__tp.test.v1.viewPrefs.setViewPrefs({ dockPushesViewport: false }));
	await page.waitForTimeout(400);
	let pts = await record('T.bottomDock.setDockEmptyOpen(true)');
	await page.waitForTimeout(300);
	let after = await state(page);
	let total = Math.abs(after.y - s.y);
	h.check(total > 20 && near(after.y, after.fy), `3 dock open: object followed the new centre (${Math.round(s.y)} -> ${Math.round(after.y)} vs ${Math.round(after.fy)})`);
	h.check(largestStep(pts, "y", s.y) < total * 0.8, `3 ...as a glide, not a jump (largest frame step ${Math.round(largestStep(pts, 'y', s.y))} of ${Math.round(total)})`);
	await record('T.bottomDock.setDockEmptyOpen(false)');
	await page.waitForTimeout(300);
	s = await state(page);
	h.check(near(s.y, s.fy), `3 dock closed: back to the free centre (${Math.round(s.y)} vs ${Math.round(s.fy)})`);
	// the right column closing: x glides to the canvas centre
	const x0 = s.x;
	pts = await record("T.sidebars.toggleSidebar('right', false)");
	await page.waitForTimeout(300);
	after = await state(page);
	total = Math.abs(after.x - x0);
	h.check(total > 20 && near(after.x, after.fx) && largestStep(pts, "x", x0) < total * 0.8, `3 right column closed: x glides ${Math.round(x0)} -> ${Math.round(after.x)} (largest step ${Math.round(largestStep(pts, 'x', x0))})`);
	await page.evaluate(() => window.__tp.test.v1.sidebars.toggleSidebar('right', true));
	await page.waitForTimeout(700);
	await focus();

	// 4 orbit ends the follow
	const box = { x: s.cx - 300, y: s.cy - 200 };
	await page.mouse.move(box.x + 200, box.y + 200);
	await page.mouse.down({ button: 'right' });
	await page.mouse.move(box.x + 260, box.y + 230, { steps: 6 });
	await page.mouse.up({ button: 'right' });
	await page.waitForTimeout(1500);
	const before = await state(page);
	await page.evaluate(() => window.__tp.test.v1.sidebars.toggleSidebar('right', false));
	await page.waitForTimeout(900);
	const moved = await state(page);
	h.check(near(moved.x, before.x, 25), `4 after an orbit a panel change leaves the object alone (${Math.round(before.x)} -> ${Math.round(moved.x)})`);
	await page.evaluate(() => window.__tp.test.v1.sidebars.toggleSidebar('right', true));
	await page.waitForTimeout(600);

	// 5 the AI frame + the panels answer
	const uuid = await page.evaluate(() => { let o; window.__tp.test.v1.selectedObject.subscribe((x) => (o = x))(); return o.uuid; });
	const call = (args) => page.evaluate((a) => window.__tp.test.v1.showTool.showFlat(a, { by: 'Test' }), args);
	let ans = await call({ action: 'camera', frame: [uuid] });
	if (ans && ans.needsConfirm) {
		await page.evaluate(() => window.__tp.test.v1.personAsk.answerNewestAsk('This time'));
		ans = await call({ action: 'camera', frame: [uuid], confirmId: ans.confirmId, wait: 10 });
	}
	await page.waitForTimeout(1200);
	s = await state(page);
	h.check(ans && ans.moved === true && near(s.x, s.fx) && near(s.y, s.fy), `5 AI frame centres in the free rect (${Math.round(s.x)},${Math.round(s.y)} vs ${Math.round(s.fx)},${Math.round(s.fy)}) ${JSON.stringify(ans).slice(0, 120)}`);
	const pan = await call({ action: 'panels' });
	const va = pan && pan.visibleArea;
	h.check(va && va.w > 100 && va.h > 100 && va.w < va.canvas.w, `5 show panels reports visibleArea ${JSON.stringify(va)}`);

	// 6 off again
	await page.evaluate(() => window.__tp.test.v1.viewPrefs.setViewPrefs({ frameInVisibleArea: false }));
	await page.waitForTimeout(300);
	await focus();
	s = await state(page);
	h.check(!s.offset && near(s.x, s.cx) && near(s.y, s.cy), `6 off again: whole-canvas centre, offset cleared`);
	await h.finish(browser);
});
