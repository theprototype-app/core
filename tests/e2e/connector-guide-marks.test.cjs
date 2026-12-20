// 108 U1b (lane 108-marks) — GUIDE MARKS through a real connector tab, against the fake relay.
//   1. show {guide_marks} asks NO question (claude:9 ruling 29 Nov, 108-grants-read): the first call draws, the app's
//      first marks show the one-time "Claude can draw guide marks" toast (the second call does not); the chip reads
//      "Claude's marks" with Clear; the answer says where each mark is
//   2. the marks take no clicks: every point of the layer is pointer-events none, and a click on the object under a
//      ring selects it (the click reached the viewport); a chrome control at a screen mark's point is what is hit
//   3. they follow: the view turns, the ring moves with the object; the object behind the camera = an edge arrow
//   4. hidden under a question card, an approval card and a dialog, and NOT back while it is open; back after
//   5. Esc clears, Clear clears, the timer clears (clear_after_s), a new call replaces, clear_guide_marks clears;
//      current = the numbered step drawn stronger
//   6. refusals: 13 marks, 81 characters, markup / a link / emoji, an unknown uuid, two anchors — nothing drawn
//   7. two tabs: B never has a mark; A sends no message about marks (every type A sent in the window is listed)
//   8. a recording of A holds no mark colour while the person's own screen shows the marks (counterfactual)
//   9. phone folded 390x844 and unfolded 718x587 with the forced (parked) toast: the chip and Clear are reachable
//      (elementFromPoint hits Clear, a tap clears)
//  10. (phase 2, run before 7) marks on controls through ui_tree's ids (a real read; 108-grants-read wires the resolver): the
//      interface layer sits over the panels and under the top bar / menus / dialogs / toasts; a click on the control under
//      a ring reaches it; the steps never advance on a press; the mark follows the control; hides under a question card;
//      a control gone = its mark gone, all gone = the set gone; a refused surface or an unknown id is refused
// Page B (section 7) is paused (206b94a5); A and the phone pages draw: the pause overlay is a dialog, under which the
// marks rightly hide. No string waitForFunction.
// Run: APP_URL='https://localhost:7380/' npm run e2e -- connector-guide-marks
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const { sleep: nap } = require('./helpers.cjs');

const marksUp = (page) => page.evaluate(() => !!document.querySelector('[data-guide-marks]'));
const dbg = (page) => page.evaluate(() => window.__tp.test.v1.showTool.guideMarksDebug());
const items = (page) =>
	page.evaluate(() =>
		[...document.querySelectorAll('[data-guide-marks] [data-mark]')].map((g) => {
			const b = (g.querySelector('path') ?? g).getBoundingClientRect();
			return { i: +g.getAttribute('data-mark'), edge: g.getAttribute('data-edge') === '1', x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2), w: Math.round(b.width), h: Math.round(b.height), dim: g.classList.contains('gm-dim'), strong: g.classList.contains('gm-strong') };
		})
	);
const pause = (page, on) => page.evaluate((on) => (on ? window.__tp.test.v1.overloadGuard.pauseRendering('e2e: guide marks, DOM only') : window.__tp.test.v1.overloadGuard.resumeRendering?.()), on);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'm' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 360);
	// the answer, or {error} for an error frame; marks are paced 12 a minute, so the suite resets that pacing per call
	const show = async (args) => {
		await page.evaluate(() => window.__tp.test.v1.showTool.marksPaceResetForTest());
		const r = await call('show', args);
		return r?.type === 'error' ? { error: r.error?.message ?? 'error' } : r?.result;
	};
	const turn = (pos, target) =>
		page.evaluate(
			({ pos, target }) => {
				const s = window.__tp.test.v1;
				let c, o;
				s.globalCamera.subscribe((v) => (c = v))();
				s.orbitControls.subscribe((v) => (o = v))();
				c.position.set(...pos);
				o?.target?.set?.(...target);
				o?.update?.();
				c.lookAt(...target);
				c.updateMatrixWorld();
			},
			{ pos, target }
		);

	// show's own kinds for this page (the section 6 pacing row opens a panel); the marks themselves ask nothing
	await page.evaluate(() => {
		const g = window.__tp.test.v1.showGrants;
		g.revokeAllGrants();
		localStorage.removeItem(g.MARKS_KEY);
		for (const k of ['panel', 'camera', 'code']) g.sessionAnswers.set(k + '\nClaude', 'session');
	});
	const toasts = () => page.evaluate(() => { let v; window.__tp.test.v1.toastStore.subscribe((x) => (v = x))(); return (v ?? []).map((t) => (typeof t === 'string' ? t : t?.text ?? '')); });
	const MARKS_TOAST = /^Claude can draw guide marks\. Turn off in Settings (▸|>) Privacy\.?$/;
	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Red cube', position: [0, 0.5, 0], color: '#cc2222' }] });
	const cube = made?.result?.created?.[0]?.uuid;
	h.check(!!cube, `a cube (${short(made)})`);
	// look at it from a known place (after the creation's own framing has finished)
	await nap(1200);
	await turn([0, 2, 6], [0, 0.5, 0]);
	await page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([], false));


	// ---- 1 no question: the marks, and the app's one-time toast ----------------------------------------------------
	const asked0 = await page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().asked);
	const t0 = (await toasts()).length;
	const drawn = await show({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', object: cube, n: 1, text: 'the red cube' }] } });
	h.check(drawn?.shown === 1 && !drawn.needsConfirm && drawn.life_s === 20 && drawn.marks?.[0]?.where === 'on screen', `no question: the first call draws one ring, 20 s, on screen (${short(drawn)})`);
	h.check((await page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().asked)) === asked0, 'nothing was asked');
	h.check((await toasts()).slice(t0).filter((t) => MARKS_TOAST.test(t)).length === 1, `the app's first marks show the one-time toast (${short((await toasts()).slice(t0))})`);
	await page.evaluate(() => window.__tp.test.v1.toastStore.set([]));
	await show({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', object: cube, n: 1, text: 'the red cube' }] } });
	h.check((await toasts()).filter((t) => MARKS_TOAST.test(t)).length === 0, 'the second call shows no toast');
	h.check(/never in a recording/.test(drawn?.seen ?? '') && /Esc clears/.test(drawn?.seen ?? ''), 'the answer says where they are seen and how they go');
	await h.eventually(() => marksUp(page), (v) => v === true, 'the marks layer is up', 5000);
	const chip = await page.evaluate(() => ({ text: document.querySelector('#guide-marks-chip')?.textContent?.replace(/\s+/g, ' ').trim(), clear: !!document.querySelector('#guide-marks-clear') }));
	h.check(/Claude's marks/.test(chip.text ?? '') && chip.clear, `the chip says "Claude's marks" with Clear (${short(chip)})`);
	const cubeAt = await h.projectPoint(page, [0, 0.5, 0]);
	const ring0 = (await items(page))[0];
	h.check(!!ring0 && !!cubeAt && Math.abs(ring0.x - cubeAt.x) < 40 && Math.abs(ring0.y - cubeAt.y) < 40, `the ring sits on the cube (${short({ ring0, cubeAt })})`);

	// ---- 2 no pointer events -------------------------------------------------------------------------------------
	const pe = await page.evaluate(() => {
		const layer = document.querySelector('[data-guide-marks]');
		const all = [layer, ...layer.querySelectorAll('*')];
		const live = all.filter((e) => getComputedStyle(e).pointerEvents !== 'none').length;
		// sample the ring's whole box: nothing the browser hits is inside the layer
		const b = layer.querySelector('[data-mark]').getBoundingClientRect();
		let inLayer = 0, n = 0;
		for (let i = 0; i <= 10; i++)
			for (let j = 0; j <= 10; j++) {
				const e = document.elementFromPoint(b.left + (b.width * i) / 10, b.top + (b.height * j) / 10);
				n++;
				if (e && layer.contains(e)) inLayer++;
			}
		return { live, inLayer, n };
	});
	h.check(pe.live === 0 && pe.inLayer === 0, `no element of the layer takes a pointer, and no hit lands in it (${short(pe)})`);

	await nap(300);
	const at = await h.projectPoint(page, [0, 0.5, 0]);
	await page.mouse.click(at.x, at.y);
	await h.eventually(
		() => page.evaluate(() => { let s; window.__tp.test.v1.selectedObject.subscribe((v) => (s = v))(); return s?.uuid ?? null; }),
		(sel) => sel === cube,
		'a click on the cube under the ring selects the cube (the click reached the viewport)',
		5000
	);
	await page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([], false));

	// a screen mark right on a chrome control: the control is what is hit
	const ctl = await page.evaluate(() => {
		const b = [...document.querySelectorAll('button')].find((e) => { const r = e.getBoundingClientRect(); return r.width > 10 && r.top > 40 && r.left > 40 && r.right < innerWidth - 40 && r.bottom < innerHeight - 40 && getComputedStyle(e).visibility !== 'hidden'; });
		if (!b) return null;
		const r = b.getBoundingClientRect();
		let c;
		window.__tp.test.v1.globalRenderer.subscribe((v) => (c = v.domElement.getBoundingClientRect()))();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2, sx: (r.left + r.width / 2 - c.left) / c.width, sy: (r.top + r.height / 2 - c.top) / c.height, id: b.id || b.getAttribute('aria-label') || b.textContent.trim().slice(0, 20) };
	});
	if (ctl) {
		const r = await show({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', screen: [ctl.sx, ctl.sy] }, { kind: 'label', screen: [ctl.sx, ctl.sy], text: 'here' }] } });
		h.check(r?.shown === 2, `two marks on a control's point (${short(r)})`);
		await nap(200);
		const hit = await page.evaluate((c) => { const e = document.elementFromPoint(c.x, c.y); const b = e?.closest('button'); return { tag: e?.tagName, inLayer: !!e?.closest('[data-guide-marks]'), id: b ? b.id || b.getAttribute('aria-label') || b.textContent.trim().slice(0, 20) : null }; }, ctl);
		h.check(!hit.inLayer && hit.id === ctl.id, `the control under the mark is what a click hits (${short({ hit, ctl: ctl.id })})`);
	}

	// ---- 3 they follow the view; off screen = an edge arrow ------------------------------------------------------
	await show({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', object: cube }, { kind: 'arrow', at: [0, 0.5, 0], text: 'look' }] } });
	await nap(200);
	const before = (await items(page))[0];
	await turn([3, 2, 5], [-2, 0.5, 0]);
	await nap(250);
	const after = (await items(page))[0];
	const cubeNow = await h.projectPoint(page, [0, 0.5, 0]);
	h.check(Math.abs(after.x - before.x) > 30 && Math.abs(after.x - cubeNow.x) < 40, `the ring moved with the cube as the view turned (${short({ before, after, cubeNow })})`);
	await turn([0, 0.5, 6], [0, 0.5, 20]);
	await nap(250);
	const behind = await items(page);
	h.check(behind.length === 2 && behind.every((it) => it.edge), `the cube behind the camera: both marks are edge arrows (${short(behind)})`);
	const placed = (await show({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'number', object: cube }] } }))?.marks?.[0]?.where;
	h.check(/off screen/.test(placed ?? ''), `the answer says it is off screen (${placed})`);
	await turn([0, 2, 6], [0, 0.5, 0]);

	// ---- 4 hidden under questions, approvals and dialogs ---------------------------------------------------------
	await show({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', object: cube }], clear_after_s: 60 } });
	await h.eventually(() => marksUp(page), (v) => v, 'marks up', 3000);
	// a real question card on the person's screen (personAsk, the same card every first-use question uses)
	await page.evaluate(() => { window.__q = window.__tp.test.v1.personAsk.askPerson('files', {}, { summary: 'e2e', prompt: 'Let e2e do a thing?', choices: [{ label: 'Allow', value: 'yes' }, { label: 'Deny', value: 'no', cancel: true }], apply: () => ({ ok: true }) }); });
	await nap(300);
	h.check(!(await marksUp(page)) && !(await page.evaluate(() => !!document.querySelector('#guide-marks-chip'))), 'a question card opens: every mark and the chip hide');
	await nap(1200);
	h.check(!(await marksUp(page)), 'and they do not come back while it is open');
	h.check(/question card/.test((await dbg(page)).hidden), 'the reason is the question card');
	await page.getByRole('button', { name: 'Deny', exact: true }).first().click();
	await h.eventually(() => marksUp(page), (v) => v, 'answered: the marks are back', 3000);
	await page.evaluate(() => window.__tp.test.v1.pendingApprovals.set([{ peerId: 'e2e-joiner', label: 'Ana' }]));
	await nap(300);
	h.check(!(await marksUp(page)), 'an approval card: hidden');
	await page.evaluate(() => window.__tp.test.v1.pendingApprovals.set([]));
	await h.eventually(() => marksUp(page), (v) => v, 'the approval gone: back', 3000);
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(true));
	await nap(300);
	h.check(!(await marksUp(page)), 'Settings (a dialog) open: hidden');
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	await h.eventually(() => marksUp(page), (v) => v, 'Settings closed: back', 3000);

	// ---- 5 the ways they go; numbered steps -----------------------------------------------------------------------
	await page.keyboard.press('Escape');
	await h.eventually(() => marksUp(page), (v) => v === false, 'Esc clears', 3000);
	await show({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', object: cube }] } });
	await h.eventually(() => marksUp(page), (v) => v, 'up again', 3000);
	await page.locator('#guide-marks-clear').click();
	await h.eventually(() => marksUp(page), (v) => v === false, 'Clear on the chip clears', 3000);
	const short2 = await show({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', object: cube }], clear_after_s: 2 } });
	h.check(short2?.life_s === 2, 'clear_after_s 2');
	await h.eventually(() => marksUp(page), (v) => v === false, 'gone by themselves after 2 s', 5000);
	const capped = await show({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', object: cube }], clear_after_s: 900 } });
	h.check(capped?.life_s === 120 && /at most 120/.test(capped?.note ?? ''), `900 s is held to 120 s and said so (${short(capped)})`);
	const steps = await show({
		action: 'guide_marks',
		guide_marks: { current: 2,
		marks: [
			{ kind: 'number', screen: [0.2, 0.3], n: 1, text: 'open Look' },
			{ kind: 'number', screen: [0.5, 0.3], n: 2, text: 'press Bake' },
			{ kind: 'number', screen: [0.8, 0.3], n: 3, text: 'wait' }
		] }
	});
	await nap(200);
	const st = await items(page);
	h.check(steps?.shown === 3 && steps.current === 2 && st.length === 3, `a new call replaces the set: three steps (${short(steps)})`);
	h.check(st[1]?.strong && !st[1]?.dim && st[0]?.dim && st[2]?.dim, `step 2 is drawn stronger, 1 and 3 fainter (${short(st)})`);
	h.check(/current/.test((await show({ action: 'guide_marks', guide_marks: { current: 5, marks: [{ kind: 'number', screen: [0.5, 0.5], n: 1 }] } }))?.error ?? ''), 'current must be one of the steps');
	const cl = await show({ action: 'clear_guide_marks' });
	h.check(cl?.cleared === true && !(await marksUp(page)), 'clear_guide_marks clears');
	h.check((await show({ action: 'clear_guide_marks' }))?.cleared === false, 'and says so when nothing was up');

	// ---- 6 refusals: nothing drawn ---------------------------------------------------------------------------------
	const refuse = async (marks, re, label) => {
		const r = await show({ action: 'guide_marks', guide_marks: { marks } });
		h.check(re.test(r?.error ?? '') && !(await marksUp(page)), `${label} (${short(r)})`);
	};
	await refuse(Array.from({ length: 13 }, () => ({ kind: 'number', screen: [0.5, 0.5] })), /at most 12 (marks|items)/, '13 marks are refused (the schema check, before the tab)');
	await refuse([{ kind: 'label', screen: [0.5, 0.5], text: 'x'.repeat(81) }], /at most 80 characters/, '81 characters are refused');
	await refuse([{ kind: 'label', screen: [0.5, 0.5], text: '<a href=x>here</a>' }], /plain words/, 'markup is refused');
	await refuse([{ kind: 'label', screen: [0.5, 0.5], text: 'see https://example.test' }], /no links/, 'a link is refused');
	await refuse([{ kind: 'label', screen: [0.5, 0.5], text: 'here \u{1F449}' }], /no emoji/, 'emoji are refused');
	await refuse([{ kind: 'ring', object: 'not-a-uuid' }], /no object/, 'an unknown uuid is refused');
	await refuse([{ kind: 'ring', object: cube, screen: [0.5, 0.5] }], /exactly one anchor/, 'two anchors are refused');
	await refuse([{ kind: 'ring', object: cube }, { kind: 'ring', control: 'whatever' }], /control/, 'a control anchor (phase 2) is refused here, and the good mark is not drawn alone');
	// pacing: 12 drawn calls a minute, their own (show's 6 are not spent)
	await page.evaluate(() => window.__tp.test.v1.showTool.marksPaceResetForTest());
	const paced = [];
	for (let i = 0; i < 13; i++) {
		const r = await call('show', { action: 'guide_marks', guide_marks: { marks: [{ kind: 'number', screen: [0.5, 0.5], n: i + 1 }] } });
		paced.push(r?.type === 'error' ? r.error?.message ?? 'error' : r?.result?.error ?? 'ok');
	}
	h.check(paced.slice(0, 12).every((x) => x === 'ok') && /marks are paced \(12 a minute\)/.test(paced[12]), `12 a minute, then paced (${short(paced.slice(10))})`);
	const panelsStill = await call('show', { action: 'panel', panel: { name: 'Objects' } });
	h.check(panelsStill?.type === 'result' && !/paced/.test(JSON.stringify(panelsStill)), `show's own pacing was not spent by the marks (${short(panelsStill)})`);
	await show({ action: 'clear_guide_marks' });

	// ---- 10 (phase 2) marks on controls, through the resolver seam ui_tree registers ----------------------------------
	// a real ui_tree read (the person's Always for `read` stands in for their press; connector-grants-read-108 proves the
	// question): two of the Inspector's buttons that are on screen, by their tree ids
	await page.evaluate((u) => {
		const s = window.__tp.test.v1;
		s.showGrants.setAlways('read', true, 'Claude');
		// the chat window off: narrowed for the "follows" row, its column lands over the Inspector (m2: the mark then
		// reads "not visible", which is right, but it is not the row's question)
		s.chatHidden.set('hidden');
		s.objectActions.applySelectionSet([u], false);
		s.inspectorClose.set(false);
		s.sidebars.toggleSidebar('right', true);
		s.showSidebar('properties', { focus: true });
	}, cube);
	await nap(900);
	const treeRead = await call('ui_tree', { panel: 'inspector' });
	const treeIds = (treeRead?.result?.nodes ?? []).filter((n) => n.role === 'button' || n.role === 'checkbox' || n.role === 'textbox').map((n) => n.id);
	const [c1, c2] = await page.evaluate((ids) => {
		const t = window.__tp.test.v1.uiStateTool.uiTreeDebug();
		const out = [];
		for (const id of ids) {
			const el = t.element(id);
			if (!el) continue;
			const r = el.getBoundingClientRect();
			const c = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
			if (r.width > 12 && r.height > 12 && r.top > 80 && r.bottom < innerHeight - 4 && c && (c === el || el.contains(c))) {
				el.setAttribute('data-e2e-ctl', id);
				out.push(id);
			}
			if (out.length === 2) break;
		}
		return out;
	}, treeIds);
	h.check(!!c1 && !!c2, `two visible Inspector controls from a ui_tree read (${c1}, ${c2}; ${treeIds.length} ids)`);
	const elOf = (id) => '[data-e2e-ctl="' + id + '"]';
	const boxOf = (id) => page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, elOf(id));
	const ui = await show({ action: 'guide_marks', guide_marks: { current: 1, marks: [{ kind: 'ring', control: c1, n: 1, text: 'open this' }, { kind: 'arrow', control: c2, n: 2, text: 'then this' }], clear_after_s: 60 } });
	h.check(ui?.shown === 2 && ui.marks.every((m) => m.where === 'on screen'), `two marks on controls, both on screen (${short(ui)})`);
	await nap(200);
	const uiLayer = await page.evaluate(() => { const l = document.querySelector('[data-guide-marks="ui"]'); return l ? { z: getComputedStyle(l).zIndex, pe: getComputedStyle(l).pointerEvents, n: l.querySelectorAll('[data-mark]').length } : null; });
	const zs = await page.evaluate(() => { const c = getComputedStyle(document.documentElement); return ['--z-side-panel', '--z-chrome-top', '--z-popover', '--z-modal', '--z-toast'].map((k) => parseFloat(c.getPropertyValue(k))); });
	h.check(!!uiLayer && uiLayer.n === 2 && uiLayer.pe === 'none' && +uiLayer.z > zs[0] && +uiLayer.z < zs[1], `the interface layer: over the panels, under the top bar, menus, dialogs and toasts, no pointer (${short({ uiLayer, zs })})`);
	const ringOn = (await items(page)).find((it) => it.i === 0);
	const at1 = await boxOf(c1);
	h.check(!!ringOn && Math.abs(ringOn.x - at1.x) < 30 && Math.abs(ringOn.y - at1.y) < 30, `the ring sits on ${c1} (${short({ ringOn, at1 })})`);
	const st2 = await items(page);
	h.check(st2[0]?.strong && st2[1]?.dim, 'step 1 is the strong one');
	// a click on the control under the ring reaches the control (stopped there so the app does nothing)
	await page.evaluate((sel) => {
		const el = document.querySelector(sel);
		window.__hit = null;
		const on = (e) => {
			window.__hit = (e.target.id || e.target.tagName) + (el.contains(e.target) ? ' (in the control)' : '');
			if (el.contains(e.target)) e.stopPropagation(), e.preventDefault();
			window.removeEventListener('click', on, true);
		};
		window.addEventListener('click', on, true);
	}, elOf(c1));
	await page.mouse.click(at1.x, at1.y);
	await h.eventually(() => page.evaluate(() => window.__hit), (v) => !!v, 'the click arrived', 3000);
	const got = await page.evaluate(() => window.__hit);
	h.check(/\(in the control\)/.test(got ?? ''), `a click on ${c1} under its ring reaches ${c1} (${got})`);
	h.check((await dbg(page)).current === 1, 'the steps never advance on a press: current is still 1');
	// the control moves (the window is resized): the mark follows
	const vp0 = page.viewportSize();
	await page.setViewportSize({ width: vp0.width - 160, height: vp0.height - 60 });
	await nap(500);
	const moved = await boxOf(c1);
	const ringMoved = (await items(page)).find((it) => it.i === 0);
	const why = async (id) => page.evaluate((a) => { const [id, sel] = a; const R = window.__tp.test.v1.uiStateTool.controlResolver; const el = document.querySelector(sel); const r = el?.getBoundingClientRect(); const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null; return { check: R.check(id), same: R.element(id) === el, hit: hit ? hit.tagName + '#' + hit.id + '.' + String(hit.className).slice(0, 40) : null, dbg: window.__tp.test.v1.showTool.guideMarksDebug() }; }, [id, elOf(id)]);
	h.check(!!ringMoved && Math.abs(ringMoved.x - moved.x) < 30 && Math.abs(ringMoved.y - moved.y) < 30, `the ring follows ${c1} when its panel moves (${short({ ringMoved, moved, why: ringMoved ? null : await why(c1) })})`);
	await page.setViewportSize(vp0);
	await nap(300);
	// a question card: the interface marks hide too
	await page.evaluate(() => { window.__q2 = window.__tp.test.v1.personAsk.askPerson('files', { n: 2 }, { summary: 'e2e', prompt: 'Let e2e do another thing?', choices: [{ label: 'Allow', value: 'yes' }, { label: 'Deny', value: 'no', cancel: true }], apply: () => ({ ok: true }) }); });
	await nap(300);
	h.check(!(await page.evaluate(() => !!document.querySelector('[data-guide-marks]'))), 'a question card: the marks on controls hide as well');
	await page.getByRole('button', { name: 'Deny', exact: true }).first().click();
	await h.eventually(() => marksUp(page), (v) => v, 'back after the card', 3000);
	// the control goes: its mark goes; when every anchor is gone, the set and the chip go
	await page.evaluate((sel) => (document.querySelector(sel).style.display = 'none'), elOf(c2));
	await nap(400);
	const one = await items(page);
	h.check(one.length === 1 && one[0].i === 0, `${c2} gone: its mark is gone, the other stays (${short({ one, why: one.length ? null : await why(c1) })})`);
	await page.evaluate((sel) => (document.querySelector(sel).style.display = 'none'), elOf(c1));
	await h.eventually(() => page.evaluate(() => !!document.querySelector('#guide-marks-chip')), (v) => v === false, 'both controls gone: the set and the chip go', 3000);
	h.check((await dbg(page)).cleared.gone >= 1, 'cleared as "gone"');
	await page.evaluate(([a, b]) => { document.querySelector(a).style.display = ''; document.querySelector(b).style.display = ''; }, [elOf(c1), elOf(c2)]);
	// ---- 11 (card-ai-screen-marks) a path: a hand-drawn line under a control, and one across the view --------------
	const pathAns = await show({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'path', control: c1, points: [[0, 1.2], [0.5, 1.25], [1, 1.2]], head: true, text: 'this row' }, { kind: 'path', points: [[0.2, 0.3], [0.5, 0.25], [0.8, 0.3]] }], clear_after_s: 30 } });
	h.check(pathAns?.shown === 2 && pathAns.marks.every((m) => m.kind === 'path' && m.where === 'on screen'), `two paths drawn, both on screen (${short(pathAns)})`);
	const c1Box = await page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; }, elOf(c1));
	const pathGroups = await page.evaluate(() => [...document.querySelectorAll('[data-guide-marks] [data-mark]')].map((g) => ({ i: +g.getAttribute('data-mark'), paths: g.querySelectorAll('path').length, text: g.querySelector('text')?.textContent ?? '', pe: getComputedStyle(g).pointerEvents, svg: g.ownerSVGElement?.parentElement?.className ?? '' })));
	const under = (await items(page)).find((it) => it.i === 0);
	h.check(!!under && Math.abs(under.x - (c1Box.l + c1Box.w / 2)) < 16 && under.y > c1Box.t + c1Box.h * 0.95 && under.y < c1Box.t + c1Box.h * 1.6 && under.w > c1Box.w * 0.8 && under.w < c1Box.w * 1.4, `the line sits under ${c1}, its width (${short({ under, c1Box })})`);
	const g0 = pathGroups.find((g) => g.i === 0), g1 = pathGroups.find((g) => g.i === 1);
	h.check(g0?.paths === 4 && g0.text === 'this row' && g1?.paths === 2 && !g1.text, `a halo and ink line each, a head on the first, its words at the end (${short(pathGroups)})`);
	h.check(!!g0 && !!g1 && g0.svg !== g1.svg, `the control's line is on the interface layer, the view's on the view layer (${short(pathGroups)})`);
	await page.evaluate(() => { window.__q3 = window.__tp.test.v1.personAsk.askPerson('files', { n: 3 }, { summary: 'e2e', prompt: 'Let e2e do a third thing?', choices: [{ label: 'Allow', value: 'yes' }, { label: 'Deny', value: 'no', cancel: true }], apply: () => ({ ok: true }) }); });
	await nap(300);
	h.check(!(await marksUp(page)), 'a question card: the paths hide');
	await page.getByRole('button', { name: 'Deny', exact: true }).first().click();
	await h.eventually(() => marksUp(page), (v) => v, 'the paths are back after the card', 3000);
	// a card that asks without being modal (role alertdialog, e.g. Allow everything): every mark hides while it is up
	await page.evaluate(() => { const d = document.createElement('div'); d.id = 'e2e-alert'; d.setAttribute('role', 'alertdialog'); d.textContent = 'e2e asks'; Object.assign(d.style, { position: 'fixed', top: '4px', right: '4px', width: '120px', height: '40px' }); document.body.appendChild(d); });
	await nap(300);
	h.check(!(await marksUp(page)) && /asks the person/.test((await dbg(page)).hidden), `an alert card (not modal): the marks hide (${short((await dbg(page)).hidden)})`);
	await page.evaluate(() => document.getElementById('e2e-alert').remove());
	await h.eventually(() => marksUp(page), (v) => v, 'back after the alert card', 3000);
	// a refused control (data-tree-skip, as the trust block and the bypass badge) right under the line: that path is not drawn
	await page.evaluate((b) => { const d = document.createElement('div'); d.id = 'e2e-skip'; d.setAttribute('data-tree-skip', ''); Object.assign(d.style, { position: 'fixed', left: b.l + 'px', top: b.t + b.h * 1.3 + 'px', width: b.w + 'px', height: '12px', pointerEvents: 'none' }); document.body.appendChild(d); }, c1Box);
	await nap(300);
	const blocked = await page.evaluate(() => window.__tp.test.v1.showTool.guideMarksDebug && [...document.querySelectorAll('[data-guide-marks] [data-mark]')].map((g) => +g.getAttribute('data-mark')));
	h.check(Array.isArray(blocked) && !blocked.includes(0) && blocked.includes(1), `the line that would touch a refused control is not drawn, the other stays (${short(blocked)})`);
	await page.evaluate(() => document.getElementById('e2e-skip').remove());
	// a control refused by its id alone (no attribute: "invite"), under the line: not drawn either (ui_tree's own rule)
	await page.evaluate((b) => { const d = document.createElement('button'); d.id = 'invite-e2e'; d.textContent = 'x'; Object.assign(d.style, { position: 'fixed', left: b.l + 'px', top: b.t + b.h * 1.3 + 'px', width: b.w + 'px', height: '12px', pointerEvents: 'none', zIndex: '1' }); document.body.appendChild(d); }, c1Box);
	await nap(500);
	const byId = await page.evaluate(() => [...document.querySelectorAll('[data-guide-marks] [data-mark]')].map((g) => +g.getAttribute('data-mark')));
	h.check(!byId.includes(0) && byId.includes(1), `a control ui_tree refuses by id under the line: the line is not drawn (${short(byId)})`);
	await page.evaluate(() => document.getElementById('invite-e2e').remove());
	await h.eventually(() => page.evaluate(() => [...document.querySelectorAll('[data-guide-marks] [data-mark]')].map((g) => +g.getAttribute('data-mark')).includes(0)), (v) => v, 'the line is back once the refused control is gone', 3000);
	await show({ action: 'clear_guide_marks' });
	await refuse([{ kind: 'path', points: [[0.5, 0.5]] }], /points/, 'a path of one point is refused');
	await refuse([{ kind: 'path', control: c1, points: [[0, 0], [1.8, 0]] }], /control's box/, 'a path reaching more than half its control beyond it is refused');
	await refuse([{ kind: 'path', object: cube, points: [[0, 0], [1, 1]] }], /no object, at or screen/, 'a path on an object is refused');
	await refuse(Array.from({ length: 4 }, () => ({ kind: 'path', points: Array.from({ length: 32 }, (_, k) => [k / 32, 0.5]) })), /points in one set/, '128 path points in one set are refused (96 at most)');
	// refused targets: nothing drawn
	await refuse([{ kind: 'ring', control: 'settings#ai-key' }], /no control/, 'an id made up to look like a refused surface is not a mark target');
	await refuse([{ kind: 'ring', control: 'inspector#no-such-control' }], /no control/, 'a made-up control id is refused (only ids a ui_tree read issued)');
	// the Guide marks switch off: marks refuse and say so
	await page.evaluate(() => window.__tp.test.v1.showGrants.setMarksEnabled('Claude', false));
	await refuse([{ kind: 'ring', control: c1 }], /turned Guide marks off for Claude/, 'Guide marks off in Settings ▸ Privacy: refused and said so');
	await page.evaluate(() => { const g = window.__tp.test.v1.showGrants; g.setMarksEnabled('Claude', true); g.revokeGrant('read', 'Claude'); });

	// ---- 7 two tabs: nothing on B, no message about marks from A ---------------------------------------------------
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await h.eventually(() => B.page.evaluate(() => { let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); return p?.openedPeers?.size ?? 0; }), (n) => n > 0, 'B is connected to A', 30000);
	await pause(B.page, true);
	await page.evaluate(() => {
		let p;
		window.__tp.test.v1.peers.subscribe((v) => (p = v))();
		window.__sent = [];
		const note = (d) => { for (const it of d?.type === 'batch' && Array.isArray(d.items) ? d.items : [d]) window.__sent.push(String(it?.type ?? typeof it)); };
		for (const k of ['send', 'broadcast']) { const f = p[k].bind(p); p[k] = (d, o) => (note(d), f(d, o)); }
		const st = p.sendTo.bind(p);
		p.sendTo = (id, c, d) => (note(d), st(id, c, d));
	});
	const two = await show({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', object: cube, n: 1, text: 'here' }, { kind: 'arrow', at: [1, 0.5, 0] }] } });
	h.check(two?.shown === 2 && (await marksUp(page)), 'A: marks up with B in the session');
	await nap(1500);
	await page.keyboard.press('Escape');
	await nap(300);
	const sent = await page.evaluate(() => [...new Set(window.__sent)]);
	h.check(!sent.some((t) => /mark|guide/i.test(t)), `A sent no message about marks (types in the window: ${sent.join(', ') || 'none'})`);
	const onB = await B.page.evaluate(() => ({ layer: !!document.querySelector('[data-guide-marks], #guide-marks-host, #guide-marks-chip') }));
	h.check(!onB.layer, 'B never has a mark, a chip or the layer');

	// ---- 8 a recording of A holds no mark ---------------------------------------------------------------------------

	await show({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', object: cube, n: 1, text: 'the red cube' }, { kind: 'arrow', object: cube }, { kind: 'label', screen: [0.5, 0.2], text: 'over here' }], clear_after_s: 60 } });
	await nap(400);
	// the counterfactual: the person's own screen does show the mark colour
	const accentShare = async (png) =>
		page.evaluate(async (b64) => {
			const img = new Image();
			img.src = 'data:image/png;base64,' + b64;
			await img.decode();
			const c = document.createElement('canvas');
			c.width = img.width;
			c.height = img.height;
			const x = c.getContext('2d');
			x.drawImage(img, 0, 0);
			const d = x.getImageData(0, 0, c.width, c.height).data;
			let n = 0;
			for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 255) + Math.abs(d[i + 1] - 122) + Math.abs(d[i + 2] - 69) < 40) n++;
			return n;
		}, png.toString('base64'));
	const screenAccent = await accentShare(await page.screenshot());
	h.check(screenAccent > 200, `the person's screen shows the marks (${screenAccent} mark-coloured pixels)`);
	const take = await page.evaluate(async () => {
		const t = window.__tp.test.v1;
		const ok = await t.recording.startRecording({ mode: 'turntable', duration: 1.5, resolution: '720p' });
		if (!ok) { let s; t.recordingStores.recordingState.subscribe((v) => (s = v))(); return { ok, error: s.error }; }
		const s = await new Promise((resolve) => { const stop = t.recordingStores.recordingState.subscribe((v) => { if (v.status === 'done' || v.status === 'error') queueMicrotask(() => (stop(), resolve(v))); }); });
		if (!s.result?.blob) return { ok, status: s.status, error: s.error };
		const v = document.createElement('video');
		v.muted = true;
		v.src = URL.createObjectURL(s.result.blob);
		await new Promise((r) => v.addEventListener('loadeddata', r, { once: true }));
		let accent = 0, drawn = 0, frames = 0;
		for (const at of [0.2, 0.6, 1.0]) {
			v.currentTime = Math.min(at, (s.result.durationMs ?? 1500) / 1000 - 0.05);
			await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
			const c = document.createElement('canvas');
			c.width = 640;
			c.height = 360;
			const x = c.getContext('2d');
			x.drawImage(v, 0, 0, 640, 360);
			const d = x.getImageData(0, 0, 640, 360).data;
			frames++;
			for (let i = 0; i < d.length; i += 4) {
				if (Math.abs(d[i] - 255) + Math.abs(d[i + 1] - 122) + Math.abs(d[i + 2] - 69) < 40) accent++;
				if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 24) drawn++;
			}
		}
		return { ok, status: s.status, frames, accent, drawnShare: drawn / (frames * 640 * 360) };
	});
	h.check(take.status === 'done' && take.drawnShare > 0.01, `a recording was made while the marks were up (${short(take)})`);
	h.check(take.accent === 0 && (await dbg(page)).up, `the recording holds no mark colour (${take.accent}) while the marks are still up on the person's screen`);
	await page.evaluate(() => window.__tp.test.v1.recording.resetRecording?.());
	await show({ action: 'clear_guide_marks' });
	await h.closePeer(B);
	await h.closePeer(A);

	// ---- 9 phone sizes: the chip and Clear stay reachable with the forced toast --------------------------------------
	for (const vp of [{ name: 'folded', width: 390, height: 844 }, { name: 'unfolded', width: 718, height: 587 }]) {
		const P = await h.setupPage(browser, vp.name, { context: { hasTouch: true, isMobile: true, deviceScaleFactor: 2.6, viewport: { width: vp.width, height: vp.height } } });
		const pg = P.page;

		await pg.evaluate(() => window.__tp.test.v1.objectListClose.set(false));
		await nap(800);
		await pg.evaluate(async () => {
			const s = window.__tp.test.v1;
			s.showGrants.allowForSession('panel', 'Claude');
			await s.showTool.showTool({ action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', screen: [0.5, 0.5], n: 1, text: 'here' }, { kind: 'label', screen: [0.1, 0.1], text: 'top left' }], clear_after_s: 60 } }, { by: 'Claude' });
			// the forced toast (parked-toast's auto-quality card)
			s.showToastById('auto-quality', 'Lowered particles to keep it smooth', [{ label: 'Keep full quality', action: () => {} }]);
		});
		await nap(600);
		const reach = await pg.evaluate(() => {
			const b = document.querySelector('#guide-marks-clear');
			if (!b) return null;
			const r = b.getBoundingClientRect();
			const at = [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5]].map(([fx, fy]) => document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy));
			const pts = at.map((e) => e?.closest('#guide-marks-clear') === b);
			const over = at.filter((e, i) => !pts[i]).map((e) => (e ? e.tagName + '#' + e.id + '.' + String(e.className).slice(0, 40) + ' "' + (e.textContent || '').slice(0, 30) + '"' : null));
			const chip = document.querySelector('#guide-marks-chip').getBoundingClientRect();
			const toast = [...document.querySelectorAll('.tp-toast, [class*=toast]')].filter((e) => /Lowered/.test(e.textContent || '')).pop()?.getBoundingClientRect();
			const overlap = !!toast && !(chip.right <= toast.left || chip.left >= toast.right || chip.bottom <= toast.top || chip.top >= toast.bottom);
			return { pts, over, toasts: [...document.querySelectorAll('.tp-toast')].map((t) => (t.textContent || '').slice(0, 40)), inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, h: Math.round(r.height), w: Math.round(r.width), overlap, chip: [Math.round(chip.left), Math.round(chip.top), Math.round(chip.width), Math.round(chip.height)], toast: toast ? [Math.round(toast.left), Math.round(toast.top), Math.round(toast.width), Math.round(toast.height)] : null };
		});
		h.check(!!reach && reach.inView && reach.pts.every(Boolean) && !reach.overlap, `[${vp.name}] the chip and Clear are on screen, uncovered, apart from the forced toast (${short(reach)})`);
		const box = await pg.locator('#guide-marks-clear').boundingBox();
		await pg.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
		await h.eventually(() => marksUp(pg), (v) => v === false, `[${vp.name}] a tap on Clear clears`, 3000);
		await h.closePeer(P);
	}
	await h.finish(browser);
});
