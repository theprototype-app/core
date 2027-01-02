// 100 C1 — THE CINEMATIC VIEW SWITCH, end to end: the "Preview" pill turns the WebGPU view on and off, the
// editor keeps working while it draws (selection + outline, undo, flows, physics, Play, autosave, a second
// peer), Shift+Z toggles it, photo and frame capture go through it, and a graphics failure (a compile error,
// a lost device) falls back by itself with a toast, the switch then off for the session.
//
// GPU: real WebGPU wants a GPU slot (E2E_GPU=1, desk case "gpu"). On software GL the page gets a SwiftShader
// adapter, which the offer refuses; `debugCinematicSoftware=1` lets the suite through on it (slow, but the same
// code). If the browser has no WebGPU at all the suite is RED (FIXTURE MISSING, rc 2) with the reason. On a Mac the suite asks for the
// machine's GPU itself (h.WEBGPU_ARGS: --enable-gpu), and h.webgpuPremise checks it is not a software adapter
// (allowed only on the GitHub runner or with E2E_SOFTWARE_WEBGPU=1).
//
//   APP_URL=https://theprototype.app:7034/ e2e-slot --dev $PWD 7034 -- node tests/e2e/cinematic-view.test.cjs
const h = require('./helpers.cjs');

// WEBGPU_ARGS: this machine's GPU on a slot that hands no GPU_ARGS (on a Mac: --enable-gpu, or WebGPU is SwiftShader)
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const STORAGE = { debugCinematicSoftware: '1' };

/** @param {any} page */
const state = (page) => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s; });
/** @param {any} page */
const debug = (page) => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
/** @param {any} page */
const mode = async (page) => (await state(page)).mode;
/** @param {any} page */
const objectCount = (page) => page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.children.length; });
/** @param {any} page */
const toasts = (page) => page.evaluate(() => { let t; window.__tp.test.v1.toastStore.subscribe((x) => (t = x))(); return (t ?? []).map((/** @type {any} */ x) => (typeof x === 'string' ? x : String(x?.text ?? ''))); });

/** how much of the view's own canvas is not one flat colour (a drawn frame, not a blank one) @param {any} page */
const drawnShare = (page) =>
	page.evaluate(async () => {
		const url = await (await window.__tp.test.v1.cinematicState.cinematicView()).grabCinematic();
		if (!url) return -1;
		const img = new Image();
		img.src = url;
		await img.decode();
		const c = document.createElement('canvas');
		c.width = 160;
		c.height = 90;
		const x = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
		x.drawImage(img, 0, 0, 160, 90);
		const d = x.getImageData(0, 0, 160, 90).data;
		const [r0, g0, b0] = [d[0], d[1], d[2]];
		let off = 0;
		for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r0) + Math.abs(d[i + 1] - g0) + Math.abs(d[i + 2] - b0) > 24) off++;
		return off / (d.length / 4);
	});

/** @param {any} page @param {string} want @param {string} label @param {number} [ms] */
/** mean luma (0-255) of the WebGL view, drawn and read in one task */
const glLuma = (page) =>
	page.evaluate(() => {
		const t = window.__tp.test.v1;
		let r, sc, c;
		t.globalRenderer.subscribe((x) => (r = x))();
		t.globalScene.subscribe((x) => (sc = x))();
		t.globalCamera.subscribe((x) => (c = x))();
		r.render(sc, c);
		const k = document.createElement('canvas');
		k.width = 160;
		k.height = 90;
		const x = /** @type {CanvasRenderingContext2D} */ (k.getContext('2d'));
		x.drawImage(r.domElement, 0, 0, 160, 90);
		const d = x.getImageData(0, 0, 160, 90).data;
		let l = 0;
		for (let i = 0; i < d.length; i += 4) l += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
		return +(l / (d.length / 4)).toFixed(1);
	});
/**
 * mean luma (0-255) of a small patch of the WebGL view at one object's centre, drawn and read in one task: a
 * mirror ball is lit by the environment map alone, so a PMREM that came back empty reads black here while the
 * whole-frame mean (floor, background, direct light) moves far less
 * (`hidden`: the same patch with the object not drawn, the premise that the patch IS the object)
 * @param {any} page @param {string} uuid @param {boolean} [hidden] @returns {Promise<{ luma: number, x: number, y: number, inFrame: boolean }>}
 */
const patchLuma = (page, uuid, hidden = false) =>
	page.evaluate(([uuid, hidden]) => {
		const t = window.__tp.test.v1;
		let r, sc, c;
		t.globalRenderer.subscribe((x) => (r = x))();
		t.globalScene.subscribe((x) => (sc = x))();
		t.globalCamera.subscribe((x) => (c = x))();
		const o = sc.getObjectByProperty('uuid', uuid);
		const P = o.getWorldPosition(c.position.clone()).project(c);
		const was = o.visible;
		if (hidden) o.visible = false;
		r.render(sc, c);
		o.visible = was;
		const W = 480, H = 300, N = 4;
		const k = document.createElement('canvas');
		k.width = W;
		k.height = H;
		const x = /** @type {CanvasRenderingContext2D} */ (k.getContext('2d'));
		x.drawImage(r.domElement, 0, 0, W, H);
		const px = Math.round((P.x * 0.5 + 0.5) * W) - 8, py = Math.round((1 - (P.y * 0.5 + 0.5)) * H) - 8; // off the centre: a gizmo's origin sits there
		const inFrame = P.z < 1 && px >= N && py >= N && px < W - N && py < H - N;
		if (!inFrame) return { luma: -1, x: px, y: py, inFrame };
		const d = x.getImageData(px - N, py - N, 2 * N + 1, 2 * N + 1).data;
		let l = 0;
		for (let i = 0; i < d.length; i += 4) l += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
		return { luma: +(l / (d.length / 4)).toFixed(1), x: px, y: py, inFrame };
	}, /** @type {[string, boolean]} */ ([uuid, hidden]));
/** the patch once it has stopped changing (an HDRI arrives in tiers: a read taken mid-way is not the "before") @param {any} page @param {string} uuid */
async function settledPatch(page, uuid) {
	let last = await patchLuma(page, uuid);
	for (let i = 0, same = 0; i < 40 && same < 3; i++) {
		await page.waitForTimeout(700);
		const now = await patchLuma(page, uuid);
		same = Math.abs(now.luma - last.luma) <= 1 ? same + 1 : 0;
		last = now;
	}
	return last;
}
/** the same patch in the Cinematic view's own picture, read right after a draw @param {any} page @param {string} uuid @returns {Promise<number>} */
const cinePatch = (page, uuid) =>
	page.evaluate(async (uuid) => {
		const t = window.__tp.test.v1;
		let sc, c;
		t.globalScene.subscribe((x) => (sc = x))();
		t.globalCamera.subscribe((x) => (c = x))();
		const own = (await t.cinematicState.cinematicView()).cinematicLiveForTest().canvas;
		const url = await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(own.toDataURL('image/png')))));
		const img = new Image();
		img.src = url;
		await img.decode();
		const k = new OffscreenCanvas(480, 300), x = k.getContext('2d');
		x.drawImage(img, 0, 0, 480, 300);
		const P = sc.getObjectByProperty('uuid', uuid).getWorldPosition(c.position.clone()).project(c);
		const d = x.getImageData(Math.round((P.x * 0.5 + 0.5) * 480) - 12, Math.round((1 - (P.y * 0.5 + 0.5)) * 300) - 12, 9, 9).data;
		let l = 0;
		for (let i = 0; i < d.length; i += 4) l += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
		return +(l / 81).toFixed(1);
	}, uuid);
/** the environment texture's name (hdriRuntime: source and tier) @param {any} page */
const envName = (page) => page.evaluate(() => { let sc; window.__tp.test.v1.globalScene.subscribe((x) => (sc = x))(); return String(sc?.environment?.name ?? ''); });
/** the main camera's projection and how many cameras (incl. shadow cameras) are not on the WebGL renderer's system */
const camState = (page) =>
	page.evaluate(() => {
		const t = window.__tp.test.v1;
		let r, sc, c;
		t.globalRenderer.subscribe((x) => (r = x))();
		t.globalScene.subscribe((x) => (sc = x))();
		t.globalCamera.subscribe((x) => (c = x))();
		let foreign = c.coordinateSystem !== r.coordinateSystem ? 1 : 0;
		sc.traverse((o) => {
			const cam = o.isLight ? o.shadow?.camera : o.isCamera && o !== c ? o : null;
			if (cam && cam.coordinateSystem !== r.coordinateSystem) foreign++;
		});
		return { proj: c.projectionMatrix.elements.map((v) => v.toFixed(5)).join(','), foreign };
	});
const waitMode = (page, want, label, ms = 90000) => h.eventually(() => mode(page), (m) => m === want, label, ms);

/** poll without recording a check: the value once `pred` holds, else null @param {() => Promise<any>} fn @param {(v: any) => boolean} pred @param {number} ms */
async function poll(fn, pred, ms) {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		const v = await fn();
		if (pred(v)) return v;
		await new Promise((r) => setTimeout(r, 250));
	}
	return null;
}

/** C2-1: every troika text in the scene and its canvas-texture cover (null when the view is off) @param {any} page */
const labelState = (page) =>
	page.evaluate(async () => {
		const t = window.__tp.test.v1;
		const live = (await t.cinematicState.cinematicView()).cinematicLiveForTest();
		let sc;
		t.globalScene.subscribe((x) => (sc = x))();
		/** @type {any[]} */
		const texts = [];
		let quads = 0;
		sc.traverse((/** @type {any} */ o) => {
			if (o.name === 'cinematic-text-quad') quads++;
			if (typeof o.sync !== 'function' || !('textRenderInfo' in o)) return; // a troika text
			const m = o.material;
			texts.push({ text: String(o.text ?? ''), name: o.name, troikaDraws: Array.isArray(m) ? m.some((x) => x?.isTroikaTextMaterial) : !!m?.isTroikaTextMaterial, cover: live?.labels?.recordOf(o) ?? null });
		});
		return { stats: live?.labels?.stats() ?? null, texts, quads };
	});
/** the share of the view's pixels the text quads change (a frame with them minus a frame without) @param {any} page */
const labelInk = (page) =>
	page.evaluate(async () => {
		const v = await window.__tp.test.v1.cinematicState.cinematicView();
		const labels = v.cinematicLiveForTest()?.labels;
		if (!labels) return -1;
		const frames = (/** @type {number} */ n) => new Promise((r) => { const step = () => (n-- <= 0 ? r(undefined) : requestAnimationFrame(step)); step(); });
		const grab = async () => {
			const img = new Image();
			img.src = /** @type {string} */ (await v.grabCinematic());
			await img.decode();
			const c = document.createElement('canvas');
			c.width = 320;
			c.height = 180;
			const x = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
			x.drawImage(img, 0, 0, 320, 180);
			return x.getImageData(0, 0, 320, 180).data;
		};
		labels.hideForTest(true);
		await frames(30);
		const off = await grab();
		labels.hideForTest(false);
		await frames(30);
		const on = await grab();
		let n = 0;
		for (let i = 0; i < on.length; i += 4) if (Math.abs(on[i] - off[i]) + Math.abs(on[i + 1] - off[i + 1]) + Math.abs(on[i + 2] - off[i + 2]) > 30) n++;
		return n / (on.length / 4);
	});

/**
 * G30: record every toast and every showing of the switch's reason note from now on. The note stays 10 s
 * and a toast a few seconds, and a loaded slot can take longer than that between the failure and the
 * check (r4: s9 read both after they had gone), so the check reads what the USER WAS SHOWN, not only
 * what is still on screen. Call before the press. @param {any} page
 */
async function watchFallback(page) {
	await page.evaluate(() => {
		const seen = { toasts: /** @type {string[]} */ ([]), notes: /** @type {string[]} */ ([]) };
		/** @type {any} */ (window).__g30seen = seen;
		window.__tp.test.v1.toastStore.subscribe((/** @type {any} */ list) => {
			for (const x of list ?? []) {
				const m = typeof x === 'string' ? x : String(x?.text ?? '');
				if (m && !seen.toasts.includes(m)) seen.toasts.push(m);
			}
		});
		setInterval(() => {
			const w = document.getElementById('cinematic-why');
			if (w && !w.hidden && w.textContent && !seen.notes.includes(w.textContent)) seen.notes.push(w.textContent);
		}, 100);
	});
}

/** what watchFallback recorded @param {any} page @returns {Promise<{toasts: string[], notes: string[]}>} */
const seenFallback = (page) => page.evaluate(() => /** @type {any} */ (window).__g30seen ?? { toasts: [], notes: [] });

/**
 * G30: the fallback after a dropped instance / lost device, as the user sees it: the view's own note (never
 * "Something went wrong"), the switch still on screen, disabled, with the reason, no unhandled rejection,
 * and the WebGL view drawing again.
 * @param {any} P a peer from setupPage @param {string} label @param {RegExp} [re] the reason (141.991: an invalid canvas has its own)
 */
async function assertFallback(P, label, re = /lost/) {
	const page = P.page;
	// the press starts the view first (mode 'entering'): wait for the failure itself, then for the teardown
	await h.eventually(() => state(page), (v) => !!v?.disabled, label + ': the start failed and said so', 90000);
	await waitMode(page, 'off', label + ': the view fell back');
	const s = await state(page);
	h.check(s.offered === false && re.test(s.disabled ?? ''), `${label}: off for the session with its reason (${JSON.stringify({ why: s.why, disabled: s.disabled, error: s.error })})`);
	const seen = await seenFallback(page);
	const t = [...new Set([...(await toasts(page)), ...seen.toasts])];
	h.check(t.some((m) => /Cinematic view is off: /.test(m) && re.test(m)), `   the view's own note says so (${JSON.stringify(t).slice(0, 240)})`);
	h.check(!t.some((m) => /Something went wrong/i.test(m)), '   and no "Something went wrong" toast');
	await page.waitForSelector('#cinematic-toggle', { timeout: 10000 }).catch(() => null);
	const sw = await page.evaluate(() => {
		const b = document.getElementById('cinematic-toggle');
		const w = document.getElementById('cinematic-why');
		return b ? { disabled: b.getAttribute('aria-disabled'), why: b.getAttribute('data-why'), title: b.getAttribute('title'), note: w && !w.hidden ? w.textContent : null } : null;
	});
	const note = sw?.note ?? seen.notes.find((n) => re.test(n)) ?? null;
	h.check(!!sw && sw.disabled === 'true' && re.test(sw.why ?? '') && re.test(sw.title ?? '') && re.test(note ?? ''), `   the switch stays, disabled, and shows the reason (${JSON.stringify({ ...sw, note })})`);
	await page.click('#cinematic-toggle', { force: true }); // aria-disabled: Playwright would wait for "enabled"
	await page.waitForTimeout(400);
	h.check((await mode(page)) === 'off', '   pressing it does not start the view again');
	const rejections = h.pageErrors(P).filter((e) => /Instance|popErrorScope|WebGPU|GPU/i.test(JSON.stringify(e)));
	h.check(rejections.length === 0, `   0 unhandled rejections from the dropped instance (${JSON.stringify(rejections).slice(0, 300)})`);
	const gl = await page.evaluate(() => { let r; window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))(); return { lost: r.getContext().isContextLost(), opacity: r.domElement.style.opacity, gpuCanvas: !!document.getElementById('cinematic-canvas') }; });
	const luma = await glLuma(page);
	h.check(!gl.lost && gl.opacity === '' && !gl.gpuCanvas && luma > 1, `   the WebGL view draws again (${JSON.stringify(gl)}, luma ${luma})`);
}

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } }, storage: STORAGE });
	const page = A.page;

	const hasGpu = await page.evaluate(() => !!navigator.gpu);
	if (!hasGpu) {
		h.fixtureMissing('WebGPU in this browser (navigator.gpu missing): a desk.gpu suite, run it on a slot with a real GPU');
	}

	// ---- 1. offered, and the pill appears (mounted by the probe, not by App) ---------------------------------
	const offered = await page.evaluate(() => window.__tp.test.v1.cinematicState.probeCinematic());
	const why = (await state(page)).why;
	if (!offered) {
		h.fixtureMissing(`the Cinematic view in this browser (not offered: ${why}): a desk.gpu suite, run it on a slot with a real GPU`);
	}
	// the premise: a hardware adapter (helpers webgpuPremise; a Mac without --enable-gpu got SwiftShader)
	await h.webgpuPremise(page);
	await page.waitForSelector('#cinematic-toggle', { timeout: 30000 });
	h.check(true, '1. offered here, and the "Preview" pill is on screen');
	h.check((await page.getAttribute('#cinematic-toggle', 'aria-pressed')) === 'false', '   it starts off');
	// 100-int: the first-use hint shows once on this device, and is remembered
	const hintShown = await page.waitForSelector('#cinematic-hint', { timeout: 5000 }).then(() => true, () => false);
	const hintSeen = await page.evaluate(() => localStorage.getItem('cinematic:hintSeen'));
	h.check(hintShown && hintSeen === '1', `   the first-use hint shows once and is remembered (shown ${hintShown}, seen ${hintSeen})`);

	// a small scene: two boxes and a sphere on a floor
	const ids = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const a = s.addObjects.spawnAtPoint('/create Box 1 1 1', [0, 0.5, 0]);
		const b = s.addObjects.spawnAtPoint('/create Box 1 1 1', [1.6, 0.5, 0]);
		const c = s.addObjects.spawnAtPoint('/create Sphere 0.5', [-1.6, 3, 0]);
		return [a?.uuid, b?.uuid, c?.uuid];
	});
	h.check(ids.every(Boolean), `three objects to draw (${ids.length})`);

	// ---- 2. the pill turns it on; the WebGPU canvas draws a real frame ----------------------------------------
	await watchFallback(page);
	await page.click('#cinematic-toggle');
	// G30: a browser that drops the WebGPU instance while the view starts (a loaded software-GL worker) takes
	// the fallback path for real: assert it, run the forced-drop check, and skip the sections that need the view
	const came = await poll(() => state(page), (v) => v.mode === 'on' || (v.mode === 'off' && !!v.disabled), 90000);
	if (came?.mode === 'off' && /lost|canvas cannot be drawn/.test(came.disabled)) {
		h.sectionNotRun('2-8 the view on', 'gpu', `this browser dropped the WebGPU instance, or its canvas was invalid (141.991), while the view started (${came.disabled}); the fallback is checked instead`);
		await assertFallback(A, '2. a real drop', /canvas cannot be drawn/.test(came.disabled) ? /canvas cannot be drawn/ : /lost/);
		await forcedDrop(browser, A);
		return h.finish(browser);
	}
	await waitMode(page, 'on', 'the view came on after the press');
	h.check((await page.getAttribute('#cinematic-toggle', 'aria-pressed')) === 'true', '2. the pill reads pressed');
	h.check((await page.locator('#cinematic-hint').count()) === 0, '   the first-use hint goes away once the view is on');
	await page.waitForTimeout(1500);
	const share = await drawnShare(page);
	h.check(share > 0.02, `   the view's canvas holds a drawn frame (${(share * 100).toFixed(1)} % of pixels off the corner colour)`);
	const d1 = await debug(page);
	h.check(d1.errors.length === 0, `   no errors while entering (${JSON.stringify(d1.errors).slice(0, 300)})`);
	const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('cinematicView') || '{}'));
	h.check(prefs.on === true, `   the choice is kept on this device (${JSON.stringify(prefs)})`);

	// ---- 2b. C2-1: labels and flat text draw as canvas-texture quads ---------------------------------------------
	const sign = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const o = s.addObjects.spawnAtPoint('/create Text', [0, 2.2, 0.8]);
		if (o) s.textPathEdit.setTextPathFor(o.uuid, { text: 'Cinematic sign', size: 0.6 });
		return o?.uuid ?? null;
	});
	const pinned = await page.evaluate((id) => {
		const s = window.__tp.test.v1;
		s.annotationsHandler.addAnnotation(id);
		let cur;
		s.annotationsHandler.activeAnnotation.subscribe((v) => (cur = v))();
		if (!cur?.draft) return false;
		s.annotationsHandler.setAnnotation({ ...cur.draft, name: 'A note in the view', text: 'pin' });
		return true;
	}, ids[1]);
	h.check(!!sign && pinned, `2b. a flat text sign and a note pin join the scene with the view on (sign ${sign}, pin ${pinned})`);
	const covered = (/** @type {any} */ st, /** @type {RegExp} */ re) => st.texts.filter((x) => re.test(x.text)).some((x) => x.cover?.visible && x.cover.w > 0 && !x.troikaDraws);
	await h.eventually(() => labelState(page), (st) => covered(st, /^Cinematic sign$/), 'the sign gets its quads', 30000);
	const ls1 = await labelState(page);
	h.check(covered(ls1, /^Cinematic sign$/), `   the sign draws as a quad, troika's own draw off (${JSON.stringify(ls1.texts.filter((x) => /Cinematic/.test(x.text)))})`);
	// a desktop note pin is a DOM marker over the canvas (its troika number exists only in VR): it shows over the view as is
	const markers = () => page.evaluate(() => { let m; window.__tp.test.v1.annotationsHandler.noteMarkers.subscribe((x) => (m = x))(); return (m ?? []).length; });
	const marker = (await poll(markers, (n) => n >= 1, 10000)) ?? 0;
	h.check(marker >= 1, `   the note pin shows as its DOM marker over the view (${marker})`);
	h.check(ls1.texts.every((x) => !x.troikaDraws), `   no troika text draws itself while the view is on (${ls1.texts.filter((x) => x.troikaDraws).map((x) => x.text).join(', ') || 'none'})`);
	const ink = await labelInk(page);
	h.check(ink > 0.002, `   the quads put pixels on the view (${(ink * 100).toFixed(2)} % of the frame changes with them)`);
	const chip = (await state(page)).notShown;
	h.check(!/text/i.test(chip ?? ''), `   the "Not shown" chip does not name text (${JSON.stringify(chip)})`);
	// live: a longer text, a wider canvas
	const signW = ls1.texts.find((x) => x.text === 'Cinematic sign')?.cover?.w ?? 0;
	await page.evaluate((u) => window.__tp.test.v1.textPathEdit.setTextPathFor(u, { text: 'Cinematic sign, and some more words' }), sign);
	await h.eventually(() => labelState(page), (st) => (st.texts.find((x) => /some more words/.test(x.text))?.cover?.w ?? 0) > signW * 1.5, 'the sign quad follows the new text', 30000);
	const ls2 = await labelState(page);
	h.check((ls2.texts.find((x) => /some more words/.test(x.text))?.cover?.w ?? 0) > signW * 1.5, `   it updates live: the sign's canvas grew with its text (${signW} -> ${ls2.texts.find((x) => /some more words/.test(x.text))?.cover?.w} px)`);
	// a ping's name lives 4 s: its quad comes and goes with it
	const q0 = ls2.stats?.quads ?? 0;
	await page.evaluate(() => window.__tp.test.v1.ping.previewPing([1.6, 0, 0]));
	const lp = await poll(() => labelState(page), (st) => (st.stats?.quads ?? 0) > q0, 3500);
	h.check(!!lp && (lp.stats?.quads ?? 0) > q0, `   a ping's name gets a quad while it shows (${q0} -> ${lp?.stats?.quads})`);
	const lg = await poll(() => labelState(page), (st) => (st.stats?.quads ?? 0) === q0, 15000);
	h.check(!!lg && lg.quads === q0 && (lg.stats?.released ?? 0) >= 1, `   and is freed when the ping ends (${JSON.stringify(lg?.stats)})`);
	const d2b = await debug(page);
	h.check(d2b.errors.length === 0, `   no view errors with the labels (${JSON.stringify(d2b.errors).slice(0, 300)})`);

	// ---- 3. editing keeps working while the view draws ----------------------------------------------------------
	await page.evaluate((id) => window.__tp.test.v1.objectActions.selectObject(id), ids[0]);
	const sel = await page.evaluate(async () => {
		const v = await window.__tp.test.v1.cinematicState.cinematicView();
		return v.cinematicDebug().state.mode;
	});
	h.check(sel === 'on', '3. selecting an object leaves the view on');
	const n0 = await objectCount(page);
	await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await h.eventually(() => objectCount(page), (n) => n === n0 + 1, 'a box created while the view is on');
	await page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => objectCount(page), (n) => n === n0, 'undo takes it away again');
	h.check(true, '   create and undo work with the view on');

	// physics: the sphere falls
	await page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
	const y0 = await page.evaluate((id) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.getObjectByProperty('uuid', id)?.position.y; }, ids[2]);
	await page.waitForTimeout(2500);
	const world = await page.evaluate(() => window.__tp.test.v1.physics.physicsWorldDebug?.());
	const y1 = await page.evaluate((id) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return g.getObjectByProperty('uuid', id)?.position.y; }, ids[2]);
	h.check(!!world?.running, '   the wasm physics world started');
	if (world?.running) h.check(y1 < y0 - 0.5, `   physics runs: the sphere fell (${y0?.toFixed?.(2)} -> ${y1?.toFixed?.(2)})`);
	await page.evaluate(() => window.__tp.test.v1.physics.stopSimulation());
	h.check((await mode(page)) === 'on', '   the view stayed on through the simulation');

	// Play: the pill hides, the view keeps drawing
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	await page.waitForTimeout(800);
	h.check((await page.$('#cinematic-switch')) === null, '   in Play the switch hides');
	h.check((await mode(page)) === 'on' && (await drawnShare(page)) > 0.02, '   and the view keeps drawing');
	await page.evaluate(() => {
		window.__tp.test.v1.isLocked.set(false);
		if (document.pointerLockElement) document.exitPointerLock(); // as the app's exitPlay() does: a mouse still held by the canvas presses nothing below
	});
	await page.waitForFunction(() => !document.pointerLockElement, null, { timeout: 10000 });
	await page.waitForSelector('#cinematic-toggle', { timeout: 10000 });

	// autosave writes a snapshot while the WebGL context is released
	const w0 = await page.evaluate(() => { let s; window.__tp.test.v1.autosave.autosaveStatus.subscribe((v) => (s = v))(); return s.writes; });
	await page.evaluate(() => window.__tp.test.v1.autosave.saveNow());
	const st = await page.evaluate(() => { let s; window.__tp.test.v1.autosave.autosaveStatus.subscribe((v) => (s = v))(); return s; });
	h.check(st.writes > w0 && !st.lastError, `   autosave writes with the view on (writes ${w0} -> ${st.writes}, error ${st.lastError})`);

	// ---- 3b. a second peer edits; the change shows while the view is on -----------------------------------------
	const B = await h.setupPageQuiet(browser, 'B', [A], { context: { viewport: { width: 1200, height: 800 } } });
	try {
		// B joins A: an empty joiner adopts the host's world (A joining B would put A's unnamed work behind the connect decision)
		await h.connect(B, A);
		// C2-1: a second peer's name label (when the editor shows one for them) is covered like every troika text
		const bName = await B.page.evaluate(() => { let u; window.__tp.test.v1.username?.subscribe?.((x) => (u = x))(); return u ?? null; });
		const lb = await poll(() => labelState(page), (st) => st.texts.some((x) => x.text && x.text === bName), 8000);
		h.check(!!lb, `3b. premise: the editor shows a 3D name label for B (${bName}) (claude:9 S5: a real check, not a skip)`);
		if (lb) h.check(lb.texts.filter((x) => x.text === bName).every((x) => x.cover?.visible && !x.troikaDraws), `3b. B's name label draws as a quad (${JSON.stringify(lb.texts.filter((x) => x.text === bName))})`);
		const nA = await objectCount(page);
		await B.page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create sphere'));
		await h.eventually(() => objectCount(page), (n) => n === nA + 1, "the peer's sphere reached A", 30000);
		h.check((await mode(page)) === 'on', "3b. a peer's edit arrives and the view stays on");
		const d6 = await debug(page);
		h.check(d6.errors.length === 0, `   no view errors after the peer edit (${JSON.stringify(d6.errors).slice(0, 200)})`);
	} finally {
		await h.closePeer(B);
	}

	// ---- 4. photo and frame capture go through the view ---------------------------------------------------------
	const still = await page.evaluate(async () => {
		const v = await window.__tp.test.v1.cinematicState.cinematicView();
		const b = await v.viewStill({ width: 640, height: 360 });
		if (!b) return null;
		const bmp = await createImageBitmap(b);
		return { size: b.size, w: bmp.width, h: bmp.height };
	});
	h.check(!!still && still.w === 640 && still.h === 360 && still.size > 2000, `4. a photo still through the view at the asked size (${JSON.stringify(still)})`);
	h.check((await mode(page)) === 'on' && (await drawnShare(page)) > 0.02, '   the view draws on after the still');

	// a short video take: the recorder copies the view's frame right after it is drawn
	const take = await page.evaluate(async () => {
		const t = window.__tp.test.v1;
		const ok = await t.recording.startRecording({ mode: 'turntable', duration: 1.5, resolution: '720p' });
		if (!ok) {
			let s;
			t.recordingStores.recordingState.subscribe((v) => (s = v))();
			return { ok, error: s.error };
		}
		const s = await new Promise((resolve) => {
			const stop = t.recordingStores.recordingState.subscribe((v) => {
				if (v.status === 'done' || v.status === 'error') queueMicrotask(() => (stop(), resolve(v)));
			});
		});
		if (!s.result?.blob) return { ok, status: s.status, error: s.error };
		const v = document.createElement('video');
		v.muted = true;
		v.src = URL.createObjectURL(s.result.blob);
		await new Promise((r) => v.addEventListener('loadeddata', r, { once: true }));
		v.currentTime = Math.min(0.8, (s.result.durationMs ?? 1500) / 2000);
		await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
		const c = document.createElement('canvas');
		c.width = 160;
		c.height = 90;
		const x = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
		x.drawImage(v, 0, 0, 160, 90);
		const d = x.getImageData(0, 0, 160, 90).data;
		let off = 0;
		for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 24) off++;
		return { ok, status: s.status, frames: s.frames, bytes: s.result.bytes ?? s.result.blob.size, share: off / (d.length / 4) };
	});
	h.check(take.status === 'done' && take.frames > 5 && take.share > 0.02, `   a video take through the view holds drawn frames (${JSON.stringify(take)})`);
	await page.evaluate(() => window.__tp.test.v1.recording.resetRecording?.());
	h.check((await mode(page)) === 'on', '   the view is still on after the take');

	// ---- 5. Shift+Z turns it off; the WebGL view is back --------------------------------------------------------
	await page.mouse.move(720, 450);
	await page.keyboard.press('Shift+Z');
	await waitMode(page, 'off', 'Shift+Z turned the view off');
	const gl = await page.evaluate(() => { let r; window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))(); const c = r.getContext(); return { lost: c.isContextLost(), opacity: r.domElement.style.opacity }; });
	h.check(!gl.lost && gl.opacity === '', `5. Shift+Z: off, the WebGL context is back and visible (${JSON.stringify(gl)})`);
	const lOff = await labelState(page);
	h.check(lOff.quads === 0 && lOff.stats === null && lOff.texts.length > 0 && lOff.texts.every((x) => x.troikaDraws), `   C2-1: the text quads are gone and troika draws every text itself again (${lOff.quads} quads, ${lOff.texts.filter((x) => !x.troikaDraws).length} of ${lOff.texts.length} texts still covered)`);
	await page.keyboard.press('Shift+Z');
	await waitMode(page, 'on', 'Shift+Z turned it on again');
	if ((await mode(page)) !== 'on') {
		const d5 = await debug(page);
		const ae = await page.evaluate(() => { const a = /** @type {any} */ (document.activeElement); return a ? a.tagName + '#' + a.id + '.' + String(a.className).slice(0, 60) : null; });
		console.log('  diag', JSON.stringify({ state: d5.state, switches: d5.switches?.slice(-4), errors: d5.errors?.slice(-4), active: ae }).slice(0, 1500));
	}
	h.check(true, '   and Shift+Z turns it on again');

	// ---- 5b. the standard view keeps its environment light across a trip (an HDRI's PMREM lives on the WebGL
	//      context: it is unrolled before the release and drawn back into the SAME target after the restore) ---
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(false));
	await waitMode(page, 'off', '5b. off for the environment check');
	await page.evaluate(() => window.__tp.test.v1.environment.setEnvironment('product'));
	await h.eventually(
		() => page.evaluate(() => { let sc; window.__tp.test.v1.globalScene.subscribe((x) => (sc = x))(); return !!sc?.environment?.isRenderTargetTexture; }),
		(v) => v === true,
		'5b. the Product shot preset gives the scene a PMREM environment',
		60000
	);
	// a mirror ball in front of the camera: metal takes all its light from the environment map
	const ball = await page.evaluate(() => {
		const t = window.__tp.test.v1;
		let c;
		t.globalCamera.subscribe((x) => (c = x))();
		const at = c.getWorldDirection(c.position.clone()).multiplyScalar(2.5).add(c.position); // nearer than the boxes
		const o = t.addObjects.spawnAtPoint('/create Sphere 0.3', at.toArray());
		o?.traverse((/** @type {any} */ m) => {
			if (!m.isMesh) return;
			m.material = m.material.clone();
			m.material.color?.set('#ffffff');
			m.material.metalness = 1;
			m.material.roughness = 0.15;
			m.material.needsUpdate = true;
		});
		if (o) t.objectActions.deselectObject();
		return o?.uuid;
	});
	await page.waitForTimeout(1500);
	const b0 = await settledPatch(page, ball);
	const e0 = await envName(page);
	const l0 = await glLuma(page);
	const bHid = await patchLuma(page, ball, true);
	h.check(b0.inFrame && b0.luma > 20 && Math.abs(b0.luma - bHid.luma) > 6, `   premise: the patch is the mirror ball, lit by the environment (patch luma ${b0.luma} at ${b0.x},${b0.y}; ${bHid.luma} with the ball hidden)`);
	const c0 = await camState(page);
	// the owner's steps: Standard, Global light On, Reflections On, then Off
	await page.evaluate(async () => {
		const c = window.__tp.test.v1.cinematicState;
		await c.setCinematicQuality('standard');
		await c.setCinematicLight('globalLight', 'on');
		await c.setCinematicLight('reflections', 'on');
		await c.setCinematic(true);
	});
	await waitMode(page, 'on', '5b. on with the HDRI (Standard, Global light and Reflections on)');
	await page.waitForTimeout(1500);
	// a light change while the view is on put the WebGL-only sky back on the scene: the ball (and every shadow side) went black
	const k0 = await cinePatch(page, ball);
	const lit = await page.evaluate(() => window.__tp.test.v1.aiTools.executeAiTool('set_light', { sun: { intensity: 1 } }));
	await page.waitForTimeout(2000);
	const k1 = await cinePatch(page, ball);
	h.check(!lit?.error && k0 > 20 && k1 > k0 * 0.75, `   the mirror ball keeps the sky's light when the light changes in the view (patch luma ${k0} -> ${k1}${lit?.error ? ', ' + lit.error : ''})`);
	// a new effect or a new sky asked the released WebGL context for its alpha, threw, and the picture stood still
	const framesNow = async () => (await state(page)).mode === 'on' ? page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicLiveForTest().frames) : -1;
	const goesOn = async (/** @type {string} */ what) => {
		const f = await framesNow();
		const on = await poll(framesNow, (v) => v > f + 20, 15000);
		h.check(f >= 0 && on !== null, `   the view goes on drawing after ${what} (frames ${f} -> ${on})`);
	};
	const sky = async (/** @type {string} */ preset) => {
		const before = await envName(page);
		const r = await page.evaluate((preset) => window.__tp.test.v1.aiTools.executeAiTool('set_sky', { preset }), preset);
		await page.waitForTimeout(5000); // the view goes off once, the sky is made, and it comes on again
		await waitMode(page, 'on', `   on with the ${preset} sky${r?.error ? ' ' + r.error : ''}`);
		await page.waitForTimeout(1500);
		return { before, after: await envName(page) };
	};
	const bloom = await page.evaluate(() => window.__tp.test.v1.scenePost.addPostEffect('bloom'));
	await page.waitForTimeout(1000);
	await goesOn('a new effect');
	await sky('sunrise');
	await goesOn('a new sky');
	const k2 = await cinePatch(page, ball);
	h.check(k2 > 20, `   and the new sky lights the ball (patch luma ${k2})`);
	// one sky after another: B picked while the view was just coming back with A was never taken
	// (A and B both differ from the sky shown before, or a look at the old picture would pass)
	for (const [ms, a, b] of /** @type {[number, string, string][]} */ ([[300, 'meadow', 'clearsky'], [1000, 'sunrise', 'meadow'], [2000, 'clearsky', 'sunrise']])) {
		await page.evaluate(async ([ms, a, b]) => {
			const t = window.__tp.test.v1.aiTools;
			await t.executeAiTool('set_sky', { preset: a });
			await new Promise((r) => setTimeout(r, ms));
			await t.executeAiTool('set_sky', { preset: b });
		}, /** @type {[number, string, string]} */ ([ms, a, b]));
		const d = await poll(() => debug(page), (d) => d.on && d.state.mode === 'on' && (d.context?.sky ?? '').includes(b) && !d.context.jobs && !d.context.waits, 40000);
		const c = d ?? (await debug(page));
		h.check(!!d, `   a second sky (${b}) ${ms} ms after the first (${a}) is the one shown (${c.state.mode}, ${JSON.stringify(c.context)})`);
		await page.waitForTimeout(1000);
		h.check((await cinePatch(page, ball).catch(() => 0)) > 20, `   and it lights the ball`);
	}
	// and B picked at the very moment that start has let the WebGL context go again: this one was never taken
	const at = await page.evaluate(async () => {
		const t = window.__tp.test.v1;
		let r;
		t.globalRenderer.subscribe((/** @type {any} */ x) => (r = x))();
		const until = async (/** @type {boolean} */ lost) => {
			const end = Date.now() + 20000;
			while (r.getContext().isContextLost() !== lost && Date.now() < end) await new Promise((f) => setTimeout(f, 5));
			return r.getContext().isContextLost() === lost;
		};
		await t.aiTools.executeAiTool('set_sky', { preset: 'meadow' });
		const back = await until(false), gone = await until(true);
		let mode;
		t.cinematicState.cinematicState.subscribe((/** @type {any} */ x) => (mode = x.mode))();
		await t.aiTools.executeAiTool('set_sky', { preset: 'clearsky' });
		return { back, gone, mode };
	});
	h.check(at.back && at.gone && at.mode === 'entering', `   premise: the second sky came while the view was starting and the context was gone (${JSON.stringify(at)})`);
	const m = await poll(() => debug(page), (d) => d.on && d.state.mode === 'on' && /clearsky/.test(d.context?.sky ?? '') && !d.context.jobs && !d.context.waits, 40000);
	h.check(!!m, `   and it is the one shown (${JSON.stringify((m ?? (await debug(page))).context)})`);
	// back to the first sky: the one kept from before was empty, and the standard view below went dark with it
	await sky('product');
	await page.evaluate((id) => window.__tp.test.v1.scenePost.removePostEffect(id), bloom);
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(false));
	await waitMode(page, 'off', '5b. and off again');
	await page.waitForTimeout(1000);
	const l1 = await glLuma(page);
	const b1 = await settledPatch(page, ball);
	const e1 = await envName(page);
	const c1 = await camState(page);
	h.check(c1.proj === c0.proj && c1.foreign === 0, `   every camera is back on the WebGL depth range (projection ${c0.proj === c1.proj ? 'unchanged' : c0.proj + ' -> ' + c1.proj}, ${c1.foreign} camera(s) still on WebGPU's)`);
	const back = (await debug(page)).switches.filter((x) => x.dir === 'off').pop();
	h.check(back?.env?.kind === 'unrolled' && back?.env?.refilled >= 1 && Math.abs(l1 - l0) < Math.max(3, l0 * 0.05), `   the standard view looks the same after the trip (luma ${l0} -> ${l1}, ${JSON.stringify(back?.env)})`);
	// the round-trip pixel check (owner finding, 9 Dec: after Preview Off the glass ball and the knot were black)
	// a quarter either way: the ball mirrors a scene that moves a little (120-145 between runs); an empty PMREM halves it
	h.check(b1.inFrame && b1.luma > 20 && Math.abs(b1.luma - b0.luma) < b0.luma * 0.25, `   the mirror ball keeps its environment light after the trip (patch luma ${b0.luma} -> ${b1.luma}, ${e0 === e1 ? e0 : e0 + ' -> ' + e1}; dark = the PMREM came back empty)`);
	await page.evaluate(async () => {
		const c = window.__tp.test.v1.cinematicState;
		await c.setCinematicLight('globalLight', 'auto');
		await c.setCinematicLight('reflections', 'auto');
	});
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(true));
	await waitMode(page, 'on', '5b. on again for the fallback checks');

	// ---- 7. fallback: a compile failure turns it off with a toast; the switch stays off for the session -----------
	const f = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).failCompileForTest());
	await waitMode(page, 'off', 'the view fell back after the compile failure');
	const s7 = await state(page);
	h.check(s7.offered === false && /compile/.test(s7.why), `7. a compile failure: off, not offered again this session (${s7.why})`);
	const t7 = await toasts(page);
	h.check(t7.some((m) => /Cinematic view/i.test(m)), `   a toast says so (${JSON.stringify(t7).slice(0, 200)})`);
	const p7 = await page.evaluate(() => JSON.parse(localStorage.getItem('cinematicView') || '{}'));
	h.check(p7.on === false, '   and "on" is cleared, so a reload does not walk into it again');
	const gl7 = await page.evaluate(() => { let r; window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))(); return !r.getContext().isContextLost(); });
	h.check(gl7 && !f?.error, '   the WebGL view draws again');
	await page.waitForTimeout(500);
	const sw7 = await page.evaluate(() => { const b = document.getElementById('cinematic-toggle'); return b ? { disabled: b.getAttribute('aria-disabled'), why: b.getAttribute('data-why') } : null; });
	h.check(!!sw7 && sw7.disabled === 'true' && /compile/.test(sw7.why ?? ''), `   the pill stays, disabled, with the reason (G30; ${JSON.stringify(sw7)})`);

	// ---- 8. fallback: a lost device, on a fresh page ------------------------------------------------------------
	const C = await h.setupPageQuiet(browser, 'C', [A], { context: { viewport: { width: 1440, height: 900 } }, storage: STORAGE });
	try {
		const okC = await C.page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(true));
		await waitMode(C.page, 'on', 'C: the view came on');
		const lost = await C.page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).loseDeviceForTest());
		await waitMode(C.page, 'off', 'C: the view fell back after the device loss');
		const s8 = await state(C.page);
		h.check(!!okC && !lost?.error && s8.offered === false, `8. a lost device: off and not offered again this session (${s8.why})`);
		const gl8 = await C.page.evaluate(() => { let r; window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))(); return !r.getContext().isContextLost(); });
		h.check(gl8, '   the WebGL view draws again');
	} finally {
		await h.closePeer(C);
	}

	await emptyStart(browser, A);
	await slowSky(browser, A);
	await forcedDrop(browser, A);
	await starSky(browser, A);

	h.check(h.pageErrors(A).length === 0, `no page errors on A (${JSON.stringify(h.pageErrors(A)).slice(0, 300)})`);
	await h.finish(browser);
});

/** 5d. The view is on FIRST, in an empty project, and then comes the first thing that adds an effect pass: a sky, Bloom, a scene with a sky by the
 * door for shared files, one by Open. The pass asked the released WebGL context how it was made, got null, and the page was "This page did not load"
 * @param {any} browser @param {any} A */
async function emptyStart(browser, A) {
	const options = { context: { viewport: { width: 1280, height: 720 } }, storage: STORAGE };
	// the file both doors bring: three boxes and a sky picture
	const M = await h.setupPageQuiet(browser, 'M', [A], options);
	const file = await M.page.evaluate(async () => {
		const t = window.__tp.test.v1;
		for (const x of [-2, 0, 2]) t.addObjects.spawnAtPoint('/create Box 1 1 1', [x, 0.5, 0]);
		await t.aiTools.executeAiTool('set_sky', { preset: 'sunrise' });
		return [...(await t.sessions.exportSessionZip(t.sessions.buildSessionPayload('first-sky', { thumbnail: false }), { assets: false, packs: false, flow: true }))];
	});
	await h.closePeer(M);
	h.check(file.length > 200, `5d. premise: a scene file with a sky picture (${file.length} bytes)`);
	const ways = {
		'the first sky': { sky: /sunrise/, go: (/** @type {any} */ p) => p.evaluate(() => window.__tp.test.v1.aiTools.executeAiTool('set_sky', { preset: 'sunrise' })) },
		'the first effect (Bloom)': { sky: null, go: (/** @type {any} */ p) => p.evaluate(() => void window.__tp.test.v1.scenePost.addPostEffect('bloom')) },
		'a scene with a sky by the shared door': {
			sky: /sunrise/,
			objects: 3,
			go: async (/** @type {any} */ p) => {
				await p.evaluate(async (/** @type {number[]} */ bytes) => {
					await caches.delete('tp-share-inbox');
					await (await caches.open('tp-share-inbox')).put('/share-inbox/0', new Response(new Uint8Array(bytes), { headers: { 'X-File-Name': 'first-sky.tpscene' } }));
				}, file);
				await p.goto(new URL('/?shared=1', p.url()).href, { waitUntil: 'domcontentloaded' });
				await p.waitForFunction(() => !!window.__tp?.test.v1?.cinematicState, null, { timeout: 60000 });
			}
		},
		'a scene with a sky by Open': {
			sky: /sunrise/,
			objects: 3,
			go: async (/** @type {any} */ p) => {
				await p.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
				await p.waitForSelector('#load-file', { state: 'attached', timeout: 10000 });
				await p.setInputFiles('#load-file', { name: 'first-sky.tpscene', mimeType: 'application/zip', buffer: Buffer.from(file) });
			}
		}
	};
	const card = (/** @type {any} */ p) => p.evaluate(() => /did not load/i.test(document.body?.innerText ?? ''));
	for (const [what, way] of Object.entries(ways)) {
		const E = await h.setupPageQuiet(browser, 'E', [A], options), p = E.page;
		try {
			await p.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
			await waitMode(p, 'on', `5d. on in an empty project, before ${what}`);
			await way.go(p);
			// the view takes a new sky by one more start, so: on, the sky in it, nothing waiting
			const d = await poll(
				async () => ({ card: await card(p), objects: await objectCount(p).catch(() => -1), d: await debug(p).catch(() => null) }),
				(x) => x.card || (x.d?.state.mode === 'on' && x.objects === (way.objects ?? 0) && (!way.sky || way.sky.test(x.d.context?.sky ?? '')) && !x.d.context?.jobs && !x.d.context?.waits),
				60000
			);
			await p.waitForTimeout(2500);
			const m = await mode(p).catch(() => 'gone');
			h.check(!!d && !d.card && !(await card(p)) && m === 'on', `   ${what} comes and the view stays on (${m}, ${d?.objects} objects, ${JSON.stringify(d?.d?.context ?? null)}${d?.card ? ', THIS PAGE DID NOT LOAD' : ''})`);
			await p.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(false)).catch(() => {});
			const off = await poll(() => mode(p).catch(() => 'gone'), (x) => x === 'off' || x === 'gone', 30000);
			await p.waitForTimeout(1500);
			h.check(off === 'off' && !(await card(p)) && h.pageErrors(E).length === 0, `   and leaving the view is clean: no card, no page error (${off}, ${JSON.stringify(h.pageErrors(E)).slice(0, 300)})`);
		} finally {
			await h.closePeer(E);
		}
	}
}

/** 5c. A device that left the view on opens a scene with a sky picture that is slow to come: ONE start, not one without the sky and one more for it
 * @param {any} browser @param {any} A */
async function slowSky(browser, A) {
	const E = await h.setupPageQuiet(browser, 'E', [A], { context: { viewport: { width: 1440, height: 900 } }, storage: STORAGE });
	try {
		const p = E.page;
		await p.evaluate(async () => {
			const t = window.__tp.test.v1;
			t.addObjects.spawnAtPoint('/create Box 1 1 1', [0, 0.5, 0]);
			await t.aiTools.executeAiTool('set_sky', { preset: 'sunrise' });
		});
		await h.eventually(() => envName(p), (n) => /sunrise/.test(n), '5c. the scene has a sky picture', 30000);
		await p.waitForTimeout(1500);
		await p.evaluate(async () => {
			const t = window.__tp.test.v1;
			await t.autosave.saveNow();
			t.cinematicState.cinematicPrefs.update((/** @type {any} */ v) => ({ ...v, on: true }));
			await t.assetCache.clearAssetCache();
		});
		let held = 0, free = () => {};
		const go = new Promise((r) => (free = () => r(undefined)));
		await p.route(/hdri\/[^?]*\.(jpe?g|hdr|webp|avif)/, async (/** @type {any} */ route) => (held++, await go, route.continue()));
		await p.reload({ waitUntil: 'domcontentloaded' });
		await p.waitForFunction(() => !!window.__tp?.test.v1?.cinematicState, null, { timeout: 60000 });
		await h.eventually(() => mode(p), (m) => m === 'entering' || m === 'on', '   it comes back to the view by itself', 60000);
		await p.waitForTimeout(700);
		h.check(held > 0, `   premise: the sky was still on its way when the view started (${held} file(s) held)`);
		free();
		const d = await poll(() => debug(p), (d) => d.state.mode === 'on' && /sunrise/.test(d.context?.sky ?? '') && !d.context.jobs, 60000);
		await p.waitForTimeout(4000);
		const e = await debug(p), starts = e.switches.filter((/** @type {any} */ x) => x.dir === 'on').length;
		h.check(!!d && e.state.mode === 'on' && starts === 1, `   the view is on with the sky after ONE start (${starts}, ${e.state.mode}, ${JSON.stringify(e.context)})`);
	} finally {
		await h.closePeer(E);
	}
}

/**
 * ---- 10. a star sky is drawn through a cube picture of its own. After the view was on and off that picture belongs to
 * a drawing context that is gone, and choosing another sky threw while it was put away: the new sky never came ----------
 * @param {any} browser @param {any} A
 */
async function starSky(browser, A) {
	const F = await h.setupPageQuiet(browser, 'F', [A], { storage: STORAGE });
	try {
		const p = F.page;
		if (!(await p.evaluate(() => window.__tp.test.v1.cinematicState.probeCinematic()))) return void h.sectionNotRun('10 star sky', 'gpu', `the view is not offered on the fresh page (${(await state(p)).why})`);
		const sky = (/** @type {any} */ look) => p.evaluate((/** @type {any} */ look) => {
			try { window.__tp.test.v1.environment.commit({ preset: 'custom', customPreset: { fog: null, hemi: null, sun: null, ...look } }); return ''; } catch (e) { return String(e); }
		}, look);
		const drawn = () => p.evaluate(() => { let s; window.__tp.test.v1.globalScene.subscribe((/** @type {any} */ x) => (s = x))(); return s.background?.isTexture ? s.background.image.width : 0; });
		await sky({ background: '#070b1c', stars: true });
		await h.eventually(drawn, (w) => w === 2048, '10. premise: the star sky is drawn', 10000);
		await p.waitForTimeout(1000);
		await p.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
		await h.eventually(() => mode(p), (m) => m === 'on', '   premise: the view is on', 60000);
		await p.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(false));
		await h.eventually(() => mode(p), (m) => m === 'off', '   premise: and off again', 30000);
		await p.waitForTimeout(1500);
		const threw = await sky({ background: '#87ceeb', gradient: { top: '#4488dd', bottom: '#eeeeee' } });
		h.check(threw === '', `   another sky after that throws nothing (${threw || 'nothing'})`);
		await h.eventually(drawn, (w) => w === 2, '   and it is the sky that is drawn', 5000);
		h.check(h.pageErrors(F).length === 0, `   no page error (${h.pageErrors(F).join(' | ').slice(0, 200)})`);
	} finally {
		await h.closePeer(F);
	}
}

/**
 * ---- 9. G30: the WebGPU instance dropped WHILE the view starts (the seam makes popErrorScope and
 * onSubmittedWorkDone reject as Chromium's do, so three's own uncaught calls run), on a fresh page ----------
 * @param {any} browser @param {any} A
 */
async function forcedDrop(browser, A) {
	const D = await h.setupPageQuiet(browser, 'D', [A], { context: { viewport: { width: 1440, height: 900 } }, storage: STORAGE });
	try {
		const offeredD = await D.page.evaluate(() => window.__tp.test.v1.cinematicState.probeCinematic());
		if (!offeredD) {
			h.sectionNotRun('9 instance dropped mid-start', 'gpu', `the view is not offered on the fresh page (${(await state(D.page)).why})`);
			return;
		}
		await D.page.waitForSelector('#cinematic-toggle', { timeout: 30000 });
		await D.page.evaluate(() => window.__tp.test.v1.addObjects.spawnAtPoint('/create Box 1 1 1', [0, 0.5, 0]));
		await D.page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).dropInstanceOnNextStartForTest());
		await watchFallback(D.page);
		await D.page.click('#cinematic-toggle');
		await assertFallback(D, '9. instance dropped mid-start (forced)');
		const dbg = await debug(D.page);
		h.check((dbg.errors ?? []).some((/** @type {any} */ e) => /Instance/.test(String(e.rejected ?? e.msg ?? ''))), `   the rejections were caught and logged (${(dbg.errors ?? []).length} entries)`);
	} finally {
		await h.closePeer(D);
	}
}
