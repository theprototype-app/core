// 81 X5: editor fly mode. Shift+F turns it on (HUD chip, W A S D fly, the wheel sets the speed),
// Enter / Shift+F / Esc leave with the view kept. Mouse look needs pointer lock, which the remote
// browser may refuse: the keys must fly either way, so look itself is a unit test (flyMode.test.js).
const h = require('./helpers.cjs');

const camPos = (page) =>
	page.evaluate(
		() => new Promise((r) => window.__tp.test.v1.globalCamera.subscribe((c) => r(c?.position?.toArray()))())
	);
const mode = (page) =>
	page.evaluate(
		() =>
			new Promise((r) => {
				const f = window.__tp.test.v1.flyMode;
				f.flyModeOn.subscribe((on) => f.flySpeed.subscribe((speed) => r({ on, speed }))())();
			})
	);
const moved = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
const fly = async (page, ms) => {
	const before = await camPos(page);
	await page.keyboard.down('KeyW');
	await page.waitForTimeout(ms);
	await page.keyboard.up('KeyW');
	await page.waitForTimeout(200);
	return moved(before, await camPos(page));
};

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	h.check((await mode(page)).on === false, '§0 fly mode starts off');
	await page.keyboard.press('Shift+KeyF');
	await h.eventually(() => mode(page), (m) => m.on === true, '§1 Shift+F turns fly mode on', 8000);
	await page.locator('#fly-mode-hud').waitFor({ state: 'visible', timeout: 8000 });
	h.check(true, '§1 the speed chip shows');

	// the pointer lock must not start PLAY (a locked canvas is play mode's own signal)
	const playing = await page.evaluate(() => new Promise((r) => window.__tp.test.v1.isLocked.subscribe((v) => r(v))()));
	h.check(playing !== true, `§1 fly mode does not start play (isLocked ${playing})`);
	const slow = await fly(page, 500);
	h.check(slow > 0.1, `§2 W flies in fly mode (moved ${slow.toFixed(2)})`);

	for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100);
	await page.waitForTimeout(300);
	const m = await mode(page);
	h.check(m.speed > 2, `§3 the wheel raised the speed (${m.speed})`);
	const quick = await fly(page, 500);
	h.check(quick > slow * 1.5, `§3 ... and the same key flies faster (${slow.toFixed(2)} -> ${quick.toFixed(2)})`);

	const kept = await camPos(page);
	await page.keyboard.press('Enter');
	await h.eventually(() => mode(page), (s) => s.on === false, '§4 Enter leaves fly mode', 8000);
	h.check(moved(kept, await camPos(page)) < 0.05, '§4 ... the view is kept');
	h.check((await page.locator('#fly-mode-hud').count()) === 0, '§4 ... the chip is gone');

	await page.keyboard.press('Shift+KeyF');
	await h.eventually(() => mode(page), (s) => s.on === true, '§5 Shift+F turns it on again', 8000);
	await page.keyboard.press('Shift+KeyF');
	await h.eventually(() => mode(page), (s) => s.on === false, '§5 Shift+F turns it off', 8000);

	h.check(h.pageErrors(A).length === 0, 'no page errors');
	await h.finish(browser);
});
