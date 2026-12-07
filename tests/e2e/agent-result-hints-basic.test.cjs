// result-hints-profile (7 Dec 2026): hints inside tool ANSWERS name only tools the caller's profile lists, END TO END
// through the agent package: a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link> --tools basic`, the host
// approves, and the agent page (told the listed names at connect, tpAgent 1.22.0 setListing) answers.
//   1  premise: basic lists create_objects, not set_physics / control_simulation
//   2  control_simulation {action: start} (hidden, still runs) with only a static box: the refusal says "a tool that is
//      not in this profile" where it named set_physics, and the answer carries notInProfile once
//   3  counterfactual: the same call through a FULL bridge names set_physics and has no notInProfile
// Run: e2e-slot --dev <tree> 6150 -- node tests/e2e/agent-result-hints-basic.test.cjs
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
	console.error('SCRIPT FAILED: agent-result-hints-basic passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
/** @param {Promise<any>} p @param {number} ms */
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);


h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const spec = (/** @type {string} */ name) => ({ objects: [{ type: 'box', name, position: [0, 0.5, 0], }] });
	/** @param {string} profile @param {string} name */
	async function run(profile, name) {
		let listChanged = 0;
		const B = await startBridge([BASE + '/#' + A.id, '--tools', profile], () => listChanged++);
		try {
			await h.approveButton(A.page).click({ timeout: 120000 });
			await h.eventually(async () => listChanged, (n) => n > 0, profile + ': the host tools arrived (tools/list_changed)', 60000);
			const names = (await B.client.listTools()).tools.map((/** @type {any} */ t) => t.name);
			await h.eventually(async () => json(await call(B.client, 'status'))?.joined === true, (j) => j === true, 'premise: the ' + profile + ' agent joined', 90000);
			const made = json(await call(B.client, 'create_objects', spec(name)));
			await h.eventually(() => hostNames(A.page), (n) => n.includes(name), profile + ': the host has ' + name, 20000);
			// a hidden tool still runs in basic: control_simulation with only static objects refuses and names set_physics
			const sim = json(await call(B.client, 'control_simulation', { action: 'start' }));
			return { names, made: sim, said: JSON.stringify(sim) };
		} finally {
			await bounded(B.client.close().catch(() => {}), 10000);
		}
	}
	console.log('\n=== 1-2. basic ===');
	const b = await run('basic', 'HintBasic');
	h.check(b.names.includes('create_objects') && !b.names.includes('set_physics') && !b.names.includes('control_simulation'), '1. basic lists create_objects, not set_physics / control_simulation: ' + short(b.names));
	h.check(/simulation did not start/.test(b.said), '2. the refusal is there: ' + short(b.made).slice(0, 400));
	h.check(!/set_physics/.test(b.said) && /a tool that is not in this profile/.test(b.said), '2. … and names no unlisted tool (set_physics said as not in this profile)');
	h.check(/--tools full/.test(String(b.made?.notInProfile)) && (b.said.match(/notInProfile/g) ?? []).length === 1, '2. … the answer carries notInProfile once: ' + short(b.made?.notInProfile));
	console.log('\n=== 3. full (counterfactual) ===');
	const f = await run('full', 'HintFull');
	h.check(/simulation did not start/.test(f.said) && /set_physics/.test(f.said) && !/notInProfile|not in this profile/.test(f.said), '3. full names set_physics and says nothing about a profile: ' + short(f.made).slice(0, 400));
	await h.finish(browser);
});
