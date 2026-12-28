// 2.11 SCREEN SHAPE: a game reads the SHAPE of this player's screen (never its size), through the fake relay
// (the AI's tools: update_objects camera.uprightFov, play_mode status and check).
//   1. a wide screen reads wide; turning the phone reads upright, and On Screen Shape pulses
//   2. a camera with an upright angle uses it in Play on an upright screen only, its own again when wide
//   3. two players with different screens each read their own
//   4. a camera with no upright angle (every scene before 2.11) is unchanged on an upright screen
// Run: APP_URL='https://localhost:6370/' npm run e2e -- screen-shape
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } } });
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
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const status = async () => (await call('play_mode', { do: 'status' }))?.result?.screen;

	console.log('\n=== 1. the shape, and turning the phone ===');
	const wide = await status();
	h.check(wide?.shape === 'wide' && wide.aspect === 1.8 && Object.keys(wide).join() === 'shape,aspect', `a 1280x720 screen reads wide 1.8 and no pixels (${short(wide)})`);
	const flow = await call('create_flow_nodes', { graph: 'scene', text: 'r = screenshape {read: "upright"}\ne = onscreenshape\nc = counter\ne -> c' });
	const ids = Object.fromEntries((flow?.result?.created ?? []).map((n) => [n.type, n.id]));
	h.check(!!ids.screenshape && !!ids.onscreenshape, `premise: the two nodes are made (${short(flow)})`);
	const value = () => page.evaluate((id) => window.__tp.test.v1.flowRuntime.nodeValueOf(id), ids.screenshape);
	const stamp = () => page.evaluate((id) => window.__tp.test.v1.flowRuntime.nodeTriggerStamp(id), ids.onscreenshape);
	await h.eventually(value, (v) => v === 0, 'Screen Shape reads 0 on a wide screen', 10000);
	const before = await stamp();
	h.check(before === null || before === undefined, `no pulse before the screen changed (${before})`);
	await page.setViewportSize({ width: 390, height: 844 });
	await h.eventually(value, (v) => v === 1, 'Screen Shape reads 1 upright', 10000);
	await h.eventually(stamp, (v) => typeof v?.stamp === 'number', 'On Screen Shape pulsed', 10000);
	const upright = await status();
	h.check(upright?.shape === 'upright' && upright.aspect === 0.45, `the AI reads upright 0.45 (${short(upright)})`);

	console.log('\n=== 2. the camera angle in Play ===');
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create Camera'));
	const cam = await h.eventually(
		() => page.evaluate(() => window.__tp.test.v1.cameraObjects.listCameraObjects().map((o) => o.uuid)[0] ?? null),
		(v) => !!v, 'premise: a camera', 10000
	).then(() => page.evaluate(() => window.__tp.test.v1.cameraObjects.listCameraObjects()[0].uuid));
	const set = await call('update_objects', { updates: [{ uuid: cam, set: { 'camera.uprightFov': 80 } }] });
	const spec = () => page.evaluate((u) => window.__tp.test.v1.cameraObjects.cameraSpec(window.__tp.test.v1.cameraObjects.findCameraObject(u)), cam);
	h.check((await spec()).uprightFov === 80, `the AI set the upright angle (${short(set)})`);
	const shown = () => page.evaluate(() => window.__cameraPreviewDebug?.().fov ?? null);
	const ownFov = (await spec()).fov;
	const enter = () => page.evaluate((u) => window.__tp.test.v1.cameraPreview.startCameraPreview(u), cam);
	// start Play: it asks the person first, answered Always as they would
	const ask = await call('play_mode', { do: 'start' });
	if (ask?.result?.needsConfirm) {
		const btn = page.locator('button', { hasText: /^\s*Always\s*$/ }).last();
		if (!(await btn.isVisible().catch(() => false)) || !(await h.pressArmed(btn, { timeout: 5000 })))
			await page.evaluate(() => window.__tp.test.v1.personAsk.answerNewestAsk('Always'));
		await call('play_mode', { do: 'start', confirmId: ask.result.confirmId, wait: 30 });
	}
	await h.eventually(() => page.evaluate(() => { let v; window.__tp.test.v1.isLocked.subscribe((x) => (v = x))(); return v; }), (v) => v === true, 'in Play', 15000);
	await enter();
	await h.eventually(shown, (v) => v === ownFov, `wide: the camera's own angle ${ownFov}`, 10000);
	await page.setViewportSize({ width: 390, height: 844 });
	await h.eventually(shown, (v) => v === 80, 'upright: the upright angle', 10000);
	await page.setViewportSize({ width: 844, height: 390 });
	await h.eventually(shown, (v) => v === ownFov, 'turned back: its own angle', 10000);
	h.check((await spec()).fov === ownFov, 'the marker keeps its own angle (nothing written)');

	console.log('\n=== 4. a camera with no upright angle is unchanged ===');
	await page.evaluate((u) => window.__tp.test.v1.cameraObjects.setCameraFor(u, { uprightFov: 0 }), cam);
	await page.setViewportSize({ width: 390, height: 844 });
	await h.sleep(800);
	h.check((await shown()) === ownFov, `upright with no upright angle: ${ownFov}`);
	await call('play_mode', { do: 'stop' });

	console.log('\n=== 3. two players, two screens ===');
	await page.setViewportSize({ width: 1280, height: 720 });
	const B = await h.setupPage(browser, 'B', { context: { viewport: { width: 1280, height: 720 } } });
	await h.connect(B, A);
	await B.page.setViewportSize({ width: 390, height: 844 });
	const ofB = () => B.page.evaluate((id) => window.__tp.test.v1.flowRuntime.nodeValueOf(id), ids.screenshape);
	await h.eventually(ofB, (v) => v === 1, 'B (upright) reads 1', 30000);
	await h.eventually(value, (v) => v === 0, 'A (wide) reads 0 at the same time', 10000);

	await h.finish(browser);
});
