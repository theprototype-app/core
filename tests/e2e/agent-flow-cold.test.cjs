// nodes-panel-lazy — THE AI'S FLOW TOOLS WITH THE NODE EDITOR NEVER OPENED. The editor's canvas (Nodes.svelte + @xyflow
// + d3, components/editors/FlowCanvas.svelte) is a lazy file that Flow.svelte loads on the panel's first show; the flow
// DATA (flowStore, nodesHandler, the tools, graphLayout for a tidy) never needs it. A real connector tab against the fake
// relay, on a page booted cold (no test preload of the canvas, no idle prefetch), the panel closed:
//   1. premise: the canvas is not loaded at boot
//   2. create_objects + create_flow_nodes (two cards and a wire) + update_flow_nodes (data, tidy) + list_scene {flow}:
//      every answer is right and the flow store holds it, and the canvas is still neither loaded nor fetched
//   3. show flow {node}: the panel opens, the canvas loads then (the person sees a short loading line), and the node is
//      drawn and selected in the editor
// Run: APP_URL='https://theprototype.app:7245/' npm run e2e -- agent-flow-cold
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');

// on the BUILT app the canvas is one hashed file: find it by two ids only Nodes.svelte draws (chunk-fail's way); on a
// dev server the module names say it (FlowCanvas / Nodes.svelte / @xyflow)
const CHUNKS = path.resolve(__dirname, '../../build/_app/immutable/chunks');
const canvasFile = fs.existsSync(CHUNKS)
	? fs.readdirSync(CHUNKS).find((f) => f.endsWith('.js') && /flow-debugger-open/.test(fs.readFileSync(path.join(CHUNKS, f), 'utf8'))) ?? null
	: null;
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { storage: { debugLazyPanels: 'cold', debugPanelPrefetch: 'off' } });
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'q' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const short = (x) => JSON.stringify(x).slice(0, 300);
	const graphOf = (u) =>
		page.evaluate((uu) => {
			let g;
			window.__tp.test.v1.flowGraphs.subscribe((v) => (g = v))();
			const d = g?.[uu];
			return d ? { nodes: (d.nodes ?? []).map((n) => ({ id: n.id, type: n.type, data: n.data, position: n.position })), edges: (d.edges ?? []).length } : null;
		}, u);
	// the canvas: the lazy loader's own state, and (any server) a fetched module whose name says it
	const canvasState = () =>
		page.evaluate((file) => ({
			loaded: !!window.__tp.test.v1.flowCanvasLazy?.loaded?.(),
			hook: !!window.__tp.test.v1.flowCanvasLazy,
			fetched: performance.getEntriesByType('resource').filter((e) => /FlowCanvas|editors\/Nodes\.svelte|@xyflow/.test(e.name) || (file && e.name.endsWith('/' + file))).length,
			drawn: !!document.querySelector('.svelte-flow')
		}), canvasFile);

	// ---- 1 ----------------------------------------------------------------------------------------------------
	const c0 = await canvasState();
	h.check(c0.hook && !c0.loaded && !c0.drawn, `premise: the Node editor canvas is not loaded at boot (${short(c0)})`);
	const closed = await page.evaluate(() => { let v; window.__tp.test.v1.flowGraphClose.subscribe((x) => (v = x))(); return v; });
	h.check(closed === true, 'premise: the Node editor panel is closed');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Cold Box', position: [0, 1, 0] }] });
	const box = made?.result?.created?.[0]?.uuid;
	h.check(!!box, `create_objects made a box (${short(made)})`);
	const fn = await call('create_flow_nodes', { graph: box, nodes: [{ type: 'spin', data: { speed: 1 } }, { type: 'bounce' }] });
	h.check(!fn?.error && fn?.type !== 'error', `create_flow_nodes accepted with the panel closed (${short(fn)})`);
	const g1 = await graphOf(box);
	const spin = g1?.nodes.find((n) => n.type === 'spin');
	h.check(!!spin && g1.nodes.length >= 2, `the flow store holds the two cards (${short(g1)})`);
	const up = await call('update_flow_nodes', { graph: box, updates: [{ id: spin?.id, data: { speed: 3 } }], tidy: true });
	h.check(!up?.error && up?.type !== 'error', `update_flow_nodes (data + tidy) accepted with the panel closed (${short(up)})`);
	const g2 = await graphOf(box);
	h.check(g2?.nodes.find((n) => n.id === spin?.id)?.data?.speed === 3, 'the spin card now has speed 3 in the store');
	const ls = await call('list_scene', { flow: box });
	h.check(/spin/i.test(JSON.stringify(ls ?? {})), `list_scene {flow} reads the cards (${short(ls)})`);
	const c2 = await canvasState();
	h.check(!c2.loaded && c2.fetched === 0 && !c2.drawn, `the canvas is still neither loaded nor fetched (${short(c2)})`);

	// ---- 3 ----------------------------------------------------------------------------------------------------
	await page.evaluate(() => window.__tp.test.v1.safeStorage.setItem('show:allow:panel', 'always'));
	const sh = await call('show', { action: 'flow', flow: { node: spin?.id } });
	h.check(sh?.result?.flow === box && sh.result.node === spin?.id, `show flow {node} answers (${short(sh)})`);
	await h.eventually(() => canvasState(), (c) => c.loaded && c.drawn, 'the panel opened and the canvas loaded then', 15000);
	await h.eventually(
		() => page.evaluate((id) => !!document.querySelector(`.svelte-flow__node[data-id="${id}"].selected`), spin?.id),
		(v) => v === true,
		'the node is drawn and selected in the Node editor (the focus waited for the canvas)',
		10000
	);
	h.check((await page.locator('[data-flow-canvas-wait]').count()) === 0, 'no loading line left');
	await h.finish(browser);
});
