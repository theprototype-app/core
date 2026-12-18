// The Towers start menu on a phone, folded and unfolded: a touch screen reads touch hints (thumbs, the Jump
// and Grab buttons), never keys or a headset button; a desktop keeps the keyboard line and the VR line.
// Every line of the menu fits: no text clipped inside its box and nothing outside the screen.
//
// Scene: TOWERS_TPSCENE=<staged games/towers/scene.tpscene> from `node scripts/author-templates.cjs --only towers
// --out <dir>` (the sibling scenes checkout carries the old static hint lines until it is regenerated: SKIP then).
const h = require('./helpers.cjs');
const fs = require('fs');

const TPSCENE = process.env.TOWERS_TPSCENE;
const KEYS = /Space|WASD|click|wheel|\bA jumps|grip|VR:|Desktop:/;

h.run(async () => {
	if (!TPSCENE || !fs.existsSync(TPSCENE)) return h.fixtureMissing('TOWERS_TPSCENE=<staged towers scene.tpscene> (author-templates --only towers --out)');
	const bytes = Array.from(fs.readFileSync(TPSCENE));
	const browser = await h.launch({ args: h.GPU_ARGS });

	const open = async (name, context) => {
		const A = await h.setupPage(browser, name, { context });
		const page = A.page;
		await page.evaluate(async (arr) => {
			const s = window.__tp?.test.v1;
			const payload = await s.sessions.readSessionZip(new Uint8Array(arr).buffer);
			await s.sessions.applySession(payload, { backup: false });
		}, bytes);
		await page.waitForTimeout(2000);
		await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
		await h.eventually(() => page.locator('#hud-layer').textContent(), (t) => /TOWERS/.test(t) && /12 · Summit/.test(t), name + ': the level select renders', 20000);
		await page.waitForTimeout(600);
		return page;
	};
	/** every text line of the menu: its words, whether it is clipped in its box, whether it leaves the screen */
	const lines = (page) =>
		page.evaluate(() => {
			const vw = innerWidth, vh = innerHeight;
			return [...document.querySelectorAll('#hud-layer .hud-text')]
				.map((el) => ({ el, r: el.getBoundingClientRect() }))
				.filter(({ el, r }) => el.textContent.trim() && r.width > 0 && r.height > 0)
				.map(({ el, r }) => ({
					t: el.textContent.trim().slice(0, 60),
					clipped: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
					off: r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5
				}));
		});

	const desk = await open('desk', { viewport: { width: 1280, height: 720 } });
	const dt = (await desk.locator('#hud-layer').textContent()) ?? '';
	h.check(/Space jumps/.test(dt) && /A jumps/.test(dt) && !/Touch:/.test(dt), 'desktop: the keyboard line and the VR line, no touch line');
	const dl = (await lines(desk)).filter((l) => l.clipped || l.off);
	h.check(dl.length === 0, `desktop: every menu line fits its box and the screen (bad: ${JSON.stringify(dl)})`);
	await desk.close();

	for (const [label, viewport] of [['folded 353 px', { width: 353, height: 800 }], ['unfolded', { width: 720, height: 800 }]]) {
		const page = await open('phone-' + viewport.width, { viewport, deviceScaleFactor: 2.9, isMobile: true, hasTouch: true });
		const text = (await page.locator('#hud-layer').textContent()) ?? '';
		h.check(/Touch: left thumb walks/.test(text) && /hold Grab to carry/.test(text), `${label}: the touch line is shown`);
		h.check(!KEYS.test(text.replace(/Touch: left thumb walks[^]*?carry a piece/, '')), `${label}: no keyboard or headset hint is left: ${JSON.stringify(text.match(KEYS))}`);
		const ls = await lines(page);
		const bad = ls.filter((l) => l.clipped || l.off);
		h.check(ls.length > 4 && bad.length === 0, `${label}: every menu line fits its box and the screen (${ls.length} lines; bad: ${JSON.stringify(bad)})`);
		if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + '/towers-menu-' + viewport.width + '.png' });
		await page.close();
	}
	await h.finish(browser);
});
