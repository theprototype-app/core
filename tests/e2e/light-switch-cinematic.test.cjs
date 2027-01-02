// A LIGHT THAT CHANGES IN THE CINEMATIC VIEW NEVER LEAVES A BLACK PICTURE (prepare-at-once). The programs for the new
// set of lights are made beside the drawing; a preparation that throws can leave the view black while every timing
// reads 0 ms, so the PICTURE is looked at here, during the change and after it.
//   1. two point lights with shadows: the shadow of one switched off (update_objects, the tool of the connected AI)
//   2. one light deleted, and the delete undone
//   3. every program made 3 s late: after a second ONE quiet line says "Preparing light" under the Preview button; a haircut
//      that waits at the same time joins that line ("Preparing light and hair"), and it goes when nothing waits any more
// Counterfactual: cinematic/shadowKeep.js leaves the shadow in place instead of laying it aside = the floor reads 0 in
// part 1. Without lightsReturn() in history.js the undo's "made beside the drawing" row is red (it stops, it is not black).
// Without lightNote() in lightArrival.js part 3 is red.
//   APP_URL=https://theprototype.app:7231/ e2e-slot --dev $PWD 7231 -- env E2E_GPU=1 node tests/e2e/light-switch-cinematic.test.cjs
const h = require('./helpers.cjs');
const ARGS = [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS];

/**
 * Do `what` in the page and look at the view's own picture until 1.5 s after its preparation ended (`ms` at most): mean light (0-255) of the whole
 * picture and of the floor in the middle, each time. A picture that could not be drawn reads as black.
 * @param {any} page @param {string} what @param {number} ms
 */
const watch = (page, what, ms) =>
	page.evaluate(
		async ([what, ms]) => {
			const s = window.__tp.test.v1;
			const c = document.createElement('canvas');
			c.width = 160;
			c.height = 90;
			const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
			const mean = (x, y, w, hh) => {
				const d = ctx.getImageData(x, y, w, hh).data;
				let sum = 0;
				for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
				return +(sum / (d.length / 4)).toFixed(1);
			};
			const out = { all: [], floor: [], arrivals: [] };
			// the canvas right after the app drew it, in the same frame (later it reads blank). Not view.grabCinematic(): that
			// draws one more picture outside the app's own, with the new set of lights before its programs are there
			const canvas = document.getElementById('cinematic-canvas');
			const look = async () => {
				await new Promise((r) => requestAnimationFrame(r));
				ctx.clearRect(0, 0, 160, 90);
				if (canvas?.isConnected) {
					// packed by the canvas itself: a drawImage of a WebGPU canvas reads empty in Chrome and Edge 159 on Windows
					const img = new Image();
					img.src = canvas.toDataURL('image/jpeg', 0.9);
					await img.decode();
					ctx.drawImage(img, 0, 0, 160, 90);
				}
				out.all.push(mean(0, 0, 160, 90));
				out.floor.push(mean(60, 50, 40, 20));
			};
			const n0 = s.lightArrival?.lightArrivalDebug?.().length ?? 0;
			await window.__do[what]();
			const t0 = performance.now();
			let ended = 0;
			while (performance.now() - t0 < ms && !(ended && performance.now() - ended > 1500)) {
				await look();
				if (!ended && (s.lightArrival?.lightArrivalDebug?.().length ?? 0) > n0) ended = performance.now();
				await new Promise((r) => setTimeout(r, 30));
			}
			out.arrivals = (s.lightArrival?.lightArrivalDebug?.() ?? []).slice(n0).map((a) => ({ how: a.how, ready: a.ready, failed: a.failed }));
			return out;
		},
		[what, ms]
	);
/** in the page: with window.__late set, every program made beside the drawing is that many ms late */
function slowPrograms() {
	const P = /** @type {any} */ (window).GPUDevice?.prototype;
	const make = P?.createRenderPipelineAsync;
	if (!make) return;
	P.createRenderPipelineAsync = async function (/** @type {any} */ d) {
		const made = make.call(this, d);
		const late = /** @type {any} */ (window).__late;
		if (late) await new Promise((r) => setTimeout(r, late));
		return made;
	};
}

/** A third light, 1.8 s later a haircut, every program 3 s late: what the "Preparing ..." line says in each picture until 1 s after it is gone @param {any} page */
const signs = (page) =>
	page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const focus = document.activeElement;
		const n0 = s.lightArrival.lightArrivalDebug().length;
		const old = new Set(window.__strands());
		const out = { said: [], most: 0, below: true, focus: true, lightIn: null, hairIn: null, tool: '' };
		let asked = false;
		window.__late = 3000;
		const t0 = performance.now();
		window.__do.third();
		let gone = 0;
		for (let ms = 0; ms < 20000 && !(gone && ms - gone > 1000); ) {
			await new Promise((r) => requestAnimationFrame(r));
			ms = Math.round(performance.now() - t0);
			if (!asked && ms > 1800) (asked = true), void window.__do.haircut('spiky').then((r) => (out.tool = JSON.stringify(r).slice(0, 200)));
			const lines = [...document.querySelectorAll('[role="status"]')].filter((e) => /^Preparing/.test(e.textContent) && e.getClientRects().length);
			const text = lines.map((e) => e.textContent).join(' | ');
			out.most = Math.max(out.most, lines.length);
			if (lines.length && !lines[0].parentElement.className.includes('pp-below')) out.below = false;
			if (document.activeElement !== focus) out.focus = false;
			if (text !== (out.said.at(-1)?.text ?? '')) out.said.push({ ms, text });
			if (out.lightIn === null && s.lightArrival.lightArrivalDebug().length > n0) out.lightIn = ms;
			const now = window.__strands();
			if (asked && out.hairIn === null && now.length && now.every((x) => !old.has(x))) out.hairIn = ms;
			gone = out.hairIn !== null && out.lightIn !== null && !text ? gone || ms : 0;
		}
		window.__late = 0;
		return out;
	});
const least = (/** @type {number[]} */ l) => Math.min(...l);
const end = (/** @type {number[]} */ l) => l[l.length - 1];

/** @param {string} label @param {any} r @param {any} before */
function rows(label, r, before) {
	const said = `darkest ${least(r.all)} / floor ${least(r.floor)}, at the end ${end(r.all)} / ${end(r.floor)}, before ${end(before.all)} / ${end(before.floor)}, ${r.all.length} pictures`;
	console.log(`   (${label}, floor: ${r.floor.join(' ')})`);
	h.check(r.all.length >= 5 && least(r.all) > end(before.all) * 0.4 && least(r.floor) > end(before.floor) * 0.3, `${label}: no picture is black: ${said}`);
	h.check(r.arrivals.length > 0 && r.arrivals.every((/** @type {any} */ a) => a.how === 'cinematic' && a.failed === 0), `${label}: its programs were made beside the drawing, none ended in an error: ${JSON.stringify(r.arrivals)}`);
}

h.run(async () => {
	const browser = await h.launch({ args: ARGS });
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 720 } }, storage: { debugCinematicSoftware: '1', autoQuality: 'false' }, init: slowPrograms });
	const offered = await page.evaluate(() => !!navigator.gpu && window.__tp.test.v1.cinematicState.probeCinematic());
	if (!offered) h.fixtureMissing('the Cinematic view in this browser: a desk.gpu suite, run it on a slot with a real GPU');
	await h.webgpuPremise(page);
	await page.evaluate(() => {
		const s = window.__tp.test.v1, read = (st) => { let v; st.subscribe((x) => (v = x))(); return v; };
		const add = (kind, x, y) => {
			s.commandsHandler.sceneCommand('/create ' + kind);
			const o = read(s.selectedObject);
			o.position.set(x, y, 0);
			o.material.color.set('#c8c8c8');
			o.updateMatrixWorld(true);
			s.selectedObjects?.set?.([]);
			return o;
		};
		add('box', 0, 0).scale.set(8, 0.1, 8);
		const ball = add('sphere', -1, 1.2).uuid;
		add('box', 1, 1.2);
		const lights = () => { const l = []; read(s.objectsGroup).traverse((o) => o.isLight && l.push(o)); return l; };
		s.commandsHandler.sceneCommand('/light point');
		s.commandsHandler.sceneCommand('/light point');
		lights().forEach((l, i) => { l.position.set(i ? -2 : 2, 3, 2); l.castShadow = true; l.updateMatrixWorld(true); });
		const [first, second] = lights().map((l) => l.uuid);
		s.selectedObjects?.set?.([]);
		window.__lights = lights;
		window.__strands = () => read(s.globalScene).children.filter((c) => c.name === 'hair-strands' && c.visible);
		window.__do = {
			nothing: () => {},
			shadowOff: () => s.aiTools.executeAiTool('update_objects', { updates: [{ uuid: first, castShadow: false }] }, { physics: true, person: true }),
			remove: () => s.commandsHandler.sceneCommand('/clear ' + second),
			undo: () => s.history.undo(),
			third: () => s.commandsHandler.sceneCommand('/light point'),
			haircut: (style) => s.aiTools.executeAiTool('update_objects', { updates: [{ uuid: ball, set: { 'object.hairStyle': style } }] }, { physics: true, person: true })
		};
		s.cinematicState.setCinematicQuality('high');
		void s.cinematicState.setCinematic(true);
	});
	const lamps = () => page.evaluate(() => window.__lights().map((l) => l.castShadow).join());
	const mode = () => page.evaluate(() => { let s; window.__tp.test.v1.cinematicState.cinematicState.subscribe((v) => (s = v))(); return s.mode; });
	await h.eventually(mode, (m) => m === 'on', 'premise: the Cinematic view is on', 90000);
	await page.waitForTimeout(8000);
	h.check((await lamps()) === 'true,true', 'premise: two lights, both with a shadow');
	const lit = await watch(page, 'nothing', 1500);
	h.check(least(lit.all) > 25 && least(lit.floor) > 25, `premise: the picture is lit (${end(lit.all)}, floor ${end(lit.floor)})`);

	// ---- 1. a shadow off
	const off = await watch(page, 'shadowOff', 6000);
	h.check((await lamps()) === 'false,true', '1. the first light has no shadow now, the second keeps its own');
	rows('1. shadow off', off, lit);

	// ---- 2. a light deleted, and back
	const gone = await watch(page, 'remove', 6000);
	h.check((await lamps()) === 'false', '2. one light is left');
	rows('2. delete', gone, off);
	h.check(end(gone.floor) < end(off.floor) * 0.95, `2. the picture shows that a light is gone (floor ${end(off.floor)} > ${end(gone.floor)})`);
	const back = await watch(page, 'undo', 6000);
	h.check((await lamps()) === 'false,true', '2. undo: the light is back with its shadow');
	rows('2. undo of the delete', back, gone);
	h.check(Math.abs(end(back.floor) - end(off.floor)) < 4, `2. undo: the picture is as it was (floor ${end(off.floor)} and ${end(back.floor)})`);

	// ---- 3. the line while something waits
	await page.evaluate(() => window.__do.haircut('bob'));
	await h.eventually(() => page.evaluate(() => window.__strands().length), (n) => n === 1, '3. premise: the ball has hair', 60000);
	await page.waitForTimeout(4000);
	const line = await signs(page);
	const told = `${JSON.stringify(line.said)}, the light in after ${line.lightIn} ms, the new hair after ${line.hairIn} ms, tool ${line.tool}`;
	const [first, both] = [line.said[0], line.said.find((/** @type {any} */ x) => x.text === 'Preparing light and hair')];
	h.check(first?.text === 'Preparing light' && first.ms >= 950 && first.ms < 1800, `3. a light that waits longer than a second says so, not before: ${told}`);
	h.check(line.below && line.focus, '3. it stands under the Preview button and takes no focus');
	h.check(!!both && line.most === 1, `3. a haircut that waits too is in the same line, never a second one (at most ${line.most} at once): ${told}`);
	h.check(line.said.at(-1)?.text === '' && line.hairIn !== null && line.said.at(-1).ms >= Math.max(line.lightIn, line.hairIn) - 50, `3. it goes when nothing waits any more: ${told}`);

	h.check((await mode()) === 'on', 'the Cinematic view is still on');
	if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
	await h.finish(browser);
});
