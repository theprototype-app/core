// 77 (video desk) END TO END through the agent package: a REAL MCP stdio client spawns
// `tools/agent/src/cli.js mcp <link>`, the host approves, and every result is read back on the HOST page.
// "AI can use it too" for the rebased video desk: the existing timeline tools take the new track kinds.
//   1  create_sequence with a CAPTION track (a cue with a speaker) and a TITLE track (lower third, fade in):
//      the host holds both kinds with their fields; a scrub inside the cue puts the subtitle on screen
//   2  list_sequences {sequence} reads them back in the tool's words
//   3  edit_sequence changes the cue's text and takes the title's transition off (null)
//   4  a video item naming no Library clip is refused with a reason (nothing written)
// Counterfactual: on 1.92.1 create_sequence refuses `kind: caption` ("track kind ...: camera, clip, audio, event or property").
// Run: e2e-slot --dev <tree> <port> -- node tests/e2e/agent-video-desk-77.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

const read = (page, expr) =>
	page.evaluate(
		(e) => new Promise((r) => e.split('.').reduce((o, k) => o[k], window.__tp?.test.v1).subscribe((v) => r(JSON.parse(JSON.stringify(v ?? null))))()),
		expr
	);
const seqsOnHost = async (page) => Object.values((await read(page, 'sequences.sequences')) ?? {});

async function startBridge(args, onChanged) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const { ToolListChangedNotificationSchema } = await sdk('types.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args, '--verbose'], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	client.setNotificationHandler(ToolListChangedNotificationSchema, () => onChanged && onChanged());
	await client.connect(transport);
	return { client, transport };
}
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);
// a hard cap: whatever hangs, the slot is freed
const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-video-desk-77 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
/** a promise that gives up after `ms` @param {Promise<any>} p @param {number} ms */
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => changed++);
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));

		console.log('\n=== 1. create_sequence with captions and a title ===');
		const made = json(await call(B.client, 'create_sequence', { name: 'Desk', duration: 6, tracks: [
			{ kind: 'caption', items: [{ t: 0.5, dur: 2, text: 'Hello there', speaker: 'Ana' }] },
			{ kind: 'title', items: [{ t: 0, dur: 3, text: 'Summer', sub: 'a short film', preset: 'lower', trans: { kind: 'fade', dur: 0.4 } }] }
		] }));
		const sid = made?.created?.id;
		h.check(!!sid && !made.error, '1. create_sequence takes caption and title tracks: ' + short(made));
		const onHost = await h.eventually(async () => (await seqsOnHost(A.page)).find((s) => s.id === sid), (s) => !!s, 'the sequence on the host', 15000).then(async () => (await seqsOnHost(A.page)).find((s) => s.id === sid));
		const cap = onHost?.tracks?.find((t) => t.kind === 'caption');
		const ttl = onHost?.tracks?.find((t) => t.kind === 'title');
		h.check(cap?.items?.[0]?.text === 'Hello there' && cap.items[0].speaker === 'Ana', '1. the host holds the caption cue with its speaker: ' + short(cap?.items));
		h.check(ttl?.items?.[0]?.preset === 'lower' && ttl.items[0].sub === 'a short film' && ttl.items[0].trans?.kind === 'fade', '1. ...and the lower third with its fade in: ' + short(ttl?.items));
		const sub = await A.page.evaluate(async (id) => {
			const s = window.__stores;
			s.sequencePlayer.scrubSequence(id, 1);
			await new Promise((r) => setTimeout(r, 300));
			let lines;
			s.captions.subtitleLines.subscribe((v) => (lines = v))();
			s.sequencePlayer.releaseScrub();
			return JSON.parse(JSON.stringify(lines ?? []));
		}, sid).catch((e) => ({ error: String(e) }));
		h.check(Array.isArray(sub) && sub.some((l) => l.text === 'Hello there' && l.speaker === 'Ana'), '1. a scrub inside the cue puts the subtitle on screen: ' + short(sub));

		console.log('\n=== 2. list_sequences reads them back ===');
		const full = json(await call(B.client, 'list_sequences', { sequence: sid }));
		const fc = full?.tracks?.find((t) => t.kind === 'caption');
		const ft = full?.tracks?.find((t) => t.kind === 'title');
		h.check(fc?.items?.[0]?.text === 'Hello there' && !fc.note && ft?.items?.[0]?.text === 'Summer' && ft.items[0].trans?.kind === 'fade', '2. list_sequences reads the cue and the title in words: ' + short(full?.tracks));

		console.log('\n=== 3. edit_sequence ===');
		const cueId = cap?.items?.[0]?.id;
		const ttlId = ttl?.items?.[0]?.id;
		const ed = json(await call(B.client, 'edit_sequence', { sequence: sid, change: [{ id: cueId, text: 'Hi' }, { id: ttlId, trans: null }] }));
		h.check(!ed.error, '3. edit_sequence answers: ' + short(ed));
		const after = await h.eventually(async () => (await seqsOnHost(A.page)).find((s) => s.id === sid), (s) => s?.tracks?.find((t) => t.kind === 'caption')?.items?.[0]?.text === 'Hi', 'the edit on the host', 15000).then(async () => (await seqsOnHost(A.page)).find((s) => s.id === sid));
		const ac = after?.tracks?.find((t) => t.kind === 'caption')?.items?.[0];
		const at = after?.tracks?.find((t) => t.kind === 'title')?.items?.[0];
		h.check(ac?.text === 'Hi' && ac.speaker === 'Ana', '3. the cue says the new text and keeps its speaker: ' + short(ac));
		h.check(!!at && at.trans === undefined && at.text === 'Summer', '3. the title comes in on a cut now (trans: null): ' + short(at));

		console.log('\n=== 4. a clip that is not in the Library ===');
		const before = JSON.stringify(await seqsOnHost(A.page));
		const bad = await call(B.client, 'edit_sequence', { sequence: sid, add: [{ kind: 'video', items: [{ t: 0, dur: 2, clip: 'no-such-clip.mp4' }] }] });
		const badText = bad.content?.map((c) => c.text).join(' ') ?? '';
		h.check(/no video or image/.test(badText), '4. a video item naming no Library clip is refused with a reason: ' + badText.slice(0, 200));
		h.check(JSON.stringify(await seqsOnHost(A.page)) === before, '4. ...and nothing was written');
	} finally {
		await bounded(B.client.close().catch(() => {}), 5000);
	}
	await bounded(h.finish(browser), 30000);
});
