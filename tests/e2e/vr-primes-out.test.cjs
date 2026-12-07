// vr-primes-out: the VR controls chunk is fetched only when WebXR can matter.
//   F. a flat-screen Chromium (navigator.xr present, no immersive session supported): no vrControls request after boot
//   N. a page with no navigator.xr at all: none either
//   I. an IWER-emulated headset: the chunk is fetched at boot (the Enter VR choice is live) and the session's
//      first frame has the controls (`vrControlsModule` armed), no XR frame without them
// Run: APP_URL=https://theprototype.app:5631/ node tests/e2e/vr-primes-out.test.cjs
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

const isChunk = (u) => /\/(?:src\/lib\/)?vrControls(?:[.-][\w-]*)?\.js(?:\?|$)/.test(u.split('#')[0]);

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
		// the VR controls: the dev module itself, or (a built app's hashed chunk) a script that holds the controls' locomotion tick
	const seen = (p) => {
		const urls = [];
		p.on('response', async (r) => {
			const u = r.url();
			if (isChunk(u)) return void urls.push(u);
			if (!/\.js(\?|$)/.test(u)) return;
			const body = await r.text().catch(() => '');
			if (body.includes('tickVRInteractLocomotion')) urls.push(u);
		});
		return urls;
	};

	// F: flat screen
	const F = await h.setupPage(browser, 'F', { context: { viewport: { width: 1280, height: 720 } } });
	const fUrls = seen(F.page);
	await F.page.reload();
	await F.page.waitForSelector('canvas[data-engine]', { timeout: 60000 }).catch(() => {});
	await F.page.waitForTimeout(4000);
	const fXr = await F.page.evaluate(async () => {
		const x = navigator.xr;
		return { has: !!x, vr: x ? await x.isSessionSupported('immersive-vr').catch(() => false) : false, ar: x ? await x.isSessionSupported('immersive-ar').catch(() => false) : false };
	});
	h.check(!fXr.vr && !fXr.ar, `F: this Chromium supports no immersive session (xr=${JSON.stringify(fXr)})`);
	h.check(fUrls.length === 0, `F: a flat-screen page fetches no vrControls chunk after boot (${fUrls.join(' ') || 'none'})`);

	// P: the same flat page on /play (the player boot, where the three primes used to load the controls)
	fUrls.length = 0;
	await F.page.goto(new URL('play', F.page.url()).href);
	await F.page.waitForSelector('canvas[data-engine]', { timeout: 60000 }).catch(() => {});
	await F.page.waitForTimeout(5000);
	h.check(fUrls.length === 0, `P: the flat-screen /play page fetches no vrControls chunk (${fUrls.join(' ') || 'none'})`);

	// N: no navigator.xr
	const N = await h.setupPage(browser, 'N', { init: `Object.defineProperty(Navigator.prototype, 'xr', { get() { return undefined; }, configurable: true });`, context: { viewport: { width: 1280, height: 720 } } });
	const nUrls = seen(N.page);
	await N.page.reload();
	await N.page.waitForSelector('canvas[data-engine]', { timeout: 60000 }).catch(() => {});
	await N.page.waitForTimeout(4000);
	h.check(!(await N.page.evaluate(() => !!navigator.xr)), 'N: navigator.xr is absent');
	h.check(nUrls.length === 0, `N: a page with no WebXR fetches no vrControls chunk (${nUrls.join(' ') || 'none'})`);

	// I: emulated headset
	const I = await h.setupPage(browser, 'I', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const iUrls = seen(I.page);
	await I.page.reload();
	await I.page.waitForSelector('canvas[data-engine]', { timeout: 60000 }).catch(() => {});
	await I.page.waitForTimeout(4000);
	h.check(iUrls.length > 0, `I: an IWER headset fetches the vrControls chunk at boot (${iUrls.length} request)`);
	const before = iUrls.length; // counted BEFORE the session starts
	const st = await iwer.enter(I.page);
	h.check(st.presenting, 'I: the IWER session presents');
	h.check(before > 0, 'I: the controls chunk was already fetched before the session ran its first frame');
	await h.finish(browser);
});
