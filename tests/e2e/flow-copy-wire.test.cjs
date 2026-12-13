// A copied object flow and an undone flow delete must reach the other people at once.
//
// flowGraphs.copyGraphFrom (duplicate with "carry flow", merge import, prefab paste) and the
// 'flowgraph' history kind (undo of a flow delete) sent `{type: 'nodes', graphs}` with no
// top-level `nodes` / `edges` arrays. wireValidate's `nodes` rule requires both arrays, so the
// receiver refused the message (`invalid:nodes`): the peer got an EMPTY flow from `graphcreate`
// and only the 10 s nodesync drift pull filled it in, or never if no one else held it.
//
// 2.0 (protocol 2): the rule now wants the `graphs` map and the top-level arrays are gone from every sender.
//
// The checks read B inside 4 s of the action, well before a nodesync pull (10 s period), and
// count B's `invalid:nodes` wire errors, so a heal by the pull cannot pass them.
// OLD_APP_URL (optional) serves B from an older build (e.g. v1.93.0, nested slots on the Mac): the fixed
// sender's message must reach a receiver that predates the fix.
const h = require('./helpers.cjs');

const graphOn = (page, uuid) =>
	page.evaluate((id) => new Promise((r) => window.__tp.test.v1.flowGraphs.subscribe((g) => {
		const gr = g?.[id];
		r(gr ? { nodes: gr.nodes.map((n) => ({ id: n.id, type: n.type, data: n.data })), edges: gr.edges.map((e) => e.id) } : null);
	})()), uuid);
const invalidNodes = (page) =>
	page.evaluate(() => window.__tp.test.v1.wireErrors.wireErrors().filter((e) => e.type === 'invalid:nodes').reduce((n, e) => n + e.count, 0));

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B', process.env.OLD_APP_URL ? { url: process.env.OLD_APP_URL } : undefined);
	await h.connect(B, A);

	// a box with a two-node flow and one edge, made on A
	const src = await A.page.evaluate(async () => {
		const w = window.__tp.test.v1;
		w.commandsHandler.sceneCommand('/create Box 1 1 1');
		const g = await new Promise((r) => w.objectsGroup.subscribe(r)());
		const uuid = g.children[g.children.length - 1].uuid;
		w.flowGraphsCtl.createObjectGraph(uuid);
		// the local appliers plus their ordinary wire messages (what the editor sends)
		const nh = w.nodesHandler;
		let p; w.peers.subscribe((v) => (p = v))();
		const nodes = [
			{ id: 'fcw-a', type: 'number', position: { x: 40, y: 40 }, data: { value: 7 } },
			{ id: 'fcw-b', type: 'number', position: { x: 300, y: 40 }, data: { value: 9 } }
		];
		const edge = { id: 'e-fcw-a-fcw-b', source: 'fcw-a', target: 'fcw-b' };
		for (const node of nodes) { nh.createFlowNode(node, uuid); p.send({ type: 'nodecreate', node, graphId: uuid }); }
		nh.createFlowEdge(edge, uuid); p.send({ type: 'edgecreate', edge, graphId: uuid });
		return uuid;
	});
	await h.eventually(() => graphOn(B.page, src), (g) => g && g.nodes.length === 2, 'premise: B holds the source flow (2 nodes)', 20000);
	await A.page.waitForTimeout(1500); // /create's own re-seat settles first

	const errs0 = await invalidNodes(B.page);

	// 1) duplicate the box on A: the clone gets a COPY of the flow (fresh node ids) through copyGraphFrom
	const sent = [];
	await A.page.evaluate(() => {
		window.__nodesSent = [];
		let p; window.__tp.test.v1.peers.subscribe((v) => (p = v))();
		const orig = p.send.bind(p);
		p.send = (d) => { if (d && d.type === 'nodes') window.__nodesSent.push({ top: Array.isArray(d.nodes) && Array.isArray(d.edges), graphs: Object.keys(d.graphs || {}) }); return orig(d); };
	});
	const clone = await A.page.evaluate((id) => {
		const w = window.__tp.test.v1;
		let carry; w.duplicateCarriesFlow?.subscribe?.((v) => (carry = v))();
		const c = w.objectActions.duplicateObject(id, { select: false });
		return { uuid: c?.uuid ?? null, carry };
	}, src);
	h.check(!!clone.uuid, 'A duplicated the box');
	const aCopy = await graphOn(A.page, clone.uuid);
	h.check(aCopy && aCopy.nodes.length === 2 && aCopy.edges.length === 1, 'premise: A\'s clone holds a copy of the flow (2 nodes, 1 edge)', JSON.stringify(aCopy));
	sent.push(...(await A.page.evaluate(() => window.__nodesSent.splice(0))));
	h.check(sent.some((s) => s.graphs.includes(clone.uuid)), 'premise: A sent a `nodes` message for the copied flow', JSON.stringify(sent));
	h.check(sent.filter((s) => s.graphs.includes(clone.uuid)).every((s) => !s.top), 'the copy\'s `nodes` message is the graphs map alone (protocol 2: no top-level nodes / edges)', JSON.stringify(sent));
	await B.page.waitForTimeout(3000);
	const bCopy = await graphOn(B.page, clone.uuid);
	h.check(bCopy && bCopy.nodes.length === 2 && bCopy.edges.length === 1, 'B has the copied flow inside 3 s (2 nodes, 1 edge, before any nodesync pull)', JSON.stringify(bCopy));
	h.check(bCopy && aCopy && bCopy.nodes.map((n) => n.id).sort().join() === aCopy.nodes.map((n) => n.id).sort().join(), 'with A\'s node ids', JSON.stringify({ a: aCopy?.nodes.map((n) => n.id), b: bCopy?.nodes.map((n) => n.id) }));
	const errs1 = await invalidNodes(B.page);
	h.check(errs1 === errs0, 'B refused no `nodes` message for the copy (invalid:nodes)', `before ${errs0} after ${errs1}`);

	// 2) delete the clone's flow on A, B loses it; undo on A brings it back on B
	await A.page.evaluate((id) => window.__tp.test.v1.flowGraphsCtl.deleteObjectGraph(id), clone.uuid);
	await h.eventually(() => graphOn(B.page, clone.uuid), (g) => !g || g.nodes.length === 0, 'premise: B lost the deleted flow', 8000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	const aBack = await graphOn(A.page, clone.uuid);
	h.check(aBack && aBack.nodes.length === 2, 'premise: undo brought the flow back on A', JSON.stringify(aBack));
	sent.length = 0;
	sent.push(...(await A.page.evaluate(() => window.__nodesSent.splice(0))));
	h.check(sent.filter((s) => s.graphs.includes(clone.uuid)).length > 0 && sent.filter((s) => s.graphs.includes(clone.uuid)).every((s) => !s.top), 'the undo\'s `nodes` message is the graphs map alone (protocol 2: no top-level nodes / edges)', JSON.stringify(sent));
	await B.page.waitForTimeout(3000);
	const bBack = await graphOn(B.page, clone.uuid);
	h.check(bBack && bBack.nodes.length === 2 && bBack.edges.length === 1, 'B has the restored flow inside 3 s of the undo (2 nodes, 1 edge)', JSON.stringify(bBack));
	const v = bBack?.nodes.map((n) => n.data?.value).sort().join();
	h.check(v === '7,9', 'with its node values', v);
	const errs2 = await invalidNodes(B.page);
	h.check(errs2 === errs0, 'B refused no `nodes` message for the undo (invalid:nodes)', `before ${errs0} after ${errs2}`);

	await h.finish(browser);
});
