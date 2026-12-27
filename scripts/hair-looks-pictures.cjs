#!/usr/bin/env node
// The small moving pictures of the hair colour looks (static/library/hair-looks/looks.webp): every look on one head that turns, drawn by the
// app itself. A row a look in the order of looks.json, a column a turn. Run it again after a change to looks.json or to how hair is drawn.
//
//   APP_URL=https://localhost:<port>/ node scripts/hair-looks-pictures.cjs <folder for the single pictures> [--sheet]
//
// LOOKS=a,b only those; VIEW=cinematic; CUT=long|bob|curly|short; SIZE=pixels; TURNS=degrees,... ; STILL=1 waits until the hair hangs; --sheet writes looks.webp . The clock is stepped by hand: the same moment in every picture.
const fs = require('fs'), path = require('path');
const h = require('../tests/e2e/helpers.cjs');
const HOME = path.join(__dirname, '../static/library/hair-looks'), OUT = path.resolve(process.argv[2] ?? 'hair-looks'), E = process.env;
// (from one side over the face to the other: a look that has two sides shows both)
const TURNS = E.TURNS ? E.TURNS.split(',').map(Number) : Array.from({ length: 30 }, (_, i) => -100 + (i * 200) / 29);
const SIZE = +(E.SIZE ?? 120), SHEET = process.argv.includes('--sheet'), CINE = E.VIEW === 'cinematic', CUT = E.CUT ?? 'long';
const all = JSON.parse(fs.readFileSync(path.join(HOME, 'looks.json'), 'utf8')).looks.map((l) => l.id);
const list = E.LOOKS ? E.LOOKS.split(',') : all;

h.run(async () => {
	fs.mkdirSync(OUT, { recursive: true });
	const browser = await h.launch({ args: CINE ? [...h.GPU_ARGS, ...h.WEBGPU_ARGS] : h.GPU_ARGS });
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 1000, height: 1000 }, ...(E.TIER === 'phone' ? { isMobile: true, hasTouch: true } : {}) }, storage: { autoQuality: 'false', showGrid: 'false' } });
	page.on('console', (m) => /Shader Error|VALIDATE_STATUS|GPUValidationError/i.test(m.text()) && console.log('FAIL shader: ' + m.text().slice(0, 300)));
	await page.addStyleTag({ content: 'body * { visibility: hidden !important; } canvas { visibility: visible !important; }' });
	await page.evaluate(async ({ cut, cine, sheet }) => {
		const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		s.qualityGovernor.setAutoQuality(false);
		const real = performance.now.bind(performance), held = [], day = 1766620800000;
		let at = 200000;
		performance.now = () => at;
		Date.now = () => day + at;
		window.requestAnimationFrame = (f) => held.push(f);
		await new Promise((f) => setTimeout(f, 300));
		const step = (window.__step = async (n) => {
			for (let i = 0; i < n; i++) {
				at += 1000 / 60;
				for (const f of held.splice(0)) f(at);
				if (i % 4 === 0) await new Promise((f) => setTimeout(f, 0));
			}
		});
		const until = async (ok) => { for (const t = real(); real() - t < 60000 && !ok(); ) await step(1), await new Promise((f) => setTimeout(f, 20)); if (!ok()) throw new Error('it did not come'); };
		s.commandsHandler.sceneCommand('/create sphere');
		const o = (window.__head = read(s.selectedObject));
		o.geometry = o.geometry.clone();
		o.geometry.computeBoundingBox();
		const k = 1 / (o.geometry.boundingBox.max.y - o.geometry.boundingBox.min.y);
		o.scale.set(0.8 * k, k, 0.9 * k);
		o.position.set(0, 1.6, 0);
		o.material.color.set('#c99a78');
		o.material.roughness = 0.8;
		o.updateMatrixWorld(true);
		s.selectedObjects?.set?.([]);
		s.selectedObject?.set?.(null);
		if (cine) {
			s.cinematicState.setCinematicQuality('high');
			void s.cinematicState.setCinematic(true);
			await until(() => read(s.cinematicState.cinematicState).mode === 'on');
		}
		s.hairActions.setObjectHair(o.uuid, { style: cut, color: '#6b4226' });
		await until(() => s.hairRuntime.strandsDebug().length === 1);
		const c = read(s.globalCamera), orbit = read(s.orbitControls);
		c.fov = 32;
		c.updateProjectionMatrix();
		// (the small ones show the hair down to its tips)
		const [far, mid] = sheet ? [5.6, 1.13] : [4.5, 1.22];
		c.position.set(0, 1.6, far);
		orbit?.target?.set(0, mid, 0);
		c.lookAt(0, mid, 0);
		await step(300);
	}, { cut: CUT, cine: CINE, sheet: SHEET });
	const looks = JSON.parse(fs.readFileSync(path.join(HOME, 'looks.json'), 'utf8')).looks;
	for (const id of list) {
		const { colours: text = 'none', width } = looks.find((l) => l.id === id) ?? {};
		await page.evaluate(async ({ text, turn, width }) => {
			const m = await window.__tp.test.v1.hairActions.hairColours();
			window.__head.rotation.y = (turn * Math.PI) / 180;
			m.colourHair(window.__head.uuid, null);
			m.colourHair(window.__head.uuid, m.partsOf(text).parts, { width });
			await window.__step(90);
			await new Promise((f) => setTimeout(f, 400));
			await window.__step(20);
		}, { text, turn: TURNS[0], width });
		for (const [i, turn] of TURNS.entries()) {
			await page.evaluate(async (turn) => {
				const o = window.__head, from = o.rotation.y, to = (turn * Math.PI) / 180;
				for (let k = 1; k <= 12; k++) (o.rotation.y = from + ((to - from) * k) / 12), await window.__step(1);
			}, turn);
			if (E.STILL) await page.evaluate(() => window.__step(240)); // the hair hangs still again
			await page.screenshot({ path: path.join(OUT, `${id}-${String(i).padStart(2, '0')}.png`), clip: { x: 150, y: 150, width: 700, height: 700 } });
		}
		console.log('PASS drawn ' + id);
	}
	if (SHEET) {
		// one picture after the other: all of them at once is a message of 60 MB
		await page.evaluate(({ size, w, n }) => {
			const c = (window.__sheet = document.createElement('canvas'));
			[c.width, c.height] = [size * w, size * n];
			c.getContext('2d').imageSmoothingQuality = 'high';
		}, { size: SIZE, w: TURNS.length, n: list.length });
		for (const [y, id] of list.entries())
			for (const x of TURNS.keys())
				await page.evaluate(async ({ png, x, y, size }) => {
					const im = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))]));
					window.__sheet.getContext('2d').drawImage(im, x * size, y * size, size, size);
				}, { png: fs.readFileSync(path.join(OUT, `${id}-${String(x).padStart(2, '0')}.png`)).toString('base64'), x, y, size: SIZE });
		const url = await page.evaluate(() => window.__sheet.toDataURL('image/webp', 0.7));
		if (!url.startsWith('data:image/webp')) throw new Error('this browser writes no webp');
		fs.writeFileSync(path.join(HOME, 'looks.webp'), Buffer.from(url.split(',')[1], 'base64'));
		console.log('PASS sheet ' + fs.statSync(path.join(HOME, 'looks.webp')).size + ' bytes');
	}
	await h.finish(browser);
});
