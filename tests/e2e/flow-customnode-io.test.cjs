// Roadmap #9 B4.5, NODE-06: a custom node's range controls are input sockets of its code node;
// a Node designer save that removes a control prunes the wire into the gone socket.
// AI (free tier, existing tools): create_flow_nodes writes a custom node as a Script whose code has `controls` and wires
// into a control; update_flow_nodes sets a control; list_scene {flow} reads it back.
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	await A.page.evaluate(async () => {
		const s = window.__tp?.test.v1;
		const { customModuleText } = await import('/src/lib/nodes/library/convertStep.js');
		const code = customModuleText({
			name: 'MyNode',
			code: 'object.position.y = base.pos[1] + (data.speed ?? 0);\n',
			params: [
				{ key: 'speed', kind: 'range', min: 0, max: 10, step: 1 },
				{ key: 'size', kind: 'range', min: 0, max: 5, step: 1 }
			]
		});
		s.flowNodes.set([
			{ id: 'n1', type: 'number', position: { x: 0, y: 0 }, data: { type: 'number', label: 'Number', value: 3 } },
			{ id: 'cn1', type: 'script', position: { x: 220, y: 0 }, data: { type: 'script', label: 'MyNode', code, speed: 1, size: 2 } }
		]);
		s.flowEdges.set([
			{ id: 'e-n1-cn1.speed', source: 'n1', target: 'cn1', targetHandle: 'speed' },
			{ id: 'e-n1-cn1.size', source: 'n1', target: 'cn1', targetHandle: 'size' }
		]);
	});
	await A.page.locator('p[title="Node editor (N)"]').click();
	const card = A.page.locator('.svelte-flow__node[data-id="cn1"]');
	await h.eventually(() => card.locator('.script-in[data-socket]').count(), (n) => n === 2, 'custom node renders a target socket per range control', 20000);
	await h.eventually(() => card.locator('.script-control .wired-value').count(), (n) => n === 2, 'both wired controls show the wire\'s value', 20000);

	// the designer removes 'size' -> its socket disappears + the wire prunes
	await card.locator('button.script-designer').click();
	await h.eventually(() => A.page.locator('input[aria-label="Parameter key"]').count(), (n) => n === 2, 'the designer lists the two controls', 20000);
	await A.page.locator('button[aria-label="Remove parameter"]').nth(1).click();
	await A.page.locator('button.designer-save').click();
	const edges = () =>
		A.page.evaluate(() => {
			let e;
			window.__tp.test.v1.flowEdges.subscribe((x) => (e = x))();
			return e.map((x) => x.targetHandle);
		});
	await h.eventually(edges, (e) => e.length === 1 && e[0] === 'speed', 'the removed control\'s wire is pruned', 15000);
	await h.eventually(() => card.locator('.script-in[data-socket]').count(), (n) => n === 1, 'the removed control\'s socket is gone', 15000);

	// a stale snapshot (a peer that still held the wire) and the gone socket
	await A.page.evaluate(() => {
		window.__tp.test.v1.nodesHandler.applyNodesSnapshot({ scene: { nodes: [], edges: [{ id: 'e-n1-cn1.size', source: 'n1', target: 'cn1', targetHandle: 'size' }] } });
	});
	await A.page.waitForTimeout(600);
	const healed = await edges();
	h.check(!healed.includes('size'), `a stale snapshot cannot resurrect the pruned wire (${healed.join(',')})`);

	// ---- the AI makes and wires a custom node with the tools it already has --------------------------------------
	console.log('\n=== AI: a custom node through the connector ===');
	const short = (v) => JSON.stringify(v ?? null).slice(0, 220);
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'the connector tab is connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'q' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const AI_CODE = await A.page.evaluate(async () => {
		const { customModuleText } = await import('/src/lib/nodes/library/convertStep.js');
		return customModuleText({ name: 'AiLift', code: 'object.position.y = base.pos[1] + (data.lift ?? 0);\n', params: [{ key: 'lift', kind: 'range', min: 0, max: 9, step: 1 }] });
	});
	const made = await call('create_flow_nodes', {
		graph: 'scene',
		nodes: [
			{ ref: 'v', type: 'number', data: { value: 4 } },
			{ ref: 'c', type: 'script', data: { code: AI_CODE, label: 'AiLift', lift: 1 } }
		],
		edges: [{ from: 'v', to: 'c', toHandle: 'lift' }]
	});
	h.check(!made?.error && made?.type !== 'error', `create_flow_nodes accepts a Script with controls and a wire into its control (${short(made)})`);
	const ai = () =>
		A.page.evaluate((code) => {
			let ns, es;
			window.__tp.test.v1.flowNodes.subscribe((v) => (ns = v))();
			window.__tp.test.v1.flowEdges.subscribe((v) => (es = v))();
			const n = ns.find((x) => x.data?.code === code);
			return n ? { id: n.id, type: n.type, lift: n.data.lift, wired: es.some((e) => e.target === n.id && e.targetHandle === 'lift') } : null;
		}, AI_CODE);
	await h.eventually(ai, (n) => n?.type === 'script' && n.wired, 'the node is in the graph as a code node, wired at its control', 15000);
	const aiNode = await ai();
	h.check(aiNode?.lift === 1, `create_flow_nodes set the control's value (${aiNode?.lift})`);
	const aiCard = A.page.locator(`.svelte-flow__node[data-id="${aiNode?.id}"]`);
	await h.eventually(() => aiCard.locator('.script-in[data-socket="lift"]').count(), (n) => n === 1, 'its card shows the control as a socket', 15000);
	const upd = await call('update_flow_nodes', { graph: 'scene', updates: [{ id: aiNode?.id, data: { lift: 6 } }] });
	h.check(!upd?.error && upd?.type !== 'error', `update_flow_nodes sets the control (${short(upd)})`);
	await h.eventually(ai, (n) => n?.lift === 6, 'the control holds the new value', 15000);
	const ls = await call('list_scene', { flow: 'scene' });
	h.check(/AiLift/.test(JSON.stringify(ls ?? {})) && /lift/.test(JSON.stringify(ls ?? {})), `list_scene {flow} reads the custom node and its control (${short(ls)})`);
	h.check(h.pageErrors(A).length === 0, 'no page errors (' + short(h.pageErrors(A)) + ')');

	await h.finish(browser);
});
