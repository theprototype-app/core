// ON RESTART + RESET PHYSICS, built by a connected AI (the fake relay) in one create_flow_nodes text:
//   1. a crate falls in Play; the Play menu's Restart puts it back at its start, and Play goes on
//   2. it falls again from there (the run was not stopped)
// Run: APP_URL='https://localhost:6370/' npm run e2e -- connector-reset-physics
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit');
		return relay.answer(id, 90000);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 400);

	console.log('\n=== the AI builds it ===');
	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'CrateRP', position: [-6, 8, -4] }] });
	const crate = made?.result?.created?.[0]?.uuid;
	h.check(!!crate, `premise: a crate at 8 m (${short(made)})`);
	const body = await call('set_physics', { updates: [{ uuid: crate, mode: 'dynamic', mass: 1 }] });
	h.check(!body?.error, `premise: it is a dynamic body (${short(body)})`);
	const flow = await call('create_flow_nodes', { graph: 'scene', text: 'r = onrestart\np = resetphysics\nr -> p.trigger' });
	h.check(flow?.result?.created?.length === 2, `On Restart -> Reset Physics from one text (${short(flow)})`);

	console.log('\n=== Restart puts it back, Play goes on ===');
	const height = () => page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.getObjectByProperty('uuid', u).position.y; }, crate);
	const running = () => page.evaluate(() => { let v; window.__tp.test.v1.physics.simulating.subscribe((x) => (v = x))(); return v; });
	await page.evaluate(() => window.__tp.test.v1.playMode.requestPlay({ flat: true }));
	await page.evaluate(async () => { const p = window.__tp.test.v1.physics; let v; p.simulating.subscribe((x) => (v = x))(); if (!v) await p.toggleSimulation({ play: true }); });
	await h.eventually(height, (y) => y < 1, 'the crate fell to the ground', 15000);
	// the highest it stands from the press on: it starts to fall again at once
	await page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); const o = g.getObjectByProperty('uuid', u); window.__top = 0; window.__topTimer = setInterval(() => (window.__top = Math.max(window.__top, o.position.y)), 5); }, crate);
	await page.evaluate(() => window.__tp.test.v1.gameKit.gameShell.restartGame());
	await h.eventually(() => page.evaluate(() => window.__top), (y) => y > 7.5, 'Restart put the crate back at its start', 10000);
	h.check((await running()) === true, 'the physics run goes on');
	await h.eventually(height, (y) => y < 1, 'and it falls again from there', 15000);

	await h.finish(browser);
});
