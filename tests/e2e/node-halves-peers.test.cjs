// NODE-01 part A: the Triggers, Input and Character families run from their definitions (`trigger`, `drive`).
// The move is behaviour-neutral, so this suite pins, on TWO linked peers, what a person sees and what the trigger
// log holds after the moved paths ran:
//   1. an object click (`trigger.on: 'click'`) and a player grab (`trigger.on: 'grab'`) reach their nodes on the
//      peer that acted, and the replicated stamps land in BOTH trigger logs with the same count and stamp;
//      a click on an object nothing watches reaches nothing (the counterfactual for the routing);
//   2. Random's reroll push (`trigger.push`) leaves the same log entry and the same rolled value on both peers;
//   3. Move Speed's `set` (`trigger.act`) writes the speed on both peers from the one replicated pulse;
//   4. a Slider and a Color Picker wired straight to the box (`drive`) scale and paint it on both peers.
// Run: APP_URL='https://localhost:5491/' npm run e2e -- node-halves-peers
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
const valueOf = (peer, id) =>
	peer.page.evaluate((nid) => {
		let v;
		window.__tp.test.v1.flowValues.subscribe((x) => (v = x))();
		return v?.[nid];
	}, id);
const speedOf = (peer) =>
	peer.page.evaluate(() => {
		let v;
		window.__tp.test.v1.charController.playMoveSpeed.subscribe((x) => (v = x))();
		return v;
	});
const boxLook = (peer, uuid) =>
	peer.page.evaluate((id) => {
		let group;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
		const o = group?.getObjectByProperty('uuid', id);
		return o ? { scale: +o.scale.x.toFixed(3), color: '#' + (o.material?.color?.getHexString?.() ?? '') } : null;
	}, uuid);

const node = (id, type, data) => ({ id, type, position: { x: 0, y: 0 }, data: { type, ...(data ?? {}) } });
const edge = (source, target, targetHandle) => ({
	id: 'e-' + source + '-' + target + (targetHandle ? '.' + targetHandle : ''),
	source,
	target,
	...(targetHandle ? { targetHandle } : {})
});

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	for (const p of [A, B])
		await p.page.waitForFunction(() => !!window.__tp?.test.v1?.flowRuntime && !!window.__tp?.test.v1?.charController, { timeout: 30000 });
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
	await h.eventually(() => boxLook(B, box), (v) => !!v, 'premise: B holds the box A made', 15000);
	const before = await boxLook(B, box);
	h.check(before.scale === 1 && before.color !== '#12ab34', `premise: the box starts unscaled and not the test colour (${JSON.stringify(before)})`);

	const nodes = [
		node('pa-sel', 'objectselector', { selected: box }),
		node('pa-click', 'onclick', { pulse: 0.3 }),
		node('pa-grab', 'ongrab', { pulse: 0.3 }),
		node('pa-gc', 'counter', { step: 1, op: 'up' }),
		node('pa-rand', 'random', { min: 0, max: 1000, integer: true }),
		node('pa-ms', 'movespeed', { value: 0.37 }),
		node('pa-slider', 'slider', { value: 40, min: 0, max: 40 }),
		node('pa-color', 'colorpicker', { color: '#12ab34' })
	];
	const edges = [
		edge('pa-click', 'pa-sel'),
		edge('pa-grab', 'pa-sel'),
		edge('pa-grab', 'pa-gc', 'trigger'),
		edge('pa-click', 'pa-rand', 'reroll'),
		edge('pa-click', 'pa-ms', 'set'),
		edge('pa-slider', 'pa-sel'),
		edge('pa-color', 'pa-sel')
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

	// 4. drive: both peers scale and paint the box from the replicated graph alone
	for (const [name, p] of [['A', A], ['B', B]])
		await h.eventually(() => boxLook(p, box), (v) => v?.scale === 2 && v?.color === '#12ab34', `${name}: Slider (40 = 2x) and Color Picker drive the box`, 10000);
	const otherLook = await boxLook(B, other);
	h.check(otherLook?.scale === 1 && otherLook?.color !== '#12ab34', `the unwired box is left alone (${JSON.stringify(otherLook)})`);

	const ids = ['pa-click', 'pa-grab', 'pa-gc', 'pa-rand'];
	const empty = await logOf(B, ids);
	h.check(Object.values(empty).every((e) => e === null), `premise: B's log holds none of the part-A entries yet (${JSON.stringify(empty)})`);
	const speed0 = await speedOf(B);
	h.check(speed0 !== 0.37, `premise: B's move speed is not the node's value yet (${speed0})`);

	// 1. routing: the other box reaches nothing, the watched box reaches its click / grab node
	const missed = await A.page.evaluate((u) => window.__tp.test.v1.flowRuntime.fireObjectClick(u), other);
	h.check(missed === 0, `a click on an object nothing watches reaches no On Click (${missed})`);
	const clicked = await A.page.evaluate((u) => window.__tp.test.v1.flowRuntime.fireObjectClick(u), box);
	h.check(clicked === 1, `a click on the box reaches its On Click (${clicked})`);
	await A.page.waitForTimeout(400);
	const grabbed = await A.page.evaluate((u) => window.__tp.test.v1.flowRuntime.fireObjectGrab(u), box);
	h.check(grabbed === 1, `a grab of the box reaches its On Grab (${grabbed})`);

	let logA = {};
	await h.eventually(
		async () => {
			logA = await logOf(A, ids);
			return { a: logA, b: await logOf(B, ids) };
		},
		({ a, b }) => Object.values(a).every((e) => e && typeof e.lastT === 'number') && JSON.stringify(a) === JSON.stringify(b),
		'both trigger logs hold the click, the grab, its Counter and the Random reroll, entry for entry',
		15000
	);
	h.check(logA['pa-gc']?.count === 1, `the grab counted once (${JSON.stringify(logA['pa-gc'])})`);
	h.check(logA['pa-rand']?.count === 1 && logA['pa-rand']?.lastT === logA['pa-click']?.lastT, `the reroll push is counted and carries the click's stamp (${JSON.stringify(logA['pa-rand'])})`);

	// 2. the rolled value agrees
	const ra = await valueOf(A, 'pa-rand');
	const rb = await valueOf(B, 'pa-rand');
	h.check(typeof ra === 'number' && ra === rb, `Random rolls the same on both peers (${ra} / ${rb})`);

	// 3. Move Speed's act ran on both peers from the one pulse
	for (const [name, p] of [['A', A], ['B', B]])
		await h.eventually(() => speedOf(p), (v) => v === 0.37, `${name}: Move Speed's set wrote the speed`, 8000);

	const errs = [...h.pageErrors(A), ...h.pageErrors(B)];
	h.check(errs.length === 0, `no page errors on either peer (${JSON.stringify(errs.slice(0, 2))})`);
	await h.finish(browser);
});
