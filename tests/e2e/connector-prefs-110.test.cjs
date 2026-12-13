// 110 (lane 110-settings-ask) — THIS DEVICE'S PREFERENCES, ASK ONCE PER APP, through a real connector tab (the fake
// relay) with two apps connected (Claude, ChatGPT). One page: a preference is this device's own, nothing is sent, and
// nothing here asserts a frame, so the page stops drawing (the 206b94a5 pattern).
//   1. the agent package lists it: show has the action `preference` and the field `value`; show is sent as it is,
//      set_look {quality} resolves to set_quality
//   2. the list asks nothing and shows no value before the person's answer
//   3. THE SCOUT'S REQUEST, "switch my gizmo to the box style and turn off two-finger pan": two calls, one question.
//      The first asks (Always / This time / No, in its own words, never show's kinds); nothing changes before the
//      answer; Always applies it with a `changed` block and a line with Back; the second asks nothing
//   4. the list now shows values; the grant is `prefs` only (show's other kinds still ask)
//   5. Back: the person's Back on the line, then show {back}: both rows are as they were
//   6. Never: privacy, AI key, connection, account names are refused by name, with no question; an unknown row and a
//      wrong value change nothing; the Settings dialog never opened
//   7. another app is asked for itself: ChatGPT sees no value, asks on its own card, No stays a No
//   8. Settings > Privacy shows "Change this device's preferences" on; switched off, Claude asks again (This time);
//      the This time row has Revoke
//   9. set_quality rides the same answer (no second question); after Revoke it asks, and No changes nothing
// Run: APP_URL='https://theprototype.app:6150/' node tests/e2e/connector-prefs-110.test.cjs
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
	const tabTools = () => relay.frames.find((x) => x.f.type === 'hello')?.f?.tools ?? [];
	/** a call as the agent package's connector listing names it: a family resolves to its fine tool, a tool goes as it is */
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
	const short = (x) => String(JSON.stringify(x)).slice(0, 340);
	const err = (r) => String(r?.error?.message ?? r?.result?.error ?? '');
	const res = (r) => r?.result ?? {};
	const answerAsk = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if ((await btn.isVisible().catch(() => false)) && (await btn.dispatchEvent('click', {}, { timeout: 3000 }).then(() => true, () => false))) return 'clicked';
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
	const toasts = () =>
		page.evaluate(() => {
			let t = [];
			window.__tp.test.v1.toastStore.subscribe((v) => (t = v))();
			return (t ?? []).map((e) => (typeof e === 'string' ? { text: e, actions: [] } : { id: e.id, text: String(e.text ?? ''), actions: (e.actions ?? []).map((a) => a.label) }));
		});
	const QUESTION = /change this device's preferences \(quality, controls, gizmo and layout\)\?/;
	const cards = async () => (await toasts()).filter((t) => QUESTION.test(t.text));
	/** the stored values the suite changes, read from their own stores (never through the tool) */
	const stored = () =>
		page.evaluate(() => {
			const s = window.__tp.test.v1;
			const of = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
			return { style: of(s.gizmoPrefs.gizmoStyle), size: of(s.gizmoPrefs.gizmoSize), pan: of(s.trackpadNav.panEnabled), quality: of(s.qualityGovernor.qualityPreset) };
		});
	const grantsOf = (kind) => page.evaluate((k) => window.__tp.test.v1.showGrants.showGrants().filter((g) => g.kind === k), kind);
	const isOn = (sel) => page.evaluate((s) => document.querySelector(s)?.getAttribute('aria-pressed') ?? '', sel);
	const SHOW = 'show';
	const pref = (name, value, extra = {}) => ({ action: 'preference', preference: { ...(name === undefined ? {} : { name }), ...(value === undefined ? {} : { value }) }, ...extra });

	// a clean device with known rows
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
		s.gizmoPrefs.gizmoStyle.set('B');
		s.gizmoPrefs.gizmoSize.set('M');
		s.trackpadNav.panEnabled.set(true);
	});
	await page.waitForTimeout(1200);
	await page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: connector-prefs-110 asserts no frame'));
	const start = await stored();
	h.check(start.style === 'B' && start.size === 'M' && start.pan === true, `premise: gizmo style all in one, handle size M, two-finger pan on (${short(start)})`);

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. the agent package lists it ===');
	const listed = catalog.connector.tools.find((t) => t.name === SHOW);
	h.check(!!listed && listed.inputSchema.properties.action.enum.includes('preference') && !!listed.inputSchema.properties.preference?.properties?.value, 'the connector listing: show has the action preference and its object\'s field value');
	h.check(/preference \(a Settings row by name; name \+ value changes it if its tier allows\)/.test(listed?.description ?? ''), 'the listing says what preference is, in one clause (114)');
	h.check(resolveFamilyCall(catalog.connector.families, SHOW, pref('gizmo_style', 'box')) === null, 'show is a tool of its own: the call goes as it is');
	h.check(JSON.stringify(resolveFamilyCall(catalog.connector.families, 'set_look', { action: 'quality', quality: { level: 'low' } })) === '{"tool":"set_quality","args":{"level":"low"}}', 'set_look {quality} resolves to set_quality');
	h.check(tabTools().includes('show') && tabTools().includes('set_quality'), 'the connector tab answers show and set_quality');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. the list: no question, no values yet ===');
	const before = (await toasts()).length;
	const list = await call(SHOW, pref());
	const items = res(list).items ?? [];
	h.check(res(list).count === 26 && items.length === 26 && res(list).more === 0 && !res(list).needsConfirm, `the list is narrow: 26 rows (1.93: + speak_replies; Q27: + vertex_dot_size, triangulation_wire; 1.97: + thinking_effort, reply_details), more 0 (${short({ count: res(list).count, groups: res(list).summary?.groups })})`);
	h.check(items.every((i) => !('value' in i)) && /hidden/.test(String(res(list).summary?.values)), 'no value is shown before the person has answered');
	h.check(/Never, not even with a question: privacy, safety/.test(String(res(list).summary?.never)), 'the list says what is never changed');
	const controls = await call(SHOW, pref('controls'));
	h.check(res(controls).count === 16 && (res(controls).items ?? []).every((i) => i.group === 'controls'), `a group lists its rows (controls: ${res(controls).count})`);
	h.check((await toasts()).length === before && (await cards()).length === 0, 'reading the list asked nothing');

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. the scout\'s request: "switch my gizmo to the box style and turn off two-finger pan" ===');
	const ask = await call(SHOW, pref('gizmo_style', 'box'));
	h.check(res(ask).needsConfirm === true && typeof res(ask).confirmId === 'string', `call 1 asks first (${short(ask)})`);
	h.check(JSON.stringify(res(ask).choices) === '["Always","This time","No"]', `Always / This time / No (${short(res(ask).choices)})`);
	const card = (await cards())[0]?.text ?? '';
	h.check(/^Let Claude change this device's preferences \(quality, controls, gizmo and layout\)\? First: Gizmo style: box\. Each change shows here and can be put back\. Privacy, safety, sign-in, account and connection are never changed\.$/.test(card), `the card, word for word (${short(card)})`);
	h.check(!/open and close|move your view|open code|Undo and Redo|names and values/.test(card), 'the card names only preferences, never show\'s other kinds');
	h.check((await stored()).style === 'B', 'nothing changed before the answer');
	h.check((await answerAsk('Always')) !== 'none', 'the person answers Always');
	const done = await call(SHOW, pref(undefined, undefined, { confirmId: res(ask).confirmId, wait: 10 }));
	h.check(res(done).preference === 'gizmo_style' && res(done).value === 'box' && res(done).was === 'all_in_one', `applied: gizmo_style all_in_one -> box (${short(done)})`);
	const ch = res(done).changed ?? {};
	h.check(JSON.stringify(ch.preferences) === '[{"name":"gizmo_style","before":"all_in_one","after":"box"}]' && Array.isArray(ch.objects) && ch.objects.length === 0 && /this device only/.test(String(ch.say)), `the answer carries changed (${short(ch)})`);
	h.check((await stored()).style === 'D', 'the gizmo store holds the box style (D)');
	const line = (await toasts()).find((t) => t.id === 'show-line');
	h.check(line?.text === 'Claude set Gizmo style to box on this device.' && line.actions.includes('Back'), `a line with Back on the person's screen (${short(line)})`);
	const nCards = (await toasts()).length;
	const pan = await call(SHOW, pref('two_finger_pan', false));
	h.check(!res(pan).needsConfirm && res(pan).preference === 'two_finger_pan' && res(pan).value === false && res(pan).was === true, `call 2 asks nothing and applies (${short(pan)})`);
	h.check((await stored()).pan === false && (await cards()).length === 0 && (await toasts()).length <= nCards, 'two-finger pan is off; no second question');
	console.log('     the request took 2 tool calls (+ 1 re-call for the answer), no workaround');

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. values shown now; the grant is prefs only ===');
	const list2 = await call(SHOW, pref('gizmo'));
	const g2 = Object.fromEntries((res(list2).items ?? []).map((i) => [i.name, i.value]));
	h.check(g2.gizmo_style === 'box' && g2.gizmo_size === 'medium' && res(list2).summary?.values === 'shown', `the list shows the values in the call's own words (${short(g2)})`);
	const gr = await grantsOf('prefs');
	h.check(gr.length === 1 && gr[0].answer === 'always' && gr[0].app === 'Claude' && /change this device's preferences/.test(gr[0].what), `the grants list names it (${short(gr)})`);
	const others = await page.evaluate(() => ['panel', 'camera', 'code', 'undo', 'play', 'press', 'read', 'assistant'].map((k) => window.__tp.test.v1.showGrants.alwaysAllowed(k, 'Claude')));
	h.check(others.every((x) => x === false), `Always for preferences covers no other kind (${short(others)})`);
	const panelAsk = await call(SHOW, { action: 'panel', panel: { name: 'Profiler', state: 'open' } });
	h.check(res(panelAsk).needsConfirm === true, 'show {panel} still asks its own question');
	await answerAsk('No');
	await call(SHOW, { action: 'panel', panel: { name: 'Profiler', state: 'open' }, confirmId: res(panelAsk).confirmId, wait: 10 });
	const one = await call(SHOW, pref('two_finger_pan'));
	h.check(res(one).preference?.value === false && /Settings > Controls/.test(String(res(one).where)), `one row reads its value and where the person finds it (${short(one)})`);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 5. Back ===');
	const backBtn = page.locator('.tp-toast', { hasText: 'Two-finger pan' }).locator('.tp-toast-action', { hasText: 'Back' }).last();
	const pressed = await backBtn.dispatchEvent('click', {}, { timeout: 5000 }).then(() => true, () => false);
	await h.eventually(async () => (await stored()).pan, (v) => v === true, 'the person\'s Back puts two-finger pan back on', 5000);
	h.check(pressed, 'the person pressed Back on the line');
	const back = await call(SHOW, { action: 'back' });
	h.check(res(back).back === true && /Gizmo style back to all_in_one/.test(String(res(back).did)) && (await stored()).style === 'B', `show {back} puts the gizmo style back (${short(back)})`);
	// Q27: the two mesh-edit display rows go through the same question (already Always) and write the toolbar's own keys.
	// After the Back rows (194-int): two more changes in section 4 would be the newest on the Back line, so Back took them instead of the gizmo style
	const dot = await call(SHOW, pref('vertex_dot_size', 2));
	const tri = await call(SHOW, pref('triangulation_wire', true));
	const keys = await page.evaluate(() => [localStorage.getItem('vertexHandleScale'), localStorage.getItem('meshEditTriWire')]);
	h.check(!res(dot).needsConfirm && res(dot).value === 2 && res(tri).value === true && keys[0] === '2' && keys[1] === 'true', `vertex dot size and triangulation wire apply and are stored (${short(keys)})`);
	// 197-chat-wait: the in-app chat's thinking level (ONE field of the person's ACTIVE chat provider) and the details
	// line switch go through the same question (already Always). The provider here is made up: no request leaves.
	const provId = await page.evaluate(() => {
		const p = window.__tp.test.v1.aiProviders;
		const id = p.addAiProvider({ preset: 'custom', label: 'PrefsMock', baseUrl: 'https://mock.invalid/v1', apiKey: 'k', model: 'mock-1' });
		p.setAiActiveProvider(id);
		return id;
	});
	const provRow = () => page.evaluate((id) => new Promise((r) => window.__tp.test.v1.aiProviders.aiProviders.subscribe((l) => r(l.find((x) => x.id === id) ?? null))()), provId);
	const think = await call(SHOW, pref('thinking_effort', 'high'));
	const thinkRow = await provRow();
	h.check(!res(think).needsConfirm && res(think).preference === 'thinking_effort' && res(think).value === 'high' && res(think).was === 'default', `197: thinking_effort default -> high through show {preference} (${short(think).slice(0, 160)})`);
	h.check(thinkRow?.thinking === 'high' && thinkRow.baseUrl === 'https://mock.invalid/v1' && thinkRow.apiKey === 'k' && thinkRow.model === 'mock-1', `197: only the thinking field of the active provider changed (${short({ thinking: thinkRow?.thinking, model: thinkRow?.model })})`);
	const thinkBad = await call(SHOW, pref('thinking_effort', 'maximum'));
	h.check(!!err(thinkBad) && (await provRow())?.thinking === 'high', `197: a level that does not exist changes nothing (${short(err(thinkBad)).slice(0, 110)})`);
	const details = await call(SHOW, pref('reply_details', true));
	const detailsNow = await call(SHOW, pref('reply_details'));
	h.check(!res(details).needsConfirm && res(details).value === true && res(details).was === false && res(detailsNow).preference?.value === true, `197: reply_details off -> on, and reads back on (${short(details).slice(0, 140)})`);
	for (const name of ['thinking_budget', 'idle_wait', 'ai_api_key', 'ai_model']) {
		const no = await call(SHOW, pref(name, 1));
		h.check(!!err(no) && !res(no).needsConfirm, `197: ${name} is not a preference row (${short(err(no)).slice(0, 80)})`);
	}
	await call(SHOW, pref('reply_details', false));
	await page.evaluate((id) => window.__tp.test.v1.aiProviders.removeAiProvider(id), provId); // its thinking level goes with it
	// applied preference changes are paced (10 a minute) and these rows spent three: let the minute pass, so the rows
	// below meet the same budget they had before
	await new Promise((r) => setTimeout(r, 61000));

	const dotBad = await call(SHOW, pref('vertex_dot_size', 9));
	h.check(/0\.2 to 3/.test(err(dotBad)), `a dot size out of range is refused with the range (${short(err(dotBad)).slice(0, 90)})`);

	// ---- 6 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 6. Never, and nothing by guess ===');
	const n0 = (await toasts()).length;
	for (const [name, surface] of [['privacy', 'privacy'], ['analytics', 'privacy'], ['ai_api_key', 'AI keys'], ['connection_server', 'connection'], ['account_email', 'sign-in and account'], ['vr_comfort', 'safety'], ['sharing', 'sharing']]) {
		const r = await call(SHOW, pref(name, true));
		h.check(new RegExp('belongs to ' + surface).test(err(r)) && /an app never changes it, not even with a question/.test(err(r)) && !res(r).needsConfirm, `"${name}" is refused by name (${short(err(r)).slice(0, 150)})`);
	}
	const theme = await call(SHOW, pref('theme', 'dark'));
	// 114: every Settings row answers by its own tier (the owner's approved map)
	h.check(/"Theme" is ask once, but an app cannot change it yet/.test(err(theme)) && /nothing changed/.test(err(theme)) && !res(theme).needsConfirm, `an ask-once row with no binding says so (${short(err(theme)).slice(0, 130)})`);
	const turning = await call(SHOW, pref('Turning', 'smooth'));
	h.check(/"Turning" is never changed by an app, not even with a question: motion comfort/.test(err(turning)) && !res(turning).needsConfirm, `a VR comfort row is an explicit never (${short(err(turning)).slice(0, 130)})`);
	const autosave = await call(SHOW, pref('Autosave', false));
	h.check(/prepare is not on yet: the person changes this in Settings/.test(err(autosave)) && !res(autosave).needsConfirm, `a prepare row waits for the person (${short(err(autosave)).slice(0, 130)})`);
	const near = await call(SHOW, pref('shadowz', 'low'));
	h.check(/no preference "shadowz": nothing changed\. Nearest: shadow_quality/.test(err(near)) && err(near).length < 700, `no such row names the 5 nearest (${short(err(near)).slice(0, 130)})`);
	const wrong = await call(SHOW, pref('gizmo_style', 'banana'));
	h.check(!!err(wrong) && !res(wrong).needsConfirm && (await stored()).style === 'B', `a wrong value changes nothing (${short(err(wrong)).slice(0, 150)})`);
	h.check((await cards()).length === 0 && (await toasts()).filter((t) => t.id !== 'show-line').length <= n0, 'none of them put a question up');
	h.check(!(await page.locator('#settings-main').first().isVisible().catch(() => false)) && !(await page.locator('#settings-search').first().isVisible().catch(() => false)), 'the Settings dialog never opened');

	// ---- 6b (114 row 4) ------------------------------------------------------------------------------------------
	console.log('\n=== 6b. Prepare: the agent fills it, the person presses Apply (flag ai-prepare-card) ===');
	await page.evaluate(() => localStorage.setItem('flag:ai-prepare-card', 'on'));
	const auto0 = res(await call(SHOW, pref('Autosave'))).preference?.value;
	h.check(typeof auto0 === 'boolean', `a prepare row reads its value (${auto0})`);
	const onOff = (v) => (v ? 'on' : 'off');
	const prep = await call(SHOW, pref('Autosave', !auto0));
	h.check(res(prep).status === 'pending' && res(prep).waitingFor === 'the person' && /^waiting for the person/.test(res(prep).note ?? '') && !res(prep).needsConfirm, `the agent is told "waiting for the person" (${short(prep)})`);
	await page.locator('#prepare-card').waitFor({ state: 'visible', timeout: 10000 });
	const prepText = await page.evaluate(() => document.getElementById('prepare-card-text')?.textContent ?? '');
	h.check(prepText === `Claude prepared a change: Autosave from ${onOff(auto0)} to ${onOff(!auto0)}. Apply it?`, `the card says master Q2 (${short(prepText)})`);
	const skip = await page.evaluate(() => { const c = document.getElementById('prepare-card'); return !!c && c.hasAttribute('data-tree-skip') && c.getAttribute('role') === 'alertdialog'; });
	h.check(skip, 'the card is skipped by the ui tree: no agent reads or presses it');
	const autoMid = res(await call(SHOW, pref('Autosave'))).preference?.value;
	h.check(autoMid === auto0, `nothing changed before the press (${autoMid})`);
	const reading = call(SHOW, pref('Autosave', undefined, { confirmId: res(prep).confirmId, wait: 20 }));
	await page.locator('#prepare-card-apply').dispatchEvent('click'); // the person's press (dispatch: a headless tab's render-paused overlay covers the screen)
	const applied = await reading;
	h.check(res(applied).applied === true && res(applied).value === !auto0 && res(applied).answer === 'Apply', `the person's Apply wrote it; the agent reads applied (${short(applied)})`);
	h.check((await page.locator('#prepare-card').count()) === 0, 'the card is gone after the press');
	const bin0 = res(await call(SHOW, pref('Keep a recycle bin'))).preference?.value;
	const prep2 = await call(SHOW, pref('Keep a recycle bin', !bin0));
	await page.locator('#prepare-card').waitFor({ state: 'visible', timeout: 10000 });
	await page.locator('#prepare-card-not-now').dispatchEvent('click');
	const notNow = await call(SHOW, pref('Keep a recycle bin', undefined, { confirmId: res(prep2).confirmId, wait: 5 }));
	h.check(res(notNow).cancelled === true && res(await call(SHOW, pref('Keep a recycle bin'))).preference?.value === bin0, `Not now: nothing changed (${short(notNow)})`);
	const backPrep = await call(SHOW, { action: 'back' });
	h.check(!err(backPrep) && res(await call(SHOW, pref('Autosave'))).preference?.value === auto0, `Back undoes the applied change (${short(backPrep)})`);
	await page.evaluate(() => localStorage.removeItem('flag:ai-prepare-card'));

	// ---- 7 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 7. another app is asked for itself ===');
	const gptList = await call(SHOW, pref('gizmo'), 'g_2');
	h.check((res(gptList).items ?? []).length === 5 /* gizmo group: style, size, hold + Q27 dot size, triangulation */ && (res(gptList).items ?? []).every((i) => !('value' in i)), 'ChatGPT sees no value: Claude\'s answer is not its own');
	const gptAsk = await call(SHOW, pref('gizmo_size', 'large'), 'g_2');
	h.check(res(gptAsk).needsConfirm === true, `ChatGPT's first change asks (${short(gptAsk)})`);
	const gptCard = (await cards())[0]?.text ?? '';
	h.check(/^Let ChatGPT change this device's preferences/.test(gptCard) && /First: Handle size: large\./.test(gptCard), `its card names ChatGPT and the change (${short(gptCard)})`);
	h.check((await answerAsk('No')) !== 'none', 'the person answers No');
	const gptNo = await call(SHOW, pref(undefined, undefined, { confirmId: res(gptAsk).confirmId, wait: 10 }), 'g_2');
	h.check(res(gptNo).cancelled === true && (await stored()).size === 'M', `No: nothing changed (${short(gptNo)})`);
	const gptAgain = await call(SHOW, pref('gizmo_size', 'large'), 'g_2');
	h.check(/said no/.test(err(gptAgain)) && !res(gptAgain).needsConfirm && (await cards()).length === 0 && (await stored()).size === 'M', `a No stays a No: refused, no second card (${short(err(gptAgain)).slice(0, 150)})`);
	const claudeStill = await call(SHOW, pref('gizmo_size', 'large'));
	h.check(!res(claudeStill).needsConfirm && res(claudeStill).value === 'large' && (await stored()).size === 'L', 'Claude\'s Always still holds for Claude');

	// ---- 8 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 8. Settings > Privacy ===');
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(true));
	await page.locator('#settings-search').waitFor({ state: 'visible', timeout: 15000 });
	await page.fill('#settings-search', 'Change this device');
	await page.locator('#show-allow-prefs').waitFor({ state: 'attached', timeout: 10000 });
	const rowText = await page.evaluate(() => document.getElementById('row-show-allow-prefs')?.textContent ?? '');
	h.check(/Change this device’s preferences/.test(rowText) && /Never privacy, safety, sign-in, account/.test(rowText), `Privacy has the row, in the person's words (${short(rowText.slice(0, 140))})`);
	h.check((await isOn('#show-allow-prefs')) === 'true', 'it is on (the Always)');
	await page.locator('#show-allow-prefs').dispatchEvent('click');
	await page.waitForTimeout(300);
	h.check((await page.evaluate(() => window.__tp.test.v1.showGrants.alwaysAllowed('prefs', 'Claude'))) === false && (await isOn('#show-allow-prefs')) === 'false', 'the person switches it off');
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	await page.waitForTimeout(400);
	const ask8 = await call(SHOW, pref('gizmo_size', 'medium'));
	h.check(res(ask8).needsConfirm === true && (await stored()).size === 'L', `switched off: Claude asks again (${short(ask8)})`);
	h.check((await answerAsk('This time')) !== 'none', 'the person answers This time');
	const done8 = await call(SHOW, pref(undefined, undefined, { confirmId: res(ask8).confirmId, wait: 10 }));
	h.check(res(done8).value === 'medium' && (await stored()).size === 'M', `applied (${short(done8)})`);
	const gr8 = await grantsOf('prefs');
	h.check(gr8.some((g) => g.app === 'Claude' && g.answer === 'this time') && !gr8.some((g) => g.answer === 'always'), `the grants list holds This time, not Always (${short(gr8)})`);

	// ---- 9 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 9. set_quality rides the same answer ===');
	const q0 = (await stored()).quality;
	const level = q0 === 'low' ? 'medium' : 'low';
	const q = await call('set_look', { action: 'quality', quality: { level } });
	h.check(!res(q).needsConfirm && res(q).updated?.[0]?.ok === true && (await stored()).quality === level, `quality ${q0} -> ${level} with no second question (${short(q)})`);
	const qBack = await call('set_look', { action: 'quality', quality: { level: 'restore' } });
	h.check(res(qBack).restored === true && (await stored()).quality === q0, `restore puts it back (${q0})`);
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(true));
	await page.locator('#settings-search').waitFor({ state: 'visible', timeout: 15000 });
	await page.fill('#settings-search', 'may change this device');
	const revoke = page.locator('#show-grant-revoke-prefs-claude');
	await revoke.waitFor({ state: 'attached', timeout: 10000 });
	const grantRow = await page.evaluate(() => document.getElementById('row-show-grant-prefs-claude')?.textContent ?? '');
	h.check(/Claude may change this device's preferences/.test(grantRow), `"What you allowed" lists it with Revoke (${short(grantRow.slice(0, 120))})`);
	await revoke.dispatchEvent('click');
	await page.waitForTimeout(300);
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	await page.waitForTimeout(400);
	h.check((await grantsOf('prefs')).filter((g) => g.app === 'Claude' && g.answer !== 'no').length === 0, 'Revoke took it back');
	const qAsk = await call('set_look', { action: 'quality', quality: { level } });
	h.check(res(qAsk).needsConfirm === true && (await stored()).quality === q0, `after Revoke set_quality asks (${short(qAsk)})`);
	const qCard = (await cards())[0] ?? { text: '', actions: [] };
	h.check(/^Let Claude change this device's preferences/.test(qCard.text) && / quality/.test(qCard.text) && !qCard.actions.includes('Allow') && !qCard.actions.includes('Keep'), `it is the one preferences question, not a card of its own (${short(qCard)})`);
	h.check((await answerAsk('No')) !== 'none', 'the person answers No');
	const qNo = await call('set_look', { action: 'quality', quality: { confirmId: res(qAsk).confirmId, wait: 10 } });
	h.check(res(qNo).cancelled === true && (await stored()).quality === q0, `No: the preset stays ${q0} (${short(qNo)})`);
	const after = await call(SHOW, pref('gizmo_style', 'box'));
	h.check(/said no/.test(err(after)) && (await stored()).style === 'B', 'the No covers show {preference} too: one question, one answer');

	// leave the device as it was found
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
		s.gizmoPrefs.gizmoStyle.set('B');
		s.gizmoPrefs.gizmoSize.set('M');
		s.trackpadNav.panEnabled.set(true);
	});
	// h.finish: a FAIL line makes the exit code non-zero
	await h.finish(browser);
});
