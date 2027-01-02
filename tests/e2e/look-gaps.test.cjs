// gaps-look-perf — AI TOOL CALLS ON A DEVICE THAT DRAWS SLOWLY. Every async step of a tool call used to wait
// behind one whole drawn frame, so on a software GPU (0.3-2 s a frame) one set_material took 12-25 s and a look
// tool 45-100 s. While a call runs on such a device the view now draws one frame and then leaves twice that
// time to the call (sceneEditBy.aiDrawGapMs, read by the render task in Outline.svelte).
//
// The slow device is made here: one mesh whose onBeforeRender spins for SPIN_MS, so every drawn frame costs
// at least that on any GPU, and the same hook counts the frames that were really drawn.
//
//   §1 the slow device is slow (frames a second, no call running)
//   §2 one set_material answers in well under a second of frames and is applied
//   §3 a 3 s chain of calls: far more calls than frames, and the view still draws now and then
//   §4 after the chain every frame draws again
//   §5 set_sky and set_post answer fast too
//   §6 bold flat 3D text loads its weight 700 font from the app's own files (it was a 404 and a console error)
//   §7 set_sky preset "space": a star map all around as the background, no sky photo, no ground
//
// Counterfactual: without the gap §2 takes about 46 frames (7 s at 150 ms a frame) and §3 fits a call or two.
// Run: e2e-slot --dev <lane> <port> -- env APP_URL=https://theprototype.app:<port>/ npm run e2e -- look-gaps
const h = require('./helpers.cjs');

const SPIN_MS = 150;

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const out = await A.page.evaluate(async (SPIN) => {
		const v1 = window.__tp.test.v1;
		const T = (/** @type {string} */ n, /** @type {any} */ a) => v1.aiTools.executeAiTool(n, a);
		const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
		const objs = [];
		for (let i = 0; i < 12; i++) objs.push({ type: 'box', name: 'gap' + i, position: [(i % 4) * 3, 1, Math.floor(i / 4) * 3] });
		const made = await T('create_objects', { objects: objs });
		const ids = /** @type {string[]} */ (Object.values(made?.ids ?? {}));
		/** @type {any} */
		let group;
		v1.objectsGroup.subscribe((/** @type {any} */ v) => (group = v))();
		const first = group.getObjectByProperty('uuid', ids[0]);
		let drawn = 0;
		first.frustumCulled = false;
		first.onBeforeRender = () => {
			drawn++;
			const until = performance.now() + SPIN;
			while (performance.now() < until);
		};
		await sleep(1500); // the loop has measured a slow frame
		/** @type {any} */
		const res = { ids: ids.length };
		let d0 = drawn;
		await sleep(2000);
		res.idleDrawn = drawn - d0;

		let t0 = performance.now();
		d0 = drawn;
		const one = await T('set_material', { objects: [ids[1]], color: '#22aa66', roughness: 0.4 });
		res.oneMs = Math.round(performance.now() - t0);
		res.oneDrawn = drawn - d0;
		res.oneError = one?.error ?? null;
		const m = group.getObjectByProperty('uuid', ids[1]).material;
		res.oneColor = '#' + m.color.getHexString();

		t0 = performance.now();
		d0 = drawn;
		let calls = 0;
		let errors = 0;
		while (performance.now() - t0 < 3000) {
			const r = await T('set_material', { objects: [ids[2 + (calls % 10)]], color: calls % 2 ? '#aa2222' : '#2222aa' });
			if (r?.error) errors++;
			calls++;
			if (calls % 20 === 0) await sleep(0);
		}
		res.chainCalls = calls;
		res.chainErrors = errors;
		res.chainDrawn = drawn - d0;

		await sleep(1200); // the last call is over: the gap is gone
		d0 = drawn;
		await sleep(2000);
		res.afterDrawn = drawn - d0;

		t0 = performance.now();
		const sky = await T('set_sky', { preset: 'night' });
		res.skyMs = Math.round(performance.now() - t0);
		res.skyOk = !sky?.error;
		t0 = performance.now();
		const post = await T('set_post', { effects: [{ kind: 'bloom', intensity: 1 }] });
		res.postMs = Math.round(performance.now() - t0);
		res.postOk = !post?.error;
		first.onBeforeRender = () => {};
		return res;
	}, SPIN_MS);
	console.log('measured', JSON.stringify(out));

	h.check(out.ids === 12, `setup: 12 boxes made (${out.ids})`);
	h.check(out.idleDrawn >= 2 && out.idleDrawn <= Math.ceil(2000 / SPIN_MS) + 1, `§1 the made-slow device draws at most ${Math.ceil(1000 / SPIN_MS)} frames a second (${out.idleDrawn} in 2 s)`);
	h.check(!out.oneError && out.oneColor === '#22aa66', `§2 set_material applied (${out.oneColor}${out.oneError ? ', ' + out.oneError : ''})`);
	h.check(out.oneMs < 2500 && out.oneDrawn <= 4, `§2 one set_material waits for a few frames at most, not one per step (${out.oneMs} ms, ${out.oneDrawn} frames drawn)`);
	h.check(out.chainErrors === 0 && out.chainCalls >= 10 && out.chainCalls > out.chainDrawn * 2, `§3 a 3 s chain runs many calls between frames (${out.chainCalls} calls, ${out.chainDrawn} frames, ${out.chainErrors} errors)`);
	h.check(out.chainDrawn >= 1, `§3 the view still draws during the chain (${out.chainDrawn} frames in 3 s)`);
	h.check(out.afterDrawn >= Math.max(2, out.idleDrawn - 4), `§4 with no call running every frame draws again (${out.afterDrawn} in 2 s, ${out.idleDrawn} before)`);
	h.check(out.skyOk && out.skyMs < 4000, `§5 set_sky answers fast (${out.skyMs} ms)`);
	h.check(out.postOk && out.postMs < 4000, `§5 set_post answers fast (${out.postMs} ms)`);

	// ---- §6 bold text -----------------------------------------------------------------------
	/** @type {{url: string, status: number}[]} */
	const fontHits = [];
	/** @type {string[]} */
	const fontErrors = [];
	A.page.on('response', (/** @type {any} */ r) => /sans-serif\.normal\.700\.woff/.test(r.url()) && fontHits.push({ url: r.url(), status: r.status() }));
	A.page.on('console', (/** @type {any} */ m) => /Failure loading font/i.test(m.text()) && fontErrors.push(m.text().slice(0, 160)));
	const text = await A.page.evaluate(() => window.__tp.test.v1.aiTools.executeAiTool('create_text', { text: 'Bold sign', bold: true, position: [0, 3, 0] }));
	const textUuid = text?.created?.uuid ?? text?.uuid ?? null;
	h.check(!!textUuid && !text?.error, `§6 create_text bold made a text (${JSON.stringify(text).slice(0, 160)})`);
	await h.eventually(
		() => A.page.evaluate(async (u) => (await window.__tp.test.v1.textPath).textPathDebug().find((/** @type {any} */ d) => d.uuid === u) ?? null, textUuid),
		(/** @type {any} */ d) => !!d && d.synced && d.glyphs === 8,
		'§6 the bold text is laid out (8 glyphs)',
		30000
	);
	await h.eventually(async () => fontHits.length, (n) => n > 0, '§6 the weight 700 font was asked for', 15000);
	const own = new URL(h.URL).origin;
	h.check(fontHits.length > 0 && fontHits.every((f) => f.status === 200 && f.url.startsWith(own)), `§6 it came from the app itself, status 200 (${JSON.stringify(fontHits.map((f) => f.status))})`);
	h.check(fontErrors.length === 0, `§6 no "Failure loading font" in the console (${fontErrors.length}${fontErrors[0] ? ': ' + fontErrors[0] : ''})`);

	// ---- §7 the Space sky ---------------------------------------------------------------------
	const space = await A.page.evaluate(async () => {
		const v1 = window.__tp.test.v1;
		const answer = await v1.aiTools.executeAiTool('set_sky', { preset: 'space' });
		await new Promise((r) => setTimeout(r, 1500));
		const env = await v1.environment;
		/** @type {any} */
		let state;
		env.environment.subscribe((/** @type {any} */ v) => (state = v))();
		/** @type {any} */
		let group;
		v1.objectsGroup.subscribe((/** @type {any} */ v) => (group = v))();
		let scene = group;
		while (scene.parent) scene = scene.parent;
		const bg = scene.background;
		let bright = 0;
		let dark = 0;
		if (bg?.image?.getContext) {
			const px = bg.image.getContext('2d').getImageData(0, 0, bg.image.width, bg.image.height).data;
			for (let i = 0; i < px.length; i += 4) px[i] + px[i + 1] + px[i + 2] > 240 ? bright++ : dark++;
		}
		return { error: answer?.error ?? null, preset: state?.preset, isTexture: !!bg?.isTexture, mapping: bg?.mapping, equirect: (await v1.THREE).EquirectangularReflectionMapping, w: bg?.image?.width, h: bg?.image?.height, bright, dark, stars: env.starField().length };
	});
	h.check(!space.error && space.preset === 'space', `§7 set_sky preset "space" is taken (${space.preset}${space.error ? ', ' + space.error : ''})`);
	h.check(space.isTexture && space.mapping === space.equirect && space.w === 2 * space.h, `§7 the background is a star map that stays put when the camera turns (${space.w} x ${space.h})`);
	h.check(space.bright > 500 && space.dark > space.bright * 20, `§7 stars on black: ${space.bright} bright pixels, ${space.dark} dark (${space.stars} stars)`);
	await h.finish(browser);
});
