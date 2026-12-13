// CONV-01: the convert step in the running app. A scene saved with Math / Compare / Gate / Select /
// Map Range / Random GRAPH nodes is opened: each becomes an instance of its standard-library module.
//   1  premise: the old graph nodes run (put in past the door) and an old-shape save holds them
//   2  opened as the scene: no graph node of the six types is left; same ids, same positions, same
//      wires; every instance reads what its built-in read, natively; the modules are in the scene
//   3  the save holds instances + nodeLibrary; opened again nothing changes (twice = once)
//   4  a joiner gets the instances and the library map and reads the same values
//   5  the two built-in scenes that hold such nodes (jam-room 15, stars-room 55) convert whole
//   6  two-version check (OLD_APP_URL = the previous release, the compat pass): the older build
//      opens the file this build saves
//   7  NODE-06: an OLD-shape save (customnode instances + nodeDefs, fixtures/saves/custom-node-shape.tpscene)
//      opened here turns its object as the previous release does; this build's save holds only code nodes
const fs = require('fs');
const path = require('path');
const { unzipSync, strFromU8 } = require('fflate');
const h = require('./helpers.cjs');

const OLD_URL = process.env.CONVERT_OLD_URL || process.env.OLD_APP_URL || '';
const SIX = ['math', 'compare', 'gate', 'select', 'maprange', 'random'];
const WANT = { mul: 10, fold: 12, pow: Math.SQRT2, gt: true, xor: true, pick: 33, map: 150, sum: 160 };
const IDS = [...Object.keys(WANT), 'rnd'];
const USES = ['std/compare@1.0.0', 'std/gate@1.0.0', 'std/maprange@1.0.0', 'std/math@1.0.0', 'std/random@1.0.0', 'std/select@1.0.0'];

const node = (id, type, x, y, data = {}) => ({ id, type, position: { x, y }, data: { type, label: id, ...data }, class: 'w-[150px]' });
const edge = (s, t, th) => ({ id: 'e-' + s + '-' + t + '-' + th, source: s, target: t, targetHandle: th });
const DOC = {
	scene: {
		nodes: [
			node('n5', 'number', 0, 0, { value: 5 }),
			node('n2', 'number', 0, 120, { value: 2 }),
			node('mul', 'math', 300, 0, { op: 'mul', a: 0, b: 0 }),
			node('fold', 'math', 300, 140, { op: 'add', a: 0, b: 0, sockets: 4 }),
			node('pow', 'math', 300, 280, { op: 'pow', a: 0, b: 0.5 }),
			node('gt', 'compare', 300, 420, { op: 'gt', a: 0, b: 0 }),
			node('xor', 'gate', 600, 420, { op: 'xor', a: false, b: false }),
			node('pick', 'select', 300, 560, { index: 0, a: 11, b: 22, c: 33 }),
			node('map', 'maprange', 300, 700, { inMin: 0, inMax: 10, outMin: 100, outMax: 200, clamp: true, a: 0 }),
			node('rnd', 'random', 300, 840, { min: 1, max: 1000, integer: true, seed: 0 }),
			// a consumer of two converted nodes through their unnamed source handles
			node('sum', 'math', 900, 0, { op: 'add', a: 0, b: 0 })
		],
		edges: [edge('n5', 'mul', 'a'), edge('n2', 'mul', 'b'), edge('n5', 'fold', 'a'), edge('n2', 'fold', 'b'), edge('n5', 'fold', 'c'), edge('n2', 'pow', 'a'), edge('n5', 'gt', 'a'), edge('n2', 'gt', 'b'), edge('gt', 'xor', 'a'), edge('n2', 'pick', 'index'), edge('n5', 'map', 'a'), edge('n5', 'rnd', 'seed'), edge('mul', 'sum', 'a'), edge('map', 'sum', 'b')]
	}
};

const values = (page, ids = IDS) =>
	page.evaluate((ids) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const out = {};
		for (const id of ids) {
			const r = v[id];
			out[id] = r && typeof r === 'object' && r.__handles ? r.__default : r;
		}
		return out;
	}, ids);
const graphs = (page) =>
	page.evaluate(() => {
		let g;
		window.__tp.test.v1.flowGraphs.subscribe((x) => (g = x))();
		return JSON.parse(JSON.stringify(g));
	});
const scriptErrors = (page) => page.evaluate(() => { let v; window.__tp.test.v1.scriptErrors.subscribe((x) => (v = x))(); return { ...v }; });
const digest = (page) => page.evaluate(() => window.__tp.test.v1.nodesHandler.myLibraryDigest());
/** the instances of every graph, and which of them the page evaluates natively */
const instances = (page) =>
	page.evaluate(() => {
		const t = window.__tp.test.v1;
		let g;
		t.flowGraphs.subscribe((x) => (g = x))();
		const all = Object.values(g).flatMap((d) => d?.nodes ?? []).filter((n) => n.type === 'script' && n.data?.use);
		return { ids: all.map((n) => n.id).sort(), native: all.filter((n) => t.nativeTable.resolveCodeNode(n.data).native).map((n) => n.id).sort(), refused: all.filter((n) => !t.nativeTable.resolveCodeNode(n.data).ok).map((n) => n.id) };
	});
const sixLeft = (g) => Object.values(g).flatMap((d) => d?.nodes ?? []).filter((n) => SIX.includes(n.type));
const agree = (v, ref) => Object.keys(WANT).every((k) => v[k] === ref[k] && (k === 'pow' ? Math.abs(v[k] - WANT[k]) < 1e-12 : v[k] === WANT[k])) && v.rnd === ref.rnd;
const show = (v) => IDS.map((k) => k + ' ' + v[k]).join(', ');
const sessionJson = (file) => JSON.parse(strFromU8(unzipSync(fs.readFileSync(file), { filter: (f) => f.name === 'session.json' })['session.json']));

h.run(async () => {
	const browser = await h.launch();

	console.log('\n=== 1. premise: the old graph nodes run, and an old-shape save holds them ===');
	const R = await h.setupPage(browser, 'R');
	await R.page.evaluate((doc) => window.__tp.test.v1.restoreGraphs(JSON.parse(JSON.stringify(doc))), DOC);
	await h.eventually(() => values(R.page), (v) => Object.keys(WANT).every((k) => v[k] !== undefined) && Number.isInteger(v.rnd), '1. the nine built-in nodes and their consumer have values', 30000);
	const ref = await values(R.page);
	h.check(agree(ref, ref), '1. the built-ins read: ' + show(ref));
	const oldSave = await R.page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('convert-step', { thumbnail: false }));
	h.check(sixLeft(oldSave.graphs).length === 9 && oldSave.nodeLibrary === undefined, '1. the old-shape save: 9 graph nodes of the six types, no nodeLibrary');

	console.log('\n=== 2. opened as the scene: instances, same ids, same wires, same values ===');
	const A = await h.setupPage(browser, 'A');
	await A.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), oldSave);
	await h.eventually(() => graphs(A.page), (g) => (g.scene?.nodes?.length ?? 0) >= 11 && sixLeft(g).length === 0, '2. no graph node of the six types is left', 30000);
	const gA = await graphs(A.page);
	const byId = (g, id) => g.scene.nodes.find((n) => n.id === id);
	h.check(IDS.every((id) => byId(gA, id)?.type === 'script' && byId(gA, id).data.use === 'std/' + byId(oldSave.graphs, id).type + '@1.0.0' && byId(gA, id).data.code === undefined), '2. each is a library instance of std/<its old type>@1.0.0, without code');
	h.check(IDS.every((id) => JSON.stringify(byId(gA, id).data.convertedFrom) === JSON.stringify({ type: byId(oldSave.graphs, id).type, v: 1 })), '2. convertedFrom says what each was');
	h.check(IDS.every((id) => JSON.stringify(byId(gA, id).position) === JSON.stringify(byId(oldSave.graphs, id).position) && byId(gA, id).data.label === id), '2. same positions and labels');
	const plainEdges = (g) => JSON.stringify(g.scene.edges.map((e) => [e.id, e.source, e.sourceHandle ?? null, e.target, e.targetHandle ?? null]).sort());
	h.check(plainEdges(gA) === plainEdges(oldSave.graphs), '2. no edge changed (' + gA.scene.edges.length + ' wires, source handles still unnamed)');
	h.check(JSON.stringify(byId(gA, 'fold').data.sockets.in) === JSON.stringify(['a', 'b', 'c', 'd']) && JSON.stringify(byId(gA, 'pick').data.sockets.in) === JSON.stringify(['index', 'a', 'b', 'c']), '2. the variadic ones keep their live sockets (Math a..d, Select a..c)');
	await h.eventually(() => values(A.page), (v) => agree(v, ref), '2. every instance reads what its built-in read (the consumer too, and the same random number)', 30000);
	h.check(agree(await values(A.page), ref), '2. read: ' + show(await values(A.page)));
	const iA = await instances(A.page);
	h.check(iA.ids.length === 9 && JSON.stringify(iA.native) === JSON.stringify(iA.ids) && iA.refused.length === 0, '2. all nine are evaluated natively');
	const eA = await scriptErrors(A.page);
	h.check(IDS.every((id) => !eA[id]), '2. no node error: ' + JSON.stringify(eA).slice(0, 200));
	const libA = await A.page.evaluate(() => window.__tp.test.v1.nodeLibrary.getNodeLibrary());
	h.check(JSON.stringify(Object.keys(libA).sort()) === JSON.stringify(USES), '2. the scene holds the six modules: ' + Object.keys(libA).sort().join(' '));

	console.log('\n=== 3. the save holds instances + nodeLibrary; opened again nothing changes ===');
	const newSave = await A.page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('convert-step', { thumbnail: false }));
	h.check(sixLeft(newSave.graphs).length === 0 && JSON.stringify(Object.keys(newSave.nodeLibrary)) === JSON.stringify(USES), '3. the save: no graph node of the six types, nodeLibrary sorted');
	const C = await h.setupPage(browser, 'C');
	await C.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), newSave);
	await h.eventually(() => values(C.page), (v) => agree(v, ref), '3. the reloaded save reads the same values', 30000);
	const again = await C.page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('convert-step', { thumbnail: false }));
	const instOf = (p) => JSON.stringify(p.graphs.scene.nodes.filter((n) => IDS.includes(n.id)).map((n) => [n.id, n.type, n.data.use, n.data.hash, n.data.params, n.data.values, n.data.sockets, n.data.convertedFrom]));
	h.check(instOf(again) === instOf(newSave) && JSON.stringify(again.nodeLibrary) === JSON.stringify(newSave.nodeLibrary), '3. saved again: the same instances and the same nodeLibrary bytes');

	console.log('\n=== 4. a joiner ===');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const dA = await digest(A.page);
	await h.eventually(() => digest(B.page), (d) => d === dA && d !== '', '4. the joiner holds the same libraryDigest', 60000);
	await h.eventually(() => values(B.page), (v) => agree(v, ref), '4. the joiner reads the same values', 30000);
	const gB = await graphs(B.page);
	h.check(sixLeft(gB).length === 0 && IDS.every((id) => byId(gB, id)?.data.use), '4. the joiner holds instances, no graph node of the six types');

	console.log('\n=== 5. the built-in scenes that hold such nodes ===');
	for (const [game, count] of [['jam-room', 15], ['stars-room', 55]]) {
		const raw = sessionJson(path.join(__dirname, '..', 'fixtures', 'builtin-1.96', 'games', game, 'scene.tpscene'));
		const before = sixLeft(raw.graphs);
		h.check(before.length === count, `5. ${game} premise: ${count} graph nodes of the six types in the 1.96 file`);
		const G = await h.setupPage(browser, 'G-' + game);
		await G.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), raw);
		await h.eventually(() => graphs(G.page), (g) => Object.values(g).some((d) => d?.nodes?.length) && sixLeft(g).length === 0, `5. ${game}: no graph node of the six types is left`, 60000);
		const g = await graphs(G.page);
		const inst = await instances(G.page);
		h.check(JSON.stringify(inst.ids) === JSON.stringify(before.map((n) => n.id).sort()), `5. ${game}: ${inst.ids.length} instances under the old ids`);
		h.check(JSON.stringify(inst.native) === JSON.stringify(inst.ids) && inst.refused.length === 0, `5. ${game}: all evaluated natively`);
		const edgeKey = (gs) => JSON.stringify(Object.keys(gs).sort().map((k) => [k, (gs[k].edges ?? []).map((e) => [e.source, e.sourceHandle ?? null, e.target, e.targetHandle ?? null].join('>')).sort()]));
		const rawKeys = Object.fromEntries(Object.keys(raw.graphs).map((k) => [k, g[k] ?? { edges: [] }]));
		h.check(edgeKey(rawKeys) === edgeKey(raw.graphs), `5. ${game}: every wire of the file is still there, unchanged`);
		await G.page.waitForTimeout(3000);
		const errs = await scriptErrors(G.page);
		h.check(inst.ids.every((id) => !errs[id]), `5. ${game}: no error on an instance after 3 s: ` + JSON.stringify(Object.fromEntries(Object.entries(errs).filter(([k]) => inst.ids.includes(k)))).slice(0, 200));
		const vals = await values(G.page, inst.ids);
		const withValue = inst.ids.filter((id) => vals[id] !== undefined).length;
		console.log(`   ${game}: ${withValue} of ${inst.ids.length} instances have been pulled`);
		h.check(h.pageErrors(G).length === 0, `5. ${game}: no page errors: ` + h.pageErrors(G).slice(0, 2).join(' | '));
		await G.context?.close?.().catch(() => {});
	}

	for (const [name, P] of [['R', R], ['A', A], ['B', B], ['C', C]]) h.check(h.pageErrors(P).length === 0, 'no page errors on ' + name + ': ' + h.pageErrors(P).slice(0, 2).join(' | '));

	console.log('\n=== 6. two-version check: the previous release opens the file this build saves ===');
	if (!OLD_URL) h.sectionNotRun('6: the previous release opens the new file', 'compat', 'CONVERT_OLD_URL / OLD_APP_URL is not set (the previous release, served by the compat pass)');
	else {
		const O = await h.setupPage(browser, 'O', { url: OLD_URL });
		await O.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p), newSave);
		await h.eventually(() => graphs(O.page), (g) => (g.scene?.nodes?.length ?? 0) === newSave.graphs.scene.nodes.length, '6. the older build opens the file: every node is there', 30000);
		const gO = await graphs(O.page);
		h.check(IDS.every((id) => gO.scene.nodes.find((n) => n.id === id)?.data?.use), '6. it keeps the instances as they are (use, hash, params, values)');
		h.check(JSON.stringify(gO.scene.edges.map((e) => e.id).sort()) === JSON.stringify(newSave.graphs.scene.edges.map((e) => e.id).sort()), '6. and every wire');
		await O.page.waitForTimeout(2000);
		const vO = await values(O.page, ['n5', 'n2', ...IDS]);
		h.check(vO.n5 === 5 && vO.n2 === 2, '6. its own nodes run (n5, n2)');
		console.log('   the older build reads from the instances: ' + show(vO));
		const back = await O.page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('convert-step', { thumbnail: false }));
		// what the older build writes back: the pin and the settings survive; it does not know the bare
		// convertedFrom mark of an instance nor the nodeLibrary key (reported, not gated: no compat guard in 2.0)
		const pinOf = (p) => JSON.stringify(p.graphs.scene.nodes.filter((n) => IDS.includes(n.id)).map((n) => [n.id, n.type, n.data.use, n.data.hash, n.data.params, n.data.values, n.data.sockets]));
		h.check(pinOf(back) === pinOf(newSave), '6. saved by the older build, each instance keeps its pin, params, values and sockets');
		console.log('   convertedFrom kept by the older build: ' + back.graphs.scene.nodes.filter((n) => IDS.includes(n.id) && n.data.convertedFrom).length + ' of ' + IDS.length);
		console.log('   nodeLibrary kept by the older build: ' + (back.nodeLibrary ? Object.keys(back.nodeLibrary).length + ' modules' : 'no (it does not know the key)'));
		h.check(h.pageErrors(O).length === 0, '6. no page errors on the older build: ' + h.pageErrors(O).slice(0, 2).join(' | '));
	}

	console.log('\n=== 7. NODE-06: an old-shape custom node, here and on the previous release ===');
	{
		const oldShape = JSON.parse(strFromU8(unzipSync(fs.readFileSync(path.join(__dirname, '../fixtures/saves/custom-node-shape.tpscene')))['session.json']));
		oldShape.graphs.scene.nodes.push({ id: 'sel1', type: 'objectselector', position: { x: 480, y: 0 }, data: { type: 'objectselector', selected: '' } });
		oldShape.graphs.scene.edges.push({ id: 'e-c1-sel1', source: 'c1', target: 'sel1' });
		// open the file, add a box, point the selector at it, read how fast the custom node turns it (rad/s; t1 = 2 is wired into speed)
		const drive = async (P, who) => {
			await P.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p, { backup: false }), oldShape);
			await h.eventually(() => graphs(P.page), (g) => (g.scene?.nodes?.length ?? 0) === 4, '7. ' + who + ': the file is open (4 nodes)', 30000);
			return P.page.evaluate(async () => {
				const t = window.__tp.test.v1;
				t.commandsHandler.sceneCommand('/create box');
				await new Promise((r) => setTimeout(r, 1500));
				const obj = await new Promise((resolve) => t.objectsGroup.subscribe((g) => resolve(g.children[g.children.length - 1]))());
				t.flowNodes.update((ns) => ns.map((n) => (n.id === 'sel1' ? { ...n, data: { ...n.data, selected: obj.uuid } } : n)));
				await new Promise((r) => setTimeout(r, 1500));
				const r1 = obj.rotation.y, t1 = performance.now();
				await new Promise((r) => setTimeout(r, 2000));
				const rate = (obj.rotation.y - r1) / ((performance.now() - t1) / 1000);
				let ns;
				t.flowNodes.subscribe((v) => (ns = v))();
				return { rate, types: ns.filter((n) => n.id === 'c1' || n.id === 'c2').map((n) => n.id + ':' + n.type).sort(), rx: obj.rotation.x, rz: obj.rotation.z };
			});
		};
		const N = await h.setupPage(browser, 'N');
		const head = await drive(N, 'here');
		h.check(JSON.stringify(head.types) === '["c1:script","c2:script"]', '7. here both custom nodes are code nodes (' + head.types.join(', ') + ')');
		h.check(Math.abs(head.rate - 2) < 0.3, '7. here the converted node turns the box about y at the wired speed (' + head.rate.toFixed(3) + ' rad/s, want 2)');
		const saved = await N.page.evaluate(() => JSON.parse(JSON.stringify(window.__tp.test.v1.sessions.buildSessionPayload('custom-shape', { thumbnail: false }))));
		const cs = saved.graphs.scene.nodes.filter((n) => n.id === 'c1' || n.id === 'c2');
		h.check(saved.nodeDefs === undefined && cs.length === 2 && cs.every((n) => n.type === 'script' && /controls:/.test(n.data.code ?? '') && n.data.defId === undefined), "7. this build's save holds only the new shape (code nodes with controls, no nodeDefs, no defId)");
		h.check(saved.graphs.scene.edges.some((e) => e.id === 'e-t1-c1') && saved.graphs.scene.edges.some((e) => e.id === 'e-c1-sel1'), '7. and both wires of the custom node');
		h.check(h.pageErrors(N).length === 0, '7. no page errors here: ' + h.pageErrors(N).slice(0, 2).join(' | '));
		if (!OLD_URL) h.sectionNotRun('7: the previous release turns the same box the same way', 'compat', 'CONVERT_OLD_URL / OLD_APP_URL is not set (the previous release, served by the compat pass)');
		else {
			const O2 = await h.setupPage(browser, 'O2', { url: OLD_URL });
			const prev = await drive(O2, 'the previous release');
			h.check(JSON.stringify(prev.types) === '["c1:customnode","c2:customnode"]', '7. premise: on the previous release they are custom node instances (' + prev.types.join(', ') + ')');
			h.check(Math.abs(prev.rate - 2) < 0.3, '7. the previous release turns the box at the wired speed (' + prev.rate.toFixed(3) + ' rad/s)');
			h.check(Math.abs(prev.rate - head.rate) < 0.3, '7. the same motion on both versions (' + head.rate.toFixed(3) + ' here, ' + prev.rate.toFixed(3) + ' there)');
		}
	}
	await h.finish(browser);
});
