// Roadmap #9 B4.5, NODE-06: a custom node's range controls are input sockets of its code node;
// a Node designer save that removes a control prunes the wire into the gone socket.
const h = require('./helpers.cjs');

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
		window.__tp.test.v1.nodesHandler.applyNodesSnapshot([], [{ id: 'e-n1-cn1.size', source: 'n1', target: 'cn1', targetHandle: 'size' }]);
	});
	await A.page.waitForTimeout(600);
	const healed = await edges();
	h.check(!healed.includes('size'), `a stale snapshot cannot resurrect the pruned wire (${healed.join(',')})`);

	await h.finish(browser);
});
