// 110-trace-button, row 3 for PEOPLE: the Trace button of the Reference images window. One page, the person's own tab.
//   1  the honest label: the button's title and the status line say "works on flat art and plans; photos need drawing
//      by hand or by the AI"; Trace puts 'ref-trace' on the capture stack
//   2  a click on the white backdrop: a toast says why, the trace keeps waiting, nothing is made
//   3  a click inside the arrow: a shape "Trace of arrow" with its hole lies on the picture; one toast; one Undo takes it away
//   4  Esc cancels a waiting trace (the capture leaves the stack, nothing made)
//   5  the plan with "Leave out thin lines": the door swing stays out (one hole, not two; smaller than the plain trace)
// Run: e2e-slot --dev <tree> 6041 -- node tests/e2e/reference-trace-button-110.test.cjs
const h = require('./helpers.cjs');
const R = require('./lib/reference110.cjs');

const W = '#underlay-window';
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);
const gz = (page) => page.evaluate(() => window.__tp.test.v1.underlayGizmo.underlayGizmoDebug());
const captures = (page) => page.evaluate(() => { let v; window.__tp.test.v1.captureStack.captureStack.subscribe((x) => (v = x))(); return v.map((c) => c.id); });
/** the vector shapes in the scene: name, uuid, and the number of subpaths (outline + holes) */
const shapes = (page) =>
	page.evaluate(() => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
		const out = [];
		g?.traverse((/** @type {any} */ o) => {
			const p = o.userData?.geometryParams;
			if (p?.gtype === 'Vector') out.push({ uuid: o.uuid, name: o.name, paths: p.params?.paths?.length ?? 0, stroke: p.params?.strokeWidth ?? 0 });
		});
		return out;
	});
/** look straight down at [x, 0, z] from `up` metres */
const aimDown = (page, x, z, up) =>
	page.evaluate(
		({ x, z, up }) => {
			const s = window.__tp.test.v1;
			const get = (st) => { let v; st.subscribe((y) => (v = y))(); return v; };
			const cam = get(s.editorCam);
			const oc = get(s.orbitControls);
			oc.target.set(x, 0, z);
			cam.position.set(x, up, z + 0.001);
			cam.lookAt(x, 0, z);
			oc.update();
			cam.updateMatrixWorld(true);
		},
		{ x, z, up }
	);
/** a world point on the ground, as a page pixel, and what the page has there */
const screenOf = (page, p) =>
	page.evaluate((p) => {
		const s = window.__tp.test.v1;
		const get = (st) => { let v; st.subscribe((y) => (v = y))(); return v; };
		const cam = get(s.editorCam);
		const el = get(s.globalRenderer).domElement;
		const b = el.getBoundingClientRect();
		const v = new s.THREE.Vector3(...p).project(cam);
		const x = b.x + ((v.x + 1) / 2) * b.width;
		const y = b.y + ((1 - v.y) / 2) * b.height;
		return { x, y, canvas: document.elementFromPoint(x, y) === el };
	}, p);
/** click a ground point in the viewport; the Reference images window steps aside if it covers it (closing it keeps a trace) */
async function clickGround(page, p) {
	let at = await screenOf(page, p);
	if (!at.canvas) {
		await page.evaluate(() => window.__tp.test.v1.underlays.underlayWindowOpen.set(false));
		await page.waitForTimeout(200);
		at = await screenOf(page, p);
	}
	h.check(at.canvas, '(the point ' + short(p) + ' is on the viewport at ' + Math.round(at.x) + ', ' + Math.round(at.y) + ')');
	await page.mouse.click(at.x, at.y);
}
const openWindow = (page) => page.evaluate(() => window.__tp.test.v1.underlays.underlayWindowOpen.set(true));

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const P = A.page;
	const ref = await R.addArrow(P);
	h.check(!!ref?.id, 'premise: the person laid the arrow on the ground (' + short(ref) + ')');
	await aimDown(P, -4, 0, 5);
	await openWindow(P);
	await P.locator(W).waitFor({ timeout: 15000 });

	console.log('\n=== 1. the honest label ===');
	const btn = P.locator(`${W} [data-ul="trace"]`);
	h.check((await btn.count()) === 1, '1. the arrow\'s row has a Trace button');
	h.check(/flat art and plans; photos need drawing by hand or by the AI/.test(String(await btn.getAttribute('title'))), '1. its title says what it works on');
	await btn.click();
	const status = await P.locator(`${W} [data-ul="trace-status"]`).innerText();
	h.check(/Click inside a shape/.test(status) && /flat art and plans; photos need drawing by hand or by the AI/.test(status), '1. the status line says what to do and what it works on (' + short(status) + ')');
	h.check((await gz(P)).trace?.id === ref.id, '1. the trace waits on the arrow');
	const cap = await captures(P);
	h.check(cap.includes('ref-trace'), '1. tracing is on the capture stack (' + short(cap) + ')');

	console.log('\n=== 2. a click on the backdrop ===');
	const n0 = (await shapes(P)).length;
	// source pixel (40, 40): white, 4 m over 800 px around x -4, picture-up = -Z
	await clickGround(P, [-4 + (40 - 400) * 0.005, 0.004, (40 - 300) * 0.005]);
	await h.eventually(async () => (await R.toasts(P)).some((t) => /background colour/.test(t)), (x) => x, '2. a toast says it is the background', 15000);
	h.check((await shapes(P)).length === n0 && (await gz(P)).trace?.id === ref.id && (await gz(P)).trace.busy === false, '2. nothing made, the trace keeps waiting');

	console.log('\n=== 3. a click inside the arrow ===');
	await clickGround(P, [-4 + (200 - 400) * 0.005, 0.004, 0]);
	let made = null;
	await h.eventually(async () => (made = (await shapes(P)).find((s) => s.name === 'Trace of arrow')), (x) => !!x, '3. a shape "Trace of arrow" is made', 20000);
	h.check(made?.paths === 2 && made.stroke === 0, '3. its outline and the hole, no stroke (' + short(made) + ')');
	const box = made ? await R.worldBox(P, made.uuid) : null;
	h.check(box && R.near(box.min[0], -5.5, 0.03) && R.near(box.max[0], -2.5, 0.03) && R.near(box.min[2], -0.75, 0.03) && R.near(box.max[2], 0.75, 0.03), '3. it lies on the arrow: x -5.5..-2.5, z -0.75..0.75 (' + short(box) + ')');
	// the shape exists a moment before the click's answer clears the trace and says so
	await h.eventually(() => gz(P), (d) => d.trace === null, '3. the trace is done', 10000);
	await h.eventually(async () => (await R.toasts(P)).some((t) => /Traced "arrow" with 1 hole/.test(t)), (x) => x, '3. one toast says what was traced', 10000);
	await P.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(async () => (await shapes(P)).some((s) => s.uuid === made?.uuid), (x) => !x, '3. one Undo takes it away', 10000);

	console.log('\n=== 4. Esc ===');
	await openWindow(P);
	await P.locator(`${W} [data-ul="trace"]`).click();
	h.check((await gz(P)).trace?.id === ref.id, '4. tracing again');
	await P.mouse.move(5, 5);
	await P.keyboard.press('Escape');
	await h.eventually(() => gz(P), (d) => d.trace === null, '4. Esc cancels the trace', 5000);
	const cap4 = await captures(P);
	h.check(!cap4.includes('ref-trace'), '4. the capture is off the stack');
	h.check((await shapes(P)).length === n0, '4. nothing made');

	console.log('\n=== 5. the plan: Leave out thin lines ===');
	const plan = await R.addPlan(P, { position: [4, 0.004, 0], width: 8 });
	h.check(!!plan?.id, 'premise: a floor plan with a door swing');
	await aimDown(P, 4, 0, 9);
	const wall = [4 + (R.PLAN_AT[0] - 400) * 0.01, 0.004, (R.PLAN_AT[1] - 300) * 0.01];
	const traceWall = async (thin, label) => {
		await openWindow(P);
		await P.locator(`${W} [data-ul="trace"]`).nth(1).click();
		if (thin) await P.locator(`${W} [data-ul="trace-thin"]`).check();
		await clickGround(P, wall);
		let s = null;
		await h.eventually(async () => (s = (await shapes(P)).filter((x) => x.name === 'Trace of plan')), (x) => x.length === label, '5. trace ' + label + ' of the plan made', 20000);
		return s[s.length - 1];
	};
	const plain = await traceWall(false, 1);
	const thin = await traceWall(true, 2);
	const area = (s) => P.evaluate((u) => {
		const t = window.__tp.test.v1;
		/** @type {any} */ let g;
		t.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
		const o = g.getObjectByProperty('uuid', u);
		const pos = o.geometry.attributes.position;
		const idx = o.geometry.index;
		let a = 0;
		const v = (i) => new t.THREE.Vector3().fromBufferAttribute(pos, i);
		const n = idx ? idx.count : pos.count;
		for (let i = 0; i < n; i += 3) {
			const [p, q, r] = [0, 1, 2].map((j) => v(idx ? idx.getX(i + j) : i + j));
			a += q.sub(p).cross(r.sub(p)).length() / 2;
		}
		return a;
	}, s.uuid);
	const ap = await area(plain);
	const at = await area(thin);
	h.check(plain.paths === 3 && thin.paths === 2, '5. the rooms meet at the door gap: one hole; the swing cuts a second one off unless thin lines are left out (' + short([plain, thin]) + ')');
	h.check(at < ap, '5. with Leave out thin lines the door swing is out: ' + at.toFixed(3) + ' < ' + ap.toFixed(3) + ' (mesh area, both faces)');
	await h.finish(browser);
});
