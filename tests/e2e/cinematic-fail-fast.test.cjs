// 141.991 — A CANVAS THAT IS INVALID FROM FRAME 1 FAILS AT ONCE. On a SwiftShader WebGPU adapter (macOS headless
// without --enable-gpu) the view's canvas texture is invalid from the first frame: every frame failed validation and
// ~6 s later the device was lost, so the view fell back with "the graphics device was lost". The offer refuses a
// software adapter, so only the suites' debug override (`debugCinematicSoftware=1`) reaches this.
//
// No GPU args ON PURPOSE: the case needs the software adapter. Where the browser hands out a real adapter (or a
// software one whose canvas works, or the Deck's SwiftShader that loses the device), the case cannot happen: FIXTURE
// MISSING with what it saw (191-int). Not in the desk battery (battery.json exclude): a Mac lane evidence suite.
//
//   APP_URL=https://localhost:7817/ node tests/e2e/cinematic-fail-fast.test.cjs
const h = require('./helpers.cjs');

const ARGS = ['--enable-unsafe-webgpu'];
const STORAGE = { debugCinematicSoftware: '1' };

/** @param {any} page */
const state = (page) => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s; });

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } }, storage: STORAGE });
	const page = A.page;
	if (!(await page.evaluate(() => !!navigator.gpu))) {
		h.fixtureMissing('navigator.gpu: this browser has no WebGPU (the case needs macOS headless SwiftShader WebGPU)');
	}
	const adapter = await page.evaluate(async () => {
		const a = await navigator.gpu.requestAdapter();
		return a ? { fallback: !!(a.info?.isFallbackAdapter ?? a.isFallbackAdapter), vendor: a.info?.vendor ?? '', arch: a.info?.architecture ?? '' } : null;
	});
	h.check(true, `adapter: ${JSON.stringify(adapter)}`);
	const offered = await page.evaluate(() => window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) {
		h.fixtureMissing(`the cinematic offer on a software adapter (not offered here: ${(await state(page)).why}); the case needs macOS headless SwiftShader`);
	}
	await page.waitForSelector('#cinematic-toggle', { timeout: 30000 });
	await page.evaluate(() => window.__tp.test.v1.addObjects.spawnAtPoint('/create Box 1 1 1', [0, 0.5, 0]));

	await page.click('#cinematic-toggle');
	// the clock starts once the start has made its renderer (import + compile are not what this card is about)
	const t0 = Date.now();
	/** @type {any} */
	let s = null;
	let tGpu = 0;
	while (Date.now() - t0 < 60000) {
		s = await state(page);
		if (!tGpu && (await page.evaluate(() => !!document.getElementById('cinematic-canvas')))) tGpu = Date.now();
		if (s.mode === 'on' || (s.mode === 'off' && s.disabled)) break;
		await page.waitForTimeout(50);
	}
	const d = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
	const errs = d.errors ?? [];
	const fatal = errs.find((/** @type {any} */ e) => e.fatal);
	const firstErr = errs.find((/** @type {any} */ e) => /\[Invalid Texture(View)?\]/.test(String(e.msg ?? "")));
	const sw = d.switches?.[0]?.ms;
	h.check(true, `mode ${s?.mode}, disabled ${JSON.stringify(s?.disabled)}, ${errs.length} log rows, first invalid ${String(JSON.stringify(firstErr)).slice(0, 300)}`);
	h.check(true, `   fatal at ${fatal?.at} ms page time; first error at ${firstErr?.at}; switch ms ${JSON.stringify(sw)}; wall ${Date.now() - t0} ms (canvas seen after ${tGpu - t0} ms)`);
	if (s?.mode === 'on') {
		h.fixtureMissing('an invalid canvas from frame 1: the view came on here (the canvas is valid on this adapter); the case needs macOS headless SwiftShader');
	}
	const lost = errs.filter((/** @type {any} */ e) => 'lost' in e).length;
	const invalidRows = errs.filter((/** @type {any} */ e) => /\[Invalid Texture(View)?\]/.test(String(e.msg ?? ""))).length;
	h.check(true, `   ${invalidRows} invalid-texture rows, ${lost} lost rows`);
	if (!invalidRows) {
		h.fixtureMissing(`an invalid canvas from frame 1: the start failed here without one (${s?.disabled}; the Deck's SwiftShader loses the device); the case needs macOS headless SwiftShader`);
	}
	h.check(/canvas cannot be drawn/.test(String(s?.disabled)), `the view turned off with the canvas reason, not the lost device (${s?.disabled})`);
	const firstAt = firstErr?.at ?? 0;
	h.check(!!fatal && fatal.at - firstAt < 1000, `   it failed within 1 s of the first invalid frame (${fatal ? fatal.at - firstAt : 'n/a'} ms)`);
	h.check(lost === 0, `   the device was not lost first (${lost} lost rows)`);
	const toasts = await page.evaluate(() => { let t; window.__tp.test.v1.toastStore.subscribe((x) => (t = x))(); return (t ?? []).map((/** @type {any} */ x) => (typeof x === 'string' ? x : String(x?.text ?? ''))); });
	h.check(toasts.some((t) => /Cinematic view is off: its canvas cannot be drawn/.test(t)), `   one toast says why (${JSON.stringify(toasts).slice(0, 200)})`);
	const gl = await page.evaluate(() => { let r; window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))(); return { lost: r.getContext().isContextLost(), opacity: r.domElement.style.opacity, gpuCanvas: !!document.getElementById('cinematic-canvas') }; });
	h.check(!gl.lost && gl.opacity === '' && !gl.gpuCanvas, `   the standard view is back (${JSON.stringify(gl)})`);
	return h.finish(browser);
});
