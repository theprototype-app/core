// LIB-01, the AI line: the connected AI writes a node({...}) module in the `code` of create_flow_nodes /
// update_flow_nodes (no new tool name), through the agent package (`tools/agent/src/cli.js mcp <link>`);
// every result is read back on the HOST page.
//   1  create: a number wired into a module's socket ID, its output wired on by id; the host computes it
//   2  update: the socket's KEY is renamed, its id kept: the wire stays and the new code runs
//   3  update: params by name
//   4  update: a module that cannot be read is refused with the reason; the node keeps its code
//   5  update: a socket whose ID goes away loses its wire, and the answer says so
// Run: e2e-slot --remote-only --dev <tree> <port> -- node tests/e2e/agent-node-module.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 220);
const MOD = (key, gain, id = 'a') =>
	`export default node({\n\tinputs: { ${key}: { id: "${id}", type: "number", value: 1 } },\n\toutputs: { out: { id: "out", type: "number" } },\n\tparams: { gain: ${gain} },\n\teval(inputs, params) {\n\t\treturn { out: inputs.${key} * params.gain };\n\t}\n});\n`;
const value = (page, id) =>
	page.evaluate((id) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const r = v[id];
		return r && typeof r === 'object' && r.__handles ? r.__default : r;
	}, id);
const graph = (page) =>
	page.evaluate(() => {
		let g;
		window.__tp.test.v1.flowGraphs.subscribe((x) => (g = x))();
		return { nodes: g.scene.nodes.map((n) => ({ id: n.id, type: n.type, code: n.data.code, params: n.data.params })), edges: g.scene.edges.map((e) => ({ s: e.source, t: e.target, th: e.targetHandle ?? null, sh: e.sourceHandle ?? null })) };
	});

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
		h.check(st?.joined && !st.loading, 'the agent joined the session');

		console.log('\n=== 1. create_flow_nodes takes a node({...}) module in `code` ===');
		const made = json(await call(B.client, 'create_flow_nodes', {
			graph: 'scene',
			nodes: [
				{ ref: 'n', type: 'number', data: { value: 5 } },
				{ ref: 'm', type: 'script', data: { code: MOD('speed', 2) } },
				{ ref: 'k', type: 'math', data: { op: 'add' } }
			],
			edges: [{ from: 'n', to: 'm', toHandle: 'a' }, { from: 'm', to: 'k', fromHandle: 'out', toHandle: 'a' }]
		}));
		h.check(!made.error && !made.partial && made.created?.length === 3 && made.edges === 2, '1. three nodes and two wires created: ' + short(made));
		const id = Object.fromEntries((made.created ?? []).map((c) => [c.ref, c.id]));
		await h.eventually(() => value(A.page, id.m), (v) => v === 10, '1. the host runs the module: 5 * 2 = 10 (the wire is on socket id a, the code reads inputs.speed)', 30000);
		await h.eventually(() => value(A.page, id.k), (v) => v === 10, '1. the consumer reads 10 through the out handle');

		console.log('\n=== 2. a rename keeps the wire ===');
		const renamed = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', updates: [{ id: id.m, data: { code: MOD('pace', 3) } }] }));
		h.check(!renamed.error && !renamed.partial, '2. the update is accepted: ' + short(renamed));
		await h.eventually(() => value(A.page, id.m), (v) => v === 15, '2. the new code runs with the SAME wire: inputs.pace = 5, 5 * 3 = 15', 20000);
		const g2 = await graph(A.page);
		h.check(g2.edges.length === 2 && g2.edges.some((e) => e.t === id.m && e.th === 'a'), '2. both wires are still there, the input wire still on id a');

		console.log('\n=== 3. params by name ===');
		const tuned = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', updates: [{ id: id.m, data: { params: { gain: 4 } } }] }));
		h.check(!tuned.error && !tuned.partial, '3. params accepted: ' + short(tuned));
		await h.eventually(() => value(A.page, id.m), (v) => v === 20, '3. the node runs with gain 4: 20', 20000);

		console.log('\n=== 4. a module that cannot be read is refused ===');
		const bad = MOD('pace', 3).replace('outputs: { out: { id: "out"', 'outputs: { out: { id: "out", type: "number" }, twin: { id: "out"');
		const refused = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', updates: [{ id: id.m, data: { code: bad } }] }));
		h.check(/used twice/.test(short(refused)), '4. the answer names the problem (socket id used twice): ' + short(refused));
		h.check((await graph(A.page)).nodes.find((n) => n.id === id.m)?.code === MOD('pace', 3), '4. the node keeps its code');
		h.check((await value(A.page, id.m)) === 20, '4. and still reads 20');

		console.log('\n=== 5. a socket id that goes away loses its wire ===');
		const cut = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', updates: [{ id: id.m, data: { code: MOD('pace', 3, 'z') } }] }));
		h.check(/1 wire removed/.test(short(cut)), '5. the answer says one wire was removed: ' + short(cut));
		await h.eventually(() => graph(A.page), (g) => g.edges.length === 1 && g.edges[0].s === id.m, '5. the host has one wire left (the output)');
		await h.eventually(() => value(A.page, id.m), (v) => v === 4, '5. the unwired input falls back to its default: 1 * 4 = 4', 20000);
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	h.check(h.pageErrors(A).length === 0, 'no page errors on the host: ' + h.pageErrors(A).slice(0, 2).join(' | '));
	await bounded(h.finish(browser), 30000);
});
