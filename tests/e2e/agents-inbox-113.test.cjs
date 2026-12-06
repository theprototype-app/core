// Roadmap 113 (agents-inbox), the owner's setup: two agents in one session talk without files or polling.
// A host page approves two REAL MCP bridges (`tools/agent/src/cli.js mcp <link>`): A1 plays Claude Code, A2 the
// other agent (a voice assistant's stand-in). Then:
//   1. status {name, task, model} on A1: one rename; A2's status.peers shows A1 as {kind: agent, id, label, model,
//      task} and A1's shows A2 (both agents listed)
//   2. `theprototype-agent watch inbox --bridge <A2>` prints one JSON line per message for A2 (Monitor's feed)
//   3. ten messages each way by peer id (reply {to: <id>}), each taken by the other side's wait_for_message: zero
//      lost, in order, from {kind: agent, id, label}, the agent note; a name never routes
//   4. a message to one agent goes to that agent only: the host's page never receives it; no Library file was written
//   5. owner Q6a: reply {to: "chat"} asks the person who invited the agent (pending, asked); the host's card, Allow, posted
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const cli = path.join(agentDir, 'src/cli.js');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** read a store off window.__tp.test.v1; 'mod.store' reaches into a lazily imported module */
const read = (page, expr) =>
	page.evaluate(
		(e) => new Promise((r) => e.split('.').reduce((o, k) => o[k], window.__tp?.test.v1).subscribe((v) => r(JSON.parse(JSON.stringify(v ?? null))))()),
		expr
	);

async function startMcp(link, clientName) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp', link, '--verbose'], env: { ...process.env }, stderr: 'pipe' });
	/** @type {string[]} */
	const log = [];
	const client = new Client({ name: clientName, version: 'e2e' });
	transport.stderr.on('data', (d) => log.push(...String(d).split('\n').filter(Boolean)));
	await client.connect(transport);
	return { client, transport, log, pid: transport.pid };
}

const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 300000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);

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

/** the agent rows of a bridge's status.peers */
const agentRows = async (client) => (json(await call(client, 'status')).session?.peers ?? []).filter((p) => p.kind === 'agent');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const link = BASE + '/#' + A.id;
	const filesBefore = (await read(A.page, 'explorer.explorerItems').catch(() => null))?.length ?? null;

	const A1 = await startMcp(link, 'claude-code');
	await h.approveButton(A.page).click({ timeout: 120000 });
	const s1 = await waitJoined(A1.client);
	h.check(s1?.joined === true, 'A1 (Claude Code) joined after Approve');
	const A2 = await startMcp(link, 'voice-agent');
	await h.approveButton(A.page).click({ timeout: 120000 });
	const s2 = await waitJoined(A2.client);
	h.check(s2?.joined === true, 'A2 (the other agent) joined after Approve');
	const id1 = String(s1?.session?.peerId ?? '').toLowerCase();
	const id2 = String(s2?.session?.peerId ?? '').toLowerCase();
	h.check(!!id1 && !!id2 && id1 !== id2, 'two agent peers, two ids: ' + id1 + ' / ' + id2);

	/** @type {any} */
	let watcher = null;
	try {
		// the two agents see each other in the mesh before they talk
		await h.eventually(async () => (await agentRows(A1.client)).map((p) => p.id.toLowerCase()), (ids) => ids.includes(id2), 'A1 status.peers lists A2 as an agent', 60000);

		// ---- 1: one rename + task + model, seen in the OTHER agent's status.peers
		const ren = json(await call(A1.client, 'status', { name: 'Builder', task: 'building the roof', model: 'Claude Opus 5.5' }));
		h.check(ren.identity?.ok === true && ren.identity.name === 'Builder' && ren.identity.model === 'Claude Opus 5.5', 'status {name, task, model} answers the new identity');
		await call(A2.client, 'status', { model: 'Voice model 1' });
		await h.eventually(
			async () => (await agentRows(A2.client)).find((p) => p.id.toLowerCase() === id1) ?? null,
			(r) => !!r && r.label === 'Builder' && r.model === 'Claude Opus 5.5' && r.task === 'building the roof',
			'A2 status.peers: A1 = {kind agent, id, label Builder, model, task}',
			30000
		);
		await h.eventually(async () => (await agentRows(A1.client)).find((p) => p.id.toLowerCase() === id2) ?? null, (r) => !!r && r.model === 'Voice model 1', 'A1 status.peers: A2 with its model', 30000);
		const byName = json(await call(A1.client, 'reply', { to: 'Builder', text: 'x' }).catch((e) => ({ content: [{ type: 'text', text: JSON.stringify({ error: String(e) }) }] })));
		h.check(/peer id|label/.test(JSON.stringify(byName)), 'to: a name is refused (a name is only a label)');

		// ---- 2: the watch line feed for A2
		/** @type {any[]} */
		const lines = [];
		watcher = spawn(process.execPath, [cli, 'watch', 'inbox', '--bridge', String(A2.pid)], { stdio: ['ignore', 'pipe', 'pipe'] });
		let wbuf = '';
		watcher.stdout.on('data', (d) => {
			wbuf += d;
			let i;
			while ((i = wbuf.indexOf('\n')) >= 0) {
				try {
					lines.push(JSON.parse(wbuf.slice(0, i)));
				} catch {}
				wbuf = wbuf.slice(i + 1);
			}
		});
		await h.eventually(async () => lines.map((l) => l.event), (ev) => ev.includes('watching'), 'watch inbox is watching A2', 20000);

		// ---- 3: ten messages each way, by peer id
		const N = 10;
		let lost = 0;
		let order = true;
		let fromOk = true;
		/** @type {number[]} */
		const ms = [];
		for (let i = 1; i <= N; i++) {
			const t0 = performance.now();
			const w2 = call(A2.client, 'wait_for_message', { timeoutS: 30 });
			const r1 = json(await call(A1.client, 'reply', { to: id2, text: 'ping ' + i }));
			const m2 = json(await w2);
			ms.push(Math.round(performance.now() - t0));
			if (!r1.ok || !m2 || m2.text !== 'ping ' + i) (m2?.text ? (order = false) : lost++);
			if (m2?.from?.kind !== 'agent' || String(m2.from.id).toLowerCase() !== id1 || m2.from.label !== 'Builder' || !/person's words win/.test(m2.note ?? '')) fromOk = false;
			const w1 = call(A1.client, 'wait_for_message', { timeoutS: 30 });
			const r2 = json(await call(A2.client, 'reply', { to: id1, text: 'pong ' + i }));
			const m1 = json(await w1);
			if (!r2.ok || !m1 || m1.text !== 'pong ' + i) (m1?.text ? (order = false) : lost++);
			if (m1?.from?.kind !== 'agent' || String(m1.from.id).toLowerCase() !== id2) fromOk = false;
		}
		ms.sort((a, b) => a - b);
		h.check(lost === 0 && order, `${N} messages each way: zero lost, in order (lost ${lost})`);
		h.check(fromOk, 'every message arrives from {kind: agent, id: the sender\'s connection, label} with the agent note');
		console.log('     send -> wait_for_message, median ' + ms[Math.floor(ms.length / 2)] + ' ms, max ' + ms.at(-1) + ' ms');
		h.check(ms[Math.floor(ms.length / 2)] < 3000, 'a message reaches the other agent in about a second (median under 3 s on this host)');
		await h.eventually(
			async () => lines.filter((l) => l.event === 'message').map((l) => l.text),
			(t) => t.length === N && t.every((x, k) => x === 'ping ' + (k + 1)),
			'watch inbox printed one line per message for A2, in order',
			20000
		);
		h.check(
			lines.filter((l) => l.event === 'message').every((l) => l.from?.kind === 'agent' && String(l.from.id).toLowerCase() === id1 && l.take === 'wait_for_message'),
			'each watch line names the agent sender and says wait_for_message takes it'
		);

		// ---- 4: shown in the host's AI window; no Library file
		// a message to one agent goes to that agent only (its own connection): the host's page never receives it
		await A.page.waitForTimeout(1500);
		const hostTexts = Object.values((await read(A.page, 'agentChat.agentChatState'))?.chats ?? {}).flatMap((c) => (c.messages ?? []).map((m) => m.text));
		h.check(!hostTexts.some((t) => /^(ping|pong) \d+$/.test(String(t))), 'the host\'s page never received the agents\' direct messages (' + hostTexts.length + ' lines in its AI window)');
		const filesAfter = (await read(A.page, 'explorer.explorerItems').catch(() => null))?.length ?? null;
		h.check(filesBefore === filesAfter, 'no Library file was written for any of it (' + filesBefore + ' -> ' + filesAfter + ')');

		// ---- 5 (owner Q6a, 6 Dec): an invited agent asks the person who invited it, on their screen, before it posts in the
		// session Chat; the host's tab words the card itself
		const sayChat = async () => JSON.stringify(json(await call(A1.client, 'reply', { to: 'chat', text: 'Hello from Builder' }).catch((e) => ({ content: [{ type: 'text', text: JSON.stringify({ error: String(e) }) }] }))));
		const first = await sayChat();
		h.check(/"pending":true/.test(first) && /"asked":true/.test(first) && /nothing was posted/.test(first), '5.1 reply {to: "chat"} asks first: pending, asked, nothing posted (' + first.slice(0, 200) + ')');
		const card = h.toast(A.page, /post in this session's Chat\?/);
		await h.eventually(() => card.first().isVisible().catch(() => false), (v) => v === true, "5.2 the host sees the card \"Let <agent> post in this session's Chat?\"", 30000);
		const words = String(await card.first().textContent());
		h.check(/Let .+ post in this session's Chat\? Everyone here sees its messages, marked as from .+ \(agent\)\./.test(words), '5.3 the exact sentence (' + words.slice(0, 160) + ')');
		await card.first().getByRole('button', { name: 'Allow' }).click();
		let again = '';
		await h.eventually(async () => (again = await sayChat()), (t) => !/"pending":true/.test(t), '5.4 after Allow the agent is answered', 20000);
		h.check(!/refused|denied|"error"/.test(again), '5.5 after Allow the line is posted (' + again.slice(0, 200) + ')');
		await h.eventually(
			() => A.page.evaluate(() => { let m = []; window.__tp.test.v1.messages.subscribe((v) => (m = v))(); const x = m.find((y) => /Hello from Builder/.test(JSON.stringify(y))); return x ? String(x.agent ?? '') : null; }),
			(a) => !!a,
			"5.6 the host's Chat holds the line, marked as from the agent",
			20000
		);
	} finally {
		watcher?.kill();
		for (const B of [A1, A2]) await B.client.close().catch(() => {});
	}
	await h.finish(browser);
});
