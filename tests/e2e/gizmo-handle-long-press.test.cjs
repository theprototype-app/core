// gizmo-handle-long-press (1.89.1 HONOR rows): THE HANDLE OWNS THE PRESS. A still finger held on a gizmo
// handle must not open the viewport's long-press menu, and the press stays the handle's (a drag that
// follows moves the object); a still finger held on EMPTY viewport still opens the menu.
// HONOR emulation (hasTouch + isMobile + the phone UA), folded 353x681 and unfolded 718x587, every gizmo
// style that shows handles (A three's own, B all in one, C the puck, D box handles). Real CDP touch.
//   1.<vp>.<style>.1  premise: a handle pixel found on the canvas
//   1.<vp>.<style>.2  a 700 ms still hold on it opens no viewport menu and no object menu
//   1.<vp>.<style>.3  the gizmo still holds the press (dragging) at the end of the hold; on ONE axis handle (gizmo-hold-axis,
//                     owner pick 19 Dec) the hold opens that axis's menu instead and lets the press go
//   1.<vp>.<style>.4  a drag that follows the hold moves the object (one axis handle: a new press dragged at once)
//   1.<vp>.5          a 700 ms still hold on empty viewport opens the viewport menu
const h = require('./helpers.cjs');

const VIEWPORTS = [
	{ name: 'folded', width: 353, height: 681 },
	{ name: 'unfolded', width: 718, height: 587 }
];
const STYLES = (process.env.STYLES || 'A,B,C,D').split(',').filter(Boolean);

/** @param {any} page */
const menus = (page) =>
	page.evaluate(() => {
		const v1 = window.__tp.test.v1;
		let vm, om;
		v1.viewportMenu.subscribe((x) => (vm = x))();
		v1.objectContextMenu.subscribe((x) => (om = x))();
		return { viewport: !!vm, object: !!om };
	});
/** @param {any} page */
const closeMenus = (page) =>
	page.evaluate(() => {
		window.__tp.test.v1.viewportMenu.set(null);
		window.__tp.test.v1.objectContextMenu.set(null);
	});
/** @param {any} page @param {string} uuid */
const pose = (page, uuid) =>
	page.evaluate((u) => {
		let group;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (group = x))();
		const o = group.getObjectByProperty('uuid', u);
		return o ? [...o.position.toArray(), ...o.rotation.toArray().slice(0, 3), ...o.scale.toArray()] : null;
	}, uuid);
/** @param {any} page */
/** the open ContextMenu's row labels */
const menuLabels = (page) =>
	page.evaluate(() => [...document.querySelectorAll('[role="menuitem"]')].filter((r) => r.getBoundingClientRect().width > 0).map((r) => (r.querySelector('.flex-1')?.textContent ?? '').trim()));
const gizmoState = (page) =>
	page.evaluate(() => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		return { object: tc?.object?.uuid ?? null, face: tc?._face?.style ?? null, dragging: !!tc?.dragging, axis: tc?.axis ?? null };
	});

// a pixel on the canvas where the gizmo's own hover pick names a handle: a spiral out from the object
/** @param {any} page */
const findHandle = (page) =>
	page.evaluate(() => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		if (!tc?.object) return null;
		const el = tc.domElement;
		const r = el.getBoundingClientRect();
		const c = tc.object.getWorldPosition(tc.object.position.clone()).project(tc.camera);
		const cx = r.left + ((c.x + 1) / 2) * r.width;
		const cy = r.top + ((1 - c.y) / 2) * r.height;
		const canvas = el;
		let found = null;
		const under = document.elementFromPoint(cx, cy);
		// 1.92 #829 C5: a still hold within max(24, reach*0.16) px of the centre opens the gizmo menu (gizmoMenu.js);
		// this suite is #803's handle-further-out rule (the centre hold: puck-chips-c7 C5.1), so the search starts past it
		for (let rad = 32; rad <= 220 && !found; rad += 6) {
			for (let i = 0; i < 24 && !found; i++) {
				const a = (i / 24) * Math.PI * 2;
				const x = cx + Math.cos(a) * rad;
				const y = cy + Math.sin(a) * rad;
				if (x < r.left + 8 || x > r.right - 8 || y < r.top + 8 || y > r.bottom - 8) continue;
				if (!canvas.contains(document.elementFromPoint(x, y))) continue;
				tc.pointerHover({ x: ((x - r.left) / r.width) * 2 - 1, y: -((y - r.top) / r.height) * 2 + 1, button: -1 });
				if (tc.axis) found = { x: Math.round(x), y: Math.round(y), axis: tc.axis, kind: tc._hit?.kind ?? null };
			}
		}
		tc.axis = null;
		if ('_hit' in tc) tc._hit = null;
		return found ?? { miss: true, cx: Math.round(cx), cy: Math.round(cy), under: under ? under.tagName + '#' + under.id + '.' + String(under.className).slice(0, 40) : null, el: el.tagName + '.' + String(el.className).slice(0, 30), rect: [r.left, r.top, r.width, r.height].map(Math.round) };
	});

// a canvas pixel with no gizmo handle and no object under it
/** @param {any} page */
const findEmpty = (page) =>
	page.evaluate(() => {
		let tc, group;
		const v1 = window.__tp.test.v1;
		v1.TControls.subscribe((v) => (tc = v))();
		v1.objectsGroup.subscribe((v) => (group = v))();
		const canvas = tc.domElement;
		const r = canvas.getBoundingClientRect();
		const ray = new (tc.getRaycaster().constructor)();
		for (const [fx, fy] of [[0.15, 0.8], [0.85, 0.8], [0.15, 0.3], [0.85, 0.3], [0.5, 0.85], [0.2, 0.6], [0.8, 0.6]]) {
			const x = r.left + r.width * fx;
			const y = r.top + r.height * fy;
			if (!canvas.contains(document.elementFromPoint(x, y))) continue;
			const ndc = { x: fx * 2 - 1, y: -(fy * 2 - 1) }; // r is the gizmo's own element
			tc.pointerHover({ ...ndc, button: -1 });
			const onHandle = !!tc.axis;
			tc.axis = null;
			if ('_hit' in tc) tc._hit = null;
			if (onHandle) continue;
			ray.setFromCamera(ndc, tc.camera);
			if (ray.intersectObject(group, true).length) continue;
			return { x: Math.round(x), y: Math.round(y) };
		}
		return null;
	});

h.run(async () => {
	const browser = await h.launch();
	for (const vp of VIEWPORTS) {
		const A = await h.setupPage(browser, vp.name, {
			context: { viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true, userAgent: h.N6_UA }
		});
		const page = A.page;
		const cdp = await page.context().newCDPSession(page);
		const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
		const hold = async (p, ms) => {
			await touch('touchStart', p.x, p.y);
			await page.waitForTimeout(ms);
		};
		const travel = async (p, dx, dy) => {
			for (let i = 1; i <= 10; i++) {
				await touch('touchMove', p.x + (dx * i) / 10, p.y + (dy * i) / 10);
				await page.waitForTimeout(30);
			}
		};

		await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
		await page.waitForTimeout(1500);
		const boxId = await page.evaluate(async () => {
			const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
			return (g.children.find((o) => o.name === 'Box') ?? g.children[0])?.uuid ?? null;
		});
		h.check(!!boxId, `1.${vp.name}.0 premise: a box in the scene`);

		for (const style of STYLES) {
			const L = `1.${vp.name}.${style}`;
			await closeMenus(page);
			await page.evaluate(async (s) => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set(s), style);
			await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), boxId);
			await page
				.waitForFunction(
					(w) => {
						let tc;
						window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
						return !!tc?.object && (w === 'A' ? !tc._face : tc._face?.style === w);
					},
					style,
					{ timeout: 15000 }
				)
				.catch(() => {});
			await page.waitForTimeout(500);
			const g0 = await gizmoState(page);
			const at = await findHandle(page);
			h.check(!!at && !at.miss && g0.object === boxId, `${L}.1 premise: a handle pixel on the canvas (${JSON.stringify({ at, g0 })})`);
			if (!at || at.miss) continue;
			const before = await pose(page, boxId);
			await hold(at, 700);
			const m = await menus(page);
			const g1 = await gizmoState(page);
			h.check(!m.viewport && !m.object, `${L}.2 a still 700 ms hold on a handle (${at.axis}${at.kind ? ' ' + at.kind : ''}) opens no menu (${JSON.stringify(m)})`);
			const oneAxis = /^[XYZ]$/.test(at.axis);
			if (oneAxis) {
				const labels = await menuLabels(page);
				// the probe's hover and the finger's pick can name two arrows that cross there: any one axis's menu is the rule
				h.check(!g1.dragging && /^Type [XYZ] value…$/.test(labels[0] ?? ''), `${L}.3 a hold on one axis handle (${at.axis}) opens an axis menu and lets the press go (${JSON.stringify({ g1, labels })})`);
				await touch('touchEnd');
				await page.waitForTimeout(200);
				// a finger closes a menu by a tap outside it (Escape alone leaves it open on touch)
				const away = await findEmpty(page);
				await touch('touchStart', away?.x ?? 6, away?.y ?? 200);
				await page.waitForTimeout(60);
				await touch('touchEnd');
				await page.waitForTimeout(400);
				await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), boxId);
				await page.waitForTimeout(600);
				// the handle still owns a press that moves at once
				await touch('touchStart', at.x, at.y);
				await page.waitForTimeout(60);
			} else h.check(g1.dragging, `${L}.3 the gizmo still holds the press after the hold (${JSON.stringify(g1)})`);
			await closeMenus(page);
			await travel(at, 50, -40);
			await page.waitForTimeout(100);
			await touch('touchEnd');
			await page.waitForTimeout(400);
			const after = await pose(page, boxId);
			const moved = !!before && !!after && before.some((v, i) => Math.abs(v - after[i]) > 1e-3);
			h.check(moved, `${L}.4 the drag ${oneAxis ? 'on the handle' : 'after the hold'} moves the object (${before?.map((n) => n.toFixed(2))} -> ${after?.map((n) => n.toFixed(2))})`);
			await closeMenus(page);
			await page.evaluate(() => {
				const hist = window.__tp.test.v1.history;
				let stack;
				hist.undoStack.subscribe((v) => (stack = v))();
				if (stack?.at(-1) && stack.at(-1).kind !== 'create') hist.undo();
			});
			await page.waitForTimeout(300);
		}

		// empty viewport: the menu still opens
		await closeMenus(page);
		const empty = await findEmpty(page);
		h.check(!!empty, `1.${vp.name}.5a premise: an empty canvas pixel (${JSON.stringify(empty)})`);
		if (empty) {
			await hold(empty, 700);
			const m = await menus(page);
			await touch('touchEnd');
			await page.waitForTimeout(300);
			h.check(m.viewport, `1.${vp.name}.5 a still 700 ms hold on empty viewport opens the viewport menu (${JSON.stringify(m)})`);
			await closeMenus(page);
		}
	}
	await h.finish(browser);
});
