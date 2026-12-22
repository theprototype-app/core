// ai-wait-undo: WHAT YOU DO WHILE AN AI APP WAITS FOR YOUR ANSWER IS YOUR OWN UNDO STEP. A connected app asks to change
// the sky and waits ({confirmId, wait}); the person builds by hand while the question is on screen:
//   1  the hand-made box is on the undo stack at once, as the person's step; after Allow the sky is the app's own step;
//      the app's history takes back the sky and leaves the box; the person's Undo then takes back the box
//   2  nobody answers in time: the box is still the person's step, no step carries the app's name
//   3  through the agent package (a guest agent, the host is asked): the host builds while the agent waits, Allow, and the
//      agent's own undo takes back its sky, never the host's box
// Counterfactual: without the fix 1 has no step during the wait and one step "Claude ...: set_sky" with both in it after
// it, and 2 has the box in a step with the app's name.
// Run: APP_URL=https://theprototype.app:<port>/ e2e-slot -- node tests/e2e/ai-wait-undo.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const { hostWithAgent } = require('./lib/agentExport.cjs');

const short = (x) => String(JSON.stringify(x ?? null)).slice(0, 320);
const SKY = /change the whole scene: the sky/;
const steps = (page) =>
	page.evaluate(() => {
		let s;
		window.__tp.test.v1.history.undoStack.subscribe((x) => (s = x))();
		return s.map((e) => ({ kind: e.kind, label: e.label ?? null, by: e.by ?? null, n: Array.isArray(e.entries) ? e.entries.length : 0 }));
	});
const exposure = (page) =>
	page.evaluate(() => {
		let v;
		window.__tp.test.v1.environment.environment.subscribe((s) => (v = s.exposure))();
		return v;
	});
/** the person adds a box by hand; its uuid */
const handBox = (page, x) => page.evaluate((x) => window.__tp.test.v1.addObjects.spawnAtPoint('/create Box 0.3 0.3 0.3', [x, 0.15, 3])?.uuid ?? null, x);
const has = (page, uuid) =>
	page.evaluate((u) => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return !!g?.getObjectByProperty('uuid', u);
	}, uuid);
/** the person's own press on the sky question */
const allow = (page) =>
	page.locator('.tp-toast', { hasText: SKY }).last().locator('button', { hasText: /^\s*Allow( once)?\s*$/ }).first().click({ timeout: 20000 });
const near = (a, b) => Math.abs(Number(a) - b) < 0.001;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
	});
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const send = (tool, args) => {
		const id = 'w' + ++seq;
		relay.call(id, tool, args);
		return () => relay.answer(id, 70000);
	};
	const call = (tool, args) => send(tool, args)();
	// the app may take back its own calls: the bytes "Always" on the Undo question writes
	await page.evaluate(() => window.localStorage.setItem('show:grants', '{"Claude":["undo"]}'));

	console.log('\n=== 1. the person builds while the app waits, then allows ===');
	const exp0 = await exposure(page);
	const depth = (await steps(page)).length;
	const ask = await call('set_sky', { exposure: 1.25 });
	h.check(!!ask?.result?.confirmId, 'premise: the sky asks first', short(ask));
	const answer = send('set_sky', { confirmId: ask.result.confirmId, wait: 40 });
	await page.waitForTimeout(1500); // the call is in its wait
	const box = await handBox(page, 1);
	const during = (await steps(page)).slice(depth);
	h.check(during.length === 1 && during[0].by === 'you', '1. the box is the person\'s own step while the question is still open', short(during));
	await allow(page);
	const done = await answer();
	h.check(!done?.error && !done?.result?.error && near(await exposure(page), 1.25), '1. Allow: the sky changed', short(done));
	const after = (await steps(page)).slice(depth);
	h.check(after.length === 2 && after[0].by === 'you' && !after[0].n && /Claude.*set_sky/.test(after[1].label ?? '') && after[1].n === 1, '1. two steps: the person\'s box, then the app\'s sky alone', short(after));
	const back = await call('history', { action: 'undo' });
	await h.eventually(() => exposure(page), (v) => near(v, exp0), '1. the app\'s undo takes back its sky', 10000);
	h.check(await has(page, box), '1. ...and leaves the person\'s box', short(back));
	await page.evaluate(() => window.__tp.test.v1.history.undo());
	h.check(!(await has(page, box)), '1. the person\'s own Undo takes back the box');

	console.log('\n=== 2. nobody answers in time ===');
	const depth2 = (await steps(page)).length;
	const ask2 = await call('set_sky', { exposure: 1.4 });
	const answer2 = send('set_sky', { confirmId: ask2?.result?.confirmId, wait: 4 });
	await page.waitForTimeout(1500);
	const box2 = await handBox(page, 2);
	const r2 = await answer2();
	h.check(r2?.result?.needsConfirm === true, 'premise: the call came back with no answer', short(r2));
	const left = (await steps(page)).slice(depth2);
	h.check(left.length === 1 && left[0].by === 'you' && !/Claude/.test(left[0].label ?? ''), '2. the box is the person\'s step, with no name of the app on it', short(left));
	h.check((await has(page, box2)) && near(await exposure(page), exp0), '2. the box stands and the sky is as it was');
	await A.ctx?.close?.().catch(() => {});

	console.log('\n=== 3. a guest agent (the agent package) waits for the host ===');
	const { A: H, T, close } = await hostWithAgent(browser);
	try {
		const hExp = await exposure(H.page);
		const a3 = await T('set_sky', { exposure: 1.3 });
		h.check(!!a3?.confirmId, 'premise: the host is asked', short(a3));
		const waiting = T('set_sky', { confirmId: a3.confirmId, wait: 40 });
		await H.page.waitForTimeout(1500);
		const box3 = await handBox(H.page, 1);
		await allow(H.page);
		const r3 = await waiting;
		await h.eventually(() => exposure(H.page), (v) => near(v, 1.3), '3. Allow: the sky changed on the host ' + short(r3), 15000);
		const u3 = await T('history', { action: 'undo' });
		await h.eventually(() => exposure(H.page), (v) => near(v, hExp), '3. the agent\'s undo takes back its sky ' + short(u3), 15000);
		h.check(await has(H.page, box3), '3. ...and the host\'s box stays');
	} finally {
		await close();
	}
	await h.finish(browser);
});
