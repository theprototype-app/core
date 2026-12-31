// NEVER "ON" OVER A BLACK PICTURE (2.10.1, cards cinematic-black-ssr-1x1 + first-page-lost-context).
// Seen on a loaded 4090: the Cinematic view waited 15 s for its first picture, said "on" and stayed black, with
// "SSRNode.Blur ... mip level count (5) exceeds the maximum (1) for its size 1x1" and then an invalid picture every frame.
//   1. a start while the view's place has no size draws nothing and asks the card for nothing at 1x1; when the size
//      comes the view is on with a real picture.                 (before: 14 "SSRNode" error lines, "on" at once)
//   2. leaving during that wait ends it at once.                  (before: the wait's whole 15 s)
//   3. a view of a few pixels: the reflections' target is never smaller than its 5 levels need.
//   4. the old fault put back (drawn at 1x1, small target): every picture refused = back to the standard view with
//      plain words when the wait is over, never "on".
//   5. a start that draws no picture at all: the same, with its own words.
// Needs a hardware WebGPU adapter (h.WEBGPU_ARGS).
//
//   APP_URL=https://localhost:7817/ node tests/e2e/cinematic-no-picture.test.cjs
const h = require('./helpers.cjs');
const fs = require('fs');

const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const STORAGE = { debugCinematicSoftware: '1' };
const SHOTS = process.env.SHOTS || '';

/** @param {any} page */
const state = (page) => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s; });
/** @param {any} page */
const debug = (page) => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
/** @param {any} page */
const toasts = (page) => page.evaluate(() => { let t; window.__tp.test.v1.toastStore.subscribe((x) => (t = x))(); return (t ?? []).map((/** @type {any} */ x) => (typeof x === 'string' ? x : String(x?.text ?? ''))); });
/** @param {any} page @param {(s: any) => boolean} ok @param {number} ms */
async function until(page, ok, ms) {
	const t0 = Date.now();
	let s = await state(page);
	while (!ok(s) && Date.now() - t0 < ms) {
		await page.waitForTimeout(100);
		s = await state(page);
	}
	return { s, ms: Date.now() - t0 };
}
/** share of a PNG data URL's pixels that are not black @param {any} page @param {string | null} url @param {string} name */
async function lit(page, url, name) {
	if (!url) return { lit: 0, w: 0, h: 0 };
	if (SHOTS) fs.writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
	return page.evaluate(async (/** @type {string} */ u) => {
		const img = new Image();
		img.src = u;
		await img.decode();
		const c = document.createElement('canvas');
		c.width = img.width;
		c.height = img.height;
		const x = /** @type {any} */ (c.getContext('2d'));
		x.drawImage(img, 0, 0);
		const d = x.getImageData(0, 0, c.width, c.height).data;
		let n = 0;
		for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 24) n++;
		return { lit: n / (d.length / 4), w: c.width, h: c.height };
	}, url);
}
/** the place of the 3D view gets a size (or none) @param {any} page @param {string} css '' = as it was */
const place = (page, css) =>
	page.evaluate((/** @type {string} */ v) => {
		const w = /** @type {any} */ (window);
		if (!w.__place) {
			const c = /** @type {any} */ ([...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]);
			w.__place = { c, p: c.parentElement, was: c.parentElement.style.cssText };
		}
		w.__place.p.style.cssText = v ? w.__place.was + ';' + v : w.__place.was;
		const b = w.__place.c.getBoundingClientRect();
		return [Math.round(b.width), Math.round(b.height)];
	}, css);
/** @param {any} browser @param {string} name */
async function open(browser, name) {
	const P = await h.setupPage(browser, name, { context: { viewport: { width: 1280, height: 800 } }, storage: STORAGE });
	const page = P.page;
	/** @type {string[]} */
	const said = [];
	page.on('console', (/** @type {any} */ m) => void (/mip level|SSRNode|is invalid/.test(m.text()) && said.length < 2000 && said.push(m.text().slice(0, 200))));
	await page.waitForSelector('#cinematic-toggle', { timeout: 30000 });
	await page.evaluate(() => window.__tp.test.v1.addObjects.spawnAtPoint('/create Box 1 1 1', [0, 0.5, 0]));
	await page.evaluate(() => window.__tp.test.v1.addObjects.spawnAtPoint('/create Sphere 0.5', [1.5, 0.5, 0]));
	// the boot may turn the view on by itself (the preference, 4 s in): every case starts from off
	await page.waitForTimeout(5000);
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(false));
	await until(page, (s) => s.mode === 'off', 15000);
	return { page, said };
}
/** @param {any} page */
const start = (page) => page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
/** the standard view draws again: its canvas is shown, the view's own is gone @param {any} page */
const standardBack = (page) =>
	page.evaluate(() => {
		const w = /** @type {any} */ (window);
		return { own: !!document.getElementById('cinematic-canvas'), opacity: w.__place.c.style.opacity };
	});

h.run(async () => {
	if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
	const browser = await h.launch({ args: ARGS });
	const A = await open(browser, 'A');
	const page = A.page;
	await h.webgpuPremise(page);

	// ---- 1. no size while the view starts ----
	h.check((await place(page, 'display:none')).join() === '0,0', "1. the view's place has no size");
	await start(page);
	await page.waitForTimeout(4000);
	let s = await state(page);
	let d = await debug(page);
	h.check(s.mode === 'entering', `   4 s later the view is still starting, not "on" (mode ${s.mode})`);
	h.check(d.pictures === 0, `   it drew nothing without a size (${d.pictures} pictures)`);
	h.check(A.said.length === 0, `   the card refused nothing (${A.said.length} error lines${A.said.length ? ': ' + A.said[0] : ''})`);
	await place(page, '');
	let w = await until(page, (x) => x.mode === 'on' || !!x.disabled, 20000);
	h.check(w.s.mode === 'on', `   the size came: the view is on (${w.s.mode}, ${w.ms} ms, ${w.s.disabled || 'no reason'})`);
	await page.waitForTimeout(1500);
	d = await debug(page);
	const p1 = await lit(page, await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).grabCinematic()), '1-after-size');
	h.check(p1.lit > 0.5 && p1.w > 1000, `   its picture is drawn at the real size and not black (${(p1.lit * 100).toFixed(1)} % lit, ${p1.w}x${p1.h})`);
	h.check(d.lighting?.ssr === true, `   with reflections (${JSON.stringify(d.lighting)})`);
	h.check(A.said.length === 0 && d.errors.length === 0, `   no error from the card (${A.said.length} console lines, ${d.errors.length} log rows${d.errors.length ? ': ' + JSON.stringify(d.errors[0]).slice(0, 200) : ''})`);

	// ---- 2. leaving during the wait ----
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(false));
	await until(page, (x) => x.mode === 'off', 15000);
	await place(page, 'display:none');
	await start(page);
	await page.waitForTimeout(2500);
	h.check((await state(page)).mode === 'entering', '2. a second start without a size waits');
	const t2 = Date.now();
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(false));
	w = await until(page, (x) => x.mode === 'off', 15000);
	h.check(w.s.mode === 'off' && Date.now() - t2 < 3000, `   leaving ends the wait at once (${Date.now() - t2} ms, mode ${w.s.mode}, disabled "${w.s.disabled || ''}")`);
	await place(page, '');
	await page.waitForTimeout(500);
	let back = await standardBack(page);
	h.check(!back.own && back.opacity !== '0', `   the standard view is back (${JSON.stringify(back)})`);

	// ---- 3. a view of a few pixels ----
	const tiny = await place(page, 'width:24px;height:24px;flex:none');
	const before3 = A.said.length;
	await start(page);
	w = await until(page, (x) => x.mode === 'on' || !!x.disabled, 20000);
	await page.waitForTimeout(1500);
	d = await debug(page);
	h.check(w.s.mode === 'on', `3. a view of ${tiny.join('x')} pixels comes on (${w.s.mode}, ${w.s.disabled || 'no reason'}; lighting ${JSON.stringify(d.lighting)})`);
	h.check(A.said.length === before3, `   the card refused nothing (${A.said.length - before3} error lines${A.said.length > before3 ? ': ' + A.said[before3] : ''})`);
	await place(page, '');
	await page.waitForTimeout(1500);
	const p3 = await lit(page, await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).grabCinematic()), '3-grown');
	h.check(p3.lit > 0.5 && p3.w > 1000 && A.said.length === before3, `   grown again: a real picture, no error (${(p3.lit * 100).toFixed(1)} % lit, ${p3.w}x${p3.h}, ${A.said.length - before3} lines)`);
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(false));
	await until(page, (x) => x.mode === 'off', 15000);

	// ---- 4. the old fault put back: every picture refused ----
	await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).firstPictureForTest(5000, 'unsized'));
	await place(page, 'display:none');
	const t4 = Date.now();
	await start(page);
	/** @type {string[]} */
	const modes = [];
	while (Date.now() - t4 < 20000) {
		s = await state(page);
		if (modes[modes.length - 1] !== s.mode) modes.push(s.mode);
		if (s.mode === 'off' && s.disabled) break;
		await page.waitForTimeout(50);
	}
	const ms4 = Date.now() - t4;
	d = await debug(page);
	const named = A.said.filter((x) => /SSRNode/.test(x)).length;
	h.check(named > 0, `4. the fault is there: the card refuses the reflections' target at 1x1 (${named} lines name SSRNode, ${A.said.length - before3} in all)`);
	h.check(!modes.includes('on'), `   the view never said "on" (${modes.join(' > ')})`);
	h.check(s.mode === 'off' && /refuses its pictures/.test(String(s.disabled)), `   it went off with its reason (${s.mode}, "${s.disabled}", after ${ms4} ms of a 5 s wait)`);
	h.check(d.errors.some((/** @type {any} */ e) => 'remade' in e), '   its targets were made again once before that');
	const told = (await toasts(page)).filter((x) => /Cinematic view is off/.test(x));
	h.check(told.length === 1 && /refuses its pictures\. Back to the standard view\./.test(told[0]), `   one toast in plain words (${JSON.stringify(told)})`);
	await place(page, '');
	await page.waitForTimeout(800);
	back = await standardBack(page);
	h.check(!back.own && back.opacity !== '0', `   the standard view is back (${JSON.stringify(back)})`);
	const shot4 = await page.screenshot();
	if (SHOTS) fs.writeFileSync(`${SHOTS}/4-standard-back.png`, shot4);
	const p4 = await lit(page, 'data:image/png;base64,' + shot4.toString('base64'), '4-page');
	h.check(p4.lit > 0.5, `   and the page is not black (${(p4.lit * 100).toFixed(1)} % lit)`);

	// ---- 5. a start that draws nothing (its own page: off is off for the session) ----
	const B = await open(browser, 'B');
	await place(B.page, '');
	await B.page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).firstPictureForTest(4000, 'dead'));
	const t5 = Date.now();
	await start(B.page);
	/** @type {string[]} */
	const modes5 = [];
	while (Date.now() - t5 < 20000) {
		s = await state(B.page);
		if (modes5[modes5.length - 1] !== s.mode) modes5.push(s.mode);
		if (s.mode === 'off' && s.disabled) break;
		await B.page.waitForTimeout(50);
	}
	const ms5 = Date.now() - t5;
	h.check(!modes5.includes('on'), `5. a start with no picture never said "on" (${modes5.join(' > ')})`);
	h.check(s.mode === 'off' && /first picture did not come/.test(String(s.disabled)) && ms5 > 3500 && ms5 < 12000, `   off with its reason after the wait (${s.mode}, "${s.disabled}", ${ms5} ms of a 4 s wait)`);
	const told5 = (await toasts(B.page)).filter((x) => /Cinematic view is off/.test(x));
	h.check(told5.length === 1 && /first picture did not come\. Back to the standard view\./.test(told5[0]), `   one toast in plain words (${JSON.stringify(told5)})`);
	back = await standardBack(B.page);
	h.check(!back.own && back.opacity !== '0', `   the standard view is back (${JSON.stringify(back)})`);
	await h.finish(browser);
});
