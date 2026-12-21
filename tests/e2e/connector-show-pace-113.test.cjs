// 113-show-pace — THE OWNER'S GUIDED PHONE TOUR, through the agent package's listing and a real connector tab (the fake
// relay) with two apps connected (Claude g_1, Claude Code g_2). The owner's case: a tour stalled at the old
// 6-per-minute limit. Now one pace per tab (Calm / Normal / Tour, the person's), a batch of steps with one Back, and
// Back undoes only that app's own step.
//   1. the agent package lists it: show has the actions steps / pace and the fields steps / pace / open; the
//      description says it is paced per tab (Settings ▸ AI) and every answer carries remaining (#1236 said it shorter)
//   2. Normal (the default): 8 back to back, then one every 4 s; ONE bucket per tab (Claude Code is paced too);
//      every answer carries remaining / retryAfterMs / pace; close and reads are free while paced
//   3. pace: an app may lower its own pace (Calm: the 2nd call waits) and only its own; raising is refused
//      ("only the person raises it"); the Pace row is not a preference an app can change
//   4. the person's Tour (Settings ▸ AI ▸ Pace, this device): after 8, one more a second later runs
//   5. steps: Explorer open + reveal Notes/ {open, select} + collapse the details pane = ONE call, ONE spend, ONE
//      Back; 9 steps and two camera moves are refused by rule, nothing changed
//   6. Back per app: Claude's Back never undoes Claude Code's step; the line names the app ("Claude Code opened ...")
//   7. panels lists each panel's panes with visible
//   8. a phone: open brings the panel to the front (visible), a second panel too
// Run: APP_URL='https://theprototype.app:7250/' node tests/e2e/connector-show-pace-113.test.cjs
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
			{ id: 'g_2', client: 'Claude Code', app: 'Claude Code', scopes: ['session:read', 'session:edit'] }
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
		if (!catalog.connector.tools.some((t) => t.name === name)) return { error: { message: 'not in the connector listing: ' + name } };
		const id = 'q' + ++seq;
		relay.call(id, r ? r.tool : name, r ? r.args : args, 'edit', grant);
		return relay.answer(id, timeout);
	};
	const CLAUDE = 'g_1';
	const CODE = 'g_2';
	const show = (args, grant = CLAUDE) => call('show', args, grant);
	const short = (x) => String(JSON.stringify(x)).slice(0, 340);
	const err = (r) => String(r?.error?.message ?? r?.result?.error ?? '');
	const res = (r) => r?.result ?? {};
	const toasts = () =>
		page.evaluate(() => {
			let t = [];
			window.__tp.test.v1.toastStore.subscribe((v) => (t = v))();
			return (t ?? []).map((e) => (typeof e === 'string' ? { text: e, actions: [] } : { text: String(e.text ?? ''), actions: (e.actions ?? []).map((a) => a.label) }));
		});
	const where = (key) => page.evaluate((k) => window.__tp.test.v1.dockMenu.windowWhere(k), key);
	const debug = () => page.evaluate(() => window.__tp.test.v1.showTool.showToolDebug());
	const reset = () => page.evaluate(() => window.__tp.test.v1.showTool.showToolResetForTest());
	const setPace = (p) => page.evaluate((v) => (v ? window.__tp.test.v1.safeStorage.setItem('tp:ai:show-pace', v) : window.__tp.test.v1.safeStorage.removeItem('tp:ai:show-pace')), p);
	const OPEN = { action: 'panel', panel: { name: 'Objects', state: 'open' } };
	/** a counted show call that waits on no frame */
	const CLEAR = { action: 'select', select: { mode: 'clear' } };

	// Always for the panel kind, for both apps (the questions are connector-show-scene's)
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.safeStorage.removeItem('tp:ai:show-pace');
		for (const app of ['Claude', 'Claude Code']) s.showGrants.setAlways('panel', true, app);
	});
	await reset();

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. the agent package lists it ===');
	const listed = catalog.connector.tools.find((t) => t.name === 'show');
	const props = listed?.inputSchema?.properties ?? {};
	h.check(['steps', 'pace'].every((a) => props.action?.enum?.includes(a)) && !!props.steps && !!props.pace && /"open"/.test(JSON.stringify(props)), 'the listing: show has the actions steps / pace, the fields steps / pace, and open inside an action\'s object');
	h.check(/Paced per tab \(Settings ▸ AI\)/.test(listed?.description ?? '') && /answers carry remaining, retryAfterMs, pace/.test(listed?.description ?? ''), 'the description: paced per tab, the pace in Settings ▸ AI, every answer carries remaining');
	h.check(/close, collapse, back,\s*reads and pace are never counted/.test(listed?.description ?? ''), 'the description says what is free');
	h.check(resolveFamilyCall(catalog.connector.families, 'show', { action: 'steps', steps: [] }) === null, 'show is a tool of its own: the call goes as it is');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. Normal: 8 back to back, then one every 4 s; one bucket per tab ===');
	// The burst runs IN THE TAB, back to back, through the same show entry the relay calls (by = the app's name). Through
	// the fake relay one round trip takes ~6 s on a loaded PC slot (seen 4 Dec: 16 calls in 102 s), longer than the 4 s
	// refill, so a relay-driven burst never empties the bucket. Section 1 covers the listing; 3-6 go through the relay.
	await show(OPEN);
	await reset();
	// The bucket's clock is FROZEN for the burst (showToolClockForTest): one in-tab select took ~6.5 s on a loaded PC slot
	// (chain5, 4 Dec), longer than the 4 s refill, so on real time a burst never empties the bucket there. Frozen, the
	// 9th call is paced whatever the page's speed; then the clock steps 4 s and exactly one more call runs.
	const burst = await page.evaluate(async () => {
		const st = window.__tp.test.v1.showTool;
		const T = Date.now();
		st.showToolClockForTest(T);
		const out = [];
		for (let i = 0; i < 12; i++) out.push(await st.showTool({ action: 'select', select: { mode: 'clear' } }, { by: 'Claude' }));
		const other = await st.showTool({ action: 'select', select: { mode: 'clear' } }, { by: 'Claude Code' });
		const close = await st.showTool({ action: 'panel', panel: { name: 'Objects', state: 'close' } }, { by: 'Claude' });
		const read = await st.showTool({ action: 'panels' }, { by: 'Claude' });
		const after = await st.showTool({ action: 'select', select: { mode: 'clear' } }, { by: 'Claude' });
		st.showToolClockForTest(T + 4000);
		const refill1 = await st.showTool({ action: 'select', select: { mode: 'clear' } }, { by: 'Claude' });
		const refill2 = await st.showTool({ action: 'select', select: { mode: 'clear' } }, { by: 'Claude' });
		st.showToolClockForTest(null);
		const pick = (r) => ({ error: r.error ?? null, remaining: r.remaining, retryAfterMs: r.retryAfterMs, pace: r.pace });
		return { out: out.map(pick), other: pick(other), close: { error: close.error ?? null, state: close.state, remaining: close.remaining }, read: { error: read.error ?? null, panels: Array.isArray(read.panels) }, after: pick(after), refill1: pick(refill1), refill2: pick(refill2) };
	});
	const first = burst.out[0];
	h.check(first.pace === 'normal' && first.remaining === 7 && first.retryAfterMs === 0, `every answer carries remaining / retryAfterMs / pace (${short(first)})`);
	const pacedAt = burst.out.findIndex((r) => /paced \(normal/.test(String(r.error ?? ''))) + 1;
	h.check(pacedAt === 9 && burst.out.slice(9).every((r) => /paced \(normal/.test(String(r.error ?? ''))), `the 9th call waits, and the 10th-12th (paced at ${pacedAt})`);
	const refusal = String(burst.out[pacedAt - 1]?.error ?? '');
	h.check(/one every 4 s/.test(refusal) && /Settings ▸ AI/.test(refusal) && burst.out[pacedAt - 1]?.retryAfterMs === 4000, `the refusal names Normal's rate and where the person sets it, with retryAfterMs 4000 (${refusal.slice(0, 160)}, ${burst.out[pacedAt - 1]?.retryAfterMs})`);
	h.check(/paced \(normal/.test(String(burst.other.error ?? '')), `one bucket per tab: Claude Code is paced too (${short(burst.other)})`);
	h.check(!burst.close.error && burst.close.state === 'closed', `a close is free while paced: it runs (${short(burst.close)})`);
	h.check(!burst.read.error && burst.read.panels, `a read is free while paced (${short(burst.read)})`);
	h.check(/paced \(normal/.test(String(burst.after.error ?? '')), `the close and the read spent nothing: the next counted call still waits (${short(burst.after)})`);
	h.check(!burst.refill1.error && /paced \(normal/.test(String(burst.refill2.error ?? '')), `4 s later exactly one more runs (${short(burst.refill1)} / ${short(burst.refill2)})`);
	await reset();

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. pace: an app lowers its own, never raises ===');
	await reset();
	const calm = await show({ action: 'pace', pace: 'calm' });
	h.check(res(calm).pace === 'calm' && res(calm).personPace === 'normal', `Claude lowers itself to Calm (${short(calm)})`);
	// clock frozen (showToolClockForTest): one relay round trip took ~8 s on a loaded PC slot (chain6, 4 Dec), near Calm's 10 s
	await page.evaluate(() => window.__tp.test.v1.showTool.showToolClockForTest(Date.now()));
	const c1 = await show(CLEAR);
	const c2 = await show(CLEAR);
	h.check(!err(c1) && res(c1).pace === 'calm', `Claude's first call at Calm runs (${short(c1)})`);
	h.check(/paced \(calm/.test(err(c2)), `Calm has no burst: Claude's 2nd call waits (${short(c2)})`);
	const cc = await show(CLEAR, CODE);
	await page.evaluate(() => window.__tp.test.v1.showTool.showToolClockForTest(null));
	h.check(!err(cc) && res(cc).pace === 'normal', `only Claude slowed down: Claude Code still runs at Normal (${short(cc)})`);
	const up = await show({ action: 'pace', pace: 'tour' });
	// ai-together-3 on by default (owner, 6 Dec): asking for Tour puts the question on the person's screen (10 minutes / No)
	// and changes nothing by itself; with the flag off the ask is refused outright. Either way only the person raises it.
	const upAsked = res(up).needsConfirm === true && res(up).status === 'pending';
	h.check(upAsked || /only the person raises it \(Tour mode\)/.test(err(up)), `asking for Tour is not applied: only the person raises it (${short(up)})`);
	const up2 = await show({ action: 'pace', pace: 'tour' }, CODE);
	h.check(/only the person raises it|asked for less than 10 minutes ago/.test(err(up2)), `Claude Code cannot raise it either (${short(up2)})`);
	if (upAsked) await page.evaluate(() => window.__tp.test.v1.personAsk?.answerNewestAsk?.('No')).catch(() => null);
	const pref = await show({ action: 'preference', preference: { name: 'pace', value: 'tour' } });
	h.check(!!err(pref) || res(pref).changed !== true, `the Pace row is not a preference an app can change (${short(pref)})`);
	const stored = await page.evaluate(() => window.__tp.test.v1.safeStorage.getItem('tp:ai:show-pace'));
	h.check(stored === null || stored === 'normal', `the person's pace is unchanged (${stored})`);
	const back2 = await show({ action: 'pace', pace: 'normal' });
	h.check(res(back2).pace === 'normal', `back to the person's pace is allowed (${short(back2)})`);

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. the person\'s Tour: one a second after the 8 ===');
	await setPace('tour');
	await reset();
	for (let i = 0; i < 8; i++) last = await show(CLEAR);
	h.check(!err(last) && res(last).pace === 'tour', `Tour: 8 back to back run (${short(last)})`);
	await page.waitForTimeout(1100);
	const t9 = await show(CLEAR);
	h.check(!err(t9) && res(t9).pace === 'tour', `Tour: a 9th a second later runs (Normal would wait 4 s) (${short(t9)})`);
	await setPace(null);
	await reset();

	// ---- 5 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 5. steps: one call, one spend, one Back ===');
	await call('files', { action: 'create', path: 'Notes/plan.txt', text: 'the tour' });
	await call('files', { action: 'create', path: 'Notes/ideas.txt', text: 'more' });
	await page.evaluate(() => window.__tp.test.v1.explorer.activeFolder.set(null));
	if ((await where('explorer')) !== null) await show({ action: 'panel', panel: { name: 'Explorer', state: 'close' } });
	await h.eventually(() => where('explorer'), (w) => w === null, 'Explorer closed to start', 5000);
	await reset();
	const explorerBefore = await where('explorer');
	await show({ action: 'pace', pace: 'calm' });
	const ts = Date.now();
	const steps = await show({
		action: 'steps',
		steps: [
			{ action: 'panel', panel: { name: 'Explorer', state: 'open' } },
			{ action: 'reveal', reveal: { path: 'Notes/', open: true, select: 'plan.txt' } },
			{ action: 'panel', panel: { name: 'Explorer', state: 'collapse', pane: 'details' } }
		]
	});
	h.check(res(steps).done === 3 && /one Back/.test(String(res(steps).back)), `three steps ran in one call (${short(steps)})`);
	const rv = res(steps).steps?.[1] ?? {};
	h.check(rv.opened === true && rv.path === 'Notes/' && rv.file === 'plan.txt' && (rv.shows ?? []).includes('ideas.txt'), `reveal {open, select}: the Explorer went INTO Notes/ with plan.txt picked, and says what is there (${short(rv)})`);
	const notesId = await page.evaluate(() => { let f = []; window.__tp.test.v1.explorer.explorerFolders.subscribe((v) => (f = v))(); return f.find((x) => x.name === 'Notes')?.id ?? null; });
	const at = await page.evaluate(() => { let v; window.__tp.test.v1.explorer.activeFolder.subscribe((x) => (v = x))(); return v; });
	h.check(notesId && at === notesId, `the person's Explorer is in Notes/ (${at} vs ${notesId})`);
	const stepsMs = Date.now() - ts;
	h.check(res(steps).pace === 'calm' && ((res(steps).remaining === 0 && res(steps).retryAfterMs > 0) || stepsMs >= 10000), `the batch spent ONE at Claude's own Calm (burst 1): remaining 0 (${stepsMs} ms, remaining ${res(steps).remaining}, retryAfterMs ${res(steps).retryAfterMs})`);
	await show({ action: 'pace', pace: 'normal' });
	const d1 = await debug();
	h.check(d1.stack.length === 1 && d1.stackBy[0] === 'Claude', `one Back entry, Claude's (${short(d1.stack)})`);
	const tooMany = await show({ action: 'steps', steps: Array.from({ length: 9 }, () => ({ action: 'panel', panel: { name: 'Objects', state: 'open' } })) });
	h.check(/steps: at most 8/.test(err(tooMany)) && /nothing ran/.test(err(tooMany)), `9 steps are refused by rule (${short(tooMany)})`);
	const twoCams = await show({ action: 'steps', steps: [{ action: 'camera', camera: { position: [0, 5, 10], target: [0, 0, 0] } }, { action: 'camera', camera: { position: [5, 5, 5], target: [0, 0, 0] } }] });
	h.check(/at most one camera move per batch/.test(err(twoCams)), `two camera moves in one batch are refused by rule (${short(twoCams)})`);
	h.check((await debug()).stack.length === 1, 'the refused batches changed nothing');

	// ---- 6 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 6. Back per app; the line names the app ===');
	const objBefore = await where('objects');
	if (objBefore !== null) await show({ action: 'panel', panel: { name: 'Objects', state: 'close' } }, CODE);
	const codeOpen = await show({ action: 'panel', panel: { name: 'Objects', state: 'open' } }, CODE);
	h.check(!err(codeOpen), `Claude Code opens Objects (${short(codeOpen)})`);
	await h.eventually(toasts, (t) => t.some((x) => /^Claude Code opened Objects/.test(x.text) && x.actions.includes('Back')), 'the line names Claude Code, with Back', 5000);
	const cb = await show({ action: 'back' });
	h.check(res(cb).back === true, `Claude's Back undoes Claude's batch (${short(cb)})`);
	await h.eventually(() => where('objects'), (w) => w !== null, 'Objects (Claude Code\'s step) stays open', 5000);
	const cb2 = await show({ action: 'back' });
	h.check(res(cb2).back === false && /another agent's/.test(String(res(cb2).note)), `Claude's next Back does not touch Claude Code's step (${short(cb2)})`);
	const ccb = await show({ action: 'back' }, CODE);
	h.check(res(ccb).back === true, `Claude Code's Back undoes its own step (${short(ccb)})`);
	await h.eventually(() => where('objects'), (w) => w === null, 'Objects closed by Claude Code\'s Back', 5000);
	h.check(explorerBefore === null ? (await where('explorer')) === null : true, 'the batch\'s Back closed the Explorer it opened');

	// ---- 7 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 7. panels lists each panel\'s panes ===');
	await show({ action: 'panel', panel: { name: 'Explorer', state: 'open' } });
	const pl = await show({ action: 'panels' });
	const rows = res(pl).panels ?? [];
	const ex = (Array.isArray(rows) ? rows : []).find((p) => p.id === 'explorer' || p.name === 'Explorer');
	const panes = ex?.paneList ?? [];
	h.check(panes.map((p) => p.name).join(',') === 'tree,details' && panes.every((p) => 'visible' in p), `Explorer lists its panes with visible (${short(panes)})`);

	await reset();
	await page.evaluate(() => { for (const app of ['Claude', 'Claude Code']) window.__tp.test.v1.showGrants.setAlways('panel', false, app); });

	// ---- 8 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 8. a phone: open brings the panel to the front ===');
	const P = await h.setupPage(browser, 'Phone', { context: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2.6, isMobile: true, hasTouch: true, userAgent: h.N6_UA } });
	const phone = P.page;
	const phoneShow = (args) =>
		phone.evaluate(async (a) => {
			const s = window.__tp.test.v1;
			s.showGrants.setAlways('panel', true, 'Claude');
			return s.showTool.showTool(a, { by: 'Claude' });
		}, args);
	const visibleOf = async (id) => {
		const r = await phone.evaluate(() => window.__tp.test.v1.showTool.showTool({ action: 'panels' }, { by: 'Claude' }));
		const list = r.panels ?? [];
		return (Array.isArray(list) ? list : []).find((p) => p.id === id)?.visible ?? null;
	};
	const pe = await phoneShow({ action: 'panel', panel: { name: 'Explorer', state: 'open' } });
	h.check(!pe.error && pe.visible === true, `phone: open Explorer = in front, visible (${short(pe)})`);
	h.check((await visibleOf('explorer')) === true, 'phone: panels reads the Explorer visible');
	const po = await phoneShow({ action: 'panel', panel: { name: 'Objects', state: 'open' } });
	h.check(!po.error && po.visible === true, `phone: a second panel comes to the front too (${short(po)})`);
	await phone.evaluate(() => { window.__tp.test.v1.showTool.showToolResetForTest(); window.__tp.test.v1.showGrants.setAlways('panel', false, 'Claude'); });
	// h.finish: a FAIL line makes the exit code non-zero
	await h.finish(browser);
});
