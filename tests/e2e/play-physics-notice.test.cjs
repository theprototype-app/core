// Play entry holds the walker until the physics world has stepped. A slow device says why it cannot move:
// the Play notice comes up after a short wait and leaves when the world is there. Play's sim start is
// held back here (scenePhysics / physics imports are not touched: the walker is put in its own 'wait' state).
const h = require('./helpers.cjs');

const setSource = (page, source) =>
	page.evaluate((s) => window.__tp.test.v1.charController.walkerState.set({ vy: 0, grounded: false, ground: 0, source: s }), source);
const notice = (page) => page.evaluate(() => document.querySelector('#play-notice[data-notice="world-loading"] .pn-text')?.textContent ?? '');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await setSource(page, 'wait');
	h.check((await notice(page)) === '', 'no notice for a wait too short to see');
	await h.eventually(() => notice(page), (t) => /Loading physics/.test(t), 'a long wait says physics is loading', 5000);
	await setSource(page, 'rapier');
	await h.eventually(() => notice(page), (t) => t === '', 'the notice leaves when the world is there', 5000);
	await h.leavePlay(A);
	await h.finish(browser);
});
