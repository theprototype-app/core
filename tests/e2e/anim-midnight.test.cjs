// The Animation states graph across 00:00 UTC, two peers. The stamps are seconds of the UTC day, so before the
// repair a parameter set just before midnight refused every later set, and a state entered before it was never left.
// Both pages run on a clock moved by the SAME amount; midnight is a few seconds away when the test begins.
const h = require('./helpers.cjs');

const DAY = 86400000;
/** move a page's clock (0 = the real one) @param {any} page @param {number} shift */
const setShift = (page, shift) =>
	page.evaluate((shift) => {
		if (!window.__realNow) {
			window.__realNow = Date.now.bind(Date);
			Date.now = () => window.__realNow() + window.__shift;
		}
		window.__shift = shift;
	}, shift);
/** the shift that puts midnight `secs` seconds from now @param {number} secs */
const untilMidnight = (secs) => DAY - (Date.now() % DAY) - secs * 1000;
const reading = (page, uuid) =>
	page.evaluate((uuid) => {
		const s = window.__tp.test.v1;
		const r = s.animGraphRuntime.animGraphReading(uuid);
		return { state: r?.state ?? null, weights: s.animatedImports.poseDriverOf(uuid)?.weights ?? null, clock: s.moduleSDK.runtimeNow() };
	}, uuid);
const set = (page, uuid, name, value) => page.evaluate(({ uuid, name, value }) => window.__tp.test.v1.animGraphRuntime.setAnimParam(uuid, name, value), { uuid, name, value });
const fire = (page, uuid, name) => page.evaluate(({ uuid, name }) => window.__tp.test.v1.animGraphRuntime.fireAnimTrigger(uuid, name), { uuid, name });

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	const early = untilMidnight(1800);
	for (const p of [A, B]) await setShift(p.page, early);
	await h.connect(B, A);

	const uuid = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const knight = await (await fetch('/avatars/knight.glb')).arrayBuffer();
		const id = await s.fileHandler.importFile(new File([knight], 'knight.glb'), 'Knight');
		const clips = await (await fetch('/avatars/clips.glb')).arrayBuffer();
		const items = await s.explorer.importFiles([new File([clips], 'clips.glb')], null);
		for (const want of ['Idle', 'Walking_A', 'Running_A']) s.clipAssets.assignClipAsset(id, { hash: items.find((i) => i.name.endsWith(want + '.tpanim')).hash, name: want });
		return id;
	});
	for (const p of [A, B]) await h.eventually(() => p.page.evaluate((uuid) => window.__tp.test.v1.animatedImports.clipInfo(uuid).filter((c) => c.asset).length, uuid), (n) => n === 3, `three clips bound on ${p.name ?? (p === A ? 'A' : 'B')}`, 30000);
	await A.page.evaluate(
		(uuid) =>
			window.__tp.test.v1.animatedImports.setAnimGraph(uuid, {
				params: [{ name: 'fly', type: 'bool' }, { name: 'go', type: 'trigger' }],
				states: [{ id: 'sit', clip: 'Idle' }, { id: 'fly', clip: 'Walking_A' }, { id: 'run', clip: 'Running_A' }],
				transitions: [
					{ from: 'sit', to: 'fly', fade: 0.3, when: [{ param: 'fly', op: 'true' }] },
					{ from: 'fly', to: 'sit', fade: 0.3, when: [{ param: 'fly', op: 'false' }] },
					{ from: 'sit', to: 'run', fade: 0.3, when: [{ param: 'go', op: 'trigger' }] }
				],
				entry: 'sit'
			}),
		uuid
	);
	const both = async (state, clip, label, timeout = 10000) => {
		for (const [n, p] of [['A', A], ['B', B]]) await h.eventually(() => reading(p.page, uuid), (r) => r.state === state && r.weights?.[clip] > 0.99, `${label} (${n})`, timeout);
	};
	await both('sit', 'Idle', 'the graph runs: it sits', 20000);

	const late = untilMidnight(12);
	for (const p of [A, B]) await setShift(p.page, late);
	h.check(await set(A.page, uuid, 'fly', true), 'before midnight: told to fly');
	await both('fly', 'Walking_A', 'before midnight: it flies', 8000);
	const before = await reading(B.page, uuid);
	h.check(before.clock > 86380, `premise: that was before midnight (${before.clock.toFixed(1)} s of the day)`);

	for (const [n, p] of [['A', A], ['B', B]]) await h.eventually(() => reading(p.page, uuid), (r) => r.clock > 0.5 && r.clock < 600, `the day turned on ${n}`, 20000);
	await both('fly', 'Walking_A', 'after midnight: it still flies');
	h.check(await set(A.page, uuid, 'fly', false), 'after midnight: told to land');
	await both('sit', 'Idle', 'after midnight: it lands, for both');

	// an order from before midnight that arrives only now: both keep the newer one
	await A.page.evaluate((uuid) => {
		let peer;
		window.__tp.test.v1.peers.subscribe((p) => (peer = p))();
		peer.send({ type: 'objectparams', parameter: 'animParam', uuid, name: 'fly', value: true, at: 86399.5 });
	}, uuid);
	await B.page.waitForTimeout(1500);
	const kept = await reading(B.page, uuid);
	h.check(kept.state === 'sit', `an older order that arrives late is refused on B (${kept.state})`);

	// the import left the model selected on A, and a selected object takes no changes from others
	await A.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());
	await h.eventually(() => B.page.evaluate((uuid) => {
		let l;
		window.__tp.test.v1.lockedObjects.subscribe((x) => (l = x))();
		return l.some((r) => r[1] === uuid);
	}, uuid), (v) => v === false, 'the model is free for B');
	await fire(B.page, uuid, 'go');
	await both('run', 'Running_A', 'after midnight: a trigger fired by B works for both');
	await h.finish(browser);
});
