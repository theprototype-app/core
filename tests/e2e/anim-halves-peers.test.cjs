// NODE-01 part C: the Animation family's motion effects run from their definitions (`tick`), and the animation
// players hand their pairs over through `tickPairs`. The move is behaviour-neutral, so this suite pins, on TWO
// linked peers, what a person sees and what the trigger log holds after the moved paths ran:
//   1. a click starts a Move To and an Oscillate: both trigger logs hold the same stamp, and the Move To ends at
//      the same pose on both peers (and the unwired box stays where it was);
//   2. a Spin is a function of the shared effect clock on both peers (its angle reads the clock, within a frame);
//   3. with an object origin, Spin moves the body around the origin and Orbit circles the origin at its radius
//      (the plain bodies would leave the position at the base, or circle the base);
//   4. the animation players (Play Animation from the click, Blend by Speed, Set Animation Parameter) run on a box
//      with no clips and throw nothing on either peer.
// Run: APP_URL='https://localhost:5491/' npm run e2e -- anim-halves-peers
const h = require('./helpers.cjs');

const logOf = (peer, ids) =>
	peer.page.evaluate((list) => {
		let all;
		window.__tp.test.v1.flowTriggers.subscribe((x) => (all = x))();
		return Object.fromEntries(list.map((id) => [id, all?.[id] ? { count: all[id].count, lastT: all[id].lastT } : null]));
	}, ids);
const poseOf = (peer, uuid) =>
	peer.page.evaluate((id) => {
		let group;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
		const o = group?.getObjectByProperty('uuid', id);
		const r = (n) => +n.toFixed(3);
		return o ? { p: [r(o.position.x), r(o.position.y), r(o.position.z)], ry: o.rotation.y, clock: window.__tp.test.v1.flowRuntime.effectClockNow() } : null;
	}, uuid);
const setOrigin = (peer, uuids) =>
	peer.page.evaluate((list) => {
		let group;
		window.__tp.test.v1.objectsGroup.subscribe((v) => (group = v))();
		for (const id of list) {
			const o = group.getObjectByProperty('uuid', id);
			if (o) o.userData.origin = [1, 0, 0];
		}
	}, uuids);

const node = (id, type, data) => ({ id, type, position: { x: 0, y: 0 }, data: { type, ...(data ?? {}) } });
const edge = (source, target, targetHandle) => ({
	id: 'e-' + source + '-' + target + (targetHandle ? '.' + targetHandle : ''),
	source,
	target,
	...(targetHandle ? { targetHandle } : {})
});
const wrap = (a) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
const angleGap = (a, b) => {
	const d = Math.abs(wrap(a) - wrap(b));
	return Math.min(d, 2 * Math.PI - d);
};

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	for (const p of [A, B]) await p.page.waitForFunction(() => !!window.__tp?.test.v1?.flowRuntime, { timeout: 30000 });
	await h.connect(A, B);

	// five boxes: move-to, spin (clock), spin about the origin, orbit about the origin, the players; plus one unwired
	const boxes = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const out = [];
		for (let i = 0; i < 6; i++) {
			s.commandsHandler.sceneCommand('/create box');
			await new Promise((r) => setTimeout(r, 1000));
			let group;
			s.objectsGroup.subscribe((v) => (group = v))();
			out.push(group.children[group.children.length - 1].uuid);
		}
		s.objectActions.deselectObject();
		s.setActiveGraph(s.SCENE_GRAPH);
		return out;
	});
	const [mBox, sBox, hBox, oBox, pBox, idle] = boxes;
	for (const id of boxes) await h.eventually(() => poseOf(B, id), (v) => !!v, 'premise: B holds every box A made', 15000);
	const idleBefore = await poseOf(B, idle);
	const mBefore = await poseOf(B, mBox);
	const hBase = (await poseOf(B, hBox)).p;
	const oBase = (await poseOf(B, oBox)).p;
	await setOrigin(A, [hBox, oBox]);
	await setOrigin(B, [hBox, oBox]);

	const nodes = [
		node('ac-click', 'onclick', { pulse: 0.3 }),
		node('ac-msel', 'objectselector', { selected: mBox }),
		node('ac-mt', 'moveto', { x: 0, y: 2, z: 0, space: 'offset', duration: 0.5 }),
		node('ac-os', 'oscillate', {}),
		node('ac-ssel', 'objectselector', { selected: sBox }),
		node('ac-spin', 'spin', { axis: 'y', speed: 1 }),
		node('ac-hsel', 'objectselector', { selected: hBox }),
		node('ac-hspin', 'spin', { axis: 'y', speed: 1 }),
		node('ac-osel', 'objectselector', { selected: oBox }),
		node('ac-orbit', 'orbit', { radius: 1.5, speed: 1 }),
		node('ac-psel', 'objectselector', { selected: pBox }),
		node('ac-play', 'playanim', {}),
		node('ac-blend', 'blendspeed', {}),
		node('ac-param', 'setanimparam', { param: 'speed', value: 1 })
	];
	const edges = [
		edge('ac-click', 'ac-msel'),
		edge('ac-click', 'ac-mt', 'trigger'),
		edge('ac-click', 'ac-os', 'trigger'),
		edge('ac-mt', 'ac-msel'),
		edge('ac-os', 'ac-psel'),
		edge('ac-spin', 'ac-ssel'),
		edge('ac-hspin', 'ac-hsel'),
		edge('ac-orbit', 'ac-osel'),
		edge('ac-click', 'ac-play', 'trigger'),
		edge('ac-play', 'ac-psel'),
		edge('ac-blend', 'ac-psel'),
		edge('ac-param', 'ac-psel')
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

	// 2. Spin reads the shared effect clock on both peers (within a frame or two of the read)
	for (const [name, p] of [['A', A], ['B', B]]) {
		await h.eventually(
			() => poseOf(p, sBox),
			(v) => v && angleGap(v.ry, v.clock) < 0.15,
			`${name}: the Spin's angle is the effect clock's (speed 1)`,
			8000
		);
	}

	// 3. origin: Spin moves the body around the origin (the plain body stays at its base position);
	//    Orbit circles the origin (base + 1 on x) at its radius
	for (const [name, p] of [['A', A], ['B', B]]) {
		await h.eventually(
			() => poseOf(p, hBox),
			(v) => v && Math.abs(v.p[0] - hBase[0]) + Math.abs(v.p[2] - hBase[2]) > 0.05 && Math.abs(Math.hypot(v.p[0] - (hBase[0] + 1), v.p[2] - hBase[2]) - 1) < 0.02,
			`${name}: Spin with an origin swings the body around it at one unit`,
			8000
		);
		await h.eventually(
			() => poseOf(p, oBox),
			(v) => v && Math.abs(Math.hypot(v.p[0] - (oBase[0] + 1), v.p[2] - oBase[2]) - 1.5) < 0.02,
			`${name}: Orbit with an origin circles the origin at its radius`,
			8000
		);
	}

	// 1. the click: both logs hold the same stamp; Move To ends at the same pose on both peers
	const ids = ['ac-click'];
	const empty = await logOf(B, ids);
	h.check(empty['ac-click'] === null, `premise: B's log holds no click yet (${JSON.stringify(empty)})`);
	const clicked = await A.page.evaluate((u) => window.__tp.test.v1.flowRuntime.fireObjectClick(u), mBox);
	h.check(clicked === 1, `a click on the box reaches its On Click (${clicked})`);
	let logA = {};
	await h.eventually(
		async () => {
			logA = await logOf(A, ids);
			return { a: logA, b: await logOf(B, ids) };
		},
		({ a, b }) => typeof a['ac-click']?.lastT === 'number' && JSON.stringify(a) === JSON.stringify(b),
		'both trigger logs hold the click, entry for entry',
		15000
	);
	const ends = [];
	for (const [name, p] of [['A', A], ['B', B]]) {
		let end = null;
		await h.eventually(
			async () => (end = await poseOf(p, mBox)),
			(v) => v && Math.abs(v.p[1] - (mBefore.p[1] + 2)) < 0.01,
			`${name}: Move To lifted its box by 2 from the click`,
			8000
		);
		ends.push(end.p);
	}
	h.check(JSON.stringify(ends[0]) === JSON.stringify(ends[1]), `Move To ends at the same pose on both peers (${JSON.stringify(ends)})`);
	const idleAfter = await poseOf(B, idle);
	h.check(JSON.stringify(idleAfter.p) === JSON.stringify(idleBefore.p), `the unwired box is left alone (${JSON.stringify(idleAfter.p)})`);

	// 4. the players ran their pairs every frame through all of the above with nothing thrown
	await A.page.waitForTimeout(600);
	const errs = [...h.pageErrors(A), ...h.pageErrors(B)];
	h.check(errs.length === 0, `no page errors on either peer (${JSON.stringify(errs.slice(0, 2))})`);
	await h.finish(browser);
});
