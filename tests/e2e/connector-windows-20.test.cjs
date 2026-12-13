// 2.0 EDIT-07 (the one window table): `show {action: "panel"}` names 11 more windows. Through a real connector tab,
// against the fake relay; one page, no frames (DOM + stores).
//   1. first use asks: a prepare-only window (Sessions) does not open before the person answers
//   2. `show {action: "panels"}` lists 29 panels; the six prepare-only ones say so, the free ones do not
//   3. a free dialog (Film mode, Notes) opens and closes, and the listing follows
//   4. a dialog does not dock, move, maximize or take a pane: one sentence, nothing changes
//   5. Layers belongs to the 2D view: a 3D view says so and opens nothing
//   6. a prepare-only window (Sessions): the answer says the person presses; for 1.5 s after the open a press that
//      was already on its way does nothing; after it the button is the person's
//   7. a prepare-only window does not open over a dialog the person is in; close works
//   8. Publish / Export by its panel name goes the one prepared Publish way (draft stamped, form held, no press)
//   9. the never list is still refused by name, with its reason; nothing opens
//  10. N2: a window the AI opens (prepare-only or free) never takes the keyboard: the person's field keeps focus,
//      Enter / Space press nothing in it, a pointer press works; a dialog the person opens still takes focus
// Run: APP_URL='https://theprototype.app:7350/' npm run e2e -- connector-windows-20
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
	const call = async (tool, args = {}, timeout = 60000) => {
		const id = 'w' + ++seq;
		relay.call(id, tool, args, 'edit');
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 320);
	const reset = () => page.evaluate(() => window.__tp.test.v1.showTool.showToolResetForTest());
	const show = async (args) => {
		await reset(); // the pace of show is its own suite (connector-show-pace-113)
		return call('show', args);
	};
	const res = (r) => r?.result ?? {};
	const errOf = (r) => (r?.type === 'error' ? r.error?.message ?? '' : String(r?.result?.error ?? ''));
	const listed = async (id) => res(await show({ action: 'panels' })).panels?.find((p) => p.id === id);
	const seen = (sel) => page.locator(sel).first().isVisible().catch(() => false);
	const SESS = '#session-save';

	// ---- 1 ----------------------------------------------------------------------------------------------------
	await page.evaluate(() => {
		window.__tp.test.v1.safeStorage.removeItem('show:allow:panel');
		window.__tp.test.v1.showGrants.sessionAnswers.clear();
	});
	const ask = await show({ action: 'panel', panel: { name: 'Sessions' } });
	h.check(res(ask).needsConfirm === true && (res(ask).choices ?? []).includes('No'), `1 first use asks before a prepare-only window opens (${short(ask)})`);
	h.check(!(await seen(SESS)), '1 Sessions is not on screen before the person answers');
	const no = (await page.evaluate(() => window.__tp.test.v1.personAsk.answerNewestAsk('No'))) ? 'hook' : 'none';
	h.check(no === 'hook', '1 the person answers No');
	await page.waitForTimeout(300);
	h.check(!(await seen(SESS)), '1 after No, Sessions stays closed');
	await page.evaluate(() => {
		window.__tp.test.v1.showGrants.sessionAnswers.clear();
		window.__tp.test.v1.safeStorage.setItem('show:allow:panel', 'always');
	});

	// ---- 2 ----------------------------------------------------------------------------------------------------
	const all = res(await show({ action: 'panels' })).panels ?? [];
	h.check(all.length === 29, `2 panels lists 29 panels (${all.length})`);
	const prep = all.filter((p) => p.prepareOnly).map((p) => p.id).sort();
	h.check(prep.join() === 'checkpoints,modules,publish,sessions,storage,templates', `2 the prepare-only panels are the six (${prep.join()})`);
	h.check(['notes', 'layouts', 'film', 'photo', 'layers'].every((id) => all.some((p) => p.id === id && !p.prepareOnly)), '2 the five free dialogs are listed without prepareOnly');
	h.check(!all.some((p) => /settings|account|sign|consent|payment/i.test(p.id + ' ' + p.title)), '2 no never-tier window is listed');

	// ---- 3 ----------------------------------------------------------------------------------------------------
	const film = await show({ action: 'panel', panel: { name: 'Film mode' } });
	h.check(res(film).panel === 'Film mode' && res(film).state === 'open' && !res(film).prepareOnly && !errOf(film), `3 Film mode opens, free tier (${short(film)})`);
	h.check(await h.eventually(() => seen('#film-root'), (v) => v === true, 'film root', 8000).then(() => true, () => false), '3 Film mode is on the person\'s screen');
	// its stylesheet loads with it (2.0: no longer linked in the page at boot; proved on the built app)
	const filmPos = await page.evaluate(() => getComputedStyle(document.getElementById('film-root')).position);
	h.check(filmPos === 'fixed', `3 Film mode arrives with its stylesheet (position ${filmPos})`);
	h.check((await listed('film'))?.open === true, '3 the listing says Film mode is open');
	const filmX = await show({ action: 'panel', panel: { name: 'film', state: 'close' } });
	h.check(!errOf(filmX), `3 Film mode closes (${short(filmX)})`);
	h.check(await h.eventually(() => seen('#film-root'), (v) => v === false, 'film gone', 8000).then(() => true, () => false), '3 Film mode left the screen');
	const notes = await show({ action: 'panel', panel: { name: 'Notes' } });
	h.check(res(notes).state === 'open' && !res(notes).prepareOnly, `3 Notes opens, free tier (${short(notes)})`);
	h.check((await listed('notes'))?.open === true, '3 the listing says Notes is open');
	await show({ action: 'panel', panel: { name: 'Notes', state: 'close' } });
	h.check((await listed('notes'))?.open !== true, '3 Notes closes');

	// ---- 4 ----------------------------------------------------------------------------------------------------
	const mv = await show({ action: 'panel', panel: { name: 'Film mode', to: 'left' } });
	h.check(/dialog over the app/.test(errOf(mv)), `4 a dialog does not move to a side (${errOf(mv).slice(0, 160)})`);
	const mx = await show({ action: 'panel', panel: { name: 'Photo', state: 'maximize' } });
	h.check(/dialog over the app/.test(errOf(mx)), `4 a dialog does not maximize (${errOf(mx).slice(0, 160)})`);
	h.check(!(await seen('#film-root')) && (await listed('photo'))?.open !== true, '4 a refused call opened nothing');

	// ---- 5 ----------------------------------------------------------------------------------------------------
	const lay = await show({ action: 'panel', panel: { name: 'Layers' } });
	h.check(/2D view/.test(errOf(lay)) && /Nothing was opened/.test(errOf(lay)), `5 Layers in a 3D view says where it belongs (${errOf(lay).slice(0, 160)})`);

	// ---- 6 ----------------------------------------------------------------------------------------------------
	// warm the window's code first, so the timed open below is not a first load
	await show({ action: 'panel', panel: { name: 'Sessions' } });
	await h.eventually(() => seen(SESS), (v) => v === true, 'sessions warm', 15000);
	await show({ action: 'panel', panel: { name: 'Sessions', state: 'close' } });
	await h.eventually(() => seen(SESS), (v) => v === false, 'sessions closed', 8000);
	await page.waitForTimeout(1700); // the warm open's own hold is over
	// the press that was "already on its way": the page itself presses the Save button in the first frame it is on
	// screen (the answer of a call arrives later than that on a slow machine, so a press made from here proves less)
	await page.evaluate(() => {
		window.__earlyPress = null;
		const tick = () => {
			const b = document.querySelector('#session-save');
			if (b && b.getClientRects().length) {
				b.click();
				b.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
				window.__earlyPress = { at: Date.now(), nameField: !!document.querySelector('#session-save-name') };
			} else requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
	const sess = await show({ action: 'panel', panel: { name: 'Sessions' } });
	h.check(res(sess).prepareOnly === true && /theirs to press/.test(res(sess).note ?? ''), `6 Sessions opens prepare-only and says the person presses (${short(sess)})`);
	await h.eventually(() => seen(SESS), (v) => v === true, 'sessions open', 5000);
	const early = await page.evaluate(() => window.__earlyPress);
	h.check(!!early, `6 (premise) a press landed on Save in the frame the window came up (${short(early)})`);
	await page.waitForTimeout(150);
	h.check(!(await seen('#session-save-name')), '6 a press inside the 1.5 s hold does nothing');
	await page.waitForTimeout(1700);
	const box2 = await page.locator(SESS).boundingBox();
	await page.mouse.click(box2.x + box2.width / 2, box2.y + box2.height / 2);
	h.check(await h.eventually(() => seen('#session-save-name'), (v) => v === true, 'save name', 5000).then(() => true, () => false), '6 after the hold the button is the person\'s');

	// ---- 7 ----------------------------------------------------------------------------------------------------
	// the Save name field has the focus now and section 6 sent a key 2 s ago: show's typing guard (3 s after a
	// key in a text field) would refuse the close below on a fast slot. Wait it out.
	await page.waitForTimeout(3200);
	const over = await show({ action: 'panel', panel: { name: 'Storage' } });
	h.check(/dialog is open/.test(errOf(over)), `7 a prepare-only window does not open over a dialog (${short(over)})`);
	h.check((await listed('storage'))?.open !== true, '7 Storage stayed closed');
	const sx = await show({ action: 'panel', panel: { name: 'Sessions', state: 'close' } });
	h.check(!errOf(sx) && (await h.eventually(() => seen(SESS), (v) => v === false, 'sessions gone', 8000).then(() => true, () => false)), `7 Sessions closes (${short(sx)})`);

	// ---- 7b: the hold counts from the window, not from the call ------------------------------------------------
	// Checkpoints loads its code on first open. Held back 2.5 s here, the window comes up after a hold that started
	// at the call would be over: a press in the frame it comes up must still reach nothing.
	let slowed = 0;
	await page.route(/CheckpointTimeline/, async (route) => {
		slowed++;
		await new Promise((r) => setTimeout(r, 2500));
		await route.continue();
	});
	await page.waitForTimeout(1700);
	await page.evaluate(() => {
		window.__latePress = null;
		let reached = false;
		const t0 = Date.now();
		document.addEventListener('click', () => (reached = true), true);
		const tick = () => {
			const d = [...document.querySelectorAll('dialog[open]')].find((n) => /Checkpoints/.test(n.textContent || ''));
			const head = d?.querySelector('h1, h2, h3, [id]') ?? d;
			if (d && head) {
				head.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
				window.__latePress = { after: Date.now() - t0, reached };
			} else requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
	const cp = await show({ action: 'panel', panel: { name: 'Checkpoints' } });
	await h.eventually(() => page.evaluate(() => window.__latePress), (v) => !!v, 'checkpoints up', 20000).catch(() => null);
	const late = await page.evaluate(() => window.__latePress);
	await page.unroute(/CheckpointTimeline/);
	if (slowed) {
		h.check(!errOf(cp) && !!late && late.after > 1600, `7b (premise) Checkpoints came up after the call's own hold was over (${short(late)})`);
		h.check(!!late && late.reached === false, `7b a press in the frame a late window comes up reaches nothing (${short(late)})`);
	} else console.log('7b not measured: this build does not load Checkpoints by that name (a built app); ' + short(late));
	await page.waitForTimeout(1700);
	const cpx = await show({ action: 'panel', panel: { name: 'Checkpoints', state: 'close' } });
	h.check(!errOf(cpx) && (await listed('checkpoints'))?.open !== true, `7b Checkpoints closes (${short(cpx)})`);
	// Storage is not one of the dialogs the app's own busy flag knows: a prepare-only window still stays shut over it
	const st = await show({ action: 'panel', panel: { name: 'Storage' } });
	h.check(!errOf(st) && (await listed('storage'))?.open === true, `7b Storage opens when nothing else is open (${short(st)})`);
	const overSt = await show({ action: 'panel', panel: { name: 'Templates' } });
	h.check(/dialog is open/.test(errOf(overSt)) && (await listed('templates'))?.open !== true, `7b a prepare-only window does not open over Storage (${short(overSt)})`);
	await show({ action: 'panel', panel: { name: 'Storage', state: 'close' } });
	await h.eventually(() => listed('storage'), (v) => v?.open !== true, 'storage closed', 8000);

	// ---- 8 ----------------------------------------------------------------------------------------------------
	const pub0 = await show({ action: 'panel', panel: { name: 'Publish' } });
	h.check(/this app has no publishing/.test(errOf(pub0)) && (await listed('publish'))?.open !== true, `8 without a Publish tab the prepared path says so and opens nothing (${errOf(pub0).slice(0, 140)})`);
	await page.evaluate(() => {
		const s = window.__tp.test.v1.exportStores;
		window.__publishPresses = 0;
		s.publishExportOpen.set(false);
		s.publishDraft.set(null);
		s.publishSlot.set((el) => {
			const f = document.createElement('form');
			const b = document.createElement('button');
			b.id = 'tp-publish-go';
			b.type = 'submit';
			b.textContent = 'Publish';
			f.onsubmit = (e) => {
				e.preventDefault();
				window.__publishPresses = (window.__publishPresses ?? 0) + 1;
			};
			f.append(b);
			el.append(f);
			setTimeout(() => b.focus(), 0);
			return () => f.remove();
		});
	});
	await page.waitForTimeout(1700);
	// how much of the form's hold is left at the moment it opens (read in the page, not after the answer)
	await page.evaluate(() => {
		const s = window.__tp.test.v1.exportStores;
		window.__holdAtOpen = null;
		const un = s.publishExportOpen.subscribe((v) => {
			if (!v || window.__holdAtOpen !== null) return;
			let hold = 0;
			s.publishPressHold.subscribe((x) => (hold = x))();
			window.__holdAtOpen = hold - Date.now();
			setTimeout(() => un(), 0);
		});
	});
	const pub = await show({ action: 'panel', panel: { name: 'Publish / Export' } });
	const ps = await page.evaluate(() => {
		const s = window.__tp.test.v1.exportStores;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		return { open: read(s.publishExportOpen), draft: read(s.publishDraft), left: window.__holdAtOpen, presses: window.__publishPresses ?? 0 };
	});
	h.check(res(pub).prepareOnly === true && !errOf(pub), `8 Publish / Export by its panel name answers prepare-only (${short(pub)})`);
	h.check(ps.open === true && ps.left > 1000 && ps.presses === 0, `8 the form is open, its buttons held, nothing pressed (${short(ps)})`);
	h.check(ps.draft !== null && typeof ps.draft === 'object', `8 it went the prepared Publish way: the draft is stamped (${short(ps.draft)})`);
	await show({ action: 'panel', panel: { name: 'Publish', state: 'close' } });
	h.check((await listed('publish'))?.open !== true && (await page.evaluate(() => window.__publishPresses ?? 0)) === 0, '8 Publish / Export closes; no press was made by any call');

	// ---- 9 ----------------------------------------------------------------------------------------------------
	for (const [name, word] of [['Settings', /setting/i], ['Account', /account/i], ['Share a moment', /shar/i], ['Connected apps', /connect/i]]) {
		const r = await show({ action: 'panel', panel: { name } });
		h.check(!!errOf(r) && word.test(errOf(r)), `9 ${name} is refused by name with its reason (${errOf(r).slice(0, 140)})`);
	}
	h.check(!(await seen('#settings-modal')) && !(await seen(SESS)), '9 nothing opened');

	// ---- 10: N2, a window the AI opens never takes the keyboard -------------------------------------------------
	await page.evaluate(() => {
		document.getElementById('nf-field')?.remove();
		const f = document.createElement('input');
		f.id = 'nf-field';
		f.style.cssText = 'position:fixed;left:4px;bottom:4px;z-index:2147483000';
		document.body.append(f);
		window.__nfClicks = 0;
		document.addEventListener('click', (e) => { if (e.target instanceof Element && e.target.closest('dialog[open] button')) window.__nfClicks++; }, true);
	});
	const DLG = 'dialog[open]';
	const SAVE = 'dialog[open] button:text-is("Save")';
	const field = () => page.evaluate(() => document.activeElement?.id === 'nf-field');
	const inDialog = () => page.evaluate(() => !!document.activeElement?.closest('dialog'));
	const clicks = () => page.evaluate(() => window.__nfClicks);
	await page.waitForTimeout(1700);
	await page.locator('#nf-field').focus();
	const nfs = await show({ action: 'panel', panel: { name: 'Sessions' } });
	h.check(await h.eventually(() => seen(DLG), (v) => v === true, 'sessions open', 5000).then(() => true, () => false), `10 Sessions opens (${short(nfs)})`);
	await page.waitForTimeout(1800);
	h.check(await field(), '10 a prepare-only window the AI opened leaves the focus in the person\'s field');
	await page.keyboard.press('Enter');
	await page.keyboard.press('Space');
	h.check((await clicks()) === 0, `10 Enter and Space press nothing in it (${await clicks()} presses)`);
	const sb = await page.locator(SAVE).boundingBox();
	await page.mouse.click(sb.x + sb.width / 2, sb.y + sb.height / 2);
	await page.waitForTimeout(300);
	h.check((await clicks()) === 1, `10 a pointer press on its button works (${await clicks()} presses)`);
	await show({ action: 'panel', panel: { name: 'Sessions', state: 'close' } });
	await h.eventually(() => seen(DLG), (v) => v === false, 'sessions gone', 8000);
	await page.locator('#nf-field').focus();
	await show({ action: 'panel', panel: { name: 'Notes' } });
	await page.waitForTimeout(600);
	h.check((await field()) && !(await inDialog()), '10 a free window the AI opened leaves the focus in the field too');
	await show({ action: 'panel', panel: { name: 'Notes', state: 'close' } });
	await page.locator('#nf-field').focus();
	await page.evaluate(() => window.__tp.test.v1.exportStores.publishExportOpen.set(true));
	await h.eventually(() => inDialog(), (v) => v === true, 'person dialog focus', 5000).catch(() => {});
	h.check(await inDialog(), '10 a dialog the person opened still takes the focus');
	await page.evaluate(() => window.__tp.test.v1.exportStores.publishExportOpen.set(false));

	await h.finish(browser);
});
