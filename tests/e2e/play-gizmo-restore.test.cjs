// 1.89.1 owner row 1: THE GIZMO AFTER PLAY. Reported on 1.88.1: "when click play and then close ... I see
// gizmo at center of scene and it just like a dummy I cannot move ... it should restore gizmo to what
// previously were selected". The transform gizmo is unmounted for Play and mounted again afterwards; the
// new one sat on its own empty group at the origin with no object under it. The rule this suite holds:
//   - leaving Play (Esc, the tool's stop, the touch X) puts the selection from before Play back with the
//     gizmo ON it, usable at once (a real drag of its arrow moves the object);
//   - nothing selected before Play = no gizmo at all (never a dead one at the origin);
//   - an object Play moved carries the gizmo where it stands now; one deleted in Play leaves no gizmo.
// Desktop (mouse) and a phone (touch).
const h = require('./helpers.cjs');

const state = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const controls = get(s.TControls);
		const helper = controls?.getHelper?.() ?? null;
		const group = get(s.objectsGroup);
		const o = controls?.object ?? null;
		// "a gizmo shows": its helper is in the scene and nothing up its chain is hidden
		let shown = !!helper && !!helper.parent;
		for (let n = helper; n && shown; n = n.parent) if (n.visible === false) shown = false;
		const v = new s.THREE.Vector3();
		return {
			locked: get(s.isLocked),
			selected: get(s.selectedObjects),
			mounted: !!controls,
			shown,
			attached: o ? o.uuid : null,
			kind: o ? (o.userData?.isMultiPivot ? 'pivot' : 'object') : null,
			mode: controls?.mode ?? null,
			onSceneObject: !!o && !!group?.getObjectByProperty('uuid', o.uuid),
			at: o ? o.getWorldPosition(v).toArray().map((n) => +n.toFixed(3)) : null
		};
	});

/** screen point on the gizmo's +X translate arrow (the real picker mesh) */
const arrowPoint = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		const get = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const controls = get(s.TControls);
		const cam = get(s.globalCamera);
		const helper = controls?.getHelper?.();
		if (!helper || !cam) return null;
		let pick = null;
		helper.traverse((n) => { if (!pick && n.isMesh && n.name === 'X') pick = n; });
		if (!pick) return null;
		const v = new s.THREE.Vector3();
		pick.getWorldPosition(v);
		v.project(cam);
		const r = document.querySelector('canvas[data-engine]')?.getBoundingClientRect() ?? { left: 0, top: 0, width: innerWidth, height: innerHeight };
		return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
	});

const posOf = (page, uuid) =>
	page.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		return g.getObjectByProperty('uuid', u)?.position.toArray() ?? null;
	}, uuid);

const waitLocked = async (page, want) => {
	for (let i = 0; i < 60; i++) {
		const v = await page.evaluate(() => { let v; window.__tp.test.v1.isLocked.subscribe((x) => (v = x))(); return v; });
		if (want === true ? v === true : v !== true) return true;
		await page.waitForTimeout(100);
	}
	return false;
};

const makeBox = async (page, at) => {
	const uuid = await page.evaluate(async (at) => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		await new Promise((r) => setTimeout(r, 400));
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const box = g.children.at(-1);
		box.position.set(...at);
		box.updateMatrixWorld(true);
		s.objectsGroup.update((v) => v);
		return box.uuid;
	}, at);
	await page.waitForTimeout(300);
	return uuid;
};
const select = async (page, uuids) => {
	await page.evaluate((u) => window.__tp.test.v1.objectActions.applySelectionSet(u), uuids);
	await page.waitForTimeout(500);
};
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * one device's rows
 * @param {string} tag @param {any} page
 * @param {{enter: () => Promise<void>, exits: Record<string, () => Promise<void>>, drag: (p: number[]) => Promise<void>}} dev
 */
async function rows(tag, page, dev) {
	const box = await makeBox(page, [2, 0.5, -1]);
	const other = await makeBox(page, [-2, 0.5, -1]);

	await select(page, [box]);
	let s = await state(page);
	h.check(s.shown && s.attached === box, `${tag}: premise, the gizmo sits on the selected box (${JSON.stringify(s)})`);

	// ---- 1. each way out puts the selection and its gizmo back, and the gizmo works ----
	for (const [name, exit] of Object.entries(dev.exits)) {
		await select(page, [box]);
		await dev.enter();
		h.check(await waitLocked(page, true), `${tag} ${name}: Play starts`);
		await page.waitForTimeout(500);
		s = await state(page);
		h.check(!s.shown, `${tag} ${name}: no gizmo while playing (mounted ${s.mounted}, shown ${s.shown})`);
		await exit();
		h.check(await waitLocked(page, false), `${tag} ${name}: Play ends`);
		await page.waitForTimeout(900);
		s = await state(page);
		h.check(s.selected.length === 1 && s.selected[0] === box, `${tag} ${name}: the selection from before Play is back (${JSON.stringify(s.selected)})`);
		const where = await posOf(page, box);
		h.check(s.shown && s.attached === box && dist(s.at, where) < 0.01, `${tag} ${name}: the gizmo sits on that object (${JSON.stringify(s)})`);
		const point = await arrowPoint(page);
		h.check(!!point, `${tag} ${name}: the gizmo's arrow is on screen (${JSON.stringify(point)})`);
		if (point) {
			await dev.drag(point);
			const after = await posOf(page, box);
			h.check(Math.abs(after[0] - where[0]) > 0.05, `${tag} ${name}: a drag of the arrow moves the object at once (x ${where[0].toFixed(2)} -> ${after[0].toFixed(2)})`);
		}
	}

	// ---- 1b. a set comes back with its pivot, and the tool in force with it ----
	await select(page, [box, other]);
	await page.evaluate(() => window.__tp.test.v1.objectActions.setTransformMode('rotate'));
	await page.waitForTimeout(300);
	s = await state(page);
	h.check(s.shown && s.kind === 'pivot' && s.mode === 'rotate', `${tag} set: premise, two selected, the pivot carries a Rotate gizmo (${s.kind}, ${s.mode})`);
	await dev.enter();
	h.check(await waitLocked(page, true), `${tag} set: Play starts`);
	await page.waitForTimeout(400);
	await Object.values(dev.exits)[0]();
	h.check(await waitLocked(page, false), `${tag} set: Play ends`);
	await page.waitForTimeout(900);
	s = await state(page);
	h.check(s.selected.length === 2 && s.selected.includes(box) && s.selected.includes(other), `${tag} set: both are selected again (${JSON.stringify(s.selected)})`);
	h.check(s.shown && s.kind === 'pivot' && s.mode === 'rotate', `${tag} set: the pivot gizmo is back, still on Rotate (shown ${s.shown}, ${s.kind}, ${s.mode}, at ${JSON.stringify(s.at)})`);
	await page.evaluate(() => window.__tp.test.v1.objectActions.setTransformMode('translate'));
	await page.waitForTimeout(200);

	// ---- 2. nothing selected before Play = no gizmo at all afterwards ----
	await select(page, []);
	s = await state(page);
	h.check(!s.shown && s.selected.length === 0, `${tag}: premise, nothing selected and no gizmo (${JSON.stringify(s)})`);
	await dev.enter();
	h.check(await waitLocked(page, true), `${tag} empty: Play starts`);
	await page.waitForTimeout(400);
	await Object.values(dev.exits)[0]();
	h.check(await waitLocked(page, false), `${tag} empty: Play ends`);
	await page.waitForTimeout(900);
	s = await state(page);
	h.check(s.selected.length === 0, `${tag} empty: still nothing selected (${JSON.stringify(s.selected)})`);
	h.check(!s.shown, `${tag} empty: no gizmo shows, not even at the origin (shown ${s.shown}, attached ${s.attached}, on a scene object ${s.onSceneObject}, at ${JSON.stringify(s.at)})`);

	// ---- 2b. the same both ways for every "Play starts from" (1.90 play-start-choice: an ordinary Play is a round
	// with a snapshot of the editor; the snapshot took a leftover primary object for "the selection" when nothing
	// was selected, and Stop selected it: 190-int, red on the union, green on v1.89.2) ----
	const prefWas = await page.evaluate(() => { let v; window.__tp.test.v1.playStart.playStartFrom.subscribe((x) => (v = x))(); return v; });
	for (const from of ['here', 'look', 'start']) {
		await page.evaluate((f) => window.__tp.test.v1.playStart.setPlayStartFrom(f), from);
		await select(page, [box, other]); // leaves a primary behind...
		await select(page, []); // ...with nothing selected
		await dev.enter();
		h.check(await waitLocked(page, true), `${tag} from ${from}, nothing selected: Play starts`);
		await page.waitForTimeout(400);
		await Object.values(dev.exits)[0]();
		h.check(await waitLocked(page, false), `${tag} from ${from}, nothing selected: Play ends`);
		await page.waitForTimeout(900);
		s = await state(page);
		h.check(s.selected.length === 0 && !s.shown, `${tag} from ${from}: nothing selected stays nothing, no gizmo (${JSON.stringify(s.selected)}, shown ${s.shown})`);
		await select(page, [box]);
		await dev.enter();
		h.check(await waitLocked(page, true), `${tag} from ${from}, one selected: Play starts`);
		await page.waitForTimeout(400);
		await Object.values(dev.exits)[0]();
		h.check(await waitLocked(page, false), `${tag} from ${from}, one selected: Play ends`);
		await page.waitForTimeout(900);
		s = await state(page);
		h.check(s.selected.length === 1 && s.selected[0] === box && s.shown && s.attached === box, `${tag} from ${from}: the selected object stays selected with its gizmo (${JSON.stringify(s.selected)}, attached ${s.attached})`);
	}
	await page.evaluate((f) => window.__tp.test.v1.playStart.setPlayStartFrom(f), prefWas);

	// ---- 3. Play moved the selected object: the gizmo is where the object stands now ----
	await select(page, [other]);
	await dev.enter();
	h.check(await waitLocked(page, true), `${tag} moved: Play starts`);
	await page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', u);
		o.position.set(-3, 0.5, 1.5);
		o.updateMatrixWorld(true);
	}, other);
	await page.waitForTimeout(300);
	await Object.values(dev.exits)[0]();
	h.check(await waitLocked(page, false), `${tag} moved: Play ends`);
	await page.waitForTimeout(900);
	s = await state(page);
	const now = await posOf(page, other);
	h.check(s.shown && s.attached === other && dist(s.at, now) < 0.01, `${tag} moved: the gizmo is on the object where it stands now (${JSON.stringify(s.at)} vs ${JSON.stringify(now)})`);

	// ---- 4. Play deleted the selected object: no stale gizmo, no stale selection ----
	await select(page, [other]);
	await dev.enter();
	h.check(await waitLocked(page, true), `${tag} deleted: Play starts`);
	await page.evaluate((u) => window.__tp.test.v1.objectActions.deleteObjectsByUuid([u]), other);
	await page.waitForTimeout(300);
	await Object.values(dev.exits)[0]();
	h.check(await waitLocked(page, false), `${tag} deleted: Play ends`);
	await page.waitForTimeout(900);
	s = await state(page);
	h.check(!s.selected.includes(other), `${tag} deleted: the deleted object is not selected (${JSON.stringify(s.selected)})`);
	h.check(!s.shown, `${tag} deleted: no gizmo is left behind (shown ${s.shown}, attached ${s.attached}, at ${JSON.stringify(s.at)})`);
}

h.run(async () => {
	const browser = await h.launch();

	// ---------------- desktop: mouse ----------------
	const A = await h.setupPage(browser, 'desk', { context: { viewport: { width: 1280, height: 800 } } });
	const P = A.page;
	await rows('desktop', P, {
		enter: () => P.locator('#play-button').click(),
		exits: {
			Esc: () => P.keyboard.press('Escape'),
			stop: () => P.evaluate(() => window.__tp.test.v1.playMode.exitPlay())
		},
		drag: async (p) => {
			await P.mouse.move(p[0], p[1]);
			await P.mouse.down();
			await P.mouse.move(p[0] + 80, p[1] + 5, { steps: 10 });
			await P.mouse.up();
			await P.waitForTimeout(400);
		}
	});
	await h.closePeer(A);

	// ---------------- a phone: touch ----------------
	const B = await h.setupPage(browser, 'phone', {
		context: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3, userAgent: h.N6_UA }
	});
	const Q = B.page;
	const cdp = await Q.context().newCDPSession(Q);
	const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
	await rows('phone', Q, {
		enter: () => Q.locator('#ps-bar [data-bar-item="play"]').click(),
		exits: {
			X: () => Q.locator('button[aria-label="Exit play"]').first().click()
		},
		drag: async (p) => {
			await touch('touchStart', p[0], p[1]);
			// the FIRST move goes 12 px: under 10 px the app reads the touch as a tap (claude:9, 1891-int), and a
			// loaded slot can drop the later moves, so the drag must be a drag from its first step
			for (let i = 1; i <= 9; i++) {
				await touch('touchMove', p[0] + 12 + (i - 1) * 6, p[1] + i * 0.4);
				await Q.waitForTimeout(30);
			}
			await touch('touchEnd');
			await Q.waitForTimeout(400);
		}
	});

	await h.finish(browser);
});
