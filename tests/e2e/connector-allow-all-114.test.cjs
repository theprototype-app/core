// 114 (lane 114-allow-all) — "ALLOW EVERYTHING", ONE QUESTION, through a real connector tab (the fake relay) with two apps
// connected (Claude, ChatGPT), every call sent as the agent package's connector listing names it. One page; nothing here
// asserts a frame, so the page stops drawing (the 206b94a5 pattern).
//   1. the agent package: the listing does not name the flagged `all` (the preference list does while the flag is on);
//      the call goes as it is
//   2. flag off (the default): "all" is no preference, no card
//   3. THE OWNER'S CASE (flag ai-allow-all on), "let Claude change my settings without asking each time, then the box
//      gizmo, two-finger pan off, and open the Explorer": ONE question, on a card of its own that "Toasts in drawer only"
//      does not hide, in Q1's words, This session / Always / No; nothing changes before the press; after This session
//      the three changes ask nothing, each leaves its line with Back. Done in one try: one question in all
//   4. never rows stay never: privacy and AI keys are refused by name with no question
//   5. Settings ▸ Privacy lists "Claude: preferences and screen without asking" with Revoke; Revoke makes the next change ask
//   6. another app: ChatGPT is asked for itself (Always offered: a named app); No holds, it is not asked again
//   7. This session ends when the connector disconnects: switched off and on, the next change asks again
//   8. review fixes: the answer is listed from the press; a covered Settings switch reads On while it is held and
//      switching it off ends it (6 also: while one app's card is up, another app's question waits)
// Run: APP_URL='https://theprototype.app:7262/' node tests/e2e/connector-allow-all-114.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const agentDir = path.join(__dirname, '../../tools/agent');

h.run(async () => {
	const catalog = require(path.join(agentDir, 'catalog.json'));
	const { resolveFamilyCall } = await import(pathToFileURL(path.join(agentDir, 'src/catalog.js')).href);
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [
			{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] },
			{ id: 'g_2', client: 'ChatGPT', app: 'ChatGPT', scopes: ['session:read', 'session:edit'] }
		]
	});
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	/** a call as the agent package's connector listing names it */
	const call = async (name, args = {}, grant = 'g_1', timeout = 60000) => {
		const r = resolveFamilyCall(catalog.connector.families, name, args);
		if (r && r.error) return { error: { message: r.error } };
		const tool = r ? r.tool : name;
		const sent = r ? r.args : args;
		if (!catalog.connector.tools.some((t) => t.name === name)) return { error: { message: 'not in the connector listing: ' + name } };
		const id = 'p' + ++seq;
		relay.call(id, tool, sent, 'edit', grant);
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const err = (r) => String(r?.error?.message ?? r?.result?.error ?? '');
	const res = (r) => r?.result ?? {};
	const card = () => page.evaluate(() => {
		const el = document.getElementById('allow-all-card');
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return { text: el.querySelector('#allow-all-text')?.textContent ?? '', buttons: [...el.querySelectorAll('button')].map((b) => b.textContent.trim()), visible: r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden', skip: el.hasAttribute('data-tree-skip') };
	});
	const press = async (label) => {
		const id = '#allow-all-' + label.toLowerCase().replace(/\s+/g, '-');
		await page.locator(id).waitFor({ state: 'visible', timeout: 10000 });
		// the suite pauses rendering (no frame is asserted): its overlay covers the page, so the press is dispatched
		await page.locator(id).dispatchEvent('click');
	};
	const toastTexts = () =>
		page.evaluate(() => {
			let t = [];
			window.__tp.test.v1.toastStore.subscribe((v) => (t = v))();
			return (t ?? []).map((e) => (typeof e === 'string' ? e : String(e.text ?? '')));
		});
	const stored = () =>
		page.evaluate(() => {
			const s = window.__tp.test.v1;
			const of = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			return { style: of(s.gizmoPrefs.gizmoStyle), pan: of(s.trackpadNav.panEnabled) };
		});
	const asked = () => page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().asked);
	const pref = (name, value, extra = {}) => ({ action: 'preference', preference: { ...(name === undefined ? {} : { name }), ...(value === undefined ? {} : { value }) }, ...extra });
	const Q1 = /^Let Claude change your preferences without asking each time\? It covers: .+, and opening your panels, moving your view and opening code\. It never covers sign-in, account, privacy, payment, publishing or sharing; anything that needs your press still waits for you\. An app shown only as "an AI app" \(no name\) is never offered Always, and an earlier Always does not count for it\.$/;

	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
		s.gizmoPrefs.gizmoStyle.set('B');
		s.trackpadNav.panEnabled.set(true);
		localStorage.removeItem('flag:ai-allow-all');
		localStorage.removeItem('show:all-rows');
	});
	await page.waitForTimeout(1200);
	await page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: connector-allow-all-114 asserts no frame'));

	console.log('\n=== 1. the agent package lists it ===');
	const show = catalog.connector.tools.find((t) => t.name === 'show');
	// 857 follow-up: the listing does not name it (the flag is off as shipped); the tab's preference list does, while it is on
	// (1.94 union: the preference clause is 1.93's tier wording, 'name + value changes it if its tier allows')
	h.check(/name \+ value changes it if its tier allows\) \| publish /.test(show?.description ?? '') && !/name all|"all"/.test(show?.description ?? ''), 'show\'s listing does not name the flagged `all` under preference');
	const listOff = (await call('show', { action: 'preference' })).result;
	h.check(/^Change one: /.test(listOff?.note ?? '') && !/"all"/.test(JSON.stringify(listOff ?? {})), 'flag off: the preference list says no word of `all`: ' + String(listOff?.note).slice(0, 120));
	h.check(!catalog.connector.tools.some((t) => /allow/i.test(t.name)), 'no new tool name');

	console.log('\n=== 2. flag off (the default) ===');
	const off = await call('show', pref('all'));
	h.check(/no preference "all"/.test(err(off)) && res(off).needsConfirm === undefined, `"all" is no preference (${short(off)})`);
	h.check((await card()) === null, 'no card');

	console.log('\n=== 3. the owner\'s case: one question, then three changes ===');
	await page.evaluate(() => localStorage.setItem('flag:ai-allow-all', 'on'));
	const hasDrawerOnly = await page.evaluate(() => !!window.__tp.test.v1.toastsInDrawerOnly);
	if (hasDrawerOnly) await page.evaluate(() => window.__tp.test.v1.toastsInDrawerOnly.set(true));
	h.check(hasDrawerOnly, '"Toasts in drawer only" is on for this section (the card must not depend on toasts)');
	const listOn = (await call('show', { action: 'preference' })).result;
	h.check(/"name": "all"/.test(listOn?.note ?? ''), 'flag on: the preference list names the one question: ' + String(listOn?.note).slice(-110));
	const asked0 = await asked();
	const before = await stored();
	const ask = await call('show', pref('all'));
	h.check(res(ask).needsConfirm === true && JSON.stringify(res(ask).choices) === JSON.stringify(['This session', 'Always', 'No']), `asks once: This session / Always / No (${short(ask)})`);
	const c3 = await card();
	h.check(!!c3 && c3.visible && Q1.test(c3.text), `the card is on screen in Q1's words (${short(c3)})`);
	h.check(!!c3 && c3.skip, 'the card is no ui_tree node (data-tree-skip)');
	h.check(!(await toastTexts()).some((t) => /without asking each time/.test(t)), 'it is not a toast');
	h.check(JSON.stringify(await stored()) === JSON.stringify(before), 'nothing changed before the press');
	await press('This session');
	const ok = await call('show', pref(undefined, undefined, { confirmId: res(ask).confirmId, wait: 10 }));
	h.check(res(ok).allowed === true && res(ok).for === 'this session' && res(ok).answer === 'This session', `the person pressed This session (${short(ok)})`);
	h.check((await card()) === null, 'the card is gone');
	const g = await call('show', pref('gizmo_style', 'box'));
	h.check(res(g).needsConfirm === undefined && res(g).value === 'box' && /back/.test(String(res(g).undo)), `box gizmo, no question, with Back (${short(g)})`);
	// show's line is one toast that the next line replaces: read it now
	h.check((await toastTexts()).some((t) => /Claude set Gizmo style to box on this device/.test(t)), 'the change leaves its line');
	const p = await call('show', pref('two_finger_pan', false));
	h.check(res(p).needsConfirm === undefined && (await stored()).pan === false, `two-finger pan off, no question (${short(p)})`);
	const ex = await call('show', { action: 'panel', panel: { name: 'Explorer', state: 'open' } });
	h.check(res(ex).needsConfirm === undefined && !err(ex), `the Explorer opens, no question (${short(ex)})`);
	h.check((await asked()) - asked0 === 1, `done in one try: one question in all (${(await asked()) - asked0})`);
	if (hasDrawerOnly) await page.evaluate(() => window.__tp.test.v1.toastsInDrawerOnly.set(false));

	console.log('\n=== 4. never rows stay never ===');
	for (const name of ['privacy', 'ai key']) {
		const r = await call('show', pref(name, true));
		h.check(/never|no preference/i.test(err(r) + JSON.stringify(res(r))) && res(r).needsConfirm === undefined, `${name}: refused with no question (${short(r)})`);
	}

	console.log('\n=== 5. Settings ▸ Privacy: the row and Revoke ===');
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(true));
	await page.locator('#settings-search').waitFor({ state: 'visible', timeout: 15000 });
	await page.fill('#settings-search', 'without asking');
	await page.locator('#row-show-grant-all-claude').waitFor({ state: 'attached', timeout: 10000 });
	const row = await page.evaluate(() => document.getElementById('row-show-grant-all-claude')?.textContent ?? '');
	h.check(/Claude: preferences and screen without asking/.test(row), `the row in Q1's words (${short(row.slice(0, 160))})`);
	await page.locator('#show-grant-revoke-all-claude').dispatchEvent('click');
	await page.waitForTimeout(300);
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	await page.waitForTimeout(400);
	const after = await call('show', pref('two_finger_pan', true));
	h.check(res(after).needsConfirm === true && (await stored()).pan === false, `after Revoke the next change asks (${short(after)})`);

	console.log('\n=== 6. another app is asked for itself; No holds ===');
	const other = await call('show', pref('all'), 'g_2');
	h.check(res(other).needsConfirm === true && res(other).choices.includes('Always'), `ChatGPT is asked (${short(other)})`);
	h.check(/^Let ChatGPT /.test((await card())?.text ?? ''), 'the card names ChatGPT');
	// one card at a time: while it is up, another app's question waits and the card stays as it is
	const waits = await call('show', pref('all'));
	h.check(/another question open/.test(err(waits)) && res(waits).needsConfirm === undefined, `Claude's question waits while ChatGPT's card is up (${short(waits)})`);
	h.check(/^Let ChatGPT /.test((await card())?.text ?? ''), 'the card still names ChatGPT');
	await press('No');
	const no = await call('show', pref(undefined, undefined, { confirmId: res(other).confirmId, wait: 10 }), 'g_2');
	h.check(res(no).cancelled === true, `No (${short(no)})`);
	const again = await call('show', pref('all'), 'g_2');
	h.check(/said no .* not asked again this session/.test(err(again)) && res(again).needsConfirm === undefined && (await card()) === null, `not asked again this session (${short(again)})`);

	console.log('\n=== 7. This session ends when the connector disconnects ===');
	const ask7 = await call('show', pref('all'));
	await press('This session');
	await call('show', pref(undefined, undefined, { confirmId: res(ask7).confirmId, wait: 10 }));
	const free7 = await call('show', pref('gizmo_style', 'all_in_one'));
	h.check(res(free7).needsConfirm === undefined, `granted again (${short(free7)})`);
	await page.locator('#connect-claude-switch').dispatchEvent('click');
	await h.eventually(() => connectorPhase(A), (ph) => ph !== 'connected' && ph !== 'reconnecting', 'switched off', 15000);
	await page.locator('#connect-claude-switch').dispatchEvent('click');
	await h.eventually(() => connectorPhase(A), (ph) => ph === 'connected', 'connected again', 15000);
	const ask8 = await call('show', pref('gizmo_style', 'box'));
	h.check(res(ask8).needsConfirm === true, `after the disconnect the next change asks (${short(ask8)})`);

	console.log('\n=== 8. the answer is written at the press; a covered Settings switch ends it ===');
	const ask9 = await call('show', pref('all'));
	h.check(res(ask9).needsConfirm === true, `Claude asks again (${short(ask9)})`);
	await press('Always');
	const listed = await page.evaluate(() => window.__tp.test.v1.showGrants.showGrants().some((g) => g.kind === 'all' && g.app === 'Claude' && g.answer === 'always'));
	h.check(listed, 'Always is listed from the press, before the app reads the answer');
	const ok9 = await call('show', pref(undefined, undefined, { confirmId: res(ask9).confirmId, wait: 10 }));
	h.check(res(ok9).allowed === true && res(ok9).for === 'this app on this device', `the app reads Always (${short(ok9)})`);
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(true));
	await page.locator('#settings-search').waitFor({ state: 'visible', timeout: 15000 });
	await page.fill('#settings-search', 'move my view');
	await page.locator('#show-allow-camera').waitFor({ state: 'attached', timeout: 10000 });
	const pressed = () => page.evaluate(() => document.getElementById('show-allow-camera')?.getAttribute('aria-pressed'));
	h.check((await pressed()) === 'true', `"Move my view" reads On while everything is allowed (${await pressed()})`);
	await page.locator('#show-allow-camera').dispatchEvent('click');
	await h.eventually(pressed, (v) => v === 'false', 'the switch reads Off', 10000);
	const held = await page.evaluate(() => {
		const g = window.__tp.test.v1.showGrants;
		return { all: g.alwaysAllowed('all', 'Claude'), panel: g.heldByAll('panel', 'Claude'), prefs: g.heldByAll('prefs', 'Claude') };
	});
	h.check(held.all === false && held.panel === false && held.prefs === false, `switching it off ends "allow everything" for Claude (${JSON.stringify(held)})`);
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	await page.waitForTimeout(400);
	const ask10 = await call('show', pref('two_finger_pan', true));
	h.check(res(ask10).needsConfirm === true && (await stored()).pan === false, `the next change asks again (${short(ask10)})`);
	await page.evaluate(() => window.__tp.test.v1.showGrants.revokeAllGrants());

	await page.evaluate(() => localStorage.removeItem('flag:ai-allow-all'));
	// h.finish: a FAIL line makes the exit code non-zero
	await h.finish(browser);
});
