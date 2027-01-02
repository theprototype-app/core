// voice-to-agent: the connected AI (voice Claude) gives a task to a Claude Code agent in the same session.
// Host page A (a person) + TWO real MCP bridges (agents) + the fake connector relay (Claude, g_1); no model, no login.
//   1 show {say: {to: <the person's own id>}}       -> refused, nothing asked
//   2 show {say: {to: <agent A id>}}                -> asks ONCE (kind agents, the exact words); This time; only A gets it,
//                                                     marked as a request through the person's AI app (from.kind app)
//   3 show {say: {to: "agents"}}                    -> not asked again; A and B both get it
//   4 A replies to the person's tab                 -> the reply lands in the person's agent chat
//   5 no Chat line was posted for any of it
// Counterfactual: on a tree without say {to} (origin/main 362e8ed88) step 2 is refused and the suite goes red.
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const { agentDir, sdk, json } = require('./lib/agentBridge.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const cli = path.join(agentDir, 'src/cli.js');
const BASE = h.URL.replace(/\/+$/, '');
const FLAG = { 'tp:flag:ai-together-3': '1' };
const ASK_WORDS = 'give tasks to the agents in this session';
const call = (c, name, args = {}) => c.callTool({ name, arguments: args }, undefined, { timeout: 120000 });

h.run(async () => {
	const catalog = require(path.join(agentDir, 'catalog.json'));
	const { resolveFamilyCall } = await import(pathToFileURL(path.join(agentDir, 'src/catalog.js')).href);
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { storage: FLAG });
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page, undefined, { connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' }, connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }] });
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connector connected', 15000);
	let seq = 0;
	const cc = async (name, args = {}) => {
		const r = resolveFamilyCall(catalog.connector.families, name, args);
		const id = 'q' + ++seq;
		relay.call(id, r ? r.tool : name, r ? r.args : args, 'edit', 'g_1');
		return relay.answer(id, 60000);
	};
	const res = (r) => r?.result ?? {};
	const err = (r) => String(r?.error?.message ?? r?.result?.error ?? '');
	const askButtons = () => page.locator('button:visible', { hasText: /^\s*This time\s*$/ }).count();
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const visibleText = (text) => page.getByText(text, { exact: false }).locator('visible=true').first().isVisible().catch(() => false);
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
	const press = async (label) => {
		const btn = page.locator('button:visible', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if (await btn.isVisible().catch(() => false)) {
			await btn.click();
			return 'clicked';
		}
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
	const chatLines = () => page.evaluate(() => { let m = []; window.__tp.test.v1.messages?.subscribe?.((x) => (m = x))?.(); return (m ?? []).map((x) => String(x?.message ?? x?.text ?? '')); }).catch(() => []);

	// two agents join through their own bridges (the person approves each)
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const join = async (label) => {
		const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', BASE + '/#' + A.id], env: { ...process.env }, stderr: 'pipe' });
		const agent = new Client({ name: 'claude-code', version: 'e2e-' + label });
		await agent.connect(transport);
		await h.approveButton(page).click({ timeout: 120000 });
		let st;
		for (let i = 0; i < 120; i++) {
			st = json(await call(agent, 'status'));
			if (st.joined) break;
			await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'agent ' + label + ' joined');
		return { agent, id: String(st.session.peerId) };
	};
	const a = await join('A');
	const b = await join('B');
	const wait = async (ag, s) => {
		const m = json(await call(ag, 'wait_for_message', { timeoutS: s }));
		return m && m.text ? m : null;
	};
	// An agent that has asked for nothing for 20 s counts as away and takes no task (AWAY_AFTER_MS). On a loaded machine that
	// time went by between A's join and the answer: "is not listening", four red rows. So each agent WAITS for a message, and
	// the page has to show it as listening, before the task is given.
	const listen = async (ag, label) => {
		const got = wait(ag.agent, 60);
		got.catch(() => {}); // read below, where the row is
		await h.eventually(
			() => page.evaluate((id) => { let t = []; window.__tp.test.v1.agentChat.agentTargets.subscribe((x) => (t = x))(); return t.find((x) => x.id.toLowerCase() === id.toLowerCase())?.status ?? null; }, ag.id),
			(st) => st === 'listening' || st === 'working',
			label,
			30000
		);
		return { got };
	};
	// the page knows both as agents (the roster row) before the connector asks
	await h.eventually(() => page.evaluate(() => { let t = []; window.__tp.test.v1.agentChat.agentTargets.subscribe((x) => (t = x))(); return t.length; }), (n) => n >= 2, 'the page lists both agents', 30000);
	const me = await page.evaluate(() => { let p; window.__tp.test.v1.peers.subscribe((x) => (p = x))(); return p?.peer?.id ?? ''; });
	const linesBefore = (await chatLines()).length;

	// 1 the person's own id is not an agent: refused before anything is asked
	const p1 = await cc('show', { action: 'say', say: { to: me, text: 'task: add a red cube' } });
	h.check(/not an agent in this session/.test(err(p1)) && !res(p1).needsConfirm, `1 to: a person's id is refused, nothing asked (${short(p1)})`);
	h.check((await askButtons()) === 0, '1 no question on screen');

	// 2 to agent A: asked once, This time, only A gets it
	// (c, owner 18 Dec): the question shows this first task, as plain text (markup shows as typed), trimmed to 200 characters
	const TAIL = 'z'.repeat(250);
	const t1 = { action: 'say', say: { to: a.id, text: 'task: add a red cube <b>bold</b> [link](https://example.com) ' + TAIL } };
	const first = await cc('show', t1);
	h.check(res(first).needsConfirm === true, `2 to: agent A asks first (${short(first)})`);
	const shown = (await until(() => visibleText(ASK_WORDS), (v) => v === true)) === true;
	h.check(shown, '2 the question says "' + ASK_WORDS + '" on the person\'s screen');
	h.check(await visibleText('marked as coming from your AI app'), '2 the question says the task is marked as coming from your AI app');
	const sub = await page.evaluate(() => {
		const el = [...document.querySelectorAll('.tp-toast-sub')].find((e) => /AI's words/.test(e.textContent ?? '') && e.getClientRects().length > 0);
		return el ? { text: el.textContent ?? '', tags: el.querySelectorAll('*').length } : null;
	});
	const subText = String(sub?.text ?? '');
	h.check(subText.startsWith('Task, in the AI\'s words: "task: add a red cube <b>bold</b> [link](https://example.com) z'), `2c the question shows the task text as the AI's words (${short(sub)})`);
	h.check(sub?.tags === 0, `2c markup shows as text: no element inside the task line (${short(sub?.tags)})`);
	const inner = subText.slice(subText.indexOf('"') + 1, -1);
	h.check([...inner].length === 200 && inner.endsWith('\u2026'), `2c the long task is trimmed to 200 characters with an ellipsis (${[...inner].length})`);
	const forA = await listen(a, '2 the page sees agent A listening');
	await press('This time');
	const fin = await cc('show', { ...t1, confirmId: res(first).confirmId, wait: 10 });
	h.check(res(fin).said === true && res(fin).to === a.id && res(fin).sentTo?.length === 1, `2 This time: sent to A only (${short(fin)})`);
	const ma = await forA.got;
	h.check(!!ma && /red cube/.test(ma.text) && String(ma.text).includes(TAIL), `2 agent A's wait_for_message gets the whole task (${short(ma)})`);
	h.check(ma?.from?.kind === 'app' && String(ma?.from?.id).toLowerCase() === me.toLowerCase(), `2 it reads from: kind app, the person's tab (${short(ma?.from)})`);
	h.check(/AI app/.test(String(ma?.note ?? '')) && ma?.trust === 'session', `2 with the AI-app note and session trust (${short(ma?.note)})`);
	const mb = await wait(b.agent, 5);
	h.check(mb === null, `2 agent B got nothing (${short(mb)})`);

	// 3 to "agents": not asked again; both get it
	const forBoth = [await listen(a, '3 the page sees agent A'), await listen(b, '3 the page sees agent B listening')];
	const all = await cc('show', { action: 'say', say: { to: 'agents', text: 'task: save the scene' } });
	h.check(res(all).said === true && !res(all).needsConfirm && res(all).sentTo?.length === 2, `3 to: "agents" sent to both, not asked again (${short(all)})`);
	h.check((await askButtons()) === 0, '3 no second question on screen (no This time button)');
	const later = await page.evaluate(() => [...document.querySelectorAll('.tp-toast-sub, .notif-sub')].filter((e) => /save the scene/.test(e.textContent ?? '')).length);
	h.check(later === 0, `3c a later task is not shown in a question or the history (4a) (${later})`);
	const [ma2, mb2] = await Promise.all(forBoth.map((x) => x.got));
	h.check(/save the scene/.test(ma2?.text ?? '') && /save the scene/.test(mb2?.text ?? ''), `3 both agents get it (${short([ma2?.text, mb2?.text])})`);

	// 4 the reply goes back to the person's tab
	if (ma) {
		const r = json(await call(a.agent, 'reply', { to: ma.from.id, text: 'on it', replyTo: ma.id, final: true }).catch((e) => ({ error: String(e) })));
		h.check(!r?.error, `4 agent A replies to the person's tab (${short(r)})`);
		const got = await until(
			() => page.evaluate((aid) => { let s; window.__tp.test.v1.agentChat.agentChatState.subscribe((x) => (s = x))(); return Object.values(s.chats).some((c) => String(c.agent).toLowerCase() === aid.toLowerCase() && (c.messages ?? []).some((m) => m.text === 'on it')); }, a.id),
			(v) => v === true,
			15000
		);
		h.check(got === true, '4 the reply is in the person\'s agent chat');
	}

	// 5 nothing went to the session Chat
	const lines = (await chatLines()).slice(linesBefore);
	h.check(!lines.some((l) => /red cube|save the scene/.test(l)), `5 no Chat line was posted (${short(lines)})`);

	await a.agent.close().catch(() => {});
	await b.agent.close().catch(() => {});
	await h.finish(browser);
});
