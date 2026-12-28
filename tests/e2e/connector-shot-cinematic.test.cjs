// THE AI'S PICTURE WHILE THE CINEMATIC VIEW IS ON, through a real connector tab (the fake relay), on a real WebGPU adapter.
// The view gives the WebGL context away while it draws, and the screenshot drew with that dead renderer: every pixel was 0.
//   1. premise: the picture before the view is switched on shows the scene
//   2. Cinematic on: current, iso, focus, a look sheet, studio, postEffects: none is one flat colour, the red box is in it
//   3. the person's view: its canvas keeps its size and still draws after the pictures
//   4. Cinematic off again: the picture is right
//   APP_URL=https://localhost:7291/ e2e-slot ... -- env E2E_GPU=1 node tests/e2e/connector-shot-cinematic.test.cjs   (SHOTS=<dir> keeps the pictures)
const h = require('./helpers.cjs');
const fs = require('fs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];

/** the first picture anywhere in an answer @param {any} v @returns {string | null} */
function pictureIn(v) {
	if (typeof v === 'string') return /^data:image\//.test(v) ? v : null;
	if (!v || typeof v !== 'object') return null;
	if (typeof v.data === 'string' && /^image\//.test(String(v.mimeType ?? ''))) return `data:${v.mimeType};base64,${v.data}`;
	for (const x of Object.values(v)) {
		const p = pictureIn(x);
		if (p) return p;
	}
	return null;
}

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1000, height: 700 } }, storage: { debugCinematicSoftware: '1', autoQuality: 'false' } });
	const { page } = A;
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await h.webgpuPremise(page);
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit');
		return relay.answer(id, 60000);
	};
	const uuid = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (st) => {
			let v;
			st.subscribe((x) => (v = x))();
			return v;
		};
		s.commandsHandler.sceneCommand('/create box');
		const o = read(s.selectedObject);
		o.position.set(0, 1, 0);
		o.material.color.set('#e01010');
		o.updateMatrixWorld(true);
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		const cam = read(s.globalCamera);
		cam.position.set(3, 3, 5);
		cam.lookAt(0, 1, 0);
		cam.updateMatrixWorld(true);
		return o.uuid;
	});
	/** spread = brightest minus darkest pixel, red = share of clearly red pixels @param {string} url */
	const facts = (url) =>
		page.evaluate(async (src) => {
			const i = new Image();
			i.src = src;
			await i.decode();
			const c = document.createElement('canvas');
			c.width = i.width;
			c.height = i.height;
			const x = c.getContext('2d');
			x.drawImage(i, 0, 0);
			const d = x.getImageData(0, 0, c.width, c.height).data;
			let [lo, hi, red, skyLo, skyHi] = [765, 0, 0, 765, 0];
			for (let k = 0; k < d.length; k += 4) {
				const s = d[k] + d[k + 1] + d[k + 2];
				lo = Math.min(lo, s);
				hi = Math.max(hi, s);
				if (k < d.length * 0.4) (skyLo = Math.min(skyLo, s)), (skyHi = Math.max(skyHi, s)); // the top of the picture, over the box
				if (d[k] > 60 && d[k] > 2 * d[k + 1] && d[k] > 2 * d[k + 2]) red++;
			}
			return { w: c.width, h: c.height, spread: hi - lo, top: skyHi - skyLo, red: red / (d.length / 4) };
		}, url);
	/** @param {string} tag @param {any} args @param {boolean} [red] */
	const shot = async (tag, args, red = true) => {
		const t0 = Date.now();
		const a = await call('screenshot', args);
		const url = pictureIn(a?.result);
		const said = JSON.stringify(a, (k, v) => (typeof v === 'string' && v.length > 300 ? v.slice(0, 20) + '...' : v));
		if (!url) return void h.check(false, `${tag}: a picture came (${String(said).slice(0, 300)})`);
		if (process.env.SHOTS) {
			fs.mkdirSync(process.env.SHOTS, { recursive: true });
			fs.writeFileSync(`${process.env.SHOTS}/${tag}.${/jpeg/.test(url.slice(0, 20)) ? 'jpg' : 'png'}`, Buffer.from(url.split(',')[1], 'base64'));
		}
		const f = await facts(url);
		console.log(`SHOT ${tag}: ${Date.now() - t0} ms ${JSON.stringify(f)} ${String(said).slice(0, 700)}`);
		h.check(f.spread > 40, `${tag}: not one flat colour (spread ${f.spread})`);
		if (red) h.check(f.red > 0.002, `${tag}: the red box is in it (${(f.red * 100).toFixed(2)} %)`);
		return { ...a.result, f };
	};
	const cinematic = async (on) => {
		await page.evaluate((v) => void window.__tp.test.v1.cinematicState.setCinematic(v), on);
		await h.eventually(() => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; }), (m) => m === (on ? 'on' : 'off'), `premise: Cinematic ${on ? 'on' : 'off'}`, 90000);
	};

	console.log('\n=== 1. before ===');
	await shot('before-current', { view: 'current' });

	console.log('\n=== 2. Cinematic on ===');
	await cinematic(true);
	const size0 = await page.evaluate(() => { const c = document.getElementById('cinematic-canvas'); return [c.width, c.height]; });
	const clean = await shot('on-current', { view: 'current' });
	h.check(!!clean && clean.f.top < 25, `the editor grid is not in it (the top differs by ${clean?.f.top})`);
	await shot('on-iso', { view: 'iso' });
	await shot('on-focus', { view: 'focus', uuid });
	await shot('on-studio', { view: 'focus', uuid, shading: 'studio' });
	await shot('on-wire', { view: 'focus', uuid, shading: 'wireframe' }, false);
	await shot('on-post', { view: 'iso', postEffects: true });
	await shot('on-look', { look: true, uuid });

	console.log('\n=== 3. the person\'s view ===');
	const size1 = await page.evaluate(() => { const c = document.getElementById('cinematic-canvas'); return [c.width, c.height]; });
	h.check(size0.join() === size1.join(), `its canvas keeps its size (${size0} -> ${size1})`);
	const own = await page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).grabCinematic());
	h.check(!!own && (await facts(own)).red > 0.002, 'it still draws the box');

	console.log('\n=== 4. Cinematic off again ===');
	await cinematic(false);
	await shot('after-current', { view: 'current' });
	await h.finish(browser);
});
