// CLOTH AND ROPES IN THE OTHER VIEWS (a GPU suite): the drawn folds, not the flat mesh, are what Play and the Cinematic
// view show. A red banner is hung edge-on to the camera, so the flat mesh and the blown one cover different pixels.
//   APP_URL=... e2e-slot --local --dev $PWD <port> -- node tests/e2e/cloth-rope-views.test.cjs
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];
const OUT = path.join(__dirname, '..', '..', 'test-results', 'cloth-rope-views');

/** the red pixels: how many, and the box they fill @param {any} page @param {Buffer} buf */
const red = (page, buf) =>
	page.evaluate(async (b64) => {
		const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
		const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
		c.drawImage(img, 0, 0);
		const { data, width, height } = c.getImageData(0, 0, img.width, img.height);
		let [n, x0, x1, y0, y1] = [0, 1e9, -1, 1e9, -1];
		for (let y = 90; y < height - 130; y++)
			for (let x = 60; x < width - 60; x++) {
				const i = (y * width + x) * 4;
				if (data[i] < 60 || data[i] < 2 * data[i + 1] || data[i] < 2 * data[i + 2]) continue;
				n++;
				[x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
			}
		return { n, wide: x1 - x0, high: y1 - y0 };
	}, buf.toString('base64'));

h.run(async () => {
	fs.mkdirSync(OUT, { recursive: true });
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', { storage: { debugCinematicSoftware: '1' } });
	const page = A.page;
	const shot = async (name) => {
		const b = await page.screenshot({ path: path.join(OUT, name + '.png') });
		return red(page, b);
	};
	const drawn = () => page.evaluate(async () => (await window.__tp.test.v1.softProps.loadSoft()).softState().items.map((i) => i.drawn));
	await page.evaluate(async () => {
		const S = window.__tp.test.v1;
		await S.softProps.loadSoft();
		S.commandsHandler.sceneCommand('/create Cloth banner');
		let g, c, k;
		S.objectsGroup.subscribe((x) => (g = x))();
		const o = g.children.at(-1);
		o.position.set(0, 2, 0);
		// it glows, so the pictures measure its shape and not how each view lights it
		o.material.color.set('#ff0000');
		o.material.emissive?.set('#ff0000');
		o.updateMatrix();
		S.environment.setWind(null);
		S.objectActions.deselectObject();
		S.globalCamera.subscribe((x) => (c = x))();
		S.orbitControls.subscribe((x) => (k = x))();
		// from the side: the flat mesh is a line
		c.position.set(6, 2, 0);
		k?.target?.set(0, 2, 0);
		k?.update?.();
	});
	await h.eventually(drawn, (v) => v.length === 1 && v[0], 'the banner hangs', 30000);
	await page.waitForTimeout(1500);
	await page.addStyleTag({ content: 'body *:not(canvas):not(:has(canvas)){visibility:hidden!important}' });
	const calm = await shot('calm');
	await page.evaluate(() => window.__tp.test.v1.environment.setWind({ direction: 90, strength: 12, gust: 0 }));
	await page.waitForTimeout(5000);
	const windy = await shot('windy');
	h.check(windy.wide > calm.wide + 60, `the wind carries it sideways, seen from the side (${calm.wide} -> ${windy.wide} px)`);

	if (await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic())) {
		await h.webgpuPremise(page);
		await page.evaluate(() => {
			window.__tp.test.v1.cinematicState.setCinematicQuality('basic');
			window.__tp.test.v1.cinematicState.setCinematic(true);
		});
		await h.eventually(() => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; }), (m) => m === 'on', 'the Cinematic view is on', 90000);
		await page.waitForTimeout(3000);
		const film = await shot('cinematic');
		h.check(film.wide > calm.wide + 60 && film.n > windy.n * 0.4, `the Cinematic view shows the blown cloth (${film.wide} px wide, ${film.n} px of ${windy.n})`);
		await page.evaluate(() => void window.__tp.test.v1.cinematicState.setCinematic(false));
		await page.waitForTimeout(1500);
	} else h.fixtureMissing('the Cinematic view in this browser (not offered): a desk.gpu suite, run it on a slot with a real GPU');

	// photo mode, from the front: the flat sheet is tall there, the blown one is not. The photo must show the blown one only
	await page.evaluate(() => {
		let c, k;
		window.__tp.test.v1.globalCamera.subscribe((x) => (c = x))();
		window.__tp.test.v1.orbitControls.subscribe((x) => (k = x))();
		c.position.set(0, 2, 6);
		k?.target?.set(0, 2, 0);
		k?.update?.();
	});
	await page.waitForTimeout(1000);
	const front = await shot('front');
	const photo = await page.evaluate(async () => {
		const S = window.__tp.test.v1;
		let g;
		S.objectsGroup.subscribe((x) => (g = x))();
		const own = g.children.at(-1).geometry;
		try {
			const out = await (await S.photo.render()).renderPhoto({ samples: 4, seconds: 60, width: 1280, height: 720, denoise: false });
			const b = new Uint8Array(await out.blob.arrayBuffer());
			let t = '';
			for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192));
			return { png: btoa(t), back: g.children.at(-1).geometry === own };
		} catch (e) {
			return { error: String(e?.message ?? e) };
		}
	});
	if (photo.error) h.check(false, 'the photo renders (' + photo.error + ')');
	else {
		fs.writeFileSync(path.join(OUT, 'photo.png'), Buffer.from(photo.png, 'base64'));
		const p = await red(page, Buffer.from(photo.png, 'base64'));
		h.check(p.high > 0 && Math.abs(p.high - front.high) < 60 && Math.abs(p.wide - front.wide) < 60, `photo mode shows the blown cloth and no flat one (${p.wide} x ${p.high} px, the view ${front.wide} x ${front.high})`);
		h.check(photo.back, 'the photo puts the stored mesh back');
	}

	await page.evaluate(() => window.__tp.test.v1.playMode.requestPlay());
	await page.waitForTimeout(3000);
	h.check((await drawn())[0] === true, 'Play draws the cloth');
	await shot('play');
	await h.finish(browser);
});
