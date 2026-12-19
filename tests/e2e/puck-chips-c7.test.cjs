// puck-chips-c7 (1.92, owner report 2 Dec 2026 + claude:9 rulings 3 Dec): the chips under the gizmo and what a lock does.
//  C7  one compact pill (puck default), a fixed dock above the bottom bar on a coarse pointer: never over the bar,
//      Play or a toast; one tap to lock from the open row, two from the pill; the same place for every selection;
//      hidden while a drag runs, back at release
//  (a) on a coarse pointer the readout takes the dock: a Y drag of 4 m never puts the box under it (353 x 681)
//  C8 + (b) a handle the lock rules out is dimmed AND inert (All in one): a drag on it moves nothing, no undo step
//  r4 (4) the free centre is held to the lock too (All in one's touch knob; the separate tools' centre with a mouse)
//  r4 (3) with a mouse the readout sits UNDER the gizmo (above it near the window's foot), never at the top
//  C5  a hold (500 ms, still) on the gizmo's CENTRE opens the gizmo menu on every style; a hold on one axis handle further
//      out opens that axis's menu, not the gizmo menu (gizmo-hold-axis); the menu fits 353 x 681; Reset rotation is one undo step
//  C6  the chip's orientation menu and the gizmo menu's Orientation section are the same rows; notes in the UI font
// Run: APP_URL=https://theprototype.app:<port>/ node tests/e2e/puck-chips-c7.test.cjs   (PARTS=phone,fold,mouse,menu)
// the governor's 'Lowered … to keep it smooth' toasts sit at the foot and move the chips' line (by rule) while they stand:
// these rows test the line, not the governor, so the page starts on the Quality preset Low (nothing left to lower)
const CALM = { 'quality:preset': 'low', shadowQuality: 'off', viewMode: 'shaded' };
const h = require('./helpers.cjs');

const PARTS = (process.env.PARTS || 'phone,fold,mouse,menu').split(',').filter(Boolean);
const TOUCH_VP = { phone: { width: 353, height: 681 }, fold: { width: 770, height: 850 } };

const tcEval = (page, fn, arg) => page.evaluate(fn, arg);
/** the box's world position, scale and the undo depth */
const state = (page, id) =>
	page.evaluate(async (u) => {
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		const o = g.getObjectByProperty('uuid', u);
		const hist = await window.__tp.test.v1.history;
		let depth = 0;
		hist.undoStack.subscribe((s) => (depth = s.length))();
		return { p: o.position.toArray().map((n) => +n.toFixed(4)), s: o.scale.toArray().map((n) => +n.toFixed(4)), depth };
	}, id);
/** the box's bounding box on screen */
const boxOnScreen = (page, id) =>
	page.evaluate(async (u) => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		const o = g.getObjectByProperty('uuid', u);
		// an unturned 1 m box: its corners are the centre +- half its scale
		const c = o.getWorldPosition(o.position.clone());
		const half = o.scale.clone().multiplyScalar(0.5);
		const r = tc.domElement.getBoundingClientRect();
		let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
		for (let i = 0; i < 8; i++) {
			const v = c.clone().add(half.clone().multiply(o.position.clone().set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1))).project(tc.camera);
			const x = r.left + ((v.x + 1) / 2) * r.width, y = r.top + ((1 - v.y) / 2) * r.height;
			x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
		}
		return { left: x0, top: y0, right: x1, bottom: y1 };
	}, id);
const rectOf = (page, sel) =>
	page.evaluate((s) => {
		const el = document.querySelector(s);
		const r = el?.getBoundingClientRect();
		return r && r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
	}, sel);
/** a menu row by its label */
const rowRect0 = (page, label) =>
	page.evaluate((l) => {
		const el = [...document.querySelectorAll('[role="menuitem"]')].find((r) => (r.querySelector('.flex-1')?.textContent ?? '').trim() === l);
		const r = el?.getBoundingClientRect();
		return r && r.width > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, x: r.left + Math.min(r.width / 2, 60), y: r.top + r.height / 2 } : null;
	}, label);
// 2.0: the gizmo menu (Object, Drop to ground) is taller than a phone and scrolls: bring the row into view, let the scroll settle, measure
const rowRect = async (page, label) => {
	const r = await rowRect0(page, label);
	if (r && (r.top < 0 || r.bottom > 681)) {
		await page.evaluate((l) => [...document.querySelectorAll('[role="menuitem"]')].find((e) => (e.querySelector('.flex-1')?.textContent ?? '').trim() === l)?.scrollIntoView({ block: 'center', behavior: 'instant' }), label);
		await page.waitForTimeout(500);
		return rowRect0(page, label);
	}
	return r;
};
const hits = (a, b) => !!a && !!b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const lockOf = (page) =>
	page.evaluate(async () => {
		let lock;
		(await window.__tp.test.v1.gizmoOrientation).gizmoAxisLock.subscribe((v) => (lock = v))();
		return lock ?? null;
	});
const chipsState = (page) =>
	page.evaluate(() => ({
		pill: !!document.querySelector('#gizmo-chip-pill'),
		row: !!document.querySelector('#gizmo-axis-chips'),
		lockLabel: document.querySelector('#gizmo-lock-pill')?.getAttribute('aria-label') ?? null,
		mode: document.querySelector('#gizmo-chip-pill')?.getAttribute('data-chips') ?? null
	}));
const newBox = async (page, at) => {
	const id = await page.evaluate(async (p) => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create Box 1 1 1');
		const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
		const b = g.children[g.children.length - 1];
		b.position.set(p[0], p[1], p[2]);
		return b.uuid;
	}, at);
	await page.waitForTimeout(600);
	return id;
};
const select = async (page, id) => {
	await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), id);
	await page.waitForTimeout(900);
};
const setStyle = (page, style) => page.evaluate(async (v) => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set(v), style);
const setChips = (page, mode, style) => page.evaluate(async ([m, s]) => (await window.__tp.test.v1.gizmoPrefs).setGizmoChips(m, s), [mode, style]);
const buttonOf = (page, mode) =>
	page.evaluate((m) => {
		const id = { translate: '#ps-move', rotate: '#ps-rotate', scale: '#ps-scale' }[m];
		for (const el of [document.querySelector(id), ...document.querySelectorAll(`[data-tool="${m}"]`)]) {
			if (!el) continue;
			const r = el.getBoundingClientRect();
			if (r.width < 4 || r.height < 4) continue;
			const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			if (top && (top === el || el.contains(top))) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
		}
		return null;
	}, mode);
const fmt = (v) => '[' + v.map((n) => n.toFixed(3)).join(', ') + ']';

h.run(async () => {
	const browser = await h.launch();

	for (const part of PARTS.filter((p) => TOUCH_VP[p])) {
		const vp = TOUCH_VP[part];
		const L = `C7.${part}`;
		const A = await h.setupPage(browser, part, { storage: CALM, context: { viewport: vp, hasTouch: true, isMobile: true, userAgent: h.N6_UA } });
		const page = A.page;
		const cdp = await page.context().newCDPSession(page);
		const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y), id: 1 }] });
		let taps = 0;
		const tap = async (p) => {
			taps++;
			await touch('touchStart', p.x, p.y);
			await page.waitForTimeout(60);
			await touch('touchEnd');
			await page.waitForTimeout(450);
		};
		/** press, travel, sample mid-drag, let go @param {{x:number,y:number}} from
		 * @param {string} [waitLine] deps-2026-12 (#826): sample only once the drag has started, i.e. this selector is
		 * on the page (up to 3 s), never at a fixed moment after the press (the first sample was early on slow frames);
		 * `out.started` says whether it came */
		const drag = async (from, dx, dy, sample, waitLine) => {
			/** @type {any[] & {started?: boolean}} */
			const out = [];
			await touch('touchStart', from.x, from.y);
			await page.waitForTimeout(80);
			for (let i = 1; i <= 16; i++) {
				await touch('touchMove', from.x + (dx * i) / 16, from.y + (dy * i) / 16);
				await page.waitForTimeout(40);
				if (waitLine && i === 4) out.started = await page.waitForSelector(waitLine, { timeout: 3000 }).then(() => true, () => false);
				if (sample && i % 4 === 0) out.push(await sample());
			}
			await touch('touchEnd');
			await page.waitForTimeout(600);
			return out;
		};

		await setStyle(page, 'C');
		const box1 = await newBox(page, [0, 0.5, 0]);
		await select(page, box1);
		// C7.1 the puck's default: the compact pill, no row
		let cs = await chipsState(page);
		h.check(cs.pill && !cs.row && cs.mode === 'compact', `${L}.1 the puck shows one compact pill by default, no row (${JSON.stringify(cs)})`);
		// C7.2 the pill sits clear of the bar, Play and a toast
		const pill = await rectOf(page, '#gizmo-chip-pill');
		const chrome = await page.evaluate(() =>
			[...document.querySelectorAll('#touch-tools, #ps-strip, [data-tool], #play-button, .toast')]
				.map((n) => {
					const r = n.getBoundingClientRect();
					return { id: n.id || n.className.toString().slice(0, 20), left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width };
				})
				.filter((r) => r.w > 0)
		);
		const over = chrome.filter((r) => hits(pill, r)).map((r) => r.id);
		const inside = !!pill && pill.left >= 0 && pill.right <= vp.width && pill.top >= 0 && pill.bottom <= vp.height;
		h.check(!!pill && inside && over.length === 0, `${L}.2 the pill lies over no bar, Play or toast, inside the window (${JSON.stringify({ pill: pill && [pill.left, pill.top, pill.right, pill.bottom].map(Math.round), over })})`);
		// C7.3 two taps from the pill: unfold, pick Y; the pick folds it back and the pill names the lock
		taps = 0;
		const lp = await rectOf(page, '#gizmo-lock-pill');
		if (lp) await tap(lp);
		const unfolded = (await chipsState(page)).row;
		const yChip = await rectOf(page, '#gizmo-axis-chips [data-axis="Y"]');
		if (yChip) await tap(yChip);
		cs = await chipsState(page);
		const lock = await lockOf(page);
		h.check(unfolded && lock === 'Y' && taps === 2 && !cs.row && /Y/.test(cs.lockLabel ?? ''), `${L}.3 two taps from the pill lock Y; the row folds back, the pill names Y (${JSON.stringify({ unfolded, lock, taps, ...cs })})`);
		// C7.4 the pill's place does not move with the selection. A toast at the foot lifts the line while it stands
		// (C7.2, re-asked every 700 ms): the row compares places with no toast up
		const noToast = async () => {
			const gone = await page.waitForFunction(() => !document.querySelector('.tp-toast-text'), null, { timeout: 4000 }).then(() => true, () => false);
			if (!gone) console.log('DIAG C7.4 a toast stays up: ' + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.tp-toast-text')].map((t) => t.textContent?.trim().slice(0, 80) + ' @' + Math.round(t.getBoundingClientRect().top)))));
			await page.waitForTimeout(900);
		};
		// the line is found from the chrome alone (a governor toast at the foot lifts it while it stands): each place is
		// read with the line of that moment; 'same place for every selection' = on that line, whatever the selection
		const placeOf = async () => {
			const r = await rectOf(page, '#gizmo-chip-pill');
			if (!r) return null;
			const line = await page.evaluate(async (w) => (await window.__tp.test.v1.gizmoOrientation).chipDock(w, 44, null)?.y ?? null, Math.round(r.right - r.left));
			return { ...r, line };
		};
		await noToast();
		const pill1 = await placeOf();
		const box2 = await newBox(page, [2.2, 0.5, -1.5]);
		await select(page, box2);
		await noToast();
		const pill2 = await placeOf();
		await select(page, box1);
		await noToast();
		const pill3 = await placeOf();
		const gizmoOf = () =>
			page.evaluate(async () => {
				let at;
				(await window.__tp.test.v1.gizmoOrientation).gizmoChipAt.subscribe((v) => (at = v))();
				return at ?? null;
			});
		const g3 = await gizmoOf();
		// what lies under the screen's foot at mid width (the dock line depends on it: a toast there lifts it)
		const foot = await page.evaluate(() => {
			const out = [];
			for (let y = innerHeight - 220; y < innerHeight; y += 12) {
				const t = document.elementFromPoint(innerWidth / 2, y);
				out.push(y + ':' + (t ? t.tagName + (t.id ? '#' + t.id : '') + (t.className && typeof t.className === 'string' ? '.' + t.className.split(' ')[0] : '') : '-'));
			}
			return out.filter((v) => !/CANVAS/.test(v)).slice(0, 6);
		});
		// claude:9 ruling r5: a selection LOW on screen (its gizmo on the dock line): the pill keeps its height and slides
		// sideways; the gizmo is never covered
		const box3 = await newBox(page, [0, 0.5, 3.2]);
		await select(page, box3);
		await noToast();
		const toast = await page.evaluate(() => document.querySelector('.tp-toast-text')?.textContent?.trim().slice(0, 60) ?? null);
		const pill4 = await placeOf();
		const g4 = await gizmoOf();
		const dockDiag = await page.evaluate(async (g) => {
			const o = await window.__tp.test.v1.gizmoOrientation;
			const w = Math.round(document.querySelector('#gizmo-chip-pill')?.getBoundingClientRect().width ?? 0);
			const el = (x, y) => { const t = document.elementFromPoint(x, y); return t ? t.tagName + (t.id ? '#' + t.id : '') + (t.className && typeof t.className === 'string' ? '.' + t.className.split(' ')[0] : '') : null; };
			const d = g && o.chipDock(200, 44, g, { narrow: 44 });
			return { w, d, l: g && el(g.x - g.reach - 30, d?.y ?? 0), r: g && el(g.x + g.reach + 30, d?.y ?? 0) };
		}, g4);
		/** does the pill cross the gizmo's handles? */
		const covers = (r, g) => !!r && !!g && r.right > g.x - g.reach && r.left < g.x + g.reach && r.bottom > g.y - g.reach && r.top < g.y + g.reach;
		const sameY = (a, b) => !!a && !!b && a.line != null && Math.abs(a.y - a.line) < 2.5 && Math.abs(b.y - b.line) < 2.5 && (a.line !== b.line || Math.abs(a.y - b.y) < 1.5);
		const same = (a, b) => sameY(a, b) && Math.abs(a.x - b.x) < 1.5;
		const onLine = !!g4 && !!pill1 && g4.y + g4.reach > pill1.top && g4.y - g4.reach < pill1.bottom;
		h.check(sameY(pill1, pill2) && same(pill1, pill3) && sameY(pill1, pill4) && !covers(pill3, g3) && !covers(pill4, g4), `${L}.4 the pill keeps its height across selections (one low on screen) and never covers the gizmo (${JSON.stringify({ at: [pill1, pill2, pill3, pill4].map((r) => r && [Math.round(r.x), Math.round(r.y), r.line]), low: g4 && [g4.x, g4.y, g4.reach], onLine, toast, dockDiag, foot })})`);
		await select(page, box1);
		// C7.5 Always open: one tap locks from the row, and it stays open
		await setChips(page, 'open', 'C');
		await page.waitForTimeout(500);
		taps = 0;
		const zChip = await rectOf(page, '#gizmo-axis-chips [data-axis="Z"]');
		if (zChip) await tap(zChip);
		cs = await chipsState(page);
		h.check((await lockOf(page)) === 'Z' && taps === 1 && cs.row, `${L}.5 Always open: one tap locks Z, the row stays (${JSON.stringify({ taps, ...cs })})`);
		await setChips(page, 'compact', 'C');
		await page.waitForTimeout(400);
		const yAgain = await rectOf(page, '#gizmo-lock-pill');
		if (yAgain) await tap(yAgain);
		const yC = await rectOf(page, '#gizmo-axis-chips [data-axis="Y"]');
		if (yC) await tap(yC);
		// C7.6 + (a): a press-drag from Move with Y locked: no pill or row during it, the readout takes the dock and the
		// box never goes under it over a 4 m climb; the pill is back at release
		const before = await state(page, box1);
		const mv = await buttonOf(page, 'translate');
		const climb = part === 'phone' ? -330 : -420;
		const seen = mv
			? await drag(mv, 0, climb, async () => ({ line: await rectOf(page, '#modal-transform-line'), box: await boxOnScreen(page, box1), cs: await chipsState(page) }), '#modal-transform-line')
			: [];
		// the guard: a drag whose readout never came in 3 s fails rows 6 and 7 with that reason (never a vacuous pass)
		const started = /** @type {any} */ (seen).started === true;
		const after = await state(page, box1);
		const dy = after.p[1] - before.p[1];
		// the climb can carry the box off the screen (no gizmo there, no pill): undo it, then look for the pill
		await page.keyboard.press('ControlOrMeta+z');
		await page.waitForTimeout(300);
		const underLine = seen.filter((s) => hits(s.line, s.box)).length;
		const hidden = seen.length > 0 && seen.every((s) => !s.cs.pill && !s.cs.row);
		const atDock = seen.length > 0 && seen.every((s) => s.line && hits(s.line, { left: 0, right: vp.width, top: pill.top - 30, bottom: pill.bottom + 30 }));
		// the pill is re-seated on the next frames after the release (the gizmo's chip spot is re-measured per frame)
		let back = false;
		for (let i = 0; i < 20 && !back; i++) {
			back = (await chipsState(page)).pill;
			if (!back) await page.waitForTimeout(100);
		}
		const endBox = await boxOnScreen(page, box1);
		const noStart = started ? '' : '; the drag readout never appeared within 3 s';
		h.check(!!mv && started && hidden && back, `${L}.6 the pill stands down for the drag and comes back at release (${JSON.stringify({ started, hidden, back, n: seen.length, endBox: endBox && [Math.round(endBox.left), Math.round(endBox.top)] })}${noStart})`);
		h.check(!!mv && started && atDock, `${L}.7 (a) the readout takes the pill's dock for the drag (${JSON.stringify(seen.map((s) => s.line && Math.round(s.line.top)))} vs pill top ${Math.round(pill?.top ?? -1)}${noStart})`);
		h.check(!!mv && Math.abs(after.p[0] - before.p[0]) < 1e-3 && Math.abs(after.p[2] - before.p[2]) < 1e-3 && (part !== 'phone' || dy >= 3.5) && underLine === 0, `${L}.8 (a) a Y climb of ${dy.toFixed(2)} m never puts the box under the readout (${underLine} of ${seen.length} samples; d ${fmt(after.p.map((v, i) => v - before.p[i]))})`);

		if (part === 'fold') {
			// ---- All in one: C8 + (b), and r4 (4) the free knob held to the lock
			const L2 = 'C8.fold';
			await setStyle(page, 'B');
			await page.waitForTimeout(700);
			cs = await chipsState(page);
			h.check(!cs.pill && !cs.row && (await lockOf(page)) === null, `${L2}.0 All in one: no chips by default (DCC), the puck's lock cleared by the style change (${JSON.stringify(cs)})`);
			await setChips(page, 'compact', 'B');
			await page.waitForTimeout(500);
			const lp2 = await rectOf(page, '#gizmo-lock-pill');
			if (lp2) await tap(lp2);
			await page.waitForTimeout(150);
			const z2 = await rectOf(page, '#gizmo-axis-chips [data-axis="Z"]');
			if (z2) await tap(z2);
			await page.waitForTimeout(150);
			const tapDiag = { lp2: lp2 && [Math.round(lp2.left), Math.round(lp2.top)], z2: z2 && [Math.round(z2.left), Math.round(z2.top)], cs: await chipsState(page), lock: await lockOf(page), probe: await page.evaluate(async () => {
				const o = await window.__tp.test.v1.gizmoOrientation;
				const pr = await window.__tp.test.v1.gizmoPrefs;
				const read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
				let tc;
				window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
				return { at: read(o.gizmoChipAt), chips: read(pr.gizmoChips), style: read(pr.activeGizmoStyle), vis: tc?.visible, obj: !!tc?.object };
			}) };
			const dimmed = await page.evaluate(() => {
				let tc;
				window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
				tc._face.update?.(tc);
				// All in one carries a mouse set and a touch set: read the arrow that is drawn
				const op = (axis) => tc._face.handles.find((x) => x.kind === 'arrows' && x.axis === axis && x.obj?.visible !== false && !x.hidden && x.meshes[0].visible !== false)?.meshes[0].material.opacity ?? null;
				const hx = tc._face.handles.find((x) => x.kind === 'arrows' && x.axis === 'X');
				return { X: op('X'), Z: op('Z'), lock: tc.axisLock, why: { face: tc.faceActive?.(), fstyle: tc._face.style, hx: hx && { mode: hx.mode, axis: hx.axis, base: hx.baseOpacity?.[0], hidden: hx.hidden, n: tc._face.handles.filter((x) => x.kind === 'arrows' && x.axis === 'X').length } } };
			});
			h.check(dimmed.lock === 'Z' && dimmed.X != null && dimmed.Z != null && dimmed.X < dimmed.Z * 0.5, `${L2}.1 Z locked: the X arrow is dimmed, the Z arrow is not (${JSON.stringify({ ...dimmed, tapDiag })})`);
			const xA = await page.evaluate(async () => {
				let tc;
				window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
				return (await window.__tp.test.v1.gizmoFaces).handlePoint(tc, 'arrows', 'X');
			});
			const s0 = await state(page, box1);
			if (xA) await drag(xA, 90, 0);
			const s1 = await state(page, box1);
			h.check(!!xA && s1.p.every((v, i) => Math.abs(v - s0.p[i]) < 1e-4) && s1.depth === s0.depth, `${L2}.2 (b) a drag on the ruled-out X arrow moves nothing and adds no undo step (${JSON.stringify({ xA, d: fmt(s1.p.map((v, i) => v - s0.p[i])), depth: [s0.depth, s1.depth] })})`);
			const knob = await page.evaluate(async () => {
				let tc;
				window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
				return (await window.__tp.test.v1.gizmoFaces).handlePoint(tc, 'knob');
			});
			const k0 = await state(page, box1);
			if (knob) await drag(knob, 70, -60);
			const k1 = await state(page, box1);
			const dk = k1.p.map((v, i) => v - k0.p[i]);
			const ds = k1.s.map((v, i) => v - k0.s[i]);
			const moved = Math.abs(dk[2]) > 0.05 || Math.abs(ds[2]) > 0.02;
			h.check(!!knob && moved && Math.abs(dk[0]) < 1e-3 && Math.abs(dk[1]) < 1e-3 && Math.abs(ds[0]) < 1e-3 && Math.abs(ds[1]) < 1e-3, `${L2}.3 r4 (4) the centre knob is held to the Z lock: only Z changes (d ${fmt(dk)}, ds ${fmt(ds)})`);
		}
		await A.close?.();
	}

	if (PARTS.includes('mouse')) {
		const L = 'R4.mouse';
		const A = await h.setupPage(browser, 'mouse', { storage: CALM, context: { viewport: { width: 1280, height: 800 } } });
		const page = A.page;
		await setStyle(page, 'A');
		await setChips(page, 'compact', 'A');
		const box = await newBox(page, [0, 0.5, 0]);
		await select(page, box);
		const gizmoAt = () =>
			page.evaluate(() => {
				let tc;
				window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
				const r = tc.domElement.getBoundingClientRect();
				const p = tc.worldPosition.clone().project(tc.camera);
				return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height, reach: 0.2375 * r.height * (tc.sizeFactor ?? 1) * 0.72 };
			});
		// readout under the gizmo during a bar press-drag (no lock)
		const mv = await buttonOf(page, 'translate');
		const samples = [];
		if (mv) {
			await page.mouse.move(mv.x, mv.y);
			await page.mouse.down();
			await page.mouse.move(mv.x + 6, mv.y - 6, { steps: 3 });
			await page.waitForTimeout(250);
			for (const [dx, dy] of [[60, -40], [120, -80], [40, 180], [0, 330]]) {
				await page.mouse.move(mv.x + dx, mv.y + dy, { steps: 6 });
				await page.waitForTimeout(150);
				const line = await rectOf(page, '#modal-transform-line');
				const g = await gizmoAt();
				const side = await page.evaluate(() => document.querySelector('#modal-transform-line')?.dataset.side ?? null);
				samples.push({ line, g, side });
			}
			await page.mouse.up();
			await page.waitForTimeout(500);
		}
		const ok = samples.length === 4 && samples.every((s) => s.line && s.line.top > 70 && (s.side === 'below' ? s.line.top >= s.g.y + s.g.reach : s.line.bottom <= s.g.y - s.g.reach) && Math.abs(s.line.x - Math.max(s.line.x - s.line.left + 8, Math.min(1280 - 8 - (s.line.right - s.line.x), s.g.x))) < 2);
		h.check(!!mv && ok, `${L}.1 with a mouse the readout follows the gizmo, under it (above near the foot), never at the top (${JSON.stringify(samples.map((s) => ({ top: s.line && Math.round(s.line.top), gy: Math.round(s.g.y), reach: Math.round(s.g.reach), side: s.side })))})`);
		// r4 (4): Y locked on the separate tools, a drag on the free centre moves along Y only
		await page.keyboard.press('Escape').catch(() => {});
		const lp = await rectOf(page, '#gizmo-lock-pill');
		if (lp) await page.mouse.click(lp.x, lp.y);
		await page.waitForTimeout(400);
		const y = await rectOf(page, '#gizmo-axis-chips [data-axis="Y"]');
		if (y) await page.mouse.click(y.x, y.y);
		await page.waitForTimeout(400);
		const g = await gizmoAt();
		const s0 = await state(page, box);
		await page.mouse.move(g.x, g.y, { steps: 2 });
		await page.waitForTimeout(150);
		const hov = await page.evaluate(() => {
			let tc;
			window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			return { face: tc.faceActive?.(), axis: tc.axis, mode: tc.mode, lock: tc.axisLock, onScreen: !!(document.getElementById('gizmo-axis-chips') || document.getElementById('gizmo-lock-pill')) };
		});
		await page.mouse.down();
		await page.mouse.move(g.x + 80, g.y - 70, { steps: 10 });
		await page.mouse.up();
		await page.waitForTimeout(400);
		const s1 = await state(page, box);
		const d = s1.p.map((v, i) => v - s0.p[i]);
		h.check((await lockOf(page)) === 'Y' && Math.abs(d[1]) > 0.05 && Math.abs(d[0]) < 1e-3 && Math.abs(d[2]) < 1e-3, `${L}.2 r4 (4) Y locked: a drag on the separate tools' free centre moves along Y only (d ${fmt(d)}, ${JSON.stringify({ lp: !!lp, y: !!y, lock: await lockOf(page), hov })})`);
		await A.close?.();
	}

	if (PARTS.includes('menu')) {
		// ---- C5 the gizmo menu + C6 the orientation menu (353 x 681, a finger)
		const L = 'C5';
		const vp = { width: 353, height: 681 };
		const A = await h.setupPage(browser, 'menu', { storage: CALM, context: { viewport: vp, hasTouch: true, isMobile: true, userAgent: h.N6_UA } });
		const page = A.page;
		const cdp = await page.context().newCDPSession(page);
		const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y), id: 1 }] });
		const tap = async (p) => {
			await touch('touchStart', p.x, p.y);
			await page.waitForTimeout(60);
			await touch('touchEnd');
			await page.waitForTimeout(400);
		};
		const hold = async (p) => {
			await touch('touchStart', p.x, p.y);
			await page.waitForTimeout(700);
			await touch('touchEnd');
			await page.waitForTimeout(400);
		};
		const gizmoOf = () =>
			page.evaluate(async () => {
				let at;
				(await window.__tp.test.v1.gizmoOrientation).gizmoChipAt.subscribe((v) => (at = v))();
				return at ?? null;
			});
		/** the open menu: its labels (top level), whether it fits the screen, the font of its notes */
		const menuOf = () =>
			page.evaluate(() => {
				const rows = [...document.querySelectorAll('[role="menuitem"]')].filter((r) => r.getBoundingClientRect().width > 0);
				if (!rows.length) {
					const all = document.querySelectorAll('[role="menuitem"]');
					return { labels: [], fits: false, noteFont: null, diag: { menus: document.querySelectorAll('[role="menu"]').length, items: all.length, w0: all[0]?.getBoundingClientRect().width ?? null, pill: !!document.querySelector('#gizmo-chip-pill'), exp: document.querySelector('#gizmo-orient-chip')?.getAttribute('aria-expanded') ?? null } };
				}
				const box = rows.map((r) => r.getBoundingClientRect());
				const top = Math.min(...box.map((b) => b.top));
				const bottom = Math.max(...box.map((b) => b.bottom));
				const note = document.querySelector('.ctx-note');
				return {
					labels: rows.map((r) => (r.querySelector('.flex-1')?.textContent ?? r.textContent ?? '').trim()),
					// the menu's own box fits the screen (a taller one scrolls inside it)
					fits: [...document.querySelectorAll('[role="menu"]')].filter((m) => m.getBoundingClientRect().width > 0).every((m) => { const b = m.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth; }),
					noteFont: note ? getComputedStyle(note).fontFamily : null,
					box: [Math.round(Math.min(...box.map((b) => b.left))), Math.round(top), Math.round(Math.max(...box.map((b) => b.right))), Math.round(bottom)],
					rowsH: box.map((b) => Math.round(b.height)).join(','),
					scroll: (() => { const m = rows[0].closest('[role="menu"]'); return m ? [m.scrollHeight, m.clientHeight, Math.round(m.getBoundingClientRect().top), m.getAttribute('style'), getComputedStyle(m).maxHeight, m.className.split(' ').slice(0, 3).join('.'), innerHeight, visualViewport?.height ?? null] : null; })()
				};
			});
		// a finger closes a menu by a tap outside it (the backdrop); Escape alone left it open
		const closeMenu = async () => {
			await page.keyboard.press('Escape').catch(() => {});
			await page.waitForTimeout(300);
			const open = await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].some((r) => r.getBoundingClientRect().width > 0));
			if (open) await tap({ x: 6, y: 200 });
		};
		const box = await newBox(page, [0, 0.5, 0]);
		await select(page, box);
		const WANT = ['Show chips', 'Orientation', 'Lock', 'Gizmo style', 'Handle size', 'Snap', 'Reset rotation', 'Reset scale', 'Gizmo settings…'];
		for (const style of ['B', 'C', 'A', 'D']) {
			await setStyle(page, style);
			await page.waitForTimeout(700);
			const g = await gizmoOf();
			const s0 = await state(page, box);
			await page.evaluate(() => {
				const w = /** @type {any} */ (window);
				w.__holdLog = [];
				if (!w.__holdOn) {
					w.__holdOn = 1;
					for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'contextmenu'])
						document.addEventListener(t, (e) => {
							let tc;
							w.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
							w.__holdLog.push(t[7] + ':' + e.target.tagName + (e.target === tc?.domElement ? '=dom' : '') + ':' + e.pointerType + ':' + Math.round(performance.now() % 100000));
						}, true);
				}
			});
			if (g) await hold(g);
			const m = await menuOf();
			if (m) m.diag = { ...(m.diag ?? {}), log: await page.evaluate(() => window.__holdLog) };
			const s1 = await state(page, box);
			const moved = s1.p.some((v, i) => Math.abs(v - s0.p[i]) > 1e-4);
			h.check(!!m && WANT.every((w) => m.labels.includes(w)) && m.fits && !moved && s1.depth === s0.depth, `${L}.1.${style} a hold on the gizmo's centre opens the gizmo menu, fits 353x681, moves nothing, no undo step (${JSON.stringify({ g, labels: m?.labels, fits: m?.fits, box: m?.box, rowsH: m?.rowsH, scroll: m?.scroll, moved, depth: [s0.depth, s1.depth] })})`);
			await closeMenu();
		}
		// a hold on one axis handle further out opens that axis's menu (gizmo-hold-axis): All in one's X arrow, out from the centre
		await setStyle(page, 'B');
		await page.waitForTimeout(700);
		const gB = await gizmoOf();
		const tip = gB && (await page.evaluate((g) => {
			let tc;
			window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			const hx = tc._face?.handles.find((x) => x.kind === 'arrows' && x.axis === 'X' && x.obj?.visible !== false && !x.hidden);
			if (!hx) return null;
			// the arrow's tip: the farthest corner of its meshes' boxes from the centre, 85 % of the way out
			const r = tc.domElement.getBoundingClientRect();
			let best = null;
			for (const m of hx.meshes) {
				if (!m.geometry) continue;
				m.geometry.computeBoundingBox();
				const b = m.geometry.boundingBox;
				for (const cx of [b.min.x, b.max.x]) for (const cy of [b.min.y, b.max.y]) for (const cz of [b.min.z, b.max.z]) {
					const v = m.localToWorld(b.min.clone().set(cx, cy, cz)).project(tc.camera);
					const p = { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
					const d = Math.hypot(p.x - g.x, p.y - g.y);
					if (!best || d > best.d) best = { ...p, d };
				}
			}
			return best && { x: g.x + (best.x - g.x) * 0.85, y: g.y + (best.y - g.y) * 0.85 };
		}, gB));
		const far = tip && gB && Math.hypot(tip.x - gB.x, tip.y - gB.y) > 30;
		if (tip) await hold(tip);
		const mTip = await menuOf();
		h.check(!!far && !!mTip && !mTip.labels.includes('Gizmo style') && mTip.labels[0] === 'Type X value…', `${L}.2 a hold on the X arrow away from the centre opens the X axis menu, not the gizmo menu (${JSON.stringify({ tip, far, labels: mTip?.labels ?? null })})`);
		await closeMenu();
		// C6: the chip's orientation menu = the gizmo menu's Orientation section; notes in the UI font
		await setStyle(page, 'C');
		await setChips(page, 'open', 'C');
		await page.waitForTimeout(700);
		const oc = await rectOf(page, '#gizmo-orient-chip');
		if (oc) await tap(oc);
		const chipMenu = await menuOf();
		await closeMenu();
		const g2 = await gizmoOf();
		if (g2) await hold(g2);
		const orient = await rowRect(page, 'Orientation');
		let sub = null;
		if (orient) {
			await tap(orient);
			sub = await menuOf();
		}
		const FRAMES = ['World', 'Local', 'Face: pick a face', 'Custom'];
		const chipRows = (chipMenu?.labels ?? []).filter((l) => FRAMES.includes(l));
		const subRows = (sub?.labels ?? []).filter((l) => FRAMES.includes(l));
		h.check(chipRows.join() === FRAMES.join() && subRows.join() === FRAMES.join() && (chipMenu?.labels ?? []).includes('Gizmo menu…'), `C6.1 both entrances show the same frames (Face one row), the chip's ends with 'Gizmo menu…' (${JSON.stringify({ chip: chipMenu?.labels, cd: chipMenu?.diag, sub: subRows })})`);
		h.check(!!chipMenu?.noteFont && !/mono/i.test(chipMenu.noteFont), `C6.2 the right-hand notes use the UI font, not monospace (${chipMenu?.noteFont})`);
		await closeMenu();
		await closeMenu();
		// C5.4 (claude:9, 3 Dec): a menu of settings says what is set: each submenu row shows its current value before the
		// arrow, and Snap its state (On / Off). 353 x 681, the puck
		const valuesOf = () =>
			page.evaluate(() =>
				Object.fromEntries(
					[...document.querySelectorAll('[role="menuitem"]')]
						.filter((r) => r.getBoundingClientRect().width > 0)
						.map((r) => [(r.querySelector('.flex-1')?.textContent ?? '').trim(), r.querySelector('.ctx-note')?.textContent?.trim() ?? null])
				)
			);
		await setStyle(page, 'C');
		await setChips(page, 'compact', 'C');
		await page.evaluate(async () => {
			const o = await window.__tp.test.v1.gizmoOrientation;
			(await window.__tp.test.v1.orientationActions).chooseOrientation('local');
			o.gizmoAxisLock.set('Y');
		});
		await page.waitForTimeout(900);
		const g4 = await gizmoOf();
		if (g4) await hold(g4);
		const v1 = await valuesOf();
		const m4 = await menuOf();
		await closeMenu();
		const want = { 'Show chips': 'Compact', Orientation: 'Local', Lock: 'Y', 'Gizmo style': 'Puck', 'Handle size': 'Medium', Snap: 'Off' };
		h.check(Object.entries(want).every(([k, v]) => v1[k] === v) && !!m4?.fits, `${L}.4 the gizmo menu says what is set: each submenu row's value before its arrow, Snap On / Off; fits 353x681 (${JSON.stringify({ v1, fits: m4?.fits })})`);
		await page.evaluate(async () => (await window.__tp.test.v1.snapping).snapEnabled.set(true)).catch(() => {});
		const g5 = await gizmoOf();
		if (g5) await hold(g5);
		const v2 = await valuesOf();
		await closeMenu();
		h.check(v2.Snap === 'On', `${L}.4b Snap on: the row says On (${JSON.stringify({ snap: v2.Snap ?? null })})`);
		await page.evaluate(async () => {
			(await window.__tp.test.v1.snapping)?.snapEnabled.set(false);
			(await window.__tp.test.v1.orientationActions).chooseOrientation('world');
			(await window.__tp.test.v1.gizmoOrientation).gizmoAxisLock.set(null);
		}).catch(() => {});
		await page.waitForTimeout(500);
		// Reset rotation: one undo step, and undo brings the turn back
		const lost = await page.evaluate(async (u) => {
			const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
			const o = g.getObjectByProperty('uuid', u);
			if (!o) return { children: g.children.length, names: g.children.map((c) => c.name).slice(0, 6) };
			o.rotation.set(0.4, 0.3, 0);
			return null;
		}, box);
		if (lost) console.log('DIAG C5.3 the box is gone before Reset rotation ' + JSON.stringify(lost));
		const rotOf = () => page.evaluate(async (u) => (await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)())).getObjectByProperty('uuid', u)?.rotation.toArray().slice(0, 3).map((n) => +n.toFixed(3)) ?? [9, 9, 9], box);
		const d0 = (await state(page, box)).depth;
		const g3 = await gizmoOf();
		if (g3) await hold(g3);
		const reset = await rowRect(page, 'Reset rotation');
		if (reset) await tap(reset);
		const r1 = await rotOf();
		const d1 = (await state(page, box)).depth;
		await page.keyboard.press('ControlOrMeta+z');
		await page.waitForTimeout(300);
		const r2 = await rotOf();
		h.check(r1.every((v) => v === 0) && d1 === d0 + 1 && Math.abs(r2[0] - 0.4) < 1e-3, `${L}.3 Reset rotation: one undo step, undo turns it back (${JSON.stringify({ r1, r2, depth: [d0, d1] })})`);
		// ---- 2.0 gizmo-menu lane: Object >, Drop to ground, and the 'Hold on gizmo centre opens' setting (a finger)
		await setStyle(page, 'B');
		// a fresh box2: an earlier undo in this part may have taken the first one
		const box2 = await newBox(page, [0, 0.5, 0]);
		await page.evaluate(() => window.__tp.test.v1.objectActions.selectObject(null)).catch(() => {});
		await select(page, box2);
		await page.waitForTimeout(1200);
		await closeMenu(); // C5.3 above can leave its menu open (its row tap is unreliable on the Mac slots)
		await page.waitForTimeout(300);
		const yOf = () => page.evaluate(async (u) => (await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)())).getObjectByProperty('uuid', u)?.position.y, box2);
		const objectRows = () => page.evaluate(async (u) => (await window.__tp.test.v1.objectMenu).buildObjectMenuItems(u).map((i) => i.label).filter(Boolean), box2);
		const setHold = (v) => page.evaluate(async (x) => (await window.__tp.test.v1.gizmoPrefs).gizmoHoldOpens.set(x), v);
		await setHold('gizmo');
		const h1 = await gizmoOf();
		if (h1) await hold(h1);
		const top1 = await menuOf();
		h.check(top1.labels[0] === 'Object' && top1.labels.includes('Drop to ground') && top1.labels.includes('Gizmo style'), `${L}.8 the default hold opens the gizmo menu: Object first, Drop to ground by the resets (${JSON.stringify(top1.labels)})`);
		// the Object row's children are the object menu's own rows (same builder): read the rows the menu is built from
		const objKids = await page.evaluate(async () => {
			const m = await import('/src/lib/gizmo/gizmoMenu.js');
			return (m.gizmoMenuRows()[0]?.children ?? []).map((i) => i.label).filter(Boolean);
		});
		const objWant = await objectRows();
		h.check(objWant.length > 3 && objWant.join('|') === objKids.join('|'), `${L}.9 Object > lists the object menu's rows (${JSON.stringify({ objWant, objKids })})`);
		// 1.99.1: the object menu's Transform > holds the gizmo menu's controls (no 'Object >', no loop); the gizmo menu keeps Object first
		const tm = await page.evaluate(async (u) => {
			const g = await import('/src/lib/gizmo/gizmoMenu.js');
			const om = await window.__tp.test.v1.objectMenu;
			const labels = (rows) => rows.map((r) => r.label).filter(Boolean);
			const transform = om.buildObjectMenuItems(u).find((r) => r.label === 'Transform')?.children ?? [];
			return { gizmo: labels(g.gizmoControlRows({ drop: false })), tr: labels(transform), full: labels(g.gizmoMenuRows()) };
		}, box2);
		h.check(tm.gizmo.length > 8 && tm.gizmo.every((l) => tm.tr.includes(l)) && tm.tr.some((l) => l.startsWith('Drop to ground')) && !tm.tr.includes('Object'), `${L}.9b Transform > has every gizmo menu item (incl. Drop to ground, Gizmo settings…) and no Object > (${JSON.stringify(tm)})`);
		h.check(tm.full[0] === 'Object' && tm.gizmo.every((l) => tm.full.includes(l)), `${L}.9c the gizmo menu keeps Object > first and the same controls`);
		await closeMenu();
		// Drop to ground from the gizmo menu: a raised box2 lands, one undo step, Undo restores it
		await page.evaluate(async (u) => {
			(await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)())).getObjectByProperty('uuid', u).position.y = 3;
		}, box2);
		await page.waitForTimeout(300);
		const dy0 = await yOf();
		const dd0 = (await state(page, box2)).depth;
		const h2 = await gizmoOf();
		if (h2) await hold(h2);
		const dropRow = await rowRect(page, 'Drop to ground');
		// a synthetic click: a CDP tap on a menu row is unreliable on the Mac slots (C5.3 fails the same way at v1.98.0); the hold above is the real touch
		if (dropRow) await page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].find((e) => (e.querySelector('.flex-1')?.textContent ?? '').trim() === 'Drop to ground')?.click());
		await page.waitForTimeout(400);
		const dy1 = await yOf();
		const dd1 = (await state(page, box2)).depth;
		await page.keyboard.press('ControlOrMeta+z');
		await page.waitForTimeout(300);
		const dy2 = await yOf();
		h.check(dy0 === 3 && Math.abs(dy1 - 0.5) < 0.02 && dd1 === dd0 + 1 && Math.abs(dy2 - 3) < 1e-3, `${L}.10 Drop to ground lands the raised box2 on the ground, one undo step, Undo restores (${JSON.stringify({ dy0, dy1, dy2, depth: [dd0, dd1] })})`);
		// the setting: Object menu opens the object's own menu, not the gizmo's
		await setHold('object');
		await closeMenu();
		const h3 = await gizmoOf();
		if (h3) await hold(h3);
		const om = await menuOf();
		const wantTop = await objectRows();
		h.check(!om.labels.includes('Gizmo style') && wantTop.slice(0, 3).every((l) => om.labels.includes(l)), `${L}.11 'Object menu' opens the object's own menu on a hold (${JSON.stringify({ got: om.labels.slice(0, 6), objWant: wantTop.slice(0, 3) })})`);
		await closeMenu();
		await setHold('gizmo');
		await A.close?.();
	}
	await h.finish(browser);
});
