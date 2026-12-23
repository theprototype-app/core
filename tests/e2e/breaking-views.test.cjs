// A BROKEN WALL IN THE OTHER VIEWS (a GPU suite): the pieces, not the whole mesh, are what the editor, the Cinematic view
// and Play show. A glowing red wall gets a hole in its middle: fewer red pixels, and none where the hole is.
//   APP_URL=... e2e-slot --local --dev $PWD <port> -- node tests/e2e/breaking-views.test.cjs
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const OUT = path.join(__dirname, '..', '..', 'test-results', 'breaking-views');

/** the red pixels: how many, and how many of the middle's @param {any} page @param {Buffer} buf */
const red = (page, buf) =>
	page.evaluate(async (b64) => {
		const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
		const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
		c.drawImage(img, 0, 0);
		const { data, width, height } = c.getImageData(0, 0, img.width, img.height);
		let [n, middle] = [0, 0];
		for (let y = 0; y < height; y++)
			for (let x = 0; x < width; x++) {
				const i = (y * width + x) * 4;
				if (data[i] < 60 || data[i] < 2 * data[i + 1] || data[i] < 2 * data[i + 2]) continue;
				n++;
				if (Math.hypot(x - width / 2, y - height / 2) < 20) middle++;
			}
		return { n, middle };
	}, buf.toString('base64'));

h.run(async () => {
	fs.mkdirSync(OUT, { recursive: true });
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', { storage: { debugCinematicSoftware: '1' } });
	const page = A.page;
	page.on('console', (m) => /cinematic|webgpu|WGSL|pipeline/i.test(m.text()) && console.log('C', m.text().slice(0, 400)));
	const shot = async (name) => red(page, await page.screenshot({ path: path.join(OUT, name + '.png') }));
	const uuid = await page.evaluate(async () => {
		const S = window.__tp.test.v1;
		S.commandsHandler.sceneCommand('/create Box');
		let g, c, k;
		S.objectsGroup.subscribe((x) => (g = x))();
		const o = g.children.at(-1);
		o.position.set(0, 2, 0);
		o.scale.set(4, 3, 0.2);
		o.userData.physics = { mode: 'static' };
		// it glows, so the pictures measure its shape and not how each view lights it
		o.material.color.set('#ff0000');
		o.material.emissive?.set('#ff0000');
		o.updateMatrix();
		const lib = await (await S.softProps.loadSoft()).loadBreaking();
		lib.setBreakable(o.uuid, { pattern: 'brick', pieces: 120, debris: 1, dust: 0, sound: 0 });
		S.objectActions.deselectObject();
		S.globalCamera.subscribe((x) => (c = x))();
		S.orbitControls.subscribe((x) => (k = x))();
		c.position.set(0, 2, 6);
		k?.target?.set(0, 2, 0);
		k?.update?.();
		window.__bv = lib;
		return o.uuid;
	});
	const item = () => page.evaluate((u) => window.__bv.breakDebug(u), uuid);
	await page.addStyleTag({ content: 'body *:not(canvas):not(:has(canvas)){visibility:hidden!important}' });
	await page.waitForTimeout(1500);
	const whole = await shot('whole');
	h.check(whole.n > 20000 && whole.middle > 1000, 'the wall fills the middle ' + JSON.stringify(whole));
	await page.evaluate(() => window.__tp.test.v1.physics.toggleSimulation());
	await h.eventually(item, (i) => i.ready && i.steps >= 0, 'cut ahead', 40000);
	h.check(await page.evaluate((u) => window.__bv.askBreak(u, 'place', [0, 2, 0], 0.7), uuid), 'a hole');
	await h.eventually(item, (i) => i.drawn && i.gone.length > 3 && i.flying === 0, 'what came out is gone', 30000);
	await page.waitForTimeout(500);
	const hole = await shot('hole');
	h.check(hole.middle === 0 && hole.n > whole.n * 0.4 && hole.n < whole.n * 0.95, 'the editor shows the hole ' + JSON.stringify(hole));

	if (await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic())) {
		await h.webgpuPremise(page);
		await page.evaluate(() => {
			window.__tp.test.v1.cinematicState.setCinematicQuality('basic');
			window.__tp.test.v1.cinematicState.setCinematic(true);
		});
		await h.eventually(() => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; }), (m) => m === 'on', 'the Cinematic view is on', 90000);
		console.log('cinematic errors', await page.evaluate(async () => JSON.stringify((await import('/src/lib/cinematic/cinematicView.js')).cinematicDebug().errors ?? null).slice(0, 900)).catch(() => ''));
		console.log('cinematic', await page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return JSON.stringify(s).slice(0, 600); }));
		await page.waitForTimeout(3000);
		const film = await shot('cinematic');
		h.check(film.middle === 0 && film.n > hole.n * 0.6 && film.n < whole.n * 0.98, 'the Cinematic view shows the hole ' + JSON.stringify(film));
		await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(false));
		await page.waitForTimeout(1500);
	} else h.sectionNotRun('the Cinematic half', 'gpu', 'not offered in this browser');
	const back = await shot('back');
	h.check(back.middle === 0 && Math.abs(back.n - hole.n) < hole.n * 0.05, 'and the editor again ' + JSON.stringify(back));
	await h.finish(browser);
});
