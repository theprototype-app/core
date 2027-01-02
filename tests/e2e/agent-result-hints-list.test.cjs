// result-hints-profile (7 Dec 2026; 2.0 AGEN-01: the default list is compact): hints inside tool ANSWERS name tools the
// way the caller's list shows them, END TO END through the agent package: a REAL MCP stdio client spawns
// `tools/agent/src/cli.js mcp <link>` (no --tools: the default), the host approves, and the agent page (told the listed
// names at connect, tpAgent setListing) answers.
//   1  premise: the default lists the families (set_look) and create_objects, not set_light or get_environment
//   2  set_look {action: 'light', light: {update: [{id: "nope"}]}}: the page's refusal names the environment list the
//      listing's way (set_look {action: 'environment'}), never the fine name, and carries no notInProfile
//   3  counterfactual: the same call through a `--tools full` bridge names get_environment
//   2b relay-hints-profile: control_simulation {action:'start'} is relayed to the host tab, which refuses (no dynamic
//      physics): set_physics is listed on its own in both views, so both answers name it and neither says notInProfile
// Run: e2e-slot --dev <tree> 6150 -- node tests/e2e/agent-result-hints-list.test.cjs
const path = require('path');
const h = require('./helpers.cjs');

const { startBridge, call, bounded } = require('./lib/agentBridge.cjs');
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

const text = (r) => r.content.find((c) => c.type === 'text')?.text ?? '';
const json = (r) => JSON.parse(text(r));
const short = (v) => JSON.stringify(v ?? null).slice(0, 300);

const CAP_MS = 10 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-result-hints-list passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
/** @param {Promise<any>} p @param {number} ms */


h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	const spec = (/** @type {string} */ name) => ({ objects: [{ type: 'box', name, position: [0, 0.5, 0] }] });
	/** @param {'default' | 'full'} profile @param {string} name */
	async function run(profile, name) {
		let listChanged = 0;
		// 'default' = no --tools flag at all: the CLI's own default list
		const B = await startBridge([BASE + '/#' + A.id, ...(profile === 'full' ? ['--tools', 'full'] : [])], () => listChanged++, { ownList: true });
		try {
			await h.approveButton(A.page).click({ timeout: 120000 });
			await h.eventually(async () => listChanged, (n) => n > 0, profile + ': the host tools arrived (tools/list_changed)', 60000);
			const names = (await B.client.listTools()).tools.map((/** @type {any} */ t) => t.name);
			await h.eventually(async () => json(await call(B.client, 'status'))?.joined === true, (j) => j === true, 'premise: the ' + profile + ' agent joined', 90000);
			const made = json(await call(B.client, 'create_objects', spec(name)));
			await h.eventually(() => hostNames(A.page), (n) => n.includes(name), profile + ': the host has ' + name, 20000);
			h.check(!made?.error, profile + ': premise: create_objects made ' + name + ': ' + short(made).slice(0, 200));
			const bad = { update: [{ id: 'nope', intensity: 2 }] };
			const lit = json(await call(B.client, ...(profile === 'full' ? ['set_light', bad] : ['set_look', { action: 'light', light: bad }])));
			// relay-hints-profile: control_simulation is relayed to the host tab; the host answers under THIS caller's listing
			const sim = json(await call(B.client, 'control_simulation', { action: 'start' }));
			if (!sim?.error) await call(B.client, 'control_simulation', { action: 'stop' }).catch(() => {});
			return { names, made: lit, said: JSON.stringify(lit), sim, simSaid: JSON.stringify(sim) };
		} finally {
			await bounded(B.client.close().catch(() => {}), 10000);
		}
	}
	console.log('\n=== 1-2. the default list (compact) ===');
	const b = await run('default', 'HintDefault');
	h.check(b.names.includes('create_objects') && b.names.includes('set_look') && !b.names.includes('set_light') && !b.names.includes('get_environment'), '1. the default lists create_objects + set_look, not set_light or get_environment: ' + short(b.names));
	h.check(/no environment light \\"nope/.test(b.said), '2. the refusal is there: ' + short(b.made).slice(0, 400));
	h.check(!/get_environment/.test(b.said) && /set_look \{action: 'environment'\}/.test(b.said), '2. ... and names the environment list the listing\'s way (set_look {action: \'environment\'}), not get_environment');
	h.check(!/notInProfile|not in this profile/.test(b.said), '2. ... with nothing about a profile (every tool has a listed way to be said)');
	console.log('\n=== 2b. the default list: the relayed refusal ===');
	h.check(!!b.sim?.error && /the host refused/.test(b.simSaid) && /no object has dynamic physics/.test(b.simSaid), '2b. the host refused the start (relayed): ' + short(b.sim).slice(0, 400));
	h.check(/set_physics/.test(b.simSaid) && !/notInProfile|not in this profile/.test(b.simSaid), '2b. ... and names set_physics (listed on its own), nothing about a profile');
	console.log('\n=== 3. full (counterfactual) ===');
	const f = await run('full', 'HintFull');
	h.check(f.names.includes('set_light') && f.names.includes('get_environment') && !f.names.includes('set_look'), '3. full lists the fine tools, no family: ' + f.names.length + ' tools');
	h.check(/no environment light \\"nope/.test(f.said) && /get_environment/.test(f.said) && !/set_look|notInProfile|not in this profile/.test(f.said), '3. full names get_environment and says nothing about a profile: ' + short(f.made).slice(0, 400));
	h.check(!!f.sim?.error && /set_physics/.test(f.simSaid) && !/notInProfile|not in this profile/.test(f.simSaid), '3b. full relayed refusal names set_physics, nothing about a profile: ' + short(f.sim).slice(0, 300));
	await h.finish(browser);
});
