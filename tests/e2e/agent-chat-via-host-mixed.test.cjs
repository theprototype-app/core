// agentchat-via-host, MIXED VERSIONS: forwarding only between pages that announce it (the `af` capability).
// A page "on an older version" is a page that dials without the flag (localStorage debugCapsOff = 'af').
// Session X: the host, a person, Voice (current) and Elder (older), a star (no link between the agents).
//   1  Voice's message for Elder: the host sends Elder NO forwarded copy; Elder takes nothing. Voice is told it was
//      not delivered: one notice (an id and one fixed word), in status and in its next wait_for_message
//   2  Elder's request to forward is refused too; Voice takes nothing
//   3  control: the same two current pages do pass a message (Voice -> Fresh), so the path is live
//   4  receiver scope: a forwarded copy on a PERSON's page is dropped (nothing in its agent chat); the same
//      hand-made copy on an agent page, from a listed agent, is taken (the control for the shape)
// Session Y: an OLDER host, two current agents, a star.
//   5  neither agent is offered the host path (no via: "host"); a message says "not connected"; the host
//      received no request to forward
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


/** the host page: every agentchat text it SENDS, per link, kept in window.__sentChat; every request to forward it RECEIVES in window.__askedForward */
const watchHost = (page) =>
	page.evaluate(() => {
		const w = /** @type {any} */ (window);
		w.__sentChat = w.__sentChat || [];
		w.__askedForward = w.__askedForward || [];
		w.__notices = w.__notices || [];
		const hook = () => {
			let pc;
			window.__tp.test.v1.peers.subscribe((x) => (pc = x))();
			for (const [id, c] of Object.entries(pc?.connections ?? {})) {
				if (!c || c.__watched || typeof c.send !== 'function') continue;
				c.__watched = true;
				const send = c.send.bind(c);
				c.send = (m, ...rest) => {
					if (m && m.type === 'agentchat' && m.refused !== undefined) w.__notices.push({ to: id.toLowerCase(), msg: { ...m } });
					if (m && m.type === 'agentchat' && typeof m.text === 'string') w.__sentChat.push({ to: id.toLowerCase(), text: m.text, relayed: m.relayed === true });
					return send(m, ...rest);
				};
				c.on('data', (d) => {
					if (d && d.type === 'agentchat' && d.relayTo !== undefined) w.__askedForward.push({ from: id.toLowerCase(), to: String(d.relayTo), text: d.text });
				});
			}
		};
		hook();
		setInterval(hook, 200);
	});
const sentChat = (page) => page.evaluate(() => /** @type {any} */ (window).__sentChat ?? []);
const askedForward = (page) => page.evaluate(() => /** @type {any} */ (window).__askedForward ?? []);
const sentNotices = (page) => page.evaluate(() => /** @type {any} */ (window).__notices ?? []);
const relayStats = (page) => page.evaluate(() => window.__tp.test.v1.agentChat.chatRelayStats());
const chatStateText = (page) =>
	page.evaluate(() => {
		let s;
		window.__tp.test.v1.agentChat.agentChatState.subscribe((x) => (s = x))();
		return JSON.stringify(s ?? null);
	});

h.run(async () => {
	const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-via-host-mixed-'));
	const starFile = path.join(tmp, 'star.js');
	const olderFile = path.join(tmp, 'star-older.js');
	fs.writeFileSync(starFile, STAR_SCRIPT);
	fs.writeFileSync(olderFile, "try { localStorage.setItem('debugCapsOff', 'af'); } catch {}\n" + STAR_SCRIPT);
	const browser = await h.launch();
	/** @type {any[]} */
	const agents = [];
	const start = async (link, name, file, hostPage) => {
		const a = await startMcp(link, name, { TP_AGENT_INIT_SCRIPT: file });
		agents.push(a);
		await h.approveButton(hostPage).click({ timeout: 120000 });
		const st = await waitJoined(a.client);
		h.check(st?.joined === true, 'premise: ' + name + ' joined');
		if (st?.joined !== true) throw new Error(name + ' never joined: ' + short(st));
		return { ...a, id: lower(st.session?.peerId) };
	};
	const rowOf = async (client, id) => (json(await call(client, 'status')).session?.peers ?? []).find((p) => lower(p.id) === id) ?? null;
	const takes = async (client, s) => json(await call(client, 'wait_for_message', { timeoutS: s }));
	const say = async (client, args) => json(await call(client, 'reply', args));
	try {
		// ------------------------------------------------------------ session X: a current host
		const A = await h.setupPage(browser, 'host');
		const P = await h.setupPage(browser, 'person');
		await h.connect(P, A);
		await watchHost(A.page);
		const link = BASE + '/#' + A.id;
		const idA = lower(A.id);
		const Voice = await start(link, 'voice-assistant', starFile, A.page);
		const Elder = await start(link, 'older-agent', olderFile, A.page);
		const Fresh = await start(link, 'claude-code', starFile, A.page);
		const caps = await A.page.evaluate(() => {
			let pc;
			window.__tp.test.v1.peers.subscribe((x) => (pc = x))();
			return Object.fromEntries([...pc.peerCaps.entries()].map(([k, v]) => [k.toLowerCase(), !!v?.af]));
		});
		h.check(caps[Voice.id] === true && caps[Fresh.id] === true && caps[Elder.id] === false, 'premise: the host heard the capability from Voice and Fresh, not from Elder: ' + short(caps));
		await h.eventually(() => rowOf(Voice.client, Fresh.id), (r) => r?.kind === 'agent' && r?.via === 'host', 'premise (star): Voice lists Fresh as an agent with via "host"', 60000);
		await h.eventually(() => rowOf(Fresh.client, Voice.id), (r) => r?.kind === 'agent' && r?.via === 'host', 'premise (star): Fresh lists Voice as an agent with via "host"', 60000);
		await h.eventually(() => rowOf(Voice.client, Elder.id), (r) => r?.kind === 'agent', 'premise: Voice lists Elder as an agent', 60000);

		console.log('\n=== 1. an older page is never sent a forwarded copy ===');
		const before1 = await relayStats(A.page);
		const w1 = takes(Elder.client, 10);
		const told1 = takes(Voice.client, 30);
		const sent1 = await say(Voice.client, { to: Elder.id, text: 'for the older page' });
		const got1 = await w1;
		const note1 = await told1;
		await h.eventually(() => relayStats(A.page), (s) => (s.why['target older'] ?? 0) > (before1.why['target older'] ?? 0), '1. the host refused it: the target did not announce the capability', 20000);
		const out1 = (await sentChat(A.page)).filter((m) => m.to === Elder.id && (m.relayed || /for the older page/.test(m.text)));
		h.check(out1.length === 0, '1. the host sent Elder no forwarded copy: ' + short(out1));
		h.check(!got1?.text, '1. Elder took nothing: ' + short(got1) + ' (the send said ' + short(sent1) + ')');
		h.check(note1?.kind === 'notice' && note1?.notSent === sent1.id && lower(note1?.to) === Elder.id && note1?.held === false && /not delivered/i.test(note1?.text ?? ''), '1. Voice is told by wait_for_message: ' + short(note1));
		const chat1 = json(await call(Voice.client, 'status')).session?.chat;
		h.check(chat1?.notSent?.length === 1 && chat1.notSent[0].id === sent1.id, '1. status lists the message as not sent: ' + short(chat1?.notSent));
		const notices = await sentNotices(A.page);
		h.check(notices.length === 1 && notices[0].to === Voice.id && JSON.stringify(Object.keys(notices[0].msg).sort()) === '["id","refused","type"]' && notices[0].msg.refused === 'unreachable' && notices[0].msg.id === sent1.id, '1. one notice, to Voice only, an id and the one word: ' + short(notices));

		console.log('\n=== 2. an older page cannot ask for a forward either ===');
		const before2 = await relayStats(A.page);
		const w2 = takes(Voice.client, 10);
		// Elder's own page may or may not offer the path; a hand-made request on the host link covers both
		const sent2 = await say(Elder.client, { to: Voice.id, text: 'from the older page' }).catch((e) => ({ error: String(e) }));
		const got2 = await w2;
		const after2 = await relayStats(A.page);
		h.check(after2.forwarded === before2.forwarded, '2. the host forwarded nothing for Elder: ' + short({ before: before2, after: after2, sent2 }));
		h.check(!got2?.text, '2. Voice took nothing: ' + short(got2));
		const out2 = (await sentChat(A.page)).filter((m) => /from the older page/.test(m.text));
		h.check(out2.length === 0, '2. the host sent that text to nobody: ' + short(out2));
		h.check((await sentNotices(A.page)).every((n) => n.to !== Elder.id), '2. the older sender is sent no notice');

		console.log('\n=== 3. control: two current pages still pass a message through the host ===');
		const w3 = takes(Fresh.client, 30);
		const sent3 = await say(Voice.client, { to: Fresh.id, text: 'between current pages' });
		const got3 = await w3;
		h.check(sent3.ok === true && sent3.via === 'host' && got3?.text === 'between current pages' && lower(got3?.sender?.id) === Voice.id && got3?.sender?.kind === 'agent', '3. Fresh got it from Voice through the host: ' + short({ sent3, got3 }));
		const out3 = (await sentChat(A.page)).filter((m) => m.relayed && m.text === 'between current pages');
		h.check(out3.length === 1 && out3[0].to === Fresh.id, '3. one forwarded copy, on Fresh\'s link only: ' + short(out3));

		console.log('\n=== 4. receiver scope: a forwarded copy is for an agent page only ===');
		const copy = (to, id, text) => ({ type: 'agentchat', id, chatId: 'scope', from: Voice.id, to, text, relayed: true });
		const leftP = await rawSend(A.page, lower(P.id), copy(lower(P.id), 'scope-p', 'a copy on a person page'));
		const w4 = takes(Fresh.client, 30);
		const leftF = await rawSend(A.page, Fresh.id, copy(Fresh.id, 'scope-f', 'a copy on an agent page'));
		const got4 = await w4;
		h.check(leftP === true && leftF === true, 'premise: both hand-made copies left the host page');
		h.check(got4?.text === 'a copy on an agent page' && lower(got4?.sender?.id) === Voice.id, '4. control: the agent page took its copy (the shape is the real one): ' + short(got4));
		await new Promise((r) => setTimeout(r, 3000));
		const stateP = await chatStateText(P.page);
		h.check(!/a copy on a person page/.test(stateP), '4. the person page kept nothing of its copy (agent chat state ' + stateP.length + ' characters)');

		for (const a of agents.splice(0)) await a.transport.close().catch(() => {});
		await A.page.context().close().catch(() => {});
		await P.page.context().close().catch(() => {});

		// ------------------------------------------------------------ session Y: an older host
		console.log('\n=== 5. an older host is never asked to forward ===');
		const H = await h.setupPage(browser, 'older-host', { storage: { debugCapsOff: 'af' } });
		await watchHost(H.page);
		const linkH = BASE + '/#' + H.id;
		const V2 = await start(linkH, 'voice-assistant', starFile, H.page);
		const B2 = await start(linkH, 'claude-code', starFile, H.page);
		// the session list reaches both (the control for "not listed yet"): the host's roster names each agent
		await h.eventually(
			() => H.page.evaluate(() => { let rows; window.__tp.test.v1.userdata.subscribe((x) => (rows = x))(); return (rows ?? []).filter((r) => r?.[6]?.kind === 'agent').map((r) => String(r[0]).toLowerCase()); }),
			(ids) => ids.includes(V2.id) && ids.includes(B2.id),
			'premise: the older host lists both agents',
			60000
		);
		await new Promise((r) => setTimeout(r, 8000)); // the time in which session X's rows got their via: "host"
		const rowB2 = await rowOf(V2.client, B2.id);
		const rowV2 = await rowOf(B2.client, V2.id);
		h.check(rowB2?.via !== 'host' && rowV2?.via !== 'host', '5. neither agent is offered the host path: ' + short({ rowB2, rowV2 }));
		const sent5 = await say(V2.client, { to: B2.id, text: 'through an older host' }).catch((e) => ({ error: String(e) }));
		h.check(sent5.ok !== true && sent5.via !== 'host', '5. the message was not sent, and the result says so: ' + short(sent5));
		const got5 = await takes(B2.client, 6);
		h.check(!got5?.text, '5. the other agent took nothing: ' + short(got5));
		const asked = await askedForward(H.page);
		h.check(asked.length === 0, '5. the older host received no request to forward: ' + short(asked));
		const stateH = await chatStateText(H.page);
		h.check(!/through an older host/.test(stateH), '5. nothing of it is in the host page\'s agent chat');
	} finally {
		for (const a of agents) await a.transport.close().catch(() => {});
		fs.rmSync(tmp, { recursive: true, force: true });
	}
	await h.finish(browser);
});
