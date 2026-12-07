// settings-map-114 (lane trust-duration) — TRUST PER AGENT / PER INVITE, WITH A DURATION, end to end: a host tab and
// a REAL MCP bridge (`tools/agent/src/cli.js mcp <INVITE link>`) that joined from an agent invite.
//   1. the agent's sky change asks the host; the host's card has Allow / This task / 1 hour / This session / Deny
//   2. 1 hour (the person's press): the call applies (allowedFor "1 hour"); the next sky change applies with NO card;
//      the light still asks; the agent's own "trust" / "grant" arguments change nothing
//   3. AI window > Activity (host): the row says what stands with the time left; Revoke -> the next sky asks again;
//      This task on the next card
//   4. the chooser: "Every look and shader change" for every agent on its invite -> light and a scene shader apply
//      with no card; a checkpoint restore (undo_last) is still a card; Revoke for the invite -> asking again;
//      Stop ends a This task grant
//   5. the Trust log lists each grant and each end; the interface tree holds no node of the trust controls
// The clocks (1 hour, the task's quiet time) are the unit rows' (tests/unit/trustDuration*.test.js): no waiting here.
// The token never appears in this suite's output.
// Run: APP_URL='https://theprototype.app:7280/' npm run e2e -- trust-duration-114
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const redact = (s) => String(s).replace(/invite=[A-Za-z0-9_-]+/g, 'invite=…');
const short = (v) => redact(JSON.stringify(v ?? null)).slice(0, 260);

async function startBridge(args) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	transport.stderr.on('data', () => {});
	await client.connect(transport);
	return { client };
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);
async function waitJoined(client, ms = 120000) {
	const t0 = Date.now();
	let st = null;
	while (Date.now() - t0 < ms) {
		st = json(await call(client, 'status'));
		if (st.joined && !st.loading) return st;
		await new Promise((r) => setTimeout(r, 1000));
	}
	return st;
}
async function mintAgentInvite(page) {
	if (!(await page.locator('#connect-invite').count()) && (await page.locator('.connect-pill button.cx-chip').count())) await page.locator('.connect-pill button.cx-chip').click({ timeout: 5000 });
	await page.locator('#connect-invite').click({ timeout: 10000 });
	await page.locator('#invite-sheet').waitFor({ timeout: 5000 });
	if ((await page.locator('#invite-sheet').getAttribute('data-tab')) !== 'agent') await page.getByRole('tab', { name: 'AI agent' }).click({ timeout: 5000 });
	await page.waitForFunction(() => document.querySelector('#invite-sheet')?.getAttribute('data-tab') === 'agent', null, { timeout: 5000 });
	if (await page.locator('#invite-role-edit').count()) await page.locator('#invite-role-edit').click({ timeout: 3000 });
	await page.locator('#invite-create').click();
	const link = await page.locator('#invite-link').inputValue({ timeout: 5000 });
	await page.locator('dialog[open] button.wc-close').first().click({ timeout: 5000, noWaitAfter: true }).catch(() => {});
	await page.waitForTimeout(300);
	if (await page.locator('#invite-sheet').count()) await page.evaluate(() => window.__tp.test.v1.inviteStore.inviteSheet.set(null));
	return link;
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const page = A.page;
	await page.waitForFunction(() => { let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))(); return !!p?.peer?.open; }, null, { timeout: 60000 });
	const cards = () =>
		page.evaluate(() => {
			let t = [];
			window.__tp.test.v1.toastStore.subscribe((v) => (t = v))();
			return t.filter((e) => e && typeof e === 'object' && (e.actions ?? []).length).map((e) => ({ text: e.text, buttons: (e.actions ?? []).map((a) => a.label) }));
		});
	const cardsFor = async (re) => (await cards()).filter((c) => re.test(c.text));
	const press = async (label, re) => {
		const exact = new RegExp('^\\s*' + label + '\\s*$');
		const card = page.locator('.tp-toast', { hasText: re }).filter({ has: page.locator('button', { hasText: exact }) });
		await card.last().locator('button', { hasText: exact }).click({ timeout: 15000 });
	};
	const exposure = () => page.evaluate(() => { let v; window.__tp.test.v1.environment.environment.subscribe((s) => (v = s.exposure))(); return v; });

	const link = await mintAgentInvite(page);
	console.log('agent link: ' + redact(link));
	const B = await startBridge([link]);
	try {
		const st = await waitJoined(B.client);
		const agentId = String(st?.session?.peerId ?? '');
		h.check(st?.joined === true && !!agentId, '0. the agent joined from the invite link, through the agent package');
		const agent = (tool, args = {}) => call(B.client, tool, args).then(json);
		/** a call the host's tab should answer by itself: the reply, with how many cards it put on the host's screen */
		const quiet = async (tool, args, re) => {
			const before = (await cardsFor(re)).length;
			let r = await agent(tool, args);
			// between two throttled pages the host's own answer can land after the 3 s quick wait: then the re-call has it
			if (r?.needsConfirm && r.confirmId) r = await agent(tool, { confirmId: r.confirmId, wait: 20 });
			await page.waitForTimeout(600);
			return { r, added: (await cardsFor(re)).length - before };
		};
		const SKY = /the sky/;
		const LIGHT = /light|ambient/i;

		// ---- 1 -----------------------------------------------------------------------------------------------------
		console.log('\n=== 1. the card for an invited agent ===');
		const a1 = await agent('set_sky', { exposure: 1.3 });
		h.check(a1?.needsConfirm === true && !!a1.confirmId, '1. the sky asks the host first: ' + short(a1));
		await h.eventually(() => cardsFor(SKY), (c) => c.length >= 1, '1. the card is on the host', 20000);
		const buttons = (await cardsFor(SKY)).slice(-1)[0]?.buttons ?? [];
		h.check(JSON.stringify(buttons) === JSON.stringify(['Allow', 'This task', '1 hour', 'This session', 'Deny']), '1. its buttons: ' + buttons.join(' / '));

		// ---- 2 -----------------------------------------------------------------------------------------------------
		console.log('\n=== 2. 1 hour ===');
		await press('1 hour', SKY);
		const a1done = await agent('set_sky', { confirmId: a1.confirmId, wait: 20 });
		h.check(a1done?.status === 'allowed' && a1done.allowedFor === '1 hour', '2. the call applies, allowed for 1 hour: ' + short(a1done));
		await h.eventually(() => exposure(), (v) => Math.abs(v - 1.3) < 1e-6, '2. exposure 1.3 on the host', 15000);
		const a2 = await quiet('set_sky', { exposure: 1.1 }, SKY);
		h.check(a2.r?.needsConfirm !== true && a2.r?.status === 'allowed' && a2.r.allowedFor === '1 hour' && a2.added <= 0, `2. the next sky change applies with no card (cards added ${a2.added}): ` + short(a2.r));
		await h.eventually(() => exposure(), (v) => Math.abs(v - 1.1) < 1e-6, '2. exposure 1.1 on the host', 15000);
		const l1 = await agent('set_light', { ambient: { intensity: 0.7 } });
		h.check(l1?.needsConfirm === true, '2. the light still asks: ' + short(l1));
		await h.eventually(() => cardsFor(LIGHT), (c) => c.length >= 1, '2. the light card is on the host', 20000);
		await press('Deny', LIGHT);
		const l1no = await agent('set_light', { confirmId: l1.confirmId, wait: 20 });
		h.check(l1no?.denied === true || /said no|denied/i.test(JSON.stringify(l1no)), '2. Deny: ' + short(l1no));
		// the agent's own claim is not read: trust words in its arguments leave the light asking
		const claim = await agent('set_light', { ambient: { intensity: 0.65 }, trust: 'all', grant: 'session', until: 9e15, level: 'all' }).catch((e) => ({ error: String(e?.message ?? e) }));
		h.check(claim?.needsConfirm === true || !!claim?.error, "2. the agent's own trust / grant arguments allow nothing: " + short(claim));
		if (claim?.needsConfirm) {
			await h.eventually(() => cardsFor(LIGHT), (c) => c.length >= 1, '2. (its card)', 20000);
			await press('Deny', LIGHT);
		}

		// ---- 3 -----------------------------------------------------------------------------------------------------
		console.log('\n=== 3. Activity: what stands, Revoke, Stop ===');
		await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
		await page.locator('#chat-tab-activity').click({ timeout: 15000 });
		const row = page.locator(`#chat-activity [data-trust="${agentId}"]`);
		await h.eventually(() => row.locator('.trust-text').textContent().catch(() => ''), (t) => /sky/i.test(t ?? '') && /min|hour/i.test(t ?? ''), '3. the row says the sky stands, with the time left', 30000);
		console.log('   row: ' + (await row.locator('.trust-text').textContent()));
		await page.locator(`[data-trust-revoke="${agentId}"]`).click({ timeout: 10000 });
		await h.eventually(() => page.evaluate((id) => window.__tp.test.v1.confirmGate.trust(id).standing, agentId), (v) => v === false, '3. Revoke: nothing stands', 5000);
		const a3 = await agent('set_sky', { exposure: 1.2 });
		h.check(a3?.needsConfirm === true, '3. after Revoke the next sky change asks again: ' + short(a3));
		await h.eventually(() => cardsFor(/exposure 1\.2/), (c) => c.length >= 1, '3. its card is on the host', 20000);
		await press('This task', /exposure 1\.2/);
		const a3done = await agent('set_sky', { confirmId: a3.confirmId, wait: 20 });
		h.check(a3done?.status === 'allowed' && a3done.allowedFor === 'this task', '3. This task: ' + short(a3done));
		const a4 = await quiet('set_sky', { exposure: 1.15 }, SKY);
		h.check(a4.r?.allowedFor === 'this task' && a4.added <= 0, `3. the next sky change in the task has no card (added ${a4.added}): ` + short(a4.r));
		const openChooser = async () => {
			const b = page.locator(`[data-trust-open="${agentId}"]`);
			if ((await b.getAttribute('aria-expanded')) !== 'true') await b.click({ timeout: 10000 });
			await row.locator('select[data-trust-what]').waitFor({ timeout: 5000 });
		};
		// Revoke on the row again: the agent is back at asking (pinned there) before the invite's level is set
		await page.locator(`[data-trust-revoke="${agentId}"]`).click({ timeout: 10000 });
		await h.eventually(() => page.evaluate((id) => window.__tp.test.v1.confirmGate.trust(id), agentId), (v) => v.standing === false && v.pinned === true, '3. Revoke again: asking, and held there', 5000);

		// ---- 4 -----------------------------------------------------------------------------------------------------
		console.log('\n=== 4. the wide level, for every agent on the invite ===');
		await openChooser();
		h.check((await row.locator('select[data-trust-scope]').count()) === 1, '4. the chooser offers the invite (the host admitted it by an invite)');
		await row.locator('select[data-trust-what]').selectOption('all');
		await row.locator('select[data-trust-scope]').selectOption('invite');
		h.check(await row.locator('select[data-trust-for] option[value="task"]').isDisabled(), '4. an invite has no This task');
		await row.locator('select[data-trust-for]').selectOption('hour');
		await page.locator(`[data-trust-allow="${agentId}"]`).click();
		await h.eventually(() => row.locator('.trust-text').textContent(), (t) => /every look and shader change/i.test(t ?? ''), '4. the row says every look and shader change', 5000);
		console.log('   row: ' + (await row.locator('.trust-text').textContent()));
		const view = await page.evaluate((id) => window.__tp.test.v1.confirmGate.trust(id), agentId);
		h.check(view.standing === false && view.invite?.length === 1 && view.agent?.length === 0, "4. it is the invite's record, not the agent's own: " + short({ agent: view.agent, invite: view.invite }));
		const l2 = await quiet('set_light', { ambient: { intensity: 0.6 } }, LIGHT);
		h.check(l2.r?.needsConfirm !== true && l2.r?.status === 'allowed' && l2.r.allowedFor === '1 hour' && l2.added <= 0, `4. the light applies with no card (added ${l2.added}): ` + short(l2.r));
		const sh = await quiet('create_shader', { scene: true, name: 'TrustGlow', text: 'c = color {value: "#ff8800"}\nout = surface\nc -> out.emissive' }, /default shader/);
		h.check(sh.r?.needsConfirm !== true && !sh.r?.error && sh.added <= 0, `4. a scene shader applies with no card (added ${sh.added}): ` + short(sh.r));
		// never covered: going back to a checkpoint with other people in the session
		const cp = await agent('undo_last', { checkpoint: 'trust-cp' });
		await agent('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'TrustBox', position: [0, 0.5, 0] }] });
		const un = await agent('undo_last', { restore: 'trust-cp' });
		h.check(un?.needsConfirm === true, '4. a checkpoint restore is still a question: ' + short({ cp, un }));
		if (un?.needsConfirm) {
			await h.eventually(() => cardsFor(/checkpoint/), (c) => c.length >= 1, '4. its card is on the host', 20000);
			const ub = (await cardsFor(/checkpoint/)).slice(-1)[0]?.buttons ?? [];
			h.check(!ub.includes('This task') && !ub.includes('1 hour') && !ub.includes('This session'), '4. and that card has no standing answer: ' + ub.join(' / '));
			await press(ub[ub.length - 1] ?? 'Deny', /checkpoint/);
		}
		await openChooser();
		await page.locator(`[data-trust-revoke-invite="${agentId}"]`).click({ timeout: 10000 });
		const l3 = await agent('set_light', { ambient: { intensity: 0.55 } });
		h.check(l3?.needsConfirm === true, '4. Revoke for the invite: the light asks again: ' + short(l3));
		await h.eventually(() => cardsFor(LIGHT), (c) => c.length >= 1, '4. its card is on the host', 20000);
		await press('Deny', LIGHT);

		// Stop (the last agent call is behind us: Stop also holds the agent's edits until a person writes to it)
		await openChooser();
		await row.locator('select[data-trust-what]').selectOption('sky');
		await row.locator('select[data-trust-scope]').selectOption('agent');
		await row.locator('select[data-trust-for]').selectOption('task');
		await page.locator(`[data-trust-allow="${agentId}"]`).click();
		await h.eventually(() => page.evaluate((id) => window.__tp.test.v1.confirmGate.trust(id).standing, agentId), (v) => v === true, '4. the chooser: sky for this task stands', 5000);
		await page.locator(`#chat-activity button[data-stop="${agentId}"]`).click({ timeout: 10000 });
		await h.eventually(() => page.evaluate((id) => window.__tp.test.v1.confirmGate.trust(id).standing, agentId), (v) => v === false, '4. Stop ended the task grant', 5000);
		// Stop also holds the agent's edits until the person asks again: the gate's own state is the check here
		const logStop = await page.evaluate(() => window.__tp.test.v1.confirmGate.trustLog().map((l) => l.text));
		h.check(logStop.some((t) => /Stop/.test(t)), '4. the log says Stop ended it: ' + short(logStop.slice(0, 3)));

		// ---- 5 -----------------------------------------------------------------------------------------------------
		console.log('\n=== 5. the Trust log; no trust control in the interface tree ===');
		const lines = await page.locator('#chat-activity .activity-trust-log .trust-log-line').allTextContents();
		console.log('   log:\n   ' + lines.map((l) => l.replace(/\s+/g, ' ').trim()).join('\n   '));
		h.check(lines.length >= 6 && lines.some((l) => /1 hour/.test(l)) && lines.some((l) => /this task/.test(l)) && lines.some((l) => /took it back/.test(l)) && lines.some((l) => /every look and shader change/i.test(l)), `5. the log has each grant and each end (${lines.length} lines)`);
		const leak = await page.evaluate(async () => {
			const u = window.__tp.test.v1.uiStateTool;
			const dump = JSON.stringify([await u.readTree({}), await u.readTree({ panel: 'assistant' })]);
			return { inside: u.uiTreeDebug().inside('[data-tree-skip]').length, words: ['Revoke for every agent', 'What it may change without asking', 'Trust log', 'Every agent on its invite'].filter((w) => dump.includes(w)), size: dump.length };
		});
		h.check(leak.inside === 0 && leak.words.length === 0 && leak.size > 200, '5. the tree issued no id inside the trust block and holds none of its words: ' + short(leak));
		const tools = (await B.client.listTools()).tools;
		h.check(!tools.some((t) => /trust/i.test(t.name) || /"trust"|trustGrant/.test(JSON.stringify(t.inputSchema))), '5. the agent package lists no trust tool or field');
	} finally {
		await B.client.close().catch(() => {});
	}
	await h.finish(browser);
});
