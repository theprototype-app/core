// the film SAFETY NET. Some browsers copy the Cinematic view's canvas as one flat colour
// (drawImage / createImageBitmap of a WebGPU canvas), with no error: films made there were empty files.
// The page gets that fault by a switch (window.__emptyRead), since the slots' own Chromium reads right.
//
//   1. Cinematic view, reading right: the export, the live recorder and the moment clip work as before
//   2. the fault on: the export and the live recorder STOP with the ruled words and save nothing; the
//      moment clip shows the same words when the person asks for it, no preview and no file
//   3. a scene that IS black all over: no words, the film is made (with the fault off and on)
//   4. the normal view with the switch on (it only touches WebGPU canvases): films as before
// Evidence: FILM_NET_SHOTS=<dir> writes screenshots there.
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');

const SHOTS = process.env.FILM_NET_SHOTS || '';
const WORDS = 'This browser cannot film the Cinematic view. Switch to the normal view and record again.';
/** @param {any} page @param {string} name */
async function shot(page, name) {
	if (!SHOTS) return;
	fs.mkdirSync(SHOTS, { recursive: true });
	await page.screenshot({ path: path.join(SHOTS, name) });
}

/** the fault: copies of a WebGPU canvas come out empty while window.__emptyRead is set */
function fault() {
	const w = /** @type {any} */ (window);
	const gpu = new WeakSet();
	const getContext = HTMLCanvasElement.prototype.getContext;
	HTMLCanvasElement.prototype.getContext = /** @type {any} */ (
		function (/** @type {any} */ type, /** @type {any} */ ...rest) {
			const ctx = getContext.call(this, type, ...rest);
			if (type === 'webgpu' && ctx) gpu.add(this);
			return ctx;
		}
	);
	w.__gpuCanvas = (/** @type {any} */ c) => gpu.has(c);
	const drawImage = CanvasRenderingContext2D.prototype.drawImage;
	CanvasRenderingContext2D.prototype.drawImage = /** @type {any} */ (
		function (/** @type {any} */ src, /** @type {any} */ ...rest) {
			if (w.__emptyRead && gpu.has(src)) return void (w.__emptied = (w.__emptied || 0) + 1);
			return drawImage.call(this, src, ...rest);
		}
	);
	const bitmap = window.createImageBitmap;
	window.createImageBitmap = /** @type {any} */ (
		function (/** @type {any} */ src, /** @type {any} */ ...rest) {
			if (w.__emptyRead && gpu.has(src)) {
				const blank = document.createElement('canvas');
				blank.width = src.width;
				blank.height = src.height;
				blank.getContext('2d');
				w.__emptied = (w.__emptied || 0) + 1;
				return bitmap.call(window, blank, ...rest);
			}
			return bitmap.call(window, src, ...rest);
		}
	);
}

/** @param {any} page */
const recState = (page) =>
	page.evaluate(() => {
		let s = /** @type {any} */ (null);
		/** @type {any} */ (window).__tp.test.v1.recordingStores.recordingState.subscribe((/** @type {any} */ v) => (s = v))();
		return { status: s.status, error: s.error, frames: s.frames, result: s.result ? { name: s.result.name, bytes: s.result.bytes, itemId: s.result.itemId } : null };
	});
/** how many recordings the Explorer holds @param {any} page */
const kept = (page) =>
	page.evaluate(() => {
		const ex = /** @type {any} */ (window).__tp.test.v1.explorer;
		let items = /** @type {any[]} */ ([]);
		ex.explorerItems.subscribe((/** @type {any} */ v) => (items = v))();
		return items.filter((i) => i.kind === 'video' || /\.(webp|webm|mp4|gif)$/i.test(i.name || '')).length;
	});
/** is the view's own picture one colour, and a fast copy of it? @param {any} page @param {boolean} [cine] */
const views = (page, cine = true) =>
	page.evaluate(
		(cine) =>
			new Promise((resolve) => {
				const S = /** @type {any} */ (window).__tp.test.v1;
				const spread = (/** @type {any} */ src) => {
					const c = document.createElement('canvas');
					c.width = 64;
					c.height = 64;
					const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
					ctx.drawImage(src, 0, 0, 64, 64);
					const d = ctx.getImageData(0, 0, 64, 64).data;
					let lo = 255;
					let hi = 0;
					for (let i = 0; i < d.length; i += 4) {
						const v = (d[i] + d[i + 1] + d[i + 2]) / 3;
						lo = Math.min(lo, v);
						hi = Math.max(hi, v);
					}
					return { spread: Math.round(hi - lo), mid: [d[8256], d[8257], d[8258]].join('.') };
				};
				const was = S.recordingStores.momentTapNow();
				S.recordingStores.setMomentTap(() => {
					S.recordingStores.setMomentTap(was);
					let r = /** @type {any} */ (null);
					S.globalRenderer.subscribe((/** @type {any} */ v) => (r = v))();
					const dom = (cine && [...document.querySelectorAll('canvas')].find((c) => /** @type {any} */ (window).__gpuCanvas(c) && c.width > 100)) || r.domElement;
					const fast = spread(dom).spread;
					dom.toBlob(async (/** @type {any} */ b) => {
						const p = spread(await createImageBitmap(b));
						resolve({ gpu: /** @type {any} */ (window).__gpuCanvas(dom), fast, packed: p.spread, colour: p.mid });
					});
				});
			}),
		cine
	);
/** run one film to its end @param {any} page @param {'export' | 'live'} kind @param {any} [more] */
async function film(page, kind, more = {}) {
	await page.evaluate(
		async ({ kind, more }) => {
			const S = /** @type {any} */ (window).__tp.test.v1;
			S.recording.resetRecording();
			if (kind === 'export') await S.videoExport.startExport({ mode: 'turntable', format: 'webp', resolution: 'square480', fps: 24, duration: 1, sound: false, ...more });
			else await S.recording.startRecording({ mode: 'turntable', resolution: 'square480', fps: 24, duration: 1, sound: false, ...more });
		},
		{ kind, more }
	);
	await page.waitForFunction(
		() => {
			let s = /** @type {any} */ (null);
			/** @type {any} */ (window).__tp.test.v1.recordingStores.recordingState.subscribe((/** @type {any} */ v) => (s = v))();
			return s.status === 'done' || s.status === 'error';
		},
		null,
		{ timeout: 120000 }
	);
	return recState(page);
}
/** @param {any} page @param {boolean} on */
const setFault = (page, on) => page.evaluate((on) => void ((/** @type {any} */ (window).__emptyRead = on), (/** @type {any} */ (window).__emptied = 0)), on);
const emptied = (/** @type {any} */ page) => page.evaluate(() => /** @type {any} */ (window).__emptied || 0);
/** @param {any} page @param {boolean} v */
const setPlaying = (page, v) => page.evaluate((v) => /** @type {any} */ (window).__tp.test.v1.isLocked.set(v ? true : false), v);
const armed = (/** @type {any} */ page) => page.waitForFunction(() => /** @type {any} */ (window).__tp.test.v1.momentBuffer?.state().armed === true, null, { timeout: 30000 });

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	// reflections and global light off unless E2E_CINEMATIC_FULL_LIGHT=1: slot Chromium (PC d3d11) cannot build them and turns Cinematic off with its plain reason (as cinematic-shadows); the installed-Chrome Cinematic pass runs with full light
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 900, height: 640 } }, storage: { debugCinematicSoftware: '1', 'moment:lastSeconds': '1', ...(process.env.E2E_CINEMATIC_FULL_LIGHT ? {} : { cinematicView: JSON.stringify({ reflections: 'off', globalLight: 'off' }) }) }, init: fault });
	const debug = () => page.evaluate(async () => (await /** @type {any} */ (window).__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
	await page.evaluate(async () => {
		const S = /** @type {any} */ (window).__tp.test.v1;
		S.commandsHandler.sceneCommand('/create box');
		S.commandsHandler.sceneCommand('/create sphere');
		S.objectActions.deselectObject();
		S.scenePhysics.setScenePhysics({ play: { moments: true } });
		await S.cinematicState.setCinematic(true);
	});
	await h.eventually(debug, (d) => !!d && d.frames?.n > 3, 'setup: the Cinematic view draws', 90000);
	const before = await kept(page);

	// ---------- 1. reading right ----------
	const v1 = await views(page);
	h.check(v1.gpu && v1.fast > 20 && v1.packed > 20, `1. the Cinematic canvas reads a picture both ways (${JSON.stringify(v1)})`);
	const e1 = await film(page, 'export');
	h.check(e1.status === 'done' && !e1.error && e1.result?.bytes > 2000, `1. the export is made (${JSON.stringify(e1)})`);
	const l1 = await film(page, 'live');
	h.check(l1.status === 'done' && !l1.error && l1.result?.bytes > 2000, `1. the live recording is made (${JSON.stringify(l1)})`);
	h.check((await kept(page)) === before + 2, `1. both are in the Explorer (${before} -> ${await kept(page)})`);
	await setPlaying(page, true);
	await armed(page);
	await page.waitForTimeout(2500);
	await page.keyboard.press('F8');
	await page.waitForSelector('#moment-dialog[data-phase="trim"] #moment-preview', { timeout: 20000 });
	await page.waitForTimeout(1500);
	h.check(!(await page.$('#moment-cannot')), '1. the moment clip opens its preview, no words');
	await page.click('#moment-close');
	await page.waitForSelector('#moment-dialog', { state: 'detached', timeout: 10000 });

	// ---------- 2. the fault ----------
	await setFault(page, true);
	await armed(page);
	await page.waitForTimeout(2500);
	const v2 = await views(page);
	h.check(v2.fast === 0 && v2.packed > 20, `2. premise: the fast copy is empty, the view is not (${JSON.stringify(v2)})`);
	await page.keyboard.press('F8');
	await page.waitForSelector('#moment-cannot', { timeout: 20000 });
	h.check(((await page.textContent('#moment-cannot')) || '').trim() === WORDS, '2. the moment clip says the words');
	h.check(!(await page.$('#moment-preview')) && !(await page.$('#moment-make')), '2. and offers no preview and no file');
	await shot(page, '02-moment-words.png');
	await page.click('#moment-close');
	await page.waitForSelector('#moment-dialog', { state: 'detached', timeout: 10000 });
	await setPlaying(page, false);
	await page.waitForTimeout(500);
	const had = await kept(page);
	const e2 = await film(page, 'export');
	h.check(e2.status === 'error' && e2.error === WORDS && !e2.result, `2. the export stops with the words (${JSON.stringify(e2)})`);
	const l2 = await film(page, 'live');
	h.check(l2.status === 'error' && l2.error === WORDS && !l2.result, `2. the live recording stops with the words (${JSON.stringify(l2)})`);
	// a film shorter than the look at its first picture still never saves
	const l2b = await film(page, 'live', { duration: 0.1 });
	h.check(l2b.status === 'error' && l2b.error === WORDS && !l2b.result, `2. a very short one too (${JSON.stringify(l2b)})`);
	await page.waitForTimeout(800);
	h.check((await kept(page)) === had, `2. nothing was saved (${had} -> ${await kept(page)})`);
	const still = await debug();
	h.check(!!still && still.frames?.n > 0, '2. the view goes on drawing after the stop');

	// ---------- 3. a scene of one colour ----------
	await setFault(page, false);
	const flat = await page.evaluate(async () => {
		const S = /** @type {any} */ (window).__tp.test.v1;
		let scene = /** @type {any} */ (null);
		S.globalScene.subscribe((/** @type {any} */ v) => (scene = v))();
		// everything out of sight and a black background: the view draws black only
		let Color = /** @type {any} */ (null);
		scene.traverse((/** @type {any} */ o) => void (Color ||= o.color?.isColor ? o.color.constructor : null));
		/** @type {any} */ (window).__bg = (/** @type {number} */ hex) => {
			scene.background = new Color(hex);
			scene.fog = null;
		};
		/** @type {any} */ (window).__bg(0x000000);
		/** @type {any} */ (window).__hidden = [];
		for (const c of scene.children) {
			if (c.visible && !c.isCamera) {
				c.visible = false;
				/** @type {any} */ (window).__hidden.push(c);
			}
		}
		return /** @type {any} */ (window).__hidden.length;
	});
	await page.waitForTimeout(1500);
	const v3 = await views(page);
	console.log('NOTE 3. the emptied scene: ' + JSON.stringify({ hidden: flat, ...v3 }));
	h.check(v3.fast <= 2 && v3.packed <= 2 && v3.colour === '0.0.0', `3. premise: the view is black all over (${JSON.stringify(v3)})`);
	const e3 = await film(page, 'export');
	h.check(e3.status === 'done' && !e3.error, `3. the export of a black scene is made (${JSON.stringify(e3)})`);
	const l3 = await film(page, 'live');
	h.check(l3.status === 'done' && !l3.error, `3. the live recording too (${JSON.stringify(l3)})`);
	await setFault(page, true);
	const e3b = await film(page, 'export');
	h.check(e3b.status === 'done' && !e3b.error && (await emptied(page)) > 0, `3. with the fault on it is still made: black either way (${JSON.stringify(e3b)})`);
	// a scene of one OTHER colour would be filmed black there: that one is stopped
	await page.evaluate(() => /** @type {any} */ (window).__bg(0x3a6ea5));
	await page.waitForTimeout(1000);
	const v3c = await views(page);
	const e3c = await film(page, 'export');
	h.check(v3c.packed <= 2 && v3c.colour !== '0.0.0' && e3c.status === 'error' && e3c.error === WORDS, `3. a scene of one other colour, which would be filmed black, is stopped (${v3c.colour}, ${e3c.status})`);
	await setFault(page, false);
	const e3d = await film(page, 'export');
	h.check(e3d.status === 'done' && !e3d.error, `3. and is made where the reading is right (${JSON.stringify(e3d)})`);
	await setFault(page, true);
	await page.evaluate(() => {
		for (const c of /** @type {any} */ (window).__hidden) c.visible = true;
	});

	// ---------- 4. the normal view ----------
	await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.cinematicState.setCinematic(false));
	await page.waitForTimeout(1500);
	const v4 = await views(page, false);
	h.check(!v4.gpu && v4.fast > 20, `4. the normal view reads a picture (${JSON.stringify(v4)})`);
	const e4 = await film(page, 'export');
	h.check(e4.status === 'done' && !e4.error && e4.result?.bytes > 2000, `4. its export is made (${JSON.stringify(e4)})`);
	const l4 = await film(page, 'live');
	h.check(l4.status === 'done' && !l4.error && l4.result?.bytes > 2000, `4. its live recording is made (${JSON.stringify(l4)})`);
	await h.finish(browser);
});
