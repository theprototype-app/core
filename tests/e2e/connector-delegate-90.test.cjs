// plan 90 A1 + A3 + A6 + A7: the connected AI hands a task about ONE object to an agent, follows it, and the agent
// swaps its model in place. Host page A (a person) + one real MCP bridge (agent, joined by an Edit AI-agent invite)
// + the fake connector relay (Claude, g_1); no model, no login.
//   1 the invite sheet's take-jobs switch is ON: show {say: {to: agent, target}} asks nothing; answers a taskId
//   2 status {delegated: taskId}: sent/working; the agent gets the task with its target
//   3 the agent's progress line is what status reads (agentSays)
//   4 import_asset {path, replace: target} from the agent: the same object (uuid) gets the new model, no card
//   5 final reply: status says done
//   6 the switch off (Ask again): the next task asks first
// Counterfactual: origin/main b62db9495 has no take-jobs switch (#invite-take-jobs), no taskId and no import_asset replace: red there.
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');
const { agentDir, sdk, json } = require('./lib/agentBridge.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const cli = path.join(agentDir, 'src/cli.js');
const FLAG = { 'tp:flag:ai-together-3': '1' };
const FIXTURE = path.join(__dirname, 'fixtures', 'campfire-named.glb');
const call = (c, name, args = {}) => c.callTool({ name, arguments: args }, undefined, { timeout: 120000 });
const inPage = (peer, body, arg) =>
	peer.page.evaluate(([src, a]) => Object.getPrototypeOf(async function () {}).constructor('s', 'arg', src)(window.__tp?.test.v1, a), [body, arg ?? null]);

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
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const askButtons = () => page.locator('button:visible', { hasText: /^\s*(This time|Allow once)\s*$/ }).count();

	// the person mints an Edit AI-agent invite and presses the take-jobs switch on the sheet
	if (!(await page.locator('#connect-invite').count()) && (await page.locator('.connect-pill button.cx-chip').count())) await page.locator('.connect-pill button.cx-chip').click({ timeout: 5000 });
	await page.locator('#connect-invite').click({ timeout: 10000 });
	await page.locator('#invite-sheet').waitFor({ timeout: 5000 });
	if ((await page.locator('#invite-sheet').getAttribute('data-tab')) !== 'agent') await page.getByRole('tab', { name: 'AI agent' }).click({ timeout: 5000 });
	if (await page.locator('#invite-role-edit').count()) await page.locator('#invite-role-edit').click({ timeout: 3000 });
	await page.locator('#invite-create').click();
	const link = await page.locator('#invite-link').inputValue({ timeout: 5000 });
	await page.locator('#invite-take-jobs').click({ timeout: 5000 });
	const inviteId = await inPage(A, "const r = s.inviteStore.listInvites().filter((x) => x.kind === 'agent'); return r[r.length - 1]?.id ?? ''");
	h.check(!!inviteId && (await inPage(A, 'let t; s.inviteStore.takeJobsInvites.subscribe((x) => (t = x))(); return t.has(arg)', inviteId)) === true, 'the switch is on for that invite');
	await page.locator('dialog[open] button.wc-close').first().click({ timeout: 5000, noWaitAfter: true }).catch(() => {});

	// the agent joins from the link alone
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const agent = new Client({ name: 'claude-code', version: 'e2e-90' });
	const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', link, '--verbose'], env: { ...process.env }, stderr: 'pipe' });
	/** @type {string[]} */
	const blog = [];
	transport.stderr?.on('data', (d) => blog.push(...String(d).replace(/invite=[A-Za-z0-9_-]+/g, 'invite=...').split('\n').filter(Boolean)));
	await agent.connect(transport);
	let st;
	for (let i = 0; i < 120; i++) {
		st = json(await call(agent, 'status'));
		if (st.joined && st.host) break;
		await new Promise((r) => setTimeout(r, 1000));
	}
	h.check(st?.joined === true && !!st?.host, `the agent is in the host's session by the invite (${String(JSON.stringify({ joined: st?.joined, host: st?.host, role: st?.role })).slice(0, 200)})`);
	if (!st?.host) console.log('bridge log tail:\n' + blog.slice(-25).join('\n'));
	const agentId = String(st?.session?.peerId ?? '');
	await h.eventually(() => page.evaluate(() => { let t = []; window.__tp.test.v1.agentChat.agentTargets.subscribe((x) => (t = x))(); return t.length; }), (n) => n >= 1, 'the page lists the agent', 30000);
	const poll = async (fn, pred, ms = 15000) => {
		const t0 = Date.now();
		let v;
		while (Date.now() - t0 < ms) {
			v = await fn().catch(() => undefined);
			if (pred(v)) return v;
			await new Promise((r) => setTimeout(r, 400));
		}
		return v;
	};
	const wait = async (s) => {
		const m = json(await call(agent, 'wait_for_message', { timeoutS: s }));
		return m && m.text ? m : null;
	};

	// a block-out the task is about (made by the agent, so the replace below is the agent's own kind of edit)
	const made = json(await call(agent, 'import_asset', { path: path.join(__dirname, 'fixtures', 'test-door.glb'), name: 'Sofa blockout' }));
	const target = String(made?.uuid ?? '');
	h.check(!!target, `a block-out object to work on (${short(made)})`);

	// 1 switch on: no question, a taskId
	const t1 = await cc('show', { action: 'say', say: { to: agentId, text: 'make the sofa block-out a real sofa', target } });
	const taskId = String(res(t1).taskId ?? '');
	h.check(res(t1).said === true && !res(t1).needsConfirm && !!taskId, `1 switch on: handed over without a question, taskId back (${short(t1)})`);
	h.check((await askButtons()) === 0, '1 no question on screen');
	h.check(/Handed over, not done yet/.test(JSON.stringify(res(t1))), '1 the AI is told it is handed over, not done');

	// 2 status + the agent's copy
	const s1 = res(await cc('status', { delegated: taskId }));
	h.check(['sent', 'working'].includes(s1?.task?.state), `2 status {delegated}: sent or working (${short(s1?.task)})`);
	const m1 = await wait(20);
	h.check(!!m1 && /real sofa/.test(m1.text) && m1.target === target, `2 the agent gets the task with its target (${short(m1)})`);

	// 3 progress line
	await call(agent, 'reply', { to: m1?.from?.id, text: 'building it in Blender', replyTo: m1?.id });
	const s2 = await poll(async () => res(await cc('status', { delegated: taskId })), (s) => /building it/.test(String(s?.task?.agentSays ?? '')));
	h.check(s2?.task?.state === 'working' && /building it/.test(String(s2?.task?.agentSays ?? '')), `3 working, agentSays is the agent's line (${short(s2?.task)})`);

	// 4 the replace: same object, new model, no card
	const before = await inPage(A, "let g; s.objectsGroup?.subscribe?.((x) => (g = x))(); const r = g?.getObjectByProperty('uuid', arg); const n = []; r?.traverse((c) => n.push(c.name)); return n.join(',')", target);
	const rp = json(await call(agent, 'import_asset', { path: FIXTURE, replace: target }));
	h.check(rp?.sameObject === true && rp?.object === target && !rp?.error, `4 import_asset replace: the same object, its model swapped (${short(rp)})`);
	h.check((await askButtons()) === 0, '4 no card for the one covered replace');
	const names = () => inPage(A, "let g; s.objectsGroup?.subscribe?.((x) => (g = x))(); const r = g?.getObjectByProperty('uuid', arg); const n = []; r?.traverse((c) => n.push(c.name)); return n.join(',')", target);
	const after = await poll(names, (v) => /Flame/.test(String(v ?? '')) && !String(v).includes('TestDoor'), 20000);
	h.check(/TestDoor/.test(before) && /Flame/.test(String(after ?? '')) && !String(after).includes('TestDoor'), `4 the host sees the new model under the same uuid (${short([before, after])})`);

	// 5 done
	await call(agent, 'reply', { to: m1?.from?.id, text: 'the sofa is in', replyTo: m1?.id, final: true });
	const s3 = await poll(async () => res(await cc('status', { delegated: taskId })), (s) => s?.task?.state === 'done');
	h.check(s3?.task?.state === 'done', `5 status: done (${short(s3?.task)})`);

	// 6 Ask again (the Users row's press): the next task asks first
	await inPage(A, 's.inviteStore.setTakeJobs(arg, false)', inviteId);
	const t2 = await cc('show', { action: 'say', say: { to: agentId, text: 'now a lamp', target } });
	h.check(res(t2).needsConfirm === true, `6 switch off: the next task asks first (${short(t2)})`);

	await agent.close().catch(() => {});
	await h.finish(browser);
});
