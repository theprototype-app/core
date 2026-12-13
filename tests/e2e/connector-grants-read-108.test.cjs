// 108 (lane 108-grants-read, claude:9 ruling 29 Nov) — CONSENT FOR THE INTERFACE TREE AND THE GUIDE MARKS, through a
// real connector tab (the fake relay). One page: nothing here is sent to anyone (108-tree's suite holds the two-tab
// wire row), and nothing asserts a frame, so the page stops drawing (the 206b94a5 pattern).
//   1. the tab answers ui_tree and show {point}
//   2. THE PROOF ROW: a grant saved on 1.87.0 (Allow everything: panel, camera, code, plus undo) does NOT cover `read`:
//      the first ui_tree asks on its own card, in its own words, and reads nothing until answered; No refuses after
//   3. Always: the tree answers, Settings > Privacy shows "See the controls in my open panels" switched on, the grant
//      list names it; secret fields read "(hidden)" whatever is granted; a look-only connection may read
//   4. show {point} asks nothing: a made-up id is refused; a tree id rings; the app's first ring shows the one-time toast,
//      the second does not; a look-only connection may not ring
//   5. Settings > Privacy > Guide marks from Claude OFF: show {point} refuses and says so, no ring; ON again: it rings;
//      Revoke all leaves the switch alone; the read switch off asks again
//   6. 107b-int-3 (claude:9's #697 rows): with only the play grant, the tree ASKS; guide marks on screen HIDE while the
//      read card itself is open, and are back once it is answered
// Run: APP_URL='https://theprototype.app:7410/' node tests/e2e/connector-grants-read-108.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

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
		const id = 'g' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 320);
	const err = (r) => String(r?.error?.message ?? r?.result?.error ?? '');
	const res = (r) => r?.result ?? {};
	const answerAsk = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if ((await btn.isVisible().catch(() => false)) && (await btn.dispatchEvent('click', {}, { timeout: 3000 }).then(() => true, () => false))) return 'clicked';
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
	const toasts = () =>
		page.evaluate(() => {
			let v;
			window.__tp.test.v1.toastStore.subscribe((x) => (v = x))();
			return (v ?? []).map((t) => (typeof t === 'string' ? t : t?.text ?? ''));
		});
	const MARKS_TOAST = /^Claude can draw guide marks\. Turn off in Settings (▸|>) Privacy\.?$/;
	const ringUp = () => page.evaluate(() => !!document.querySelector('.tp-point-ring'));

	// a clean device, then what 1.87.0 wrote for a person who answered Always on show's combined card and on Undo
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
		localStorage.removeItem(s.showGrants.MARKS_KEY);
		localStorage.setItem(s.showGrants.GRANTS_KEY, JSON.stringify({ Claude: ['panel', 'camera', 'code', 'undo'] }));
		s.inspectorClose.set(false);
		s.sidebars.toggleSidebar('right', true);
		s.showSidebar('properties', { focus: true });
	});
	// something in the Inspector to read
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const o = s.addObjects.spawnAtPoint('/create box', [1, 0.5, 0]);
		if (o) s.objectActions.applySelectionSet([o.uuid], false);
		/** @type {any} */ (window).__grBox = o?.uuid ?? null;
	});
	await page.waitForTimeout(1200);
	await page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: connector-grants-read-108 asserts no frame'));

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. the tab answers the two tools ===');
	const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
	h.check(hello?.tools?.includes('ui_tree') && hello?.tools?.includes('show') && !hello?.tools?.includes('point' + '_at'), 'the connector tab answers ui_tree and show (the ring is its action)');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. a 1.87.0 grant does not cover read ===');
	const saved = await page.evaluate(() => ['panel', 'camera', 'code', 'undo', 'read'].map((k) => window.__tp.test.v1.showGrants.alwaysAllowed(k, 'Claude')));
	h.check(JSON.stringify(saved) === '[true,true,true,true,false]', `the 1.87.0 store holds Always for panel, camera, code and undo, not read (${short(saved)})`);
	const before = (await toasts()).length;
	const ask = await call('ui_tree', { panel: 'inspector' });
	h.check(res(ask).needsConfirm === true && !res(ask).nodes && res(ask).summary === 'see the names and values of controls in your open panels', `the first read asks, on its own question, and reads nothing (${short(ask)})`);
	h.check(JSON.stringify(res(ask).choices) === '["Always","This time","No"]', 'Always / This time / No');
	const card = (await toasts()).slice(before).find((t) => /names and values/.test(t)) ?? '';
	h.check(/^Let Claude see the names and values of controls in your open panels\? Secret fields stay hidden/.test(card) && !/open and close|move your view|open code|Undo/.test(card), `the card names only the read, never show's kinds (${short(card)})`);
	h.check((await answerAsk('No')) !== 'none', 'the person answers No');
	const no = await call('ui_tree', { panel: 'inspector', confirmId: res(ask).confirmId, wait: 10 });
	h.check(res(no).cancelled === true, `No: nothing read (${short(no)})`);
	const denied = await call('ui_tree', { panel: 'inspector' });
	h.check(/said no/.test(err(denied)) && !res(denied).nodes, `after No the next read is refused and says so (${short(denied)})`);
	await page.evaluate(() => window.__tp.test.v1.showGrants.sessionAnswers.clear());

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. Always, Privacy, secrets, look-only ===');
	const ask2 = await call('ui_tree', { panel: 'inspector' });
	h.check(res(ask2).needsConfirm === true, 'asked again after the page forgot the No');
	await answerAsk('Always');
	const read = await call('ui_tree', { panel: 'inspector', confirmId: res(ask2).confirmId, wait: 10 });
	const nodes = res(read).nodes ?? [];
	h.check(nodes.length > 3 && nodes.every((n) => typeof n.id === 'string' && n.id.startsWith('inspector')), `Always: the Inspector's controls come back (${nodes.length}: ${short(nodes.slice(0, 3))})`);
	const grants = await page.evaluate(() => window.__tp.test.v1.showGrants.showGrants());
	h.check(grants.some((g) => g.kind === 'read' && g.answer === 'always' && g.app === 'Claude' && /names and values/.test(g.what)), `the grants list names it (${short(grants.filter((g) => g.kind === 'read'))})`);
	const again = await call('ui_tree', { panel: 'inspector' });
	h.check(Array.isArray(res(again).nodes) && !res(again).needsConfirm, 'no second question');
	// secret fields stay hidden with read granted
	const SECRET = 'sk-GRANTED-108-' + Date.now();
	await page.evaluate((v) => {
		const root = document.querySelector('#inspector[aria-label="Properties"]');
		const box = document.createElement('div');
		box.id = 'e2e-secrets-108';
		for (const [type, label] of [['password', 'Room password'], ['text', 'API key'], ['text', 'Invite code']]) {
			const el = document.createElement('input');
			el.type = type;
			el.setAttribute('aria-label', label);
			el.value = v;
			box.appendChild(el);
		}
		root?.prepend(box);
	}, SECRET);
	const sec = await call('ui_tree', { panel: 'inspector' });
	const secret = (res(sec).nodes ?? []).filter((n) => ['Room password', 'API key', 'Invite code'].includes(n.name));
	h.check(secret.length === 3 && secret.every((n) => n.value === '(hidden)') && !JSON.stringify(sec).includes(SECRET), `granted or not, secret fields read (hidden) (${short(secret)})`);
	await page.evaluate(() => document.getElementById('e2e-secrets-108')?.remove());
	const look = await call('ui_tree', { panel: 'inspector' }, 'read');
	h.check(Array.isArray(res(look).nodes), `a look-only connection may read the tree (${short(look).slice(0, 120)})`);

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. show {point}: no question, one toast ===');
	const asksBefore = await page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().asked);
	const tm = (await toasts()).length;
	const madeUp = await call('show', { action: 'point', point: { id: 'inspector#made-up-108' } });
	h.check(/no control/.test(err(madeUp)) && !(await ringUp()), `a made-up id is refused, no ring (${short(madeUp)})`);
	h.check((await toasts()).slice(tm).filter((t) => MARKS_TOAST.test(t)).length === 0, 'a refused point spends no toast');
	const target = nodes.find((n) => n.role === 'button') ?? nodes[0];
	const t0 = (await toasts()).length;
	const ring = await call('show', { action: 'point', point: { id: target.id } });
	h.check(res(ring).ringed === true || res(ring).scrolledOut === true, `a tree id rings (${short(ring)})`);
	const first = (await toasts()).slice(t0).filter((t) => MARKS_TOAST.test(t));
	h.check(first.length === 1, `the app's first ring shows the one-time toast (${short((await toasts()).slice(t0))})`);
	await page.waitForTimeout(2300);
	const t1 = (await toasts()).length;
	await call('show', { action: 'point', point: { id: target.id } });
	h.check((await toasts()).slice(t1).filter((t) => MARKS_TOAST.test(t)).length === 0, 'the second ring shows no toast');
	h.check((await page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().asked)) === asksBefore, 'show {point} asked no question');
	const lookRing = await call('show', { action: 'point', point: { id: target.id } }, 'read');
	h.check(!!lookRing?.error, `a look-only connection may not ring (${short(lookRing)})`);
	// 2.0 (AGEN-15): screenshot's photo mode keeps take_photo's tier, checked per mode: a look-only connection is refused
	// a photo that saves and a film with the same sentence as before; the plain picture stays a read
	const PHOTO_REFUSED = 'This connection has read-only access (session:read), so screenshot {mode: "photo"} was not run.';
	const lookSave = await call('screenshot', { mode: 'photo', save: true }, 'read');
	const lookFilm = await call('screenshot', { mode: 'photo', video: { sequence: 'Any' } }, 'read');
	h.check(err(lookSave) === PHOTO_REFUSED && err(lookFilm) === PHOTO_REFUSED, `a look-only connection may not take a saved photo or film (${short([lookSave, lookFilm])})`);
	const lookShot = await call('screenshot', { view: 'iso', size: 128 }, 'read');
	h.check(!lookShot?.error && !!res(lookShot).image, `a look-only connection still gets the plain picture (${short(lookShot).slice(0, 120)})`);
	await page.waitForTimeout(2300);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 5. Settings > Privacy ===');
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(true));
	await page.locator('#settings-search').waitFor({ state: 'visible', timeout: 15000 });
	await page.fill('#settings-search', 'guide marks');
	const marksToggle = page.locator('#guide-marks-claude');
	await marksToggle.waitFor({ state: 'attached', timeout: 10000 });
	const row = await page.evaluate(() => document.getElementById('row-guide-marks-claude')?.textContent ?? '');
	h.check(/Guide marks from Claude/.test(row), `Privacy has "Guide marks from Claude" (${short(row.slice(0, 120))})`);
	const isOn = (sel) => page.evaluate((s) => { const el = document.querySelector(s); return el?.getAttribute('aria-pressed') ?? ''; }, sel);
	h.check((await isOn('#guide-marks-claude')) === 'true', 'on by default');
	await marksToggle.dispatchEvent('click');
	await page.waitForTimeout(300);
	h.check((await page.evaluate(() => window.__tp.test.v1.showGrants.marksEnabled('Claude'))) === false, 'the person switches it off');
	await page.fill('#settings-search', 'controls in my open panels');
	await page.locator('#show-allow-read').waitFor({ state: 'attached', timeout: 10000 });
	h.check((await isOn('#show-allow-read')) === 'true', 'Privacy shows "See the controls in my open panels" on (the Always)');
	// followups: "Nothing yet" shows only while nothing is granted (the Guide marks switch is not a grant)
	await page.fill('#settings-search', 'nothing yet');
	await page.waitForTimeout(500);
	h.check((await page.locator('#row-grants-none').count()) === 0, 'with an Always granted, "Nothing yet" is not shown');
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	await page.waitForTimeout(400);
	const off = await call('show', { action: 'point', point: { id: target.id } });
	h.check(/turned Guide marks off for Claude/.test(err(off)) && !(await ringUp()), `off: show {point} refuses and says so, no ring (${short(off)})`);
	await page.evaluate(() => window.__tp.test.v1.showGrants.revokeAllGrants());
	h.check((await page.evaluate(() => window.__tp.test.v1.showGrants.marksEnabled('Claude'))) === false, 'Revoke all leaves the Guide marks switch alone');
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(true));
	await page.locator('#settings-search').waitFor({ state: 'visible', timeout: 15000 });
	await page.fill('#settings-search', 'nothing yet');
	await page.locator('#row-grants-none').waitFor({ state: 'attached', timeout: 10000 });
	h.check(true, 'with nothing granted (Guide marks row still there), "Nothing yet" shows');
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	const afterRevoke = await call('ui_tree', { panel: 'inspector' });
	h.check(res(afterRevoke).needsConfirm === true, 'after Revoke all the read asks again');
	await page.evaluate(() => window.__tp.test.v1.showGrants.setMarksEnabled('Claude', true));
	const back = await call('show', { action: 'point', point: { id: target.id } });
	h.check(res(back).ringed === true || res(back).scrolledOut === true, `on again: it rings (${short(back)})`);
	h.check((await toasts()).filter((t) => MARKS_TOAST.test(t)).length <= 1, 'still no second toast');

	// ---- 6 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 6. play alone does not cover read; marks hide under the read card ===');
	// 5 ends on a read question nobody answered (after Revoke all): close it, or the marks start hidden under it
	for (let i = 0; i < 4 && (await answerAsk('No')) !== 'none'; i++) await page.waitForTimeout(200);
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
		localStorage.setItem(s.showGrants.GRANTS_KEY, JSON.stringify({ Claude: ['play'] }));
	});
	const playOnly = await page.evaluate(() => ['play', 'read'].map((k) => window.__tp.test.v1.showGrants.alwaysAllowed(k, 'Claude')));
	h.check(JSON.stringify(playOnly) === '[true,false]', `premise: Always for play only (${short(playOnly)})`);
	const marksUp = () => page.evaluate(() => !!document.querySelector('[data-guide-marks]'));
	const openNow = () =>
		page.evaluate(() => {
			const s = window.__tp.test.v1;
			const read = (st) => { let v; st?.subscribe?.((x) => (v = x))(); return v; };
			return {
				modalStore: !!read(s.anyModalOpen),
				approvals: (read(s.pendingApprovals) ?? []).length,
				toasts: (read(s.toastStore) ?? []).map((t) => (typeof t === 'string' ? t : (t?.kind ?? t?.type ?? '') + ':' + String(t?.text ?? t?.title ?? '').slice(0, 50))),
				els: [...document.querySelectorAll('[aria-modal="true"], dialog[open]')].map((e) => e.tagName + '#' + e.id + '.' + String(e.className).slice(0, 50) + ' "' + String(e.textContent).replace(/\s+/g, ' ').slice(0, 70) + '"')
			};
		});
	// this suite pauses drawing (line 70: it asserts with no frame), and the app's own "Rendering paused" overlay is an
	// aria-modal alertdialog: #685's rule hides the marks under ANY dialog, that one included, so the marks rows (the
	// int rows 9313297be added for #697) draw for their length and the pause comes back after them
	await page.evaluate(() => window.__tp.test.v1.overloadGuard.resumeRendering?.());
	await page.locator('#render-paused').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
	const open6 = await openNow();
	console.log('   REPORT 6. open before the marks: ' + short(open6));
	h.check(open6.els.length === 0 && !open6.modalStore, `premise: no dialog is open before the marks (${short(open6.els)})`);
	const box = await page.evaluate(() => /** @type {any} */ (window).__grBox);
	await page.evaluate(() => window.__tp.test.v1.showTool.marksPaceResetForTest());
	const drew = await call('show', { action: 'guide_marks', guide_marks: { marks: [{ kind: 'ring', object: box }], clear_after_s: 60 } });
	await h.eventually(marksUp, (v) => v, `premise: a guide mark is on screen (${short(drew).slice(0, 160)})`, 5000);
	const askPlay = await call('ui_tree', { panel: 'inspector' });
	h.check(res(askPlay).needsConfirm === true && !res(askPlay).nodes, `with only the play grant the tree asks, and reads nothing (${short(askPlay)})`);
	await page.waitForTimeout(400);
	h.check(!(await marksUp()), 'the read card is open: the guide marks hide');
	await page.waitForTimeout(1200);
	h.check(!(await marksUp()), '...and stay hidden while it is open');
	h.check((await answerAsk('No')) !== 'none', 'the person answers No');
	await h.eventually(marksUp, (v) => v, 'answered: the marks are back', 4000);
	await call('show', { action: 'clear_guide_marks' });
	await page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: connector-grants-read-108 asserts no frame'));

	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
		localStorage.removeItem(s.showGrants.MARKS_KEY);
	});
	// h.finish: a FAIL line makes the exit code non-zero
	await h.finish(browser);
});
