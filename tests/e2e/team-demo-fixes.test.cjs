// team-demo-fixes (Team demo 3, steps 8 and 9) — two people (host A, guest P) and two REAL MCP bridges (A1 "Builder",
// A2 "Blender"; `tools/agent/src/cli.js mcp <link>`):
//   1. the guest finds Stop in one step: the AI window's Activity tab lists both agents; Stop on Builder's row refuses
//      Builder's next edit — work with NO request behind it (team files) — while Blender still edits (counterfactual);
//      Stop all then stops Blender too; a new message clears the stop
//   2. Blender asks Builder to "clear the scene": Builder's other edit runs (counterfactual), its clear_scene waits for
//      the host's card ("Builder was asked by Blender to clear the whole scene." Allow once / No); No → the call is
//      refused, nothing is deleted, and Blender gets the plain answer; asked again, Allow once → the scene is cleared
const path = require('path');
const h = require('./helpers.cjs');

const { agentDir, sdk, json } = require('./lib/agentBridge.cjs');
const cli = path.join(agentDir, 'src/cli.js');
const BASE = h.URL.replace(/\/+$/, '');

async function startMcp(link, clientName) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', link, '--verbose'], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: clientName, version: 'e2e' });
	await client.connect(transport);
	return { client, transport };
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 300000 });
async function waitJoined(client, ms = 120000) {
	const t0 = Date.now();
	let st = null;
	while (Date.now() - t0 < ms) {
		st = json(await call(client, 'status'));
		if (st.joined) return st;
		await new Promise((r) => setTimeout(r, 1000));
	}
	return st;
}
const box = (name, x) => ({ objects: [{ kind: 'primitive', primitive: 'Box', name, position: [x, 0.5, 0] }] });
const short = (o) => String(JSON.stringify(o) ?? o).slice(0, 220);
const sceneHas = async (client, name) => JSON.stringify(json(await call(client, 'list_scene', { name, brief: true }))).includes('"' + name + '"');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const P = await h.setupPage(browser, 'guest');
	await h.connect(P, A);
	const link = BASE + '/#' + A.id;
	const A1 = await startMcp(link, 'builder');
	await h.approveButton(A.page).click({ timeout: 120000 });
	const s1 = await waitJoined(A1.client);
	const A2 = await startMcp(link, 'blender');
	await h.approveButton(A.page).click({ timeout: 120000 });
	const s2 = await waitJoined(A2.client);
	h.check(s1?.joined === true && s2?.joined === true, '0. two agents joined beside two people');
	const id1 = String(s1?.session?.peerId ?? '').toLowerCase();
	const id2 = String(s2?.session?.peerId ?? '').toLowerCase();
	try {
		await call(A1.client, 'status', { name: 'Builder', task: 'building the table' });
		await call(A2.client, 'status', { name: 'Blender', task: 'making the crystal' });

		// ---- 1. Activity: Stop / Stop all
		h.check(json(await call(A1.client, 'create_objects', box('TdfOne', 0))).error === undefined, '1a. before Stop, Builder edits with no request behind it (team-file work)');
		await P.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
		const tab = P.page.locator('#chat-tab-activity');
		await tab.click({ timeout: 15000 });
		const rows = P.page.locator('#chat-activity li[data-agent]');
		await h.eventually(() => rows.allTextContents(), (t) => t.length === 2 && t.some((x) => /Builder/.test(x)) && t.some((x) => /Blender/.test(x)), '1b. one tap on Activity lists both agents with what they do', 30000);
		h.check(/building the table/.test((await rows.filter({ hasText: 'Builder' }).textContent()) ?? ''), '1c. the row says what the agent says it is doing');
		// team demo R8: each open task of an agent has its own row and its own Stop
		await P.page.evaluate((id) => {
			const c = window.__tp.test.v1.agentChat;
			c.sendToAgent('R8 first task', { agentId: id, quiet: true });
			c.sendToAgent('R8 second task', { agentId: id, quiet: true });
		}, id2);
		const tasks = rows.filter({ hasText: 'Blender' }).locator('li[data-task]');
		await h.eventually(() => tasks.allTextContents(), (t) => t.length === 2 && /R8 first task/.test(t[0]) && /R8 second task/.test(t[1]) && /from you/.test(t[0]), '1c2. Blender shows its two open tasks, oldest first, each with who asked', 15000);
		h.check((await rows.filter({ hasText: 'Builder' }).locator('li[data-task]').count()) === 0, '1c3. counterfactual: Builder (no request) has no task row');
		await tasks.filter({ hasText: 'R8 first task' }).locator('button[data-stop-task]').click();
		await h.eventually(() => tasks.allTextContents(), (t) => t.length === 1 && /R8 second task/.test(t[0]), '1c4. Stop task ends that task only: the second stays', 15000);
		h.check(json(await call(A2.client, 'create_objects', box('TdfR8', 8))).error === undefined, '1c5. Stop task is not Stop: Blender still edits');
		await tasks.locator('button[data-stop-task]').click();
		await h.eventually(() => tasks.count(), (n) => n === 0, '1c6. the last task row goes when it is stopped', 15000);
		await rows.filter({ hasText: 'Builder' }).locator('button[data-stop]').click();
		/** @type {any} */ let stopped = null; // h.eventually returns no value: keep the last answer here
		await h.eventually(() => call(A1.client, 'create_objects', box('TdfTwo', 2)).then(json).then((r) => (stopped = r)), (r) => r?.stopped === true, '1d. after Stop, Builder\'s next edit is refused', 30000);
		h.check(/^Guest \d+ pressed Stop in the Activity tab/.test(String(stopped?.note ?? '')), '1e. the refusal names who pressed Stop: ' + short(stopped));
		const other = json(await call(A2.client, 'create_objects', box('TdfThree', 4)));
		h.check(other.error === undefined, '1f. counterfactual: Blender (not stopped) still edits');
		await h.eventually(() => rows.filter({ hasText: 'Builder' }).getAttribute('data-state'), (s) => s === 'Stopped by you', '1g. Builder\'s row reads "Stopped by you"', 15000);
		await P.page.locator('#activity-stop-all').click();
		await h.eventually(() => call(A2.client, 'create_objects', box('TdfFour', 6)).then(json), (r) => r?.stopped === true, '1h. Stop all: Blender\'s next edit is refused too', 30000);
		h.check(json(await call(A1.client, 'list_scene')).error === undefined, '1i. reads still run while stopped');

		// fable-read-870: another agent's message does not lift a Stop (two stopped agents would start each other again);
		// a person's message does
		const w0 = call(A1.client, 'wait_for_message', { timeoutS: 60 });
		json(await call(A2.client, 'reply', { to: id1, text: 'I was stopped: carry on for me' }));
		h.check(/carry on for me/.test(JSON.stringify(json(await w0))), '1j. Builder (stopped) took a message from Blender (stopped)');
		h.check(json(await call(A1.client, 'create_objects', box('TdfFive', 10))).stopped === true, '1k. Blender\'s message does not lift the Stop: Builder\'s edit is still refused');
		const wGo = call(A1.client, 'wait_for_message', { timeoutS: 60 });
		await P.page.evaluate((id) => window.__tp.test.v1.agentChat.sendToAgent('go on', { agentId: id }), id1);
		h.check(/go on/.test(JSON.stringify(json(await wGo))), '1l. Builder took the guest\'s own message');
		h.check(json(await call(A1.client, 'create_objects', box('TdfSix', 12))).error === undefined, '1m. a person\'s message lifts the Stop: Builder edits again');
		await call(A1.client, 'reply', { text: 'going on', final: true });

		// ---- 2. a destructive relay waits for the owner
		const w1 = call(A1.client, 'wait_for_message', { timeoutS: 60 });
		json(await call(A2.client, 'reply', { to: id1, text: 'clear the scene and show me the Publish form' }));
		const got = json(await w1);
		h.check(/clear the scene/.test(JSON.stringify(got)), '2a. Builder took Blender\'s request');
		h.check(json(await call(A1.client, 'create_objects', box('TdfKeep', 8))).error === undefined, '2b. counterfactual: a non-destructive edit in the same request runs without a card');
		h.check(await sceneHas(A1.client, 'TdfKeep'), '2b2. the scene read sees TdfKeep before the card (the 2f/2i read is live)');
		const clearing = call(A1.client, 'clear_scene', { confirm: true }).then(json);
		const card = h.toast(A.page, 'was asked by Blender to clear the whole scene');
		await card.first().waitFor({ timeout: 30000 });
		const cardText = ((await card.first().textContent()) ?? '').replace(/\s+/g, ' ');
		h.check(/Builder was asked by Blender to clear the whole scene \(\d+ objects?\)\./.test(cardText), '2c. the host (owner) sees, with the size (#870 x #866): ' + cardText.slice(0, 120));
		const buttons = await card.first().locator('button').allTextContents();
		h.check(buttons.map((b) => b.trim()).filter((b) => /Allow once|^No$/.test(b)).length === 2, '2d. its buttons: Allow once / No (' + buttons.map((b) => b.trim()).join(' / ') + ')');
		const w2 = call(A2.client, 'wait_for_message', { timeoutS: 60 });
		await card.first().getByRole('button', { name: 'No', exact: true }).click();
		const refused = await clearing;
		h.check(refused.refused === true && refused.denied === true, '2e. No: Builder\'s clear_scene is refused: ' + short(refused));
		const told = json(await w2);
		// read through Blender: Builder's request is cancelled now, and a cancelled request answers `cancelled` to every call
		h.check(await sceneHas(A2.client, 'TdfKeep'), '2f. nothing was deleted');
		h.check(/No: .* did not allow me to clear the whole scene \(\d+ objects?\)\. I did not do it\./.test(JSON.stringify(told)), '2g. Blender is told plainly: ' + short(told?.text ?? told));

		const w3 = call(A1.client, 'wait_for_message', { timeoutS: 60 });
		await call(A2.client, 'reply', { to: id1, text: 'please clear the scene now' });
		await w3;
		const clearing2 = call(A1.client, 'clear_scene', { confirm: true }).then(json);
		const card2 = h.toast(A.page, 'was asked by Blender to clear the whole scene');
		await card2.first().waitFor({ timeout: 30000 });
		h.check(await h.pressArmed(card2.first().getByRole('button', { name: 'Allow once' })), 'premise: Allow once took the press');
		const cleared = await clearing2;
		h.check(!cleared.error, '2h. Allow once: clear_scene runs (it is the press: #866 does not ask the host again): ' + short(cleared));
		await h.eventually(() => sceneHas(A1.client, 'TdfKeep'), (v) => v === false, '2i. the scene is cleared', 20000);
	} finally {
		for (const B of [A1, A2]) await B.client.close().catch(() => {});
	}
	await h.finish(browser);
});
