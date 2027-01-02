// dataloss-zoom (owner, 20 Dec): a phone's whole PAGE got pinch-zoomed when the person meant the
// 3D view, and there was no way back. Outside the view a pinch must not zoom the page; a page
// zoomed anyway releases the guards (a pinch undoes it) and offers "Reset zoom".
// OPPO Find N6 folded and unfolded; real two-finger touches
// through CDP (synthesizePinchGesture zooms nothing on the Windows slots).
const h = require('./helpers.cjs');

const SIZES = [
	['folded', { width: 390, height: 896 }],
	['unfolded', { width: 770, height: 850 }]
];

h.run(async () => {
	const browser = await h.launch();
	for (const [name, viewport] of SIZES) {
		const { page } = await h.setupPage(browser, name, {
			context: { viewport, deviceScaleFactor: 2.6, hasTouch: true, isMobile: true, userAgent: h.N6_UA }
		});
		const cdp = await page.context().newCDPSession(page);
		const read = () =>
			page.evaluate(() => ({
				scale: window.visualViewport.scale,
				meta: document.querySelector('meta[name="viewport"]').content,
				html: document.documentElement.style.touchAction,
				body: document.body.style.touchAction,
				button: !!document.getElementById('reset-page-zoom')
			}));
		// zoomed ANYWAY (a forced-zoom setting, a gesture before the app mounted): lift both
		// locks, which otherwise clamp even this to 1
		const zoomIn = async () => {
			await page.evaluate(() => {
				const m = document.querySelector('meta[name="viewport"]');
				m.content = m.content.replace(/, maximum-scale=1, user-scalable=no/, '');
				document.body.style.touchAction = document.documentElement.style.touchAction = '';
			});
			await page.waitForTimeout(400);
			await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
			await page.waitForTimeout(500);
		};
		/** two fingers on the app's chrome (the top row), spread from d0 to d1 px either side */
		const pinch = async (d0, d1) => {
			const points = (d) => [{ x: viewport.width / 2 - d, y: 30, id: 0 }, { x: viewport.width / 2 + d, y: 30, id: 1 }];
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(d0) });
			for (let i = 1; i <= 10; i++) {
				await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(d0 + ((d1 - d0) * i) / 10) });
				await page.waitForTimeout(16);
			}
			await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
			await page.waitForTimeout(700);
		};
		const spread = () => pinch(30, 150);
		const squeeze = () => pinch(150, 20);

		let s = await read();
		h.check(s.meta.includes('user-scalable=no') && s.meta.includes('minimum-scale=1'), `${name}: the viewport meta refuses page zoom`);
		h.check(s.html === 'pan-x pan-y' && s.body === 'pan-x pan-y', `${name}: html + body refuse the browser pinch`);
		await spread();
		s = await read();
		h.check(s.scale < 1.02 && !s.button, `${name}: a pinch on the chrome does not zoom the page (scale ${s.scale})`);

		await zoomIn();
		s = await read();
		h.check(s.scale > 1.5, `${name}: premise, the page is zoomed (scale ${s.scale})`);
		h.check(s.button, `${name}: a zoomed page offers Reset zoom`);
		h.check(s.html === '' && s.body === '' && !s.meta.includes('user-scalable'), `${name}: the guards stand down while zoomed`);
		const seen = await page.evaluate(() => {
			const r = document.getElementById('reset-page-zoom')?.getBoundingClientRect();
			const vv = window.visualViewport;
			if (!r) return null;
			return {
				inside: r.left >= vv.offsetLeft - 1 && r.right <= vv.offsetLeft + vv.width + 1 && r.top >= vv.offsetTop && r.bottom <= vv.offsetTop + vv.height,
				screenHeight: r.height * vv.scale
			};
		});
		h.check(seen?.inside === true, `${name}: the button is inside the visible part`);
		h.check(!!seen && seen.screenHeight > 40 && seen.screenHeight < 56, `${name}: the button keeps a finger's size on screen (${seen?.screenHeight})`);

		if (s.button) await page.locator('#reset-page-zoom').tap();
		await page.waitForTimeout(1000);
		s = await read();
		h.check(s.scale < 1.02 && !s.button, `${name}: Reset zoom returns to scale 1 and goes away (scale ${s.scale})`);
		h.check(s.meta.includes('user-scalable=no') && s.body === 'pan-x pan-y', `${name}: the guards are back`);

		await zoomIn();
		for (let i = 0; i < 2; i++) await squeeze();
		s = await read();
		h.check(s.scale < 1.02 && !s.button, `${name}: a pinch out on the chrome also gets back (scale ${s.scale})`);

		await page.evaluate(() => window.__tp.test.v1.trackpadNav.allowBrowserZoom.set(true));
		await zoomIn();
		s = await read();
		h.check(!s.button && !s.meta.includes('user-scalable') && s.body === '', `${name}: with browser zoom allowed, zoom is left alone`);
		// the control for the pinch row above: the same two fingers DO zoom once the guards are off
		await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
		await page.waitForTimeout(700);
		await spread();
		s = await read();
		h.check(s.scale > 1.2, `${name}: control, with browser zoom allowed that pinch zooms (scale ${s.scale})`);
		await page.context().close();
	}
	await h.finish(browser);
});
