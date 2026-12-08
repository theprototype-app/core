// puck-axes (owner pick 2 Dec 2026, V1): THE PUCK'S AXIS CHIPS. Beside the gizmo orientation chip, the puck
// (gizmo style C) shows a row of 44 px chips X Y Z | XY YZ XZ. A picked chip constrains the puck's drags to
// that axis / plane (disc and lift move along it, the ring turns about it, the knob resizes along it), in
// the gizmo's orientation (World / Local); an axis pick draws a long line in the axis colour through the
// object. The same chip again = free (the default).
// Viewports: HONOR folded 353x681 + unfolded 718x587 (hasTouch, real CDP touch), desktop 1280x800 (mouse).
//   1.<vp>.1  the row: six chips, each >= 44x44, on screen, pressable (elementFromPoint = the chip)
//   1.<vp>.2  a press on X picks it (the store + aria-pressed), the axis line is drawn along world X
//   1.<vp>.3  a disc drag with X picked moves along X only
//   1.<vp>.4  Y picked: a disc drag moves along Y only (off the ground)
//   1.<vp>.5  XY picked: a disc drag keeps Z, no line drawn for a plane
//   1.<vp>.6  Local, box turned 45 deg about Y, X picked: the line and the move follow the box's own X
//   1.<vp>.7  the ring with X picked turns about X only (World)
//   1.<vp>.8  the knob with Y picked resizes along Y only (Local)
//   1.<vp>.9  the same chip again = free: line gone, a disc drag slides on the ground again
const h = require('./helpers.cjs');

const VIEWPORTS = (process.env.VPS || 'folded,unfolded,desktop').split(',').filter(Boolean);
const SIZES = {
	folded: { width: 353, height: 681, touch: true },
	unfolded: { width: 718, height: 587, touch: true },
	desktop: { width: 1280, height: 800, touch: false }
};
const CHIPS = ['X', 'Y', 'Z', 'XY', 'YZ', 'XZ'];

/** @param {any} page @param {string} uuid */
const pose = (page, uuid) =>
	page.evaluate((u) => {
		let group;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (group = x))();
		const o = group.getObjectByProperty('uuid', u);
		o.updateMatrixWorld(true);
		const wp = o.getWorldPosition(o.position.clone());
		return { p: wp.toArray(), r: o.rotation.toArray().slice(0, 3), s: o.scale.toArray() };
	}, uuid);
/** @param {any} page @param {string} uuid @param {any} to */
const setPose = (page, uuid, to) =>
	page.evaluate(
		([u, t]) => {
			let group, tc;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (group = x))();
			window.__tp.test.v1.TControls.subscribe((x) => (tc = x))();
			const o = group.getObjectByProperty('uuid', u);
			o.position.set(...t.p);
			o.rotation.set(...t.r);
			o.scale.set(...t.s);
			o.updateMatrixWorld(true);
			tc?.getHelper?.().updateMatrixWorld(true);
		},
		[uuid, to]
	);
/** @param {any} page */
const lockState = (page) =>
	page.evaluate(async () => {
		const o = await window.__tp.test.v1.gizmoOrientation;
		let lock, tc;
		o.gizmoAxisLock.subscribe((v) => (lock = v))();
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		const line = tc?._face?.lockLine;
		let dir = null;
		if (line?.visible) {
			line.updateMatrixWorld(true);
			const THREE_V = line.position.clone();
			dir = THREE_V.set(1, 0, 0).transformDirection(line.matrixWorld).toArray().map((n) => +n.toFixed(3));
		}
		const pressed = [...document.querySelectorAll('#gizmo-axis-chips [data-axis]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.axis);
		return { lock: lock ?? null, line: !!line?.visible, dir, pressed };
	});
/** @param {any} page @param {string} kind @param {string} [axis] @param {number} [along] */
const handleAt = (page, kind, axis, along) =>
	page.evaluate(
		async ([k, a, al]) => {
			let tc;
			window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			return (await window.__tp.test.v1.gizmoFaces).handlePoint(tc, k, a || undefined, al ?? 0.7);
		},
		[kind, axis ?? '', along ?? null]
	);
/** a pixel the puck's OWN pick names as the disc (the lift's slack covers the disc's middle on a phone) @param {any} page */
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
/** is the axis line DRAWN? Screen points on the projected axis past the puck's reach, and how many of them are
 * the axis colour in a screenshot (a 7x7 window each; the visible flag alone once passed with a blank line)
 * @param {any} page @param {string} axis */
async function linePixels(page, axis) {
	const probe = await page.evaluate(async (ax) => {
		let tc, at;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		(await window.__tp.test.v1.gizmoOrientation).gizmoChipAt.subscribe((v) => (at = v))();
		const r = tc.domElement.getBoundingClientRect();
		const proj = (v) => {
			const p = v.project(tc.camera);
			return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
		};
		const c = proj(tc.worldPosition.clone());
		const dir = new tc.worldPosition.constructor(ax === 'X' ? 1 : 0, ax === 'Y' ? 1 : 0, ax === 'Z' ? 1 : 0);
		if (tc.space === 'local') dir.applyQuaternion(tc.worldQuaternion);
		const e = proj(tc.worldPosition.clone().add(dir.multiplyScalar(0.5)));
		const len = Math.hypot(e.x - c.x, e.y - c.y) || 1;
		const ux = (e.x - c.x) / len, uy = (e.y - c.y) / len;
		const out = [], why = [];
		for (const sgn of [1, -1])
			// four distances past the puck's reach: on the 353 px fold (reach 116 px) the 1.8 points are off screen on both
			// sides and a toast covers one of the 1.4 points, which left ONE point to read (measured gc1, PC GPU slot)
			for (const k of [1.2, 1.4, 1.6, 1.8]) {
				const x = Math.round(c.x + sgn * ux * (at?.reach ?? 100) * k), y = Math.round(c.y + sgn * uy * (at?.reach ?? 100) * k);
				const on = x > 4 && y > 4 && x < innerWidth - 4 && y < innerHeight - 4;
				const top = on ? document.elementFromPoint(x, y) : null;
				if (on && tc.domElement.contains(top)) out.push({ x, y });
				else why.push(`${sgn * k}: ${x},${y} ${on ? 'under ' + (top?.id || top?.className || top?.tagName) + ' < ' + (top?.closest?.('[id]')?.id ?? '') : 'off screen'}`);
			}
		const note = !why.length ? '' : (`linePixels probe: centre ${Math.round(c.x)},${Math.round(c.y)} reach ${at?.reach} view ${innerWidth}x${innerHeight} dpr ${devicePixelRatio}; left out: ${why.join(' | ')}`);
		return { out, note };
	}, axis);
	if (probe.note) console.log('  ' + probe.note);
	const pts = probe.out;
	const png = (await page.screenshot()).toString('base64');
	const hits = await page.evaluate(
		async ([b64, list, ax]) => {
			const img = new Image();
			img.src = 'data:image/png;base64,' + b64;
			await img.decode();
			const cv = document.createElement('canvas');
			cv.width = img.width;
			cv.height = img.height;
			const g = cv.getContext('2d');
			g.drawImage(img, 0, 0);
			const k = img.width / innerWidth;
			let n = 0;
			for (const p of list) {
				const d = g.getImageData(Math.round(p.x * k) - 3, Math.round(p.y * k) - 3, 7, 7).data;
				let hit = false;
				for (let i = 0; i < d.length; i += 4) {
					const [r, gg, bb] = [d[i], d[i + 1], d[i + 2]];
					if (ax === 'X' ? r > gg + 60 && r > bb + 60 : ax === 'Y' ? gg > r + 40 && gg > bb + 40 : bb > r + 60 && bb > gg + 20) hit = true;
				}
				if (hit) n++;
			}
			return n;
		},
		[png, pts, axis]
	);
	return { points: pts.length, hits };
}
/** the chips' boxes and what is on top at each centre @param {any} page */
const chipBoxes = (page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('#gizmo-axis-chips [data-axis]')].map((b) => {
			const r = b.getBoundingClientRect();
			const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return { axis: b.dataset.axis, x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, hgt: r.height, l: r.left, t: r.top, r: r.right, b: r.bottom, ok: !!top && (top === b || b.contains(top)) };
		})
	);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const fmt = (v) => '[' + v.map((n) => n.toFixed(3)).join(', ') + ']';

h.run(async () => {
	const browser = await h.launch();
	for (const name of VIEWPORTS) {
		const vp = SIZES[name];
		const ctx = vp.touch
			? { viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true, userAgent: h.N6_UA }
			: { viewport: { width: vp.width, height: vp.height } };
		const A = await h.setupPage(browser, name, { context: ctx });
		const page = A.page;
		const cdp = vp.touch ? await page.context().newCDPSession(page) : null;
		const touch = async (type, x, y) => {
			const params = { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y), id: 1 }] };
			try {
				await cdp.send('Input.dispatchTouchEvent', params);
			} catch (e) {
				console.log('touch refused: ' + JSON.stringify(params) + ' ' + e.message);
				throw e;
			}
		};
		const press = async (p) => {
			if (vp.touch) {
				await touch('touchStart', p.x, p.y);
				await page.waitForTimeout(60);
				await touch('touchEnd');
			} else await page.mouse.click(p.x, p.y);
			await page.waitForTimeout(250);
		};
		const drag = async (p, dx, dy) => {
			if (vp.touch) {
				await touch('touchStart', p.x, p.y);
				await page.waitForTimeout(80);
				for (let i = 1; i <= 12; i++) {
					await touch('touchMove', p.x + (dx * i) / 12, p.y + (dy * i) / 12);
					await page.waitForTimeout(30);
				}
				await page.waitForTimeout(80);
				await touch('touchEnd');
			} else {
				await page.mouse.move(p.x, p.y);
				await page.waitForTimeout(80);
				await page.mouse.down();
				await page.mouse.move(p.x + dx * 0.3, p.y + dy * 0.3, { steps: 4 });
				await page.mouse.move(p.x + dx, p.y + dy, { steps: 8 });
				await page.waitForTimeout(100);
				await page.mouse.up();
			}
			await page.waitForTimeout(350);
		};
		const chip = async (axis) => {
			// the row follows the gizmo: wait until it stands still (a pose set by the suite moves it on the next tick)
			let all = await chipBoxes(page);
			for (let i = 0; i < 20; i++) {
				await page.waitForTimeout(200);
				const again = await chipBoxes(page);
				const still = again.length === all.length && again.every((b, j) => Math.abs(b.x - all[j].x) < 1 && Math.abs(b.y - all[j].y) < 1);
				all = again;
				if (still && all.length) break;
			}
			const c = all.find((b) => b.axis === axis);
			if (process.env.PUCK_DIAG) console.log('chip ' + axis + ': ' + JSON.stringify({ c, d: await diag(c) }));
			if (c) await press(c);
			if (process.env.PUCK_DIAG) console.log('chip ' + axis + ' after: ' + JSON.stringify(await diag(null)));
			return !!c;
		};
		const L = `1.${name}`;
		const diag = (pt) =>
			page.evaluate(async (q) => {
				let tc, at;
				window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
				const o = await window.__tp.test.v1.gizmoOrientation;
				o.gizmoChipAt.subscribe((v) => (at = v))();
				const top = q ? document.elementFromPoint(q.x, q.y) : null;
				const faces = await window.__tp.test.v1.gizmoFaces;
				return { obj: tc?.object?.name ?? null, vis: tc?.visible, drag: tc?.dragging, at, chip: !!document.getElementById('gizmo-orient-chip'), row: !!document.getElementById('gizmo-axis-chips'), top: top ? top.tagName + '#' + top.id + '.' + String(top.className).slice(0, 40) : null, pick: q ? faces.pickAt(tc, q.x, q.y) : null };
			}, pt);

		await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
		await page.waitForTimeout(1500);
		const boxId = await page.evaluate(async () => {
			const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
			return (g.children.find((o) => o.name === 'Box') ?? g.children[0])?.uuid ?? null;
		});
		h.check(!!boxId, `${L}.0 premise: a box in the scene`);
		await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('C'));
		await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).setGizmoChips('open', 'C')); // 1.92 C7: the puck's default is the compact pill; these rows drive the open row
		await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), boxId);
		await page
			.waitForFunction(() => {
				let tc;
				window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
				return !!tc?.object && tc._face?.style === 'C';
			}, null, { timeout: 15000 })
			.catch(() => {});
		await page.waitForSelector('#gizmo-axis-chips', { timeout: 8000 }).catch(() => {});
		await page.waitForTimeout(800);
		const home = await pose(page, boxId);

		// 1 the row
		const boxes = await chipBoxes(page);
		const big = boxes.every((b) => b.w >= 44 - 0.5 && b.hgt >= 44 - 0.5);
		const onScreen = boxes.every((b) => b.l >= 0 && b.t >= 0 && b.r <= vp.width && b.b <= vp.height);
		h.check(
			boxes.length === 6 && boxes.map((b) => b.axis).join(' ') === CHIPS.join(' ') && big && onScreen && boxes.every((b) => b.ok),
			`${L}.1 six chips X Y Z XY YZ XZ, each >= 44 px, on screen, pressable (${JSON.stringify(boxes.map((b) => [b.axis, Math.round(b.w), Math.round(b.hgt), Math.round(b.l), Math.round(b.t), b.ok]))})`
		);
		if (boxes.length !== 6) {
			await page.context().close();
			continue;
		}

		// 2 pick X
		await chip('X');
		let st = await lockState(page);
		h.check(st.lock === 'X' && st.pressed.join() === 'X' && st.line && !!st.dir && Math.abs(st.dir[0]) > 0.999, `${L}.2 X picked: store, aria-pressed, the axis line along world X (${JSON.stringify(st)})`);
		{
			const px = await linePixels(page, 'X');
			h.check(px.points >= 2 && px.hits >= 2, `${L}.2b the X line is DRAWN: axis-coloured pixels on screen along X past the puck (${JSON.stringify(px)})`);
		}

		const discDrag = async () => {
			const d = await discAt(page);
			if (!d || !Number.isFinite(d.x) || !Number.isFinite(d.y)) {
				console.log('disc point: ' + JSON.stringify(d));
				return null;
			}
			console.log('disc point: ' + JSON.stringify(d));
			const a = await pose(page, boxId);
			await drag(d, 60, -45);
			const b = await pose(page, boxId);
			if (process.env.PUCK_DIAG) console.log('after drag: ' + JSON.stringify(await diag(d)));
			return sub(b.p, a.p);
		};
		// 3 X: disc moves along X only
		let dv = await discDrag();
		h.check(!!dv && Math.abs(dv[0]) > 0.05 && Math.abs(dv[1]) < 1e-3 && Math.abs(dv[2]) < 1e-3, `${L}.3 X picked: a disc drag moves along X only (${dv && fmt(dv)})`);
		await setPose(page, boxId, home);

		// 4 Y
		await chip('Y');
		st = await lockState(page);
		dv = await discDrag();
		h.check(st.lock === 'Y' && st.line && Math.abs(st.dir?.[1] ?? 0) > 0.999 && !!dv && Math.abs(dv[1]) > 0.05 && Math.abs(dv[0]) < 1e-3 && Math.abs(dv[2]) < 1e-3, `${L}.4 Y picked: a disc drag moves along Y only (${JSON.stringify(st)} ${dv && fmt(dv)})`);
		await setPose(page, boxId, home);

		// 5 XY plane
		await chip('XY');
		st = await lockState(page);
		dv = await discDrag();
		h.check(st.lock === 'XY' && !st.line && !!dv && Math.hypot(dv[0], dv[1]) > 0.05 && Math.abs(dv[2]) < 1e-3, `${L}.5 XY picked: a disc drag keeps Z, no line for a plane (${JSON.stringify(st)} ${dv && fmt(dv)})`);
		await setPose(page, boxId, home);

		// 6 Local, turned box, X
		await page.evaluate(async () => (await window.__tp.test.v1.orientationActions).chooseOrientation('local'));
		await setPose(page, boxId, { ...home, r: [0, Math.PI / 4, 0] });
		await chip('X');
		await page.waitForTimeout(300);
		st = await lockState(page);
		dv = await discDrag();
		const ax = [Math.SQRT1_2, 0, -Math.SQRT1_2]; // the box's own X after +45 deg about Y
		const along = dv ? dv[0] * ax[0] + dv[1] * ax[1] + dv[2] * ax[2] : 0;
		const across = dv ? Math.hypot(dv[0] - along * ax[0], dv[1] - along * ax[1], dv[2] - along * ax[2]) : 1;
		const lineOk = !!st.dir && Math.abs(st.dir[0] * ax[0] + st.dir[2] * ax[2]) > 0.999;
		h.check(st.lock === 'X' && lineOk && Math.abs(along) > 0.05 && across < 1e-3, `${L}.6 Local, box turned 45 deg, X picked: line + move along the box's own X (${JSON.stringify(st)} ${dv && fmt(dv)})`);
		await setPose(page, boxId, home);

		// 7 ring about X, World
		await page.evaluate(async () => (await window.__tp.test.v1.orientationActions).chooseOrientation('world'));
		await page.waitForTimeout(300);
		{
			const r = await handleAt(page, 'ring', undefined, 0.6);
			if (process.env.PUCK_DIAG) console.log('ring: ' + JSON.stringify(await diag(r)));
			const a = await pose(page, boxId);
			if (r) await drag(r, 50, 40);
			const b = await pose(page, boxId);
			const dr = sub(b.r, a.r);
			h.check(!!r && Math.abs(dr[0]) > 0.02 && Math.abs(dr[1]) < 1e-3 && Math.abs(dr[2]) < 1e-3, `${L}.7 X picked: the ring turns about X only (${r ? fmt(dr) : 'no ring point'})`);
		}
		await setPose(page, boxId, home);

		// 8 knob along Y, Local
		await page.evaluate(async () => (await window.__tp.test.v1.orientationActions).chooseOrientation('local'));
		await chip('Y');
		await page.waitForTimeout(300);
		{
			const k = await handleAt(page, 'knob');
			const a = await pose(page, boxId);
			if (k) await drag(k, 50, -50);
			const b = await pose(page, boxId);
			const ds = sub(b.s, a.s);
			h.check(!!k && Math.abs(ds[1]) > 0.02 && Math.abs(ds[0]) < 1e-3 && Math.abs(ds[2]) < 1e-3, `${L}.8 Local, Y picked: the knob resizes along Y only (${k ? fmt(ds) : 'no knob point'})`);
		}
		await setPose(page, boxId, home);
		await page.evaluate(async () => (await window.__tp.test.v1.orientationActions).chooseOrientation('world'));

		// 9 Y again = free
		await chip('Y');
		st = await lockState(page);
		dv = await discDrag();
		const pxFree = await linePixels(page, 'X');
		h.check(pxFree.hits === 0, `${L}.9b free: no X line on screen (${JSON.stringify(pxFree)})`);
		h.check(st.lock === null && !st.line && st.pressed.length === 0 && !!dv && Math.abs(dv[1]) < 1e-3 && Math.hypot(dv[0], dv[2]) > 0.05, `${L}.9 the same chip again = free: no line, the disc slides on the ground (${JSON.stringify(st)} ${dv && fmt(dv)})`);
		await page.context().close();
	}
	await h.finish(browser);
});
