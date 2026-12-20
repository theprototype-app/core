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
//
// Counterfactual: without the gap §2 takes about 46 frames (7 s at 150 ms a frame) and §3 fits a call or two.
// Run: e2e-slot --dev <lane> <port> -- env APP_URL=https://theprototype.app:<port>/ npm run e2e -- ai-draw-gap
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
	await h.finish(browser);
});
