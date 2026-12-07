// agent-tool-gaps END TO END THROUGH THE AGENT PACKAGE: a REAL MCP stdio client spawns `tools/agent/src/cli.js mcp <link>`,
// the host approves, and the two holes the tool-map tier 2 sequences found answer with the fix (toolmap-sequences, 7 Dec):
//   1  update_objects with physics fields (nested `physics`, dotted `physics.mass`, bare `mass`) used to answer ok:true and
//      change nothing: each is refused by name, pointing at set_physics; the body keeps its mass; a move in the same row
//      still applies; set {"physics.mass"} (the path the refusal names) does change it
//   2  create_flow_nodes: a trigger wired from the scene graph into a behaviour made ON an object names the object's graph
//      and the fix; the object's NAME given as the graph answers its uuid; the named fix (same text, that graph) wires it
// Run: e2e-slot --dev <tree> 7262 -- node tests/e2e/agent-tool-gaps.test.cjs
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
const short = (v) => JSON.stringify(v ?? null).slice(0, 400);

const CAP_MS = 8 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: agent-tool-gaps passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();
const bounded = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms).unref())]);
const near = (a, b, eps = 0.002) => typeof a === 'number' && Math.abs(a - b) <= eps;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let listChanged = 0;
	const B = await startBridge([BASE + '/#' + A.id], () => listChanged++);
	const ask = async (name, args) => json(await call(B.client, name, args));
	/** the host's own reading of an object @param {string} u */
	const onHost = (u) =>
		A.page.evaluate((id) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			const o = g?.getObjectByProperty('uuid', id);
			return o ? { mass: o.userData?.physics?.mass ?? null, mode: o.userData?.physics?.mode ?? null, x: o.position.x } : null;
		}, u);
	/** the row's errors, flat @param {any} r */
	const rowErrors = (r) => (r?.updated ?? []).flatMap((x) => x.errors ?? (x.error ? [x.error] : [])).join(' | ');
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');

		console.log('\n=== 1. update_objects refuses physics fields by name ===');
		const made = await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'CrateATG', position: [2, 0.5, 0] }] });
		const crate = made.created?.[0]?.uuid;
		h.check(!!crate, 'premise: a crate to tune: ' + short(made));
		const sp = await ask('set_physics', { updates: [{ uuid: crate, mode: 'dynamic', mass: 5 }] });
		await h.eventually(() => onHost(crate), (o) => !!o && o.mass === 5 && o.mode === 'dynamic', 'premise: set_physics made it a 5 kg dynamic body: ' + short(sp), 20000);

		const nested = await ask('update_objects', { updates: [{ uuid: crate, physics: { mass: 2 } }] });
		h.check(nested.updated?.[0]?.ok === false && /^physics: not applied.*set_physics/.test(rowErrors(nested)), '1. nested physics: {mass} is refused by name, pointing at set_physics: ' + short(nested));
		const dotted = await ask('update_objects', { updates: [{ uuid: crate, 'physics.mass': 3 }] });
		h.check(dotted.updated?.[0]?.ok === false && /^physics\.mass: not applied/.test(rowErrors(dotted)), '1. dotted "physics.mass" is refused by name: ' + short(dotted));
		const mixed = await ask('update_objects', { updates: [{ uuid: crate, mass: 4, restitution: 0, position: [3, 0.5, 0] }] });
		h.check(mixed.updated?.[0]?.ok === false && /^mass, restitution: not applied/.test(rowErrors(mixed)), '1. bare mass / restitution are refused by name: ' + short(mixed));
		await h.eventually(() => onHost(crate), (o) => !!o && near(o.x, 3), '1. ... while the move in the same row applied', 20000);
		await new Promise((r) => setTimeout(r, 1000));
		const still = await onHost(crate);
		h.check(still?.mass === 5 && still?.mode === 'dynamic', '1. the host body kept its 5 kg (nothing was half-applied): ' + short(still));
		const viaSet = await ask('update_objects', { updates: [{ uuid: crate, set: { 'physics.mass': 2 } }] });
		await h.eventually(() => onHost(crate), (o) => !!o && o.mass === 2, '1. set {"physics.mass": 2}, the path the refusal names, does change it: ' + short(viaSet), 20000);

		console.log('\n=== 2. create_flow_nodes names the graph and the fix ===');
		const btn = (await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 0.5, 1], name: 'ButtonATG', position: [-2, 0.25, 0] }] })).created?.[0]?.uuid;
		h.check(!!btn, 'premise: a button');
		const src = "export default behaviour({ name: 'counter-atg', state: {hits: 0}, inputs: ['hit'], outputs: ['hits'], on: { hit() { this.state.hits++; this.emit('hits', this.state.hits); } } });";
		const beh = await ask('create_behaviour', { name: 'counter-atg', target: btn, source: src });
		const bid = beh.created?.[0]?.id;
		h.check(!!bid, 'premise: a behaviour on the button: ' + short(beh));
		const text = 'e = onenter {who: "player"}\ne -> ' + bid + '.hit';

		const cross = await ask('create_flow_nodes', { graph: 'scene', text });
		const crossText = JSON.stringify(cross);
		h.check(crossText.includes('is in the flow of \\"ButtonATG\\" (graph \\"' + btn + '\\")') && crossText.includes('Put the trigger in graph \\"' + btn + '\\"') && crossText.includes('or the behaviour on the object'), '2. a cross-graph edge names the button\'s graph and the fix: ' + short(cross.errors ?? cross));
		h.check(crossText.includes('touch-behaviour'), '2. ... and points at the touch-behaviour recipe');
		const recipe = await ask('describe_node_types', { recipe: 'touch-behaviour' });
		h.check(Array.isArray(recipe.steps) && recipe.steps.some((s) => /onenter/.test(s) && /<behaviour>\.hit/.test(s)), '2. describe_node_types {recipe: "touch-behaviour"} answers the steps: ' + short(recipe.steps));

		const byName = await ask('create_flow_nodes', { graph: 'ButtonATG', text });
		h.check(typeof byName.error === 'string' && byName.error.includes('is the object\'s name: pass its uuid, graph: "' + btn + '"'), '2. the name given as the graph answers the uuid: ' + short(byName));

		const fixed = await ask('create_flow_nodes', { graph: btn, text });
		h.check(!fixed.error && (fixed.errors ?? []).length === 0, '2. the named fix (same text, the button\'s graph) is accepted: ' + short(fixed));
		const wired = () =>
			A.page.evaluate(
				async ([g, b]) => {
					const F = await import('/src/stores/flowStore.js');
					const graph = F.graphOf(g);
					return (graph?.edges ?? []).some((e) => e.target === b && (e.targetHandle ?? '') === 'hit');
				},
				[btn, bid]
			);
		await h.eventually(wired, (v) => v === true, '2. ... the host has On Enter wired into the behaviour\'s hit in the button\'s graph', 20000);
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
});
