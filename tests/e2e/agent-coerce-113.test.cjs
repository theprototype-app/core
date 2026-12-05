// 113 row 1 END TO END THROUGH THE AGENT PACKAGE: a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`, the
// host approves, and calls built the way a voice client builds them (numbers and switches as text) run as meant:
//   1  list_scene {brief: "true"} = the brief rows (uuid, name, type, parentUuid only), and coerced names it
//   2  create_objects with position ["0", "0.5", "-2"] makes the box where meant (the host has it there)
//   3  "yes" for a switch and "20px" for a number are refused before anything runs, naming the accepted form
//   4  wait_for_edit {path}: the CLI says a Library file is watched in the person's tab (the connector)
// Run: e2e-slot --dev <tree> 7252 -- node tests/e2e/agent-coerce-113.test.cjs
// Run: e2e-slot --dev <tree> 6150 -- node tests/e2e/agent-list-since.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');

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
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const CAP_MS = 8 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-coerce-113 passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);
const near = (a, b, eps = 0.002) => typeof a === 'number' && Math.abs(a - b) <= eps;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => listChanged++);
	const raw = (name, args) => call(B.client, name, args);
	const ask = async (name, args) => json(await raw(name, args));
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');

		console.log('\n=== 1. list_scene {brief: "true"} ===');
		const seed = await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Seed113', position: [3, 0.5, 0] }] });
		h.check(!!seed.created?.[0]?.uuid, 'premise: one box in the scene to list');
		const full = await ask('list_scene', {});
		const brief = await ask('list_scene', { brief: 'true' });
		const row = (brief.objects ?? [])[0];
		h.check(Array.isArray(brief.objects) && !!row && !('position' in row) && 'uuid' in row && (full.objects ?? [])[0] && 'position' in full.objects[0], '1. brief "true" answers the brief rows: ' + short(row));
		h.check((brief.coerced ?? []).join() === 'brief: "true" -> true', '1. … and says what it read: ' + short(brief.coerced));
		const off = await ask('list_scene', { brief: 'false' });
		h.check(off.objects?.[0] && 'position' in off.objects[0], '1. brief "false" is false (never a truthy string)');

		console.log('\n=== 2. numbers as text in a nested field ===');
		const made = await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Coerced113', position: ['0', '0.5', '-2'] }] });
		const uuid = made.created?.[0]?.uuid;
		h.check(!!uuid && (made.coerced ?? []).length === 3, '2. the box is made, three numbers read: ' + short(made.coerced ?? made));
		const onHost = () =>
			A.page.evaluate((u) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				return g?.getObjectByProperty('uuid', u)?.position?.toArray() ?? null;
			}, uuid);
		await h.eventually(onHost, (p) => !!p && near(p[1], 0.5) && near(p[2], -2), '2. … the host has it at [0, 0.5, -2]', 20000);

		console.log('\n=== 3. refused text names the form ===');
		const yes = await raw('list_scene', { brief: 'yes' });
		h.check(yes.isError === true && /args\.brief: expected boolean, got string "yes": write true or false/.test(json(yes).error ?? ''), '3. "yes" is refused, naming true or false: ' + short(json(yes)));
		const px = await raw('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Px113', position: ['20px', 0, 0] }] });
		h.check(px.isError === true && /expected number, got string "20px": write the number alone/.test(json(px).error ?? ''), '3. "20px" is refused, naming the number form: ' + short(json(px)));
		const none = (await ask('list_scene', {})).objects?.some((o) => o.name === 'Px113');
		h.check(!none, '3. … and nothing was made');

		console.log('\n=== 4. wait_for_edit {path} on the CLI ===');
		const wf = await raw('wait_for_edit', { path: 'Notes/agent-chat.md' });
		h.check(wf.isError === true && /person's own tab/.test(json(wf).error ?? ''), '4. the CLI says a Library file is watched in the person\'s tab: ' + short(json(wf)));
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
});
