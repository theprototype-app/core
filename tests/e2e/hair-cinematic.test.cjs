// LONG HAIR IN THE CINEMATIC VIEW (src/lib/cinematic/hairCover.js), on a real WebGPU adapter.
//   1. the view comes on without an error and draws the strands: hiding them changes the picture, in the hair's colour
//   2. leaving gives the material back, and the standard view draws the hair again
//   APP_URL=https://theprototype.app:7208/ e2e-slot --dev $PWD 7208 -- env E2E_GPU=1 node tests/e2e/hair-cinematic.test.cjs   (SHOTS=<dir> keeps the picture)
const h = require('./helpers.cjs');
const fs = require('fs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const mode = (page) =>
	page.evaluate(() => {
		let s;
		window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))();
		return s.mode;
	});
const strands = (page) => page.evaluate(() => window.__tp.test.v1.hairRuntime?.strandsDebug?.() ?? []);
const grab = (page) => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).grabCinematic());

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 1200, height: 800 } }, storage: { debugCinematicSoftware: '1' } });
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematicQuality('basic'));
	await h.webgpuPremise(page);
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		s.commandsHandler.sceneCommand('/create sphere');
		const o = read(s.selectedObject);
		o.position.set(0, 1.5, 0);
		o.material.color.set('#c99a78');
		o.updateMatrixWorld(true);
		s.hairActions.setObjectHair(o.uuid, { style: 'long', color: '#c02010' });
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		const cam = read(s.globalCamera);
		const controls = read(s.orbitControls ?? { subscribe: (f) => (f(null), () => {}) });
		cam.position.set(1, 2, 5);
		if (controls?.target) controls.target.set(0, 1, 0);
		cam.lookAt(0, 1, 0);
		controls?.update?.();
		cam.updateMatrixWorld(true);
	});
	await h.eventually(() => strands(page), (x) => x.length === 1 && x[0].strands >= 200, 'premise: the head has strands', 30000);

	// ---- 1
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(() => mode(page), (m) => m === 'on', '1. the view came on', 90000);
	await page.waitForTimeout(1500);
	const on = await grab(page);
	if (process.env.SHOTS) {
		fs.mkdirSync(process.env.SHOTS, { recursive: true });
		fs.writeFileSync(process.env.SHOTS + '/hair-cinematic.png', Buffer.from(on.split(',')[1], 'base64'));
	}
	const show = (v) =>
		page.evaluate((x) => {
			let scene;
			window.__tp.test.v1.globalScene.subscribe((y) => (scene = y))();
			scene.getObjectByName('hair-strands').visible = x;
		}, v);
	await show(false);
	await page.waitForTimeout(500);
	const off = await grab(page);
	await show(true);
	const diff = await page.evaluate(
		async (urls) => {
			const [a, b] = await Promise.all(
				urls.map(async (url) => {
					const img = new Image();
					img.src = url;
					await img.decode();
					const c = document.createElement('canvas');
					[c.width, c.height] = [img.width, img.height];
					const x = c.getContext('2d');
					x.drawImage(img, 0, 0);
					return x.getImageData(0, 0, c.width, c.height).data;
				})
			);
			let n = 0;
			let red = 0;
			for (let i = 0; i < a.length; i += 4) {
				if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) < 30) continue;
				n++;
				if (a[i] > a[i + 1] * 1.4 && a[i] > a[i + 2] * 1.4) red++;
			}
			return { n, red, share: n / (a.length / 4) };
		},
		[on, off]
	);
	h.check(diff.share > 0.02, `1. the strands are in the picture (${(diff.share * 100).toFixed(1)} % of it)`);
	h.check(diff.red > diff.n * 0.4, `1. in their own colour (${diff.red} of ${diff.n})`);
	const d = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
	h.check(d.errors.length === 0 && !d.fx?.errors?.length, `1. no error (${JSON.stringify([d.errors, d.fx?.errors]).slice(0, 600)})`);
	h.check(!d.state.notShown, `1. nothing is listed as not shown (${d.state.notShown || 'none'})`);

	// a coat that is the first lit thing of a picture is prepared, then its shadow is drawn, then the coat itself
	const between = await page.evaluate(async (name) => {
		let scene;
		window.__tp.test.v1.globalScene.subscribe((x) => (scene = x))();
		const coat = scene.getObjectByName(name);
		const { onBeforeRender, onAfterRender, renderOrder } = coat;
		const open = [];
		let [shadows, wrong, own] = [0, 0, 0];
		const now = () => [coat.geometry.instanceCount, (coat.strandUniforms ?? coat.furUniforms).hsView.value.x];
		coat.renderOrder = -100;
		coat.onBeforeRender = (...a) => {
			onBeforeRender.apply(coat, a);
			if (open.length) {
				open[open.length - 1].between = true;
				if (now()[1] < 0) own++;
			}
			open.push({ was: now() });
		};
		coat.onAfterRender = (...a) => {
			const o = open.pop();
			if (o?.between) (shadows++, (wrong += now().some((x, i) => x !== o.was[i]) ? 1 : 0));
			onAfterRender.apply(coat, a);
		};
		for (let i = 0; i < 40; i++) {
			coat.shadowShape = (coat.shadowShape ?? 0) + 1;
			await new Promise((f) => requestAnimationFrame(f));
		}
		Object.assign(coat, { onBeforeRender, onAfterRender, renderOrder });
		return { shadows, wrong, own };
	}, 'hair-strands');
	h.check(between.shadows > 0, `1. premise: its shadow was drawn between its preparing and its drawing (${between.shadows} pictures)`);
	h.check(between.own >= between.shadows, `1. the shadow has its own hairs, at no distance (${between.own} times)`);
	h.check(between.wrong === 0, `1. and it is drawn as prepared, not as its shadow (${between.wrong} pictures wrong)`);

	// ---- 2
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(false));
	await h.eventually(() => mode(page), (m) => m === 'off', '2. the view went off', 60000);
	const left = await page.evaluate(() => {
		let scene;
		window.__tp.test.v1.globalScene.subscribe((x) => (scene = x))();
		const m = scene.getObjectByName('hair-strands')?.material;
		return m ? ['positionNode', 'normalNode', 'colorNode', 'roughnessNode'].filter((k) => m[k]).length : -1;
	});
	h.check(left === 0, `2. no node is left on the hair (${left})`);
	await h.eventually(() => strands(page), (x) => x.length === 1 && x[0].broken === 0, '2. and the hair is still there', 10000);
	await h.finish(browser);
});
