// PLAY ENDS WHEN IT IS TOLD TO, on a phone and with a lock of somebody else's, and a touch screen never says Esc.
//   1. a possessed object with mouse look locks the page's pointer: one stop ends Play all the same, and the lock is gone
//   2. a stop on a phone ends it at once, and so does the connected AI's own (a real connector tab, the fake relay)
//   3. what is on the screen of a phone names no Esc: in Play, with the AI's own line, with a tool that waits for a tap
//   APP_URL=https://localhost:7284/ node tests/e2e/play-stop-touch.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const playing = (page) =>
	page.evaluate(() => {
		let v;
		window.__tp.test.v1.isLocked.subscribe((x) => (v = x))();
		return v;
	});
const start = async (page, name) => {
	await page.evaluate(() => window.__tp.test.v1.playMode.requestPlay({ flat: true, asIs: true }));
	await h.eventually(() => playing(page), (v) => v === true, name, 10000);
};
const said = (page) => page.evaluate(() => document.body.innerText.split('\n').filter((l) => /\bEsc\b/.test(l)));

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });

	// ---- 1, on a computer. A browser without a screen gives no lock, so the page's lock is a stand-in: whoever asks
	//      gets it, and the browser tells everybody a moment after it was let go
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 1000, height: 700 } } });
	await page.evaluate(() => {
		const S = window.__tp.test.v1;
		S.commandsHandler.sceneCommand('/create box');
		S.objectActions.deselectObject();
		let holder = null;
		const tell = () => setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')), 30);
		Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => holder });
		document.exitPointerLock = () => ((holder = null), tell());
		// Play itself gets no lock here: the possessed object's is the only one
		HTMLCanvasElement.prototype.requestPointerLock = () => Promise.reject(new Error('refused'));
		window.__lockPage = () => ((holder = document.body), tell());
	});
	await start(page, '1. Play runs');
	await page.evaluate(() => window.__lockPage());
	await h.eventually(() => page.evaluate(() => document.pointerLockElement === document.body), (v) => v, '1. premise: the page holds the pointer, as mouse look does', 8000);
	await page.evaluate(() => window.__tp.test.v1.playMode.exitPlay());
	await h.eventually(() => playing(page), (v) => v === null, '1. one stop ends Play', 1500);
	await h.eventually(() => page.evaluate(() => document.pointerLockElement === null), (v) => v, '1. and lets go of the pointer', 3000);
	await start(page, '1. Play starts again');
	await page.waitForTimeout(500);
	h.check((await playing(page)) === true, '1. and stays: the old lock ending does not end it');
	await page.evaluate(() => window.__tp.test.v1.playMode.exitPlay());

	// ---- 2, 3, on a phone
	const P = await h.setupPage(browser, 'P', { context: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } });
	const p = P.page;
	await start(p, '2. Play runs on a phone');
	await p.waitForTimeout(400);
	h.check((await said(p)).length === 0, `3. in Play nothing says Esc (${(await said(p)).join(' | ')})`);
	const t = await p.evaluate(async () => {
		const t0 = performance.now();
		window.__tp.test.v1.playMode.exitPlay();
		let v;
		window.__tp.test.v1.isLocked.subscribe((x) => (v = x))();
		return { v, ms: performance.now() - t0 };
	});
	h.check(t.v !== true, `2. a stop ends it at once (${t.ms.toFixed(1)} ms)`);
	const shown = await p.evaluate(async () => {
		const S = window.__tp.test.v1;
		S.captureStack.pushCapture({ id: 'test-esc', label: 'Adding path points', hint: 'Click the scene to add points to the end · Esc to stop', onExit: () => {} });
		await new Promise((r) => setTimeout(r, 600));
		return document.body.innerText;
	});
	h.check(/Adding path points/i.test(shown), '3. premise: the tool that waits for a tap says so');
	h.check((await said(p)).length === 0, `3. and names no Esc (${(await said(p)).join(' | ')})`);
	await p.evaluate(() => window.__tp.test.v1.captureStack.popCapture?.('test-esc'));

	// the connected AI starts it and stops it
	await p.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(p);
	await installProvider(p);
	await p.locator('#connect-claude-switch').dispatchEvent('click');
	await h.eventually(() => connectorPhase(P), (v) => v === 'connected', '2. premise: an AI is connected on the phone', 20000);
	relay.call('ask', 'play_mode', { do: 'start' }, 'edit');
	const ask = await relay.answer('ask', 20000);
	await p.evaluate(() => window.__tp.test.v1.personAsk.answerNewestAsk('This time'));
	relay.call('go', 'play_mode', { do: 'start', confirmId: ask?.result?.confirmId, wait: 10 }, 'edit');
	const went = await relay.answer('go', 30000);
	h.check(went?.result?.playing === true && (await playing(p)) === true, `2. it starts Play once the person says yes (${JSON.stringify(went).slice(0, 160)})`);
	await h.eventually(() => p.evaluate(() => document.body.innerText), (t) => /started Play/.test(t), '3. premise: its line is on the screen', 8000);
	h.check((await said(p)).length === 0, `3. and its line names no Esc (${(await said(p)).join(' | ')})`);
	relay.call('stop', 'play_mode', { do: 'stop' }, 'edit');
	const stopped = await relay.answer('stop', 20000);
	h.check(!stopped?.error && stopped?.result?.changed === true && (await playing(p)) !== true, `2. its stop ends Play (${JSON.stringify(stopped).slice(0, 200)})`);
	await h.finish(browser);
});
