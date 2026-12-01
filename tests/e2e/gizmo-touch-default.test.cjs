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
//   2  every handle is REACHABLE by a finger: a touch press on its aim point takes it, and its hit area is
//      MEASURED in CSS px (the smallest of six diameters through the aim point, with the gizmo's own pick and a
//      finger's 22 px slack). The table is printed every run. THE FINDING (see the PR): thirteen handles share
//      a gizmo about 200 px across, each press goes to the NEAREST one, so a finger's real target is smaller
//      than the 44 px each handle would have alone: on the folded phone 27 to 44 px for arrows and rings,
//      17 px for the centre knob, 9 px for a resize cube, 12 to 13 px for a plane square. The checks here hold
//      a FLOOR under each kind (what was measured, less a margin), so a change that shrinks one is caught; they
//      do not claim 44 px. GIZMO_TOUCH_SIZE=L and GIZMO_TOUCH_SET=tool re-measure the PR's two proposals.
//   3  no handle's aim point is under app chrome (the phone's bars, the selection strip) or under a toast
//   4  the puck is still there as an option: choosing it draws it, and it is stored for this device
//   5  the orientation chip is a 44 px target on a coarse pointer and covers no handle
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
/** each tool's own handles (GIZMO_TOUCH_SET=tool measures them one tool at a time) */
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

		// ---- 2: reachable by touch, sizes named
		let m = await measure(page, HANDLES);
		if (process.env.GIZMO_TOUCH_SET === 'tool') {
			// one tool's handles at a time (the second step of the tool button's cycle): what a finger gets then
			const rows = [];
			for (const [mode, kinds] of Object.entries(TOOL_HANDLES)) {
				await page.evaluate(async (md) => {
					const s = window.__tp.test.v1;
					// the mode is set directly: setTransformMode on the tool already in force is the repeat press,
					// which steps the cycle on to "hidden"
					let tc;
					s.TControls.subscribe((v) => (tc = v))();
					s.transformMode.set(md);
					tc.setMode(md);
					(await s.gizmoPrefs).handleSet.set('tool');
				}, mode);
				await page.waitForTimeout(400);
				const part = await measure(page, HANDLES.filter((x) => kinds.includes(x[0])));
				rows.push(...part.handles);
				m = { ...part, handles: rows };
			}
			await page.evaluate(async () => {
				const s = window.__tp.test.v1;
				let tc;
				s.TControls.subscribe((v) => (tc = v))();
				s.transformMode.set('translate');
				tc.setMode('translate');
				(await s.gizmoPrefs).handleSet.set('all');
			});
			await page.waitForTimeout(300);
		}
		console.log(`  ${tag}: canvas ${m.canvas[2]} x ${m.canvas[3]} css px, gizmo centre (${m.centre}), ${m.pxPerUnit} px per gizmo unit`);
		for (const row of m.handles) console.log(`  ${tag}: ${row.id.padEnd(10)} ${row.shown ? `aim (${row.x},${row.y}) takes ${row.taken ?? 'nothing'}, touch hit ${row.size} px, under ${row.under}` : 'not drawn (edge-on to the camera)'}`);
		const shown = m.handles.filter((r) => r.shown);
		const missed = shown.filter((r) => r.taken !== r.id);
		// one known exception in this view: the YZ plane square lies behind the X arrow's foot on screen, and the
		// arrow, nearer the press, takes it (the same for a mouse); it is named, not hidden
		const strays = missed.filter((r) => r.id !== 'planes:YZ');
		h.check(shown.length >= 11 && strays.length === 0, `${tag} 2 a touch press on a drawn handle's aim point takes that handle (${shown.length} drawn; taken by another: ${missed.map((r) => r.id + '->' + r.taken).join(', ') || 'none'})`);
		const reach = shown.filter((r) => r.size >= 44).map((r) => r.id + ' ' + r.size);
		const short = shown.filter((r) => r.size < 44).map((r) => r.id + ' ' + r.size);
		const below = shown.filter((r) => r.taken === r.id && r.size < FLOOR[r.id.split(':')[0]]);
		h.check(below.length === 0, `${tag} 2 no handle's touch target fell under its measured floor (arrows ${FLOOR.arrows}, rings ${FLOOR.rings}, knob ${FLOOR.knob}, cubes ${FLOOR.cubes}, planes ${FLOOR.planes} px)${below.length ? ': ' + below.map((r) => r.id + ' ' + r.size) : ''}`);
		console.log(`  ${tag}: 44 px or more by touch: ${reach.join(', ') || 'none'}`);
		console.log(`  ${tag}: UNDER 44 px by touch (the lane's finding, named in the PR): ${short.join(', ') || 'none'}`);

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

		// ---- 5: the orientation chip
		await page.waitForTimeout(900); // the chip re-reads which side of the gizmo is free of chrome on a slow timer
		const chip = await page.evaluate(() => {
			const el = document.querySelector('#gizmo-orient-chip');
			const r = el?.getBoundingClientRect();
			if (!r) return null;
			const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			return { x: r.left, y: r.top, w: r.width, h: r.height, onTop: !!top?.closest?.('#gizmo-orient-chip'), over: top ? top.tagName + (top.id ? '#' + top.id : '') : 'nothing' };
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
	await h.finish(browser);
});
