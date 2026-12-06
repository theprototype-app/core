// ggp-reply-mark — THE REPLY MARK NEXT TO A PEER THAT DOES NOT KNOW IT (the release before: v1.93.0).
// This build's `getnodes` carries `ask` and its `nodes` snapshots carry `re`; an older peer sends neither.
//   A. the OLDER peer hosts, this build joins: the older peer answers a getnodes that carries `ask`; its unmarked
//      reply still closes the ask, and still keeps a write this build made after asking (today's behaviour).
//   B. this build hosts, the OLDER peer joins: it takes a snapshot that carries `re` (the reply to its own
//      id-less getnodes, and one nobody asked for).
// Run: OLD_APP_URL=<the older build> (nested slots on the Mac: mac-slot <lane> P -- mac-slot <old tree> P2 -- env ...).
const h = require('./helpers.cjs');

const OLD_URL = process.env.OLD_APP_URL;
const SUITE_LIMIT_MS = Number(process.env.SUITE_LIMIT_MS || 420000);
setTimeout(() => {
	console.error(`SUITE TIMEOUT after ${SUITE_LIMIT_MS / 1000} s`);
	process.kill(process.pid, 'SIGKILL');
}, SUITE_LIMIT_MS).unref();

const hashOf = (p) => p.page.evaluate(() => window.__tp.test.v1.nodesHandler.graphHash());
const idOf = (p) =>
	p.page.evaluate(() => {
		let v;
		window.__tp.test.v1.peers.subscribe((x) => (v = x))();
		return v.peer.id;
	});
const keyOf = (p, id) =>
	p.page.evaluate((id) => {
		let all;
		window.__tp.test.v1.flowGraphs.subscribe((v) => (all = v))();
		return all.scene?.nodes.find((n) => n.id === id)?.data?.key ?? null;
	}, id);
const invalid = (p) => p.page.evaluate(() => window.__tp.test.v1.wireErrors.wireErrors().filter((e) => String(e.type).startsWith('invalid:')).map((e) => e.type + ' x' + e.count));
const openAsks = (p, peerId) => p.page.evaluate((peerId) => window.__tp.test.v1.nodesHandler.nodesAsksOpen(peerId), peerId);
/** a box with a flow, and a scene node `k1` */
const build = (p) =>
	p.page.evaluate(() => {
		const S = window.__tp.test.v1;
		S.commandsHandler.sceneCommand('/create box');
		let g;
		S.objectsGroup.subscribe((v) => (g = v))();
		const box = g.children[g.children.length - 1];
		S.flowGraphsCtl.createObjectGraph(box.uuid);
		S.nodesHandler.createFlowNode({ id: 'spin1', type: 'spin', position: { x: 0, y: 0 }, data: { type: 'spin', axis: 'y', speed: 2 } }, box.uuid);
		S.nodesHandler.createFlowNode({ id: 'k1', type: 'keypress', position: { x: 0, y: 0 }, data: { key: 'KeyR' } });
	});
const pulls = (p) => {
	const seen = [];
	p.page.on('console', (m) => /Node graph differs/.test(m.text()) && seen.push(m.text()));
	return seen;
};

h.run(async () => {
	if (!OLD_URL) {
		h.fixtureMissing('OLD_APP_URL (the previous release, served beside this build, e.g. v1.93.0)');
	}
	const browser = await h.launch();

	// --- A: the older peer hosts, this build joins
	const O = await h.setupPage(browser, 'O', { url: OLD_URL });
	await build(O);
	const N = await h.setupPage(browser, 'N');
	await h.connect(N, O);
	const oId = await idOf(O);
	await h.eventually(async () => [await hashOf(O), await hashOf(N)], ([a, b]) => a === b, 'A1 this build, joining, has the older host\'s graphs (it answered a getnodes that carries an id)', 45000);
	await h.eventually(() => openAsks(N, oId), (a) => a.length === 0, 'A2 the older host\'s unmarked snapshot closed the join\'s ask', 20000);
	h.check((await keyOf(N, 'k1')) === 'KeyR', 'A2 ...and k1 is the host\'s');
	// ask again and write at once: the older peer builds its reply before our write reaches it
	const asked = await N.page.evaluate((oId) => {
		const S = window.__tp.test.v1;
		let p;
		S.peers.subscribe((v) => (p = v))();
		const ask = S.nodesHandler.noteNodesAsked(oId);
		p.connections[oId].send({ type: 'getnodes', sender: p.peer.id, ask });
		S.nodesHandler.setNodeData('k1', { key: 'KeyZ' }, 'scene');
		return { ask, open: S.nodesHandler.nodesAsksOpen(oId) };
	}, oId);
	h.check(asked.open.length === 1 && asked.open[0] === asked.ask, `A3 an ask to the older peer is open (${JSON.stringify(asked)})`);
	await h.eventually(() => openAsks(N, oId), (a) => a.length === 0, 'A3 its unmarked reply arrived and closed the ask', 30000);
	h.check((await keyOf(N, 'k1')) === 'KeyZ', `A4 the write made after the ask survived the older peer\'s reply (k1 key ${await keyOf(N, 'k1')})`);
	await h.eventually(() => keyOf(O, 'k1'), (k) => k === 'KeyZ', 'A5 the older peer has the write', 20000);
	h.check((await hashOf(O)) === (await hashOf(N)), 'A6 the graphs agree');
	for (const p of [O, N]) {
		const bad = await invalid(p);
		h.check(bad.length === 0, `A7 no message was refused on ${p.id}: ${JSON.stringify(bad)}`);
	}

	// --- B: this build hosts, the older peer joins
	const H = await h.setupPage(browser, 'H');
	await build(H);
	const J = await h.setupPage(browser, 'J', { url: OLD_URL });
	const jPulls = pulls(J);
	await h.connect(J, H);
	const jId = await idOf(J);
	await h.eventually(async () => [await hashOf(H), await hashOf(J)], ([a, b]) => a === b, 'B1 the older peer, joining, has this build\'s graphs (it took a snapshot that carries a mark)', 45000);
	// a snapshot nobody asked for (`re: 0`): a node the host holds and never announced, then the heal
	const before = jPulls.length;
	await H.page.evaluate((jId) => {
		const S = window.__tp.test.v1;
		S.flowGraphs.update((all) => ({ ...all, scene: { ...all.scene, nodes: [...all.scene.nodes, { id: 'k2', type: 'keypress', position: { x: 80, y: 0 }, data: { key: 'KeyT' } }] } }));
		S.nodesHandler.sendNodes(jId);
	}, jId);
	await h.eventually(() => keyOf(J, 'k2'), (k) => k === 'KeyT', 'B2 a snapshot nobody asked for reaches the older peer', 8000);
	h.check(jPulls.length === before, `B2 ...as sent, not through a pull of its own (${jPulls.length - before} pulls)`);
	// the older peer edits: this build takes it, and the graphs agree
	await J.page.evaluate(() => window.__tp.test.v1.nodesHandler.setNodeData('k1', { key: 'KeyQ' }, 'scene'));
	await h.eventually(() => keyOf(H, 'k1'), (k) => k === 'KeyQ', 'B3 an edit by the older peer reaches this build', 20000);
	await h.eventually(async () => [await hashOf(H), await hashOf(J)], ([a, b]) => a === b, 'B4 the graphs agree', 20000);
	for (const p of [H, J]) {
		const bad = await invalid(p);
		h.check(bad.length === 0, `B5 no message was refused on ${p.id}: ${JSON.stringify(bad)}`);
	}

	for (const p of [O, N, H, J]) {
		const errs = h.pageErrors(p);
		h.check(errs.length === 0, `no page errors on ${p.id}: ` + JSON.stringify(errs.slice(0, 3)));
	}
	await h.finish(browser);
});
