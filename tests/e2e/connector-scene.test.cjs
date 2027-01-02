// connector (agent package) single-page checks, renderer neutral: files sync, windows, pref names, scene templates, voice.
// TEST-13 family suite: one browser launch for the sections below, each the body of an old suite (its check labels are unchanged).
// Run one section: E2E_SECTIONS=<old-suite-name,...> node tests/e2e/connector-scene.test.cjs
const h = require('./helpers.cjs');
/** old suite connector-files-sync-113 */
async function section_0(browser) {
	// 113 rows 1-4 (owner, 4 Dec: "concurrent file writes lose text") through a real connector tab, against the fake relay.
	// The owner's case: two agents share Notes/agent-chat.md as a message channel. Voice writes lines [11, 11] (its message,
	// header + body) while Code adds its reply AT THE SAME TIME; on 1.92 the body of Voice's message vanished.
	//   1. read answers a version; both agents read the same one.
	//   2. AT ONCE: write lines [11, 11] {ifVersion} + append: both land, Voice's body is kept, the reply comes after it.
	//   3. the 1.92 way (Code writes by line numbers from its old read) with ifVersion = refused with the text now + version,
	//      nothing written; without ifVersion it still writes (the old call is not broken).
	//   4. two appends at once keep both, in order.
	//   5. wait_for_edit {path} wakes on the other agent's append: path, version (= that append's), by.
	//   6. coercion: files read {from: "20"}, list_scene {brief: "true"} run as meant and say coerced; "yes" names the form.
	// Run: e2e-slot --dev <tree> 7252 -- node tests/e2e/connector-files-sync-113.test.cjs
	const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

			const A = await h.setupPage(browser, 'A');
		const page = A.page;
		await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
		const relay = await fakeRelay(page);
		await installProvider(page);
		await page.locator('#connect-claude-switch').click();
		await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
		let seq = 0;
		const send = (tool, args = {}, scope = 'edit') => {
			const id = 's' + ++seq;
			relay.call(id, tool, args, scope);
			return id;
		};
		const answer = (id, timeout = 60000) => relay.answer(id, timeout);
		const call = (tool, args, scope) => answer(send(tool, args, scope));
		const files = (args) => call('files', args);
		const short = (x) => String(JSON.stringify(x) ?? x).slice(0, 300);
		const PATH = 'Notes/agent-chat.md';
		const text = async () => (await files({ action: 'read', path: PATH }))?.result?.text?.replace(/^ *\d+\| /gm, '');

		const start = Array.from({ length: 11 }, (_, i) => (i < 10 ? '[1] line ' + (i + 1) : '')).join('\n');
		const made = await files({ action: 'create', path: PATH, text: start });
		h.check(made?.result?.created === 'file', `the shared notes file is made (${short(made)})`);

		// ---- 1 ----------------------------------------------------------------------------------------------------
		const [voiceRead, codeRead] = await Promise.all([files({ action: 'read', path: PATH }), files({ action: 'read', path: PATH })]);
		const v1 = voiceRead?.result?.version;
		h.check(typeof v1 === 'string' && /^[0-9a-f]{12}$/.test(v1) && codeRead?.result?.version === v1, `read answers a version, the same for both agents (${short(voiceRead?.result?.version)})`);

		// ---- 2: the owner's case ------------------------------------------------------------------------------------
		const voiceMsg = '[2] Voice: header\nthe body of message two';
		const codeMsg = '[3] Code: reply';
		const wId = send('files', { action: 'write', path: PATH, lines: [11, 11], text: voiceMsg, ifVersion: v1 });
		const aId = send('files', { action: 'append', path: PATH, text: codeMsg });
		const [w, a] = await Promise.all([answer(wId), answer(aId)]);
		h.check(w?.result?.written === true && /^[0-9a-f]{12}$/.test(w.result.version ?? ''), `Voice's write lands and answers a version (${short(w)})`);
		h.check(a?.result?.appended === true && a.result.lines?.from === 13 && /^[0-9a-f]{12}$/.test(a.result.version ?? ''), `Code's append lands at the end, lines 13.. (${short(a)})`);
		const both = await text();
		h.check(both?.includes('the body of message two') && both.includes('[2] Voice: header'), `Voice's message is whole, body kept (${short(both?.split('\n').slice(9))})`);
		h.check(both?.endsWith('the body of message two\n[3] Code: reply'), 'the reply comes after it, nothing lost');

		// ---- 3: the 1.92 way, from the old read ----------------------------------------------------------------------
		const stale = await files({ action: 'write', path: PATH, lines: [11, 11], text: '[3] Code: reply (from my old read)', ifVersion: v1 });
		h.check(stale?.result?.written === false && stale.result.conflict === true && stale.result.version === a?.result?.version && stale.result.yours === v1, `a write from an old read is refused with the version now (${short(stale)})`);
		h.check(/the body of message two/.test(stale?.result?.text ?? '') && /changed since your read/.test(stale?.result?.note ?? ''), 'the refusal hands back the text as it is now');
		h.check((await text()) === both, 'and nothing was written');
		const fresh = await files({ action: 'write', path: PATH, lines: [14, 14], text: '[3] Code: reply, edited', ifVersion: stale?.result?.version });
		h.check(fresh?.result?.written === true, `writing again with the version it handed back works (${short(fresh)})`);
		const old = await files({ action: 'write', path: PATH, lines: [14, 14], text: '[3] Code: reply' });
		h.check(old?.result?.written === true, 'a write without ifVersion still writes (the 1.92 call keeps working)');

		// ---- 4 ----------------------------------------------------------------------------------------------------
		const [p1, p2] = await Promise.all([answer(send('files', { action: 'append', path: PATH, text: '[4] Voice: one' })), answer(send('files', { action: 'append', path: PATH, text: '[5] Code: two' }))]);
		const after = await text();
		h.check(p1?.result?.appended && p2?.result?.appended && after?.endsWith('[3] Code: reply\n[4] Voice: one\n[5] Code: two'), `two appends at once keep both, in order (${short(after?.split('\n').slice(-3))})`);

		// ---- 5 ----------------------------------------------------------------------------------------------------
		const waitId = send('wait_for_edit', { path: PATH, timeout_ms: 30000 }, 'read');
		await page.waitForTimeout(400);
		const woke = await answer(send('files', { action: 'append', path: PATH, text: '[6] Code: are you there?' }));
		const waited = await answer(waitId, 35000);
		h.check(waited?.result?.changed === true && waited.result.path === PATH && waited.result.version === woke?.result?.version, `wait_for_edit {path} wakes on the other agent's append with its version (${short(waited)})`);
		h.check(typeof waited?.result?.by === 'string' && waited.result.by.length > 0 && !/person/.test(waited.result.by), `and names who changed it (${waited?.result?.by})`);
		const quiet = await call('wait_for_edit', { path: PATH, timeout_ms: 1500 }, 'read');
		h.check(quiet?.result?.changed === false && quiet.result.timedOut === true, `no change = timedOut (${short(quiet)})`);
		const missing = await call('wait_for_edit', { path: 'Notes/nobody.md', timeout_ms: 1000 }, 'read');
		h.check(missing?.error && /nobody\.md|no file/i.test(missing.error.message ?? ''), `a path that is not a file says so (${short(missing)})`);

		// ---- 6 ----------------------------------------------------------------------------------------------------
		const r20 = await files({ action: 'read', path: PATH, from: '2' });
		h.check(r20?.result?.lines?.from === 2 && (r20.result.coerced ?? []).join() === 'from: "2" -> 2', `files read {from: "2"} reads from line 2 and says coerced (${short(r20?.result?.coerced)})`);
		const brief = await call('list_scene', { brief: 'true' }, 'read');
		h.check(!brief?.error && (brief?.result?.coerced ?? []).join() === 'brief: "true" -> true', `list_scene {brief: "true"} runs, coerced (${short(brief?.result?.coerced ?? brief)})`);
		const yes = await call('list_scene', { brief: 'yes' }, 'read');
		h.check(/expected boolean, got string "yes": write true or false/.test(yes?.error?.message ?? ''), `"yes" is refused naming true or false (${short(yes)})`);
		const px = await files({ action: 'read', path: PATH, from: '20px' });
		h.check(/expected number, got string "20px": write the number alone/.test(px?.error?.message ?? ''), `"20px" is refused naming the number form (${short(px)})`);
}
/** old suite connector-windows-20 */
async function section_1(browser) {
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
	const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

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
}
/** old suite connector-pref-names-20 */
async function section_2(browser) {
	// 2.0 (EDIT-14, names part) — THE NAMES TABLE, through a real connector tab (the fake relay), as the agent package's
	// connector listing names the call. One page: a preference is this device's own, nothing is sent, and nothing here
	// asserts a frame, so the page stops drawing.
	//   1. show {preference} lists the 26 ask rows by the table's FINAL names, in the table's order, each with its default
	//   2. a change by a final name asks once (Always), applies, and lands under the row's own storage key
	//      (gamepad_deadzone -> gamepadPrefs.deadzone; quality_preset -> quality:preset, no second question)
	//   3. with the answer, the list shows values: every untouched row reads the table's default on this device
	//   4. the prepare rows read under their table names with the table's default (flag ai-prepare-card)
	//   5. the 1.x names: a Settings label still names its row; `quality` is the group and with a value changes nothing;
	//      the dead gizmo value `auto` is refused with the four styles; a miss names the new rows
	//   6. Back puts both rows back
	// Run: APP_URL='https://theprototype.app:6150/' node tests/e2e/connector-pref-names-20.test.cjs
	const path = require('path');
	const { pathToFileURL } = require('url');
	const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

	const agentDir = path.join(__dirname, '../../tools/agent');

		const catalog = require(path.join(agentDir, 'catalog.json'));
		const { resolveFamilyCall } = await import(pathToFileURL(path.join(agentDir, 'src/catalog.js')).href);
		// the table itself (a leaf module: it imports nothing), so the tab's answers are compared with the one source
		const { PREF_TABLE } = await import(pathToFileURL(path.join(__dirname, '../../src/lib/ai/prefsCore.js')).href);
		const ASK = PREF_TABLE.filter((p) => p.tier === 'ask');
		const PREPARE = PREF_TABLE.filter((p) => p.tier === 'prepare');
			const A = await h.setupPage(browser, 'A');
		const page = A.page;
		await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
		const relay = await fakeRelay(page, undefined, {
			connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
			connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
		});
		await installProvider(page);
		await page.locator('#connect-claude-switch').click();
		await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
		let seq = 0;
		/** a call as the agent package's connector listing names it: a family resolves to its fine tool, a tool goes as it is */
		const call = async (name, args = {}, timeout = 60000) => {
			const r = resolveFamilyCall(catalog.connector.families, name, args);
			if (r && r.error) return { error: { message: r.error } };
			if (!catalog.connector.tools.some((t) => t.name === name)) return { error: { message: 'not in the connector listing: ' + name } };
			const id = 'n' + ++seq;
			relay.call(id, r ? r.tool : name, r ? r.args : args, 'edit', 'g_1');
			return relay.answer(id, timeout);
		};
		const short = (x) => String(JSON.stringify(x)).slice(0, 300);
		const err = (r) => String(r?.error?.message ?? r?.result?.error ?? '');
		const res = (r) => r?.result ?? {};
		const answerAsk = async (label) => {
			const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
			if ((await btn.isVisible().catch(() => false)) && (await h.pressArmed(btn, { timeout: 5000 }))) return 'clicked';
			return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
		};
		const pref = (name, value, extra = {}) => ({ action: 'preference', preference: { ...(name === undefined ? {} : { name }), ...(value === undefined ? {} : { value }) }, ...extra });
		const kept = (key) => page.evaluate((k) => localStorage.getItem(k), key);

		await page.evaluate(() => {
			const s = window.__tp.test.v1;
			s.showGrants.revokeAllGrants();
			s.showGrants.sessionAnswers.clear();
			localStorage.removeItem('flag:ai-prepare-card');
			// the e2e harness starts its pages on the separate-tools gizmo: back to the style a device that never chose has
			s.gizmoPrefs.gizmoStyle.set('B');
		});
		await page.waitForTimeout(1200);
		await page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: connector-pref-names-20 asserts no frame'));

		// ---- 1 ----------------------------------------------------------------------------------------------------
		console.log('\n=== 1. the list: the table\'s final names, each with its default ===');
		const listed = catalog.connector.tools.find((t) => t.name === 'show');
		h.check(!!listed && listed.inputSchema.properties.action.enum.includes('preference') && !!listed.inputSchema.properties.preference?.properties?.value, 'the connector listing: show has the action preference and its object\'s field value (no new tool)');
		const list = await call('show', pref());
		const items = res(list).items ?? [];
		h.check(ASK.length === 26 && PREPARE.length === 9, `the table: 26 ask rows, 9 prepare rows (${ASK.length}, ${PREPARE.length})`);
		h.check(JSON.stringify(items.map((i) => i.name)) === JSON.stringify(ASK.map((p) => p.name)), `the list is the table's ask rows, by name, in order (${short(items.map((i) => i.name)).slice(0, 120)})`);
		const wrongDefault = items.filter((i) => i.default !== ASK.find((p) => p.name === i.name)?.default).map((i) => i.name);
		h.check(items.length === 26 && wrongDefault.length === 0, `every item says the table's default (${short(wrongDefault)})`);
		h.check(items.every((i) => !('value' in i)) && !res(list).needsConfirm, 'no value before the person has answered, and no question');
		for (const n of ['quality_preset', 'gamepad_swap_sticks', 'gamepad_invert_look_y', 'gamepad_deadzone', 'gamepad_look_sensitivity']) h.check(items.some((i) => i.name === n), `the 2.0 name ${n} is listed`);
		const group = await call('show', pref('quality'));
		h.check(res(group).count === 1 && res(group).items?.[0]?.name === 'quality_preset', `quality is a group now: it lists quality_preset (${short(res(group).items?.map((i) => i.name))})`);

		// ---- 2 ----------------------------------------------------------------------------------------------------
		console.log('\n=== 2. a change by a final name: asked once, lands under the row\'s own storage key ===');
		const pad0 = await kept('gamepadPrefs');
		const ask = await call('show', pref('gamepad_deadzone', 0.3));
		h.check(res(ask).needsConfirm === true && typeof res(ask).confirmId === 'string', `gamepad_deadzone asks first (${short(ask)})`);
		h.check((await kept('gamepadPrefs')) === pad0, 'nothing is stored before the answer');
		h.check((await answerAsk('Always')) !== 'none', 'the person answers Always');
		const done = await call('show', pref(undefined, undefined, { confirmId: res(ask).confirmId, wait: 10 }));
		h.check(res(done).preference === 'gamepad_deadzone' && res(done).value === 0.3 && res(done).was === 0.15, `applied: gamepad_deadzone 0.15 -> 0.3 (${short(done)})`);
		const pad = JSON.parse((await kept('gamepadPrefs')) ?? '{}');
		h.check(pad.deadzone === 0.3, `stored under gamepadPrefs.deadzone (${short(pad)})`);
		const q = await call('show', pref('quality_preset', 'low'));
		h.check(!res(q).needsConfirm && res(q).preference === 'quality_preset' && res(q).value === 'low' && res(q).was === 'auto', `quality_preset auto -> low with no second question (${short(q)})`);
		h.check((await kept('quality:preset')) === 'low', `stored under quality:preset (${await kept('quality:preset')})`);

		// ---- 3 ----------------------------------------------------------------------------------------------------
		console.log('\n=== 3. with the answer, the list shows values: the untouched rows read the table\'s default ===');
		const shown = res(await call('show', pref())).items ?? [];
		const touched = { gamepad_deadzone: 0.3, quality_preset: 'low' };
		const off = shown.filter((i) => i.value !== (i.name in touched ? touched[i.name] : i.default)).map((i) => i.name + '=' + i.value + ' (default ' + i.default + ')');
		h.check(shown.length === 26 && shown.every((i) => 'value' in i), 'the list shows a value for every row now');
		h.check(off.length === 0, `on a device that never chose, each row's value is its table default (${short(off)})`);

		// ---- 4 ----------------------------------------------------------------------------------------------------
		console.log('\n=== 4. the prepare rows: the table\'s names and defaults ===');
		const notOn = await call('show', pref('autosave', false));
		h.check(/prepare is not on yet/.test(err(notOn)) && !res(notOn).needsConfirm, `flag off (as shipped): a prepare row changes nothing (${short(err(notOn)).slice(0, 110)})`);
		await page.evaluate(() => localStorage.setItem('flag:ai-prepare-card', 'on'));
		for (const p of PREPARE) {
			const r = res(await call('show', pref(p.name))).preference ?? {};
			h.check(r.name === p.name && r.tier === 'prepare' && r.value === p.default, `${p.name}: prepare tier, default ${p.default} (${short(r)})`);
		}
		await page.evaluate(() => localStorage.removeItem('flag:ai-prepare-card'));

		// ---- 5 ----------------------------------------------------------------------------------------------------
		console.log('\n=== 5. the 1.x names ===');
		const byLabel = await call('show', pref('swap_sticks'));
		h.check(res(byLabel).preference?.name === 'gamepad_swap_sticks', `a Settings label ("Swap sticks") still names its row (${short(res(byLabel).preference?.name)})`);
		const asGroup = await call('show', pref('quality', 'high'));
		h.check(/is a group of preferences, not one row: nothing changed/.test(err(asGroup)) && !res(asGroup).needsConfirm && (await kept('quality:preset')) === 'low', `quality with a value changes nothing and says why (${short(err(asGroup)).slice(0, 120)})`);
		const dead = await call('show', pref('gizmo_style', 'auto'));
		h.check(/all_in_one, touch_puck, separate, box/.test(err(dead)) && !res(dead).needsConfirm && (await kept('gizmoStyle')) === null, `gizmo_style auto is refused with the four styles (${short(err(dead)).slice(0, 120)})`);
		const miss = await call('show', pref('look_sens', 2));
		h.check(/no preference "look_sens": nothing changed\. Nearest: .*gamepad_look_sensitivity/.test(err(miss)), `a miss names the new row (${short(err(miss)).slice(0, 140)})`);

		// ---- 6 ----------------------------------------------------------------------------------------------------
		console.log('\n=== 6. Back ===');
		const b1 = await call('show', { action: 'back' });
		const b2 = await call('show', { action: 'back' });
		h.check(res(b1).back === true && res(b2).back === true, `two Backs (${short(res(b1).did)} / ${short(res(b2).did)})`);
		const padEnd = JSON.parse((await kept('gamepadPrefs')) ?? '{}');
		const after = res(await call('show', pref())).items ?? [];
		h.check(padEnd.deadzone === 0.15 && after.every((i) => i.value === i.default), `both rows are back at their defaults (deadzone ${padEnd.deadzone})`);

		await page.evaluate(() => {
			const s = window.__tp.test.v1;
			s.showGrants.revokeAllGrants();
			s.showGrants.sessionAnswers.clear();
		});
		// h.finish: a FAIL line makes the exit code non-zero
}
/** old suite connector-scene-templates-20 */
async function section_3(browser) {
	// 2.0 TEMP-02 — `scene {action: "templates"}` and `scene {action: "open", template}` through a real connector tab,
	// named as the agent package's connector listing names them (tools/agent/catalog.json), against the fake relay.
	// The scenes CDN is mocked (the '/theprototype-app/scenes@' path guard of templates-modal); the template bytes are
	// the app's own bundled Level Blockout.
	//   0. the agent package lists it: action "templates", field "template", the listed tool under 6,000 B
	//   1. templates: a read (a look-only grant gets it): every built-in row with slug / kind / title, a game's modules
	//   2. a wrong slug is refused with the near names; template with id is refused; a look-only grant cannot open
	//   3. open {template}: filed in the Library as a new scene under the title and opened; list_scene sees its objects
	//      and the fresh template does not read as unsaved (its file is older than today's writer: the counterfactual
	//      for the re-stamp is the next open, which would otherwise ask the person)
	//   4. again: the next free name; name: the new scene's name; a taken name is refused and nothing is made
	//   5. unsaved + nothing said: the person is asked; Cancel = nothing opened AND no scene filed (the counterfactual)
	//   6. unsaved: "save": no dialog, saved through the normal save, opened
	//   7. the template's file cannot be fetched: refused, nothing filed, the scene on screen stays
	// Run: APP_URL='https://localhost:8350/' node tests/e2e/connector-scene-templates-20.test.cjs
	const fs = require('fs');
	const path = require('path');
	const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

	const agentDir = path.join(__dirname, '../../tools/agent');
	const LISTED_MAX_BYTES = 6000;

		const catalog = require(path.join(agentDir, 'catalog.json'));
		const tpsceneBytes = fs.readFileSync(path.join(__dirname, '../../static/templates/level-blockout/scene.tpscene'));
			const A = await h.setupPage(browser, 'A');
		const page = A.page;

		let sceneFetches = 0;
		await page.route('**/cdn.jsdelivr.net/**', (route) => {
			const url = route.request().url();
			if (!url.includes('/theprototype-app/scenes@')) return route.continue();
			if (url.endsWith('/index.json'))
				return route.fulfill({
					json: {
						version: 2,
						templates: [
							{ slug: 'mock-blockout', title: 'Mock Blockout', description: 'Greybox floor and blocks', scene: 'templates/mock-blockout/scene.tpscene', tags: ['greybox'], bytes: 3279 },
							{ slug: 'mock-broken', title: 'Mock Broken', description: 'Its file is missing', scene: 'templates/mock-broken/scene.tpscene' }
						],
						examples: [{ slug: 'mock-example', title: 'Mock Example', description: 'A showcase scene', scene: 'examples/mock-example/scene.tpscene' }],
						games: [{ slug: 'mock-crawl', title: 'Mock Crawl', description: 'A co-op dungeon crawl', scene: 'games/mock-crawl/scene.tpscene', modules: [{ id: 'mock-realms', version: '1.1.0' }] }]
					}
				});
			if (url.includes('mock-blockout/scene.tpscene')) {
				sceneFetches++;
				return route.fulfill({ body: tpsceneBytes, contentType: 'application/zip' });
			}
			if (url.endsWith('.tpscene')) return route.fulfill({ status: 404, body: 'not found' });
			return route.continue();
		});

		await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
		const relay = await fakeRelay(page);
		await installProvider(page);
		await page.locator('#connect-claude-switch').click();
		await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
		let seq = 0;
		/** a call as the agent package's connector listing names it */
		const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
			if (!catalog.connector.tools.some((t) => t.name === tool)) return { type: 'error', error: { message: 'not in the connector listing: ' + tool } };
			const id = 't' + ++seq;
			relay.call(id, tool, args, scope);
			return relay.answer(id, timeout);
		};
		const short = (x) => String(JSON.stringify(x)).slice(0, 300);
		const errOf = (r) => String(r?.error?.message ?? r?.result?.error ?? '');
		const press = async (label) => {
			const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
			if (await btn.isVisible().catch(() => false)) {
				await btn.click();
				return 'clicked';
			}
			return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
		};
		const sceneNames = async () => ((await call('scene', { action: 'list' }, 'read'))?.result?.scenes ?? []).map((s) => s.name);
		const current = async () => (await call('scene', { action: 'list' }, 'read'))?.result?.current ?? {};
		const resetPace = () => page.evaluate(() => window.__tp.test.v1.sceneTool.sceneToolResetForTest());
		const toasts = () => page.evaluate(() => { let t = []; window.__tp.test.v1.toastStore.subscribe((v) => (t = v))(); return t.map((e) => (typeof e === 'string' ? e : e.text)); });

		// ---- 0 ----------------------------------------------------------------------------------------------------
		for (const [where, list] of [['tools', catalog.tools], ['connector.tools', catalog.connector.tools]]) {
			const t = list.find((x) => x.name === 'scene');
			const schema = t?.inputSchema ?? {};
			h.check(schema.properties?.action?.enum?.includes('templates'), `agent package ${where}: scene lists the action "templates"`);
			h.check(schema.properties?.template?.type === 'string', `agent package ${where}: scene takes the field "template"`);
			h.check(/open \{template: slug\}/.test(t?.description ?? ''), `agent package ${where}: the listed text says how a template opens`);
			const bytes = Buffer.byteLength(JSON.stringify(t ?? {}));
			h.check(bytes > 0 && bytes < LISTED_MAX_BYTES, `agent package ${where}: scene is listed in ${bytes} B (< ${LISTED_MAX_BYTES})`);
		}
		const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
		h.check(hello?.tools?.includes('scene'), 'the connector tab advertises scene');

		// ---- 1 ----------------------------------------------------------------------------------------------------
		const tl = await call('scene', { action: 'templates' }, 'read');
		const rows = tl?.result?.templates ?? [];
		h.check(tl?.type === 'result' && !tl.result?.needsConfirm && tl.result?.total === 4, `templates is a read, nobody is asked: 4 rows (${short(tl)})`);
		h.check(JSON.stringify(rows.map((r) => r.slug + ':' + r.kind)) === JSON.stringify(['mock-blockout:template', 'mock-broken:template', 'mock-example:example', 'mock-crawl:game']), `rows carry slug and kind in the window's tab order (${short(rows.map((r) => r.slug + ':' + r.kind))})`);
		h.check(rows[0]?.title === 'Mock Blockout' && rows[0]?.description === 'Greybox floor and blocks' && rows[0]?.tags?.[0] === 'greybox', `a row has title, description and tags (${short(rows[0])})`);
		h.check(JSON.stringify(rows[3]?.modules) === '["mock-realms"]' && rows[0]?.modules === undefined, `a game names its modules, a plain template has none (${short(rows[3])})`);
		h.check(!/sceneUrl|cdn\.jsdelivr/.test(JSON.stringify(tl?.result ?? {})), 'no file address in the answer');
		h.check(/action: "open", template: slug/.test(tl?.result?.note ?? ''), 'the answer says how to open one');

		// ---- 2 ----------------------------------------------------------------------------------------------------
		await page.evaluate(async () => {
			await window.__tp.test.v1.levels.saveSceneAsLevel('Island', null);
		});
		const before = await sceneNames();
		const wrong = await call('scene', { action: 'open', template: 'blockout' });
		h.check(/no built-in template "blockout": did you mean mock-blockout\?/.test(errOf(wrong)), `a wrong slug names the near one (${short(wrong)})`);
		const none = await call('scene', { action: 'open', template: 'zzz' });
		h.check(/scene \{action: "templates"\} lists them/.test(errOf(none)), `an unknown slug points at templates (${short(none)})`);
		const both = await call('scene', { action: 'open', template: 'mock-blockout', id: 'x1' });
		h.check(/not both/.test(errOf(both)), `template with id is refused (${short(both)})`);
		const ro = await call('scene', { action: 'open', template: 'mock-blockout' }, 'read');
		h.check(ro?.type === 'error' && ro.error?.code === 'refused', `a look-only grant cannot open a template (${short(ro)})`);
		h.check(sceneFetches === 0 && JSON.stringify(await sceneNames()) === JSON.stringify(before), 'none of those fetched or filed anything');

		// ---- 3 ----------------------------------------------------------------------------------------------------
		h.check((await current()).unsaved === false, 'Island is saved: nothing to ask');
		const o1 = await call('scene', { action: 'open', template: 'mock-blockout' });
		h.check(o1?.result?.opened === 'Mock Blockout' && o1.result.created === 'Mock Blockout' && o1.result.template === 'mock-blockout' && o1.result.kind === 'template' && !o1.result.needsConfirm, `open {template}: opened as a new scene under the title, no dialog (${short(o1)})`);
		h.check(/list_scene/.test(o1?.result?.note ?? ''), 'the answer says to call list_scene again');
		const c1 = await current();
		h.check(c1.name === 'Mock Blockout' && c1.unsaved === false, `the open scene is Mock Blockout, saved (${short(c1)})`);
		const names1 = await sceneNames();
		h.check(names1.includes('Mock Blockout') && names1.includes('Island'), `the Library has both scenes (${short(names1)})`);
		const lsc = await call('list_scene', {}, 'read');
		const objects = (JSON.stringify(lsc?.result ?? {}).match(/"uuid"/g) ?? []).length;
		h.check(lsc?.type === 'result' && objects > 0, `list_scene sees the template's objects: ${objects} (${short(lsc).slice(0, 120)})`);
		h.check((await toasts()).some((t) => /^Claude opened Mock Blockout\./.test(t)), 'the person sees "Claude opened Mock Blockout." with Back');
		h.check((await call('status', {}, 'read'))?.type === 'result', 'the connector survives the switch');

		// ---- 4 ----------------------------------------------------------------------------------------------------
		await resetPace();
		const o2 = await call('scene', { action: 'open', template: 'Mock Blockout' });
		h.check(o2?.result?.opened && o2.result.created !== 'Mock Blockout' && /^Mock Blockout/.test(o2.result.created ?? ''), `again (by title): the next free name (${short(o2)})`);
		h.check((await sceneNames()).includes('Mock Blockout'), 'the first copy is still in the Library');
		const o3 = await call('scene', { action: 'open', template: 'mock-blockout', name: 'Harbour start' });
		h.check(o3?.result?.created === 'Harbour start' && o3.result.opened === 'Harbour start', `name: the new scene's name (${short(o3)})`);
		const n4 = (await sceneNames()).length;
		const taken = await call('scene', { action: 'open', template: 'mock-blockout', name: 'Island' });
		h.check(/already a scene called "Island"/.test(errOf(taken)) && (await sceneNames()).length === n4, `a taken name is refused, nothing made (${short(taken)})`);

		// ---- 5 ----------------------------------------------------------------------------------------------------
		await resetPace();
		await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'Unsaved ball', position: [0, 1, 0] }] });
		h.check((await current()).unsaved === true, 'Harbour start has unsaved changes now');
		const fetched5 = sceneFetches;
		const q = await call('scene', { action: 'open', template: 'mock-blockout', name: 'Never made' });
		h.check(q?.result?.needsConfirm === true && /Save and open \/ Open without saving \/ Cancel/.test(q.result.note ?? ''), `unsaved, nothing said: the person is asked (${short(q)})`);
		const prompt = await page.evaluate(() => document.body.innerText);
		h.check(/Claude wants to open the template "Mock Blockout" as a new scene "Never made"\. "Harbour start" has unsaved changes\./.test(prompt), 'the question names the template, the new scene and the unsaved one');
		await press('Cancel');
		const qb = await call('scene', { action: 'open', template: 'mock-blockout', name: 'Never made', confirmId: q?.result?.confirmId, wait: 10 });
		h.check(qb?.result?.cancelled === true, `Cancel: cancelled (${short(qb)})`);
		h.check((await current()).name === 'Harbour start' && !(await sceneNames()).includes('Never made') && sceneFetches === fetched5, 'Cancel: still in Harbour start, no scene filed, nothing fetched');

		// ---- 6 ----------------------------------------------------------------------------------------------------
		await resetPace();
		const s6 = await call('scene', { action: 'open', template: 'mock-blockout', name: 'After save', unsaved: 'save' });
		h.check(s6?.result?.opened === 'After save' && s6.result.saved === 'Harbour start' && !s6.result.needsConfirm, `unsaved: "save": saved and opened, no dialog (${short(s6)})`);
		h.check((await toasts()).some((t) => /^Claude saved Harbour start and opened After save\./.test(t)), 'the person sees what was saved and opened');
		const bad = await call('scene', { action: 'open', template: 'mock-blockout', unsaved: 'maybe' });
		h.check(/unsaved/.test(errOf(bad)) && /"save"/.test(errOf(bad)) && /"discard"/.test(errOf(bad)), `a wrong unsaved value is refused (${short(bad)})`);

		// ---- 7 ----------------------------------------------------------------------------------------------------
		await resetPace();
		const n7 = await sceneNames();
		const broken = await call('scene', { action: 'open', template: 'mock-broken' });
		h.check(/"mock-broken" could not be fetched/.test(errOf(broken)) && /nothing changed/.test(errOf(broken)), `a template whose file is missing is refused (${short(broken)})`);
		h.check((await current()).name === 'After save' && JSON.stringify(await sceneNames()) === JSON.stringify(n7), 'still in After save, nothing filed');
}
/** old suite connector-voice */
async function section_4(browser) {
	// 86 T3 — A SCRIPTED VOICE-STYLE SESSION, MEASURED. Claude in voice mode reads every tool result before it
	// speaks, so a giant JSON answer is dead air. This suite plays the turns a "build me a campfire" voice chat
	// makes through the connector (what can you do → status → look → build → animate → tweak → look again) and
	// holds each result to a size budget, printing one `MEASURE {...}` line with every size.
	//
	// Read tools go through window.tpAgent.exec exactly as a relayed call does (86-b's tab runs tpAgent.exec);
	// the edits go through the same executor (aiTools.executeAiTool) because a lone page is not "joined", which
	// tpAgent requires before an edit — that gate is agent-api's subject, not this one's.
	//
	// Run: APP_URL=https://theprototype.app:5883/ npm run e2e -- connector-voice

	/** chars per result a voice turn can afford (Claude reads it all before speaking) */
	// 107-int-2 (QUESTIONS Q2): describe_node_types {} is the node VOCABULARY (every type by group + the recipe rule),
	// read once like list_scene; 4454 chars since 1.84. Its own budget keeps the growth guard without a contract major.
	// 20-w3-int-3: 5019 chars with the three shared game nodes (timer, pickup, tally) of 2.0; budget 5200.
	// 210-release (2.1.0): 5350 chars once loaded modules' nodes are listed (#1144: "From loaded modules" + the module-text note); budget 5600.
	// 232-release (2.3.2): 5802 chars with #1197's On Enter Area, Turntable, When True and Objectives; budget 6000.
	// 280-release (2.8.0): 6005 chars with the light flicker node; budget 6250.
	const BUDGET = { default: 4000, list_scene: 8000, describe_node_types: 6250 };

			const A = await h.setupPage(browser, 'A', { storage: { agentApi: '1' } });
		await A.page.waitForFunction(() => typeof window.tpAgent?.exec === 'function', undefined, { timeout: 60000 });

		/** @type {{step: string, tool: string, chars: number}[]} */
		const transcript = [];
		/** one turn: run, measure, keep the parsed result @param {string} step @param {string} tool @param {any} args @param {'agent'|'executor'} via */
		const turn = async (step, tool, args, via = 'agent') => {
			const text = await A.page.evaluate(
				async ({ tool, args, via }) => {
					const r = via === 'agent' ? await window.tpAgent.exec(tool, args) : await window.__tp.test.v1.aiTools.executeAiTool(tool, args);
					return JSON.stringify(r);
				},
				{ tool, args, via }
			);
			transcript.push({ step, tool, chars: text.length });
			const budget = BUDGET[tool] ?? BUDGET.default;
			h.check(text.length <= budget, `${step}: ${tool} answers in ${text.length} chars (budget ${budget})`);
			return JSON.parse(text);
		};

		// ---- 1. "What can you do here?" ------------------------------------------------------------
		const help = await turn('what can you do', 'what_can_you_do', {});
		h.check(typeof help.say === 'string' && help.say.length < 300 && /build/.test(help.say), `what_can_you_do has a short spoken line (${help.say})`);
		h.check(!/[{}[\]]|uuid/i.test(help.say), 'the spoken line has no JSON or uuids');
		h.check(Array.isArray(help.tryAsking) && help.tryAsking.length >= 2, 'it suggests requests to try');
		const status = await A.page.evaluate(() => JSON.stringify(window.tpAgent.status()));
		transcript.push({ step: 'status', tool: 'status', chars: status.length });
		h.check(status.length <= BUDGET.default, `status answers in ${status.length} chars`);

		// ---- 2. look, then build a campfire in ONE call --------------------------------------------
		await turn('look first', 'list_scene', {});
		const logs = [0, 1, 2, 3, 4].map((i) => {
			const a = (i / 5) * Math.PI * 2;
			return { kind: 'primitive', primitive: 'Cylinder', name: 'Log ' + (i + 1), position: [Math.cos(a) * 0.5, 0.1, Math.sin(a) * 0.5], rotation: [Math.PI / 2, a, 0], scale: [0.15, 0.8, 0.15], color: '#6b4226' };
		});
		const built = await turn('build a campfire', 'create_objects', {
			objects: [...logs, { kind: 'primitive', primitive: 'Cone', name: 'Flame', position: [0, 0.45, 0], scale: [0.35, 0.7, 0.35], color: '#ff7a1a' }, { kind: 'light', light: 'point', name: 'Fire light', position: [0, 0.8, 0], color: '#ffb066', intensity: 3, distance: 6 }]
		}, 'executor');
		const flame = built.created?.find((/** @type {any} */ c) => c.name === 'Flame') ?? built.created?.[5];
		h.check(Array.isArray(built.created) && built.created.length === 7 && !!flame?.uuid, `the campfire is 7 objects (${JSON.stringify(built).slice(0, 160)})`);

		// ---- 3. "make the flame flicker": look the nodes up, then add them --------------------------
		const groups = await turn('which nodes exist', 'describe_node_types', {});
		h.check(!!groups.groups && Object.keys(groups.groups).length >= 5, 'describe_node_types lists the groups');
		const cards = await turn('how do pulse and blink wire', 'describe_node_types', { types: ['pulse', 'blink', 'onclick', 'latch'] });
		h.check(cards.types?.length === 4 && cards.types.every((/** @type {any} */ c) => c.doc && c.output), 'four full cards, each with a doc and an output');
		const latch = cards.types?.find((/** @type {any} */ c) => c.type === 'latch');
		h.check(['set', 'reset', 'toggle'].every((n) => latch?.inputs?.some((/** @type {any} */ i) => i.name === n)), 'latch lists set/reset/toggle as inputs');
		const flow = await turn('make the flame flicker', 'create_flow_nodes', { graph: flame?.uuid, text: 'n1 = pulse' }, 'executor');
		h.check(!flow.error, `the flame gets a pulse node (${JSON.stringify(flow).slice(0, 160)})`);
		// D24 + T1 agree: a handle describe_node_types names is accepted, one it does not name is refused
		const wired = await turn('click to toggle the light', 'create_flow_nodes', {
			graph: 'scene',
			text: `c = onclick\nl = latch\nc -> l.${latch?.inputs?.[2]?.name ?? 'toggle'}`
		}, 'executor');
		h.check(!wired.error && !wired.partial, `an edge on a described handle lands (${JSON.stringify(wired).slice(0, 200)})`);

		// ---- 4. "make it bigger", then look again ----------------------------------------------------
		await turn('make the flame bigger', 'update_objects', { updates: [{ uuid: flame?.uuid, scale: [0.5, 1, 0.5] }] }, 'executor');
		const after = await turn('look again', 'list_scene', {});
		h.check(JSON.stringify(after).includes('Fire light'), 'the scene summary shows the campfire');

		const total = transcript.reduce((n, t) => n + t.chars, 0);
		h.check(total <= 30000, `the whole voice session reads ${total} chars of results (budget 30000)`);
		console.log('MEASURE ' + JSON.stringify({ total, turns: transcript }));
}
async function section_5(browser) {
	// card-fixlists: scene {action: "open", file: true} through a real connector tab, PREPARE ONLY. The card's press is
	// a real click, so the person's own file picker opens in it (Playwright's filechooser); the picked .tp goes through
	// the app's Open project confirm. The counterfactual: a scene made AFTER the file was exported survives Cancel and
	// is gone after Open project (the open replaced the project). The AI's answer never names the file.
	const path = require('path');
	const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
	const catalog = require(path.join(__dirname, '../../tools/agent/catalog.json'));
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	let choosers = 0;
	page.on('filechooser', () => choosers++);
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'f' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const confirmIdOf = (r) => r?.result?.confirmId ?? r?.confirmId ?? '';
	const press = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		await btn.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
		if (await btn.isVisible().catch(() => false)) {
			await btn.click();
			return 'clicked';
		}
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
	const sceneNames = async () => ((await call('scene', { action: 'list' }, 'read'))?.result?.scenes ?? []).map((s) => s.name);
	const resetPace = () => page.evaluate(() => window.__tp.test.v1.sceneTool.sceneToolResetForTest());
	/** a new scene, answering its card when one is put @param {string} name */
	const makeScene = async (name) => {
		await resetPace();
		// unsaved: "discard": the fixture's scenes are empty, nothing of the person's is on screen
		let r = await call('scene', { action: 'new', name, unsaved: 'discard' });
		const id = confirmIdOf(r);
		if (id) {
			const choices = r?.result?.choices ?? [];
			await press(choices.find((c) => c !== 'Cancel') ?? 'Make it');
			r = await call('scene', { action: 'new', name, unsaved: 'discard', confirmId: id, wait: 10 });
		}
		h.check((await sceneNames()).includes(name), `fixture: the scene "${name}" is made (${short(r)})`);
		return r;
	};

	// ---- 0. the agent package lists the field ------------------------------------------------------------------
	const listed = catalog.connector.tools.find((t) => t.name === 'scene');
	h.check(listed?.inputSchema?.properties?.file?.type === 'boolean', 'agent package connector listing: scene has the field "file"');

	// ---- 1. a project file with one scene, then a second scene made after it ------------------------------------
	await makeScene('Tp Kept');
	const bytes = await page.evaluate(async () => {
		const pf = await window.__tp.test.v1.projectFile;
		const mod = typeof pf === 'function' ? await pf() : pf;
		const out = await mod.exportProject({});
		return Array.from(out.bytes);
	});
	h.check(bytes.length > 100, `the project exported as a .tp (${bytes.length} bytes)`);
	await makeScene('Tp After');
	const before = await sceneNames();
	h.check(before.includes('Tp Kept') && before.includes('Tp After'), `premise: both scenes are in the Library (${before.join(', ')})`);
	const file = { name: 'secret-plan-x.tp', mimeType: 'application/zip', buffer: Buffer.from(bytes) };

	// ---- 2. asked first; Cancel on the card opens no picker -----------------------------------------------------
	await resetPace();
	const ask = await call('scene', { action: 'open', file: true });
	h.check(!!confirmIdOf(ask), `open {file: true} asks the person first (${short(ask)})`);
	h.check(choosers === 0, 'no file picker before the press');
	await press('Cancel');
	const cancelled = await call('scene', { action: 'open', file: true, confirmId: confirmIdOf(ask), wait: 10 });
	h.check(cancelled?.result?.cancelled === true && choosers === 0, `Cancel: nothing opened, no picker (${short(cancelled)})`);

	// ---- 3. Choose file opens the person's picker in the press; Cancel in Open project keeps the project --------
	await resetPace();
	const ask2 = await call('scene', { action: 'open', file: true });
	const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 10000 }), press('Choose file')]);
	h.check(!!chooser, 'the press opened the person\'s file picker');
	const read2 = await call('scene', { action: 'open', file: true, confirmId: confirmIdOf(ask2), wait: 10 });
	h.check(read2?.result?.picking === true, `the answer says the person is picking (${short(read2)})`);
	h.check(!JSON.stringify(read2).includes('secret-plan'), 'the answer never names the file');
	await chooser.setFiles(file);
	await page.locator('button', { hasText: /^\s*Open project\s*$/ }).last().waitFor({ state: 'visible', timeout: 15000 });
	h.check(true, 'the picked file asks Open project');
	await page.locator('button', { hasText: /^\s*Cancel\s*$/ }).last().click();
	await page.waitForTimeout(500);
	const kept = await sceneNames();
	h.check(kept.includes('Tp After'), `Cancel in Open project: the project stays (${kept.join(', ')})`);

	// ---- 4. Choose file, then Open project: the file's project replaces this one --------------------------------
	await resetPace();
	const ask3 = await call('scene', { action: 'open', file: true });
	const [chooser3] = await Promise.all([page.waitForEvent('filechooser', { timeout: 10000 }), press('Choose file')]);
	await chooser3.setFiles(file);
	await page.locator('button', { hasText: /^\s*Open project\s*$/ }).last().click({ timeout: 15000 });
	await h.eventually(sceneNames, (n) => !n.includes('Tp After'), 'Tp After gone', 15000);
	const after = await sceneNames();
	h.check(after.includes('Tp Kept') && !after.includes('Tp After'), `Open project replaced the project with the file's (${after.join(', ')})`);
	const read3 = await call('scene', { action: 'open', file: true, confirmId: confirmIdOf(ask3), wait: 10 });
	h.check(!JSON.stringify(read3).includes('secret-plan'), `the answer after the open never names the file (${short(read3)})`);
}

const SECTIONS = [
	['connector-files-sync-113', section_0],
	['connector-windows-20', section_1],
	['connector-pref-names-20', section_2],
	['connector-scene-templates-20', section_3],
	['connector-voice', section_4],
	['connector-open-tp', section_5],
];

h.run(async () => {
	const only = (process.env.E2E_SECTIONS ?? '').split(',').filter(Boolean);
	const browser = await h.launch();
	for (const [name, section] of SECTIONS) {
		if (only.length && !only.includes(name)) continue;
		console.log('SECTION ' + name);
		try {
			await section(browser);
		} catch (error) {
			h.check(false, `section ${name} threw: ${/** @type {Error} */ (error).message}`);
		}
		await h.finishSection(browser, name);
	}
	await h.finish(browser);
});
