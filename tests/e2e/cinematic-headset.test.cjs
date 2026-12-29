// @ts-nocheck
// A BAKE AND THE HEADSET WHILE THE CINEMATIC VIEW IS ON. The standard renderer's context is given away then: a bake says why it does not
// run, and a pretended headset notes in which state it was asked for its session.
//   APP_URL=https://theprototype.app:7231/ e2e-slot --dev $PWD 7231 -- env E2E_GPU=1 node tests/e2e/cinematic-headset.test.cjs
const h = require('./helpers.cjs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];

const mode = (page) => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; });

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', { storage: { debugCinematicSoftware: '1' } });
	const { page } = A;
	// a headset that is there and says no (play-reentry's), and notes the state it was asked in
	await page.context().addInitScript(() => {
		window.__asked = [];
		const requestSession = () => {
			let r;
			window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))();
			window.__asked.push({ lost: r.getContext().isContextLost(), may: navigator.userActivation?.isActive });
			return Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
		};
		Object.defineProperty(navigator, 'xr', { configurable: true, value: { isSessionSupported: async (m) => m === 'immersive-vr', requestSession, addEventListener() {}, removeEventListener() {} } });
	});
	await page.reload({ waitUntil: 'domcontentloaded' });
	await h.waitForBoot(page, 'A', { atLeast: 30000 });
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.cinematicState.setCinematicQuality('basic');
		void s.cinematicState.setCinematic(true);
	});
	await h.eventually(() => mode(page), (m) => m === 'on', 'premise: the Cinematic view is on', 60000);

	console.log('\n=== 1. a bake says why it does not run ===');
	const said = await page.evaluate(() => window.__tp.test.v1.shaderBake.renderBake({}, 256).error);
	h.check(/Turn Cinematic off/.test(said), `1. (${said})`);

	console.log('\n=== 2. a headset is asked for once the view is off, by the same press ===');
	await page.evaluate(() => {
		const press = Object.assign(document.createElement('button'), { id: 'press-vr', textContent: 'press', onclick: () => window.__tp.test.v1.playMode.requestPlay() });
		press.style.cssText = 'position:fixed;left:40%;top:40%;z-index:99999;width:80px;height:40px';
		document.body.append(press);
	});
	await page.click('#press-vr');
	await h.eventually(() => page.evaluate(() => window.__asked), (a) => a.length === 1 && a[0].lost === false && a[0].may !== false, '2. asked once, with the context back and the press still counting', 15000);
	h.check((await mode(page)) === 'off', '2. the view is off');
	h.check(h.pageErrors(A).length === 0, `3. no page error (${h.pageErrors(A).length})`);
	await h.finish(browser);
});
