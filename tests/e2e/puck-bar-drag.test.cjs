// 1.91 fix (owner report 2 Dec 2026, puck-axes-2 B2): a press-and-drag that starts on the bar's (or the phone
// strip's) Move / Rotate / Resize button starts with the lock the person can SEE on the puck's axis chips
// (Y = along Y only, XZ = on that plane, Rotate about the locked axis) and the readout names it. No chip lit =
// exactly the old start (the view plane). A lock that is not on screen never acts: another gizmo style clears
// it at once, so a press-drag there is the view plane and the puck comes back with no chip lit. Resize with a
// lock in World on a turned box resizes along the object's own axis (1.92 C3), never a skew, never a note.
// Viewports: HONOR unfolded emulation 770x850 (hasTouch, coarse, real CDP touch) and desktop 1280x800 (mouse).
// Red on v1.90.0 (the drag started with no locks: 'Move · view plane' while the Y chip was lit).
// Run: APP_URL=https://theprototype.app:<port>/ node tests/e2e/puck-bar-drag.test.cjs   (VPS=unfolded,desktop)
// the governor's 'Lowered … to keep it smooth' toasts sit at the foot and move the chips' line (by rule) while they stand:
// these rows test the line, not the governor, so the page starts on the Quality preset Low (nothing left to lower)
const CALM = { 'quality:preset': 'low', shadowQuality: 'off', viewMode: 'shaded' };
const h = require('./helpers.cjs');

const VIEWPORTS = (process.env.VPS || 'unfolded,desktop').split(',').filter(Boolean);
const SIZES = {
	unfolded: { width: 770, height: 850, touch: true },
	desktop: { width: 1280, height: 800, touch: false }
};

/** @param {any} page @param {string} uuid */
const pose = (page, uuid) =>
	page.evaluate((u) => {
		let group;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (group = x))();
		const o = group.getObjectByProperty('uuid', u);
		o.updateMatrixWorld(true);
		return { p: o.getWorldPosition(o.position.clone()).toArray(), q: o.quaternion.toArray(), s: o.scale.toArray() };
	}, uuid);
/** @param {any} page @param {string} uuid @param {any} to */
const setPose = (page, uuid, to) =>
	page.evaluate(
		([u, t]) => {
			let group;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (group = x))();
			const o = group.getObjectByProperty('uuid', u);
			o.position.fromArray(t.p);
			o.quaternion.fromArray(t.q);
			o.scale.fromArray(t.s);
			o.updateMatrixWorld(true);
		},
		[uuid, to]
	);
/** @param {any} page */
const chipState = (page) =>
	page.evaluate(async () => {
		const o = await window.__tp.test.v1.gizmoOrientation;
		let lock;
		o.gizmoAxisLock.subscribe((v) => (lock = v))();
		const pressed = [...document.querySelectorAll('#gizmo-axis-chips [data-axis]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.axis);
		return { lock: lock ?? null, row: !!document.getElementById('gizmo-axis-chips'), pressed };
	});
/** @param {any} page */
const chipBoxes = (page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('#gizmo-axis-chips [data-axis]')].map((b) => {
			const r = b.getBoundingClientRect();
			return { axis: b.dataset.axis, x: r.left + r.width / 2, y: r.top + r.height / 2 };
		})
	);
/** the transform button the press starts on: the phone strip's, else the bar's @param {any} page @param {string} mode */
const buttonOf = (page, mode) =>
	page.evaluate((m) => {
		const id = { translate: '#ps-move', rotate: '#ps-rotate', scale: '#ps-scale' }[m];
		for (const el of [document.querySelector(id), ...document.querySelectorAll(`[data-tool="${m}"]`)]) {
			if (!el) continue;
			const r = el.getBoundingClientRect();
			if (r.width < 4 || r.height < 4) continue;
			const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			if (top && (top === el || el.contains(top))) return { x: r.left + r.width / 2, y: r.top + r.height / 2, id: el.id || el.getAttribute('data-tool') };
		}
		return null;
	}, mode);
const readout = (page) =>
	page.evaluate(async () => {
		const el = document.querySelector('#modal-transform-line');
		if (!el || !el.isConnected) return null;
		const r = el.getBoundingClientRect();
		const c = document.getElementById('gizmo-axis-chips')?.getBoundingClientRect();
		return { text: el.textContent, locks: el.dataset.locks ?? '', top: Math.round(r.top), bottom: Math.round(r.bottom), chipsTop: c ? Math.round(c.top) : null, toast: document.querySelector('.tp-toast-text')?.textContent?.trim().slice(0, 60) ?? null, line: (await window.__tp.test.v1.gizmoOrientation).chipDock(Math.round(r.width), 44, null)?.y ?? null };
	});
const sub = (a, b) => a.map((v, i) => v - b[i]);
const fmt = (v) => '[' + v.map((n) => n.toFixed(3)).join(', ') + ']';

h.run(async () => {
	const browser = await h.launch();
	for (const name of VIEWPORTS) {
		const vp = SIZES[name];
		const ctx = vp.touch
			? { viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true, userAgent: h.N6_UA }
			: { viewport: { width: vp.width, height: vp.height } };
		const A = await h.setupPage(browser, name, { storage: CALM, context: ctx });
		const page = A.page;
		const cdp = vp.touch ? await page.context().newCDPSession(page) : null;
		const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(x), y: Math.round(y), id: 1 }] });
		const press = async (p) => {
			if (vp.touch) {
				await touch('touchStart', p.x, p.y);
				await page.waitForTimeout(60);
				await touch('touchEnd');
			} else await page.mouse.click(p.x, p.y);
			await page.waitForTimeout(300);
		};
		const L = `1.${name}`;
		/** press on the mode's button, travel (dx, dy), read the readout mid-drag, optionally type a key, let go
		 * @param {string} mode @param {number} dx @param {number} dy @param {string} [key] */
		/** every press-drag's readout, in order (1.92 C4) @type {any[]} */
		const seen = [];
		const barDrag = async (mode, dx, dy, key) => {
			const b = await buttonOf(page, mode);
			if (!b) return { b: null, line: null };
			const rowBefore = await page.evaluate(() => {
				const r = document.getElementById('gizmo-axis-chips')?.getBoundingClientRect();
				return r && r.height > 0 ? Math.round(r.top) : null;
			});
			if (vp.touch) {
				await touch('touchStart', b.x, b.y);
				await page.waitForTimeout(80);
				for (let i = 1; i <= 14; i++) {
					await touch('touchMove', b.x + (dx * i) / 14, b.y + (dy * i) / 14);
					await page.waitForTimeout(35);
				}
			} else {
				await page.mouse.move(b.x, b.y);
				await page.mouse.down();
				await page.mouse.move(b.x + dx * 0.1, b.y + dy * 0.1, { steps: 3 });
				await page.waitForTimeout(250); // the lazy engine lands
				await page.mouse.move(b.x + dx, b.y + dy, { steps: 12 });
			}
			await page.waitForTimeout(200);
			let line = await readout(page);
			seen.push(line && { ...line, rowDuring: line.chipsTop, chipsTop: rowBefore });
			if (key) {
				await page.keyboard.press(key);
				await page.waitForTimeout(150);
				if (vp.touch) await touch('touchMove', b.x + dx + 2, b.y + dy - 2);
				else await page.mouse.move(b.x + dx + 2, b.y + dy - 2, { steps: 2 });
				await page.waitForTimeout(150);
				line = { before: line, after: await readout(page) };
			}
			if (vp.touch) await touch('touchEnd');
			else await page.mouse.up();
			await page.waitForTimeout(500);
			return { b, line };
		};
		/** press a chip once the row stands still (it follows the gizmo), until the store says the wanted lock
		 * @param {string} axis @param {string|null} want */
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
				if (c) await press(c);
				if ((await chipState(page)).lock === want) return true;
			}
			return false;
		};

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
		await page.waitForSelector('#gizmo-axis-chips', { timeout: 15000 }).catch(() => {});
		await page.waitForTimeout(800);
		const home = await pose(page, boxId);
		const btn = await buttonOf(page, 'translate');
		h.check(!!btn && (await chipState(page)).row, `${L}.0b premise: the chips row and a Move button to press on (${JSON.stringify(btn)})`);

		// 1 Y chip + press-drag from Move: along Y only, the readout names Y
		await pick('Y', 'Y');
		let st = await chipState(page);
		let a = await pose(page, boxId);
		let r = await barDrag('translate', 30, -260);
		let d = sub((await pose(page, boxId)).p, a.p);
		h.check(st.lock === 'Y' && Math.abs(d[1]) > 0.02 && Math.abs(d[0]) < 1e-4 && Math.abs(d[2]) < 1e-4, `${L}.1 Y chip lit, press-drag from Move: the box moves along Y only (lock ${st.lock}, d ${fmt(d)}, from ${r.b?.id})`);
		h.check(!!r.line && r.line.locks === 'y' && / · Y · /.test(r.line.text), `${L}.1b the readout names the lock: ${JSON.stringify(r.line)}`);
		await setPose(page, boxId, home);

		// 2 a plane chip: XZ keeps the height
		await pick('XZ', 'XZ');
		st = await chipState(page);
		a = await pose(page, boxId);
		r = await barDrag('translate', 90, -200);
		d = sub((await pose(page, boxId)).p, a.p);
		h.check(st.lock === 'XZ' && Math.abs(d[1]) < 1e-4 && Math.hypot(d[0], d[2]) > 0.02 && r.line?.locks === 'xz', `${L}.2 XZ chip lit, press-drag from Move: on the XZ plane, height kept (lock ${st.lock}, d ${fmt(d)}, ${JSON.stringify(r.line)})`);
		await setPose(page, boxId, home);

		// 3 Rotate about the locked axis: Y chip + press-drag from Rotate turns about Y only
		await pick('Y', 'Y');
		st = await chipState(page);
		a = await pose(page, boxId);
		r = await barDrag('rotate', 160, -200);
		const q = (await pose(page, boxId)).q;
		const turned = Math.abs(q[1]) > 0.01;
		h.check(st.lock === 'Y' && turned && Math.abs(q[0]) < 1e-4 && Math.abs(q[2]) < 1e-4 && r.line?.locks === 'y', `${L}.3 Y chip lit, press-drag from Rotate: turns about Y only (q ${fmt(q)}, ${JSON.stringify(r.line)})`);
		await setPose(page, boxId, home);

		// 4 (1.92 C3, owner picture 1) Resize with a lock in World on a TURNED box: Resize goes along the object's OWN axes
		// (the chips mean the object's X / Y / Z with Resize), never refused, no Deform note, no skew
		await setPose(page, boxId, { ...home, q: [0, 0, Math.sin(Math.PI / 12), Math.cos(Math.PI / 12)] }); // 30 deg about Z
		await page.waitForTimeout(500);
		a = await pose(page, boxId);
		r = await barDrag('scale', 40, -220);
		const after4 = await pose(page, boxId);
		const sAfter = after4.s;
		const ownY = Math.abs(sAfter[1] - a.s[1]) > 0.02 && Math.abs(sAfter[0] - a.s[0]) < 1e-4 && Math.abs(sAfter[2] - a.s[2]) < 1e-4;
		const sameTurn = after4.q.every((v, i) => Math.abs(v - a.q[i]) < 1e-4);
		const note = await page.evaluate(() => /needs Deform or Edit Mesh/.test(document.body.innerText));
		h.check((await chipState(page)).lock === 'Y' && ownY && sameTurn && !note && r.line?.locks === 'y', `${L}.4 C3 Y lit in World, box turned 30 deg, press-drag from Resize: the object's own Y only, no note, no skew (s ${fmt(sAfter)}, note ${note}, ${JSON.stringify(r.line)})`);
		await setPose(page, boxId, home);
		await page.waitForTimeout(300);

		// 5 the same chip again = no lock: the old start, the view plane
		await pick('Y', null);
		st = await chipState(page);
		a = await pose(page, boxId);
		r = await barDrag('translate', 60, -200);
		d = sub((await pose(page, boxId)).p, a.p);
		h.check(st.lock === null && r.line?.locks === '' && /view plane/.test(r.line?.text ?? '') && Math.hypot(...d) > 0.02, `${L}.5 no chip lit: the press-drag is the view plane as before (d ${fmt(d)}, ${JSON.stringify(r.line)})`);
		await setPose(page, boxId, home);

		// 6 a lock that is not on screen never acts: Y on the puck, switch to all-in-one -> view plane; back -> no chip lit
		await pick('Y', 'Y');
		const before = await chipState(page);
		await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('A'));
		await page.waitForTimeout(600);
		const onA = await chipState(page);
		r = await barDrag('translate', 60, -200);
		h.check(before.lock === 'Y' && !onA.row && onA.lock === null && r.line?.locks === '' && /view plane/.test(r.line?.text ?? ''), `${L}.6 Y lit, then the all-in-one gizmo: no row, lock cleared, press-drag = view plane (${JSON.stringify({ before, onA, line: r.line })})`);
		await setPose(page, boxId, home);
		await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('C'));
		await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).setGizmoChips('open', 'C')); // 1.92 C7: the puck's default is the compact pill; these rows drive the open row
		await page.waitForSelector('#gizmo-axis-chips', { timeout: 8000 }).catch(() => {});
		await page.waitForTimeout(600);
		const back = await chipState(page);
		h.check(back.row && back.lock === null && back.pressed.length === 0, `${L}.6b back on the puck: no chip lit (${JSON.stringify(back)})`);
		// 1.92 C4 (owner picture 2) + ruling (a) (claude:9 3 Dec): the readout leaves the top (it sat under the header pill).
		// On a coarse pointer it takes the chips' fixed dock for the drag (the row stands down); with a mouse it sits under
		// the gizmo (puck-chips-c7 R4 rows), never at the top. 'Let go to keep' shows on the first three press-drags only
		// claude:9 ruling r5: the dock is one LINE above the bottom bar (found without the gizmo); the readout keeps it even
		// when the open row had to sit over the gizmo's reach (the one case the ruling allows the row off the line)
		// a governor toast at the foot lifts the line while it stands (the chips' rule too): each readout against the line of its moment
		const placed = seen.filter((l) => l && l.chipsTop != null);
		await page.waitForFunction(() => !document.querySelector('.tp-toast-text'), null, { timeout: 15000 }).catch(() => {});
		const lineY = await page.evaluate(async () => (await window.__tp.test.v1.gizmoOrientation).chipDock(200, 44, null)?.y ?? null);
		const above = placed.length > 0 && placed.every((l) => l.rowDuring == null && (vp.touch ? l.line != null && Math.abs((l.top + l.bottom) / 2 - l.line) <= 8 : l.top > 70));
		const rowBack = (await chipState(page)).row;
		h.check(above && rowBack, `${L}.7 C4 (a) the readout takes the chips' dock (touch) or leaves the top (mouse); the row stands down during the drag and is back after (${JSON.stringify({ at: placed.map((l) => [l.top, l.bottom, l.line, l.rowDuring]), toasted: [...new Set(seen.filter((l) => l?.toast).map((l) => l.toast))], lineY, rowBack })})`);
		const hint = seen.map((l) => !!l && /Let go to keep/.test(l.text));
		h.check(seen.length >= 5 && hint.slice(0, 3).every(Boolean) && hint.slice(3).every((x) => !x), `${L}.8 C4 'Let go to keep' on the first three press-drags only (${JSON.stringify(hint)})`);

		await page.context().close();
	}
	await h.finish(browser);
});
