// THE GRAPHICS CARD LETS GO WHILE FIVE WET HEADS ARE DRAWN: in the Cinematic view (its WebGPU device is lost) and in the
// standard view (its WebGL context is lost and given back). Both times the standard view has to draw all five again, wet,
// and nothing may throw on every picture after.
//   APP_URL=https://theprototype.app:7231/ e2e-slot --dev $PWD 7231 -- env E2E_GPU=1 node tests/e2e/cinematic-lost-hair.test.cjs
const h = require('./helpers.cjs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const STYLES = ['bob', 'curly', 'spiky', 'short', 'long'];

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1200, height: 800 } }, storage: { debugCinematicSoftware: '1' } });
	const { page } = A;
	const state = () => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s; });
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await h.webgpuPremise(page);
	await page.evaluate((styles) => {
		const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		s.cinematicState.setCinematicQuality('basic');
		window.__heads = styles.map((style, i) => {
			s.commandsHandler.sceneCommand('/create sphere');
			const o = read(s.selectedObject);
			o.position.set((i - 2) * 1.8, 5.5, 0);
			o.updateMatrixWorld(true);
			s.selectedObjects?.set?.([]);
			s.hairActions.setObjectHair(o.uuid, { style });
			s.wetActions.setObjectWet(o.uuid, { amount: 1 });
			return o.uuid;
		});
		const cam = read(s.globalCamera), k = read(s.orbitControls ?? { subscribe: (f) => (f(null), () => {}) });
		cam.position.set(0, 6, 10);
		k?.target?.set(0, 5.4, 0);
		cam.lookAt(0, 5.4, 0);
		k?.update?.();
		cam.updateMatrixWorld(true);
	}, STYLES);
	/** the standard view: is its context there, do pictures go on, how many heads with hair are in them, and how much hair is seen */
	const standard = () => page.evaluate(async () => {
		const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const r = read(s.globalRenderer), scene = read(s.globalScene), from = r.info.render.frame;
		await new Promise((f) => setTimeout(f, 1000));
		const drawn = new Set(), wet = [];
		scene.traverse((o) => { if (o.name !== 'hair-strands') return; wet.push(o.strandUniforms?.hsWet?.value ?? 0); const was = o.onBeforeRender; o.onBeforeRender = function (...a) { drawn.add(o.uuid); return was.apply(this, a); }; o.__was = was; });
		await new Promise((f) => setTimeout(f, 600));
		scene.traverse((o) => { if (o.__was) { o.onBeforeRender = o.__was; delete o.__was; } });
		return { lost: r.getContext().isContextLost(), hidden: r.domElement.style.opacity !== '', frames: r.info.render.frame - from, heads: s.hairRuntime.strandsDebug().length, drawn: drawn.size, wet: wet.filter((x) => x > 0.5).length };
	});
	const whole = (/** @type {any} */ x, /** @type {any} */ was) => !!x && !x.lost && !x.hidden && x.frames > 5 && x.heads === STYLES.length && x.drawn >= was.drawn && x.wet >= was.wet;
	await h.eventually(() => page.evaluate(() => window.__tp.test.v1.hairRuntime?.strandsDebug?.().length ?? 0), (n) => n >= STYLES.length, 'premise: five heads have hair', 60000);
	await page.waitForTimeout(5000);
	const before = await standard();
	h.check(whole(before, before) && before.drawn > 0 && before.wet > 0, `premise: the standard view draws them wet (${JSON.stringify(before)})`);

	// ---- 1. the Cinematic view loses its device
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(async () => (await state()).mode, (m) => m === 'on', 'premise: the Cinematic view is on', 90000);
	await page.waitForTimeout(2500);
	const thrown = h.pageErrors(A).length;
	await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).loseDeviceForTest());
	await h.eventually(async () => (await state()).mode, (m) => m === 'off', '1. the device is lost: the view goes off by itself', 30000);
	await page.waitForTimeout(4000);
	const fell = await standard();
	h.check(whole(fell, before), `1. and the standard view draws all five again, wet (${JSON.stringify(fell)})`);
	const why = String((await state()).disabled);
	h.check(/lost/.test(why), `1. the switch says why (${why})`);
	h.check(h.pageErrors(A).length === thrown, `1. nothing throws (${h.pageErrors(A).slice(thrown, thrown + 2).join(' | ').slice(0, 300)})`);

	// ---- 2. the standard view loses its context and gets it back
	await page.evaluate(async () => {
		let r; window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))();
		const e = r.getContext().getExtension('WEBGL_lose_context');
		e.loseContext();
		await new Promise((f) => setTimeout(f, 800));
		e.restoreContext();
	});
	await page.waitForTimeout(5000);
	const back = await standard();
	h.check(whole(back, before), `2. lost and given back, the standard view draws all five again, wet (${JSON.stringify(back)})`);
	h.check(h.pageErrors(A).length === thrown, `2. nothing throws (${h.pageErrors(A).slice(thrown, thrown + 2).join(' | ').slice(0, 300)})`);
	await page.screenshot({ path: process.env.PIC || '/tmp/cinematic-lost-hair.png' });
	await h.finish(browser);
});
