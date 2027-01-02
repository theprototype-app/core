// LIB-01 (c) + (d) — SCENE CODE IS THE SAME ON EVERY DEVICE. The guest realm holds no Math.random, Date or
// performance; code rolls with random() / random(key), seeded from ONE session seed (in the save and on the wire)
// and the node's id. On real pages:
//   1. a value Script calling random() gives a number in [0, 1) that holds still from frame to frame; a second node
//      with the SAME code rolls a different number (the node id is in the seed); random(key) is one number per key
//   2. Math['random'], Date.now and performance.now each end in a badge that names what to use, on both pages
//   3. a LATE joiner (B joins after A's nodes ran) reads the very same numbers, and shows the same badge
//   4. the save carries the seed: a fresh page that loads it rolls A's numbers. Counterfactual: the same save
//      WITHOUT its seed rolls something else on that page
//   5. the AI: create_flow_nodes through a connector tab with a Script that calls random(): accepted, it runs,
//      and B rolls the same number; update_flow_nodes swaps the code for Math.random and the badge says so
// Run: APP_URL='https://theprototype.app:8330/' npm run e2e -- code-determinism
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const node = (id, type, data, x = 0, y = 0) => ({ id, type, position: { x, y }, data: { type, ...data }, class: 'w-[150px]' });
const OUT = [{ name: 'v', type: 'number' }, { name: 'k', type: 'number' }, { name: 'k2', type: 'number' }, { name: 'again', type: 'number' }];
const ROLL = "return { v: random(), k: random('door'), k2: random('window'), again: random('door') };";

const addNodes = (peer, nodes) =>
	peer.page.evaluate((nodes) => {
		window.__tp.test.v1.flowNodes.update((n) => [...n, ...nodes]);
		return new Promise((resolve) => {
			window.__tp.test.v1.peers.subscribe((peer) => {
				nodes.forEach((node) => peer?.send({ type: 'nodecreate', node }));
				resolve(null);
			})();
		});
	}, nodes);
const handles = (peer, id) =>
	peer.page.evaluate((id) => new Promise((r) => window.__tp.test.v1.flowValues.subscribe((v) => r(v[id]?.__handles ?? null))()), id);
const readError = (peer, id) =>
	peer.page.evaluate((id) => new Promise((r) => window.__tp.test.v1.scriptErrors.subscribe((m) => r(m[id] ?? null))()), id);
const seedOf = (peer) => peer.page.evaluate(() => window.__tp.test.v1.sessionSeed.sessionSeedState()?.value ?? null);
const unit = (n) => typeof n === 'number' && n >= 0 && n < 1;
const short = (x) => JSON.stringify(x).slice(0, 300);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	// ---- 1: A alone ---------------------------------------------------------------------------------------------
	await addNodes(A, [
		node('r1', 'script', { code: ROLL, outputs: OUT }),
		node('r2', 'script', { code: ROLL, outputs: OUT }, 200),
		node('bad1', 'script', { code: "return { v: Math['random']() };", outputs: [OUT[0]] }, 400),
		node('bad2', 'script', { code: 'return { v: Date.now() };', outputs: [OUT[0]] }, 600),
		node('bad3', 'script', { code: 'return { v: performance.now() };', outputs: [OUT[0]] }, 800)
	]);
	await h.eventually(() => handles(A, 'r1'), (v) => v && unit(v.v) && unit(v.k) && unit(v.k2), 'A: random() and random(key) give numbers in [0, 1)');
	const a1 = await handles(A, 'r1');
	await A.page.waitForTimeout(600);
	const a1later = await handles(A, 'r1');
	h.check(short(a1) === short(a1later), `A: the numbers hold still from frame to frame (${short(a1)})`);
	h.check(a1.k === a1.again && a1.k !== a1.k2 && a1.k !== a1.v, 'A: random(key) is one number per key, and differs between keys');
	await h.eventually(() => handles(A, 'r2'), (v) => v && unit(v.v), 'A: the second node runs');
	const a2 = await handles(A, 'r2');
	h.check(a2.v !== a1.v && a2.k !== a1.k, `A: the same code in another node rolls another number (${a1.v} / ${a2.v})`);
	h.check(typeof (await seedOf(A)) === 'number', 'A: the session holds a seed once code ran');

	// ---- 2: the realm's badges ------------------------------------------------------------------------------------
	const BADGES = [
		['bad1', /Math\.random is not available/, /random\(\)/],
		['bad2', /Date(\.now)? is not available/, /time/],
		['bad3', /performance(\.now)? is not available/, /time/]
	];
	for (const [id, what, use] of BADGES)
		await h.eventually(() => readError(A, id), (e) => typeof e === 'string' && what.test(e) && use.test(e), `A: ${id} shows a badge that names what to use (${what.source})`);

	// ---- 3: a late joiner -----------------------------------------------------------------------------------------
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await h.eventually(() => handles(B, 'r1'), (v) => v && short(v) === short(a1), `B (joined late): r1 rolls A's numbers (${short(a1)})`);
	await h.eventually(() => handles(B, 'r2'), (v) => v && short(v) === short(a2), "B (joined late): r2 rolls A's numbers");
	h.check((await seedOf(B)) === (await seedOf(A)), 'B holds the seed A wrote');
	h.check(short(await handles(A, 'r1')) === short(a1), "A's numbers did not change when B joined");
	for (const [id, what] of BADGES) await h.eventually(() => readError(B, id), (e) => typeof e === 'string' && what.test(e), `B: ${id} shows the same badge`);

	// ---- 4: save, load on a fresh page ------------------------------------------------------------------------------
	const payload = await A.page.evaluate(() => JSON.parse(JSON.stringify(window.__tp.test.v1.sessions.buildSessionPayload('determinism'))));
	h.check(payload.seed === (await seedOf(A)), `the save carries the seed (${payload.seed})`);
	const C = await h.setupPage(browser, 'C');
	const bare = { ...payload };
	delete bare.seed;
	await C.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p, { backup: false }), bare);
	await h.eventually(() => handles(C, 'r1'), (v) => v && unit(v.v), 'C: the save without its seed still runs');
	const c0 = await handles(C, 'r1');
	h.check(c0.v !== a1.v, `counterfactual: without the seed in the save, C rolls something else (${c0.v} / ${a1.v})`);
	await C.page.evaluate((p) => window.__tp.test.v1.sessions.applySession(p, { backup: false }), payload);
	await h.eventually(() => handles(C, 'r1'), (v) => v && short(v) === short(a1), "C: the save with its seed rolls A's numbers");
	await h.eventually(() => handles(C, 'r2'), (v) => v && short(v) === short(a2), "C: and the second node's too");
	h.check((await seedOf(C)) === payload.seed, "C holds the save's seed");

	// ---- 5: the AI writes the same code ---------------------------------------------------------------------------
	await A.page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(A.page);
	await installProvider(A.page);
	await A.page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'A: the connector tab is connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'q' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const AI_CODE = "return { v: random('ai') };";
	const made = await call('create_flow_nodes', { graph: 'scene', text: `n1 = script {code: ${JSON.stringify(AI_CODE)}, outputs: ${JSON.stringify([OUT[0]])}}` });
	h.check(!made?.error && made?.type !== 'error', `create_flow_nodes accepts a Script that calls random() (${short(made)})`);
	const aiId = await A.page.evaluate((code) => new Promise((r) => window.__tp.test.v1.flowNodes.subscribe((n) => r(n.find((x) => x.data?.code === code)?.id ?? null))()), AI_CODE);
	h.check(!!aiId, `the AI's Script node is in the scene graph (${aiId})`);
	await h.eventually(() => handles(A, aiId), (v) => v && unit(v.v), "A: the AI's node rolls a number");
	const ai = await handles(A, aiId);
	await h.eventually(() => handles(B, aiId), (v) => v && v.v === ai.v, `B rolls the same number for the AI's node (${ai.v})`);
	h.check(!(await readError(A, aiId)), "the AI's node has no badge");
	const up = await call('update_flow_nodes', { graph: 'scene', updates: [{ id: aiId, data: { code: 'return { v: Math.random() };' } }] });
	h.check(!up?.error && up?.type !== 'error', `update_flow_nodes accepted (${short(up)})`);
	await h.eventually(() => readError(A, aiId), (e) => typeof e === 'string' && /Math\.random is not available/.test(e), 'Math.random written by the AI gets the same badge');
	await h.eventually(() => readError(B, aiId), (e) => typeof e === 'string' && /Math\.random is not available/.test(e), 'and B shows it too');

	h.check(h.pageErrors(A).length === 0, 'no page errors on A (' + short(h.pageErrors(A)) + ')');
	h.check(h.pageErrors(B).length === 0, 'no page errors on B');
	await h.finish(browser);
});
