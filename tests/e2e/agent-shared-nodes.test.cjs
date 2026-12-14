// TEMP-24: the shared game nodes of the standard library (std/timer, std/pickup, std/tally), found and
// placed by an agent through the agent package (`tools/agent/src/cli.js mcp <link>`), read back on the
// HOST page. No test library is shipped: this is the app as people get it.
//   1  describe_node_types: the list names the three beside the six; a search by name and by the word
//      a person would use answers with the library node; the card has the sockets and params
//   2  create_flow_nodes places the three by library id, wired to click triggers and counters
//   3  std/pickup: free, then taken on a take pulse; `first` fires ONCE however often it is taken;
//      a reset frees it and the next take fires again (an EVENT output of a library instance fires)
//   4  std/timer: on for its seconds with the time left falling, then one done pulse; a stop ends
//      a run early and no done pulse follows
//   5  std/tally: counts the two pickups, scores count x points, says all
//   6  the scene embeds the three once each; the nodes hold a pin and no code
// Run: e2e-slot --remote-only --dev <tree> <port> -- node tests/e2e/agent-shared-nodes.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const BASE = h.URL.replace(/\/+$/, '');
const SIX = ['math', 'compare', 'gate', 'select', 'maprange', 'random'];
const GAME = ['timer', 'pickup', 'tally'];
const short = (v) => JSON.stringify(v ?? null).slice(0, 320);
/** every output of a value node, by handle */
const handles = (page, id) =>
	page.evaluate((id) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		const r = v[id];
		return r && typeof r === 'object' && r.__handles ? r.__handles : null;
	}, id);
const counted = (page, id) =>
	page.evaluate((id) => {
		let t;
		window.__tp.test.v1.flowTriggers.subscribe((x) => (t = x))();
		return t?.[id]?.count ?? 0;
	}, id);
const nodes = (page, graph) =>
	page.evaluate((graph) => {
		let g;
		window.__tp.test.v1.flowGraphs.subscribe((x) => (g = x))();
		return (g[graph]?.nodes ?? []).map((n) => ({ id: n.id, type: n.type, use: n.data.use, hash: n.data.hash, params: n.data.params, hasCode: 'code' in n.data }));
	}, graph);
const library = (page) => page.evaluate(() => window.__tp.test.v1.nodeLibrary.getNodeLibrary());
/** a click trigger's pulse, as a click stamps it (replicated) */
const fire = (page, id) => page.evaluate((nid) => window.__tp.test.v1.flowRuntime.applyNodeTrigger(nid, (Date.now() % 86400000) / 1000, true), id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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
			if (!(st.joined && !st.loading)) await wait(1000);
		}
		h.check(st?.joined && !st.loading, 'the agent joined the session');

		console.log('\n=== 1. describe_node_types finds the three ===');
		const list = json(await call(B.client, 'describe_node_types', {}));
		h.check(JSON.stringify([...(list.library ?? [])].sort()) === JSON.stringify([...SIX, ...GAME].map((t) => 'std/' + t).sort()), '1. no arguments lists the nine library ids: ' + short(list.library));
		for (const [q, want] of [['timer', 'timer'], ['pickup', 'pickup'], ['tally', 'tally'], ['targets hit', 'tally']]) {
			const r = json(await call(B.client, 'describe_node_types', { search: q })).results ?? [];
			h.check(r[0]?.type === 'std/' + want && r[0].library === 'std/' + want + '@1.0.0', `1. search "${q}": std/${want} leads: ` + short(r.map((x) => x.type)));
		}
		const card = (json(await call(B.client, 'describe_node_types', { search: 'timer' })).results ?? [])[0];
		h.check(card?.inputs?.map((s) => s.name + ':' + s.type).join() === 'start:event,stop:event' && card.outputs?.map((s) => s.name + ':' + s.type).join() === 'on:boolean,left:number,progress:number,done:event', '1. the Timer card has its sockets: ' + short({ i: card?.inputs, o: card?.outputs }));
		h.check(card?.params?.some((p) => p.key === 'seconds' && p.default === 5) && /create_flow_nodes/.test(card?.create ?? ''), '1. and its param and how to place it: ' + short(card?.params));

		console.log('\n=== 2. the three placed by library id ===');
		const made = json(await call(B.client, 'create_flow_nodes', {
			graph: 'scene',
			nodes: [
				{ ref: 'take', type: 'onclick' }, { ref: 'take2', type: 'onclick' }, { ref: 'reset', type: 'onclick' },
				{ ref: 'p', type: 'std/pickup' }, { ref: 'p2', type: 'std/pickup' }, { ref: 'firsts', type: 'counter' },
				{ ref: 'start', type: 'onclick' }, { ref: 'stop', type: 'onclick' },
				{ ref: 't', type: 'std/timer', data: { seconds: 4 } }, { ref: 'dones', type: 'counter' },
				{ ref: 'sum', type: 'std/tally', data: { points: 10 } }
			],
			edges: [
				{ from: 'take', to: 'p', toHandle: 'take' }, { from: 'reset', to: 'p', toHandle: 'reset' },
				{ from: 'take2', to: 'p2', toHandle: 'take' }, { from: 'reset', to: 'p2', toHandle: 'reset' },
				{ from: 'p', fromHandle: 'first', to: 'firsts', toHandle: 'pulse' },
				{ from: 'start', to: 't', toHandle: 'start' }, { from: 'stop', to: 't', toHandle: 'stop' },
				{ from: 't', fromHandle: 'done', to: 'dones', toHandle: 'pulse' },
				{ from: 'p', fromHandle: 'taken', to: 'sum', toHandle: 'a' }, { from: 'p2', fromHandle: 'taken', to: 'sum', toHandle: 'b' }
			]
		}));
		h.check(!made.error && !made.partial && made.created?.length === 11 && made.edges === 10, '2. eleven nodes and ten wires created: ' + short({ error: made.error, errors: made.errors, n: made.created?.length, edges: made.edges }));
		const id = Object.fromEntries((made.created ?? []).map((c) => [c.ref, c.id]));
		h.check(JSON.stringify([...new Set((made.created ?? []).map((c) => c.library).filter(Boolean))].sort()) === JSON.stringify(GAME.map((t) => 'std/' + t + '@1.0.0').sort()), '2. the answer names the three pins');

		console.log('\n=== 3. std/pickup ===');
		await h.eventually(() => handles(A.page, id.p), (v) => v?.taken === false && v.free === true, '3. free before any take (taken false, free true)', 60000);
		// the event pass seeds on its first reading: let it read "not taken" before the first take
		await wait(1500);
		await fire(A.page, id.take);
		await h.eventually(() => handles(A.page, id.p), (v) => v?.taken === true && v.free === false, '3. a take pulse: taken', 20000);
		await h.eventually(() => counted(A.page, id.firsts), (n) => n === 1, '3. `first` fired once (an event output of a library instance reaches the Counter)', 20000);
		await wait(300);
		await fire(A.page, id.take);
		await wait(2000);
		h.check((await counted(A.page, id.firsts)) === 1, '3. a second take while taken does not fire it again: ' + (await counted(A.page, id.firsts)));
		h.check((await handles(A.page, id.p2))?.taken === false, '3. the other pickup is untouched');
		await fire(A.page, id.reset);
		await h.eventually(() => handles(A.page, id.p), (v) => v?.taken === false, '3. a reset pulse frees it', 20000);
		await wait(1500);
		await fire(A.page, id.take);
		await h.eventually(() => counted(A.page, id.firsts), (n) => n === 2, '3. the next take fires `first` again (2)', 20000);

		console.log('\n=== 5. std/tally ===');
		await h.eventually(() => handles(A.page, id.sum), (v) => v?.count === 1 && v.score === 10 && v.left === 1 && v.all === false, '5. one of two taken: count 1, score 10, left 1, not all', 20000);
		await fire(A.page, id.take2);
		await h.eventually(() => handles(A.page, id.sum), (v) => v?.count === 2 && v.score === 20 && v.left === 0 && v.all === true, '5. both taken: count 2, score 20, left 0, all', 20000);
		await fire(A.page, id.reset);
		await h.eventually(() => handles(A.page, id.sum), (v) => v?.count === 0 && v.score === 0 && v.left === 2 && v.all === false, '5. reset: count 0 of 2', 20000);

		console.log('\n=== 4. std/timer ===');
		const idle = await handles(A.page, id.t);
		h.check(idle?.on === false && idle.left === 0 && idle.progress === 0, '4. off before a start: ' + short(idle));
		await fire(A.page, id.start);
		await h.eventually(() => handles(A.page, id.t), (v) => v?.on === true && v.left > 0 && v.left <= 4 && v.progress < 1, '4. a start pulse: on, time left inside 0..4', 20000);
		const l1 = (await handles(A.page, id.t))?.left;
		await wait(1200);
		const l2 = (await handles(A.page, id.t))?.left;
		h.check(typeof l1 === 'number' && typeof l2 === 'number' && l2 < l1, `4. the time left falls (${l1?.toFixed?.(2)} -> ${l2?.toFixed?.(2)})`);
		h.check((await counted(A.page, id.dones)) === 0, '4. no done pulse while it runs');
		await h.eventually(() => handles(A.page, id.t), (v) => v?.on === false && v.left === 0 && v.progress === 1, '4. after its seconds: off, progress 1', 30000);
		await h.eventually(() => counted(A.page, id.dones), (n) => n === 1, '4. one done pulse', 20000);
		await wait(1500);
		h.check((await counted(A.page, id.dones)) === 1, '4. and only one');
		await fire(A.page, id.start);
		await h.eventually(() => handles(A.page, id.t), (v) => v?.on === true, '4. a new start runs it again', 20000);
		await wait(400);
		await fire(A.page, id.stop);
		await h.eventually(() => handles(A.page, id.t), (v) => v?.on === false && v.progress === 0, '4. a stop pulse ends the run early', 20000);
		await wait(5500);
		h.check((await counted(A.page, id.dones)) === 1, '4. a stopped run fires no done pulse: ' + (await counted(A.page, id.dones)));

		console.log('\n=== 6. the scene embeds the three, the nodes hold no code ===');
		const lib = await library(A.page);
		h.check(JSON.stringify(Object.keys(lib).sort()) === JSON.stringify(GAME.map((t) => 'std/' + t + '@1.0.0').sort()), '6. the scene holds three modules, once each: ' + short(Object.keys(lib).sort()));
		const inst = (await nodes(A.page, 'scene')).filter((n) => n.use);
		h.check(inst.length === 4 && inst.every((n) => n.type === 'script' && !n.hasCode && lib[n.use]?.hash === n.hash), '6. four instances, each a pin on the scene\'s copy, none with code');
		h.check(inst.find((n) => n.id === id.t)?.params?.seconds === 4 && inst.find((n) => n.id === id.sum)?.params?.points === 10, '6. flat data landed in params (seconds 4, points 10)');
	} finally {
		await bounded(B.client.close().catch(() => {}), 10000);
	}
	h.check(h.pageErrors(A).length === 0, 'no page errors on the host: ' + h.pageErrors(A).slice(0, 2).join(' | '));
	await bounded(h.finish(browser), 30000);
});
