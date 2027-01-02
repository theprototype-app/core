// card-menus (2.5.0): the main menu on a SHORT landscape phone (740x360, 844x390, touch + mobile UA, Connect bar docked).
// Before: the menu opened under the docked Connect bar (top 118), so its pinned Settings footer ran down over the + button of
// the bottom-left corner stack and hid half of it. Now, at or below 500 px tall, it opens from the top bar over the docked
// bar; the corner-stack rule (78 PL7) then ends it above the + button. The rows left to scroll stay the same or grow.
// A tall unfolded phone (749x747) keeps the old place under the docked bar.
// Run: APP_URL=https://localhost:<port>/ npm run e2e -- menu-short-phone
const h = require('./helpers.cjs');
const UA =
	'Mozilla/5.0 (Linux; Android 16; CPH2765) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36';

/** @param {any} page */
async function openAndMeasure(page) {
	await page.evaluate(() => {
		window.__tp.test.v1.settingsOpen.set(false);
		window.__tp.test.v1.closeMenu.set(false);
	});
	await page.waitForSelector('#sidebar70 .side-scroll', { timeout: 10000 });
	await page.waitForTimeout(700);
	return page.evaluate(() => {
		const rr = (/** @type {Element} */ e) => {
			const r = e.getBoundingClientRect();
			return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) };
		};
		const nav = /** @type {HTMLElement} */ (document.getElementById('sidebar70'));
		const foot = rr(/** @type {Element} */ (nav.querySelector('.side-foot')));
		const set = /** @type {Element} */ (document.getElementById('open-settings'));
		const sr = set.getBoundingClientRect();
		// every point along the Settings row must hit the row itself (nothing drawn over it)
		const covered = [0.1, 0.3, 0.5, 0.7, 0.9].filter((f) => {
			const el = document.elementFromPoint(sr.left + sr.width * f, sr.top + sr.height / 2);
			return !el || !set.contains(el);
		}).length;
		const hud = [...document.querySelectorAll('#hud-stack-left > *')].map(rr).filter((r) => r.r > r.l);
		const overlap = hud.filter((r) => r.l < foot.r && r.r > foot.l && r.t < foot.b && r.b > foot.t).length;
		const docked = /** @type {boolean} */ (window.__tp.test.v1.connectDocked ? (() => { let v = false; window.__tp.test.v1.connectDocked.subscribe((x) => (v = x))(); return v; })() : null);
		return { nav: rr(nav), foot, covered, overlap, hudN: hud.length, docked, scroll: Math.round(/** @type {HTMLElement} */ (nav.querySelector('.side-scroll')).clientHeight) };
	});
}

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	for (const [w, ht] of [
		[740, 360],
		[844, 390]
	]) {
		const P = await h.setupPage(browser, 'short-' + w, {
			context: { viewport: { width: w, height: ht }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA }
		});
		const m = await openAndMeasure(P.page);
		const tag = `${w}x${ht}`;
		h.check(m.docked === true && m.hudN > 0, `${tag} premise: the Connect bar is docked and the corner stack is shown (${JSON.stringify({ docked: m.docked, hud: m.hudN })})`);
		h.check(m.nav.t <= 72, `${tag} the menu opens from the top bar, over the docked Connect bar (top ${m.nav.t})`);
		h.check(m.overlap === 0 && m.covered === 0, `${tag} the pinned Settings row and the + / AI corner buttons do not overlap (foot ${m.foot.t}..${m.foot.b}, overlaps ${m.overlap}, covered points ${m.covered}/5)`);
		h.check(m.scroll >= 64, `${tag} at least two rows scroll between the pinned rows (${m.scroll} px)`);
		await P.ctx.close();
	}
	const T = await h.setupPage(browser, 'tall-749', {
		context: { viewport: { width: 749, height: 747 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA }
	});
	const t = await openAndMeasure(T.page);
	h.check(t.docked !== true || t.nav.t > 100, `749x747: a tall window keeps the menu under a docked Connect bar (docked ${t.docked}, top ${t.nav.t})`);
	h.check(t.covered === 0, `749x747: the Settings row is not covered (${t.covered}/5)`);
	await T.ctx.close();
	await h.finish(browser);
});
