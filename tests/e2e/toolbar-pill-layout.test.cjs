// 1.99.1: the bottom toolbar is a compact pill (width fits its buttons), centred over the viewport.
// 1.79.0 (103 H15) made a bar that held anything in "»" as wide as its band; the "advanced tools wait
// for the first Play" hold counted as folded, so a big screen drew a long bar. Desktop 1920 with Chat open,
// and the OPPO Find N6 folded and unfolded: no horizontal overflow, every button reachable.
const h = require('./helpers.cjs');

const read = (page) =>
	page.evaluate(() => {
		const nav = document.getElementById('controls-pill');
		const r = nav.getBoundingClientRect();
		const cells = [...nav.querySelectorAll('.hud-cell, .hud-play')].map((c) => {
			const b = c.getBoundingClientRect();
			return { l: b.left, r: b.right, w: b.width };
		});
		return {
			left: r.left,
			right: r.right,
			width: r.width,
			vw: window.innerWidth,
			docW: document.documentElement.scrollWidth,
			navScroll: nav.scrollWidth - nav.clientWidth,
			cells
		};
	});

const phone = (w, hgt) => ({ context: { viewport: { width: w, height: hgt }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, userAgent: h.N6_UA } });

h.run(async () => {
	const browser = await h.launch();

	// ---- desktop 1920 with the left panel (Chat) open ----------------------------------
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1920, height: 1000 } } });
	await A.page.locator('#chat-button').click();
	await A.page.waitForTimeout(900);
	const d = await read(A.page);
	console.log('desktop', JSON.stringify({ ...d, cells: d.cells.length }));
	h.check(d.width > 0 && d.width < 700, `desktop 1920 + Chat open: the bar is a compact pill (${Math.round(d.width)}px < 700)`);
	const gl = d.left;
	const gr = d.vw - d.right;
	h.check(Math.abs(gl - gr) <= 6, `desktop: centred over the viewport (left gap ${Math.round(gl)}, right gap ${Math.round(gr)})`);
	await A.page.screenshot({ path: process.env.PILL_SHOT_DIR ? `${process.env.PILL_SHOT_DIR}/desktop.png` : '/tmp/pill-desktop.png' });

	// ---- the same, for a browser still in first-visit simple mode (advanced buttons wait in "»") ----
	const S = await h.setupPage(browser, 'S', { context: { viewport: { width: 1920, height: 1000 } }, storage: { 'onboard.simple': 'true' } });
	await S.page.locator('#chat-button').click();
	await S.page.waitForTimeout(900);
	const sd = await read(S.page);
	console.log('desktop simple', JSON.stringify({ ...sd, cells: sd.cells.length }));
	h.check(sd.width > 0 && sd.width < 700, `desktop 1920 + Chat open, first-visit simple mode: compact pill (${Math.round(sd.width)}px < 700)`);
	h.check(Math.abs(sd.left - (sd.vw - sd.right)) <= 6, `desktop simple: centred (left gap ${Math.round(sd.left)}, right gap ${Math.round(sd.vw - sd.right)})`);
	await S.page.screenshot({ path: process.env.PILL_SHOT_DIR ? `${process.env.PILL_SHOT_DIR}/desktop-simple.png` : '/tmp/pill-desktop-simple.png' });

	// ---- phones: folded and unfolded ------------------------------------------------------
	for (const [name, w, hgt] of [['N6 folded', 360, 800], ['N6 unfolded', 770, 850]]) {
		const P = await h.setupPage(browser, name, phone(w, hgt));
		await P.page.waitForTimeout(600);
		const p = await read(P.page);
		console.log(name, JSON.stringify({ ...p, cells: p.cells.length }));
		h.check(p.docW <= p.vw + 1, `${name}: no horizontal overflow (page ${p.docW} <= ${p.vw})`);
		if (p.width > 0) {
			h.check(p.left >= -1 && p.right <= p.vw + 1, `${name}: the bar sits inside the screen (${Math.round(p.left)}..${Math.round(p.right)} of ${p.vw})`);
			h.check(p.cells.length > 0 && p.cells.every((c) => c.l >= -1 && c.r <= p.vw + 1 && c.w > 0), `${name}: every button (${p.cells.length}) is on screen`);
		} else {
			// a phone shell hides the floating pill (phone.css) and draws its own bottom bar: its buttons must all be reachable
			const ps = await P.page.evaluate(() => [...document.querySelectorAll('#ps-bar button, #ps-bar a')].map((e) => { const b = e.getBoundingClientRect(); return { l: b.left, r: b.right, w: b.width }; }));
			h.check(ps.length > 0 && ps.every((c) => c.w > 0 && c.l >= -1 && c.r <= p.vw + 1), `${name}: the phone shell's own bar replaces the pill, and all ${ps.length} of its buttons are on screen`);
		}
		await P.page.screenshot({ path: process.env.PILL_SHOT_DIR ? `${process.env.PILL_SHOT_DIR}/${name.replace(/ /g, '-')}.png` : `/tmp/pill-${name.replace(/ /g, '-')}.png` });
	}
	await h.finish(browser);
});
