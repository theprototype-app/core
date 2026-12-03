// The DEFAULT gizmo on a phone is the all-in-one gizmo (owner decision, 1 Dec 2026: "maybe puck can be as
// option and by default all in one on all devices"). Until then a touch screen got the puck (style 'auto').
//
// Emulated here (no phone in this lane): the HONOR / OPPO foldables' CSS viewports, touch on, their DPR.
//   folded          353 x 681  (DPR 2.6)
//   HONOR unfolded  718 x 587  (DPR 2.6)
//   OPPO unfolded   770 x 837  (DPR 2.8)
//
// Per viewport:
//   1  a device that never chose a style (nothing stored) draws B, all in one, and a finger's press keeps it
//   2  ON A COARSE POINTER ALL IN ONE STARTS ON THE ACTIVE TOOL'S OWN HANDLES (#778 follow-up, owner's GO via
//      claude:9), in B's touch layout: the same drawings further apart, and the knob in the middle in every tool.
//      A real finger tap on the knob goes move -> rotate -> scale -> move, says the tool's name, and moves
//      nothing; a drag on it is the tool's free gesture (move in the view, turn freely, resize evenly).
//   3  per tool, every drawn handle's touch hit area is MEASURED in CSS px (the smallest of six diameters through
//      its aim point, by the gizmo's own pick with a finger's 22 px slack) and must be 44 px or more, or the
//      check FAILS. The plane squares get a 44 px area round their 14-22 px drawing (an invisible zone, not a
//      bigger square); a square that lies on an arrow on screen is not drawn in that view.
//   2b the second press on the tool button shows all in one, as built (the plain layout): thirteen handles in
//      one gizmo cannot each have 44 px (folded: arrows 27-44, knob 17, cubes 9, squares 12-13), so those
//      checks hold a FLOOR under each kind (what was measured, less a margin), named in the #778 PR.
//   3  no handle's aim point is under app chrome (the phone's bars, the selection strip) or under a toast
//   4  the puck is still there as an option: choosing it draws it, and it is stored for this device
//   5  the orientation chip is a 44 px target on a coarse pointer and covers no handle
// Then one desktop page:
//   6  a mouse keeps all in one as built (every handle, the plain layout, no tool-switch knob)
// GIZMO_TOUCH_SIZE=S|M|L measures at another Settings > Handle size; GIZMO_SHOTS=<dir> saves a picture per tool.
const h = require('./helpers.cjs');

const VIEWPORTS = [
	{ label: 'folded', viewport: { width: 353, height: 681 }, dpr: 2.6 },
	{ label: 'HONOR unfolded', viewport: { width: 718, height: 587 }, dpr: 2.6 },
	{ label: 'OPPO unfolded', viewport: { width: 770, height: 837 }, dpr: 2.8 }
];
const HANDLES = [
	['arrows', 'X'], ['arrows', 'Y'], ['arrows', 'Z'],
	['rings', 'X'], ['rings', 'Y'], ['rings', 'Z'],
	['cubes', 'X'], ['cubes', 'Y'], ['cubes', 'Z'],
	['planes', 'XY'], ['planes', 'YZ'], ['planes', 'XZ'],
	['knob', 'XYZ']
];
/** the floor under each kind's touch hit size, CSS px: the smallest measured on the three viewports (arrows 29,
 * rings 24, knob 15, cubes 7, planes 8) less a margin for a camera or layout nudge */
const FLOOR = { arrows: 24, rings: 20, knob: 12, cubes: 6, planes: 6 };
/** each tool's own handles (section 2 measures them one tool at a time, with the knob) */
const TOOL_HANDLES = { translate: ['arrows', 'planes'], rotate: ['rings'], scale: ['cubes', 'knob'] };

/** the gizmo as the suite reads it */
const gizmo = (page) =>
	page.evaluate(() => {
		let tc;
		window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
		return { style: tc?.gizmoStyle, face: tc?._face?.style ?? null, active: !!tc?.faceActive?.(), stored: localStorage.getItem('gizmoStyle'), coarse: matchMedia('(pointer: coarse)').matches };
	});

/** measure every handle: aim point, who a touch press there takes, the smallest hit diameter, what covers it */
const measure = (page, handles) =>
	page.evaluate(async (list) => {
		const s = window.__tp.test.v1;
		const faces = await s.gizmoFaces;
		let tc;
		s.TControls.subscribe((v) => (tc = v))();
		const was = tc.pointerKind;
		tc.pointerKind = 'touch';
		// the face's own pick, as a finger's press (22 px of slack)
		const win = (x, y) => faces.pickAt(tc, x, y);
		const canvas = tc.domElement;
		const rect = canvas.getBoundingClientRect();
		const out = [];
		for (const [kind, axis] of list) {
			const id = kind + ':' + axis;
			const p = faces.handlePoint(tc, kind, axis === 'XYZ' ? undefined : axis, 0.7);
			if (!p) {
				out.push({ id, shown: false });
				continue;
			}
			const taken = win(p.x, p.y);
			let min = Infinity;
			if (taken === id)
				for (let a = 0; a < 6; a++) {
					const dx = Math.cos((a * Math.PI) / 6);
					const dy = Math.sin((a * Math.PI) / 6);
					let span = 1;
					for (const sign of [1, -1])
						for (let k = 1; k <= 160; k++) {
							if (win(p.x + dx * k * sign, p.y + dy * k * sign) !== id) break;
							span++;
						}
					if (span < min) min = span;
				}
			const top = document.elementFromPoint(p.x, p.y);
			out.push({
				id,
				shown: true,
				x: Math.round(p.x),
				y: Math.round(p.y),
				taken,
				size: Number.isFinite(min) ? min : 0,
				under: top === canvas || top?.tagName === 'CANVAS' ? 'canvas' : top?.closest?.('#gizmo-orient-chip') ? 'chip' : (top?.tagName ?? 'none') + (top?.id ? '#' + top.id : '') + '.' + String(top?.className ?? '').slice(0, 30)
			});
		}
		tc.pointerKind = was;
		const centre = tc.object.getWorldPosition(new s.THREE.Vector3()).project(tc.camera);
		return {
			handles: out,
			canvas: [rect.left, rect.top, rect.width, rect.height].map(Math.round),
			centre: [Math.round(rect.left + ((centre.x + 1) / 2) * rect.width), Math.round(rect.top + ((1 - centre.y) / 2) * rect.height)],
			pxPerUnit: Math.round(0.2375 * rect.height * (tc.sizeFactor ?? 1))
		};
	}, handles);

h.run(async () => {
	const browser = await h.launch();
	for (const vp of VIEWPORTS) {
		const tag = vp.label;
		const P = await h.setupPage(browser, 'phone-' + tag.replace(/\s+/g, '-'), {
			context: { viewport: vp.viewport, hasTouch: true, isMobile: true, deviceScaleFactor: vp.dpr, userAgent: h.N6_UA }
		});
		const page = P.page;
		// the helper seeds style A for the older suites; this suite is about a device that never chose one
		await page.context().addInitScript(() => localStorage.removeItem('gizmoStyle'));
		await h.freshReload(P);
		await h.answerRestore(P).catch(() => {});
		await page.waitForTimeout(800);
		const boxId = await page.evaluate(() => {
			const s = window.__tp.test.v1;
			s.commandsHandler.sceneCommand('/create Box 1 1 1');
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const box = g.children[g.children.length - 1];
			box.position.set(0, 0.6, 0);
			box.rotation.set(0, 0, 0);
			box.updateMatrixWorld(true);
			s.objectActions.selectObject(box.uuid);
			return box.uuid;
		});
		await page.waitForFunction(() => {
			let tc;
			window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			return !!tc?._face && !!tc.object;
		}, null, { timeout: 20000 }).catch(() => {});
		// GIZMO_TOUCH_SIZE=S|M|L re-measures at another Settings > Handle size step (the proposal in the PR)
		if (process.env.GIZMO_TOUCH_SIZE) await page.evaluate(async (v) => (await window.__tp.test.v1.gizmoPrefs).gizmoSize.set(v), process.env.GIZMO_TOUCH_SIZE);
		await page.waitForTimeout(600);

		// ---- 1: the default
		let g = await gizmo(page);
		h.check(g.coarse && g.stored === null && g.style === 'B' && g.face === 'B' && g.active, `${tag} 1 a phone that never chose a style draws the all-in-one gizmo (${JSON.stringify(g)})`);
		await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true, clientX: 3, clientY: 3 })));
		await page.waitForTimeout(400);
		g = await gizmo(page);
		h.check(g.style === 'B' && g.face === 'B', `${tag} 1 a finger's press keeps it (${g.style} / ${g.face})`);

		// ---- 2: ON A COARSE POINTER ALL IN ONE STARTS ON THE ACTIVE TOOL'S OWN HANDLES (#778 follow-up, claude:9's
		// ruling): the touch layout, its knob switching the tool on a tap. Row 3 of the ruling: every drawn handle's
		// touch hit area is 44 px or more, in every tool, after a real tap on the knob, or the check fails.
		const start = await page.evaluate(async () => {
			const s = window.__tp.test.v1;
			let tc, mode;
			s.TControls.subscribe((v) => (tc = v))();
			s.transformMode.subscribe((v) => (mode = v))();
			let set;
			(await s.gizmoPrefs).handleSet.subscribe((v) => (set = v))();
			return { set, mode, touchTools: !!tc.touchTools };
		});
		h.check(start.set === 'tool' && start.touchTools && start.mode === 'translate', `${tag} 2 on a coarse pointer All in one starts on the active tool's own handles, in the touch layout (${JSON.stringify(start)})`);
		/** the box's pose, to show a tap moved nothing */
		const pose = () =>
			page.evaluate((id) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
				const o = g.getObjectByProperty('uuid', id);
				return [...o.position.toArray(), ...o.quaternion.toArray(), ...o.scale.toArray()].map((v) => +v.toFixed(5)).join(',');
			}, boxId);
		const shown = [];
		const order = ['translate', 'rotate', 'scale', 'translate'];
		for (let i = 0; i < order.length; i++) {
			const mode = order[i];
			if (i > 0) {
				// a real finger tap on the knob switches the tool
				const before = await pose();
				const k = await page.evaluate(async () => {
					const s = window.__tp.test.v1;
					let tc;
					s.TControls.subscribe((v) => (tc = v))();
					return (await s.gizmoFaces).handlePoint(tc, 'knob');
				});
				if (k) await page.touchscreen.tap(k.x, k.y);
				await page.waitForTimeout(450);
				const after = await page.evaluate(async () => {
					const s = window.__tp.test.v1;
					let tc, mode, set;
					s.TControls.subscribe((v) => (tc = v))();
					s.transformMode.subscribe((v) => (mode = v))();
					(await s.gizmoPrefs).handleSet.subscribe((v) => (set = v))();
					return { mode, tcMode: tc.mode, set, attached: !!tc.object, touchTools: !!tc.touchTools, flash: document.getElementById('gizmo-tool-flash')?.textContent ?? null };
				});
				const word = { translate: 'Move', rotate: 'Rotate', scale: 'Scale' }[mode];
				h.check(!!k && after.mode === mode && after.tcMode === mode && after.set === 'tool' && after.attached && after.touchTools, `${tag} 2 a tap on the knob switches the tool to ${mode}, still on its own handles (${JSON.stringify(after)})`);
				h.check(after.flash === word, `${tag} 2 ...and says which tool it is now ("${after.flash}", want "${word}")`);
				h.check((await pose()) === before, `${tag} 2 ...and the tap moved, turned and resized nothing`);
			}
			// a picture per tool, each after a knob tap (move: after the tap that closes the cycle; the label shows)
			if (process.env.GIZMO_SHOTS && i > 0) await page.screenshot({ path: `${process.env.GIZMO_SHOTS}/touch-${tag.replace(/\s+/g, '-')}-${mode}-after-tap.png` });
			if (i === order.length - 1) break; // back to move: the cycle closes
			const kinds = [...TOOL_HANDLES[mode], 'knob'];
			const part = await measure(page, HANDLES.filter((x) => kinds.includes(x[0])));
			if (i === 0) console.log(`  ${tag}: canvas ${part.canvas[2]} x ${part.canvas[3]} css px, gizmo centre (${part.centre}), ${part.pxPerUnit} px per gizmo unit`);
			for (const row of part.handles) console.log(`  ${tag} ${mode}: ${row.id.padEnd(10)} ${row.shown ? `aim (${row.x},${row.y}) takes ${row.taken ?? 'nothing'}, touch hit ${row.size} px, under ${row.under}` : 'not drawn (edge-on, or on an arrow on screen)'}`);
			const drawn = part.handles.filter((r) => r.shown);
			shown.push(...drawn);
			const want = { translate: 5, rotate: 4, scale: 4 }[mode]; // 3 arrows + >= 1 square + knob; 3 rings / 3 cubes + knob
			const small = drawn.filter((r) => r.taken !== r.id || r.size < 44);
			h.check(drawn.length >= want && small.length === 0, `${tag} 3 ${mode}: every drawn handle takes a finger's press on its aim point with a 44 px hit area or more (${drawn.map((r) => r.id + ' ' + (r.taken === r.id ? r.size : 'taken by ' + r.taken)).join(', ')})`);
			// a drag on the knob is the tool's own free gesture (a mouse here: the knob's area is a finger's only)
			const k = drawn.find((r) => r.id === 'knob:XYZ');
			const p0 = await pose();
			if (k) {
				await page.mouse.move(k.x, k.y);
				await page.mouse.down();
				for (let j = 1; j <= 6; j++) await page.mouse.move(k.x + j * 8, k.y - j * 4);
				await page.mouse.up();
				await page.waitForTimeout(250);
			}
			const p1 = await pose();
			const [a, b] = [p0, p1].map((x) => x.split(',').map(Number));
			const moved = [0, 1, 2].some((j) => Math.abs(a[j] - b[j]) > 1e-3);
			const turned = [3, 4, 5, 6].some((j) => Math.abs(a[j] - b[j]) > 1e-3);
			const sized = [7, 8, 9].some((j) => Math.abs(a[j] - b[j]) > 1e-3);
			const even = Math.abs(b[7] - b[8]) < 1e-4 && Math.abs(b[8] - b[9]) < 1e-4;
			const ok = mode === 'translate' ? moved && !turned && !sized : mode === 'rotate' ? turned && !moved && !sized : sized && even && !moved && !turned;
			h.check(!!k && ok, `${tag} 2 ${mode}: a drag on the knob is the tool's free gesture (${mode === 'translate' ? 'moves in the view' : mode === 'rotate' ? 'turns freely' : 'resizes evenly'}; moved ${moved}, turned ${turned}, resized ${sized}${sized ? ', even ' + even : ''})`);
			await page.evaluate((id) => {
				const s = window.__tp.test.v1;
				let g;
				s.objectsGroup.subscribe((v) => (g = v))();
				const o = g.getObjectByProperty('uuid', id);
				o.position.set(0, 0.6, 0);
				o.rotation.set(0, 0, 0);
				o.scale.set(1, 1, 1);
				o.updateMatrixWorld(true);
			}, boxId);
			await page.waitForTimeout(250);
		}

		// ---- 2b: the second press on the tool button shows every handle (all in one as built, the plain layout):
		// still reachable, each kind above its floor (thirteen handles in one gizmo cannot each have 44 px; named)
		await page.evaluate(() => window.__tp.test.v1.objectActions.setTransformMode('translate'));
		await page.waitForTimeout(450);
		const all = await page.evaluate(async () => {
			const s = window.__tp.test.v1;
			let tc, set;
			s.TControls.subscribe((v) => (tc = v))();
			(await s.gizmoPrefs).handleSet.subscribe((v) => (set = v))();
			return { set, touchTools: !!tc.touchTools, attached: !!tc.object };
		});
		h.check(all.set === 'all' && !all.touchTools && all.attached, `${tag} 2b a second press on the Move button shows all in one, every handle (${JSON.stringify(all)})`);
		if (process.env.GIZMO_SHOTS) await page.screenshot({ path: `${process.env.GIZMO_SHOTS}/touch-${tag.replace(/\s+/g, '-')}-all.png` });
		const m = await measure(page, HANDLES);
		for (const row of m.handles) console.log(`  ${tag} all: ${row.id.padEnd(10)} ${row.shown ? `aim (${row.x},${row.y}) takes ${row.taken ?? 'nothing'}, touch hit ${row.size} px, under ${row.under}` : 'not drawn (edge-on to the camera)'}`);
		const allShown = m.handles.filter((r) => r.shown);
		shown.push(...allShown);
		const missed = allShown.filter((r) => r.taken !== r.id);
		// one known exception in this view: the YZ plane square lies behind the X arrow's foot on screen, and the
		// arrow, nearer the press, takes it (the same for a mouse); it is named, not hidden
		const strays = missed.filter((r) => r.id !== 'planes:YZ');
		h.check(allShown.length >= 11 && strays.length === 0, `${tag} 2b a touch press on a drawn handle's aim point takes that handle (${allShown.length} drawn; taken by another: ${missed.map((r) => r.id + '->' + r.taken).join(', ') || 'none'})`);
		const below = allShown.filter((r) => r.taken === r.id && r.size < FLOOR[r.id.split(':')[0]]);
		h.check(below.length === 0, `${tag} 2b no handle's touch target fell under its measured floor (arrows ${FLOOR.arrows}, rings ${FLOOR.rings}, knob ${FLOOR.knob}, cubes ${FLOOR.cubes}, planes ${FLOOR.planes} px)${below.length ? ': ' + below.map((r) => r.id + ' ' + r.size) : ''}`);
		// back to the start: the third press hides the gizmo, the next brings the selection back on the tool's handles
		await page.evaluate(() => window.__tp.test.v1.objectActions.setTransformMode('translate'));
		await page.waitForTimeout(300);
		await page.evaluate(() => window.__tp.test.v1.objectActions.setTransformMode('translate'));
		await page.waitForTimeout(450);

		// ---- 3: nothing under chrome or a toast
		const covered = shown.filter((r) => r.under !== 'canvas');
		h.check(covered.length === 0, `${tag} 3 no handle sits under a toolbar, a bar or the selection strip (${covered.map((r) => r.id + ' under ' + r.under)})`);
		const toast = await page.evaluate(async (pts) => {
			const s = window.__tp.test.v1;
			s.showToast('Quality lowered to keep the frame rate');
			await new Promise((r) => setTimeout(r, 500));
			const cards = [...document.querySelectorAll('.tp-toast')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
			const hit = pts.filter((p) => cards.some((r) => p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom)).map((p) => p.id);
			return { cards: cards.map((r) => [r.left, r.top, r.width, r.height].map(Math.round)), hit };
		}, shown.map((r) => ({ id: r.id, x: r.x, y: r.y })));
		h.check(toast.cards.length >= 1 && toast.hit.length === 0, `${tag} 3 no handle sits under the toast band (toast at ${JSON.stringify(toast.cards[0] ?? null)}; under it: ${toast.hit})`);

		// ---- 5a, 1.92 C7 (addendum 3, the DCC convention): a style with axis handles shows no chips by default
		const off = await page.evaluate(() => ({ chip: !!document.querySelector('#gizmo-orient-chip'), pill: !!document.querySelector('#gizmo-chip-pill'), row: !!document.querySelector('#gizmo-axis-chips') }));
		h.check(!off.chip && !off.pill && !off.row, `${tag} 5a C7 the default style shows no chips under the gizmo (${JSON.stringify(off)})`);
		// opted in, Always open: on a folded phone the compact pill shows its lock half alone while the gizmo sits on its
		// line (r5 'narrow'), and this row is about the orientation chip itself
		await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).setGizmoChips('open'));
		// ---- 5: the orientation chip (opted in: the open row)
		await page.waitForTimeout(900); // the chip re-reads which side of the gizmo is free of chrome on a slow timer
		const chip = await page.evaluate(() => {
			const el = document.querySelector('#gizmo-orient-chip');
			const r = el?.getBoundingClientRect();
			if (!r) return null;
			const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return { x: r.left, y: r.top, w: r.width, h: r.height, onTop: !!top?.closest?.('#gizmo-orient-chip'), over: top ? top.tagName + (top.id ? '#' + top.id : '') + '.' + String(top.className ?? '').slice(0, 40) + ' [' + (top.textContent ?? '').trim().slice(0, 30) + ']' : 'nothing' };
		});
		const underChip = chip ? shown.filter((r) => r.x >= chip.x && r.x <= chip.x + chip.w && r.y >= chip.y && r.y <= chip.y + chip.h) : [];
		h.check(!!chip && chip.w >= 44 && chip.h >= 44 && underChip.length === 0, `${tag} 5 the orientation chip is a 44 px target and covers no handle (${chip ? Math.round(chip.w) + ' x ' + Math.round(chip.h) + ' at ' + Math.round(chip.x) + ',' + Math.round(chip.y) : 'not shown'}; covers ${underChip.map((r) => r.id)})`);
		h.check(!!chip && chip.onTop, `${tag} 5 ...and nothing of the app's chrome is over it: a press on it reaches it (on top: ${chip?.over ?? 'not shown'})`);

		// ---- 4: the puck is an option
		await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('C'));
		await page.waitForFunction(() => {
			let tc;
			window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			return tc?._face?.style === 'C';
		}, null, { timeout: 15000 }).catch(() => {});
		g = await gizmo(page);
		const puck = await page.evaluate(async () => {
			let tc;
			window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			tc.getHelper().updateMatrixWorld(true);
			const list = (await window.__tp.test.v1.gizmoFaces).describeFace(tc._face).filter((x) => x.visible);
			return { kinds: [...new Set(list.map((x) => x.kind))].sort(), axes: list.map((x) => x.mode + ':' + x.axis).sort() };
		});
		h.check(g.face === 'C' && g.stored === 'C', `${tag} 4 the puck is an option: chosen, it is drawn and stored for this device (${g.face}, stored ${g.stored})`);
		// the puck's own finding, from the live gizmo: until its disc is tapped it offers ONE move plane, ONE lift
		// axis, ONE turn axis and the even resize, i.e. no per-axis move / turn / resize to choose from
		h.check(puck.axes.join() === 'rotate:Y,scale:XYZ,translate:XZ,translate:Y', `${tag} 4 the puck, as drawn: slide on XZ, lift on Y, turn about Y, even resize; no other axis until its disc is tapped (${puck.axes})`);
		await page.evaluate(async () => (await window.__tp.test.v1.gizmoPrefs).gizmoStyle.set('B'));
		await h.closePeer(P);
	}

	// ---- 6: a fine pointer (a mouse) keeps the full all in one as built: every handle, the plain layout, no
	// tool-switch knob (ruling row 4)
	{
		const P = await h.setupPage(browser, 'desktop-mouse', { context: { viewport: { width: 1280, height: 800 } } });
		const page = P.page;
		await page.context().addInitScript(() => localStorage.removeItem('gizmoStyle'));
		await h.freshReload(P);
		await h.answerRestore(P).catch(() => {});
		await page.waitForTimeout(800);
		await page.evaluate(() => {
			const s = window.__tp.test.v1;
			s.commandsHandler.sceneCommand('/create Box 1 1 1');
			let g;
			s.objectsGroup.subscribe((v) => (g = v))();
			const box = g.children[g.children.length - 1];
			box.position.set(0, 0.6, 0);
			box.updateMatrixWorld(true);
			s.objectActions.selectObject(box.uuid);
		});
		await page.waitForFunction(() => {
			let tc;
			window.__tp.test.v1.TControls.subscribe((v) => (tc = v))();
			return !!tc?._face && !!tc.object;
		}, null, { timeout: 20000 }).catch(() => {});
		await page.waitForTimeout(600);
		const d = await page.evaluate(async () => {
			const s = window.__tp.test.v1;
			let tc, set;
			s.TControls.subscribe((v) => (tc = v))();
			(await s.gizmoPrefs).handleSet.subscribe((v) => (set = v))();
			tc.getHelper().updateMatrixWorld(true);
			const list = (await s.gizmoFaces).describeFace(tc._face).filter((x) => x.visible);
			const kinds = [...new Set(list.map((x) => x.kind))].sort().join();
			return { coarse: matchMedia('(pointer: coarse)').matches, set, touchTools: !!tc.touchTools, face: tc._face?.style, kinds, n: list.length };
		});
		h.check(!d.coarse && d.set === 'all' && !d.touchTools && d.face === 'B' && d.kinds === 'arrows,cubes,knob,planes,rings', `desktop 6 a mouse keeps all in one as built: every kind on one gizmo, the plain layout (${JSON.stringify(d)})`);
		await h.closePeer(P);
	}
	await h.finish(browser);
});
