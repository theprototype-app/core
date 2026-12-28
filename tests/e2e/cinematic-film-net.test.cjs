// films in the Cinematic view. Some browsers copy the Cinematic view's canvas as one flat colour
// (drawImage / createImageBitmap of a WebGPU canvas), with no error: films made there were empty files.
// The page gets that fault by a switch (window.__emptyRead), since the slots' own Chromium reads right;
// a second switch (window.__gpuBreak) also breaks the gpu's own copy of the canvas picture.
//
//   A, reading right:
//     1. the export, the live recorder and the moment clip work as before (the export is kept as the reference)
//     3. a scene that IS black all over: no words, the film is made
//     4. the normal view: films as before
//   B, the fault on from the start: the films are MADE, read on the gpu
//     2. the export has the reference's picture count and its pictures (first, middle, last: same way up,
//        same colours), the live recording and the moment clip hold the picture, the thumbnail too;
//        a black scene and a scene of one other colour are filmed as they are
//     5. then the gpu copy breaks as well: all three stop with the ruled words, nothing is saved
//   C, both faults from the start: the words at the first picture, also for a very short film
//   D, the fault on, each film on a canvas nobody has looked at yet:
//     7. a scene that is black for 8 s and then shows a picture: the picture is in the moment clip, the
//        live recording and the export (one colour both ways tells nothing: such pictures are read on the gpu)
//     8. a live take over Cinematic > Normal > Cinematic: the film goes on and shows the scene in all three parts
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

/** the faults: copies of a WebGPU canvas come out empty while window.__emptyRead is set; the gpu's own
 * copy of a canvas picture throws while window.__gpuBreak is set @param {{empty?: boolean, gpu?: boolean}} on */
function fault(on) {
	const w = /** @type {any} */ (window);
	w.__emptyRead = !!on?.empty;
	w.__gpuBreak = !!on?.gpu;
	const G = /** @type {any} */ (globalThis);
	if (G.GPUCanvasContext && G.GPUCommandEncoder) {
		const shown = new WeakSet();
		const current = G.GPUCanvasContext.prototype.getCurrentTexture;
		G.GPUCanvasContext.prototype.getCurrentTexture = function () {
			const t = current.call(this);
			shown.add(t);
			return t;
		};
		const copy = G.GPUCommandEncoder.prototype.copyTextureToTexture;
		G.GPUCommandEncoder.prototype.copyTextureToTexture = function (/** @type {any} */ from, /** @type {any} */ ...rest) {
			if (shown.has(from?.texture)) {
				if (w.__gpuBreak) throw new Error('the gpu copy is broken (suite switch)');
				w.__gpuCopies = (w.__gpuCopies || 0) + 1;
			}
			return copy.call(this, from, ...rest);
		};
	}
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
const emptied = (/** @type {any} */ page) => page.evaluate(() => /** @type {any} */ (window).__emptied || 0);
const gpuCopies = (/** @type {any} */ page) => page.evaluate(() => /** @type {any} */ (window).__gpuCopies || 0);
/** @param {any} page @param {boolean} v */
const setPlaying = (page, v) => page.evaluate((v) => /** @type {any} */ (window).__tp.test.v1.isLocked.set(v ? true : false), v);
const armed = (/** @type {any} */ page) => page.waitForFunction(() => /** @type {any} */ (window).__tp.test.v1.momentBuffer?.state().armed === true, null, { timeout: 30000 });
const debugOf = (/** @type {any} */ page) => () => page.evaluate(async () => (await /** @type {any} */ (window).__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());

const RED = 0xd03018;
const BLUE = 0x1848d0;
/** a page in the Cinematic view with the same scene every time: a blue ball around a red box (red in a film = swapped colours)
 * @param {any} browser @param {string} name @param {{empty?: boolean, gpu?: boolean}} on */
async function open(browser, name, on) {
	const { page } = await h.setupPage(browser, name, { context: { viewport: { width: 900, height: 640 } }, storage: { debugCinematicSoftware: '1', 'moment:lastSeconds': '1' }, init: [fault, on] });
	await page.evaluate(
		async ({ RED, BLUE }) => {
			const S = /** @type {any} */ (window).__tp.test.v1;
			S.commandsHandler.sceneCommand('/create box');
			S.commandsHandler.sceneCommand('/create sphere');
			S.objectActions.deselectObject();
			S.scenePhysics.setScenePhysics({ play: { moments: true } });
			let scene = /** @type {any} */ (null);
			S.globalScene.subscribe((/** @type {any} */ v) => (scene = v))();
			// a new object's colour comes from its random id: pin both
			const meshes = /** @type {any[]} */ ([]);
			scene.traverse((/** @type {any} */ o) => void (o.isMesh && (o.name === 'Box' || o.name === 'Sphere') && o.material?.color && meshes.push(o)));
			for (const m of meshes) {
				const ball = /Sphere/.test(m.geometry.type);
				m.material.color.setHex(ball ? BLUE : RED);
			}
			/** @type {any} */ (window).__pinned = meshes.length;
			await S.cinematicState.setCinematic(true);
		},
		{ RED, BLUE }
	);
	h.check((await page.evaluate(() => /** @type {any} */ (window).__pinned)) === 2, `${name} setup: the box and the ball are pinned`);
	await h.eventually(debugOf(page), (d) => !!d && d.frames?.n > 3, `${name} setup: the Cinematic view draws`, 90000);
	return page;
}

/** the pictures of the last export (an animated WebP): how many, and the first, middle and last as 48 x 48 RGBA
 * @param {any} page @returns {Promise<{count: number, w: number, h: number, shots: number[][]}>} */
const exportPictures = (page) =>
	page.evaluate(async () => {
		let s = /** @type {any} */ (null);
		/** @type {any} */ (window).__tp.test.v1.recordingStores.recordingState.subscribe((/** @type {any} */ v) => (s = v))();
		const blob = s.result.blob;
		const dec = new /** @type {any} */ (window).ImageDecoder({ data: await blob.arrayBuffer(), type: blob.type });
		await dec.tracks.ready;
		await dec.completed;
		const count = dec.tracks.selectedTrack.frameCount;
		const c = document.createElement('canvas');
		c.width = c.height = 48;
		const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }));
		const shots = [];
		let w = 0;
		let hh = 0;
		for (const i of [0, Math.floor(count / 2), count - 1]) {
			const { image } = await dec.decode({ frameIndex: i });
			w = image.displayWidth;
			hh = image.displayHeight;
			ctx.clearRect(0, 0, 48, 48);
			ctx.drawImage(image, 0, 0, 48, 48);
			image.close();
			shots.push(Array.from(ctx.getImageData(0, 0, 48, 48).data));
		}
		return { count, w, h: hh, shots };
	});
/** mean channel step between two 48 x 48 pictures; `flip` = b upside down @param {number[]} a @param {number[]} b @param {boolean} [flip] */
function apart(a, b, flip = false) {
	let sum = 0;
	for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) for (let c = 0; c < 3; c++) sum += Math.abs(a[(y * 48 + x) * 4 + c] - b[((flip ? 47 - y : y) * 48 + x) * 4 + c]);
	return sum / (48 * 48 * 3);
}
/** what a 48 x 48 picture holds: its spread, and how many clearly red and clearly blue pixels @param {number[]} d */
function holds(d) {
	let lo = 255;
	let hi = 0;
	let red = 0;
	let blue = 0;
	for (let i = 0; i < d.length; i += 4) {
		const v = (d[i] + d[i + 1] + d[i + 2]) / 3;
		lo = Math.min(lo, v);
		hi = Math.max(hi, v);
		if (d[i] > d[i + 2] + 50 && d[i] > d[i + 1] + 50) red++;
		if (d[i + 2] > d[i] + 50 && d[i + 2] > d[i + 1] + 30) blue++;
	}
	return { spread: Math.round(hi - lo), red, blue, mid: [d[4 * (24 * 48 + 24)], d[4 * (24 * 48 + 24) + 1], d[4 * (24 * 48 + 24) + 2]] };
}
/** a picture source in the page as 48 x 48 RGBA: 'live' = the middle of the last live recording, 'thumb' = the
 * newest recording's Explorer picture, else a selector (img / canvas / video) @param {any} page @param {string} what */
const pictureOf = (page, what) =>
	page.evaluate(async (what) => {
		const S = /** @type {any} */ (window).__tp.test.v1;
		/** @type {any} */
		let src = null;
		const live = /^live(?:@([\d.]+))?$/.exec(what);
		if (live) {
			let s = /** @type {any} */ (null);
			S.recordingStores.recordingState.subscribe((/** @type {any} */ v) => (s = v))();
			const v = document.createElement('video');
			v.muted = true;
			v.src = s.result.url;
			await new Promise((ok, no) => ((v.onloadeddata = ok), (v.onerror = no)));
			const seeked = new Promise((ok) => (v.onseeked = ok));
			v.currentTime = Number(live[1] || 0.5);
			await seeked;
			src = v;
		} else if (what === 'thumb') {
			let items = /** @type {any[]} */ ([]);
			S.explorer.explorerItems.subscribe((/** @type {any} */ v) => (items = v))();
			const url = items[items.length - 1]?.thumbnail;
			if (!url) return null;
			const img = new Image();
			img.src = url;
			await img.decode();
			src = img;
		} else {
			src = document.querySelector(what);
			if (!src) return null;
			if (src.tagName === 'IMG') await src.decode();
		}
		const c = document.createElement('canvas');
		c.width = c.height = 48;
		const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
		ctx.drawImage(src, 0, 0, 48, 48);
		return Array.from(ctx.getImageData(0, 0, 48, 48).data);
	}, what);
/** everything out of sight and a background of one colour @param {any} page @param {number} hex */
const oneColour = (page, hex) =>
	page.evaluate((hex) => {
		const S = /** @type {any} */ (window).__tp.test.v1;
		let scene = /** @type {any} */ (null);
		S.globalScene.subscribe((/** @type {any} */ v) => (scene = v))();
		let Color = /** @type {any} */ (null);
		scene.traverse((/** @type {any} */ o) => void (Color ||= o.color?.isColor ? o.color.constructor : o.material?.color?.isColor ? o.material.color.constructor : null));
		const was = { background: scene.background, fog: scene.fog, hidden: /** @type {any[]} */ ([]) };
		scene.background = new Color(hex);
		scene.fog = null;
		for (const c of scene.children) if (c.visible && !c.isCamera) (c.visible = false), was.hidden.push(c);
		/** @type {any} */ (window).__showAgain = () => {
			scene.background = was.background;
			scene.fog = was.fog;
			for (const c of was.hidden) c.visible = true;
		};
	}, hex);
/** the Cinematic view left and entered again: a canvas nobody has looked at @param {any} page @param {string} name */
async function freshCanvas(page, name) {
	await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.cinematicState.setCinematic(false));
	await page.waitForTimeout(1000);
	const n = (await debugOf(page)())?.frames?.n ?? 0;
	await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.cinematicState.setCinematic(true));
	await h.eventually(debugOf(page), (d) => !!d && (d.frames?.n > n + 3 || (d.frames?.n > 3 && d.frames.n < n)), `${name}: the Cinematic view draws on a new canvas`, 90000);
}
/** the moment clip, asked for after a while of Play: the words, or what the preview shows
 * @param {any} page @param {() => Promise<any>} [during] what happens in that while */
async function moment(page, during = () => page.waitForTimeout(2500)) {
	await setPlaying(page, true);
	await armed(page);
	await during();
	await page.keyboard.press('F8');
	await page.waitForSelector('#moment-dialog', { timeout: 20000 });
	await page.waitForSelector('#moment-cannot, #moment-dialog[data-phase="trim"] #moment-preview', { timeout: 20000 });
	await page.waitForTimeout(800);
	const words = ((await page.$('#moment-cannot')) && ((await page.textContent('#moment-cannot')) || '').trim()) || '';
	const offers = !!(await page.$('#moment-preview')) || !!(await page.$('#moment-make'));
	const frames = Number(await page.getAttribute('#moment-dialog', 'data-frames'));
	const picture = words ? null : await pictureOf(page, '#moment-preview');
	return { words, offers, frames, picture };
}
/** @param {any} page */
async function closeMoment(page) {
	await page.click('#moment-close');
	await page.waitForSelector('#moment-dialog', { state: 'detached', timeout: 10000 });
	await setPlaying(page, false);
	await page.waitForTimeout(500);
}

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });

	// =============== A: reading right ===============
	const page = await open(browser, 'A', {});
	const before = await kept(page);
	const v1 = await views(page);
	h.check(v1.gpu && v1.fast > 20 && v1.packed > 20, `1. the Cinematic canvas reads a picture both ways (${JSON.stringify(v1)})`);
	const e1 = await film(page, 'export');
	h.check(e1.status === 'done' && !e1.error && e1.result?.bytes > 2000, `1. the export is made (${JSON.stringify(e1)})`);
	const ref = await exportPictures(page);
	const refHolds = ref.shots.map(holds);
	h.check(ref.count === e1.frames && ref.w === 480 && ref.h === 480 && refHolds.every((p) => p.spread > 20 && p.red === 0 && p.blue > 5), `1. it holds ${ref.count} pictures of the blue ball (red would be swapped colours) (${JSON.stringify(refHolds)})`);
	const l1 = await film(page, 'live');
	h.check(l1.status === 'done' && !l1.error && l1.result?.bytes > 2000, `1. the live recording is made (${JSON.stringify(l1)})`);
	h.check((await kept(page)) === before + 2, `1. both are in the Explorer (${before} -> ${await kept(page)})`);
	const m1 = await moment(page);
	h.check(!m1.words && m1.frames > 5, `1. the moment clip opens its preview, no words (${m1.frames} pictures)`);
	await closeMoment(page);
	h.check((await gpuCopies(page)) === 0, `1. nothing was read on the gpu: the fast way as before (${await gpuCopies(page)})`);

	// ---------- 3. a scene of one colour ----------
	await oneColour(page, 0x000000);
	await page.waitForTimeout(1500);
	const v3 = await views(page);
	h.check(v3.fast <= 2 && v3.packed <= 2 && v3.colour === '0.0.0', `3. premise: the view is black all over (${JSON.stringify(v3)})`);
	const e3 = await film(page, 'export');
	h.check(e3.status === 'done' && !e3.error, `3. the export of a black scene is made (${JSON.stringify(e3)})`);
	const l3 = await film(page, 'live');
	h.check(l3.status === 'done' && !l3.error, `3. the live recording too (${JSON.stringify(l3)})`);

	// ---------- 4. the normal view ----------
	await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.cinematicState.setCinematic(false));
	await page.waitForTimeout(1500);
	const v4 = await views(page, false);
	h.check(!v4.gpu, `4. the normal view is on (${JSON.stringify(v4)})`);
	const e4 = await film(page, 'export');
	h.check(e4.status === 'done' && !e4.error && e4.result?.bytes > 500, `4. its export is made (${JSON.stringify(e4)})`);
	const l4 = await film(page, 'live');
	h.check(l4.status === 'done' && !l4.error && l4.result?.bytes > 500, `4. its live recording is made (${JSON.stringify(l4)})`);
	await page.close();

	// =============== B: the fault on from the start ===============
	const pb = await open(browser, 'B', { empty: true });
	const hadB = await kept(pb);
	const v2 = await views(pb);
	h.check(v2.gpu && v2.fast === 0 && v2.packed > 20, `2. premise: the fast copy is empty, the view is not (${JSON.stringify(v2)})`);
	const e2 = await film(pb, 'export');
	h.check(e2.status === 'done' && !e2.error && e2.result?.bytes > 2000, `2. the export is made (${JSON.stringify(e2)})`);
	h.check((await emptied(pb)) > 0 && (await gpuCopies(pb)) >= e2.frames, `2. its pictures were read on the gpu (${await emptied(pb)} empty copies, ${await gpuCopies(pb)} gpu reads)`);
	const got = await exportPictures(pb);
	h.check(got.count === ref.count && got.count === e2.frames && got.w === 480 && got.h === 480, `2. it has the reference's picture count and size (${got.count} of ${ref.count}, ${got.w} x ${got.h})`);
	['first', 'middle', 'last'].forEach((name, i) => {
		const near = apart(got.shots[i], ref.shots[i]);
		const flipped = apart(got.shots[i], ref.shots[i], true);
		const p = holds(got.shots[i]);
		h.check(near < 10 && flipped > near * 2 && p.red === 0 && p.blue > 5, `2. the ${name} picture is the reference's: same way up, same colours (apart ${near.toFixed(1)}, upside down ${flipped.toFixed(1)}, ${JSON.stringify(p)})`);
	});
	const t2 = await pictureOf(pb, 'thumb');
	h.check(!!t2 && holds(t2).spread > 20, `2. its Explorer picture holds the scene (${t2 ? JSON.stringify(holds(t2)) : 'none'})`);
	const l2 = await film(pb, 'live');
	h.check(l2.status === 'done' && !l2.error && l2.result?.bytes > 2000 && l2.frames >= 12, `2. the live recording is made (${JSON.stringify(l2)})`);
	const lp = holds((await pictureOf(pb, 'live')) || []);
	h.check(lp.spread > 20 && lp.red === 0 && lp.blue > 5, `2. and holds the blue ball (${JSON.stringify(lp)})`);
	const m2 = await moment(pb);
	const mp = holds(m2.picture || []);
	h.check(!m2.words && m2.frames > 5 && mp.spread > 20 && mp.red === 0 && mp.blue > 5, `2. the moment clip opens its preview with the picture (${m2.frames} pictures, ${JSON.stringify(mp)}${m2.words})`);
	await shot(pb, '02-moment-slow.png');
	await closeMoment(pb);
	h.check((await kept(pb)) === hadB + 2, `2. both films are in the Explorer (${hadB} -> ${await kept(pb)})`);
	// a scene of one colour is filmed as it is
	await oneColour(pb, 0x3a6ea5);
	await pb.waitForTimeout(1500);
	const v2c = await views(pb);
	const e2c = await film(pb, 'export');
	const blue = e2c.status === 'done' ? holds((await exportPictures(pb)).shots[1]) : null;
	h.check(v2c.packed <= 2 && !!blue && blue.spread <= 6 && blue.mid[2] > blue.mid[0] + 20, `2. a scene of one other colour is filmed in that colour (${v2c.colour}, ${e2c.status}, ${JSON.stringify(blue)})`);
	await oneColour(pb, 0x000000);
	await pb.waitForTimeout(1500);
	const e2d = await film(pb, 'export');
	h.check(e2d.status === 'done' && !e2d.error, `2. a black scene is made (${JSON.stringify(e2d)})`);

	// ---------- 5. the gpu copy breaks as well ----------
	await pb.evaluate(() => void (/** @type {any} */ (window).__gpuBreak = true));
	const had5 = await kept(pb);
	const e5 = await film(pb, 'export');
	h.check(e5.status === 'error' && e5.error === WORDS && !e5.result, `5. the export stops with the words (${JSON.stringify(e5)})`);
	const l5 = await film(pb, 'live');
	h.check(l5.status === 'error' && l5.error === WORDS && !l5.result, `5. the live recording stops with the words (${JSON.stringify(l5)})`);
	const m5 = await moment(pb);
	h.check(m5.words === WORDS && !m5.offers, `5. the moment clip says the words, no preview and no file (${JSON.stringify({ words: m5.words, offers: m5.offers })})`);
	await closeMoment(pb);
	h.check((await kept(pb)) === had5, `5. nothing was saved (${had5} -> ${await kept(pb)})`);
	const still = await debugOf(pb)();
	h.check(!!still && still.frames?.n > 0, '5. the view goes on drawing after the stop');
	await pb.close();

	// =============== C: both faults from the start ===============
	const pc = await open(browser, 'C', { empty: true, gpu: true });
	const hadC = await kept(pc);
	const m6 = await moment(pc);
	h.check(m6.words === WORDS && !m6.offers, `6. the moment clip says the words, no preview and no file (${JSON.stringify({ words: m6.words, offers: m6.offers })})`);
	await shot(pc, '06-moment-words.png');
	await closeMoment(pc);
	const e6 = await film(pc, 'export');
	h.check(e6.status === 'error' && e6.error === WORDS && !e6.result, `6. the export stops with the words (${JSON.stringify(e6)})`);
	const l6 = await film(pc, 'live');
	h.check(l6.status === 'error' && l6.error === WORDS && !l6.result, `6. the live recording stops with the words (${JSON.stringify(l6)})`);
	// a film shorter than the look at its first picture still never saves
	const l6b = await film(pc, 'live', { duration: 0.1 });
	h.check(l6b.status === 'error' && l6b.error === WORDS && !l6b.result, `6. a very short one too (${JSON.stringify(l6b)})`);
	await pc.waitForTimeout(800);
	h.check((await kept(pc)) === hadC, `6. nothing was saved (${hadC} -> ${await kept(pc)})`);
	// a black scene is still made: black either way, nothing can be told
	await oneColour(pc, 0x000000);
	await pc.waitForTimeout(1500);
	const e6c = await film(pc, 'export');
	h.check(e6c.status === 'done' && !e6c.error, `6. a black scene is still made (${JSON.stringify(e6c)})`);
	await pc.close();

	// =============== D: the fault on, canvases nobody has looked at ===============
	const pd = await open(browser, 'D', { empty: true });
	const showAgain = () => pd.evaluate(() => /** @type {any} */ (window).__showAgain());
	// ---------- 7. black for 8 s, then a picture ----------
	await oneColour(pd, 0x000000);
	await pd.waitForTimeout(1000);
	const m7 = await moment(pd, async () => {
		await pd.waitForTimeout(8000);
		await showAgain();
		await pd.waitForTimeout(11500); // the clip is the last 10 s: all of it after the black
	});
	const mp7 = m7.picture ? holds(m7.picture) : null;
	h.check(!m7.words && m7.frames > 5 && !!mp7 && mp7.spread > 20 && mp7.blue > 5, `7. after 8 s of black the moment clip holds the picture (${m7.frames} pictures, ${JSON.stringify(mp7)})`);
	await shot(pd, '07-moment-after-black.png');
	await closeMoment(pd);
	await freshCanvas(pd, '7 live');
	await oneColour(pd, 0x000000);
	await pd.waitForTimeout(1000);
	await pd.evaluate(() => void setTimeout(() => /** @type {any} */ (window).__showAgain(), 8500));
	const l7 = await film(pd, 'live', { duration: 11 });
	const l7a = l7.status === 'done' ? holds(/** @type {number[]} */ (await pictureOf(pd, 'live@1'))) : null;
	const l7b = l7.status === 'done' ? holds(/** @type {number[]} */ (await pictureOf(pd, 'live@10.5'))) : null;
	h.check(l7.status === 'done' && !l7.error && !!l7a && l7a.spread <= 6 && !!l7b && l7b.spread > 20 && l7b.blue > 5, `7. the live recording: black first, the picture after 8 s of black (${JSON.stringify({ l7, first: l7a, last: l7b })})`);
	await freshCanvas(pd, '7 export');
	await oneColour(pd, 0x000000);
	await pd.waitForTimeout(8000);
	const copies7 = await gpuCopies(pd);
	await pd.evaluate(() => {
		const w = /** @type {any} */ (window);
		let fresh = false; // the store still holds the film before: wait for this one's start
		let done = false;
		w.__tp.test.v1.recordingStores.recordingState.subscribe((/** @type {any} */ s) => {
			if (!s.frames) fresh = true;
			if (fresh && !done && s.frames >= 24) (done = true), w.__showAgain();
		});
	});
	const e7 = await film(pd, 'export', { duration: 2 });
	const p7 = e7.status === 'done' ? await exportPictures(pd) : null;
	const e7a = p7 ? holds(p7.shots[0]) : null;
	const e7b = p7 ? holds(p7.shots[2]) : null;
	const read7 = (await gpuCopies(pd)) - copies7;
	h.check(e7.status === 'done' && !!e7a && e7a.spread <= 6 && !!e7b && e7b.spread > 20 && e7b.blue > 5, `7. the export: black first, the picture at the end (${JSON.stringify({ status: e7.status, error: e7.error, first: e7a, last: e7b })})`);
	h.check(read7 >= e7.frames, `7. every one of its pictures was read on the gpu, the black ones too (${read7} gpu reads, ${e7.frames} pictures)`);

	// ---------- 8. a live take over Cinematic > Normal > Cinematic ----------
	await freshCanvas(pd, '8');
	await pd.evaluate(() => {
		const C = /** @type {any} */ (window).__tp.test.v1.cinematicState;
		setTimeout(() => void C.setCinematic(false), 3000);
		setTimeout(() => void C.setCinematic(true), 6000);
	});
	const l8 = await film(pd, 'live', { duration: 14 });
	const parts8 = [];
	if (l8.status === 'done') for (const t of [1.5, 4.8, 13.5]) parts8.push(holds(/** @type {number[]} */ (await pictureOf(pd, 'live@' + t))));
	const v8 = await views(pd);
	h.check(l8.status === 'done' && !l8.error && parts8.length === 3 && parts8.every((p) => p.spread > 20 && p.blue > 5), `8. a take over Cinematic > Normal > Cinematic goes on and shows the scene in all three parts (${JSON.stringify({ l8, parts8 })})`);
	h.check(v8.gpu, `8. the Cinematic view is on again at the end (${JSON.stringify(v8)})`);
	await h.finish(browser);
});
