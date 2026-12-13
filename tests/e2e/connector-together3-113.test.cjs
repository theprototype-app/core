// 113-consent (flag ai-together-3, on here) — THE OWNER'S CASES through the agent package's connector listing and a real
// connector tab (the fake relay; Claude g_1, Claude Code g_2), with a second person B in the session. Owner, 3 Dec: "Closing
// the Code panel returned closed, but on screen the app showed 'Save changes to notes.md?' and the panel stayed open."
//   0. the listing reaches every row with no new tool name
//   1. Code close over an unsaved notes.md: blocked "unsaved", not closed; run {action: "ui"} lists the "Save changes?"
//      dialog (title, text, buttons); a sign-in dialog is only "a question only you can answer" (no text); show {action:
//      "dialog", choice: "cancel"} asks (kind dialog: This time), then presses Cancel; Discard asks each time
//   2. close_tab: a tab with unsaved changes is never closed (blocked "unsaved" + the file); saved, it closes (code kind,
//      the widened words)
//   3. Tour: show {pace: "tour"} asks ON SCREEN (10 minutes / No, no Always, not a toast); the chip; tourUntil in the next
//      answers; Stop ends it; after No that app cannot ask again; one ask per 10 min
//   4. Chat: run {action: "say", to: "chat"} asks (kind chat); B gets the line marked as from the agent; the 7th in a
//      minute is refused
//   5. locks: update_objects {lock: true} asks (kind lock); B sees the lock held by Claude (agent); lock: false lets go
//   6. Undo <agent>'s steps (the person's button in Agent activity): Claude's steps go, Claude Code's stay
// Run: APP_URL='https://theprototype.app:7257/' node tests/e2e/connector-together3-113.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const agentDir = path.join(__dirname, '../../tools/agent');
const FLAG = { 'tp:flag:ai-together-3': '1' };

h.run(async () => {
	const catalog = require(path.join(agentDir, 'catalog.json'));
	const { resolveFamilyCall } = await import(pathToFileURL(path.join(agentDir, 'src/catalog.js')).href);
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { storage: FLAG });
	const B = await h.setupPage(browser, 'B', { storage: FLAG });
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	await h.connect(B, A);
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
	const toasts = () => page.evaluate(() => { let t = []; window.__tp.test.v1.toastStore.subscribe((v) => (t = v))(); return (t ?? []).map((e) => (typeof e === 'string' ? e : String(e.text ?? ''))); });
	const where = (key) => page.evaluate((k) => window.__tp.test.v1.dockMenu.windowWhere(k), key);
	const reset = () => page.evaluate(() => window.__tp.test.v1.showTool.showToolResetForTest());
	const press = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if (await btn.isVisible().catch(() => false)) {
			await btn.click();
			return 'clicked';
		}
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
	// agent-status-rows (1.96): the Activity tab's "waiting for you" row carries the same words, hidden: any VISIBLE copy
	const visibleText = (text) => page.getByText(text, { exact: false }).locator('visible=true').first().isVisible().catch(() => false);
	/** poll fn until pred holds (or ms runs out) and return the last value: h.eventually returns none */
	const until = async (fn, pred, ms = 8000) => {
		const t0 = Date.now();
		let v;
		while (Date.now() - t0 < ms) {
			v = await fn().catch(() => undefined);
			if (pred(v)) return v;
			await page.waitForTimeout(250);
		}
		return v;
	};
	const alwaysShown = () => page.locator('button:visible', { hasText: /^\s*Always\s*$/ }).count();
	/** ask, check the on-screen words, answer with `label`, return the confirmed call's answer */
	const asked = async (name, args, label, words, grant = CLAUDE) => {
		const first = await call(name, args, grant);
		if (!res(first).needsConfirm) return { first, final: first, shown: null };
		const shown = (await until(() => visibleText(words), (v) => v === true)) === true;
		const always = await alwaysShown();
		await press(label);
		const final = await call(name, { ...args, confirmId: res(first).confirmId, wait: 10 }, grant);
		return { first, final, shown, always };
	};
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.safeStorage.removeItem('tp:ai:show-pace');
		for (const app of ['Claude', 'Claude Code']) s.showGrants.setAlways('panel', true, app);
	});
	await reset();

	// ---- 0 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 0. the agent package lists every row, no new tool name ===');
	const tool = (n) => catalog.connector.tools.find((t) => t.name === n);
	const sp = tool('show')?.inputSchema?.properties ?? {};
	h.check(sp.action?.enum?.includes('dialog') && !!sp.dialog?.properties?.choice && JSON.stringify(sp).includes('close_tab') && JSON.stringify(sp.pace ?? {}).includes('tour'), 'show lists action dialog + choice, state close_tab, pace tour');
	h.check(!!tool('update_objects')?.inputSchema?.properties?.lock, 'update_objects lists lock');
	const sayR = resolveFamilyCall(catalog.connector.families, 'run', { action: 'say', to: 'chat', text: 'x' });
	h.check(sayR?.tool === 'chat_say', `run {action: "say"} reaches chat_say (${short(sayR)})`);
	h.check(!['chat_say', 'dialog', 'lock'].some((n) => catalog.connector.tools.some((t) => t.name === n)), 'no new tool name in the listing');

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. the owner\'s case: Code close over an unsaved notes.md ===');
	// sections 1-2 run at the person's own Tour pace (Settings ▸ AI), so no reset (which forgets This time) is needed
	await page.evaluate(() => window.__tp.test.v1.safeStorage.setItem('tp:ai:show-pace', 'tour'));
	const tabId = await page.evaluate(async () => {
		const v = window.__tp.test.v1;
		await v.explorer.loadExplorer();
		const item = await v.explorer.addItemFromBytes(new TextEncoder().encode('// notes\n').buffer, 'notes.md', null);
		/** @type {any} */ (window).__e2eNotes = item.id;
		return v.codeWorkspace.openCode({ source: 'script', ref: { itemId: item.id } });
	});
	h.check(!!tabId, 'notes.md is open in Code');
	await h.eventually(() => where('code'), (w) => w !== null, 'Code is open', 8000);
	// the lazy editor (CodeMirror) mounts seconds after the window and writes its text back: wait for it, then write until
	// the tab stays unsaved (agent-fixes-1921's settleTab)
	await until(() => page.locator('.cm-editor').count(), (n) => n > 0, 20000);
	const dirtyNow = () => page.evaluate((id) => window.__tp.test.v1.codeWorkspace.dirtyTabs().some((t) => t.id === id), tabId);
	for (let i = 0; i < 20; i++) {
		await page.evaluate((id) => window.__tp.test.v1.codeWorkspace.setTabCode(id, '// notes\n// an unsaved line\n'), tabId);
		await page.waitForTimeout(500);
		if (await dirtyNow()) break;
	}
	h.check(await dirtyNow(), 'premise: notes.md is unsaved');
	const close1 = await show({ action: 'panel', panel: { name: 'Code', state: 'close' } });
	h.check(res(close1).blocked === 'unsaved' && JSON.stringify(res(close1).files ?? []).includes('notes.md'), `Code close: blocked "unsaved" with notes.md, not closed (${short(close1)})`);
	await h.eventually(() => page.locator('[data-ai-dialog="unsaved"]').count(), (n) => n >= 1, 'the "Save changes?" question is on screen', 8000);
	h.check((await where('code')) !== null, 'Code is still open');
	const ui1 = await call('show', { action: 'panels' });
	const dl = res(ui1).screen?.dialogs ?? [];
	const unsaved = dl.find((d) => d.kind === 'unsaved');
	h.check(!!unsaved && unsaved.file === 'notes.md' && !!unsaved.title && Array.isArray(unsaved.buttons) && unsaved.buttons.length >= 2, `run {action: "ui"} lists it: title, text, buttons (${short(unsaved)})`);
	await page.evaluate(() => {
		const d = document.createElement('div');
		d.id = 'e2e-private';
		d.setAttribute('role', 'dialog');
		d.setAttribute('aria-modal', 'true');
		d.setAttribute('data-ai-dialog', 'private');
		d.innerHTML = '<h2>Sign in</h2><p>SECRET-E2E-TEXT</p><button>Allow</button>';
		document.body.appendChild(d);
	});
	const ui2 = await call('show', { action: 'panels' });
	const priv = (res(ui2).screen?.dialogs ?? []).find((d) => d.kind === 'private');
	h.check(priv?.title === 'a question only you can answer' && !JSON.stringify(ui2).includes('SECRET-E2E-TEXT') && !priv.buttons && !priv.text, `a sign-in dialog: only "a question only you can answer", no text, no buttons (${short(priv)})`);
	await page.evaluate(() => document.getElementById('e2e-private')?.remove());
	const c1 = await asked('show', { action: 'dialog', dialog: { choice: 'cancel' } }, 'This time', "answer the app's Save changes questions for you (Save or Cancel)");
	h.check(res(c1.first).needsConfirm === true && c1.shown === true, `dialog asks first, the kind's words on screen (${short(c1.first)})`);
	h.check(res(c1.final).pressed === true && res(c1.final).choice === 'cancel', `This time: Cancel pressed (${short(c1.final)})`);
	await h.eventually(() => page.locator('[data-ai-dialog="unsaved"]').count(), (n) => n === 0, 'the question is closed', 8000);
	h.check((await where('code')) !== null, 'Code stays open, notes.md unsaved');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. close_tab: unsaved is never closed; Discard asks each time; saved, it closes ===');
	const ct1 = await show({ action: 'code', code: { state: 'close_tab', path: 'notes.md' } });
	const blk = ct1?.result?.blocked ?? ct1?.error?.blocked ?? ct1?.error?.data?.blocked;
	h.check((blk === 'unsaved' || /unsaved/.test(err(ct1))) && /notes\.md/.test(short(ct1)), `close_tab over unsaved notes.md: blocked "unsaved" + the file (${short(ct1)})`);
	h.check(await page.evaluate((id) => !!window.__tp.test.v1.codeWorkspace.tabById(id), tabId), 'the tab is still there');
	await show({ action: 'panel', panel: { name: 'Code', state: 'close' } });
	await h.eventually(() => page.locator('[data-ai-dialog="unsaved"]').count(), (n) => n >= 1, 'the question is up again', 8000);
	const d1 = await asked('show', { action: 'dialog', dialog: { choice: 'discard' } }, 'No', 'Let Claude discard your changes to notes.md? They cannot be got back.');
	h.check(res(d1.first).needsConfirm === true && d1.shown === true && d1.always === 0, `Discard asks each time, its own words, no Always (${short(d1.first)})`);
	h.check(res(d1.final).cancelled === true && (await page.locator('[data-ai-dialog="unsaved"]').count()) >= 1, `No: nothing pressed, the question stays (${short(d1.final)})`);
	const s1 = await show({ action: 'dialog', dialog: { choice: 'save' } });
	h.check(res(s1).pressed === true && res(s1).choice === 'save' && !res(s1).needsConfirm, `Save rides This time from before: pressed, not asked again (${short(s1)})`);
	await h.eventually(() => page.evaluate((id) => { const v = window.__tp.test.v1.codeWorkspace; return v.dirtyTabs().some((t) => t.id === id); }, tabId), (d) => d === false, 'notes.md is saved', 8000);
	// Save all closes the window (the person's own "Save all"); open notes.md again, saved, and close only its tab
	if ((await where('code')) === null) {
		await page.evaluate(() => window.__tp.test.v1.codeWorkspace.openCode({ source: 'script', ref: { itemId: /** @type {any} */ (window).__e2eNotes } }));
		await until(() => where('code'), (w) => w !== null, 8000);
	}
	const titles = () => page.evaluate(() => { let t = []; window.__tp.test.v1.codeWorkspace.codeTabs.subscribe((v) => (t = v))(); return t.map((x) => x.title); });
	h.check((await until(titles, (t) => Array.isArray(t) && t.includes('notes.md'))) ?.includes?.('notes.md') === true, 'notes.md is open again, saved');
	// the reopened editor (lazy CodeMirror) writes its buffer back seconds later: settle the tab saved (agent-fixes-1921's cleanCode)
	await until(() => page.locator('.cm-editor').count(), (n) => n > 0, 20000);
	const clean = async () => {
		for (let i = 0; i < 20; i++) {
			const dirty = await page.evaluate(() => { const v = window.__tp.test.v1.codeWorkspace; const t = v.dirtyTabs().find((x) => x.title === 'notes.md'); if (t) v.setTabCode(t.id, t.saved); return !!t; });
			await page.waitForTimeout(500);
			if (!dirty && !(await page.evaluate(() => window.__tp.test.v1.codeWorkspace.dirtyTabs().some((x) => x.title === 'notes.md')))) return true;
		}
		return false;
	};
	h.check(await clean(), 'premise: the reopened notes.md reads saved');
	const ct2 = await asked('show', { action: 'code', code: { state: 'close_tab', path: 'notes.md' } }, 'This time', 'open and close code tabs for you');
	h.check(res(ct2.first).needsConfirm !== true || ct2.shown === true, `the code kind asks with the widened words (${short(ct2.first)})`);
	h.check(!err(ct2.final), `saved, close_tab closes it (${short(ct2.final)})`);
	h.check(!((await until(titles, (t) => Array.isArray(t) && !t.includes('notes.md'))) ?? ['notes.md']).includes('notes.md'), 'the tab is gone');

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. Tour: asked on screen, the chip, tourUntil, Stop, No sticks ===');
	await page.evaluate(() => window.__tp.test.v1.safeStorage.removeItem('tp:ai:show-pace'));
	await reset();
	const t0 = await asked('show', { action: 'pace', pace: 'tour' }, 'No', 'Let Claude Code show you things faster', CODE);
	h.check(res(t0.first).needsConfirm === true && t0.shown === true, `Claude Code asks for Tour mode, on screen (${short(t0.first)})`);
	h.check(res(t0.final).cancelled === true, `the person says No (${short(t0.final)})`);
	const t0b = await show({ action: 'pace', pace: 'tour' }, CODE);
	h.check(/said No/.test(err(t0b)) && !res(t0b).needsConfirm, `after No, Claude Code cannot ask again (${short(t0b)})`);
	await reset();
	const toastsBefore = (await toasts()).length;
	const t1 = await asked('show', { action: 'pace', pace: 'tour' }, '10 minutes', 'Let Claude show you things faster for 10 minutes? Tour mode: about one step a second. Stop any time.');
	h.check(res(t1.first).needsConfirm === true && t1.shown === true && t1.always === 0, `the Tour question is on screen with 10 minutes / No, no Always (${short(t1.first)})`);
	h.check(!(await toasts()).slice(toastsBefore).some((t) => /Tour mode/.test(t)), 'not a toast');
	const until1 = res(t1.final).tourUntil;
	h.check(res(t1.final).pace === 'tour' && until1 > Date.now() + 8 * 60_000 && until1 <= Date.now() + 10 * 60_000 + 5000, `10 minutes: Tour on, tourUntil about 10 min out (${short(t1.final)})`);
	const chip = await until(() => page.locator('#tour-chip').textContent(), (t) => /Tour mode · (9|10) min ·\s*Stop/.test(t ?? ''));
	h.check(/Tour mode · (9|10) min ·\s*Stop/.test(chip ?? ''), `the chip "Tour mode · N min · Stop" (${chip})`);
	const n1 = await show({ action: 'select', select: { mode: 'clear' } });
	h.check(res(n1).tourUntil === until1, `tourUntil rides the next answer (${short(n1)})`);
	await page.locator('#tour-chip-stop').click();
	h.check((await until(() => page.locator('#tour-chip').count(), (n) => n === 0, 5000)) === 0, 'Stop: the chip is gone');
	const n2 = await show({ action: 'select', select: { mode: 'clear' } });
	h.check(!res(n2).tourUntil && res(n2).pace !== 'tour', `after Stop no tourUntil (${short(n2)})`);
	const again = await show({ action: 'pace', pace: 'tour' });
	h.check(/less than 10 minutes ago/.test(err(again)) && !res(again).needsConfirm, `at most one ask per 10 min (${short(again)})`);

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. the session Chat ===');
	const say1 = await asked('run', { action: 'say', to: 'chat', text: 'Hello from Claude' }, 'This time', "post in this session's Chat");
	h.check(res(say1.first).needsConfirm === true && say1.shown === true, `say asks first (kind chat) (${short(say1.first)})`);
	h.check(res(say1.final).said === true, `This time: posted (${short(say1.final)})`);
	const line = await until(() => B.page.evaluate(() => { let m = []; window.__tp.test.v1.messages.subscribe((v) => (m = v))(); return m.find((x) => /Hello from Claude/.test(JSON.stringify(x))) ?? null; }), (m) => !!m, 15000);
	h.check(!!line && /Claude/.test(String(line.agent ?? '')), `B's line is marked as from the agent (${short(line)})`);
	let last = null;
	for (let i = 2; i <= 7; i++) last = await call('run', { action: 'say', to: 'chat', text: 'line ' + i });
	h.check(/at most 6/.test(err(last)), `the 7th in a minute is refused (${short(last)})`);

	// ---- 4b (owner Q6b, 6 Dec): the host's "Mute AI lines" hides a person's AI lines in the Chat, display only ----------
	console.log('\n=== 4b. Mute AI lines (display only) ===');
	await B.page.evaluate(() => window.__tp.test.v1.chatWindow.openChatTab('session'));
	const shownOnB = () => B.page.locator('#messages li', { hasText: 'Hello from Claude' }).count();
	await h.eventually(shownOnB, (n) => n >= 1, "4b.1 B's Session tab shows the AI line before the mute", 15000);
	h.check((await page.evaluate((id) => window.__tp.test.v1.connectorMute.setConnectorMute(id, true), A.id)) === true, '4b.2 the host mutes the AI lines of A (connectormute sent)');
	await h.eventually(shownOnB, (n) => n === 0, "4b.3 B: the AI line is hidden in the Chat", 15000);
	const keptOnB = await B.page.evaluate(() => { let m = []; window.__tp.test.v1.messages.subscribe((v) => (m = v))(); return m.some((x) => /Hello from Claude/.test(JSON.stringify(x))); });
	h.check(keptOnB === true, '4b.4 B still holds the line (nothing dropped on the wire, only hidden)');
	// a forged unmute from the guest B: the host does not believe it
	await B.page.evaluate((id) => { let p = null; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); p?.send?.({ type: 'connectormute', to: id, mute: false }); }, A.id);
	await page.waitForTimeout(1500);
	h.check((await page.evaluate((id) => window.__tp.test.v1.connectorMute.connectorMutedPeer(id), A.id)) === true, "4b.5 a guest's forged unmute is ignored by the host");
	h.check((await shownOnB()) === 0, '4b.6 B still hides the line');
	await page.evaluate((id) => window.__tp.test.v1.connectorMute.setConnectorMute(id, false), A.id);
	await h.eventually(shownOnB, (n) => n >= 1, '4b.7 Unmute: B shows the line again', 15000);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 5. per-agent locks ===');
	const mk = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Lock_Box', position: [0, 0.5, 0] }] });
	const uuid = res(mk).created?.[0]?.uuid;
	h.check(!!uuid, `a box (${short(mk)})`);
	const lk = await asked('update_objects', { updates: [{ uuid, position: [1, 0.5, 0] }], lock: true }, 'This time', 'lock the objects it is working on');
	h.check(res(lk.first).needsConfirm === true && lk.shown === true, `lock asks first (kind lock) (${short(lk.first)})`);
	h.check(!err(lk.final), `This time: locked (${short(lk.final)})`);
	const held = await until(() => B.page.evaluate((u) => { const v = window.__tp.test.v1; let rows = []; v.lockedObjects.subscribe((x) => (rows = x))(); const row = rows.find((r) => r?.[1] === u); return row ? v.lockHeld.remoteAgentOf(String(row[0]), u) : null; }, uuid), (a) => /Claude/.test(String(a ?? '')), 15000);
	h.check(/Claude/.test(String(held ?? '')), `B's lock note names the agent (${held})`);
	const ul = await call('update_objects', { updates: [{ uuid }], lock: false });
	h.check(!err(ul) && !res(ul).needsConfirm, `lock: false lets go, Free (${short(ul)})`);
	await h.eventually(() => B.page.evaluate((u) => { let rows = []; window.__tp.test.v1.lockedObjects.subscribe((x) => (rows = x))(); return rows.some((r) => r?.[1] === u); }, uuid), (x) => x === false, 'B: the lock is gone', 15000);

	// ---- 6 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 6. Undo <agent>\'s steps: the agent\'s go, the person B\'s stay ===');
	// Agent activity groups by peer: the connector apps of one tab share A's group; the owner's case (another agent peer)
	// is the same button on that peer's group
	const mA = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'Undo_Claude', position: [2, 0.5, 0] }] });
	const uA = res(mA).created?.[0]?.uuid;
	const uB = await B.page.evaluate(() => window.__tp.test.v1.addObjects.spawnAtPoint('/create Box 1 1 1', [-2, 0.5, 0])?.uuid ?? null);
	const has = (u) => page.evaluate((x) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); return !!g?.getObjectByProperty('uuid', x); }, u);
	h.check(!!uA && !!uB && (await until(() => has(uB), (x) => x === true, 15000)) === true, 'a sphere by Claude, a box by the person B (A sees it)');
	const btn = page.locator('#agent-log [data-undo-agent]').first();
	const label = await until(() => btn.textContent(), (t) => /^Undo .+'s steps$/.test(String(t ?? '').trim()), 10000);
	h.check(/^Undo Claude.*'s steps$/.test(String(label ?? '').trim()), `Agent activity: the person's button "${String(label ?? '').trim()}"`);
	if (label) {
		await btn.click();
		const conf = await until(() => page.getByText(/Undo Claude.*'s last \d+ steps\? Changes others made stay\./).first().isVisible(), (v) => v === true);
		h.check(conf === true, 'the confirm words: "Undo <agent>\'s last <n> steps? Changes others made stay."');
		await press('Undo');
		h.check((await until(() => has(uA), (x) => x === false, 15000)) === false, "Claude's sphere is undone");
		h.check(await has(uB), "the person B's box stays");
	}
	await page.evaluate(() => window.__tp.test.v1.showTool.showToolResetForTest());
	await h.finish(browser);
});
