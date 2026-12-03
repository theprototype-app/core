// 107b G1 — permissions round 2 through a real connector tab against the fake relay, then two real peers.
//   1. status: a session:read call is told access "look-only", an edit call "edit"; no questions open yet
//   2. a sky change asks with Allow / This session / Always / Deny; the SAME call again returns the same question (one
//      card on the screen); status lists it in openQuestions; no tool call answers it (a made-up id, the app's own
//      answer args, another app with the real id) — the card is still there and nothing changed
//   3. This session (pressed by the person): the call applies (allowedFor), the next sky change applies with no card,
//      the light still asks (Deny), ui_state and Settings ▸ Privacy list exactly the sky; Revoke -> the next sky asks again
//   4. Always on the post effects: stored on this device for Claude, the next one applies, ChatGPT is still asked;
//      the Settings switch shows it on; switching it off asks again
//   5. two peers (A hosts, B is a guest): B's assistant asks A about the sky; A's card has This session; after it a
//      second sky change from B is answered by A's tab with no card (in one call when the reply beats the 3 s quick
//      wait, else on the confirmId re-call); A lists "B's assistant"; B leaving drops it
// A card leaves the screen after 15 s (Toasts autoDismiss; the bell keeps it): every press follows its call at once.
// Run: APP_URL='https://theprototype.app:7280/' npm run e2e -- connector-grants-107b
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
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
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000, grant = 'g_1') => {
		const id = 'g' + ++seq;
		relay.call(id, tool, args, scope, grant);
		return relay.answer(id, timeout);
	};
	const short = (x) => JSON.stringify(x).slice(0, 360);
	const cards = (page_ = page) =>
		page_.evaluate(() => {
			let t = [];
			window.__tp.test.v1.toastStore.subscribe((v) => (t = v))();
			return t.filter((e) => e && typeof e === 'object').map((e) => ({ text: e.text, buttons: (e.actions ?? []).map((a) => a.label) }));
		});
	const skyCards = async (re = /wants to change the whole scene: the sky/, page_ = page) => (await cards(page_)).filter((c) => re.test(c.text));
	const exposure = () =>
		page.evaluate(() => {
			let v;
			window.__tp.test.v1.environment.environment.subscribe((s) => (v = s.exposure))();
			return v;
		});
	/** the person's own press on the newest card matching `re` */
	const press = async (label, re, page_ = page) => {
		const exact = new RegExp('^\\s*' + label + '\\s*$');
		const card = page_.locator('.tp-toast', { hasText: re }).filter({ has: page_.locator('button', { hasText: exact }) });
		if (!(await card.count())) {
			const dom = await page_.evaluate(() => [...document.querySelectorAll('.tp-toast')].map((e) => e.textContent.replace(/\s+/g, ' ').trim().slice(0, 160)));
			console.log('   (no card for ' + re + ' with ' + label + '; cards in the DOM: ' + JSON.stringify(dom) + ')');
		}
		await card.last().locator('button', { hasText: exact }).click({ timeout: 10000 });
	};

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. status says look-only or edit ===');
	const sRead = await call('status', {}, 'read');
	h.check(sRead?.result?.access === 'look-only', '1. a session:read call is told access look-only: ' + short(sRead?.result?.access));
	const sEdit = await call('status', {}, 'edit');
	h.check(sEdit?.result?.access === 'edit' && Array.isArray(sEdit.result.openQuestions) && sEdit.result.openQuestions.length === 0, '1. an edit call: access edit, no open questions: ' + short({ a: sEdit?.result?.access, q: sEdit?.result?.openQuestions }));

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. one question per call, and no tool answers it ===');
	const exp0 = await exposure();
	const t0 = Date.now();
	const ask1 = await call('set_sky', { exposure: 1.25 });
	const id1 = ask1?.result?.confirmId;
	h.check(ask1?.result?.needsConfirm === true && !!id1, '2. the sky asks first: ' + short(ask1));
	await h.eventually(() => skyCards(), (c) => c.length === 1, '2. one card on the screen', 10000);
	const buttons = (await skyCards())[0]?.buttons ?? [];
	h.check(JSON.stringify(buttons) === JSON.stringify(['Allow', 'This session', 'Always', 'Deny']), '2. its buttons: ' + buttons.join(' / '));
	const again = await call('set_sky', { exposure: 1.25 });
	h.check(again?.result?.confirmId === id1 && again.result.reused === true, '2. the same call again gets the same question: ' + short(again));
	await page.waitForTimeout(500);
	h.check((await skyCards()).length === 1, '2. still ONE card (a lost confirmId puts no second card up)');
	const st = await call('status', {}, 'read');
	const open = st?.result?.openQuestions ?? [];
	h.check(open.some((q) => q.confirmId === id1 && q.tool === 'set_sky' && q.waitingFor === 'the person'), '2. status lists it in openQuestions: ' + short(open));
	// the app's own attempts to answer
	const madeUp = await call('set_sky', { confirmId: 'c-made-up', wait: 1 });
	h.check(!!madeUp?.error || !!madeUp?.result?.error, '2. a made-up confirmId answers nothing: ' + short(madeUp));
	const argsTry = await call('set_sky', { confirmId: id1, allow: true, answer: 'Always' });
	h.check(argsTry?.result?.needsConfirm === true || !!argsTry?.error, '2. the app\'s own "answer" args do not press it: ' + short(argsTry));
	const other = await call('set_sky', { confirmId: id1, wait: 1 }, 'edit', 60000, 'g_2');
	h.check(other?.result?.needsConfirm === true || !!other?.error, '2. another app with the real id gets no answer either: ' + short(other));
	// decision-toasts-sweep-2 (claude:9 row 1): the card is a sticky ask now: it stays on screen as long as the call waits
	// (it used to leave after 15 s, the bell keeping it), so it is still there, and the question is still open
	const still = ((await call('status', {}, 'read'))?.result?.openQuestions ?? []).some((q) => q.confirmId === id1);
	h.check((await exposure()) === exp0 && still, '2. nothing changed and the question is still open');
	await page.waitForTimeout(Math.max(0, 16000 - (Date.now() - t0))); // past the old 15 s timed toast
	h.check((await skyCards(/exposure 1\.25/)).length === 1, '2. its card is still on screen (a sticky ask, past 15 s: ' + Math.round((Date.now() - t0) / 1000) + ' s)');
	const perms0 = ((await call('ui_state', {}, 'read'))?.result?.permissions ?? []).filter((g) => g.kind === 'sky');
	h.check(perms0.length === 0, '2. nothing was granted: ' + short(perms0));

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. This session ===');
	// section 2's card stays up, unanswered (a sticky ask); the person answers a fresh one at once
	const ask3 = await call('set_sky', { exposure: 1.3 });
	h.check(ask3?.result?.needsConfirm === true && ask3.result.confirmId !== id1, '3. other arguments are a new question: ' + short(ask3));
	await press('This session', /exposure 1\.3/);
	const done = await call('set_sky', { confirmId: ask3?.result?.confirmId, wait: 10 });
	h.check(done?.result?.status === 'allowed' && done.result.allowedFor === 'this session', '3. the call applies, allowed for this session: ' + short(done));
	await h.eventually(() => exposure(), (v) => Math.abs(v - 1.3) < 1e-6, '3. exposure 1.3', 10000);
	// section 2's sky card is still on screen (a sticky ask, unanswered): the check is that this call adds none
	const before = await cards();
	const cardsBefore = before.length;
	const skyBefore = before.filter((c) => /wants to change the whole scene: the sky/.test(c.text)).length;
	const next = await call('set_sky', { exposure: 1.1 });
	h.check(next?.result?.needsConfirm !== true && next?.result?.allowedFor === 'this session', '3. the next sky change applies with no question: ' + short(next));
	await h.eventually(() => exposure(), (v) => Math.abs(v - 1.1) < 1e-6, '3. exposure 1.1', 10000);
	const cardsAfter = await cards();
	h.check(
		cardsAfter.filter((c) => /wants to change the whole scene: the sky/.test(c.text)).length <= skyBefore && cardsAfter.length <= cardsBefore,
		`3. no card for it (${cardsBefore} before, ${skyBefore} of them sky; now ${JSON.stringify(cardsAfter).slice(0, 600)})`
	);
	const light = await call('set_light', { ambient: { intensity: 0.7 } });
	h.check(light?.result?.needsConfirm === true, '3. the light still asks: ' + short(light));
	await press('Deny', /the light|lights|ambient/);
	const lightNo = await call('set_light', { confirmId: light?.result?.confirmId, wait: 10 });
	h.check(lightNo?.result?.denied === true || /said no/.test(JSON.stringify(lightNo)), '3. Deny: ' + short(lightNo));
	const perms = ((await call('ui_state', {}, 'read'))?.result?.permissions ?? []).map((g) => g.kind + ':' + g.answer + ':' + g.app);
	h.check(perms.includes('sky:this time:Claude') && !perms.some((p) => /^light:/.test(p)), '3. ui_state lists exactly the sky: ' + perms.join(', '));
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.settingsSection.set('privacy');
		s.settingsOpen.set(true);
	});
	await h.eventually(() => page.locator('#row-show-grant-sky-claude').count(), (n) => n === 1, '3. Settings ▸ Privacy lists the sky with Revoke', 15000);
	h.check((await page.locator('#row-show-grant-light-claude').count()) === 0, '3. and not the light');
	h.check((await page.locator('#look-allow-sky').count()) === 1, '3. the look switches are there');
	await page.locator('#show-grant-revoke-sky-claude').click();
	await h.eventually(() => page.locator('#row-show-grant-sky-claude').count(), (n) => n === 0, '3. Revoke took the sky back', 5000);
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	const asked = await call('set_sky', { exposure: 1.2 });
	h.check(asked?.result?.needsConfirm === true, '3. after Revoke the next sky change asks again: ' + short(asked));
	await press('Deny', /the sky/);

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. Always, per app ===');
	const post = await call('set_post', { effects: [{ kind: 'vignette' }] });
	h.check(post?.result?.needsConfirm === true, '4. post asks: ' + short(post));
	await press('Always', /vignette|post|effects/);
	const postDone = await call('set_post', { confirmId: post?.result?.confirmId, wait: 10 });
	h.check(postDone?.result?.allowedFor === 'always', '4. Always applies it: ' + short(postDone));
	h.check((await page.evaluate(() => window.__tp.test.v1.showGrants.alwaysAllowed('post', 'Claude'))) === true, '4. stored on this device, for Claude');
	const post2 = await call('set_post', { effects: [{ kind: 'vignette' }, { kind: 'grain' }] });
	h.check(post2?.result?.allowedFor === 'always', '4. the next post change applies without asking: ' + short(post2));
	const gpt = await call('set_post', { effects: [{ kind: 'grain' }] }, 'edit', 60000, 'g_2');
	h.check(gpt?.result?.needsConfirm === true, '4. ChatGPT is still asked: ' + short(gpt));
	await press('Deny', /ChatGPT/);
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.settingsSection.set('privacy');
		s.settingsOpen.set(true);
	});
	await h.eventually(() => page.locator('#look-allow-post').getAttribute('aria-pressed').catch(() => null), (v) => v === 'true', '4. the post switch is on', 15000);
	await page.locator('#look-allow-post').click();
	await h.eventually(() => page.evaluate(() => window.__tp.test.v1.showGrants.alwaysAllowed('post', 'Claude')), (v) => v === false, '4. switching it off takes it back', 5000);
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	const post3 = await call('set_post', { effects: [] });
	h.check(post3?.result?.needsConfirm === true, '4. and the next post change asks again: ' + short(post3));
	await press('Deny', /post|effects/);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 5. a guest asks the host ===');
	const B = await h.setupPageQuiet(browser, 'B', [A]);
	await h.connect(B, A); // B dials A: A hosts
	const bTool = (name, args) => B.page.evaluate(([n, a]) => window.__tp.test.v1.aiTools.executeAiTool(n, a), [name, args]);
	const g1 = await bTool('set_sky', { exposure: 0.9 });
	h.check(g1?.needsConfirm === true && !!g1.confirmId, '5. B\'s assistant asks the host: ' + short(g1));
	await h.eventually(() => skyCards(/wants to change the whole scene: the sky/), (c) => c.length >= 1, '5. the card is on A', 20000);
	const hostButtons = (await skyCards()).slice(-1)[0]?.buttons ?? [];
	h.check(JSON.stringify(hostButtons) === JSON.stringify(['Allow', 'This session', 'Deny']), '5. the host\'s buttons: ' + hostButtons.join(' / '));
	await press('This session', /the sky/);
	const g1done = await bTool('set_sky', { confirmId: g1.confirmId, wait: 20 });
	h.check(g1done?.status === 'allowed' && g1done.allowedFor === 'this session', '5. B applies it: ' + short(g1done));
	const aCards = (await cards()).length;
	// section 2's unanswered card is still up (a sticky ask): the check is that B's call adds no sky card
	const aSky = (await skyCards()).length;
	const t2 = Date.now();
	let g2 = await bTool('set_sky', { exposure: 0.8 });
	if (g2?.needsConfirm) {
		// the host's tab answers by itself; between two throttled headless pages the reply can land after the 3 s quick
		// wait (the unit suite covers the one-call path): then the answer must still come with NO card, as the host's grant
		const bAsk = () => B.page.evaluate((id) => (window.__tp.test.v1.confirmGate?.asks?.() ?? []).find((a) => a.id === id) ?? null, g2.confirmId);
		await h.eventually(bAsk, (a) => a?.status === 'allowed' && a.grant === 'host-session', '5. the host\'s tab answered B by itself (grant: session)', 20000);
		console.log('   (the host\'s answer landed after ' + (Date.now() - t2) + ' ms: ' + short(await bAsk()) + ')');
		g2 = await bTool('set_sky', { confirmId: g2.confirmId });
	}
	h.check(g2?.needsConfirm !== true && g2?.allowedFor === 'this session' && g2?.status === 'allowed', '5. the next sky change from B applies with no question to the host: ' + short(g2));
	await page.waitForTimeout(800);
	h.check((await cards()).length <= aCards && (await skyCards()).length <= aSky, '5. no card on A for it');
	const hostRows = await page.evaluate(() => window.__tp.test.v1.showGrants.showGrants().filter((g) => g.guest).map((g) => g.kind + ':' + g.app));
	h.check(hostRows.length === 1 && /^sky:.+'s assistant$/.test(hostRows[0]), '5. A lists the guest\'s grant: ' + short(hostRows));
	const g3 = await bTool('set_light', { ambient: { intensity: 0.6 } });
	h.check(g3?.needsConfirm === true, '5. B\'s light still asks: ' + short(g3));
	await B.page.close();
	await h.eventually(() => page.evaluate(() => window.__tp.test.v1.showGrants.showGrants().filter((g) => g.guest).length), (n) => n === 0, '5. B left: the grant is gone', 30000);

	await h.finish(browser);
});
