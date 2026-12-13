// LIB-03, the AI line: the connected AI finds a library node with describe_node_types { search },
// places it with create_flow_nodes by its library id, and moves a scene to a newer version with
// update_flow_nodes { library_update }: no new tool name, through the agent package
// (`tools/agent/src/cli.js mcp <link>`); every result is read back on the HOST page.
//   1  search finds the library node beside the built-in types, with its sockets and how to create it
//   2  create by library id: an instance (no code) wired by socket id; the scene embeds the module; it runs
//   3  an unknown library id and an unknown param are refused by name
//   4  a newer version in the app shows as "1.0.0 here, 1.1.0 available"; nothing changes on its own
//   5  library_update re-pins the node and runs the upgrade step (the param is renamed), one undo step
//   6  history brings the old version back
// Run: e2e-slot --remote-only --dev <tree> <port> -- node tests/e2e/agent-node-library.test.cjs
const fs = require('fs');
const os = require('os');
const path = require('path');
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const short = (v) => JSON.stringify(v ?? null).slice(0, 320);
/** what a refusal says, unescaped */
const said = (v) => [v?.error, ...(v?.errors ?? [])].filter(Boolean).join(' ');
const mod = ({ version, param, extra = '', expr }) =>
	`export default node({\n\tlib: "std/scale",\n\tversion: "${version}",\n\tname: "Scale",\n\tdoc: "Multiplies a speed by a gain.",\n\tfamily: "Math",\n\tinputs: {\n\t\tspeed: { id: "a", type: "number", value: 2 }\n\t},\n\toutputs: {\n\t\tresult: { id: "out", type: "number" }\n\t},\n\tparams: { ${param}: 3 },${extra}\n\teval(inputs, params) {\n\t\treturn { result: ${expr} };\n\t}\n});\n`;
const V1 = mod({ version: '1.0.0', param: 'gain', expr: 'inputs.speed * params.gain' });
const V2 = mod({ version: '1.1.0', param: 'factor', extra: '\n\tupgrade: { "1.0.0": { rename: { gain: "factor" } } },', expr: 'inputs.speed * params.factor + 1' });
// The tools answer in the AGENT's own page, so that page is the app that "ships" the library: an init
// script (the package's test seam, TP_AGENT_INIT_SCRIPT) registers 1.0.0 once the app is up, and 1.1.0
// when a node labelled SHIP_V2 appears in the scene (the test's way to say "the app was updated").
// The host ships nothing: it runs the text the scene carries.
const SHIP_V2 = 'ship std/scale 1.1.0';
const initScript = () => {
	const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tp-lib-')), 'ship.js');
	fs.writeFileSync(file, `(() => {
	const V1 = ${JSON.stringify(V1)}, V2 = ${JSON.stringify(V2)}, MARK = ${JSON.stringify(SHIP_V2)};
	try { localStorage.setItem('debugStores', '1'); } catch {} // the agent page publishes the test facade (opt-in)
	let one = false, two = false;
	const timer = setInterval(() => {
		const t = window.__tp && window.__tp.test && window.__tp.test.v1;
		if (!t || !t.nativeTable || !t.flowGraphs) return;
		if (!one) { one = true; t.nativeTable.registerNative('std/scale@1.0.0', V1, (i, p) => ({ result: i.speed * p.gain })); }
		let g; t.flowGraphs.subscribe((x) => (g = x))();
		if (!two && Object.values(g || {}).some((x) => (x.nodes || []).some((n) => n.data && n.data.label === MARK))) {
			two = true; clearInterval(timer);
			t.nativeTable.registerNative('std/scale@1.1.0', V2, (i, p) => ({ result: i.speed * p.factor + 1 }));
		}
	}, 250);
})();
`);
	return file;
};
const value = (page, id) =>
	page.evaluate((id) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const r = v[id];
		return r && typeof r === 'object' && r.__handles ? r.__default : r;
	}, id);
const node = (page, id) =>
	page.evaluate((id) => {
		let g;
		window.__tp.test.v1.flowGraphs.subscribe((x) => (g = x))();
		const n = g.scene.nodes.find((x) => x.id === id);
		return n ? { type: n.type, use: n.data.use, hash: n.data.hash, params: n.data.params, values: n.data.values, hasCode: 'code' in n.data, edges: g.scene.edges.length } : null;
	}, id);
const library = (page) => page.evaluate(() => window.__tp.test.v1.nodeLibrary.getNodeLibrary());

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'host');
	let changed = 0;
	process.env.TP_AGENT_INIT_SCRIPT = initScript();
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
		await h.eventually(async () => json(await call(B.client, 'describe_node_types', { search: 'scale' })).results?.[0]?.type, (t) => t === 'std/scale', 'the agent\'s app ships std/scale 1.0.0', 60000);

		console.log('\n=== 1. describe_node_types { search } ===');
		const found = json(await call(B.client, 'describe_node_types', { search: 'scale' }));
		const hit = (found.results ?? [])[0];
		h.check(hit?.type === 'std/scale' && hit.library === 'std/scale@1.0.0', '1. the library node is the first result: ' + short(hit));
		h.check(hit?.inputs?.[0]?.name === 'a' && hit.inputs[0].reads === 'speed' && hit.outputs?.[0]?.name === 'out' && hit.params?.[0]?.key === 'gain', '1. with its sockets (wire name + the name the code reads) and params');
		h.check(/create_flow_nodes/.test(hit?.create ?? '') && !hit.update, '1. it says how to place it, and offers no update');
		const mixed = json(await call(B.client, 'describe_node_types', { search: 'slider' }));
		h.check(mixed.results?.[0]?.type === 'slider' && !mixed.results[0].library, '1. the same search answers with built-in types: ' + short(mixed.results?.[0]));
		const none = json(await call(B.client, 'describe_node_types', { search: 'zzqx' }));
		h.check(none.results?.length === 0 && /node\(\{/.test(none.note ?? ''), '1. no match says so and names the code form: ' + short(none));
		const card = json(await call(B.client, 'describe_node_types', { types: ['std/scale'] }));
		h.check(card.types?.[0]?.library === 'std/scale@1.0.0' && !card.unknown, '1. types: ["std/scale"] gives the same card');

		console.log('\n=== 2. create_flow_nodes by library id ===');
		const made = json(await call(B.client, 'create_flow_nodes', {
			graph: 'scene',
			nodes: [
				{ ref: 'n', type: 'number', data: { value: 5 } },
				{ ref: 's', type: 'std/scale', data: { params: { gain: 4 } } },
				{ ref: 'k', type: 'math', data: { op: 'add' } }
			],
			edges: [{ from: 'n', to: 's', toHandle: 'a' }, { from: 's', to: 'k', fromHandle: 'out', toHandle: 'a' }]
		}));
		h.check(!made.error && !made.partial && made.created?.length === 3 && made.edges === 2, '2. three nodes and two wires created: ' + short(made));
		const id = Object.fromEntries((made.created ?? []).map((c) => [c.ref, c.id]));
		h.check(made.created?.find((c) => c.ref === 's')?.library === 'std/scale@1.0.0', '2. the answer names the library version it pinned');
		const n = await node(A.page, id.s);
		h.check(n?.type === 'script' && n.use === 'std/scale@1.0.0' && !n.hasCode && n.params.gain === 4, '2. the host holds an instance: no code, the pin, params { gain: 4 }');
		const lib = await library(A.page);
		h.check(lib['std/scale@1.0.0']?.code === V1 && lib['std/scale@1.0.0'].hash === n.hash, '2. the scene embeds the module the node pins');
		await h.eventually(() => value(A.page, id.s), (v) => v === 20, '2. the host runs it: 5 * 4 = 20', 30000);
		await h.eventually(() => value(A.page, id.k), (v) => v === 20, '2. its consumer reads 20 through the out socket');
		const byName = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', nodes: [{ ref: 'v', type: 'std/scale', data: { values: { speed: 7 } } }] }));
		const vid = byName.created?.[0]?.id;
		h.check((await node(A.page, vid))?.values?.a === 7, '2. an input value given by the name the code reads lands on its socket id');
		await h.eventually(() => value(A.page, vid), (v) => v === 21, '2. and runs: 7 * 3 = 21', 20000);

		console.log('\n=== 3. refusals by name ===');
		const unknown = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', nodes: [{ type: 'std/nope' }] }));
		h.check(/no library node "std\/nope"/.test(said(unknown)) && /search/.test(said(unknown)), '3. an unknown library id is refused and points at search: ' + short(unknown));
		const badParam = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', nodes: [{ type: 'std/scale', data: { params: { gian: 2 } } }] }));
		h.check(/no param "gian" \(params: gain\)/.test(said(badParam)), '3. an unknown param is named with the real ones: ' + short(badParam));

		console.log('\n=== 4. a newer version is offered, not applied ===');
		const mark = json(await call(B.client, 'create_flow_nodes', { graph: 'scene', nodes: [{ type: 'number', data: { label: SHIP_V2 } }] }));
		h.check(!mark.error, '4. premise: the marker node that makes the agent\'s app ship 1.1.0');
		let offer = null;
		await h.eventually(async () => (offer = json(await call(B.client, 'describe_node_types', { search: 'scale' }))).results?.[0]?.library, (l) => l === 'std/scale@1.1.0', '4. the agent\'s app now ships 1.1.0', 30000);
		h.check(/1\.0\.0 here, 1\.1\.0 available/.test(offer.results?.[0]?.update ?? '') && /library_update/.test(offer.results[0].update), '4. search says "1.0.0 here, 1.1.0 available" and names library_update: ' + short(offer.results?.[0]?.update));
		await A.page.waitForTimeout(1500);
		h.check((await node(A.page, id.s)).use === 'std/scale@1.0.0' && (await value(A.page, id.s)) === 20, '4. the node still pins 1.0.0 and reads 20');

		console.log('\n=== 5. update_flow_nodes { library_update } ===');
		const up = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', library_update: { ids: [id.s] } }));
		h.check(up.library_update?.updated === 1 && up.library_update.moved?.[0]?.from === '1.0.0' && up.library_update.moved[0].to === '1.1.0', '5. one node moved 1.0.0 -> 1.1.0: ' + short(up));
		const n5 = await node(A.page, id.s);
		h.check(n5.use === 'std/scale@1.1.0' && JSON.stringify(n5.params) === JSON.stringify({ factor: 4 }) && n5.edges === 2, '5. the host node pins 1.1.0, gain 4 became factor 4, both wires kept');
		await h.eventually(() => value(A.page, id.s), (v) => v === 21, '5. the new version runs: 5 * 4 + 1 = 21', 20000);
		h.check((await node(A.page, vid)).use === 'std/scale@1.0.0', '5. the node that was not named stays on 1.0.0');
		const again = json(await call(B.client, 'update_flow_nodes', { graph: 'scene', library_update: { ids: [id.s] } }));
		h.check(again.library_update?.updated === 0 && /newest/.test(again.library_update.note ?? ''), '5. a second ask finds nothing to do: ' + short(again));

		console.log('\n=== 6. history ===');
		const undone = json(await call(B.client, 'history', { action: 'undo' }));
		h.check(!undone.error, '6. history is accepted: ' + short(undone));
		await h.eventually(() => node(A.page, id.s), (x) => x.use === 'std/scale@1.0.0' && x.params.gain === 4, '6. the node pins 1.0.0 with gain 4 again', 20000);
		await h.eventually(() => value(A.page, id.s), (v) => v === 20, '6. and reads 20', 20000);
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	h.check(h.pageErrors(A).length === 0, 'no page errors on the host: ' + h.pageErrors(A).slice(0, 2).join(' | '));
	await bounded(h.finish(browser), 30000);
});
