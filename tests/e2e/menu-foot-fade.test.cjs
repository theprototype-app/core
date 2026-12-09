// a11y-controls (owner bug, 9 Dec 2026): the main menu opened from the logo tile drew its bottom scroll fade over the PINNED
// footer row (Settings + version), so the footer looked greyed. The footer is never faded now; the bottom fade sits just above
// it, the top fade at the list top, each only while rows are hidden in that direction (a list that fits has none).
//
// Per size: the footer's computed mask stop is the footer's top edge (--fade-foot = the footer's height), the fade attribute
// follows the overflow, and a scrolled-to-end menu fades only its top. Desktop 1280x560 (overflows), 1280x1000 (fits),
// unfolded phone 749x747 (touch + mobile UA, like menu-mobile-scroll).
// Run: APP_URL=https://localhost:<port>/ npm run e2e -- menu-foot-fade
const h = require('./helpers.cjs');
const UA =
	'Mozilla/5.0 (Linux; Android 16; CPH2765) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36';

/** @param {any} page */
async function open(page) {
	await page.evaluate(() => {
		window.__tp.test.v1.settingsOpen.set(false);
		window.__tp.test.v1.closeMenu.set(false);
	});
	await page.waitForSelector('#sidebar70', { timeout: 10000 });
	await page.waitForTimeout(700);
}

/** @param {any} page */
async function read(page) {
	return page.evaluate(
		() =>
			new Promise((res) => {
				const nav = /** @type {HTMLElement} */ (document.getElementById('sidebar70'));
				const foot = /** @type {HTMLElement} */ (nav.querySelector('.side-foot'));
				const more = nav.scrollHeight - nav.clientHeight;
				const state = (tag) => {
					const fr = foot.getBoundingClientRect();
					const mid = document.elementFromPoint(fr.left + fr.width / 2, fr.top + fr.height / 2);
					const cs = getComputedStyle(nav);
					const m = cs.maskImage && cs.maskImage !== 'none' ? cs.maskImage : cs.webkitMaskImage || '';
					const px = [...m.matchAll(/calc\(([\d.]+)px\)|([\d.]+)px/g)].map((x) => Math.round(parseFloat(x[1] || x[2])));
					return {
						tag,
						more: Math.round(more),
						fade: nav.dataset.fadeY || '',
						footH: Math.round(foot.offsetHeight),
						varPx: Math.round(parseFloat(nav.style.getPropertyValue('--fade-foot')) || -1),
						navH: Math.round(nav.getBoundingClientRect().height),
						footTop: Math.round(fr.top - nav.getBoundingClientRect().top),
						footOnTop: !!mid && foot.contains(mid),
						footOpacity: getComputedStyle(foot).opacity,
						stops: px,
						mask: m.slice(0, 220)
					};
				};
				nav.scrollTop = 0;
				setTimeout(() => {
					const top = state('top');
					nav.scrollTop = nav.scrollHeight;
					setTimeout(() => res({ top, end: state('end') }), 200);
				}, 200);
			})
	);
}

/** @param {any} r @param {string} name @param {boolean} overflows */
function judge(r, name, overflows) {
	const t = r.top;
	const e = r.end;
	h.check(t.varPx === t.footH && t.footH > 20, `${name}: --fade-foot is the footer's height (${t.varPx} vs ${t.footH})`);
	h.check(t.footOpacity === '1' && t.footOnTop, `${name}: the footer is opaque and on top (opacity ${t.footOpacity}, hit ${t.footOnTop})`);
	if (overflows) {
		h.check(t.more > 1 && t.fade === 'end', `${name}: rows hidden below -> bottom fade only at the top of the list (${t.fade}, more ${t.more})`);
		// the gradient measures from the menu's bottom edge: solid until footer+36 up, clear at the footer's top edge, solid below it
		h.check(t.stops[0] === t.footH + 36 && t.stops[1] === t.footH && t.stops[2] === t.footH, `${name}: the fade ends at the footer's top edge, the footer zone is solid (stops ${JSON.stringify(t.stops)})`);
		h.check(e.fade === 'start', `${name}: scrolled to the end -> only the top fade (${e.fade})`);
		h.check(e.mask.startsWith('linear-gradient(to top'), `${name}: scrolled to the end only the top fade remains, none near the footer (${e.mask})`);
	} else {
		h.check(t.more <= 1 && t.fade === '' && e.fade === '', `${name}: the list fits -> no fade at all (${t.fade}/${e.fade}, more ${t.more})`);
		h.check(t.mask === '' || t.mask === 'none', `${name}: no mask on a short list (${t.mask})`);
	}
}

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const D = await h.setupPage(browser, 'foot-desk', { context: { viewport: { width: 1280, height: 560 } } });
	await open(D.page);
	judge(await read(D.page), 'desktop 1280x560', true);
	await D.page.setViewportSize({ width: 1280, height: 1100 });
	await D.page.waitForTimeout(600);
	judge(await read(D.page), 'desktop 1280x1100', false);
	await D.ctx.close();

	const U = await h.setupPage(browser, 'foot-unfolded', {
		context: { viewport: { width: 749, height: 747 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA }
	});
	await open(U.page);
	const ur = await read(U.page);
	console.log('  unfolded: ' + JSON.stringify(ur.top));
	judge(ur, 'unfolded 749x747', ur.top.more > 1);
	await h.finish(browser);
});
