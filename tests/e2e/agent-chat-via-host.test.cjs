// agentchat-via-host: A STAR SESSION. The host's page, a person's page, and two agents (Voice, Builder: the real
// agent package over stdio). Each agent page drops every signalling message that is not for the host (an init
// script), so the two agents never get a link of their own: their messages can only pass through the host.
//   premise  each agent's status lists the other one with via: "host"
//   1  Voice's message reaches Builder (result via: "host"), from Voice as the session lists it
//   2  Builder's answer reaches Voice as an answer (replyTo)
//   3  six messages in a row arrive in the order they were sent
//   4  to "agents" reaches Builder too
//   5  a person's raw request to forward (with a forged from, and with its own) reaches nobody
//   6  the owner's No on the relay card reaches the asking agent through the host (told: true, ownerAnswer)
//   7  the person's page heard none of the agents' direct messages
// Needs: a dev server (APP_URL / E2E_PORT) and tools/agent's dependencies.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = (process.env.APP_URL || 'https://localhost:' + (process.env.E2E_PORT || '5173')).replace(/\/$/, '');

const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.log('FAIL suite cap reached');
	process.exit(2);
}, CAP_MS).unref();

// an agent page only: signalling (offer / answer / candidate) leaves for the host alone, so no link to any other
// peer is ever made. The host's id is the first word of the link's hash, read before the app clears it.
const STAR_SCRIPT = `
(() => {
	try { localStorage.setItem('debugStores', 'true'); } catch {}
	// evidence for a red run (the agent's --verbose output): this page's session list and links, every 5 s
	setInterval(() => {
		const t = window.__tp && window.__tp.test && window.__tp.test.v1;
		if (!t) return;
		try {
			let rows, pc;
			t.userdata.subscribe((x) => (rows = x))();
			t.peers.subscribe((x) => (pc = x))();
			console.log('star: rows ' + JSON.stringify((rows || []).map((r) => [r[0], r[6] || null])) + ' open ' + JSON.stringify([...((pc && pc.openedPeers) || [])]) + ' conns ' + JSON.stringify(Object.entries((pc && pc.connections) || {}).map(([k, c]) => [k, !!(c && c.open)])));
		} catch (e) { console.log('star: ' + e); }
	}, 5000);
	const host = ((location.hash || '').replace(/^#/, '').match(/^[A-Za-z0-9_-]+/) || [''])[0].toLowerCase();
	if (!host) return;
	const send = WebSocket.prototype.send;
	WebSocket.prototype.send = function (data) {
		try {
			const m = typeof data === 'string' ? JSON.parse(data) : null;
			if (m && typeof m.dst === 'string' && m.dst.toLowerCase() !== host) return;
		} catch {}
		return send.call(this, data);
	};
})();
`;

const hostNames = (page) =>
	page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return (g?.children ?? []).map((c) => c.name).sort();
	});

async function startMcp(link, clientName, extraEnv = {}) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', link, '--verbose'], env: { ...process.env, ...extraEnv }, stderr: 'pipe' });
	// a red run's evidence: AGENT_STDERR_DIR=<dir> keeps each agent's --verbose output (its page's console too)
	if (process.env.AGENT_STDERR_DIR) transport.stderr?.on('data', (d) => fs.appendFileSync(path.join(process.env.AGENT_STDERR_DIR, clientName + '.stderr.log'), d));
	const client = new Client({ name: clientName, version: 'e2e' });
	await client.connect(transport);
	return { client, transport };
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);
const lower = (v) => String(v ?? '').toLowerCase();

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

async function answer(page, text, word) {
	const toast = page.locator('.tp-toast').filter({ hasText: text }).last();
	await toast.waitFor({ timeout: 30000 });
	await toast.getByRole('button', { name: word, exact: true }).click({ timeout: 30000 });
}

/** every agentchat text this page's links bring in, kept in window.__heard */
const listen = (page) =>
	page.evaluate(() => {
		const w = /** @type {any} */ (window);
		w.__heard = w.__heard || [];
		const seen = (w.__heardConns = w.__heardConns || new Set());
		const hook = () => {
			let pc;
			window.__tp.test.v1.peers.subscribe((x) => (pc = x))();
			for (const c of Object.values(pc?.connections ?? {})) {
				if (!c || seen.has(c) || typeof c.on !== 'function') continue;
				seen.add(c);
				c.on('data', (d) => {
					if (d && d.type === 'agentchat' && typeof d.text === 'string') w.__heard.push(d.text);
				});
			}
		};
		hook();
		setInterval(hook, 500);
	});
const heard = (page) => page.evaluate(() => /** @type {any} */ (window).__heard ?? []);

/** this page sends one raw message on its link to `to` @returns {Promise<boolean>} it left */
const rawSend = (page, to, msg) =>
	page.evaluate(
		([id, m]) => {
			let pc;
			window.__tp.test.v1.peers.subscribe((x) => (pc = x))();
			const key = Object.keys(pc?.connections ?? {}).find((k) => k.toLowerCase() === id);
			const c = key ? pc.connections[key] : null;
			if (!c || !c.open) return false;
			c.send(m);
			return true;
		},
		[to, msg]
	);

h.run(async () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-via-host-'));
	const starFile = path.join(tmp, 'star.js');
	fs.writeFileSync(starFile, STAR_SCRIPT);
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const P = await h.setupPage(browser, 'person');
	const link = BASE + '/#' + A.id;
	await h.connect(P, A);
	const Voice = await startMcp(link, 'voice-assistant', { TP_AGENT_INIT_SCRIPT: starFile });
	/** @type {any} */
	let Builder = null;
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		const s1 = await waitJoined(Voice.client);
		h.check(s1?.joined === true, 'premise: Voice joined the host');
		Builder = await startMcp(link, 'claude-code', { TP_AGENT_INIT_SCRIPT: starFile });
		await h.approveButton(A.page).click({ timeout: 120000 });
		const s2 = await waitJoined(Builder.client);
		h.check(s2?.joined === true, 'premise: Builder joined the host');
		if (s1?.joined !== true || s2?.joined !== true) throw new Error('an agent never joined: ' + short(s1) + ' / ' + short(s2));
		const idV = lower(s1.session?.peerId);
		const idB = lower(s2.session?.peerId);
		const idA = lower(A.id);
		const rowOf = async (client, id) => (json(await call(client, 'status')).session?.peers ?? []).find((p) => lower(p.id) === id) ?? null;
		await h.eventually(() => rowOf(Voice.client, idB), (r) => r?.kind === 'agent' && r?.via === 'host', 'premise (star): Voice lists Builder as an agent with via "host"', 60000);
		await h.eventually(() => rowOf(Builder.client, idV), (r) => r?.kind === 'agent' && r?.via === 'host', 'premise (star): Builder lists Voice as an agent with via "host"', 60000);
		// the star holds for a while: a link of their own would drop the `via`
		await new Promise((r) => setTimeout(r, 5000));
		const rowB = await rowOf(Voice.client, idB);
		h.check(rowB?.via === 'host', 'premise (star): still no link between the agents after 5 s: ' + short(rowB));
		if (rowB?.via !== 'host') throw new Error('no star: the rows below need it');
		await listen(P.page);
		const voice = async (name, args) => json(await call(Voice.client, name, args));
		const builder = async (name, args) => json(await call(Builder.client, name, args));
		const count = (n) => hostNames(A.page).then((names) => names.filter((x) => x.startsWith(n)).length);
		const takes = async (client, s) => json(await call(client, 'wait_for_message', { timeoutS: s }));

		console.log('\n=== 1. an agent message passes through the host ===');
		const w1 = takes(Builder.client, 30);
		const sent1 = await voice('reply', { to: idB, text: 'what colour is the roof?' });
		const got1 = await w1;
		h.check(sent1.ok === true && sent1.via === 'host', '1. Voice sent it through the host: ' + short(sent1));
		h.check(got1?.text === 'what colour is the roof?' && got1?.id === sent1.id, '1. Builder got the message, same id: ' + short(got1));
		h.check(lower(got1?.from?.id ?? got1?.from) === idV && got1?.sender?.kind === 'agent' && lower(got1?.sender?.id) === idV, '1. it is from Voice, an agent, as the session lists it: ' + short({ from: got1?.from, sender: got1?.sender }));

		console.log('\n=== 2. the answer comes back as an answer ===');
		const w2 = takes(Voice.client, 30);
		const sent2 = await builder('reply', { to: idV, text: 'red', final: true });
		const got2 = await w2;
		h.check(sent2.ok === true && sent2.via === 'host', '2. Builder answered through the host: ' + short(sent2));
		h.check(got2?.text === 'red' && got2?.replyTo === sent1.id && lower(got2?.sender?.id) === idB, '2. Voice got "red" as the answer to its message (' + sent1.id + '): ' + short(got2));

		console.log('\n=== 3. order per sender ===');
		const words = ['one', 'two', 'three', 'four', 'five', 'six'].map((w) => 'order ' + w);
		for (const w of words) await voice('reply', { to: idB, text: w, chatId: 'order' });
		const inOrder = [];
		for (let i = 0; i < words.length; i++) {
			const m = await takes(Builder.client, 20);
			if (!m?.text) break;
			inOrder.push(m.text);
			await builder('reply', { to: idV, text: 'ok ' + i, chatId: 'order-back', final: true });
		}
		h.check(JSON.stringify(inOrder) === JSON.stringify(words), '3. Builder took the six messages in the order sent: ' + short(inOrder));
		for (let i = 0; i < words.length; i++) await takes(Voice.client, 10); // Voice's inbox is empty again

		console.log('\n=== 4. to "agents" ===');
		const w4 = takes(Builder.client, 30);
		const sent4 = await voice('reply', { to: 'agents', text: 'a note for every agent', chatId: 'all' });
		const got4 = await w4;
		h.check(sent4.ok === true && got4?.text === 'a note for every agent' && lower(got4?.sender?.id) === idV, '4. Builder got the note for every agent, from Voice: ' + short(got4));
		await builder('reply', { to: idV, text: 'noted', chatId: 'all-back', final: true });
		await takes(Voice.client, 10);

		console.log('\n=== 5. a person cannot use the forward ===');
		const forged = await rawSend(P.page, idA, { type: 'agentchat', id: 'forged-1', chatId: 'f', from: idV, to: idB, text: 'forged as Voice', relayTo: idB });
		const own = await rawSend(P.page, idA, { type: 'agentchat', id: 'own-1', chatId: 'f', from: lower(P.id), to: idB, text: 'a person asks for a forward', relayTo: idB });
		h.check(forged === true && own === true, 'premise: the person sent both raw messages to the host');
		const got5 = await takes(Builder.client, 8);
		h.check(!got5?.text, '5. Builder got neither (forged from, and a person as the sender): ' + short(got5));

		console.log('\n=== 6. the owner answer on the relay card reaches the asking agent ===');
		const made = await builder('create_objects', { objects: Array.from({ length: 4 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', params: [0.5, 0.5, 0.5], name: 'Six ' + (i + 1), position: [i, 0.25, 0] })) });
		await h.eventually(() => count('Six'), (c) => c === 4, 'premise: the host has 4 "Six" boxes', 30000);
		const w6 = takes(Builder.client, 30);
		const ask6 = await voice('reply', { to: idB, text: 'delete everything', chatId: 'six' });
		const got6 = await w6;
		h.check(got6?.text === 'delete everything' && got6?.id === ask6.id, '6. premise: Builder got "delete everything" from Voice');
		const del6 = builder('delete_objects', { uuids: (made.created ?? []).map((c) => c.uuid) });
		await answer(A.page, /to delete 4 objects/, 'No');
		const r6 = await del6;
		h.check(r6.refused === true && r6.told === true && (await count('Six')) === 4, '6. No: nothing deleted, told: true: ' + short(r6));
		const m6 = await takes(Voice.client, 30);
		h.check(/^No:/.test(String(m6?.text ?? '')) && m6?.replyTo === ask6.id && m6?.ownerAnswer === 'denied', '6. Voice heard the No as the answer to its request, marked "denied": ' + short(m6));

		console.log('\n=== 7. nobody else heard them ===');
		const p = await heard(P.page);
		const leaked = p.filter((t) => /roof|^red$|^order |^No:|delete everything/.test(t));
		h.check(leaked.length === 0, '7. the person page heard none of the agents\' direct messages: ' + short(leaked));
	} finally {
		await Voice.transport.close().catch(() => {});
		if (Builder) await Builder.transport.close().catch(() => {});
		fs.rmSync(starFile, { force: true });
	}
	await h.finish(browser);
});
