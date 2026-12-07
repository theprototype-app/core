// result-hints-profile (7 Dec 2026): hints inside tool ANSWERS name only tools the caller's profile lists, END TO END
// through the agent package: a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link> --tools basic`, the host
// approves, and the agent page (told the listed names at connect, tpAgent 1.22.0 setListing) answers.
//   1  premise: basic lists create_objects + set_light, not get_environment
//   2  set_light {update: [{id: "nope"}]}: the page's refusal says "a tool that is not in this profile" where it named
//      get_environment, and the answer carries notInProfile once
//   3  counterfactual: the same call through a FULL bridge names get_environment and has no notInProfile
//   2b relay-hints-profile: control_simulation {action:'start'} is relayed to the host tab, which refuses (no dynamic
//      physics): basic's answer names no unlisted tool (set_physics) and carries notInProfile once; 3b full names it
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
	const spec = (/** @type {string} */ name) => ({ objects: [{ type: 'box', name, position: [0, 0.5, 0] }] });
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
			h.check(!made?.error, profile + ': premise: create_objects made ' + name + ': ' + short(made).slice(0, 200));
			const lit = json(await call(B.client, 'set_light', { update: [{ id: 'nope', intensity: 2 }] }));
			// relay-hints-profile: control_simulation is relayed to the host tab; the host answers under THIS caller's listing
			const sim = json(await call(B.client, 'control_simulation', { action: 'start' }));
			if (!sim?.error) await call(B.client, 'control_simulation', { action: 'stop' }).catch(() => {});
			return { names, made: lit, said: JSON.stringify(lit), sim, simSaid: JSON.stringify(sim) };
		} finally {
			await bounded(B.client.close().catch(() => {}), 10000);
		}
	}
	console.log('\n=== 1-2. basic ===');
	const b = await run('basic', 'HintBasic');
	h.check(b.names.includes('create_objects') && b.names.includes('set_light') && !b.names.includes('get_environment'), '1. basic lists create_objects + set_light, not get_environment: ' + short(b.names));
	h.check(/no environment light \\"nope/.test(b.said), '2. the refusal is there: ' + short(b.made).slice(0, 400));
	h.check(!/get_environment/.test(b.said) && /a tool that is not in this profile/.test(b.said), '2. ... and names no unlisted tool (get_environment said as not in this profile)');
	h.check(/--tools full/.test(String(b.made?.notInProfile)) && (b.said.match(/notInProfile/g) ?? []).length === 1, '2. … the answer carries notInProfile once: ' + short(b.made?.notInProfile));
	console.log('\n=== 2b. basic: the relayed refusal ===');
	h.check(!!b.sim?.error && /the host refused/.test(b.simSaid) && /no object has dynamic physics/.test(b.simSaid), '2b. the host refused the start (relayed): ' + short(b.sim).slice(0, 400));
	h.check(!/set_physics/.test(b.simSaid) && /a tool that is not in this profile/.test(b.simSaid), '2b. ... and names only listed tools (set_physics said as not in this profile)');
	h.check(/--tools full/.test(String(b.sim?.notInProfile)) && (b.simSaid.match(/notInProfile/g) ?? []).length === 1, '2b. ... with notInProfile once: ' + short(b.sim?.notInProfile));
	console.log('\n=== 3. full (counterfactual) ===');
	const f = await run('full', 'HintFull');
	h.check(/no environment light \\"nope/.test(f.said) && /get_environment/.test(f.said) && !/notInProfile|not in this profile/.test(f.said), '3. full names get_environment and says nothing about a profile: ' + short(f.made).slice(0, 400));
	h.check(!!f.sim?.error && /set_physics/.test(f.simSaid) && !/notInProfile|not in this profile/.test(f.simSaid), '3b. full relayed refusal names set_physics, nothing about a profile: ' + short(f.sim).slice(0, 300));
	await h.finish(browser);
});
