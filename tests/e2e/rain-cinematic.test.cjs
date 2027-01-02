// RAIN AND WETNESS IN THE CINEMATIC VIEW (src/lib/cinematic/wetCover.js), on a real WebGPU adapter.
//   1. with rain on, the view comes on without an error, dresses the wet materials and draws the falling rain
//   2. open ground is darker wet than dry, ground under a roof is not (the shelter map, drawn by this view)
//   3. a roof that moves while the view is on moves the dry ground with it
//   4. leaving gives every material back, and the standard view draws its own shelter map again
//   APP_URL=https://theprototype.app:7205/ e2e-slot --dev $PWD 7205 -- env E2E_GPU=1 node tests/e2e/rain-cinematic.test.cjs
const h = require('./helpers.cjs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const mode = (page) =>
	page.evaluate(() => {
		let s;
		window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))();
		return s.mode;
	});
const debug = (page) => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
const wet = (page) => page.evaluate(() => window.__tp.test.v1.wetRuntime.wetDebug());
const setRain = (page, patch) => page.evaluate((p) => window.__tp.test.v1.wetActions.setSceneRain(p, 0), patch);

/** mean brightness of the picture round some world points, from the view's own still @param {any} page @param {number[][]} points */
const lumaAt = (page, points) =>
	page.evaluate(async (pts) => {
		const s = window.__tp.test.v1;
		const url = await (await s.cinematicState.cinematicView()).grabCinematic();
		const img = new Image();
		img.src = url;
		await img.decode();
		const c = document.createElement('canvas');
		c.width = img.width;
		c.height = img.height;
		const x = c.getContext('2d');
		x.drawImage(img, 0, 0);
		let cam;
		s.globalCamera.subscribe((v) => (cam = v))();
		return pts.map((p) => {
			const v = new s.THREE.Vector3(...p).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix);
			const px = Math.round((v.x * 0.5 + 0.5) * img.width);
			const py = Math.round((0.5 - v.y * 0.5) * img.height);
			const d = x.getImageData(px - 12, py - 12, 24, 24).data;
			let sum = 0;
			for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
			return sum / (24 * 24 * 3);
		});
	}, points);

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 1200, height: 800 } }, storage: { debugCinematicSoftware: '1' } });
	const trouble = [];
	page.on('pageerror', (e) => trouble.push(String(e.message)));
	page.on('console', (m) => m.type() === 'error' && /^rain:/.test(m.text()) && trouble.push(m.text()));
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
		const make = (name, scale, at) => {
			s.commandsHandler.sceneCommand('/create box');
			const o = read(s.selectedObject);
			o.name = name;
			o.scale.set(...scale);
			o.position.set(...at);
			o.material.color.set('#b08050');
			o.material.roughness = 0.9;
			o.updateMatrixWorld(true);
		};
		make('floor', [16, 0.2, 10], [0, -0.1, 0]);
		make('roof', [3, 0.1, 3], [3, 3.4, 0]); // above the sight line to the ground below it
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		const cam = read(s.globalCamera);
		const controls = read(s.orbitControls ?? { subscribe: (f) => (f(null), () => {}) });
		cam.position.set(0, 3, 9);
		if (controls?.target) controls.target.set(0, 0, 0);
		cam.lookAt(0, 0, 0);
		controls?.update?.();
		cam.updateMatrixWorld(true);
	});
	const OPEN = [-3, 0, 0];
	const UNDER = [3, 0, 0];

	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(() => mode(page), (m) => m === 'on', 'the view came on dry', 90000);
	const [openDry, underDry] = await lumaAt(page, [OPEN, UNDER]);

	// ---- 1 + 2
	await setRain(page, { level: 1, puddles: 0 });
	await h.eventually(async () => [await debug(page), await wet(page)], ([d, w]) => d.wet?.materials > 0 && w.shelter && d.fx?.rain === 2, '1. the view dresses the wet materials and draws both rain layers', 30000);
	// long enough for the view's next look at the scene (every 60 frames): each layer must be one it can draw
	const before = trouble.length;
	await page.waitForTimeout(4000);
	const falling = await wet(page);
	h.check(falling.fall?.drops > 0 && trouble.length === before, `1. it goes on raining in the view, no error in the frame (${JSON.stringify([falling.fall, trouble.slice(before)]).slice(0, 300)})`);
	await setRain(page, { fall: false });
	await h.eventually(() => wet(page), (w) => w.fall === null, '1. no drops in front of the ground now', 10000);
	const d1 = await debug(page);
	h.check(d1.errors.length === 0 && d1.wet.errors.length === 0 && d1.fx.errors.length === 0, `1. no error (${JSON.stringify([d1.errors, d1.wet.errors, d1.fx.errors]).slice(0, 600)})`);
	const [openWet, underWet] = await lumaAt(page, [OPEN, UNDER]);
	h.check(openWet < openDry * 0.94, `2. open ground turns darker (${openDry.toFixed(1)} to ${openWet.toFixed(1)})`);
	h.check(Math.abs(underWet - underDry) < underDry * 0.04, `2. ground under the roof stays dry (${underDry.toFixed(1)} to ${underWet.toFixed(1)})`);

	// ---- 3
	const draws = (await wet(page)).shelterDraws;
	await page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const roof = g.getObjectByName('roof');
		roof.position.x = -3;
		roof.updateMatrixWorld(true);
	});
	await h.eventually(() => wet(page), (w) => w.shelterDraws > draws, '3. the moved roof redraws the map', 15000);
	const [openRoofed, underOpen] = await lumaAt(page, [OPEN, UNDER]);
	h.check(openRoofed > openWet && underOpen < underDry * 0.94, `3. the dry ground moved with it (${openWet.toFixed(1)} to ${openRoofed.toFixed(1)}, ${underWet.toFixed(1)} to ${underOpen.toFixed(1)})`);

	// ---- 4
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(false));
	await h.eventually(() => mode(page), (m) => m === 'off', 'the view went off', 60000);
	await h.eventually(() => wet(page), (w) => w.shelter === true && w.running, '4. the standard view draws the map again', 15000);
	const left = await page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		let n = 0;
		g.traverse((o) => o.material && (o.material.colorNode || o.material.normalNode) && n++);
		return n;
	});
	h.check(left === 0, `4. no node is left on a material (${left})`);
	const sheltered = await page.evaluate(() => Promise.all([window.__tp.test.v1.wetRuntime.shelteredAt(-3, 0, 0), window.__tp.test.v1.wetRuntime.shelteredAt(3, 0, 0)]));
	h.check(sheltered[0] === true && sheltered[1] === false, `4. and it holds the roof where it is now (${sheltered})`);
	await h.finish(browser);
});
