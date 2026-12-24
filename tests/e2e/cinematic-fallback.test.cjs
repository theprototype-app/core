// A PROGRAM THAT DOES NOT COMPILE, WHILE THE REST STILL DOES: the Cinematic view turns itself off and the standard view goes on
// drawing. three kept compiling after the view was off and marked the sky's texture as new; the standard view then threw on
// every frame ("Cannot read properties of undefined (reading '0')" in setTextureCube).
//   APP_URL=https://theprototype.app:7231/ e2e-slot --dev $PWD 7231 -- env E2E_GPU=1 node tests/e2e/cinematic-fallback.test.cjs
const h = require('./helpers.cjs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const state = (page) => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s; });

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1200, height: 800 } }, storage: { debugCinematicSoftware: '1' } });
	const { page } = A;
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematicQuality('basic'));
	await h.webgpuPremise(page);
	await page.evaluate(() => window.__tp.test.v1.environment.setEnvironment('product'));
	const sky = () => page.evaluate(() => { let s; window.__tp.test.v1.globalScene.subscribe((x) => (s = x))(); const t = s.environment; return t ? { gpu: !!t.isRenderTargetTexture, mips: t.mipmaps.length, version: t.version } : null; });
	await h.eventually(sky, (t) => !!t?.gpu && t.mips > 0, 'premise: the light comes from a texture that lives on the graphics card only', 60000);
	// many different programs, so the compile is still busy when the first one is refused
	await page.evaluate(() => {
		const { THREE, ...s } = window.__tp.test.v1;
		let group;
		s.objectsGroup.subscribe((x) => (group = x))();
		for (let i = 0; i < 96; i++) {
			const on = (b) => (i >> b) & 1;
			const map = () => Object.assign(new THREE.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1), { needsUpdate: true });
			const m = new THREE.MeshPhysicalMaterial({ flatShading: !!on(0), transparent: !!on(1), opacity: on(1) ? 0.9 : 1, map: on(2) ? map() : null, roughnessMap: on(3) ? map() : null, metalnessMap: on(4) ? map() : null, clearcoat: on(5), sheen: on(6) });
			const box = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), m);
			box.position.set((i % 12) * 0.3 - 1.8, 0.3 + Math.floor(i / 12) * 0.3, 0);
			group.add(box);
		}
	});
	await page.waitForTimeout(1500);
	const thrown = h.pageErrors(A).length;
	// what a wrong node does: the browser refuses the first lit program, by its own words
	await page.evaluate(() => {
		const make = GPUDevice.prototype.createShaderModule;
		window.__broken = 0;
		GPUDevice.prototype.createShaderModule = function (d) {
			if (window.__broken || !/@vertex/.test(d.code) || !/normal/.test(d.code)) return make.call(this, d);
			window.__broken++;
			return make.call(this, { ...d, code: d.code + '\nfn broken( v : vec3<u32> ) -> vec3<u32> { return v >> 16u; }' });
		};
	});
	// asked twice, as the boot's own ask and a press do: the second one waits, and must not start it again
	await page.evaluate(() => { for (let i = 0; i < 2; i++) void window.__tp.test.v1.cinematicState.setCinematic(true); });
	await h.eventually(() => state(page), (s) => s.mode === 'off' && !!s.disabled, '1. the view turned itself off', 60000);
	h.check(/compile/.test((await state(page)).disabled) && (await page.evaluate(() => window.__broken)) === 1, `1. because a program did not compile (${(await state(page)).disabled})`);
	await page.waitForTimeout(3000);
	const after = await sky();
	h.check(after?.version === 0, `2. the sky's own texture is as it was (${JSON.stringify(after)})`);
	const errs = h.pageErrors(A).slice(thrown);
	h.check(errs.length === 0, `2. the standard view draws without an error (${errs.length}: ${JSON.stringify(errs[0] ?? '').slice(0, 200)})`);
	const mode = (await state(page)).mode;
	const gl = await page.evaluate(() => { let r; window.__tp.test.v1.globalRenderer.subscribe((x) => (r = x))(); const from = r.info.render.frame; return new Promise((done) => setTimeout(() => done({ lost: r.getContext().isContextLost(), frames: r.info.render.frame - from, canvas: !!document.getElementById('cinematic-canvas') }), 1000)); });
	h.check(mode === 'off' && !gl.lost && gl.frames > 0 && !gl.canvas, `2. the view stays off and the standard view does draw (${mode}, ${JSON.stringify(gl)})`);
	const d = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug().switches.at(-1));
	h.check(d.dir === 'off' && d.ms.total < 5000, `2. soon (${Math.round(d.ms.total)} ms)`);
	await h.finish(browser);
});
