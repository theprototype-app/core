// v1.92.1 (lane 1921-fixes): four agent fixes, END TO END, through the AI's own two doors.
// Part A runs through a REAL connector tab (the person's tab, against the fake relay, connectorFake.cjs); part B
// through the AGENT PACKAGE (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>, the host approves);
// part C on a phone page (the governor judges a phone's every scene as heavy, so only there does a hold come and go).
//   1  ONE refresh rate: status sceneBudget.vsync.hz = ui_state device.refreshHz = the tab's displayRefreshHz
//      (ui_state named it on a phone only, from a second estimator)
//   (part B, the agent package: show / ui_state are connector-only there; the answers are part A's)
//   2  a held quality says why and how to release it (ui_state quality.heldWhy + release); on a phone an
//      EMPTIED scene lets a flap lock go and calm frames bring the level back
//   3  show {panel: Code, close} over an unsaved tab answers blocked 'unsaved' + the files, the window still open
//   4  a question asked in the person's tab stays in openQuestions past the old 10-minute life (no expiry on it),
//      a late Allow applies; a history cleared without a press answers dismissed
// Run: e2e-slot --dev <tree> 7240 -- node tests/e2e/agent-fixes-1921.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 15; PKH110) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36' };

const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-fixes-1921 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

async function startBridge(args, onChanged) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const { ToolListChangedNotificationSchema } = await sdk('types.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	client.setNotificationHandler(ToolListChangedNotificationSchema, () => onChanged && onChanged());
	await client.connect(transport);
	return { client, transport };
}

/** the tab's own reading (the one source) @param {any} page */
const tabHz = (page) => page.evaluate(async () => (await import('/src/lib/sceneBudget.js')).displayRefreshHz());
/** a 90 Hz panel's frames into the tab's frame ring (a headless page's own frames sit on no refresh) @param {any} page */
const feed90 = (page) =>
	page.evaluate(async () => {
		const B = await import('/src/lib/sceneBudget.js');
		for (let i = 0; i < 240; i++) B.noteFrame(11.1);
	});

/** an unsaved Code tab in this page; returns its id @param {any} page @param {string} name */
async function dirtyCode(page, name) {
	const id = await page.evaluate(async (n) => {
		const v = window.__tp.test.v1;
		await v.explorer.loadExplorer();
		const item = await v.explorer.addItemFromBytes(new TextEncoder().encode('// a file\nreturn { out: 1 };\n').buffer, n, null);
		return v.codeWorkspace.openCode({ source: 'script', ref: { itemId: item.id } });
	}, name);
	await h.eventually(() => page.evaluate(() => window.__tp.test.v1.dockMenu.windowWhere('code')), (w) => w !== null, 'premise: Code is open', 10000);
	// 1921-int: the editor (lazy CodeMirror) mounts seconds after the window and writes its text back through onChange,
	// which undid a write made before it (remote d3d11 slots, 2 of 2): wait for it, then write until the tab stays unsaved
	await h.eventually(() => page.locator('.cm-editor').count(), (n) => n > 0, 'premise: the code editor is mounted', 20000);
	h.check(await settleTab(page, id, true), 'premise: the tab is unsaved before the close');
	return id;
}
/** write the tab (unsaved text, or its saved text back) until it reads so for 0.5 s; false after ~10 s
 * @param {any} page @param {string} id @param {boolean} dirty */
async function settleTab(page, id, dirty) {
	for (let i = 0; i < 20; i++) {
		await page.evaluate(
			([tid, d]) => {
				const v = window.__tp.test.v1.codeWorkspace;
				const t = v.tabById(tid);
				if (t) v.setTabCode(tid, d ? '// unsaved 1921\nreturn { out: 9 };\n' : t.saved);
			},
			[id, dirty]
		);
		await page.waitForTimeout(500);
		const now = await page.evaluate((tid) => window.__tp.test.v1.codeWorkspace.dirtyTabs().some((t) => t.id === tid), id);
		if (now === dirty) return true;
	}
	return false;
}
/** the tab saved again (no question on the next close) @param {any} page @param {string} id */
const cleanCode = async (page, id) => h.check(await settleTab(page, id, false), 'premise: the tab is saved again');
/** the person's "Save changes?" question answered Cancel, if it is on screen @param {any} page */
async function cancelSave(page) {
	const btn = page.locator('button', { hasText: /^\s*Cancel\s*$/ }).last();
	if (await btn.isVisible().catch(() => false)) await btn.click().catch(() => {});
}

h.run(async () => {
	const browser = await h.launch();

	// ================================================================ part A: the connector (the person's tab)
	const A = await h.setupPage(browser, 'person');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
	});
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'premise: the connector is connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, timeout = 90000) => {
		const id = 's' + ++seq;
		relay.call(id, tool, args, 'edit', 'g_1');
		const a = await relay.answer(id, timeout);
		if (a?.type === 'error') return { error: String(a.error?.message ?? ''), code: a.error?.code };
		return a?.result ?? a;
	};

	console.log('\n=== A1. one refresh rate (connector) ===');
	let r1 = null;
	for (let i = 0; i < 20; i++) {
		await feed90(page);
		const st = await call('status', {});
		await feed90(page);
		const ui = await call('ui_state', {});
		const hz = await tabHz(page);
		r1 = { vsync: st?.sceneBudget?.vsync ?? null, device: ui?.device ?? null, hz };
		if (hz === 90 && r1.device?.refreshHz && r1.vsync?.hz) break;
		await page.waitForTimeout(500);
	}
	h.check(r1?.hz === 90, 'A1. premise: 90 Hz frames, the tab reads 90: ' + short(r1?.hz));
	h.check(r1?.device?.kind === 'desktop' && r1.device.refreshHz === r1.hz, 'A1. ui_state device.refreshHz on a DESKTOP is that reading (it was phone-only, from a second estimator): ' + short(r1?.device));
	h.check(r1?.vsync?.hz === 90 && /\b90 Hz\b/.test(String(r1.vsync.say ?? '')) && !/\b60 Hz\b/.test(String(r1.vsync.say ?? '')), 'A1. status sceneBudget.vsync names the same rate, its sentence too (no fixed 60 Hz): ' + short(r1?.vsync));

	console.log('\n=== A2. a held level says why and how (connector) ===');
	await page.evaluate(() => {
		const Q = window.__tp.test.v1.qualityGovernor;
		Q.governorForTest.setLevel(3, 1e9);
		Q.pinQuality();
	});
	const q2 = (await call('ui_state', {}))?.quality;
	h.check(q2?.pinned === true && q2.level === 3, 'A2. premise: level 3, held on this device: ' + short(q2 && { level: q2.level, pinned: q2.pinned }));
	h.check(/keeps level 3/.test(String(q2?.heldWhy ?? '')), 'A2. heldWhy says what holds it: ' + short(q2?.heldWhy));
	h.check(/set_quality/.test(String(q2?.release ?? '')) && /quality chip/.test(String(q2?.release ?? '')), 'A2. release says how it is let go (the AI and the person): ' + short(q2?.release));
	await page.evaluate(() => {
		const Q = window.__tp.test.v1.qualityGovernor;
		Q.unpinQuality();
		Q.governorForTest.reset();
	});
	const q2b = (await call('ui_state', {}))?.quality;
	h.check(q2b && !('heldWhy' in q2b) && !('release' in q2b), 'A2. nothing held = no heldWhy / release: ' + short(q2b));

	console.log('\n=== A3. a close blocked by "Save changes?" (connector) ===');
	const tabA = await dirtyCode(page, 'fix1921a.js');
	let c3 = await call('show', { action: 'panel', name: 'Code', state: 'close' });
	// the first show of a connection asks the person (Always / This time / Only this / No): they answer Always
	if (c3?.needsConfirm) {
		const how = await page.evaluate(() => window.__tp.test.v1.personAsk.answerNewestAsk('Always'));
		h.check(!!how, 'A3. premise: the person allows show (Always): ' + short(how));
		c3 = await call('show', { action: 'panel', name: 'Code', state: 'close', confirmId: c3.confirmId, wait: 10 });
	}
	h.check(c3?.state === 'open' && c3.changed === false, 'A3. the answer says Code is still open, nothing changed (it said closed): ' + short(c3));
	h.check(c3?.blocked === 'unsaved' && Array.isArray(c3.files) && c3.files.some((f) => /fix1921a/.test(f)), 'A3. blocked "unsaved" with the file: ' + short(c3 && { blocked: c3.blocked, files: c3.files, error: c3.error }));
	h.check(/Save changes\?/.test(String(c3?.say ?? '')), 'A3. say tells the AI the person was asked: ' + short(c3?.say));
	h.check((await page.evaluate(() => window.__tp.test.v1.dockMenu.windowWhere('code'))) !== null, 'A3. Code is open in the tab');
	await cancelSave(page);
	await cleanCode(page, tabA);
	const c3b = await call('show', { action: 'panel', name: 'Code', state: 'close' });
	h.check(c3b?.state === 'closed' && !c3b.blocked, 'A3. saved, the same close closes: ' + short(c3b));

	console.log('\n=== A4. a question waits for the person (connector) ===');
	const ask = await call('set_post', { effects: [{ kind: 'vignette' }] });
	h.check(ask?.needsConfirm === true && typeof ask.confirmId === 'string', 'A4. premise: set_post asks the person in their tab: ' + short(ask));
	const listed = async (id) => ((await call('status', {}))?.openQuestions ?? []).find((q) => q.confirmId === id) ?? null;
	const row0 = await listed(ask?.confirmId);
	h.check(!!row0 && !('expiresInSeconds' in row0), 'A4. openQuestions lists it, with no expiry (it waits for the person): ' + short(row0));
	// eleven minutes later (the old life was ten): the page's clock, not a real wait
	await page.evaluate(() => {
		const w = /** @type {any} */ (window);
		w.__realNow1921 = Date.now.bind(Date);
		Date.now = () => w.__realNow1921() + 11 * 60 * 1000;
	});
	const row1 = await listed(ask?.confirmId);
	h.check(!!row1 && row1.askedSecondsAgo >= 600, 'A4. eleven minutes on, still listed (it was dropped at ten): ' + short(row1));
	const pending = await call('set_post', { confirmId: ask?.confirmId });
	h.check(pending?.status === 'pending' || pending?.needsConfirm === true, 'A4. the confirmId still answers pending (not expired): ' + short(pending));
	const pressed = await page.evaluate(async () => {
		const { notificationActions } = await import('/src/stores/appStore.js');
		/** @type {any} */ let m;
		notificationActions.subscribe((v) => (m = v))();
		const ids = Object.keys(m);
		const acts = ids.length ? m[ids[ids.length - 1]] : [];
		const allow = acts.find((/** @type {any} */ a) => a.label === 'Allow');
		if (!allow) return acts.map((/** @type {any} */ a) => a.label);
		allow.action();
		return 'Allow';
	});
	h.check(pressed === 'Allow', 'A4. the person presses Allow from the notification history: ' + short(pressed));
	const done4 = await call('set_post', { confirmId: ask?.confirmId, wait: 10 });
	h.check(!done4?.error && done4?.status !== 'expired', 'A4. the late Allow applies: ' + short(done4));
	h.check((await listed(ask?.confirmId)) === null, 'A4. answered: no longer listed');
	const ask2 = await call('set_post', { effects: [{ kind: 'grain' }] });
	h.check(ask2?.needsConfirm === true, 'A4. premise: a second question: ' + short(ask2));
	await page.evaluate(async () => (await import('/src/stores/appStore.js')).notificationActions.set({})); // Clear all
	h.check((await listed(ask2?.confirmId)) === null, 'A4. the history cleared without a press: gone from openQuestions');
	const gone = await call('set_post', { confirmId: ask2?.confirmId });
	h.check(gone?.dismissed === true || /dismissed the question without answering/.test(String(gone?.error ?? '')), 'A4. and its confirmId says dismissed: ' + short(gone));
	await page.evaluate(() => {
		const w = /** @type {any} */ (window);
		if (w.__realNow1921) Date.now = w.__realNow1921;
	});

	// ================================================================ part B: the agent package
	// ui_state and show are the person's own tab (connector-only): the agent package does not list them, and its status
	// is the agent's own headless view (no display, no sceneBudget). The four answers are the connector's (part A).
	console.log('\n=== B. the agent package ===');
	const H = await h.setupPage(browser, 'host');
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + H.id], () => listChanged++);
	const ask$ = async (name, args = {}) => {
		const r = await B.client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
		const t = r.content.find((c) => c.type === 'text')?.text ?? 'null';
		try {
			return JSON.parse(t);
		} catch {
			return { error: t };
		}
	};
	try {
		await h.approveButton(H.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'premise: the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = await ask$('status');
			if (!(st?.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'B. premise: the agent joined');
		const names = (await B.client.listTools()).tools.map((t) => t.name);
		h.check(names.includes('status') && !names.includes('show') && !names.includes('ui_state'), 'B. the agent package lists status; show and ui_state are the person\'s own tab (connector-only): ' + short(names.filter((n) => /status|show|ui_state/.test(n))));
	} finally {
		await B.client.close().catch(() => {});
	}

	// ================================================================ part C: a phone, an emptied scene
	console.log('\n=== C. a phone: an emptied scene lets a hold go ===');
	const P = await h.setupPage(browser, 'phone1921', { context: PHONE });
	const pg = P.page;
	h.check(await pg.evaluate(() => window.__tp.test.v1.qualityGovernor.phoneQuality()), 'C. premise: the governor judges this page as a phone');
	const objects = () => pg.evaluate(async () => {
		/** @type {any} */ let m;
		(await import('/src/lib/sceneBudget.js')).sceneMetrics.subscribe((v) => (m = v))();
		return m?.objects ?? null;
	});
	// one object in the scene (the sampler counts the objects group), then synthetic frames on a clock far ahead
	await pg.evaluate(() => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = new g.constructor();
		o.name = 'held1921';
		g.add(o);
		const w = /** @type {any} */ (window);
		const Q = w.__tp.test.v1.qualityGovernor;
		Q.governorForTest.reset();
		w.__c1921 = { t: 1e9 };
		Q.governorForTest.setLevel(1, w.__c1921.t);
		w.__c1921.t += 1000;
		/** slow every third frame while the level is under `cheapFrom`, on time from there; a decision every 250 ms
		 * @param {number} dur @param {number} cheapFrom */
		w.__c1921drive = (dur, cheapFrom) => {
			const G = Q.governorForTest;
			/** @type {number[]} */ const moves = [];
			const end = w.__c1921.t + dur;
			let next = w.__c1921.t + 250;
			let i = 0;
			while (w.__c1921.t < end) {
				const ms = G.level() >= cheapFrom ? 16.7 : i % 3 === 0 ? 33.3 : 16.7;
				w.__c1921.t += ms;
				i++;
				G.frame(ms, w.__c1921.t);
				if (w.__c1921.t >= next) {
					next = w.__c1921.t + 250;
					const d = Q.decideNow(w.__c1921.t);
					if (d.moved) moves.push(d.level);
				}
			}
			return { moves, level: G.level(), lock: G.flapLock() };
		};
	});
	await h.eventually(objects, (n) => n > 0, 'C. premise: the scene has an object', 8000);
	const drive = (dur, cheapFrom) => pg.evaluate(([d, c]) => /** @type {any} */ (window).__c1921drive(d, c), [dur, cheapFrom]);
	const s1 = await drive(3000, 2);
	const s2 = await drive(10000, 2);
	const s3 = await drive(4000, 2);
	h.check(s3.lock === 2 && s3.level === 2, 'C. premise: down, one retry, down again = held at 2 (' + short([s1.moves, s2.moves, s3.moves, s3.lock]) + ')');
	const uiP = () => pg.evaluate(async () => (await import('/src/lib/ai/uiStateTool.js')).uiState({}));
	const qc = (await uiP())?.quality;
	h.check(qc?.held === true && /frames dropped again/.test(String(qc.heldWhy ?? '')) && /emptied scene/.test(String(qc.release ?? '')), 'C. ui_state says why it is held and how it lets go: ' + short(qc && { held: qc.held, heldWhy: qc.heldWhy, release: qc.release }));
	// the scene emptied
	await pg.evaluate(() => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g.getObjectByName('held1921');
		if (o) g.remove(o);
	});
	await h.eventually(objects, (n) => n === 0, 'C. premise: the scene is empty', 8000);
	const calm = await drive(20000, 0);
	h.check(calm.lock === -1 && calm.level < 2, 'C. an EMPTY scene, calm frames: the lock is let go and the level comes back (it stayed held at 2): ' + short(calm));
	const qd = (await uiP())?.quality;
	h.check(qd && !qd.held && !('heldWhy' in qd), 'C. ui_state: no longer held: ' + short(qd && { level: qd.level, held: qd.held, heldWhy: qd.heldWhy }));
	await pg.evaluate(() => window.__tp.test.v1.qualityGovernor.governorForTest.reset());

	await h.finish(browser);
});
