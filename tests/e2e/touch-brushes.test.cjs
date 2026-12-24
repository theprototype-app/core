// TOUCH WITH A BRUSH IN HAND (src/lib/brushTouch.js), on phone-sized touch pages, folded and unfolded (real CDP touches):
//   for the terrain sculpt brush, terrain paint, scatter, mesh sculpt, painting on the model and freehand draw
//    - ONE finger beside the object does nothing: the view stays, the selection stays, nothing is painted, no menu
//    - a mouse the same: a LEFT drag beside it does nothing, a RIGHT drag turns the view
//    - one finger on it paints (one undo step)
//    - a SECOND finger drops that stroke without a trace, here and on the peer, and both turn the view, without zoom
//      unless the brush's "Two-finger zoom" is on (off by default)
//   and with no brush in hand one finger turns the view as before.
//
// COUNTERFACTUAL: on the base one finger beside the object turns the view (model paint also taps the selection away), and the
// second finger leaves the first one's stroke behind.
const h = require('./helpers.cjs');

const SIZES = [
	['folded', { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.6 }],
	['unfolded', { viewport: { width: 691, height: 634 }, deviceScaleFactor: 3.25 }]
];
const camAt = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.globalCamera.subscribe((c) => r(c.position.toArray()))()));
const reach = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.orbitControls.subscribe((o) => r(o.object.position.distanceTo(o.target)))()));
const far = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const undoDepth = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.history.undoStack.subscribe((s) => r(s.length))()));
const selected = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.selectedObjects.subscribe((s) => r([...s].join()))()));
/** what a brush can change on the object, as one string (positions, splat, scatter, vertex colours, a painted map) */
const print = (page, uuid) =>
	page.evaluate(
		(u) =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const o = g?.getObjectByProperty('uuid', u);
					if (!o) return r('missing');
					const sum = (a) => (a ? a.array.reduce((n, v, i) => n + Math.round(v * 1e4) * ((i % 89) + 1), 0) : 0);
					r([sum(o.geometry.attributes.position), sum(o.geometry.attributes.color), window.__tp.test.v1.terrainPaint.splatDigest(u)?.length ? window.__tp.test.v1.terrainPaint.splatDigest(u) : '-', JSON.stringify(o.userData.terrainScatter ?? null), o.material?.map ? 'map' : '-', g.children.length].join('|'));
				})()
			),
		uuid
	);

h.run(async () => {
	const browser = await h.launch();
	const B = await h.setupPage(browser, 'B');
	for (const [name, size] of SIZES) {
		const A = await h.setupPage(browser, 'A-' + name, { context: { ...size, hasTouch: true, isMobile: true, userAgent: h.N6_UA } });
		const { page } = A;
		const two = name === 'folded'; // the peer rows once
		if (two) await h.connect(B, A);
		const cdp = await A.ctx.newCDPSession(page);
		const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
		const frames = (n) => page.evaluate((n) => new Promise((r) => { const f = () => (n-- > 0 ? requestAnimationFrame(f) : r()); f(); }), n);
		// no coasting after a gesture: at a few frames a second it takes half a minute to die down
		await page.evaluate(() => window.__tp.test.v1.orbitControls.subscribe((o) => o && (o.enableDamping = false))());
		const settle = async () => {
			// the camera coasts (damping): counted in drawn frames, a busy machine draws few of them
			let a = await camAt(page);
			for (let i = 0; i < 40; i++) {
				await frames(2);
				const b = await camAt(page);
				if (far(a, b) < 1e-5) return;
				a = b;
			}
		};
		/** one finger from a point, travelling (dx, dy), then up */
		const one = async ([x, y], dx, dy) => {
			await touch('touchStart', [[x, y]]);
			for (let i = 1; i <= 6; i++) {
				await touch('touchMove', [[x + (dx * i) / 6, y + (dy * i) / 6]]);
				await page.waitForTimeout(25);
			}
			await touch('touchEnd', []);
			await settle();
		};
		/** no brush: does one finger turn the view? A busy machine can stretch the swipe into a long press, whose menu then
		 * covers the page: put it away and swipe again (at most three times) */
		const turns = async () => {
			for (let n = 0; n < 3; n++) {
				const from = await camAt(page);
				const [x, y] = [size.viewport.width / 2 - 60, size.viewport.height * 0.45];
				await frames(5);
				await touch('touchStart', [[x, y]]);
				for (const d of [40, 80, 120]) await touch('touchMove', [[x + d, y]]);
				await touch('touchEnd', []);
				await settle();
				const turned = far(from, await camAt(page)) > 0.05;
				const menu = page.locator('[role="menu"]').first();
				if (!(await menu.isVisible().catch(() => false))) return turned;
				console.log(`${name}: the swipe became a long press, again`);
				await page.keyboard.press('Escape');
				await menu.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
			}
			return false;
		};
		/** `at` = a point on the object, `off` = a point of the viewport beside it (screen px); both must be bare canvas */
		const points = async (uuid) => {
			// a brush's toolbar slides in late: take the points once they stay the same
			let was = '';
			for (let i = 0; i < 20; i++) {
				const p = await pointsNow(uuid);
				if (p.at && p.off && JSON.stringify(p) === was) return p;
				was = JSON.stringify(p);
				await page.waitForTimeout(400);
			}
			console.log(`${name}: no bare point; over the middle: ` + (await page.evaluate(() => document.elementsFromPoint(innerWidth / 2, innerHeight * 0.45).slice(0, 5).map((e) => e.tagName + '#' + e.id + '.' + String(e.className).slice(0, 60)).join(' < '))));
			return JSON.parse(was);
		};
		const bare = (list) => page.evaluate((l) => l.every(([x, y]) => document.elementFromPoint(x, y)?.tagName === 'CANVAS'), list);
		const pointsNow = async (uuid) => {
			const p = await page.evaluate((u) => {
				const s = window.__tp.test.v1;
				const read = (st) => {
					let v;
					st.subscribe((x) => (v = x))();
					return v;
				};
				const o = read(s.objectsGroup).getObjectByProperty('uuid', u);
				const cam = read(s.globalCamera);
				const el = read(s.globalRenderer).domElement;
				const r = el.getBoundingClientRect();
				const ray = new s.THREE.Raycaster();
				const hits = { at: [], off: [] };
				for (let i = 1; i < 24; i++)
					for (let j = 1; j < 24; j++) {
						const [x, y] = [r.left + (r.width * i) / 24, r.top + (r.height * j) / 24];
						if (document.elementFromPoint(x, y) !== el) continue;
						ray.setFromCamera(new s.THREE.Vector2((i / 24) * 2 - 1, 1 - (j / 24) * 2), cam);
						hits[ray.intersectObject(o, false).length ? 'at' : 'off'].push([x, y]);
					}
				const mean = hits.at.reduce((m, q) => [m[0] + q[0] / hits.at.length, m[1] + q[1] / hits.at.length], [0, 0]);
				const by = (list, sign) => list.sort((a, b) => sign * (Math.hypot(a[0] - mean[0], a[1] - mean[1]) - Math.hypot(b[0] - mean[0], b[1] - mean[1])));
				return { at: by(hits.at, 1)[0], off: by(hits.off, 1).find((q) => hits.at.every((a) => Math.hypot(a[0] - q[0], a[1] - q[1]) > 28)) };
			}, uuid);
			return p;
		};
		const look = (pos, target) =>
			page.evaluate(
				([p, t]) => {
					let cam, orbit;
					window.__tp.test.v1.editorCam.subscribe((v) => (cam = v))();
					window.__tp.test.v1.orbitControls.subscribe((v) => (orbit = v))();
					cam.position.set(...p);
					orbit.target.set(...t);
					orbit.update();
				},
				[pos, target]
			);
		const make = (cmd) =>
			page.evaluate((c) => {
				const s = window.__tp.test.v1;
				s.commandsHandler.sceneCommand(c);
				let o;
				s.selectedObject.subscribe((x) => (o = x))();
				return o.uuid;
			}, cmd);
		const drop = (uuid) => page.evaluate((u) => window.__tp.test.v1.objectActions.deleteObjectsByUuid([u]), uuid);

		/** @param {string} label @param {string} uuid @param {{ peer?: boolean, beside?: boolean, paints?: boolean }} o */
		const rows = async (label, uuid, { peer = two, beside = true, paints = true } = {}) => {
			const tag = `${name}, ${label}: `;
			await settle();
			let { at, off } = await points(uuid);
			h.check(!!at && !!off, tag + `premise, a bare point on it and one beside it (${JSON.stringify({ at, off })})`);
			if (!at || !off) return;
			const clean = await print(page, uuid);
			const depth = await undoDepth(page);
			const sel = await selected(page);
			if (beside) {
				const cam = await camAt(page);
				await one(off, 0, off[1] > size.viewport.height / 2 ? -14 : 14);
				h.check(far(cam, await camAt(page)) < 1e-3, tag + `one finger beside it does not turn the view (${far(cam, await camAt(page)).toFixed(4)} m)`);
				await touch('touchStart', [off]);
				await page.waitForTimeout(650);
				h.check(!(await page.locator('[role="menu"]').first().isVisible().catch(() => false)), tag + 'a finger resting beside it opens no menu');
				await touch('touchEnd', []);
				await page.waitForTimeout(150);
				await one(off, 0, 0);
				h.check((await selected(page)) === sel && (await print(page, uuid)) === clean && (await undoDepth(page)) === depth, tag + 'and a tap there neither selects nor paints');
			}
			({ at, off } = await points(uuid));
			h.check(await bare([at, off, [at[0] + 15, at[1]]]), tag + 'premise, nothing covers the two points');
			if (beside) {
				const from = await camAt(page);
				const drag = async (button) => {
					await page.mouse.move(off[0], off[1]);
					await page.mouse.down({ button });
					for (let i = 1; i <= 6; i++) await page.mouse.move(off[0] + i * 6, off[1]);
					await page.mouse.up({ button });
					await settle();
				};
				await drag('left');
				h.check(far(from, await camAt(page)) < 1e-3 && (await print(page, uuid)) === clean && (await selected(page)) === sel, tag + `mouse: a left drag beside it does nothing (${far(from, await camAt(page)).toFixed(4)} m)`);
				const d = await reach(page);
				await drag('right');
				h.check(far(from, await camAt(page)) > 0.05 && Math.abs((await reach(page)) - d) < 1e-3, tag + `mouse: a right drag turns the view (${far(from, await camAt(page)).toFixed(3)} m)`);
				({ at, off } = await points(uuid));
				h.check(await bare([at, off]), tag + 'premise, still nothing over them');
			}
			const cam = await camAt(page);
			const away = await reach(page);
			// the second finger lands after the first has painted (and its preview went out)
			await touch('touchStart', [at]);
			for (let i = 1; i <= 10; i++) {
				await touch('touchMove', [[at[0] + i * 1.5, at[1]]]);
				await page.waitForTimeout(40);
			}
			await frames(3);
			const during = await print(page, uuid);
			const a1 = [at[0] + 15, at[1]];
			await touch('touchStart', [a1, off]);
			for (let i = 1; i <= 8; i++) {
				await frames(1);
				// the finger beside goes further: they part or meet, which is a pinch as well
				await touch('touchMove', [[a1[0] + i * 3, a1[1]], [off[0] + i * 9, off[1]]]);
				await page.waitForTimeout(25);
			}
			await touch('touchEnd', []);
			await settle();
			if (paints) h.check(during !== clean, tag + 'premise, the first finger had painted');
			h.check((await print(page, uuid)) === clean && (await undoDepth(page)) === depth, tag + 'a second finger drops the stroke without a trace');
			h.check(far(cam, await camAt(page)) > 0.05, tag + `and the two turn the view (${far(cam, await camAt(page)).toFixed(3)} m)`);
			h.check(Math.abs((await reach(page)) - away) < 1e-3, tag + `without zoom (${away.toFixed(2)} -> ${(await reach(page)).toFixed(2)} m)`);
			if (peer) await h.eventually(async () => (await print(B.page, uuid)) === (await print(page, uuid)), (v) => v === true, tag + 'the peer has no trace of it either', 15000);
			const again = await points(uuid);
			await one(again.at, 16, 0);
			await h.eventually(() => undoDepth(page), (n) => n === depth + 1, tag + 'one finger on it paints, one undo step', 15000);
		};

		// ---- no brush: as before
		h.check(await turns(), `${name}: with no brush one finger turns the view as before`);

		// ---- the terrain brushes
		const terrain = await make('/create Terrain');
		await page.waitForTimeout(400);
		const arm = async (op) => {
			await look([0, 34, 30], [0, 0, 0]);
			await page.evaluate(
				([u, op]) => {
					const s = window.__tp.test.v1.terrainSculpt;
					s.enterSculpt(u);
					s.sculptOp.set(op);
					s.sculptRadius.set(3);
					s.sculptStrength.set(1);
				},
				[terrain, op]
			);
			await page.waitForTimeout(400);
		};
		if (two) await h.eventually(() => print(B.page, terrain), (v) => v !== 'missing', 'premise: the peer has the terrain', 15000);
		for (const op of two ? ['raise', 'paint', 'scatter'] : ['raise']) {
			await arm(op);
			await rows('terrain ' + op, terrain);
			await page.evaluate(() => window.__tp.test.v1.terrainSculpt.exitSculpt());
		}
		h.check(await turns(), `${name}: the brush put away, one finger turns the view again`);
		// the switch, in the sculpt toolbox: on = two fingers zoom too
		await arm('raise');
		const box = page.locator('#sculpt-pinch-zoom');
		await box.waitFor({ state: 'attached', timeout: 20000 }).catch(() => {}); // the toolbox is a lazy part
		h.check((await box.count()) === 1 && (await box.evaluate((e) => e.checked)) === false, `${name}: the sculpt toolbox has "Two-finger zoom", off`);
		await box.evaluate((e) => e.click());
		await settle();
		const near = await points(terrain);
		const before = await reach(page);
		if (near.at && near.off) {
			const [p, q] = [near.at, near.off];
			await touch('touchStart', [q]);
			await touch('touchStart', [q, p]);
			for (let i = 1; i <= 8; i++) {
				await frames(1);
				await touch('touchMove', [q, [p[0], p[1] + i * 8]]);
			}
			await touch('touchEnd', []);
			await settle();
		}
		h.check(Math.abs((await reach(page)) - before) > 0.2, `${name}: switched on, two fingers zoom (${before.toFixed(2)} -> ${(await reach(page)).toFixed(2)} m)`);
		await page.evaluate(() => {
			window.__tp.test.v1.brushTouch.brushPinchZoom.set(false);
			window.__tp.test.v1.terrainSculpt.exitSculpt();
		});
		await drop(terrain);

		// ---- mesh sculpt, then painting on the same kind of model
		const ball = await make('/create Sphere 0.8 24 16');
		await look([0, 1.5, 5], [0, 0.4, 0]);
		await page.evaluate((u) => {
			const s = window.__tp.test.v1.terrainSculpt;
			s.enterSculpt(u);
			s.sculptOp.set('raise');
			s.sculptRadius.set(0.4);
			s.sculptStrength.set(0.5);
		}, ball);
		await page.waitForTimeout(500);
		await rows('mesh sculpt', ball);
		await page.evaluate(() => window.__tp.test.v1.terrainSculpt.exitSculpt());
		await page.evaluate((u) => {
			const s = window.__tp.test.v1;
			s.objectActions.selectObject(u);
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			window.__detach = s.meshPaint.attachViewportPainting({ target: () => g.getObjectByProperty('uuid', u), slot: () => 0 });
		}, ball);
		await look([0, 1.5, 5], [0, 0.4, 0]);
		await page.waitForTimeout(500);
		await rows('paint on the model', ball, { paints: false });
		await page.evaluate(() => window.__detach());

		// ---- freehand draw: nothing is beside it, so only the second finger
		await page.evaluate(() => {
			window.__tp.test.v1.objectActions.deselectObject(); // its gizmo would take the finger
			const s = window.__tp.test.v1.drawMode;
			s.drawTool.set('freehand');
			s.drawMode.set(true);
		});
		await look([0, 1.5, 5], [0, 0.4, 0]);
		await page.waitForTimeout(400);
		await rows('freehand draw', ball, { beside: false, paints: false });
		await page.evaluate(() => window.__tp.test.v1.drawMode.drawMode.set(false));
		await A.ctx.close();
	}
	await h.finish(browser);
});
