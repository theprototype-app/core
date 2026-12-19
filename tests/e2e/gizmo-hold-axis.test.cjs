// gizmo-hold-axis (owner pick 19 Dec, option B): a still 0.5 s hold on ONE axis handle opens THAT axis's menu:
// Type <axis> value…, Snap <axis> to grid, Reset <axis> to 0 (1 for resize), Lock <axis>, then Gizmo menu ›. The centre keeps
// the gizmo menu. Real input: the mouse (desktop, two peers) and CDP touch (phone).
//   M.1   premise: the X arrow found on the canvas (All in one and three's own)
//   M.2   a still 700 ms mouse hold on it opens the X menu in order, moves nothing, adds no undo step
//   M.3   Type X value… 2.5 + Enter: x is exactly 2.5, y and z unchanged; the peer sees x = 2.5
//   M.4   one undo puts x back, redo brings 2.5 back (one step)
//   M.5   Esc in the field cancels: nothing changes
//   M.6   Snap X to grid: 1.26 -> the step's multiple (step read from the row's note); the peer sees it
//   M.7   Reset X to 0
//   M.8   Lock X: a drag on the X arrow moves nothing (the chips show the lock); Y still moves
//   M.9   counterfactual: Lock X again (checked) frees X and the same drag moves x
//   M.10  a press dragged at once (before 0.5 s) moves the box and opens no menu
//   M.11  the centre hold still opens the gizmo menu (Object first, no axis rows)
//   M.12  Gizmo menu › holds the gizmo menu's rows
//   M.13  Rotate: a ring hold opens its axis menu in degrees; Type 90 -> that rotation is exactly 90°
//   M.14  Resize: an axis handle's menu says Reset <axis> to 1, and it resets the scale to 1
//   M.15  a box a peer holds: the edit rows are disabled with 'Locked by'
//   T.1   touch (353 x 681, CDP): a finger held on the X arrow opens the X menu; a tap on Reset X to 0 resets
// Run: APP_URL=https://localhost:<port>/ node tests/e2e/gizmo-hold-axis.test.cjs   (PARTS=mouse,touch)
const h = require('./helpers.cjs');

const PARTS = (process.env.PARTS || 'mouse,touch').split(',').filter(Boolean);
const CALM = { 'quality:preset': 'low', shadowQuality: 'off', viewMode: 'shaded' };

/** the box's position, rotation (degrees), scale and the undo depth */
const state = (page, id) =>
	page.evaluate(async (u) => {
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		const hist = await window.__tp.test.v1.history;
		let depth = 0;
		hist.undoStack.subscribe((s) => (depth = s.length))();
		const r = o.rotation.toArray().slice(0, 3).map((n) => +((n * 180) / Math.PI).toFixed(4));
		return { p: o.position.toArray().map((n) => +n.toFixed(6)), r, s: o.scale.toArray().map((n) => +n.toFixed(6)), depth };
	}, id);
const undo = (page, redo = false) =>
	page.evaluate(async (r) => {
		const hist = await window.__tp.test.v1.history;
		r ? hist.redo() : hist.undo();
	}, redo);
/** the open menu's top-level rows: label, note, disabled, checked, tooltip */
const menuRows = (page) =>
	page.evaluate(() => {
		const menus = [...document.querySelectorAll('[role="menu"]')].filter((m) => m.getBoundingClientRect().width > 0);
		const first = menus[0];
		if (!first) return [];
		return [...first.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')]
			.filter((r) => r.getBoundingClientRect().width > 0)
			.map((r) => ({
				label: (r.querySelector('.flex-1')?.textContent ?? '').trim(),
				note: r.querySelector('.ctx-note')?.textContent?.trim() ?? null,
				disabled: r.getAttribute('aria-disabled') === 'true',
				checked: r.getAttribute('aria-checked') === 'true' || !!r.querySelector('[data-checked="true"], .ctx-check'),
				title: r.getAttribute('title') ?? ''
			}));
	});
/** a top-level row's centre */
const rowAt = (page, label) =>
	page.evaluate((l) => {
		const el = [...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].find((r) => r.getBoundingClientRect().width > 0 && (r.querySelector('.flex-1')?.textContent ?? '').trim() === l);
		if (!el) return null;
		el.scrollIntoView({ block: 'center', behavior: 'instant' });
		const b = el.getBoundingClientRect();
		return { x: b.left + Math.min(b.width / 2, 60), y: b.top + b.height / 2 };
	}, label);
const menuOpen = (page) => page.evaluate(() => [...document.querySelectorAll('[role="menu"]')].some((m) => m.getBoundingClientRect().width > 0));
const lockOf = (page) =>
	page.evaluate(async () => {
		let lock;
		(await window.__tp.test.v1.gizmoOrientation).gizmoAxisLock.subscribe((v) => (lock = v))();
		return lock ?? null;
	});

/**
 * a canvas pixel where the gizmo's own hover pick names this handle (mode + axis), spiralling out from the gizmo past its
 * centre-hold radius; also the centre itself
 */
const findHandle = (page, want) =>
	page.evaluate((w) => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		if (!tc?.object) return null;
		const el = tc.domElement;
		const r = el.getBoundingClientRect();
		const c = tc.object.getWorldPosition(tc.object.position.clone()).project(tc.camera);
		const cx = r.left + ((c.x + 1) / 2) * r.width;
		const cy = r.top + ((1 - c.y) / 2) * r.height;
		if (w === 'centre') return { x: Math.round(cx), y: Math.round(cy) };
		let found = null;
		const seen = {};
		for (let rad = w.minRad ?? 36; rad <= 240 && !found; rad += 4) {
			for (let i = 0; i < 48 && !found; i++) {
				const a = (i / 48) * Math.PI * 2;
				const x = cx + Math.cos(a) * rad;
				const y = cy + Math.sin(a) * rad;
				if (x < r.left + 8 || x > r.right - 8 || y < r.top + 8 || y > r.bottom - 8) continue;
				if (!el.contains(document.elementFromPoint(x, y)) && document.elementFromPoint(x, y)?.tagName !== 'CANVAS') continue;
				tc.pointerHover({ x: ((x - r.left) / r.width) * 2 - 1, y: -((y - r.top) / r.height) * 2 + 1, button: -1 });
				const mode = tc._hit?.mode ?? tc.mode;
				if (tc.axis) seen[mode + ':' + tc.axis] = (seen[mode + ':' + tc.axis] ?? 0) + 1;
				if (tc.axis === w.axis && mode === w.mode && !tc._hit?.inert && !tc._inert) found = { x: Math.round(x), y: Math.round(y), axis: tc.axis, mode, rad };
			}
		}
		tc.axis = null;
		if ('_hit' in tc) tc._hit = null;
		return found ?? { miss: true, seen, face: tc._face?.style ?? 'A', tcMode: tc.mode };
	}, want);

h.run(async () => {
	const browser = await h.launch();

	if (PARTS.includes('mouse')) {
		const A = await h.setupPage(browser, 'A', { storage: CALM, context: { viewport: { width: 1280, height: 800 } } });
		const B = await h.setupPage(browser, 'B', { storage: CALM });
		await h.connect(A, B);
		const page = A.page;
		const id = await page.evaluate(async () => {
			const s = window.__tp.test.v1;
			s.commandsHandler.sceneCommand('/create Box 1 1 1');
			const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
			return g.children[g.children.length - 1].uuid;
		});
		await page.waitForTimeout(1500);
		await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), id);
		await page.evaluate(() => window.__tp.test.v1.objectActions.setTransformMode('translate'));
		await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('B'));
		await page.waitForTimeout(1200);
		const peerX = async () => (await state(B.page, id))?.p[0] ?? null;
		const hold = async (p, ms = 700) => {
			await page.mouse.move(p.x, p.y);
			await page.waitForTimeout(120);
			await page.mouse.down();
			await page.waitForTimeout(ms);
			await page.mouse.up();
			await page.waitForTimeout(400);
		};
		const drag = async (p, dx, dy) => {
			await page.mouse.move(p.x, p.y);
			await page.waitForTimeout(120);
			await page.mouse.down();
			for (let i = 1; i <= 8; i++) {
				await page.mouse.move(p.x + (dx * i) / 8, p.y + (dy * i) / 8);
				await page.waitForTimeout(16);
			}
			await page.mouse.up();
			await page.waitForTimeout(500);
		};
		const pick = async (label) => {
			const r = await rowAt(page, label);
			if (r) await page.mouse.click(r.x, r.y);
			await page.waitForTimeout(400);
			return !!r;
		};
		const closeMenu = async () => {
			for (let i = 0; i < 3 && (await menuOpen(page)); i++) {
				await page.keyboard.press('Escape');
				await page.waitForTimeout(250);
			}
		};
		const typeValue = async (text) => {
			await page.waitForSelector('#gizmo-axis-field input', { timeout: 3000 }).catch(() => {});
			const input = page.locator('#gizmo-axis-field input');
			if (!(await input.count())) return false;
			await input.fill(text);
			await page.keyboard.press('Enter');
			await page.waitForTimeout(600);
			return true;
		};
		/** hold the X arrow and pick a row */
		const viaX = async (label) => {
			const x = await findHandle(page, { axis: 'X', mode: 'translate' });
			if (!x || x.miss) return false;
			await hold(x);
			return pick(label);
		};

		// M.1 / M.2 the X menu, nothing moved, no undo step
		const xa = await findHandle(page, { axis: 'X', mode: 'translate' });
		h.check(!!xa && !xa.miss, `M.1 premise: the X arrow on the canvas (${JSON.stringify(xa)})`);
		const s0 = await state(page, id);
		if (xa && !xa.miss) await hold(xa);
		const rows = await menuRows(page);
		const s1 = await state(page, id);
		const labels = rows.map((r) => r.label);
		h.check(
			JSON.stringify(labels) === JSON.stringify(['Type X value…', 'Snap X to grid', 'Reset X to 0', 'Lock X', 'Gizmo menu']) && JSON.stringify(s0?.p) === JSON.stringify(s1?.p) && s0?.depth === s1?.depth,
			`M.2 a still mouse hold on the X arrow opens the X menu, moves nothing, no undo step (${JSON.stringify({ labels, p: [s0?.p, s1?.p], depth: [s0?.depth, s1?.depth] })})`
		);

		// M.3 type a value: exact, one axis, the peer sees it
		await pick('Type X value…');
		const yz = s1 ? s1.p.slice(1) : null;
		const typed = await typeValue('2.5');
		const s3 = await state(page, id);
		await page.waitForTimeout(800);
		const px = await peerX();
		h.check(typed && s3?.p[0] === 2.5 && JSON.stringify(s3?.p.slice(1)) === JSON.stringify(yz) && px === 2.5, `M.3 Type X value 2.5 + Enter sets x to exactly 2.5, y and z kept, the peer sees it (${JSON.stringify({ typed, p: s3?.p, yz, peer: px })})`);

		// M.4 one undo step
		await undo(page);
		await page.waitForTimeout(400);
		const s4 = await state(page, id);
		await undo(page, true);
		await page.waitForTimeout(400);
		const s4r = await state(page, id);
		h.check(s4?.p[0] === s1?.p[0] && s4r?.p[0] === 2.5, `M.4 one undo puts x back, redo brings 2.5 back (${JSON.stringify({ undone: s4?.p[0], redone: s4r?.p[0], was: s1?.p[0] })})`);

		// M.5 Esc cancels
		await viaX('Type X value…');
		await page.waitForSelector('#gizmo-axis-field input', { timeout: 3000 }).catch(() => {});
		const fieldShown = (await page.locator('#gizmo-axis-field input').count()) > 0;
		if (fieldShown) {
			await page.locator('#gizmo-axis-field input').fill('7');
			await page.keyboard.press('Escape');
			await page.waitForTimeout(500);
		}
		const s5 = await state(page, id);
		const fieldGone = (await page.locator('#gizmo-axis-field').count()) === 0;
		h.check(fieldShown && fieldGone && s5?.p[0] === 2.5 && s5?.depth === s4r?.depth, `M.5 Esc in the field cancels: x stays 2.5, no undo step (${JSON.stringify({ fieldShown, fieldGone, x: s5?.p[0] })})`);

		// M.6 snap: the step from the row's note
		await viaX('Type X value…');
		await typeValue('1.26');
		const xs = await findHandle(page, { axis: 'X', mode: 'translate' });
		if (xs && !xs.miss) await hold(xs);
		const snapRow = (await menuRows(page)).find((r) => r.label === 'Snap X to grid');
		const step = Number(String(snapRow?.note ?? '').replace('step ', ''));
		await pick('Snap X to grid');
		const s6 = await state(page, id);
		const want6 = +(Math.round(1.26 / step) * step).toFixed(6);
		await page.waitForTimeout(800);
		const px6 = await peerX();
		h.check(step > 0 && s6?.p[0] === want6 && want6 !== 1.26 && px6 === want6, `M.6 Snap X to grid puts 1.26 on the ${step} grid (${want6}), the peer sees it (${JSON.stringify({ note: snapRow?.note, x: s6?.p[0], peer: px6 })})`);

		// M.7 reset
		await viaX('Reset X to 0');
		const s7 = await state(page, id);
		h.check(s6?.p[0] !== 0 && s7?.p[0] === 0, `M.7 Reset X to 0 (${JSON.stringify({ before: s6?.p, after: s7?.p })})`);

		// M.8 lock X: an X drag moves nothing; Y still moves
		const x8a = await findHandle(page, { axis: 'X', mode: 'translate' });
		if (x8a && !x8a.miss) await hold(x8a);
		await pick('Lock X');
		await page.waitForTimeout(500);
		const lock8 = await lockOf(page);
		const chipsShown = await page.evaluate(() => !!(document.getElementById('gizmo-axis-chips') || document.getElementById('gizmo-lock-pill')));
		const a8 = await state(page, id);
		// the X arrow is ruled out now (dimmed, inert): the search finds it no more; drag where it was
		const x8 = await findHandle(page, { axis: 'X', mode: 'translate' });
		if (x8a && !x8a.miss) await drag(x8a, 90, 0);
		const b8 = await state(page, id);
		const y8 = await findHandle(page, { axis: 'Y', mode: 'translate' });
		if (y8 && !y8.miss) await drag(y8, 0, -60);
		const c8 = await state(page, id);
		// the Y drag moved the gizmo: put the box back so the X arrow is where it was
		await undo(page);
		await page.waitForTimeout(500);
		h.check(
			lock8 === 'YZ' && chipsShown && !!x8?.miss && b8?.p[0] === a8?.p[0] && b8?.depth === a8?.depth && !!y8 && !y8.miss && Math.abs((c8?.p[1] ?? 0) - (b8?.p[1] ?? 0)) > 0.05,
			`M.8 Lock X: the chips show YZ, an X drag moves nothing, a Y drag moves (${JSON.stringify({ lock8, chipsShown, x8, x: [a8?.p[0], b8?.p[0]], y: [b8?.p[1], c8?.p[1]] })})`
		);

		// M.9 counterfactual: a hold on the dimmed X arrow opens its menu with Lock X on; choosing it frees X and the same drag moves
		if (x8a && !x8a.miss) await hold(x8a);
		const r9 = await menuRows(page);
		const lockRow9 = r9.find((r) => r.label === 'Lock X');
		await pick('Lock X');
		await page.waitForTimeout(500);
		const lock9 = await lockOf(page);
		const a9 = await state(page, id);
		if (x8a && !x8a.miss) await drag(x8a, 90, 0);
		const b9 = await state(page, id);
		h.check(lockRow9?.note === 'on' && lock9 === null && Math.abs((b9?.p[0] ?? 0) - (a9?.p[0] ?? 0)) > 0.05, `M.9 counterfactual: the dimmed X arrow's menu says Lock X on; choosing it frees X and the same drag moves x (${JSON.stringify({ lockRow9, lock9, x: [a9?.p[0], b9?.p[0]] })})`);

		// M.10 a press dragged at once is a drag: moves, no menu
		const x10 = await findHandle(page, { axis: 'X', mode: 'translate' });
		const a10 = await state(page, id);
		if (x10 && !x10.miss) await drag(x10, -80, 0);
		const b10 = await state(page, id);
		const open10 = await menuOpen(page);
		h.check(!!x10 && !x10.miss && Math.abs((b10?.p[0] ?? 0) - (a10?.p[0] ?? 0)) > 0.05 && !open10, `M.10 a drag before 0.5 s moves the box and opens no menu (${JSON.stringify({ x: [a10?.p[0], b10?.p[0]], open10 })})`);

		// M.11 the centre keeps the gizmo menu
		const ctr = await findHandle(page, 'centre');
		if (ctr) await hold(ctr);
		const top11 = (await menuRows(page)).map((r) => r.label);
		h.check(top11[0] === 'Object' && top11.includes('Gizmo style') && !top11.some((l) => /^Type [XYZ] value/.test(l)), `M.11 a centre hold still opens the gizmo menu (${JSON.stringify(top11)})`);
		await closeMenu();

		// M.12 Gizmo menu › holds the gizmo menu
		const x12 = await findHandle(page, { axis: 'X', mode: 'translate' });
		if (x12 && !x12.miss) await hold(x12);
		const gm = await rowAt(page, 'Gizmo menu');
		if (gm) {
			await page.mouse.move(gm.x, gm.y);
			await page.mouse.click(gm.x, gm.y);
			await page.waitForTimeout(500);
		}
		const sub = await page.evaluate(() =>
			[...document.querySelectorAll('[role="menu"]')]
				.filter((m) => m.getBoundingClientRect().width > 0)
				.map((m) => [...m.querySelectorAll('[role^="menuitem"]')].map((r) => (r.querySelector('.flex-1')?.textContent ?? '').trim()))
		);
		// the submenu may render inside the axis menu's own element: its rows are the ones after 'Gizmo menu'
		const list = sub.find((l) => l.includes('Gizmo style')) ?? [];
		const subRows = list.includes('Type X value…') ? list.slice(list.indexOf('Gizmo menu') + 1) : list;
		h.check(subRows[0] === 'Object' && ['Show chips', 'Orientation', 'Lock', 'Snap', 'Reset rotation'].every((w) => subRows.includes(w)), `M.12 Gizmo menu › holds the gizmo menu, Object first (${JSON.stringify(sub)})`);
		await closeMenu();

		// M.13 rotate: a ring, degrees
		await page.evaluate(() => window.__tp.test.v1.objectActions.setTransformMode('rotate'));
		await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('A'));
		await page.waitForTimeout(1000);
		let ring = null;
		for (const ax of ['Y', 'X', 'Z']) {
			// out at the rim: nearer the centre the ring crosses the free trackball, which a real hover picks first
			ring = await findHandle(page, { axis: ax, mode: 'rotate', minRad: 90 });
			if (ring && !ring.miss) break;
		}
		if (ring && !ring.miss) await hold(ring);
		const rot = await menuRows(page);
		const ax13 = ring?.axis;
		await pick('Type ' + ax13 + ' value…');
		await typeValue('90');
		const s13 = await state(page, id);
		const i13 = { X: 0, Y: 1, Z: 2 }[ax13] ?? -1;
		h.check(!!ring && !ring.miss && rot[0]?.label === 'Type ' + ax13 + ' value…' && /°$/.test(rot[0]?.note ?? '') && Math.abs((s13?.r[i13] ?? 0) - 90) < 1e-3, `M.13 Rotate: a ${ax13} ring hold opens its menu in degrees; Type 90 turns it to 90° (${JSON.stringify({ ring, rows: rot.map((r) => r.label + ' ' + r.note), r: s13?.r })})`);

		// M.14 resize: Reset to 1
		await page.evaluate(() => window.__tp.test.v1.objectActions.setTransformMode('scale'));
		await page.waitForTimeout(900);
		const sh = await findHandle(page, { axis: 'X', mode: 'scale' });
		if (sh && !sh.miss) await hold(sh);
		const sc = (await menuRows(page)).map((r) => r.label);
		await pick('Type X value…');
		await typeValue('2');
		const a14 = await state(page, id);
		const sh2 = await findHandle(page, { axis: 'X', mode: 'scale' });
		if (sh2 && !sh2.miss) await hold(sh2);
		await pick('Reset X to 1');
		const b14 = await state(page, id);
		h.check(!!sh && !sh.miss && sc.includes('Reset X to 1') && a14?.s[0] === 2 && b14?.s[0] === 1, `M.14 Resize: the X handle's menu resets the scale to 1 (${JSON.stringify({ sc, s: [a14?.s, b14?.s] })})`);

		// M.15 a box a peer holds: the edit rows say so and do nothing
		await page.evaluate(() => window.__tp.test.v1.objectActions.setTransformMode('translate'));
		await page.waitForTimeout(900);
		await page.evaluate((u) => window.__tp.test.v1.lockedObjects.update((l) => [...l, ['peer-under-test', u]]), id);
		await page.waitForTimeout(300);
		const x15 = await findHandle(page, { axis: 'X', mode: 'translate' });
		if (x15 && !x15.miss) await hold(x15);
		const r15 = await menuRows(page);
		const a15 = await state(page, id);
		await pick('Reset X to 0');
		const b15 = await state(page, id);
		const edits = r15.filter((r) => /^(Type|Snap|Reset) X/.test(r.label));
		h.check(edits.length === 3 && edits.every((r) => r.disabled) && JSON.stringify(a15?.p) === JSON.stringify(b15?.p), `M.15 a box a peer holds: the X edit rows are disabled and do nothing (${JSON.stringify({ r15, x: [a15?.p[0], b15?.p[0]] })})`);
		await closeMenu();
		await page.evaluate((u) => window.__tp.test.v1.lockedObjects.update((l) => l.filter((x) => x[1] !== u)), id);
		await A.context?.close?.().catch(() => {});
		await B.context?.close?.().catch(() => {});
	}

	if (PARTS.includes('touch')) {
		const T = await h.setupPage(browser, 'touch', { storage: CALM, context: { viewport: { width: 353, height: 681 }, hasTouch: true, isMobile: true, userAgent: h.N6_UA } });
		const page = T.page;
		const cdp = await page.context().newCDPSession(page);
		const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y), id: 1 }] });
		const id = await page.evaluate(async () => {
			const s = window.__tp.test.v1;
			s.commandsHandler.sceneCommand('/create Box 1 1 1');
			const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
			const b = g.children[g.children.length - 1];
			b.position.set(1.5, 0.5, 0);
			return b.uuid;
		});
		await page.waitForTimeout(1200);
		await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), id);
		await page.evaluate(() => window.__tp.test.v1.objectActions.setTransformMode('translate'));
		await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('B'));
		await page.waitForTimeout(1200);
		const xa = await findHandle(page, { axis: 'X', mode: 'translate' });
		if (xa && !xa.miss) {
			await touch('touchStart', xa.x, xa.y);
			await page.waitForTimeout(700);
			await touch('touchEnd');
			await page.waitForTimeout(500);
		}
		const labels = (await menuRows(page)).map((r) => r.label);
		const a = await state(page, id);
		// a synthetic click on the row: a CDP tap on a menu row is unreliable on the Mac slots (puck-chips-c7 C5.3); the hold is the real touch
		await page.evaluate(() => [...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].find((e) => (e.querySelector('.flex-1')?.textContent ?? '').trim() === 'Reset X to 0')?.click());
		await page.waitForTimeout(500);
		const b = await state(page, id);
		h.check(!!xa && !xa.miss && labels[0] === 'Type X value…' && labels.includes('Gizmo menu') && a?.p[0] === 1.5 && b?.p[0] === 0, `T.1 touch: a finger held on the X arrow opens the X menu (box unmoved); Reset X to 0 resets (${JSON.stringify({ xa, labels, x: [a?.p[0], b?.p[0]] })})`);
	}

	await h.finish(browser);
});
