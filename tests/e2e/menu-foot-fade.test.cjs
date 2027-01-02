// menu-fade-2 (owner, 9 Dec 2026): the main menu (logo tile) on the desktop and the unfolded phone is a flex column:
// [pinned Search row][scroll area][pinned Settings footer]. Pinned rows never move; the rows clip at the scroll area and slide
// UNDER them; the fade is a mask on the scroll area (each edge only while rows are hidden that way); the menu opens at scrollTop 0;
// Up / Down reach the pinned rows; no fade animation under prefers-reduced-motion. Desktop 1280x560 (overflows) + 1280x1100 (fits)
// and an unfolded phone 749x747 (touch + mobile UA, like menu-mobile-scroll), wheel and touch drag.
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
	await page.waitForSelector('#sidebar70 .side-scroll', { timeout: 10000 });
	await page.waitForTimeout(700);
}

/** @param {any} page */
function snap(page) {
	return page.evaluate(() => {
		const nav = /** @type {HTMLElement} */ (document.getElementById('sidebar70'));
		const sc = /** @type {HTMLElement} */ (nav.querySelector('.side-scroll'));
		const box = (el) => {
			const r = el.getBoundingClientRect();
			return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)].join(',');
		};
		const top = /** @type {HTMLElement} */ (nav.querySelector('.side-top'));
		const foot = /** @type {HTMLElement} */ (nav.querySelector('.side-foot'));
		const m = getComputedStyle(sc).maskImage;
		const sr = sc.getBoundingClientRect();
		const tr = top.getBoundingClientRect();
		const fr = foot.getBoundingClientRect();
		// clipped: no scroll row paints inside a pinned box (hit-test the pinned boxes' middle: it must be a pinned element)
		const hit = (r) => document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		return {
			st: Math.round(sc.scrollTop),
			more: Math.round(sc.scrollHeight - sc.clientHeight),
			fade: sc.dataset.fadeY || '',
			mask: m === 'none' ? '' : m,
			navBox: box(nav),
			topBox: box(top),
			footBox: box(foot),
			scOverflow: getComputedStyle(sc).overflowY,
			scrollInsidePins: sr.top >= tr.bottom - 1 && sr.bottom <= fr.top + 1,
			pinsOnTop: top.contains(hit(tr)) && foot.contains(hit(fr)),
			topLine: getComputedStyle(top).borderBottomColor,
			footLine: getComputedStyle(foot).borderTopColor,
			navScroll: nav.scrollTop,
			pageScroll: Math.round(window.scrollY),
			navFits: nav.getBoundingClientRect().bottom <= window.innerHeight
		};
	});
}

/** @param {any} page @param {boolean} touch @param {number} dy */
async function scrollBy(page, touch, dy) {
	const r = await page.evaluate(() => {
		const b = document.querySelector('#sidebar70 .side-scroll').getBoundingClientRect();
		return { x: b.left + b.width / 2, y: b.top + b.height / 2, h: b.height, bottom: b.bottom };
	});
	if (touch) {
		// raw touch points (menu-mobile-scroll's way): Input.synthesizeScrollGesture scrolls NOTHING on the headless PC slots
		// (1991-int i1: st 0 after the gesture, twice), dispatchTouchEvent goes through the compositor's real scroll path
		const cdp = await page.context().newCDPSession(page);
		const step = Math.max(40, Math.min(dy, Math.round(r.h * 0.8)));
		const y0 = Math.round(r.bottom - 12);
		const at = () => page.evaluate(() => Math.round(document.querySelector('#sidebar70 .side-scroll').scrollTop));
		for (let done = 0, prev = -1, pass = 0; done < dy && pass < 10; done += step, pass++) {
			const now = await at();
			if (now === prev) break;
			prev = now;
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: r.x, y: y0 }] });
			for (let i = 1; i <= 12; i++) {
				await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: r.x, y: y0 - (step * i) / 12 }] });
				await page.waitForTimeout(16);
			}
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await page.waitForTimeout(150);
		}
		await cdp.detach();
	} else {
		await page.mouse.move(r.x, r.y);
		await page.mouse.wheel(0, dy);
	}
	await page.waitForTimeout(500);
}

/** @param {any} page @param {string} name @param {boolean} overflows @param {boolean} touch */
async function judge(page, name, overflows, touch) {
	await open(page);
	const a = await snap(page);
	h.check(a.st === 0, `${name}: opens scrolled to the top (${a.st})`);
	h.check(a.scOverflow === 'auto' && a.scrollInsidePins && a.navFits, `${name}: scroll area sits between the pinned rows, inside the viewport`);
	if (!overflows) {
		h.check(a.more <= 1 && a.fade === '' && a.mask === '', `${name}: the list fits -> no fade, no mask (${a.fade}, ${a.mask.slice(0, 40)})`);
		return;
	}
	h.check(a.more > 1 && a.fade === 'end' && a.mask.startsWith('linear-gradient(rgb(0, 0, 0)'), `${name}: at the top only the bottom edge fades (${a.fade}: ${a.mask.slice(0, 80)})`);
	h.check(a.topLine === 'rgba(0, 0, 0, 0)' && a.footLine !== 'rgba(0, 0, 0, 0)', `${name}: hairline only above the footer while rows are under it (top ${a.topLine}, foot ${a.footLine})`);
	await scrollBy(page, touch, 120);
	const b = await snap(page);
	h.check(b.st > 0 && b.more - b.st > 1 && b.fade === 'both' && b.mask.startsWith('linear-gradient(rgba(0, 0, 0, 0)'), `${name}: mid-scroll fades both edges (${b.fade}, st ${b.st})`);
	await scrollBy(page, touch, 4000);
	const c = await snap(page);
	h.check(c.fade === 'start' && /to top|0deg/.test(c.mask), `${name}: scrolled to the end only the top edge fades (${c.fade}: ${c.mask.slice(0, 60)})`);
	h.check(a.topBox === b.topBox && a.topBox === c.topBox && a.footBox === b.footBox && a.footBox === c.footBox && a.navBox === b.navBox && a.navBox === c.navBox, `${name}: search row, footer and panel never move (${a.topBox} / ${a.footBox} / ${c.footBox})`);
	h.check(b.pinsOnTop && c.pinsOnTop && c.navScroll === 0 && c.pageScroll === 0, `${name}: pinned rows on top, rows clipped, the panel and page never scroll (nav ${c.navScroll}, page ${c.pageScroll})`);
	h.check(b.topLine !== 'rgba(0, 0, 0, 0)' && c.topLine !== 'rgba(0, 0, 0, 0)' && c.footLine === 'rgba(0, 0, 0, 0)', `${name}: top hairline while scrolled, none above the footer at the end (${c.topLine} / ${c.footLine})`);
	// keyboard: arrows from the search row walk down; End reaches the Settings footer, scrolled into view
	await page.evaluate(() => {
		document.querySelector('#sidebar70 .side-scroll').scrollTop = 0;
		document.getElementById('open-command-palette').focus();
	});
	await page.keyboard.press('ArrowDown');
	const second = await page.evaluate(() => document.activeElement?.id || document.activeElement?.textContent?.slice(0, 20));
	await page.keyboard.press('End');
	await page.waitForTimeout(300);
	const end = await page.evaluate(() => ({ id: document.activeElement?.id, cls: document.activeElement?.className }));
	h.check(second && second !== 'open-command-palette', `${name}: ArrowDown moves off the search row (${second})`);
	h.check(end.id === 'open-version' || end.id === 'open-settings', `${name}: End reaches the pinned footer (${end.id})`);
	await page.keyboard.press('Home');
	const home = await page.evaluate(() => document.activeElement?.id);
	h.check(home === 'open-command-palette', `${name}: Home reaches the pinned search row (${home})`);
}

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const D = await h.setupPage(browser, 'foot-desk', { context: { viewport: { width: 1280, height: 560 } } });
	await judge(D.page, 'desktop 1280x560 wheel', true, false);
	await D.page.setViewportSize({ width: 1280, height: 1100 });
	await D.page.waitForTimeout(600);
	await judge(D.page, 'desktop 1280x1100', false, false);
	// reduced motion: the menu draws with no fade transition on its masks / hairlines
	await D.page.emulateMedia({ reducedMotion: 'reduce' });
	await D.page.setViewportSize({ width: 1280, height: 560 });
	await open(D.page);
	const rm = await D.page.evaluate(() => {
		const q = (s) => getComputedStyle(document.querySelector(s));
		return [q('#sidebar70 .side-scroll').transitionDuration, q('#sidebar70 .side-top').transitionDuration, q('#sidebar70 .side-foot').transitionDuration];
	});
	h.check(rm.every((x) => /^0s(, 0s)*$/.test(x)), `reduced motion: no fade or hairline transition (${rm})`);
	await D.ctx.close();

	const U = await h.setupPage(browser, 'foot-unfolded', {
		context: { viewport: { width: 749, height: 747 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA }
	});
	await open(U.page);
	const more = (await snap(U.page)).more;
	await judge(U.page, 'unfolded 749x747 touch drag', more > 1, true);
	await h.finish(browser);
});
