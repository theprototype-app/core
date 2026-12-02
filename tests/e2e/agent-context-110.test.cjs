// Roadmap 110 (110-agent-context) — the person's selection and newest ping for the LOCAL agent (the agent package
// over MCP): status().peers[i].selection / lastPing, so "these five" and "that wall" resolve in one try.
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');
const outDir = path.join(root, 'test-results/agent-context-110');
fs.mkdirSync(outDir, { recursive: true });
let bridgeSeq = 0;

async function startBridge(args, onChanged) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const { ToolListChangedNotificationSchema } = await sdk('types.js');
	const transport = new StdioClientTransport({
		command: process.execPath,
		args: [path.join(agentDir, 'src/cli.js'), 'mcp', ...args, '--verbose'],
		env: { ...process.env },
		stderr: 'pipe'
	});
	const logFile = path.join(outDir, 'bridge-' + ++bridgeSeq + '.log');
	transport.stderr?.on('data', (d) => fs.appendFileSync(logFile, d));
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	client.setNotificationHandler(ToolListChangedNotificationSchema, () => onChanged && onChanged());
	await client.connect(transport);
	return { client, transport };
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);
/** the page's status sits under `session` in the MCP status answer @param {any} s */
const peersOf = (s) => s?.session?.peers ?? s?.peers ?? [];
const short = (v) => JSON.stringify(v ?? null).slice(0, 260);
const near = (a, b, eps = 0.01) => Array.isArray(a) && a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < eps);
const b64 = (s) => Buffer.from(s).toString('base64');

const CAP_MS = 25 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-context-110 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

/** join a bridge to `page`'s session and wait until it is in @param {any} A */
async function joinBridge(A) {
	let changed = 0;
	const id = await A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.peers.subscribe((p) => r(p?.peer?.id))()));
	const B = await startBridge([BASE + '/#' + id], () => changed++);
	await h.approveButton(A.page).click({ timeout: 120000 });
	await h.eventually(async () => changed, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
	let st = null;
	for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
		st = json(await call(B.client, 'status'));
		if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
	}
	if (st?.joined !== true) throw new Error('the agent never joined: ' + short(st));
	return B;
}
async function closeBridge(B) {
	await bounded(B.client.close().catch(() => {}), 10000);
	try {
		if (B.transport.pid) process.kill(B.transport.pid);
	} catch {}
}


/** the host's colour of one object (hex) @param {any} page @param {string} uuid */
const colourOn = (page, uuid) =>
	page.evaluate((u) => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		const m = Array.isArray(o?.material) ? o.material[0] : o?.material;
		return m?.color?.getHexString?.() ?? null;
	}, uuid);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const me = await A.page.evaluate(() => new Promise((r) => window.__tp.test.v1.peers.subscribe((p) => r(p?.peer?.id))()));
	let B = await joinBridge(A);
	try {
		console.log('\n=== 1. the scene: seven lamps and a wall (built by the agent) ===');
		const objects = [];
		for (let i = 0; i < 7; i++) objects.push({ kind: 'primitive', primitive: 'Box', params: [0.4, 0.4, 0.4], name: 'Lamp ' + (i + 1), position: [i - 3, 0.2, 2], color: '#cccccc' });
		objects.push({ kind: 'primitive', primitive: 'Box', params: [6, 2, 0.2], name: 'Wall', position: [0, 1, -2], color: '#cccccc' });
		const made = json(await call(B.client, 'create_objects', { objects }));
		const ids = (made.created ?? []).map((c) => c.uuid);
		h.check(ids.length === 8, '1. premise: eight objects made: ' + ids.length);
		const lamps = ids.slice(0, 7);
		const wall = ids[7];
		await h.eventually(() => colourOn(A.page, wall), (c) => c === 'cccccc', '1. premise: the host has the wall', 20000);

		console.log('\n=== 2. nothing selected, no ping: the fields say so ===');
		let st = json(await call(B.client, 'status'));
		let row = peersOf(st).find((p) => p.id === me);
		h.check(!!row && Array.isArray(row.selection) && row.selection.length === 0, '2. the person is in status().peers with an empty selection: ' + short(row));
		h.check(row && !('lastPing' in row), '2. no ping yet, no lastPing: ' + short(row));

		console.log('\n=== 3. the person selects five lamps and pings the wall ===');
		const five = [lamps[1], lamps[2], lamps[4], lamps[5], lamps[6]];
		// the object list's own selection path (it sends the lock set the session sees)
		await A.page.evaluate((u) => window.__tp.test.v1.objectActions.applySelectionSet(u), five);
		await A.page.evaluate((w) => window.__tp.test.v1.ping.sendPing([0.5, 1.2, -1.9], w), wall);

		console.log('\n=== 4. the scout request: "make these five red and that wall blue" (one status, one edit) ===');
		// the agent reads the context ONCE (the request is spoken after the selection and the ping)
		await h.eventually(
			async () => json(await call(B.client, 'status')),
			(s) => {
				const r = peersOf(s).find((p) => p.id === me);
				return r?.selection?.length === 5 && !!r?.lastPing;
			},
			'4. status shows the five and the ping',
			20000
		);
		st = json(await call(B.client, 'status'));
		row = peersOf(st).find((p) => p.id === me);
		const sel = (row?.selection ?? []).map((s) => s.uuid);
		h.check(sel.length === 5 && five.every((u) => sel.includes(u)), '4. selection = exactly the five lamps: ' + short(row?.selection));
		h.check((row?.selection ?? []).every((s) => /^Lamp /.test(s.name)), '4. each selected object comes named');
		h.check(row?.lastPing?.object?.uuid === wall && row?.lastPing?.object?.name === 'Wall', '4. lastPing names the wall it landed on: ' + short(row?.lastPing));
		h.check(Array.isArray(row?.lastPing?.position) && row.lastPing.position.length === 3 && Number.isFinite(row.lastPing.at), '4. lastPing carries where and when');
		// the ONE edit the request needs. Today the person's selection IS their lock ("Lock while selected", the
		// default), so an agent peer's edit of what they hold is skipped, naming them (lock policy, not this row).
		// The orchestrator's ruling decides whether a holder's lock admits the agent; until then this pins the skip.
		const edit = json(await call(B.client, 'update_objects', { updates: [...sel.map((uuid) => ({ uuid, color: '#ff0000' })), { uuid: row?.lastPing?.object?.uuid ?? wall, color: '#0000ff' }] }));
		const skipped = (edit.updated ?? []).filter((u) => /locked by/.test(String(u.skipped ?? '')));
		h.check(skipped.length === 5 && skipped.every((u) => five.includes(u.uuid)), '4. one update_objects call: the five held lamps are skipped as locked by the person (today\'s lock rule): ' + skipped.length);
		h.check(skipped.every((u) => u.skipped.includes(me.slice(0, 5)) || u.skipped.includes(me)), '4. each skip names the person who holds it');
		await h.eventually(() => colourOn(A.page, wall), (c) => c === '0000ff', '4. the wall (not held) turns blue on the host in the same call', 20000);
		const others = await Promise.all([lamps[0], lamps[3]].map((u) => colourOn(A.page, u)));
		h.check(others.every((c) => c === 'cccccc'), '4. the two lamps not selected stay as they were: ' + short(others));

		console.log('\n=== 4b. the person lets go: the uuids the agent read now take the edit ===');
		await A.page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
		await h.eventually(async () => peersOf(json(await call(B.client, 'status'))).find((p) => p.id === me)?.selection?.length ?? -1, (n) => n === 0, '4b. status shows the selection let go', 20000);
		const again = json(await call(B.client, 'update_objects', { updates: sel.map((uuid) => ({ uuid, color: '#ff0000' })) }));
		h.check(!(again.updated ?? []).some((u) => u.skipped), '4b. the same five uuids take the edit once let go: ' + short(again));
		await h.eventually(async () => Promise.all(five.map((u) => colourOn(A.page, u))), (c) => c.every((x) => x === 'ff0000'), '4b. the host sees the five lamps red', 20000);

		console.log('\n=== 5. the listed status text names the fields ===');
		const listed = (await B.client.listTools()).tools.find((t) => t.name === 'status');
		h.check(/selection/.test(listed?.description ?? '') && /lastPing/.test(listed?.description ?? ''), '5. the agent package\'s status description names selection and lastPing');
	} finally {
		await closeBridge(B);
	}
	await A.ctx.close();
	await h.finish(browser);
});
