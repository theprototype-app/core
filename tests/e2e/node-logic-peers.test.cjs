// NODE-01 part D: the Logic and Physics families run from their definitions (`tick`, `schedule`, `body`).
// The move is behaviour-neutral, so this suite pins, on TWO linked peers, what a person sees and what the trigger
// log holds after the moved paths ran:
//   1. one click through a Sequence (step2) into a Delay (`schedule.at`) into a Counter: the derived pulses land
//      in BOTH logs entry for entry, the Counter counts once; a Delay whose cancel is wired from the same click never
//      fires (a cancel at the trigger drops it), so its Counter stays empty (the counterfactual for the schedule);
//   2. Visibility (`tick`, `on` from Compare(count > 0)) hides the box until the delayed count arrives, then shows it
//      on both peers; Set Color paints it; Look At turns the second box toward a point, the same on both peers.
// Run: APP_URL='https://localhost:5491/' npm run e2e -- node-logic-peers
const h = require('./helpers.cjs');

const store = (peer, name) =>
	peer.page.evaluate((n) => {
		let v;
		window.__tp.test.v1[n].subscribe((x) => (v = x))();
		return v;
	}, name);
const logOf = async (peer, ids) => {
	const all = (await store(peer, 'flowTriggers')) ?? {};
	return Object.fromEntries(ids.map((id) => [id, all[id] ? { count: all[id].count, lastT: all[id].lastT } : null]));
};
const look = (peer, uuid) =>
	peer.page.evaluate((id) => {
		let group;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
		const o = group?.getObjectByProperty('uuid', id);
		if (!o) return null;
		const q = o.quaternion;
		return { visible: o.visible, color: '#' + (o.material?.color?.getHexString?.() ?? ''), quat: [q.x, q.y, q.z, q.w].map((v) => +v.toFixed(3)) };
	}, uuid);

const node = (id, type, data) => ({ id, type, position: { x: 0, y: 0 }, data: { type, ...(data ?? {}) } });
const edge = (source, target, targetHandle, sourceHandle) => ({
	id: 'e-' + source + (sourceHandle ? '.' + sourceHandle : '') + '-' + target + (targetHandle ? '.' + targetHandle : ''),
	source,
	target,
	...(sourceHandle ? { sourceHandle } : {}),
	...(targetHandle ? { targetHandle } : {})
});

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	for (const p of [A, B]) await p.page.waitForFunction(() => !!window.__tp?.test.v1?.flowRuntime, { timeout: 30000 });
	await h.connect(A, B);

	const [box, other] = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const out = [];
		for (let i = 0; i < 2; i++) {
			s.commandsHandler.sceneCommand('/create box');
			await new Promise((r) => setTimeout(r, 1200));
			let group;
			s.objectsGroup.subscribe((v) => (group = v))();
			out.push(group.children[group.children.length - 1].uuid);
		}
		s.objectActions.deselectObject();
		s.setActiveGraph(s.SCENE_GRAPH);
		return out;
	});
	await h.eventually(() => look(B, other), (v) => !!v, 'premise: B holds both boxes A made', 15000);
	const start = await look(B, box);
	const otherStart = await look(B, other);
	h.check(start.visible === true && start.color !== '#12ab34', `premise: the box starts visible and not the test colour (${JSON.stringify(start)})`);
	h.check(otherStart.quat[3] === 1, `premise: the second box starts unturned (${JSON.stringify(otherStart.quat)})`);

	const nodes = [
		node('pd-sel', 'objectselector', { selected: box }),
		node('pd-sel2', 'objectselector', { selected: other }),
		node('pd-click', 'onclick', { pulse: 0.3 }),
		node('pd-seq', 'sequence', { delay1: 0, delay2: 0.4, delay3: 0.5, delay4: 0.5, pulse: 0.3 }),
		node('pd-delay', 'delay', { seconds: 0.6, pulse: 0.3 }),
		node('pd-count', 'counter', { step: 1, op: 'up' }),
		node('pd-cdelay', 'delay', { seconds: 0.3, pulse: 0.3 }),
		node('pd-ccount', 'counter', { step: 1, op: 'up' }),
		node('pd-cmp', 'compare', { op: 'gt', b: 0 }),
		node('pd-vis', 'visibility', { on: true }),
		node('pd-color', 'setcolor', { color: '#12ab34' }),
		node('pd-look', 'lookat', { target: [5, 0, 0] })
	];
	const edges = [
		edge('pd-click', 'pd-sel'),
		edge('pd-click', 'pd-seq', 'trigger'),
		edge('pd-seq', 'pd-delay', 'trigger', 'step2'),
		edge('pd-delay', 'pd-count', 'trigger'),
		edge('pd-click', 'pd-cdelay', 'trigger'),
		edge('pd-click', 'pd-cdelay', 'cancel'),
		edge('pd-cdelay', 'pd-ccount', 'trigger'),
		edge('pd-count', 'pd-cmp', 'a'),
		edge('pd-cmp', 'pd-vis', 'on'),
		edge('pd-vis', 'pd-sel'),
		edge('pd-color', 'pd-sel'),
		edge('pd-look', 'pd-sel2')
	];
	await A.page.evaluate(
		([nodes, edges]) => {
			const s = window.__tp.test.v1;
			s.flowGraphs.update((g) => ({ ...g, scene: { nodes, edges } }));
			s.flowNodes.set(nodes);
			s.flowEdges.set(edges);
			let peer = null;
			s.peers.subscribe((p) => (peer = p))();
			nodes.forEach((n) => peer?.send({ type: 'nodecreate', node: n }));
			edges.forEach((e) => peer?.send({ type: 'edgecreate', edge: e }));
		},
		[nodes, edges]
	);
	await h.eventually(
		() => B.page.evaluate(() => { let g; window.__tp.test.v1.flowGraphs.subscribe((v) => (g = v))(); return (g.scene?.edges ?? []).length; }),
		(n) => n === edges.length,
		'premise: B holds the whole graph',
		15000
	);
	await A.page.waitForTimeout(900); // first-seen settles before the first pulse (flow rule)

	// 2a. the moved ticks, from the replicated graph alone: hidden (count 0), painted, the second box turned
	for (const [name, p] of [['A', A], ['B', B]]) {
		await h.eventually(() => look(p, box), (v) => v?.visible === false && v?.color === '#12ab34', `${name}: Visibility hides the box (count 0) and Set Color paints it`, 10000);
		await h.eventually(() => look(p, other), (v) => !!v && v.quat[3] !== 1, `${name}: Look At turns the second box`, 10000);
	}
	const qa = (await look(A, other)).quat;
	const qb = (await look(B, other)).quat;
	h.check(JSON.stringify(qa) === JSON.stringify(qb), `Look At turns the second box the same way on both peers (${qa} / ${qb})`);

	const ids = ['pd-click', 'pd-count', 'pd-ccount'];
	const empty = await logOf(B, ids);
	h.check(Object.values(empty).every((e) => e === null), `premise: B's log holds none of the part-D entries yet (${JSON.stringify(empty)})`);

	// 1. one click: Sequence step2 (+0.4 s) -> Delay (+0.6 s) -> Counter, on both peers, entry for entry
	const clicked = await A.page.evaluate((u) => window.__tp.test.v1.flowRuntime.fireObjectClick(u), box);
	h.check(clicked === 1, `a click on the box reaches its On Click (${clicked})`);
	const early = await look(B, box);
	h.check(early?.visible === false, `the derived pulse waits for its moment: still hidden right after the click (${JSON.stringify(early)})`);
	let logA = {};
	await h.eventually(
		async () => {
			logA = await logOf(A, ids);
			return { a: logA, b: await logOf(B, ids) };
		},
		({ a, b }) => !!a['pd-click'] && !!a['pd-count'] && JSON.stringify(a) === JSON.stringify(b),
		'both trigger logs hold the click and the delayed Counter, entry for entry',
		15000
	);
	h.check(logA['pd-count']?.count === 1, `the Sequence -> Delay chain counted once (${JSON.stringify(logA['pd-count'])})`);
	const gap = logA['pd-count'] && logA['pd-click'] ? +(logA['pd-count'].lastT - logA['pd-click'].lastT).toFixed(2) : null;
	h.check(gap === 1, `the Counter's stamp is the click + step2 0.4 s + Delay 0.6 s (${gap})`);
	for (const [name, p] of [['A', A], ['B', B]])
		await h.eventually(() => look(p, box), (v) => v?.visible === true, `${name}: the delayed count shows the box`, 8000);

	// the counterfactual: a Delay cancelled at its own trigger never fires
	await A.page.waitForTimeout(800);
	const cancelled = { a: (await logOf(A, ['pd-ccount']))['pd-ccount'], b: (await logOf(B, ['pd-ccount']))['pd-ccount'] };
	h.check(cancelled.a === null && cancelled.b === null, `a Delay cancelled at its trigger counts nothing on either peer (${JSON.stringify(cancelled)})`);

	const errs = [...h.pageErrors(A), ...h.pageErrors(B)];
	h.check(errs.length === 0, `no page errors on either peer (${JSON.stringify(errs.slice(0, 2))})`);
	await h.finish(browser);
});
