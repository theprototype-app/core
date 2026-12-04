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
/** handles DRAWN otherwise than the face's own rule says, two frames after a change (no update() called here: what is on
 * screen). On 1.90 a disc tap changed the face's state with no redraw, so the drawn set lagged until the next redraw.
 * @param {any} page */
const drawnLag = (page) =>
	page.evaluate(async () => {
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		const face = tc?._face;
		if (!face || !face.root.visible) return { none: true, face: !!face, object: !!tc?.object, lag: [] };
		const f = face.b && !face.usesBox(tc.object) ? face.b : face;
		return { lag: f.handles.filter((x) => x.obj.visible !== f.shown(x, tc)).map((x) => x.kind + ':' + x.axis + (x.obj.visible ? '+' : '-')) };
	});
/** the object's centre on screen @param {any} page */
const centreAt = (page) =>
	page.evaluate(() => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		const r = tc.domElement.getBoundingClientRect();
		const p = tc.worldPosition.clone().project(tc.camera);
		return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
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
		return { dir: d.toArray().map((n) => +n.toFixed(3)), colour: h.meshes[0].material.color.getHex(), visible: h.obj.visible && !h.hidden, on: !!tc.object && tc._face.root.visible, lock: tc.axisLock };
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
			console.log('DIAG pick ' + axis + '->' + want + ' try ' + tries + ' lock ' + (await lockOf(page)) + ' chips ' + JSON.stringify(all.map((b) => b.axis + '@' + Math.round(b.x) + ',' + Math.round(b.y))));
		}
		return false;
	};
	/** tap the bar's Move / Rotate / Resize button (the phone strip's id first) @param {string} m */
	const toolTap = async (m) => {
		const b = await page.evaluate((m) => {
			const id = { translate: '#ps-move', rotate: '#ps-rotate', scale: '#ps-scale' }[m];
			for (const el of [document.querySelector(id), ...document.querySelectorAll(`[data-tool="${m}"]`)]) {
				if (!el) continue;
				const r = el.getBoundingClientRect();
				if (r.width < 4 || r.height < 4) continue;
				const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
				if (top && (top === el || el.contains(top))) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
			}
			return null;
		}, m);
		if (b) await tap(b);
		return !!b;
	};
	const L = '2.unfolded';

	await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await page.waitForTimeout(1500);
	const boxId = await page.evaluate(async () => {
		const g = await new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe(r)());
		return (g.children.find((o) => o.name === 'Box') ?? g.children[0])?.uuid ?? null;
	});
	await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('C'));
	await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).setGizmoChips('open', 'C')); // 1.92 C7: the puck's default is the compact pill; these rows drive the open row
	await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), boxId);
	await page.waitForSelector('#gizmo-axis-chips', { timeout: 15000 }).catch(() => {});
	await page.waitForTimeout(800);
	let e = await extras(page);
	h.check(!!boxId && e.style === 'C' && e.extra.length === 0, `${L}.0 premise: the puck on a box, only its own handles (${JSON.stringify(e)})`);

	// B1 a tap on the disc must not draw the all-in-one set over the puck, and what a tap changes is on screen at once
	const d = await discAt(page);
	if (d) await tap(d);
	const lag1 = await drawnLag(page); // first: extras() runs the face's update and would hide a lag
	e = await extras(page);
	h.check(!!d && e.extra.length === 0, `${L}.1 B1 a tap on the disc: no all-in-one handles over the puck (${JSON.stringify({ d, extra: e.extra })})`);
	h.check(!!d && !lag1.none && lag1.lag.length === 0, `${L}.1b B1 the gizmo as drawn = the face's own rule two frames after a disc tap (${JSON.stringify(lag1)})`);
	if (e.extra.length) {
		await tap(d); // put it back for the rows below
		await page.waitForTimeout(300);
	}

	// B1 with a chip lock on (the owner's picture: Y lit), a tap on the disc again
	await pick('Y', 'Y');
	const d2 = await discAt(page);
	if (d2) await tap(d2);
	e = await extras(page);
	h.check(!!d2 && (await lockOf(page)) === 'Y' && e.extra.length === 0, `${L}.2b B1 Y lit, a tap on the disc: still the puck alone (${JSON.stringify({ d2, extra: e.extra })})`);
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

	// C1 a plane lock shows its two axes; C2 the turn ring lies across the axis it turns about, in that axis's colour
	const puckDrawn = () =>
		page.evaluate(() => {
			let tc;
			window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			tc.getHelper().updateMatrixWorld(true);
			const f = tc._face;
			const r = (v) => v.toArray().map((n) => +n.toFixed(3));
			const lifts = f.handles.filter((x) => x.kind === 'lift' && x.obj.visible).map((x) => ({ dir: r(x.dir.clone().transformDirection(x.obj.matrixWorld)), colour: x.meshes[0].material.color.getHex() }));
			const ring = f.handles.find((x) => x.kind === 'ring');
			const THREE_V = ring.obj.matrixWorld.elements;
			// the ring is built about +Y: its normal is the matrix's second column
			const n = [THREE_V[4], THREE_V[5], THREE_V[6]];
			const len = Math.hypot(...n) || 1;
			return { on: !!tc.object && f.root.visible, lock: tc.axisLock, lifts, ring: { normal: n.map((v) => +(v / len).toFixed(3)), colour: ring.meshes[0].material.color.getHex(), visible: ring.obj.visible } };
		});
	await pick('Z', 'Z');
	await page.waitForTimeout(300);
	let pd = await puckDrawn();
	h.check(Math.abs(pd.ring.normal[2]) > 0.999 && pd.ring.colour === AXIS_COLOUR.Z && pd.lifts.length === 1, `${L}.8 C2 Z lit: the turn ring lies across Z (turns about Z), blue; one lift arrow (${JSON.stringify(pd)})`);
	await pick('XY', 'XY');
	await page.waitForTimeout(300);
	pd = await puckDrawn();
	const along = (i, c) => pd.lifts.some((l) => Math.abs(l.dir[i]) > 0.999 && l.colour === c);
	h.check(pd.lifts.length === 2 && along(0, AXIS_COLOUR.X) && along(1, AXIS_COLOUR.Y) && Math.abs(pd.ring.normal[2]) > 0.999 && pd.ring.colour === AXIS_COLOUR.Z, `${L}.9 C1/C2 XY lit: two lift arrows (X red, Y green), the ring turns about Z in blue (${JSON.stringify(pd)})`);
	await pick('XY', null);
	await page.waitForTimeout(300);
	pd = await puckDrawn();
	h.check(pd.lifts.length === 1 && Math.abs(pd.lifts[0].dir[1]) > 0.999 && Math.abs(pd.ring.normal[1]) > 0.999 && pd.ring.colour === AXIS_COLOUR.Y, `${L}.10 no lock: one arrow up, the ring flat, both green (${JSON.stringify(pd)})`);

	// C3 (owner picture 1): Resize on the puck never refuses. World, the box turned 30 deg about Y, Resize, Z lit:
	// the knob resizes along the box's OWN Z only, no card in the view, the axis line lies on the box's Z, the chip
	// reads 'Local (resize)'
	const boxState = () =>
		page.evaluate((u) => {
			const o = window.__tp.test.v1.objectsGroup;
			let g;
			o.subscribe((v) => (g = v))();
			const b = g.getObjectByProperty('uuid', u);
			return { s: b.scale.toArray().map((n) => +n.toFixed(4)), q: b.quaternion.toArray() };
		}, boxId);
	await page.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const b = g.getObjectByProperty('uuid', u);
		b.quaternion.set(0, Math.sin(Math.PI / 12), 0, Math.cos(Math.PI / 12));
		b.updateMatrixWorld(true);
	}, boxId);
	await page.evaluate(async () => {
		(await window.__tp.test.v1.gizmoOrientation).gizmoOrientation.set('world');
	});
	await toolTap('scale');
	await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), boxId);
	await page.waitForTimeout(800);
	await pick('Z', 'Z');
	await page.waitForTimeout(300);
	const chipText = await page.evaluate(() => document.getElementById('gizmo-orient-chip')?.textContent?.trim() ?? document.querySelector('[aria-label^="Gizmo orientation"]')?.getAttribute('aria-label') ?? null);
	const lineDir = await page.evaluate(() => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		tc.getHelper().updateMatrixWorld(true);
		const l = tc._face.lockLine;
		if (!l?.visible) return null;
		const e = l.matrixWorld.elements;
		const n = Math.hypot(e[0], e[1], e[2]) || 1;
		return [e[0] / n, e[1] / n, e[2] / n].map((v) => +v.toFixed(3));
	});
	// the box's own Z in the world: (sin 30, 0, cos 30)
	const ownZ = [Math.sin(Math.PI / 6), 0, Math.cos(Math.PI / 6)];
	const lineOk = !!lineDir && Math.abs(Math.abs(lineDir[0] * ownZ[0] + lineDir[2] * ownZ[2]) - 1) < 0.01;
	h.check(/Local \(resize\)/.test(String(chipText)) && lineOk, `${L}.11 C3 World + Resize + Z lit on a turned box: the chip reads 'Local (resize)', the axis line on the box's own Z (${JSON.stringify({ chipText, lineDir })})`);
	const s0 = await boxState();
	const kp = await page.evaluate(async () => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		return (await window.__tp.test.v1.gizmoFaces).handlePoint(tc, 'knob');
	});
	if (kp) {
		await touch('touchStart', kp.x, kp.y);
		for (let i = 1; i <= 8; i++) {
			await touch('touchMove', kp.x + i * 8, kp.y - i * 4);
			await page.waitForTimeout(40);
		}
		await touch('touchEnd');
		await page.waitForTimeout(500);
	}
	const s1 = await boxState();
	const card = await page.evaluate(() => /needs Deform or Edit Mesh/.test(document.body.innerText));
	const onlyZ = Math.abs(s1.s[2] - s0.s[2]) > 0.02 && Math.abs(s1.s[0] - s0.s[0]) < 1e-4 && Math.abs(s1.s[1] - s0.s[1]) < 1e-4;
	h.check(!!kp && onlyZ && !card, `${L}.12 C3 the knob with Z lit resizes the box's own Z only, never refused, no card (${JSON.stringify({ kp: !!kp, s0: s0.s, s1: s1.s, card })})`);
	await pick('Z', null);
	await toolTap('translate');

	// (last of the puck rows: forty quick taps move the view, after which the row may find no free side)
	// B1 the ruling's row: 20 taps on the disc and 20 on the object's centre, then a chip pick: only puck parts
	let tapped = 0;
	let seen = 0; // taps after which the all-in-one set would draw
	for (let i = 0; i < 20; i++) {
		const p = await discAt(page);
		if (p) {
			await touch('touchStart', p.x, p.y);
			await page.waitForTimeout(40);
			await touch('touchEnd');
			await page.waitForTimeout(120);
			tapped++;
			if ((await extras(page)).extra.length) seen++;
		}
	}
	for (let i = 0; i < 20; i++) {
		const p = await centreAt(page);
		await touch('touchStart', p.x, p.y);
		await page.waitForTimeout(40);
		await touch('touchEnd');
		await page.waitForTimeout(120);
		tapped++;
		if ((await extras(page)).extra.length) seen++;
	}
	await page.waitForTimeout(400);
	// a centre tap may select / deselect and a quick pair zooms the view: put the box back before the chip pick
	await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), boxId);
	await page.waitForSelector('#gizmo-axis-chips', { timeout: 8000 }).catch(() => {});
	const picked = await pick('Y', 'Y');
	// ruling (e): the row looks at what it names: the lock and the chips as they stand after the 40 taps
	const chips2 = await page.evaluate(async () => ({
		at: await new Promise(async (r) => (await window.__tp.test.v1.gizmoOrientation).gizmoChipAt.subscribe(r)()),
		pill: document.getElementById('gizmo-chip-pill')?.dataset.chips ?? null,
		sel: await new Promise((r) => window.__tp.test.v1.selectedObjects.subscribe(r)()).then((v) => v?.length ?? null),
		row: !!document.getElementById('gizmo-axis-chips'),
		pressed: [...document.querySelectorAll('#gizmo-axis-chips [data-axis]')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.axis),
		dg: await (async () => {
			const go = await window.__tp.test.v1.gizmoOrientation;
			let at;
			go.gizmoChipAt.subscribe((v) => (at = v))();
			if (!at) return null;
			const el = (x, y) => {
				const t = document.elementFromPoint(x, y);
				return t ? Math.round(x) + ',' + Math.round(y) + ':' + t.tagName + (t.id ? '#' + t.id : '') + '.' + String(t.className?.baseVal ?? t.className ?? '').split(' ')[0] : null;
			};
			const over = at.y - at.reach - 52;
			const under = at.y + at.reach + 52;
			return { dock: go.chipDock(274, 92, at), wh: [innerWidth, innerHeight], o: [el(254, over), el(385, over), el(516, over)], u: [el(254, under), el(385, under), el(516, under)] };
		})()
	}));
	const lock2 = await lockOf(page);
	const lag2 = await drawnLag(page);
	e = await extras(page);
	const kinds = await page.evaluate(() => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		return [...new Set((tc?._face?.handles ?? []).filter((x) => x.obj.visible).map((x) => x.kind))].sort();
	});
	h.check(picked && lock2 === 'Y' && chips2.row && chips2.pressed.join() === 'Y', `${L}.2e (e) after the 40 taps: Y picked, the lock is Y and the row shows Y alone lit (${JSON.stringify({ picked, lock2, ...chips2 })})`);
	h.check(tapped === 40 && seen === 0 && e.style === 'C' && e.extra.length === 0 && !lag2.none && lag2.lag.length === 0 && kinds.every((k) => ['disc', 'lift', 'ring', 'knob'].includes(k)), `${L}.2 B1 20 disc taps + 20 centre taps, then Y: only the puck's own parts drawn (${JSON.stringify({ tapped, seen, extra: e.extra, lag: lag2.lag, kinds })})`);

	// B1, the class of it: any Face state change is on screen at once. All in one on touch: a tap on the centre knob
	// switches the tool (Move -> Rotate -> Resize); the handles drawn two frames later are the new tool's
	await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('B'));
	await page.waitForTimeout(800);
	const modes = [];
	let lagB = [];
	for (let i = 0; i < 3; i++) {
		const k = await page.evaluate(async () => {
			let tc;
			window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			return (await window.__tp.test.v1.gizmoFaces).handlePoint(tc, 'knob');
		});
		if (!k) break;
		await touch('touchStart', k.x, k.y);
		await page.waitForTimeout(40);
		await touch('touchEnd');
		const r = await drawnLag(page);
		modes.push(await page.evaluate(() => {
			let tc;
			window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			return tc._toolMode ?? tc.mode;
		}));
		lagB = lagB.concat(r.none ? ["none"] : r.lag);
		await page.waitForTimeout(500);
	}
	h.check(modes.length === 3 && new Set(modes).size === 3 && lagB.length === 0, `${L}.7 B1 class: all in one on touch, three knob taps switch the tool and each is drawn within two frames (${JSON.stringify({ modes, lag: lagB })})`);
	await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('C'));
	await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).setGizmoChips('open', 'C')); // 1.92 C7: the puck's default is the compact pill; these rows drive the open row

	await page.context().close();
	await h.finish(browser);
});
