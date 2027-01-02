// A GRAPHICS CARD THAT DOES NOT ANSWER (2.10.2). Seen: the Cinematic view asked the card for its programs, the card never
// answered, and the view stayed at "entering" for good: switching it off did nothing, the 3D area stayed dark.
//   0. a normal on and off (premise).
//   1. the programs come slowly, one every 2 s, with a limit of 3 s without an answer: the view comes up
//      (the limit is time WITHOUT an answer, not time in total).
//   2. the programs never come, off after 1 s, in a scene with water and a subdivided object: off within 2 s, the
//      standard view draws, no message; the scene bracket the unanswered compile opened is closed (water and the
//      subdivision view count 0, the scene's hooks are the ones from before the start).
//   3. the card answers the START itself only after the view has left: that device is given back, once, quietly;
//      a late refusal instead of a device is quiet too (no error left unhandled in the page).
//   4. off, then on again right away while the first start is still stuck: ends in "on", never in "entering"
//      (stuck at its programs; stuck at the start itself, whose late device must not take the new view with it).
//   5. the same with the card silent for both starts: ends in the ONE message; off after it is off at once.
//   6. after a reload the view is offered again.
//   7. off and on in the same moment (the off is overtaken, the first start goes on), card silent: the ONE message.
//   8. a PERSON switches it off while it starts (card silent): the real switch in the top bar, the shortcut and the
//      menu's Off row each end the start within 2 s, the standard view draws, no message, the saved wish is off;
//      the quality rows stay disabled while it starts; a double click on the switch and a held Shift+Z still end ON.
// The silent card is made from the page for 3 and 4b (navigator.gpu.requestAdapter held back), by the view's own
// neverAnswerNextStartForTest for the rest. Needs a hardware WebGPU adapter (h.WEBGPU_ARGS).
//
//   APP_URL=https://localhost:7817/ node tests/e2e/cinematic-no-answer.test.cjs
const h = require('./helpers.cjs');

const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const STORAGE = { debugCinematicSoftware: '1' };
const MESSAGE = /Cinematic view is off/;

/** @param {any} page */
const state = (page) => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s; });
/** @param {any} page */
const debug = (page) => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
/** @param {any} page */
const toasts = (page) => page.evaluate(() => { let t; window.__tp.test.v1.toastStore.subscribe((x) => (t = x))(); return (t ?? []).map((/** @type {any} */ x) => (typeof x === 'string' ? x : String(x?.text ?? ''))); });
/** @param {any} page */
const messages = async (page) => (await toasts(page)).filter((m) => MESSAGE.test(m));
/** ms until the mode is `want` (polled in the page, every mode seen on the way), -1 after `ms` @param {any} page @param {string} want @param {number} ms */
const msUntil = (page, want, ms) =>
	page.evaluate(
		async ([want, ms]) => {
			const t0 = performance.now();
			const read = () => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; };
			/** @type {string[]} */
			const seen = [];
			while (performance.now() - t0 < ms) {
				const m = read();
				if (seen[seen.length - 1] !== m) seen.push(m);
				if (m === want) return { ms: Math.round(performance.now() - t0), seen };
				await new Promise((r) => setTimeout(r, 20));
			}
			return { ms: -1, seen };
		},
		[want, ms]
	);
/** the standard view: its context is alive, its canvas is shown, the Cinematic canvas is gone, and it draws frames @param {any} page */
const standard = (page) =>
	page.evaluate(async () => {
		let r;
		window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))();
		const f0 = r.info.render.frame;
		await new Promise((res) => setTimeout(res, 700));
		return { lost: r.getContext().isContextLost(), opacity: r.domElement.style.opacity, cine: !!document.getElementById('cinematic-canvas'), frames: r.info.render.frame - f0 };
	});
/** @param {any} v */
const draws = (v) => !v.lost && v.opacity !== '0' && !v.cine && v.frames > 3;
/** @param {any} page @param {number} [everyMs] */
const silent = (page, everyMs) => page.evaluate(async (ms) => (await window.__tp.test.v1.cinematicState.cinematicView()).neverAnswerNextStartForTest(ms ?? Infinity), everyMs ?? null);
/** @param {any} page @param {number} ms 0 = as shipped */
const limit = (page, ms) => page.evaluate(async (ms) => (await window.__tp.test.v1.cinematicState.cinematicView()).startLimitForTest(ms), ms);
/** @param {any} page */
const on = (page) => page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
/** @param {any} page */
const off = (page) => page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(false));

/** in the page: the next start's adapter can be held back (`__slow` ms, once), and every device given back is counted */
const watchCard = () => {
	const w = /** @type {any} */ (window);
	const gpu = /** @type {any} */ (navigator).gpu;
	const ask = gpu.requestAdapter.bind(gpu);
	w.__slow = 0;
	w.__refuse = false;
	w.__unhandled = [];
	window.addEventListener('unhandledrejection', (e) => void w.__unhandled.push(String(e.reason?.message ?? e.reason).slice(0, 160)));
	w.__late = { asked: 0, device: null, at: 0, destroyed: 0, others: 0 };
	gpu.requestAdapter = async (/** @type {any} */ o) => {
		const ms = w.__slow;
		if (!ms) return ask(o);
		w.__slow = 0;
		w.__late = { asked: 1, device: null, at: 0, destroyed: 0, others: 0 };
		await new Promise((r) => setTimeout(r, ms));
		if (w.__refuse) return (w.__refuse = false), (w.__late.asked = 2), null;
		const adapter = await ask(o);
		if (!adapter) return adapter;
		const make = adapter.requestDevice.bind(adapter);
		adapter.requestDevice = async (/** @type {any} */ d) => {
			const device = await make(d);
			w.__late.device = device;
			w.__late.at = Math.round(performance.now());
			return device;
		};
		return adapter;
	};
	const P = /** @type {any} */ (globalThis).GPUDevice.prototype;
	const destroy = P.destroy;
	P.destroy = function () {
		if (this === w.__late.device) w.__late.destroyed++;
		else w.__late.others++;
		return destroy.call(this);
	};
};
/** @param {any} page */
const late = (page) => page.evaluate(() => { const w = /** @type {any} */ (window); const l = w.__late; return { asked: l.asked, handed: !!l.device, destroyed: l.destroyed, unhandled: w.__unhandled }; });
/** the person presses again right away (a press later, not the same moment) */
const AGAIN_MS = 100;

/** @param {any} page @param {string} label */
async function trip(page, label) {
	await on(page);
	const a = await msUntil(page, 'on', 60000);
	await page.waitForTimeout(800);
	await off(page);
	const b = await msUntil(page, 'off', 20000);
	const v = await standard(page);
	h.check(a.ms >= 0 && b.ms >= 0 && draws(v), `${label}: a normal on (${a.ms} ms) and off (${b.ms} ms), the standard view draws (${JSON.stringify(v)})`);
	return a.ms >= 0 && b.ms >= 0;
}

/** water + a subdivided box; resolves when both draw @param {any} page */
async function waterAndSubdivision(page) {
	const box = await page.evaluate(async () => {
		const t = window.__tp.test.v1;
		t.waterActions.makeWater(t.addObjects.spawnAtPoint('/create Box 12 1 12', [0, -0.5, 6]), 'ocean');
		const o = t.addObjects.spawnAtPoint('/create Box 1 1 1', [3, 0.5, -2]);
		await (await t.subdivProp.loadSubdivView()).setPreviewDropForTest(0);
		t.subdivProp.setSubdivision(o.uuid, { levels: 2 });
		return o.uuid;
	});
	await h.eventually(
		() => brackets(page, box),
		(/** @type {any} */ f) => f.water.ready > 0 && f.subdivision.drawn,
		'premise: the water and the subdivided box are drawn in the standard view',
		30000
	);
	return box;
}
/** what the water and the subdivision view count, and whether the scene's hooks are the remembered ones @param {any} page @param {string} box @param {boolean} [remember] the hooks as they are now */
const brackets = (page, box, remember = false) =>
	page.evaluate(([box, remember]) => {
		const w = /** @type {any} */ (window);
		const t = w.__tp.test.v1;
		let g;
		t.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
		let scene = g;
		while (scene.parent) scene = scene.parent;
		const d = t.waterRuntime.waterDebug();
		const view = t.subdivProp.subdivViewNow();
		const hooks = [scene.onBeforeRender, scene.onAfterRender];
		if (remember) w.__hooks = hooks;
		const same = w.__hooks ? hooks.every((f, i) => f === w.__hooks[i]) : null;
		return {
			water: { depth: d.depth, ready: d.entries.filter((/** @type {any} */ e) => e.visible && e.ready).length, drawCalls: d.drawCalls },
			subdivision: { depth: view?.viewDepth(), drawn: !!view?.viewState().find((/** @type {any} */ e) => e.uuid === box)?.drawn },
			same
		};
	}, [box, remember]);

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } }, storage: STORAGE });
	let page = A.page;
	const offered = await page.evaluate(() => window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing(`Cinematic is not offered here: ${(await state(page)).why}`);
	await h.webgpuPremise(page);
	await page.evaluate(watchCard);
	await page.evaluate(() => {
		const t = window.__tp.test.v1;
		for (const x of [-2, 0, 2]) t.addObjects.spawnAtPoint('/create Box 1 1 1', [x, 0.5, 0]);
		t.addObjects.spawnAtPoint('/create Sphere 0.5', [0, 2, 0]);
	});
	// the boot may turn the view on by itself (the preference, 4 s in): every case starts from off
	await page.waitForTimeout(5000);
	await off(page);
	await msUntil(page, 'off', 15000);

	// ---- 0. premise ----
	if (!(await trip(page, '0. before'))) h.fixtureMissing('a normal Cinematic trip does not work here');

	// ---- 1. slow answers are answers ----
	await limit(page, 3000);
	await silent(page, 2000);
	await on(page);
	let w = await msUntil(page, 'on', 120000);
	let said = await messages(page);
	h.check(w.ms > 3000 && said.length === 0, `1. one program every 2 s, limit 3 s without an answer: the view comes up (${w.ms} ms, ${w.seen.join(' > ')}, messages ${said.length})`);
	await off(page);
	w = await msUntil(page, 'off', 20000);
	h.check(w.ms >= 0, `   and off again (${w.ms} ms)`);
	await limit(page, 0);

	// ---- 2. never answered, off after 1 s; water + subdivision ----
	const box = await waterAndSubdivision(page);
	await page.waitForTimeout(1500); // what installs its own scene hooks late (water, the subdivision view) has done so
	const before = await brackets(page, box, true);
	h.check(before.water.depth === 0 && before.subdivision.depth === 0, `2. before the start no scene bracket is open (water ${before.water.depth}, subdivision ${before.subdivision.depth})`);
	await silent(page);
	await on(page);
	await page.waitForTimeout(1000);
	let s = await state(page);
	h.check(s.mode === 'entering', `   the card never answers: after 1 s the view is still starting (mode ${s.mode})`);
	await off(page);
	w = await msUntil(page, 'off', 45000);
	h.check(w.ms >= 0 && w.ms <= 2000, `   off is off within 2 s (${w.ms} ms; -1 = not in 45 s)`);
	let v = await standard(page);
	h.check(draws(v), `   the standard view draws (${JSON.stringify(v)})`);
	s = await state(page);
	said = await messages(page);
	h.check(!s.disabled && said.length === 0, `   no failure message, still offered (disabled "${s.disabled ?? ''}", messages ${said.length})`);
	const after = await h.eventually(() => brackets(page, box), (/** @type {any} */ f) => f.water.ready > 0 && f.subdivision.drawn, '   the water and the subdivided box are drawn again', 20000).catch(() => null);
	const b = await brackets(page, box);
	h.check(b.water.depth === 0 && b.subdivision.depth === 0, `   the bracket the compile opened is closed: water counts ${b.water.depth}, the subdivision view ${b.subdivision.depth} (1 = stand-in for good)`);
	h.check(b.water.drawCalls > 0 && b.water.ready > 0 && b.subdivision.drawn, `   the water is drawn as water, the box as its surface (${JSON.stringify({ water: b.water, subdivision: b.subdivision })})`);
	h.check(b.same === true, `   the scene's render hooks are the ones from before the start (${b.same})`);
	void after;
	const ok2 = w.ms >= 0;
	if (ok2) await trip(page, '   after it');

	// ---- 3. the start itself is answered after the view has left ----
	await page.evaluate(() => void ((/** @type {any} */ (window)).__slow = 3000));
	await on(page);
	await page.waitForTimeout(1000);
	await off(page);
	w = await msUntil(page, 'off', 20000);
	h.check(w.ms >= 0 && w.ms <= 2000, `3. the card holds the start back for 3 s, off after 1 s: off within 2 s (${w.ms} ms)`);
	await page.waitForTimeout(4000); // the card has answered by now
	let l = await late(page);
	h.check(l.asked === 1 && l.handed, `   the card answered after the view had left and handed a device over (${JSON.stringify(l)})`);
	h.check(l.destroyed === 1, `   that device is given back, once (destroy called ${l.destroyed} times)`);
	s = await state(page);
	said = await messages(page);
	v = await standard(page);
	h.check(s.mode === 'off' && !s.disabled && said.length === 0 && draws(v), `   quietly: off, still offered, no message, the standard view draws (mode ${s.mode}, disabled "${s.disabled ?? ''}", messages ${said.length}, ${JSON.stringify(v)})`);
	await trip(page, '   after it');
	// the late answer is a refusal (no adapter): nothing to give back, nothing left unhandled, nobody told
	await page.evaluate(() => void (((/** @type {any} */ (window)).__slow = 3000), ((/** @type {any} */ (window)).__refuse = true)));
	await on(page);
	await page.waitForTimeout(1000);
	await off(page);
	w = await msUntil(page, 'off', 20000);
	await page.waitForTimeout(4000);
	l = await late(page);
	s = await state(page);
	said = await messages(page);
	h.check(w.ms >= 0 && w.ms <= 2000 && l.asked === 2, `   the card refuses the start after 3 s, off after 1 s: off within 2 s, and the refusal came (${w.ms} ms, asked ${l.asked})`);
	h.check(l.unhandled.length === 0, `   no error is left unhandled in the page (${JSON.stringify(l.unhandled)})`);
	h.check(s.mode === 'off' && !s.disabled && said.length === 0, `   quietly: off, still offered, no message (mode ${s.mode}, disabled "${s.disabled ?? ''}", messages ${said.length})`);
	await trip(page, '   after it');

	// ---- 4a. off, then on at once: stuck at its programs ----
	await silent(page);
	await on(page);
	await page.waitForTimeout(1000);
	await off(page);
	await page.waitForTimeout(AGAIN_MS);
	await on(page);
	w = await msUntil(page, 'on', 60000);
	said = await messages(page);
	h.check(w.ms >= 0 && said.length === 0, `4. programs never answered, off and on again right away: ends in "on" (${w.ms} ms, ${w.seen.join(' > ')}, messages ${said.length})`);
	await off(page);
	w = await msUntil(page, 'off', 20000);
	h.check(w.ms >= 0 && draws(await standard(page)), `   and off again, the standard view draws (${w.ms} ms)`);

	// ---- 4b. the same, stuck at the start itself; its late device must not take the new view with it ----
	await page.evaluate(() => void ((/** @type {any} */ (window)).__slow = 5000));
	await on(page);
	await page.waitForTimeout(1000);
	await off(page);
	await page.waitForTimeout(AGAIN_MS);
	await on(page);
	w = await msUntil(page, 'on', 60000);
	h.check(w.ms >= 0, `   start held back for 5 s, off and on again right away: ends in "on" (${w.ms} ms, ${w.seen.join(' > ')})`);
	await page.waitForTimeout(Math.max(1000, 6500 - Math.max(0, w.ms))); // the first start's card has answered by now
	l = await late(page);
	h.check(l.handed && l.destroyed === 1 && l.unhandled.length === 0, `   the first start's device came late and is given back, once (${JSON.stringify(l)})`);
	const p0 = (await debug(page)).pictures;
	await page.waitForTimeout(1000);
	const d = await debug(page);
	s = await state(page);
	said = await messages(page);
	h.check(s.mode === 'on' && !s.disabled && said.length === 0 && d.pictures > p0, `   the new view is untouched: on, no message, it draws (mode ${s.mode}, messages ${said.length}, pictures +${d.pictures - p0})`);
	await off(page);
	w = await msUntil(page, 'off', 20000);
	h.check(w.ms >= 0 && draws(await standard(page)), `   and off again, the standard view draws (${w.ms} ms)`);

	// ---- 5. silent for both starts: the ONE message ----
	await limit(page, 3000);
	await silent(page);
	await on(page);
	await page.waitForTimeout(1000);
	await off(page);
	await page.waitForTimeout(AGAIN_MS);
	await silent(page);
	await on(page);
	w = await msUntil(page, 'off', 40000);
	s = await state(page);
	h.check(w.ms >= 2000 && w.ms <= 10000 && s.mode === 'off', `5. the card is silent for both starts (limit 3 s): never left at "entering", off at the limit (${w.ms} ms, ${w.seen.join(' > ')})`);
	said = await messages(page);
	h.check(said.length === 1 && /did not answer in time\. Back to the standard view\./.test(said[0]), `   ONE message in plain words (${JSON.stringify(said).slice(0, 260)})`);
	h.check(/did not answer in time/.test(String(s.disabled)), `   off for the session with its reason ("${s.disabled}")`);
	v = await standard(page);
	h.check(draws(v), `   the standard view is back and draws (${JSON.stringify(v)})`);
	const t0 = Date.now();
	await off(page);
	w = await msUntil(page, 'off', 5000);
	h.check(w.ms >= 0 && Date.now() - t0 < 2000, `   off after it is off at once (${w.ms} ms)`);

	// ---- 6. a reload ----
	await page.reload();
	await page.waitForFunction(() => !!window.__tp?.test?.v1?.cinematicState, null, { timeout: 60000 });
	const again = await page.evaluate(() => window.__tp.test.v1.cinematicState.probeCinematic());
	h.check(again === true, `6. after a reload the view is offered again (${again})`);
	if (again) {
		await page.waitForTimeout(5000);
		await off(page);
		await msUntil(page, 'off', 15000);
		await trip(page, '   after the reload');
		// ---- 7. off and on in the same moment ----
		await limit(page, 3000);
		await silent(page);
		await on(page);
		await page.waitForTimeout(1000);
		await page.evaluate(() => {
			void window.__tp.test.v1.cinematicState.setCinematic(false);
			void window.__tp.test.v1.cinematicState.setCinematic(true);
		});
		w = await msUntil(page, 'off', 40000);
		s = await state(page);
		said = await messages(page);
		h.check(w.ms >= 500 && w.ms <= 10000 && s.mode === 'off', `7. card silent, off and on in the same moment: not left at "entering", off at the limit (${w.ms} ms, ${w.seen.join(' > ')})`);
		h.check(said.length === 1 && /did not answer in time/.test(said[0]) && /did not answer in time/.test(String(s.disabled)), `   with the ONE message (${said.length}, "${s.disabled}")`);
		h.check(draws(await standard(page)), '   the standard view is back and draws');

		// ---- 8. a person switches it off while it starts ----
		await page.reload();
		await page.waitForFunction(() => !!window.__tp?.test?.v1?.cinematicState, null, { timeout: 60000 });
		await page.waitForTimeout(5000);
		await page.locator('#restore-session-dismiss').click({ timeout: 3000 }).catch(() => {}); // the dialog would take the presses
		await off(page);
		await msUntil(page, 'off', 15000);
		await limit(page, 0);
		/** what a person sees of the switch and the menu rows @returns {Promise<any>} */
		const controls = () =>
			page.evaluate(() => {
				const b = /** @type {any} */ (document.getElementById('cinematic-toggle'));
				const row = (/** @type {string} */ q) => /** @type {any} */ (document.getElementById('preview-cine-' + q))?.disabled ?? null;
				let p;
				window.__tp.test.v1.cinematicState.cinematicPrefs.subscribe((/** @type {any} */ x) => (p = x))();
				return { disabled: b?.disabled, busy: b?.getAttribute('aria-busy'), title: b?.title, off: row('off'), basic: row('basic'), wish: p.on };
			});
		/** the start is stuck, then `press`: off within 2 s, the standard view, no message, the wish is off @param {string} label @param {() => Promise<any>} press */
		const stuckThenPress = async (label, press) => {
			await silent(page);
			await on(page);
			await page.waitForTimeout(1000);
			const st = await state(page);
			const t = Date.now();
			const err = await press().then(() => '', (/** @type {any} */ e) => String(e?.message ?? e).split('\n')[0]);
			const m = await msUntil(page, 'off', 4000);
			const took = Date.now() - t;
			h.check(st.mode === 'entering' && !err && m.ms >= 0 && took <= 2000, `${label} while the start is stuck (mode ${st.mode}): off within 2 s (${m.ms >= 0 ? took : -1} ms${err ? ', ' + err.slice(0, 120) : ''})`);
			if (m.ms < 0) {
				await off(page);
				await msUntil(page, 'off', 45000);
			}
			const sv = await standard(page);
			const c = await controls();
			const ss = await state(page);
			const sm = await messages(page);
			h.check(draws(sv), `   the standard view draws (${JSON.stringify(sv)})`);
			h.check(!ss.disabled && sm.length === 0 && c.wish === false, `   no message, still offered, the saved wish is off (disabled "${ss.disabled ?? ''}", messages ${sm.length}, wish ${c.wish})`);
		};
		// 8a. the switch itself, pressed for on and for off
		await silent(page);
		await page.click('#cinematic-toggle');
		await page.waitForTimeout(1000);
		s = await state(page);
		let c = await controls();
		h.check(s.mode === 'entering' && c.disabled === false && c.busy === 'true' && c.title === 'Cinematic view is starting. Press to stop', `8. the switch while the view starts: enabled, busy, says how to stop (mode ${s.mode}, ${JSON.stringify(c)})`);
		await off(page);
		await msUntil(page, 'off', 45000);
		await stuckThenPress('   the switch pressed', () => page.click('#cinematic-toggle', { timeout: 1500 }));
		// 8b. the shortcut
		await stuckThenPress('   Shift+Z', async () => {
			await page.mouse.move(640, 450);
			await page.keyboard.press('Shift+Z');
		});
		// 8c. the menu's Off row; the quality rows wait
		await page.click('#preview-more');
		await page.waitForSelector('#preview-cine-off', { timeout: 5000 });
		await stuckThenPress('   the menu row Off', async () => {
			c = await controls();
			if (c.off !== false || c.basic !== true) throw new Error(`rows while starting: off disabled ${c.off}, basic disabled ${c.basic}`);
			await page.click('#preview-cine-off', { timeout: 1500 });
		});
		if (await page.evaluate(() => document.getElementById('preview-more')?.getAttribute('aria-expanded') === 'true')) await page.click('#preview-more');
		// 8d. a double click starts it and does not stop it
		// (a slow one: the second click arrives when the start is under way or done, where a press means off)
		await page.click('#cinematic-toggle');
		await page.waitForTimeout(150);
		await page.mouse.down({ clickCount: 2 }); // page.click with clickCount 2 would send a first click too
		await page.mouse.up({ clickCount: 2 });
		w = await msUntil(page, 'on', 60000);
		await page.waitForTimeout(1500);
		s = await state(page);
		c = await controls();
		h.check(w.ms >= 0 && s.mode === 'on' && c.wish === true, `   a double click on the switch ends ON (${w.ms} ms, ${w.seen.join(' > ')}, mode ${s.mode}, wish ${c.wish})`);
		await off(page);
		w = await msUntil(page, 'off', 20000);
		h.check(w.ms >= 0 && draws(await standard(page)), `   and off again (${w.ms} ms)`);
		// 8e. Shift+Z held down: the key repeats, the repeats are not presses
		await page.mouse.move(640, 450);
		await page.keyboard.down('Shift');
		await page.keyboard.down('KeyZ');
		await page.waitForTimeout(500);
		await page.keyboard.down('KeyZ'); // a second down without an up is a repeat (one: two would switch it off and on again)
		await page.keyboard.up('KeyZ');
		await page.keyboard.up('Shift');
		w = await msUntil(page, 'on', 60000);
		await page.waitForTimeout(1500);
		s = await state(page);
		c = await controls();
		h.check(w.ms >= 0 && s.mode === 'on' && c.wish === true, `   Shift+Z held down (the key repeats) ends ON (${w.ms} ms, ${w.seen.join(' > ')}, mode ${s.mode}, wish ${c.wish})`);
		await off(page);
		w = await msUntil(page, 'off', 20000);
		h.check(w.ms >= 0, `   and off again (${w.ms} ms)`);
	}
	await h.finish(browser);
});
