// DEEP RELIEF IN THE CINEMATIC VIEW (src/lib/cinematic/reliefCover.js), on a real WebGPU adapter.
//   1. the view dresses a relief material without an error, and draws it differently from the same picture laid flat
//   2. relief put on, changed and taken off while the view is on
//   3. leaving gives every material back
//   APP_URL=https://theprototype.app:7209/ e2e-slot --dev $PWD 7209 -- env E2E_GPU=1 node tests/e2e/relief-cinematic.test.cjs
//   SHOTS=<dir> also writes the stills it compares.
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers.cjs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const mode = (page) =>
	page.evaluate(() => {
		let s;
		window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))();
		return s.mode;
	});
const debug = (page) => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
const relief = (page, id, patch) => page.evaluate(([u, p]) => window.__tp.test.v1.materialMaps.setRelief(u, p), [id, patch]);

/** the middle of the view's own still, as luminance; kept as a file with SHOTS */
async function still(page, name) {
	const { url, px, red, near } = await page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const data = await (await s.cinematicState.cinematicView()).grabCinematic();
		const img = new Image();
		img.src = data;
		await img.decode();
		const c = document.createElement('canvas');
		c.width = c.height = 160;
		const x = c.getContext('2d');
		x.drawImage(img, img.width / 2 - 160, img.height / 2 - 160, 320, 320, 0, 0, 160, 160);
		const d = x.getImageData(0, 0, 160, 160).data;
		// the wall is red and the floor is grey: how red each one's strip of the picture is
		const red = [30, 130].map((row) => {
			let r = 0, g = 0;
			for (let i = row * 160; i < (row + 12) * 160; i++) (r += d[i * 4]), (g += d[i * 4 + 1]);
			return r / g;
		});
		// the nearest part of the floor, where a stone's side is more than a pixel or two high
		c.width = 600;
		c.height = 100;
		x.drawImage(img, 0, img.height * 0.75, img.width, img.height * 0.25, 0, 0, 600, 100);
		const f = x.getImageData(0, 0, 600, 100).data;
		const near = Array.from({ length: 60000 }, (_, i) => (f[i * 4] + f[i * 4 + 1] + f[i * 4 + 2]) / 3);
		return { url: data, red, near, px: Array.from({ length: 160 * 160 }, (_, i) => (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3) };
	});
	if (process.env.SHOTS) {
		fs.mkdirSync(process.env.SHOTS, { recursive: true });
		fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from(url.split(',')[1], 'base64'));
	}
	return Object.assign(px, { red, near });
}
const apart = (a, b) => a.reduce((sum, x, i) => sum + Math.abs(x - b[i]), 0) / a.length;

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 1200, height: 800 } }, storage: { debugCinematicSoftware: '1' } });
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematicQuality('basic'));
	await h.webgpuPremise(page);
	const [floor, wall] = await page.evaluate(async () => {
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
			o.updateMatrixWorld(true);
			return o.uuid;
		};
		const ids = [make('floor', [5, 0.2, 5], [0, -0.1, 0]), make('wall', [5, 2.4, 0.2], [0, 1.2, -1.5])];
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		await s.reliefActions.putSurface([ids[0]], 'cobbles', { seed: 3 });
		await s.reliefActions.putSurface([ids[1]], 'blocks', { seed: 3, tint: [0.7, 0.16, 0.1] });
		const cam = read(s.globalCamera);
		const controls = read(s.orbitControls ?? { subscribe: (f) => (f(null), () => {}) });
		cam.position.set(1.6, 1.3, 2.2);
		if (controls?.target) controls.target.set(0, 0.4, -0.6);
		cam.lookAt(0, 0.4, -0.6);
		controls?.update?.();
		cam.updateMatrixWorld(true);
		return ids;
	});
	await h.eventually(() => page.evaluate(() => window.__tp.test.v1.reliefRuntime.reliefDebug().marked), (n) => n === 2, 'premise: two materials with relief', 15000);
	if (process.env.SHOTS) {
		fs.mkdirSync(process.env.SHOTS, { recursive: true });
		await page.waitForTimeout(800);
		await page.screenshot({ path: path.join(process.env.SHOTS, 'standard.png') });
	}

	// ---- 1
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(() => mode(page), (m) => m === 'on', 'the view came on', 90000);
	await h.eventually(() => debug(page), (d) => d.relief?.dressed === 2, '1. both materials are dressed', 20000);
	const deep = await still(page, 'cinematic-deep');
	const d1 = await debug(page);
	h.check(d1.errors.length === 0 && d1.relief.errors.length === 0, `1. no error (${JSON.stringify([d1.errors, d1.relief.errors]).slice(0, 700)})`);
	h.check(deep.red[0] > 1.6 && deep.red[1] < 1.4, `1. each keeps its own pictures: a red wall, a grey floor (red against green ${deep.red.map((x) => x.toFixed(2))})`);
	const again = await still(page, 'cinematic-deep-2');
	const noise = apart(deep, again);

	// ---- 2
	await Promise.all([relief(page, floor, null), relief(page, wall, null)]);
	await h.eventually(() => debug(page), (d) => d.relief.dressed === 0, '2. taken off while the view is on', 10000);
	await page.waitForTimeout(600);
	const flat = await still(page, 'cinematic-flat');
	h.check(apart(deep, flat) > Math.max(2, noise * 3), `1. real depth is not the flat picture (${apart(deep, flat).toFixed(1)} levels apart, ${noise.toFixed(2)} between two stills)`);
	await Promise.all([relief(page, floor, {}), relief(page, wall, { shadow: false })]);
	await h.eventually(() => debug(page), (d) => d.relief.dressed === 2 && d.relief.errors.length === 0, '2. and put back', 10000);
	await page.waitForTimeout(600);
	const back = await still(page, 'cinematic-back');
	h.check(apart(back, flat) > 1.5, `2. it has depth again (${apart(back, flat).toFixed(1)})`);
	const d2 = await debug(page);
	h.check(d2.errors.length === 0, `2. no error (${JSON.stringify(d2.errors).slice(0, 500)})`);

	// ---- rain: the same film with and without standing water (no falling drops: they differ from still to still), so the difference is the water between the stones
	const rain = (puddles) => page.evaluate((p) => window.__tp.test.v1.wetActions.setSceneRain(p === null ? null : { level: 0.8, puddles: p, fall: false }, 0), puddles);
	await rain(0);
	await h.eventually(() => debug(page), (d) => d.relief.dressed === 2 && d.wet?.materials === 0, 'rain: the relief draws its own water', 15000);
	await page.waitForTimeout(1500);
	const film = await still(page, 'cinematic-film');
	const film2 = await still(page, 'cinematic-film-2');
	// a film darkens stone; steep sides that mirror the sun would flash white
	const flash = film.near.filter((x, i) => x - back.near[i] > 40).length / film.near.length;
	h.check(flash < 0.002, `rain: no stone side flashes white under a thin film (${(flash * 100).toFixed(2)} % of the near floor)`);
	await rain(0.6);
	await page.waitForTimeout(1500);
	const pools = await still(page, 'cinematic-puddles');
	h.check(apart(film, pools) > Math.max(1, apart(film, film2) * 2), `rain: water stands between the stones (${apart(film, pools).toFixed(2)} levels, ${apart(film, film2).toFixed(2)} between two stills)`);
	const d3 = await debug(page);
	h.check(d3.errors.length === 0 && d3.relief.errors.length === 0 && d3.wet.errors.length === 0, `rain: no error (${JSON.stringify([d3.errors, d3.relief.errors, d3.wet.errors]).slice(0, 500)})`);
	await rain(null);

	// ---- 3
	await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(false));
	await h.eventually(() => mode(page), (m) => m === 'off', 'the view went off', 60000);
	const left = await page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		const out = [];
		g.traverse((o) => o.material && out.push(...Object.keys(o.material).filter((k) => /Node$/.test(k) && o.material[k])));
		return out;
	});
	h.check(left.length === 0, `3. no node is left on a material (${left})`);
	await h.finish(browser);
});
