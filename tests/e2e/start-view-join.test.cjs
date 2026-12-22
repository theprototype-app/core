// fix-speed-view — A GUEST OPENS ON THE SCENE'S OPENING VIEW. The view an author or an AI chose (Configure Scene, or
// game_setup {play_camera: {openingView}}) was applied only when a FILE opened: a browser that joined the session by its
// link stayed on the default view.
//   1  an agent sets the opening view on the host's scene; nobody's camera moves
//   2  a fresh browser joins: its camera stands on that view, with no "Back to start view" button
//   3  a view set after the join moves neither page
//   4  the host's scene saved to a file carries the view as its camera
// Run: e2e-slot --dev <tree> 5982 -- node tests/e2e/start-view-join.test.cjs
const h = require('./helpers.cjs');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');
const VIEW = { position: [6, 2.5, 3], target: [0, 1, -1] };
const LATER = { position: [-3, 7, -9], target: [1, 0, 1] };

const pose = (P) =>
	P.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const g = (x) => { let v; x.subscribe((y) => (v = y))(); return v; };
		return { position: g(s.globalCamera).position.toArray(), target: g(s.orbitControls).target.toArray() };
	});
const on = (p, v) => ['position', 'target'].every((k) => p[k].every((n, i) => Math.abs(n - v[k][i]) < 0.02));
const said = (p) => JSON.stringify([p.position, p.target].map((a) => a.map((n) => Math.round(n * 100) / 100)));

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1000, height: 700 } } });
	const before = await pose(A);
	let changed = 0;
	const agent = await startBridge([BASE + '/#' + A.id], () => changed++);
	await h.approveButton(A.page).click({ timeout: 120000 });
	await h.eventually(async () => changed, (n) => n > 0, 'the agent is in', 60000);
	const tool = async (name, args) => json(await call(agent.client, name, args));
	await h.eventually(() => tool('status', {}), (s) => s.joined && !s.loading, 'the agent has the scene', 60000);
	await tool('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'Box', position: [0, 0.5, 0] }] });
	const set = await tool('set_play_camera', { mode: 'none', openingView: VIEW });
	h.check(!!set.openingView, '1. the agent sets the opening view');
	const onHost = () => A.page.evaluate(() => { let v; window.__tp.test.v1.scenePhysics.scenePhysicsState_.subscribe((x) => (v = x))(); return v.startView ?? null; });
	await h.eventually(onHost, (v) => JSON.stringify(v) === JSON.stringify(VIEW), '1. the host has it', 10000);
	h.check(on(await pose(A), before), '1. and the host\'s own camera did not move');

	const B = await h.setupPage(browser, 'B', { context: { viewport: { width: 1000, height: 700 } } });
	h.check(!on(await pose(B), VIEW), '2. the fresh browser starts on the default view (' + said(await pose(B)) + ')');
	await h.connect(B, A);
	const seen = await pose(B);
	h.check(on(seen, VIEW), '2. after joining it stands on the opening view (' + said(seen) + ')');
	h.check((await B.page.locator('#start-view-back').count()) === 0, '2. and offers no way back: it is there');

	await tool('set_play_camera', { mode: 'none', openingView: LATER });
	await h.eventually(onHost, (v) => JSON.stringify(v) === JSON.stringify(LATER), '3. another view is set', 10000);
	await B.page.waitForTimeout(800);
	h.check(on(await pose(B), VIEW), '3. the guest\'s camera stays where it was');
	h.check(on(await pose(A), before), '3. and so does the host\'s');

	const saved = await A.page.evaluate(() => window.__tp.test.v1.sessions.buildSessionPayload('x').camera);
	h.check(on(saved, LATER), '4. a saved scene opens on the view the author chose (' + said(saved) + ')');

	await bounded(agent.client.close().catch(() => {}), 10000);
	await h.finish(browser);
});
