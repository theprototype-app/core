// vr-primes-out: the VR controls chunk is fetched only when WebXR can matter.
//   F. a flat-screen Chromium on /play (navigator.xr present, no immersive session supported): no vrControls request after boot
//   N. /play with no navigator.xr at all: none either
//   I. an IWER-emulated headset: the chunk is fetched at boot (the Enter VR choice is live), so a session starts with it
// (raw pages: the harness's debug hooks import every module on purpose; the editor page `/` still loads it through VR editor modules)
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

	// RAW pages, not h.setupPage: the e2e debug hooks (debugHooks.js) import ~200 modules on purpose, vrControls among them
	const raw = async (init) => {
		const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
		if (init) await ctx.addInitScript(init);
		const page = await ctx.newPage();
		return { page };
	};
	const base = (process.env.APP_URL || 'https://localhost:5173/').replace(/[^/]*$/, '');
	const boot = async (A, path) => {
		await A.page.goto(base + path);
		await A.page.waitForSelector('canvas[data-engine]', { timeout: 60000 }).catch(() => {});
		await A.page.waitForTimeout(5000);
	};

	// F: flat screen
	const F = await raw();
	const fUrls = seen(F.page);
	await boot(F, 'play');
	const fXr = await F.page.evaluate(async () => {
		const x = navigator.xr;
		return { has: !!x, vr: x ? await x.isSessionSupported('immersive-vr').catch(() => false) : false, ar: x ? await x.isSessionSupported('immersive-ar').catch(() => false) : false };
	});
	h.check(!fXr.vr && !fXr.ar, `F: this Chromium supports no immersive session (xr=${JSON.stringify(fXr)})`);
	h.check(fUrls.length === 0, `F: a flat-screen /play page fetches no vrControls chunk after boot (${fUrls.join(' ') || 'none'})`);

	// N: no navigator.xr
	const N = await raw(`Object.defineProperty(Navigator.prototype, 'xr', { get() { return undefined; }, configurable: true });`);
	const nUrls = seen(N.page);
	await boot(N, 'play');
	h.check(!(await N.page.evaluate(() => !!navigator.xr)), 'N: navigator.xr is absent');
	h.check(nUrls.length === 0, `N: a page with no WebXR fetches no vrControls chunk (${nUrls.join(' ') || 'none'})`);

	// E: the editor page (/), flat screen and no navigator.xr (vr-editor-chunk): no controls chunk either
	const E = await raw();
	const eUrls = seen(E.page);
	await boot(E, '');
	h.check(eUrls.length === 0, `E: a flat-screen editor page fetches no vrControls chunk after boot (${eUrls.join(' ') || 'none'})`);
	const EN = await raw(`Object.defineProperty(Navigator.prototype, 'xr', { get() { return undefined; }, configurable: true });`);
	const enUrls = seen(EN.page);
	await boot(EN, '');
	h.check(enUrls.length === 0, `E: an editor page with no WebXR fetches no vrControls chunk (${enUrls.join(' ') || 'none'})`);

	// I: emulated headset
	const I = await raw(iwer.initScript());
	const iUrls = seen(I.page);
	await boot(I, 'play');
	h.check(iUrls.length > 0, `I: an IWER headset fetches the vrControls chunk at boot (${iUrls.length} request)`);
	const EI = await raw(iwer.initScript());
	const eiUrls = seen(EI.page);
	await boot(EI, '');
	h.check(eiUrls.length > 0, `E: an IWER headset on the editor page fetches the vrControls chunk at boot (${eiUrls.length} request)`);
	// the session itself (the harness page loads every module for its hooks, so the fetch row above is the raw page's)
	const S = await h.setupPage(browser, 'S', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const st = await iwer.enter(S.page);
	h.check(st.presenting, 'I: the IWER session presents');
	h.check(iUrls.length > 0, 'I: the controls chunk was fetched at boot, before any session could run a frame');
	await h.finish(browser);
});
