// puck-axes-2 (owner report 2 Dec 2026 on 1.90.0, N6 unfolded): the puck gizmo's owner bugs, red first.
//  B1 with Gizmo style = puck, the all-in-one handles (arrows, arcs, plane squares) never draw over the puck:
//     not after a tap on the disc, not after Play and Stop, not with a chip lock on
//  B3 the puck's lift arrow follows the chip lock: Z picked = the arrow along Z, in Z's colour (blue)
// Viewport: HONOR unfolded emulation 770x850 (hasTouch, coarse, real CDP touch). A real-touch row is the int's.
// Run: APP_URL=https://theprototype.app:<port>/ node tests/e2e/puck-axes-2.test.cjs
const h = require('./helpers.cjs');

const VP = { width: 770, height: 850 };
const AXIS_COLOUR = { X: 0xf0625a, Y: 0x74c655, Z: 0x5b97f5 };

/** the visible handles that are NOT the puck's own (the all-in-one set) @param {any} page */
const extras = (page) =>
	page.evaluate(async () => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		if (!tc?._face) return { style: null, extra: [] };
		tc.getHelper().updateMatrixWorld(true);
		// what the face WILL draw (its own shown() rule), not the last drawn flags: on 1.90 a disc tap set the hidden
		// all-in-one mode without a redraw, so the set appeared only at the next redraw (a chip pick, an orbit)
		const face = tc._face;
		const extra = face.handles.filter((x) => !['disc', 'lift', 'ring', 'knob'].includes(x.kind) && face.shown(x, tc)).map((x) => x.kind + ':' + x.axis);
		return { style: face.style, visible: tc.visible, expanded: !!face.expanded, extra };
	});
/** the lift arrow as drawn: its world direction and colour @param {any} page */
const liftDrawn = (page) =>
	page.evaluate(() => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		const h = tc?._face?.handles?.find((x) => x.kind === 'lift');
		if (!h) return null;
		tc.getHelper().updateMatrixWorld(true);
		const d = h.dir.clone().transformDirection(h.obj.matrixWorld);
		return { dir: d.toArray().map((n) => +n.toFixed(3)), colour: h.meshes[0].material.color.getHex(), visible: h.obj.visible && !h.hidden };
	});
/** a pixel the puck's own pick names as the disc @param {any} page */
const discAt = (page) =>
	page.evaluate(async () => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		const faces = await window.__tp.test.v1.gizmoFaces;
		const d = faces.handlePoint(tc, 'disc');
		if (!d) return null;
		const r = tc.domElement.getBoundingClientRect();
		const p = tc.worldPosition.clone().project(tc.camera);
		const c = { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
		const R = Math.max(8, Math.hypot(d.x - c.x, d.y - c.y) * 2);
		for (const f of [0.6, 0.45, 0.75, 0.3, 0.9])
			for (let i = 0; i < 16; i++) {
				const a = (i / 16) * Math.PI * 2;
				const x = Math.round(c.x + Math.cos(a) * R * f), y = Math.round(c.y + Math.sin(a) * R * f * 0.6);
				if (String(faces.pickAt(tc, x, y)).startsWith('disc')) return { x, y };
			}
		return null;
	});
/** @param {any} page */
const chipBoxes = (page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('#gizmo-axis-chips [data-axis]')].map((b) => {
			const r = b.getBoundingClientRect();
			return { axis: b.dataset.axis, x: r.left + r.width / 2, y: r.top + r.height / 2 };
		})
	);
const lockOf = (page) =>
	page.evaluate(async () => {
		let lock;
		(await window.__tp.test.v1.gizmoOrientation).gizmoAxisLock.subscribe((v) => (lock = v))();
		return lock ?? null;
	});

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'unfolded', { context: { viewport: VP, hasTouch: true, isMobile: true, userAgent: h.N6_UA } });
	const page = A.page;
	const cdp = await page.context().newCDPSession(page);
	const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y), id: 1 }] });
	const tap = async (p) => {
		await touch('touchStart', p.x, p.y);
		await page.waitForTimeout(60);
		await touch('touchEnd');
		await page.waitForTimeout(400);
	};
	const pick = async (axis, want) => {
		for (let tries = 0; tries < 3; tries++) {
			let all = await chipBoxes(page);
			for (let i = 0; i < 20; i++) {
				await page.waitForTimeout(200);
				const again = await chipBoxes(page);
				const still = again.length === all.length && again.every((b, k) => Math.abs(b.x - all[k].x) < 1 && Math.abs(b.y - all[k].y) < 1);
				all = again;
				if (still && all.length) break;
			}
			const c = all.find((x) => x.axis === axis);
			if (c) await tap(c);
			if ((await lockOf(page)) === want) return true;
		}
		return false;
	};
	const L = '2.unfolded';

	await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await page.waitForTimeout(1500);
	const boxId = await page.evaluate(async () => {
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		return (g.children.find((o) => o.name === 'Box') ?? g.children[0])?.uuid ?? null;
	});
	await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('C'));
	await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), boxId);
	await page.waitForSelector('#gizmo-axis-chips', { timeout: 15000 }).catch(() => {});
	await page.waitForTimeout(800);
	let e = await extras(page);
	h.check(!!boxId && e.style === 'C' && e.extra.length === 0, `${L}.0 premise: the puck on a box, only its own handles (${JSON.stringify(e)})`);

	// B1 a tap on the disc must not draw the all-in-one set over the puck
	const d = await discAt(page);
	if (d) await tap(d);
	e = await extras(page);
	h.check(!!d && e.extra.length === 0, `${L}.1 B1 a tap on the disc: no all-in-one handles over the puck (${JSON.stringify({ d, extra: e.extra })})`);
	if (e.extra.length) {
		await tap(d); // put it back for the rows below
		await page.waitForTimeout(300);
	}

	// B1 with a chip lock on (the owner's picture: Y lit), a tap on the disc again
	await pick('Y', 'Y');
	const d2 = await discAt(page);
	if (d2) await tap(d2);
	e = await extras(page);
	h.check(!!d2 && (await lockOf(page)) === 'Y' && e.extra.length === 0, `${L}.2 B1 Y lit, a tap on the disc: still the puck alone (${JSON.stringify({ d2, extra: e.extra })})`);
	if (e.extra.length && d2) await tap(d2);

	// B1 after Play and Stop (the reseat) the puck comes back alone
	const played = await page.locator('#play-button').tap({ timeout: 8000 }).then(() => true, () => false);
	await page.waitForTimeout(2500);
	const back = await h.leavePlay(page);
	await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), boxId);
	await page.waitForTimeout(1500);
	e = await extras(page);
	h.check(played && back && e.style === 'C' && e.extra.length === 0, `${L}.3 B1 after Play and Stop: the puck alone (${JSON.stringify({ played, back, ...e })})`);

	// B3 the lift arrow follows the lock: Z picked = along Z, blue
	await page.waitForSelector('#gizmo-axis-chips', { timeout: 8000 }).catch(() => {});
	await pick('Z', 'Z');
	await page.waitForTimeout(300);
	const lz = await liftDrawn(page);
	h.check(!!lz && lz.visible && Math.abs(lz.dir[2]) > 0.999 && lz.colour === AXIS_COLOUR.Z, `${L}.4 B3 Z lit: the lift arrow points along Z in Z's colour (${JSON.stringify(lz)}; blue = ${AXIS_COLOUR.Z})`);
	await pick('X', 'X');
	await page.waitForTimeout(300);
	const lx = await liftDrawn(page);
	h.check(!!lx && lx.visible && Math.abs(lx.dir[0]) > 0.999 && lx.colour === AXIS_COLOUR.X, `${L}.5 B3 X lit: the lift arrow points along X in X's colour (${JSON.stringify(lx)})`);
	await pick('X', null);
	await page.waitForTimeout(300);
	const l0 = await liftDrawn(page);
	h.check(!!l0 && Math.abs(l0.dir[1]) > 0.999 && l0.colour === AXIS_COLOUR.Y, `${L}.6 no lock: today's arrow, up and green (${JSON.stringify(l0)})`);

	await page.context().close();
	await h.finish(browser);
});
