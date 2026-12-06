// local-tool-compact (Q22/Q23): the agent bridge's `--tools compact` profile, END TO END through the agent package: a REAL
// MCP stdio client spawns `tools/agent/src/cli.js mcp <link> --tools compact`, the host approves, and each answer is checked
// against what the HOST page (a second peer) holds.
//   1  the listing: the connector's families (create_shape, set_look), no fine family member, list_scene without defaults
//   2  list_scene answers as before
//   3  create_shape {action: loft, loft: {…, smooth}}: the fine create_loft runs, the host has the pipe, no deprecation
//   4  smooth in its OLD place (path.smooth) still works, and the answer says where it goes now (not the listing)
//   5  both places, different values: the top level wins and the note says so
//   6  an unknown action is refused with the help call and makes nothing (counterfactual for 3)
//   7  what_can_you_do {tool: create_shape, action: loft} answers the full fields through the compact list
// Run: e2e-slot --dev <tree> 6150 -- node tests/e2e/agent-tools-compact.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

/** names of the objects the HOST holds @param {any} page */
const hostNames = (page) =>
	page.evaluate(() => {
		/** @type {any} */ let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		/** @type {string[]} */ const out = [];
		g?.traverse((/** @type {any} */ o) => o !== g && o.name && out.push(o.name));
		return out;
	});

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
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 150000 });
const text = (r) => r.content.find((c) => c.type === 'text')?.text ?? '';
const json = (r) => JSON.parse(text(r));
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);

const CAP_MS = 10 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-tools-compact passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
/** @param {Promise<any>} p @param {number} ms */
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id, '--tools', 'compact'], () => listChanged++);
	const ask = async (/** @type {string} */ name, /** @type {any} */ args) => json(await call(B.client, name, args));
	const sweep = (/** @type {any} */ extra) => ({ action: 'loft', loft: { mode: 'sweep', profile: { shape: 'circle', radius: 0.05 }, ...extra } });
	const PTS = [[-1, 0.5, 2], [0, 1, 2], [1, 0.5, 2]];
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);

		console.log('\n=== 1. the listing ===');
		const tools = (await B.client.listTools()).tools;
		const names = tools.map((t) => t.name);
		h.check(names.includes('create_shape') && names.includes('set_look') && names.includes('list_scene'), '1. compact lists the families: ' + short(names.slice(0, 20)));
		h.check(!names.includes('create_loft') && !names.includes('set_material'), '1. … and no fine family member (create_loft, set_material)');
		h.check(names.length < 60, '1. … about the connector\'s count (' + names.length + ' tools, the full list is 130+)');
		const ls = tools.find((t) => t.name === 'list_scene');
		h.check(!!ls && !/default/i.test(JSON.stringify(ls.inputSchema)), '1. list_scene lists no default value');
		const bytes = Buffer.byteLength(JSON.stringify(tools));
		console.log('listing: ' + names.length + ' tools, ' + bytes + ' bytes');

		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		h.check(Array.isArray(st?.tools) && st.tools.includes('create_shape') && !st.tools.includes('create_loft'), '1. status.tools names the families too');

		console.log('\n=== 2. list_scene ===');
		const first = await ask('list_scene', {});
		h.check(Array.isArray(first.objects), '2. list_scene answers objects: ' + short({ n: first.objects?.length }));

		console.log('\n=== 3. a family call runs the fine tool ===');
		const made = await ask('create_shape', sweep({ path: { points: PTS }, smooth: true, name: 'CompactPipe' }));
		h.check(made.ok === true && made.mode === 'sweep' && made.params?.smooth === true && !made.deprecated, '3. create_shape {action: loft} made a smooth sweep, no deprecation: ' + short(made));
		await h.eventually(() => hostNames(A.page), (n) => n.includes('CompactPipe'), '3. … the host has CompactPipe', 20000);

		console.log('\n=== 4. the old place still works ===');
		const old = await ask('create_shape', sweep({ path: { points: PTS, smooth: false }, name: 'OldSmooth' }));
		h.check(old.ok === true && old.params?.smooth === false, '4. path.smooth: false still applies: ' + short(old.params));
		h.check(/path\.smooth: write smooth at the top level/.test(String(old.deprecated)), '4. … and the answer says where it goes now: ' + short(old.deprecated));

		console.log('\n=== 5. both places ===');
		const both = await ask('create_shape', sweep({ path: { points: PTS, smooth: false }, smooth: true, name: 'BothSmooth' }));
		h.check(both.ok === true && both.params?.smooth === true && /used the top level's true/.test(String(both.deprecated)), '5. the top level wins and the note says so: ' + short({ smooth: both.params?.smooth, deprecated: both.deprecated }));

		console.log('\n=== 6. an unknown action (counterfactual) ===');
		const before = (await hostNames(A.page)).length;
		const bad = await call(B.client, 'create_shape', { action: 'nope', nope: {} });
		h.check(bad.isError === true && /create_shape needs an action: one of .*what_can_you_do/.test(text(bad)), '6. refused with the help call: ' + short(text(bad)));
		await new Promise((r) => setTimeout(r, 1500));
		h.check((await hostNames(A.page)).length === before, '6. … and the host has nothing new');

		console.log('\n=== 7. the full text, one call away ===');
		const help = await ask('what_can_you_do', { tool: 'create_shape', action: 'loft' });
		h.check(JSON.stringify(help).includes('profile') && JSON.stringify(help).includes('sections'), '7. what_can_you_do {create_shape, loft} answers the loft fields: ' + short(help).slice(0, 200));
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	// 194-int (check:e2e-exit): end with h.finish, which closes the browser and exits 1 on a failed check
	await h.finish(browser);
});
