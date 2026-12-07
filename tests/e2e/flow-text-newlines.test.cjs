// flow-text-newlines END TO END THROUGH THE AGENT PACKAGE (toolmap-recheck, 7 Dec): a REAL MCP stdio client spawns
// `tools/agent/src/cli.js mcp <link>`, the host approves, and:
//   1  create_flow_nodes with a ONE-LINE text holding the two characters \n between its lines (what small models send)
//      makes the nodes and the wire, says it read them as line breaks, keeps a \n inside a "string"; a text with real
//      line breaks AND a literal \n is refused naming it
//   2  the first tool list after the join holds create_behaviour (it raced the behaviours load), and it answers
//   3  edges [{from, to: "<uuid>.hit"}] across graphs gets #925's cross-graph text, and in the right graph it wires
//      into the handle "hit"
// Run: e2e-slot --dev <tree> 7262 -- node tests/e2e/flow-text-newlines.test.cjs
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
	console.error('SCRIPT FAILED: flow-text-newlines passed its ' + CAP_MS / 60000 + ' min cap');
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
	const BS_N = '\\n'; // the two characters backslash, n
	try {
		await h.approveButton(A.page).click({ timeout: 120000 });
		await h.eventually(async () => listChanged, (n) => n > 0, 'the host tools arrived (tools/list_changed)', 60000);
		// (2) the FIRST list a client reads once the host tools are in already has the behaviour tools
		const first = (await B.client.listTools()).tools.map((t) => t.name);
		h.check(first.includes('create_behaviour') && first.includes('edit_behaviour'), '2. the first host tool list holds create_behaviour + edit_behaviour (' + first.length + ' tools)');
		let st = null;
		for (let i = 0; i < 90 && !(st?.joined && !st.loading); i++) {
			st = json(await call(B.client, 'status'));
			if (!(st.joined && !st.loading)) await new Promise((r) => setTimeout(r, 1000));
		}
		h.check(st?.joined === true, 'premise: the agent joined');
		const gaps = (st?.missingTools ?? []).map((m) => m?.name);
		h.check(!gaps.includes('create_behaviour'), '2. status.missingTools does not name create_behaviour: ' + short(st?.missingTools));

		console.log('\n=== 1. a one-line graph text with literal \\n ===');
		const one = ['c1 = counter "Hits' + BS_N + 'Total" {}', 'd1 = delay "Later" {seconds: 1}', 'd1 -> c1.pulse'].join(BS_N);
		const r1 = await ask('create_flow_nodes', { graph: 'scene', text: one });
		h.check(!r1.error && (r1.created ?? []).length === 2, '1. the one-line text made its 2 nodes: ' + short(r1));
		h.check(/only the two characters \\n: read those 2 as line breaks/.test(r1.warning ?? ''), '1. ... and the answer says it read them as line breaks: ' + short(r1.warning));
		const ids = (r1.created ?? []).map((c) => c.id);
		const onHost = () =>
			A.page.evaluate(async (want) => {
				const F = await import('/src/stores/flowStore.js');
				const g = F.graphOf('scene');
				const nodes = (g?.nodes ?? []).filter((n) => want.includes(n.id));
				return { labels: nodes.map((n) => n.data?.label), edges: (g?.edges ?? []).filter((e) => want.includes(e.source) && want.includes(e.target)).length };
			}, ids);
		await h.eventually(onHost, (v) => v.labels.includes('Hits\nTotal') && v.edges === 1, '1. the host has both nodes, the \\n inside the "string" kept as a newline in the label, and the wire', 20000);
		const mixed = await ask('create_flow_nodes', { graph: 'scene', text: 'c2 = counter "A" {}\nd2 = delay {}' + BS_N + 'd2 -> c2.pulse' });
		h.check(typeof mixed.error === 'string' && /the two characters \\n outside a "string"/.test(mixed.error), '1. a text with real line breaks AND a literal \\n is not guessed at: the refusal names it: ' + short(mixed));

		console.log('\n=== 3. an edge to "<uuid>.hit" across graphs ===');
		const btn = (await ask('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 0.5, 1], name: 'ButtonFTN', position: [-2, 0.25, 0] }] })).created?.[0]?.uuid;
		h.check(!!btn, 'premise: a button');
		const src = "export default behaviour({ name: 'counter-ftn', state: {hits: 0}, inputs: ['hit'], outputs: ['hits'], on: { hit() { this.state.hits++; this.emit('hits', this.state.hits); } } });";
		const beh = await ask('create_behaviour', { name: 'counter-ftn', target: btn, source: src });
		const bid = beh.created?.[0]?.id;
		h.check(!!bid, '2. create_behaviour answers through the bridge (a behaviour on the button): ' + short(beh));
		const spec = { nodes: [{ ref: 'e', type: 'onenter', data: { who: 'player' } }], edges: [{ from: 'e', to: bid + '.hit' }] };
		const cross = await ask('create_flow_nodes', { graph: 'scene', ...spec });
		const crossText = JSON.stringify(cross);
		h.check(crossText.includes('Put the trigger in graph \\"' + btn + '\\"') && !crossText.includes('unknown node ref/id'), '3. edges [{to: "<uuid>.hit"}] from the scene graph gets the cross-graph text naming the button graph: ' + short(cross));
		const fixed = await ask('create_flow_nodes', { graph: btn, ...spec });
		h.check(!fixed.error && (fixed.errors ?? []).length === 0, '3. the same spec in the button graph is accepted: ' + short(fixed));
		const wired = () =>
			A.page.evaluate(
				async ([g, b]) => {
					const F = await import('/src/stores/flowStore.js');
					return (F.graphOf(g)?.edges ?? []).some((e) => e.target === b && (e.targetHandle ?? '') === 'hit');
				},
				[btn, bid]
			);
		await h.eventually(wired, (v) => v === true, '3. ... the host has On Enter wired into the behaviour\'s hit (the handle split off the id)', 20000);
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	await bounded(h.finish(browser), 30000);
});
