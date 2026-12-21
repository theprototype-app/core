// 81 X5: editor fly mode. Shift+F turns it on (HUD chip, W A S D fly, the wheel sets the speed),
// Enter / Shift+F / a click leave with the view kept; Esc CANCELS (the camera goes back to where fly mode
// started), also when the browser eats that Esc to release the pointer lock (§7, faked lock). Mouse look needs pointer lock, which the remote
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

	// §6 Esc cancels: the camera goes back exactly where it was when fly mode started
	const start6 = await camPos(page);
	await page.keyboard.press('Shift+KeyF');
	await h.eventually(() => mode(page), (s) => s.on === true, '§6 fly mode on again', 8000);
	const away = await fly(page, 500);
	h.check(away > 0.1, `§6 W flew away (${away.toFixed(2)})`);
	await page.keyboard.press('Escape');
	await h.eventually(() => mode(page), (s) => s.on === false, '§6 Esc leaves fly mode', 8000);
	const back6 = moved(start6, await camPos(page));
	h.check(back6 < 1e-6, `§6 ... and puts the camera back where it started (off by ${back6})`);

	// §7 the pointer-lock path, faked so it does not depend on the browser granting a lock: the browser
	// eats Esc and only a pointerlockchange arrives. Page focused = Esc = cancel; a blur (tab or window
	// switch) at the loss keeps the view. A click while locked keeps the view too.
	await page.evaluate(() => {
		/** @type {any} */ const w = window;
		w.__flyFakeLocked = false;
		Element.prototype.requestPointerLock = function () {
			w.__flyLockEl = this;
			w.__flyFakeLocked = true;
			setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')), 0);
			return Promise.resolve();
		};
		Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => (w.__flyFakeLocked ? w.__flyLockEl : null) });
		w.__flyLoseLock = (/** @type {boolean} */ blur) => {
			w.__flyFakeLocked = false;
			if (blur) window.dispatchEvent(new Event('blur'));
			document.dispatchEvent(new Event('pointerlockchange'));
		};
	});
	const hasFocus = await page.evaluate(() => document.hasFocus());
	const flyLocked = async (label) => {
		const p0 = await camPos(page);
		await page.keyboard.press('Shift+KeyF');
		await h.eventually(() => mode(page), (s) => s.on === true, `${label} fly mode on (fake lock)`, 8000);
		await page.waitForTimeout(100);
		const d = await fly(page, 400);
		h.check(d > 0.1, `${label} W flew away (${d.toFixed(2)})`);
		return { p0, p1: await camPos(page) };
	};
	if (!hasFocus) h.evidenceOnly('§7 lock-loss Esc cancel: this headless page reports no focus, which the pointer-lock path needs (covered by the flyMode unit rows)');
	else {
		const a = await flyLocked('§7a');
		await page.evaluate(() => /** @type {any} */ (window).__flyLoseLock(false));
		await h.eventually(() => mode(page), (s) => s.on === false, '§7a the lost lock (Esc) leaves fly mode', 8000);
		const backA = moved(a.p0, await camPos(page));
		h.check(backA < 1e-6, `§7a ... and cancels: the camera is back (off by ${backA})`);
	}
	const b = await flyLocked('§7b');
	await page.evaluate(() => /** @type {any} */ (window).__flyLoseLock(true));
	await h.eventually(() => mode(page), (s) => s.on === false, '§7b a lock lost to a blur leaves fly mode', 8000);
	const keptB = moved(b.p1, await camPos(page));
	h.check(keptB < 0.05, `§7b ... and keeps the new view (moved ${keptB.toFixed(3)} from it)`);
	await page.waitForTimeout(500); // past the blur grace
	const c = await flyLocked('§7c');
	const vp = page.viewportSize();
	await page.mouse.click(Math.round(vp.width / 2), Math.round(vp.height / 2));
	await h.eventually(() => mode(page), (s) => s.on === false, '§7c a click leaves fly mode', 8000);
	const keptC = moved(c.p1, await camPos(page));
	h.check(keptC < 0.05, `§7c ... and keeps the new view (moved ${keptC.toFixed(3)} from it)`);

	h.check(h.pageErrors(A).length === 0, 'no page errors');
	await h.finish(browser);
});
