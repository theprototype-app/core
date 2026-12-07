// moment-capture-controls (owner, 6 Dec 2026) — START / STOP capture, the idle cost, quality presets, the logo.
//
//   1. ZERO COST UNTIL START: with "Recording the last 10 s" off, Play captures nothing at all (no tap, no worker,
//      no frame), yet the Play bar carries the record button
//   2. START ... STOP: the button starts a take, the clock runs, Shift+F8 stops it and the preview opens with ALL of
//      it — 12 s, more than the last-seconds moment's 10 — and an MP4 of the whole take is written (demuxed in node)
//   3. a take is not "the last seconds": closing it unmade asks once more, then it is gone
//   4. THE LIMITS: a take stops itself at its time limit and at its memory limit, and says why
//   5. leaving Play under a running take stops it and keeps it for the preview
//   6. QUALITY: Small / Standard / High change the file's size, rate (read from the MP4's own header) and, on a scene
//      busier than every bitrate target, its bytes; never above the capture (and the
//      dialog says so); the choice is remembered on the device and the NEXT capture is made at it
//   7. THE LOGO: [Small logo] [Big label] [Remove logo] in that order, Small the default, Remove a red button with
//      one advice line; the mark is IN the file bottom-right (decoded pixels), the label wider, none when removed;
//      remembered on the device
//   8. the last-seconds buffer still works beside it (F8), and a take started over it gives way and comes back
//   9. a browser with no WebCodecs (iOS before 16.4): MP4 is greyed out and the dialog SAYS why; a GIF is still made
//  10. where IndexedDB refuses a Blob (WebKit ephemeral = Safari Private Browsing) the file is still kept in the Explorer
// Counterfactual (base v1.93.0): no record button, no `startTake` — sections 1-2 are red there.
// Evidence: MOMENT_SHOTS=<dir> writes screenshots and the files there.
const h = require('./helpers.cjs');
const fs = require('fs');
const path = require('path');
const { Input, BufferSource, ALL_FORMATS } = require('mediabunny');

const { check } = h;
const SHOTS = process.env.MOMENT_SHOTS || '';
/** @param {any} page @param {string} name */
async function shot(page, name) {
	if (!SHOTS) return;
	fs.mkdirSync(SHOTS, { recursive: true });
	await page.screenshot({ path: path.join(SHOTS, name) });
}
/** @param {string} name @param {Uint8Array} bytes */
function keep(name, bytes) {
	if (!SHOTS) return;
	fs.mkdirSync(SHOTS, { recursive: true });
	fs.writeFileSync(path.join(SHOTS, name), bytes);
}
/** @param {any} page @param {string} hook @param {string} name */
const storeOf = (page, hook, name) =>
	page.evaluate(
		({ hook, name }) => {
			const S = /** @type {any} */ (window).__tp.test.v1;
			const st = hook ? S[hook]?.[name] : S[name];
			if (!st) return undefined;
			let v;
			st.subscribe((/** @type {any} */ x) => (v = x))();
			return v;
		},
		{ hook, name }
	);
/** @param {any} page */
const bufferState = (page) =>
	page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.momentBuffer?.state() ?? null);
/** @param {any} page @param {boolean} v */
const setPlaying = (page, v) =>
	page.evaluate((v) => /** @type {any} */ (window).__tp.test.v1.isLocked.set(v ? true : false), v);
/** @param {any} page */
const dialog = (page) =>
	page.evaluate(() => {
		const d = /** @type {any} */ (document.querySelector('#moment-dialog'));
		return d
			? {
					take: d.dataset.take,
					total: Number(d.dataset.total),
					start: Number(d.dataset.start),
					end: Number(d.dataset.end),
					frames: Number(d.dataset.frames),
					capture: d.dataset.capture,
					phase: d.dataset.phase
				}
			: null;
	});
/** @param {any} page */
const resultFile = (page) =>
	page.evaluate(async () => {
		const el = /** @type {any} */ (document.querySelector('#moment-image, #moment-video'));
		const card = /** @type {any} */ (document.querySelector('#moment-result'));
		if (!el || !card) return null;
		const buf = new Uint8Array(await (await fetch(el.src)).arrayBuffer());
		let b = '';
		for (let i = 0; i < buf.length; i += 0x8000)
			b += String.fromCharCode(...buf.subarray(i, i + 0x8000));
		const d = card.dataset;
		return {
			mime: d.mime,
			frames: Number(d.frames),
			fps: Number(d.fps),
			ms: Number(d.durationMs),
			width: Number(d.width),
			height: Number(d.height),
			quality: d.quality,
			logo: d.logo,
			logoLabel: d.logoLabel,
			bitrate: Number(d.bitrate),
			bytes: buf.length,
			b64: btoa(b)
		};
	});
/** @param {any} page @param {'gif'|'mp4'} format */
async function make(page, format) {
	await page.locator(`#moment-format [data-value="${format}"]`).first().click();
	await page.click('#moment-make');
	await page.waitForSelector('#moment-result, #moment-error', { timeout: 180000 });
	const err = await page.$('#moment-error');
	if (err) return { error: await err.textContent() };
	return resultFile(page);
}
/** back from a result to the trim @param {any} page */
async function again(page) {
	await page.click('#moment-again');
	await page.waitForSelector('#moment-make');
}
/** @param {any} page @param {string} id @param {number} v */
async function setRange(page, id, v) {
	await page.locator('#' + id).fill(String(v));
	await page.waitForTimeout(100);
}
/** the video track of an MP4 @param {string} b64 */
async function demux(b64) {
	const bytes = new Uint8Array(Buffer.from(b64, 'base64'));
	const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
	const vt = await input.getPrimaryVideoTrack();
	const stats = vt ? await vt.computePacketStats() : null;
	return {
		packets: stats?.packetCount ?? 0,
		seconds: await input.computeDuration(),
		width: vt?.displayWidth ?? 0,
		height: vt?.displayHeight ?? 0,
		fps: Math.round(stats?.averagePacketRate ?? 0),
		bitrate: stats?.averageBitrate ?? 0
	};
}
/**
 * A BUSY scene for the quality rows: the scene's background becomes a gradient under fresh noise (+-32 of 255) every
 * 16 ms: motion and texture above every preset's bitrate target, so each file sits AT its target and the presets'
 * sizes follow their targets (the box-and-sphere scene sits under every target and gives near-equal files: encoder
 * noise). Full-amplitude noise is no good either: the encoder cannot get down to any target and overshoots them all
 * (measured 670k / 1.25M / 1.65M bit/s for 250k / 500k / 1M on Chromium). +-32 measured 277k / 580k / 1.07M
 * (Chromium) and 259k / 537k / 1.11M (WebKit).
 * Re-asserted each tick, because the environment may set the background. `on` false puts the old one back.
 * @param {any} page @param {boolean} on
 */
const busy = (page, on) =>
	page.evaluate((on) => {
		const w = /** @type {any} */ (window);
		const S = w.__tp.test.v1;
		/** @type {any} */ let g;
		S.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
		let scene = g;
		while (scene.parent) scene = scene.parent;
		const B = (w.__mccBusy ??= {});
		if (!on) {
			clearInterval(B.timer);
			if (B.tex) scene.background = B.prev ?? null;
			B.tex?.dispose();
			B.tex = null;
			return true;
		}
		const c = document.createElement('canvas');
		c.width = 320;
		c.height = 200;
		const AMP = 32;
		const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
		const img = ctx.createImageData(c.width, c.height);
		B.prev = scene.background;
		B.tex = new S.THREE.CanvasTexture(c);
		const paint = () => {
			const d = img.data;
			for (let i = 0; i < d.length; i += 4) {
				const x = (i / 4) % c.width;
				const base = 64 + (128 * x) / c.width;
				d[i] = (base + (Math.random() * 2 - 1) * AMP) | 0;
				d[i + 1] = (base + (Math.random() * 2 - 1) * AMP) | 0;
				d[i + 2] = (192 - base / 2 + (Math.random() * 2 - 1) * AMP) | 0;
				d[i + 3] = 255;
			}
			ctx.putImageData(img, 0, 0);
			B.tex.needsUpdate = true;
			if (scene.background !== B.tex) scene.background = B.tex;
		};
		paint();
		B.timer = setInterval(paint, 16);
		return true;
	}, on);
/** start a take with the Play bar button and let it run @param {any} page @param {number} ms */
async function take(page, ms) {
	await page.click('#moment-share-record');
	await page.waitForFunction(
		() => /** @type {any} */ (window).__tp.test.v1.momentBuffer.state().taking === true,
		null,
		{ timeout: 10000 }
	);
	await page.waitForTimeout(ms);
}
/** stop the running take (Shift+F8) and wait for its preview @param {any} page */
async function stop(page) {
	await page.keyboard.press('Shift+F8');
	await page.waitForSelector('#moment-make', { timeout: 15000 });
}
/** close a take's preview that no file was made from: the second press discards @param {any} page */
async function discard(page) {
	await page.click('#moment-close');
	await page.waitForTimeout(150);
	if (await page.$('#moment-dialog')) await page.click('#moment-close');
	await page.waitForFunction(() => !document.querySelector('#moment-dialog'), null, {
		timeout: 10000
	});
}
/** frame 0 of a GIF, kept on the page under `key` @param {any} page @param {string} b64 @param {string} key */
const gifFrame = (page, b64, key) =>
	page.evaluate(
		async ({ b64, key }) => {
			const bin = atob(b64);
			const u = new Uint8Array(bin.length);
			for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
			const d = new /** @type {any} */ (window).ImageDecoder({ data: u, type: 'image/gif' });
			await d.tracks.ready;
			const { image } = await d.decode({ frameIndex: 0 });
			const c = document.createElement('canvas');
			c.width = image.displayWidth;
			c.height = image.displayHeight;
			const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
			ctx.drawImage(image, 0, 0);
			image.close();
			/** @type {any} */ ((window).__mcc ??= {})[key] = ctx.getImageData(0, 0, c.width, c.height);
			return { w: c.width, h: c.height, count: d.tracks.selectedTrack.frameCount };
		},
		{ b64, key }
	);
/** mean absolute difference of two kept frames inside a box given in fractions of the frame @param {any} page */
const diffIn = (
	page,
	/** @type {string} */ a,
	/** @type {string} */ b,
	/** @type {number[]} */ box
) =>
	page.evaluate(
		({ a, b, box }) => {
			const A = /** @type {any} */ (window).__mcc[a];
			const B = /** @type {any} */ (window).__mcc[b];
			if (!A || !B || A.width !== B.width || A.height !== B.height) return -1;
			const [x0, y0, x1, y1] = [
				Math.floor(box[0] * A.width),
				Math.floor(box[1] * A.height),
				Math.ceil(box[2] * A.width),
				Math.ceil(box[3] * A.height)
			];
			let sum = 0;
			let n = 0;
			for (let y = y0; y < y1; y++)
				for (let x = x0; x < x1; x++) {
					const i = (y * A.width + x) * 4;
					sum +=
						Math.abs(A.data[i] - B.data[i]) +
						Math.abs(A.data[i + 1] - B.data[i + 1]) +
						Math.abs(A.data[i + 2] - B.data[i + 2]);
					n += 3;
				}
			return n ? sum / n : -1;
		},
		{ a, b, box }
	);

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	// the always-on buffer OFF on this device: the state the owner asked a zero cost for
	const A = await h.setupPage(browser, 'A', {
		context: { viewport: { width: 1280, height: 800 }, acceptDownloads: true },
		storage: { 'moment:record': '0' }
	});
	const { page } = A;
	await page.evaluate(async () => {
		const S = /** @type {any} */ (window).__tp.test.v1;
		S.commandsHandler.sceneCommand('/create box');
		S.commandsHandler.sceneCommand('/create sphere');
		await new Promise((r) => setTimeout(r, 300));
	});

	// ---------- 1. zero cost until Start ----------
	await setPlaying(page, true);
	await page.waitForFunction(
		() => !!(/** @type {any} */ (window).__tp.test.v1.momentBuffer),
		null,
		{ timeout: 30000 }
	);
	await page.waitForTimeout(4000);
	const idle = await bufferState(page);
	console.log(
		'TAKE-IDLE ' +
			JSON.stringify({
				armed: idle.armed,
				tap: idle.tap,
				worker: idle.worker,
				frames: idle.frames,
				reason: idle.reason,
				canTake: idle.canTake,
				samples: idle.cost.samples
			})
	);
	check(
		idle.reason === 'setting' && !idle.armed && idle.tap === false,
		`with the buffer off nothing taps the frames in Play (reason ${idle.reason}, armed ${idle.armed})`
	);
	check(
		idle.frames === 0 && idle.bytes === 0 && idle.worker === false && idle.cost.samples === 0,
		`no frame, no byte, no encoder worker, not one frame metered (${idle.frames} frames, worker ${idle.worker}, ${idle.cost.samples} samples)`
	);
	check(
		idle.canTake === true && !!(await page.$('#play-banner #moment-share-record')),
		'yet the Play bar carries the record button'
	);
	check(!(await page.$('#moment-share')), 'and no Share-the-last-10-s button (that buffer is off)');
	const recLabel = (await page.getAttribute('#moment-share-record', 'aria-label')) || '';
	check(
		/Record a clip/.test(recLabel) && /60 s/.test(recLabel) && /Shift\+F8/.test(recLabel),
		`the button says what it does, the limit and the key (${recLabel})`
	);
	await shot(page, '01-idle.png');

	// ---------- 2. Start ... Stop ----------
	await take(page, 12600);
	const run = await bufferState(page);
	check(
		run.taking && run.armed && run.frames > 12 * 12,
		`the take records every frame since Start (${run.frames} frames over ${run.span.toFixed(1)} s)`
	);
	check(run.span > 11.5, `past the last-seconds buffer's 10 s (${run.span.toFixed(2)} s kept)`);
	const clock = (await page.textContent('#moment-share-record-time').catch(() => '')) || '';
	check(/^0:1[2-4]$/.test(clock.trim()), `the button shows the take's clock (${clock})`);
	check(
		(await page.getAttribute('#moment-share-record', 'aria-pressed')) === 'true' &&
			/Stop recording/.test((await page.getAttribute('#moment-share-record', 'aria-label')) || ''),
		'and reads as Stop while it runs'
	);
	await page.keyboard.press('F8');
	await page.waitForTimeout(300);
	check(
		!(await page.$('#moment-dialog')) && (await bufferState(page)).taking,
		'F8 (the last seconds) does nothing while a take runs'
	);
	await shot(page, '02-taking.png');
	await stop(page);
	const d2 = await dialog(page);
	console.log('TAKE-DIALOG ' + JSON.stringify(d2));
	check(
		d2?.take === '1' && d2.total > 12 && d2.total < 15,
		`Shift+F8 stops it and the preview has ALL of it (${d2?.total} s, a take)`
	);
	check(
		Math.abs(d2.end - d2.start - d2.total) < 0.011,
		`the trim starts as the whole take, not 10 s of it (${d2.start}-${d2.end})`
	);
	check((await storeOf(page, '', 'isLocked')) === true, 'Play goes on underneath');
	const st2 = await bufferState(page);
	check(!st2.taking && !st2.armed, 'and nothing is captured while the preview is open');
	const mp4 = await make(page, 'mp4');
	check(
		!!mp4 && !mp4.error && mp4.mime === 'video/mp4',
		`the MP4 of the whole take is made (${mp4?.error || mp4?.mime})`
	);
	if (mp4?.b64) {
		keep('take.mp4', new Uint8Array(Buffer.from(mp4.b64, 'base64')));
		const v = await demux(mp4.b64);
		check(
			Math.abs(v.seconds - d2.total) < 0.15 && v.seconds > 12,
			`it lasts the take's ${d2.total} s (demuxed ${v.seconds.toFixed(2)} s, ${v.packets} frames)`
		);
		check(
			Math.abs(v.packets - d2.total * 15) <= 1,
			`at 15 fps (${v.packets} frames = ${d2.total} s × 15)`
		);
	}
	await shot(page, '03-take-result.png');
	// a made take closes at once
	await page.click('#moment-again');
	await page.waitForSelector('#moment-make');
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !document.querySelector('#moment-dialog'), null, {
		timeout: 10000
	});
	check(true, 'a take a file was made from closes with one press');

	// ---------- 3. an unmade take asks before it is gone ----------
	await take(page, 3500);
	await stop(page);
	await page.keyboard.press('Escape');
	await page.waitForTimeout(300);
	const warn = (await page.textContent('#moment-note').catch(() => '')) || '';
	check(
		!!(await page.$('#moment-dialog')) && /not saved/.test(warn),
		`the first Escape keeps the preview and says the recording is not saved (${warn.trim()})`
	);
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !document.querySelector('#moment-dialog'), null, {
		timeout: 10000
	});
	await page.waitForTimeout(700);
	const gone = await bufferState(page);
	check(
		gone.frames === 0 && !gone.armed && !gone.taking && gone.canTake,
		`the second discards it: nothing kept, nothing capturing, Start is offered again (${gone.frames} frames)`
	);
	check((await storeOf(page, '', 'isLocked')) === true, 'and Play still goes on');

	// ---------- 4. the limits ----------
	await page.evaluate(() =>
		/** @type {any} */ (window).__tp.test.v1.momentBuffer.setTakeLimits({ seconds: 4 })
	);
	const t4 = Date.now();
	await page.click('#moment-share-record');
	await page.waitForSelector('#moment-make', { timeout: 15000 });
	const el4 = (Date.now() - t4) / 1000;
	const d4 = await dialog(page);
	const note4 = (await page.textContent('#moment-take-note').catch(() => '')) || '';
	check(
		el4 > 3.5 && el4 < 6.5 && d4.total <= 4.01 && d4.total > 3.3,
		`a take stops ITSELF at its time limit (4 s here: stopped after ${el4.toFixed(1)} s with ${d4.total} s)`
	);
	check(/Stopped at 4 s/.test(note4), `and says why (${note4.trim()})`);
	await discard(page);
	await page.evaluate(() =>
		/** @type {any} */ (window).__tp.test.v1.momentBuffer.setTakeLimits({
			seconds: 60,
			bytes: 300000
		})
	);
	await page.click('#moment-share-record');
	await page.waitForSelector('#moment-make', { timeout: 20000 });
	const st4 = await bufferState(page);
	const note4b = (await page.textContent('#moment-take-note').catch(() => '')) || '';
	check(
		st4.takeEnd.why === 'size' && /memory limit/.test(note4b),
		`and at its memory limit (300 KB here: ${st4.takeEnd.why}, "${note4b.trim()}")`
	);
	await discard(page);
	await page.evaluate(() =>
		/** @type {any} */ (window).__tp.test.v1.momentBuffer.setTakeLimits({
			seconds: 60,
			bytes: 160 * 1024 * 1024
		})
	);

	// ---------- 5. leaving Play under a take ----------
	await take(page, 3600);
	await setPlaying(page, false);
	await page.waitForSelector('#moment-make', { timeout: 15000 });
	const d5 = await dialog(page);
	const note5 = (await page.textContent('#moment-take-note').catch(() => '')) || '';
	check(
		d5?.take === '1' && d5.total > 3 && /Play ended/.test(note5),
		`leaving Play stops the take and keeps it for the preview (${d5?.total} s, "${note5.trim()}")`
	);
	await discard(page);
	await page.waitForTimeout(600);
	const out5 = await bufferState(page);
	check(
		out5.frames === 0 && !out5.armed && !(await page.$('#moment-share-record')),
		'once it is closed nothing is kept and the button is gone with Play'
	);

	// ---------- 6. quality presets ----------
	await setPlaying(page, true);
	await page.waitForSelector('#moment-share-record', { timeout: 15000 });
	// a scene busier than every preset's bitrate target, so the sizes below are the presets' and not the encoder's
	await busy(page, true);
	await take(page, 4200);
	await stop(page);
	const d6 = await dialog(page);
	check(d6.capture === '640x400@15', `Standard captures what 1.93 did (${d6.capture})`);
	const qLabels = await page.$$eval('#moment-quality [data-value]', (els) =>
		els.map((e) => (e.textContent || '').trim())
	);
	check(
		qLabels.join('|') === 'Small|Standard|High',
		`the preview offers Small / Standard / High (${qLabels.join('|')})`
	);
	await setRange(page, 'moment-trim-end', 3);
	await setRange(page, 'moment-trim-start', 0);
	/** @type {Record<string, any>} */
	const files = {};
	await page.locator('#moment-format [data-value="mp4"]').first().click();
	for (const q of ['small', 'standard', 'high']) {
		await page.locator(`#moment-quality [data-value="${q}"]`).first().click();
		await page.waitForTimeout(150);
		const line = ((await page.textContent('#moment-quality-line')) || '')
			.replace(/\s+/g, ' ')
			.trim();
		const limited = await page.getAttribute('#moment-quality-line', 'data-limited');
		const f = await make(page, 'mp4');
		files[q] = { ...f, line, limited, v: f?.b64 ? await demux(f.b64) : null };
		console.log(
			`TAKE-QUALITY ${q} ${f?.width}x${f?.height} ${f?.fps} fps ${f?.frames} frames ${f?.bitrate} bit/s ${f?.bytes} B · "${line}"`
		);
		await again(page);
	}
	check(
		files.small.width === 480 && files.small.fps === 10 && files.small.v?.packets === 30,
		`Small: 480 px, 10 fps (${files.small.width} px, ${files.small.fps} fps, ${files.small.v?.packets} frames in 3 s)`
	);
	check(
		files.standard.width === 640 && files.standard.fps === 15 && files.standard.v?.packets === 45,
		`Standard: 640 px, 15 fps (${files.standard.width} px, ${files.standard.fps} fps, ${files.standard.v?.packets} frames)`
	);
	check(
		files.high.width === 640 &&
			files.high.fps === 15 &&
			files.high.limited === '1' &&
			/captured smaller/.test(files.high.line),
		`High on a Standard capture is never above the capture, and the preview says so (${files.high.width} px, "${files.high.line}")`
	);
	check(
		files.small.limited === '0' && files.standard.limited === '0',
		'Small and Standard are within it'
	);
	check(
		files.small.bitrate === 250000 &&
			files.standard.bitrate === 500000 &&
			files.high.bitrate === 1000000,
		`the bitrate steps: ${files.small.bitrate} < ${files.standard.bitrate} < ${files.high.bitrate} bit/s asked of the encoder`
	);
	// the file's OWN header (the MP4's video track, demuxed in node): size and frame rate are the preset's
	/** @param {any} v */ const hdr = (v) => `${v?.width}x${v?.height}@${v?.fps}`;
	check(
		hdr(files.small.v) === '480x300@10' &&
			hdr(files.standard.v) === '640x400@15' &&
			hdr(files.high.v) === '640x400@15',
		`the file headers say so: Small ${hdr(files.small.v)}, Standard ${hdr(files.standard.v)}, High ${hdr(files.high.v)} (High kept to the capture)`
	);
	console.log(
		'TAKE-BUSY ' +
			['small', 'standard', 'high']
				.map((q) => `${q} ${files[q].bytes} B = ${Math.round((files[q].bytes * 8) / 3)} bit/s (track ${Math.round(files[q].v?.bitrate ?? 0)})`)
				.join(' · ')
	);
	/** the file's own bit rate over its 3 s @param {any} f */
	const rate = (f) => (f.bytes * 8) / 3;
	// "fills its own target": judged against the encoder's own target with a stated margin of 20 %. The noise
	// background is repainted by a 16 ms timer, so a loaded host paints fewer fresh frames and the encoder gets
	// less to spend: High measured 1086k idle and 873-931k loaded (a 0.9 line, 900k, flaked). An encoder that
	// under-delivers a target by more than a fifth fails here, and the ordering rows below (High > 1.5x Standard, Small < 0.75x Standard) still fail a preset that does not scale.
	const FILL = 0.8;
	check(
		rate(files.small) >= FILL * files.small.bitrate &&
			rate(files.standard) >= FILL * files.standard.bitrate &&
			rate(files.high) >= FILL * files.high.bitrate,
		`(the scene is busier than every target: each file fills its own, ${['small', 'standard', 'high'].map((q) => `${Math.round(rate(files[q]) / 1000)}k of ${files[q].bitrate / 1000}k`).join(' · ')} bit/s)`
	);
	check(
		files.high.bytes > 1.5 * files.standard.bytes && files.small.bytes < 0.75 * files.standard.bytes,
		`and the files follow their targets on a busy scene: Small ${files.small.bytes} < Standard ${files.standard.bytes} < High ${files.high.bytes} bytes for the same 3 s (targets 1 : 2 : 4)`
	);
	const savedQ = await page.evaluate(() => localStorage.getItem('moment:quality'));
	check(savedQ === 'high', `the choice is remembered on this device (${savedQ})`);
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !document.querySelector('#moment-dialog'), null, {
		timeout: 10000
	});
	// the NEXT capture is made at High
	await take(page, 4200);
	const hi = await bufferState(page);
	await stop(page);
	const d6b = await dialog(page);
	check(
		hi.plan.side === 960 && hi.plan.fps === 30 && d6b.capture === '960x600@30',
		`the next take is captured at High (${d6b.capture})`
	);
	check(hi.frames > 3.5 * 22, `at its rate (${hi.frames} frames in ${hi.span.toFixed(1)} s)`);
	await setRange(page, 'moment-trim-end', 3);
	await setRange(page, 'moment-trim-start', 0);
	const hiFile = await make(page, 'mp4');
	const hv = hiFile?.b64 ? await demux(hiFile.b64) : null;
	if (hiFile?.b64) keep('take-high.mp4', new Uint8Array(Buffer.from(hiFile.b64, 'base64')));
	check(
		hiFile?.width === 960 && hiFile?.fps === 30 && hv?.packets === 90 && hv?.width === 960,
		`and its MP4 is 960 px at 30 fps (${hiFile?.width} px, ${hiFile?.fps} fps, ${hv?.packets} frames in 3 s, track ${hv?.width} px)`
	);
	check(
		(hiFile?.bytes ?? 0) > files.high.bytes && hiFile?.bitrate === 3456000,
		`bigger than the limited one (${hiFile?.bytes} > ${files.high.bytes} bytes, ${hiFile?.bitrate} bit/s asked)`
	);
	// the logo rows compare decoded pixels of one plain take: the noise goes, and a fresh High take of the plain scene
	await busy(page, false);
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !document.querySelector('#moment-dialog'), null, {
		timeout: 10000
	});
	await take(page, 4200);
	await stop(page);
	await setRange(page, 'moment-trim-end', 3);
	await setRange(page, 'moment-trim-start', 0);

	// ---------- 7. the logo ----------
	const logoIds = await page.$$eval('#moment-logo button', (els) => els.map((e) => e.id));
	check(
		logoIds.join(',') === 'moment-logo-small,moment-logo-big,moment-logo-off',
		`the logo buttons in the owner's order (${logoIds.join(',')})`
	);
	const logoTexts = await page.$$eval('#moment-logo button', (els) =>
		els.map((e) => (e.textContent || '').trim())
	);
	check(
		logoTexts.join('|') === 'Small logo|Big label|Remove logo',
		`named ${logoTexts.join(' | ')}`
	);
	check(
		(await page.getAttribute('#moment-logo', 'data-value')) === 'small' &&
			(await page.getAttribute('#moment-logo-small', 'aria-pressed')) === 'true',
		'Small logo is the default'
	);
	const offClass = (await page.getAttribute('#moment-logo-off', 'class')) || '';
	const offColor = await page.$eval(
		'#moment-logo-off',
		(e) =>
			getComputedStyle(e).backgroundColor +
			' / ' +
			getComputedStyle(e).color +
			' / ' +
			getComputedStyle(e).borderColor
	);
	check(
		/btn-danger/.test(offClass),
		`Remove logo is the red (danger) button (${offClass.replace(/\s+/g, ' ')} · ${offColor})`
	);
	const advice = ((await page.textContent('#moment-logo-advice')) || '').trim();
	check(
		advice.length > 20 && advice.length < 70 && /where it was made/.test(advice),
		`with one short advice line (${advice})`
	);
	/** @type {Record<string, any>} */
	const logos = {};
	for (const mode of ['small', 'off', 'big']) {
		await page.click('#moment-logo-' + mode);
		const f = await make(page, 'gif');
		logos[mode] = f;
		if (f?.b64) {
			keep(`logo-${mode}.gif`, new Uint8Array(Buffer.from(f.b64, 'base64')));
			logos[mode].frame = await gifFrame(page, f.b64, mode);
		}
		await shot(page, `07-logo-${mode}.png`);
		await again(page);
	}
	check(
		logos.small?.logo === 'small' && logos.off?.logo === 'off' && logos.big?.logo === 'big',
		'three GIFs of the same 3 s: small, removed, big'
	);
	check(
		logos.small?.width === 720 && logos.small?.fps === 20 && logos.small?.frame?.count === 60,
		`(High as a GIF: 720 px, 20 fps — ${logos.small?.width} px, ${logos.small?.fps} fps, ${logos.small?.frame?.count} frames)`
	);
	// the pill sits in the last ~8 % of the width and ~12 % of the height; the label to its left
	const corner = [0.925, 0.86, 0.985, 0.975];
	const labelBox = [0.72, 0.86, 0.9, 0.975];
	const rest = [0, 0, 0.6, 0.8];
	const dCorner = await diffIn(page, 'small', 'off', corner);
	const dRest = await diffIn(page, 'small', 'off', rest);
	const dLabel = await diffIn(page, 'big', 'small', labelBox);
	const dLabelSmall = await diffIn(page, 'small', 'off', labelBox);
	const dBigRest = await diffIn(page, 'big', 'off', rest);
	console.log(
		`TAKE-LOGO corner small-vs-off ${dCorner.toFixed(1)} · rest ${dRest.toFixed(2)} · label big-vs-small ${dLabel.toFixed(1)} · label small-vs-off ${dLabelSmall.toFixed(2)} · rest big-vs-off ${dBigRest.toFixed(2)}`
	);
	check(
		dCorner > 15,
		`Small logo: the mark is IN the file, bottom-right (the corner differs from the logo-less file by ${dCorner.toFixed(1)} of 255)`
	);
	check(
		dRest >= 0 && dRest < 4 && dBigRest < 4,
		`and nowhere else (the rest of the picture differs by ${dRest.toFixed(2)} / ${dBigRest.toFixed(2)})`
	);
	check(
		dLabel > 10 && dLabelSmall < 4,
		`Big label: the words stand left of the mark, where Small has nothing (${dLabel.toFixed(1)} vs ${dLabelSmall.toFixed(2)})`
	);
	check(
		(await page.evaluate(() => localStorage.getItem('moment:logo'))) === 'big',
		'the logo choice is remembered on this device'
	);
	// Big label's words: the scene's own share link name when it has one, theprototype.app when it has none
	check(
		(await page.getAttribute('#moment-logo-big', 'data-label')) === 'theprototype.app' &&
			logos.big?.logoLabel === 'theprototype.app' &&
			logos.small?.logoLabel === '',
		`a scene with no share link: Big label writes theprototype.app (button ${await page.getAttribute('#moment-logo-big', 'data-label')} · file ${logos.big?.logoLabel})`
	);
	// every request the page makes from here to the made file (the dev resource-timing buffer is full, so listen)
	/** @type {string[]} */
	const requested = [];
	const onRequest = (/** @type {any} */ r) => requested.push(r.url());
	page.on('request', onRequest);
	await page.evaluate(() =>
		/** @type {any} */ (window).__tp.test.v1.exportStores.publishedLink.set({
			id: 'e2e',
			title: 'Kart Cup',
			playUrl: location.origin + '/?s=e2e&play=1',
			pageUrl: ''
		})
	);
	await page.waitForFunction(
		() => document.querySelector('#moment-logo-big')?.getAttribute('data-label') === 'Kart Cup',
		null,
		{ timeout: 10000 }
	);
	await page.click('#moment-logo-big');
	const named = await make(page, 'gif');
	if (named?.b64) {
		keep('logo-big-named.gif', new Uint8Array(Buffer.from(named.b64, 'base64')));
		await gifFrame(page, named.b64, 'named');
	}
	await shot(page, '07-logo-big-named.png');
	page.off('request', onRequest);
	// 'Kart Cup' is half as long as theprototype.app: where the longer pill began (its mark and first letters) is bare again
	const oldLeft = [0.7, 0.86, 0.76, 0.975];
	const nameBox = [0.84, 0.86, 0.91, 0.975];
	const dNamedLeft = await diffIn(page, 'named', 'small', oldLeft);
	const dOldLeft = await diffIn(page, 'big', 'small', oldLeft);
	const dNamedName = await diffIn(page, 'named', 'small', nameBox);
	const dNamedRest = await diffIn(page, 'named', 'off', rest);
	console.log(
		`TAKE-LOGO-NAME left named-vs-small ${dNamedLeft.toFixed(2)} · left big-vs-small ${dOldLeft.toFixed(1)} · name named-vs-small ${dNamedName.toFixed(1)} · rest ${dNamedRest.toFixed(2)} · requests ${requested.length}`
	);
	check(
		named?.logo === 'big' && named?.logoLabel === 'Kart Cup',
		`a scene with a share link: Big label writes its name (file says ${named?.logoLabel})`
	);
	check(
		dNamedName > 10 && dNamedLeft < 4 && dOldLeft > 10 && dNamedRest < 4,
		`the name is IN the file beside the mark, and the pill is only as wide as the name (${dNamedName.toFixed(1)} beside the mark; ${dNamedLeft.toFixed(2)} where theprototype.app began, ${dOldLeft.toFixed(1)} there before)`
	);
	// allowed: the made file's own blob (the test reads it back) and lazy chunks of this app; nothing else, nothing about the link
	const asked = requested.filter((n) => !/^(blob|data):/.test(n) && (new URL(n).origin !== new URL(page.url()).origin || /kart|play=1|[?&]s=/i.test(n)));
	check(asked.length === 0, `making the file asked no server for the name (${requested.length} requests, ${asked.length} off this app or about the link: ${asked.slice(0, 3).join(' ')})`);
	await again(page);
	// published-link-scene: the link belongs to the scene it was published from. Open ANOTHER scene through the
	// ordinary load path (no one clears the link by hand): the Big label is theprototype.app again, never 'Kart Cup'.
	// Counterfactual (lane/moment-capture-controls fcf84f36e): the label stays 'Kart Cup' and these rows are red.
	await page.evaluate(async () => {
		const w = /** @type {any} */ (window).__tp.test.v1;
		await w.sessions.applySession(w.sessions.emptySessionPayload('Another scene'), { backup: false, workspace: false, quiet: true });
	});
	const afterOpen = await page
		.waitForFunction(
			() => document.querySelector('#moment-logo-big')?.getAttribute('data-label') === 'theprototype.app',
			null,
			{ timeout: 10000 }
		)
		.then(() => true, () => false);
	const linkAfterOpen = await page.evaluate(() => {
		let v;
		/** @type {any} */ (window).__tp.test.v1.exportStores.publishedLink.subscribe((/** @type {any} */ x) => (v = x))();
		return v;
	});
	const labelAfterOpen = await page.getAttribute('#moment-logo-big', 'data-label');
	check(
		afterOpen && labelAfterOpen === 'theprototype.app' && linkAfterOpen === null,
		`another scene opened: Big label is theprototype.app, not the previous scene's link (label ${labelAfterOpen} · link ${linkAfterOpen ? linkAfterOpen.title : 'none'})`
	);
	await page.click('#moment-logo-big');
	const other = await make(page, 'gif');
	check(
		other?.logo === 'big' && other?.logoLabel === 'theprototype.app',
		`the file made in the other scene writes theprototype.app (file says ${other?.logoLabel})`
	);
	await again(page);
	await page.click('#moment-logo-off');
	check(
		((await page.textContent('#moment-logo-off')) || '').trim() === 'Logo removed' &&
			(await page.getAttribute('#moment-logo-off', 'aria-pressed')) === 'true',
		'Remove logo shows as chosen once pressed'
	);
	await page.click('#moment-logo-small');
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !document.querySelector('#moment-dialog'), null, {
		timeout: 10000
	});

	// ---------- 8. the last-seconds buffer beside it ----------
	await page.evaluate(() =>
		/** @type {any} */ (window).__tp.test.v1.momentStores.momentQuality.set('standard')
	);
	await page.evaluate(() =>
		/** @type {any} */ (window).__tp.test.v1.momentStores.momentRecording.set(true)
	);
	await page.waitForFunction(
		() => /** @type {any} */ (window).__tp.test.v1.momentBuffer.state().armed === true,
		null,
		{ timeout: 10000 }
	);
	await page.waitForTimeout(4000);
	const roll = await bufferState(page);
	check(
		roll.armed &&
			!roll.taking &&
			roll.frames > 30 &&
			!!(await page.$('#moment-share')) &&
			!!(await page.$('#moment-share-record')),
		`with the setting on the last seconds are kept as before, both buttons on the bar (${roll.frames} frames)`
	);
	await page.keyboard.press('F8');
	await page.waitForSelector('#moment-make', { timeout: 15000 });
	const d8 = await dialog(page);
	const len8 = ((await page.textContent('#moment-length')) || '').replace(/\s+/g, ' ').trim();
	check(
		d8.take === '0' && /of the last/.test(len8) && /3 to 10 s/.test(len8),
		`F8 opens the last seconds, trimmed 3 to 10 s (${len8})`
	);
	await page.keyboard.press('Escape');
	await page.waitForFunction(() => !document.querySelector('#moment-dialog'), null, {
		timeout: 10000
	});
	await page.waitForTimeout(600);
	const back = await bufferState(page);
	check(
		back.armed && back.frames > 30,
		`one Escape closes it and the moment goes back to the buffer (${back.frames} frames)`
	);
	await take(page, 3500);
	const over = await bufferState(page);
	check(
		over.taking && over.span < 4.2 && !(await page.$('#moment-share')),
		`a take started over it begins from nothing (${over.span.toFixed(1)} s kept) and the last-seconds button stands down`
	);
	await stop(page);
	check((await dialog(page))?.take === '1', 'Stop opens the take');
	await discard(page);
	await page.waitForTimeout(1500);
	const after = await bufferState(page);
	check(
		after.armed && !after.taking && after.frames > 5 && !!(await page.$('#moment-share')),
		`and the last-seconds buffer records again afterwards (${after.frames} frames)`
	);

	// ---------- 9. a browser with no frame-by-frame video encoder (iOS before 16.4: no WebCodecs) ----------
	// moment-webkit: the MP4 choice is greyed out AND says why on screen; a GIF is still made
	const O = await h.setupPage(browser, 'old', {
		context: { viewport: { width: 1280, height: 800 } },
		storage: { 'moment:record': '0' },
		init: () => {
			delete (/** @type {any} */ (window)).VideoEncoder;
			delete (/** @type {any} */ (window)).VideoFrame;
		}
	});
	const op = O.page;
	await op.evaluate(() => /** @type {any} */ (window).__tp.test.v1.commandsHandler.sceneCommand('/create box'));
	await setPlaying(op, true);
	await op.waitForFunction(() => !!(/** @type {any} */ (window).__tp.test.v1.momentBuffer), null, { timeout: 30000 });
	await take(op, 2500);
	await stop(op);
	const mp4Opt = op.locator('#moment-format [data-value="mp4"]').first();
	const why = ((await op.textContent('#moment-mp4-blocked').catch(() => '')) || '').trim();
	check(
		(await mp4Opt.isDisabled()) && /cannot write an MP4/.test(why) && (await mp4Opt.getAttribute('title')) === why.replace(/^MP4: /, ''),
		`no WebCodecs: MP4 is greyed out and the dialog says why (${why})`
	);
	const og = await make(op, 'gif');
	check(!og.error && og.mime === 'image/gif' && og.bytes > 1000, `and a GIF is still made (${og.error || og.mime + ' ' + og.bytes} bytes)`);

	// ---------- 10. kept in the Explorer where IndexedDB refuses a Blob (Safari Private Browsing) ----------
	// moment-files-row: a Playwright context from newContext() is EPHEMERAL; on WebKit that is Private Browsing's store,
	// which refuses a Blob or File and keeps an ArrayBuffer. Before: "Not kept in the Explorer (idb transaction failed)".
	const engine = browser.browserType().name();
	const refusesBlob = await op.evaluate(
		() =>
			new Promise((resolve) => {
				const open = indexedDB.open('mcc-blob-probe', 1);
				open.onupgradeneeded = () => open.result.createObjectStore('s');
				open.onerror = () => resolve('open failed');
				open.onsuccess = () => {
					try {
						const tx = open.result.transaction('s', 'readwrite');
						tx.objectStore('s').put(new Blob(['x']), 'k');
						tx.oncomplete = () => resolve(false);
						tx.onerror = tx.onabort = () => resolve(true);
					} catch {
						resolve(true);
					}
				};
			})
	);
	console.log(`TAKE-IDB ${engine}: this context refuses a Blob in IndexedDB: ${refusesBlob}`);
	if (engine === 'webkit')
		check(refusesBlob === true, `(WebKit: this context is the ephemeral, Private Browsing store: a Blob is refused, ${refusesBlob})`);
	const kept = ((await op.textContent('#moment-note').catch(() => '')) || '').trim();
	const keptBack = await op.evaluate(async () => {
		const ex = await /** @type {any} */ (window).__tp.test.v1.explorer;
		/** @type {any[]} */ let items = [];
		ex.explorerItems.subscribe((/** @type {any[]} */ l) => (items = l))();
		const item = items.filter((i) => /\.gif$/i.test(i.name)).pop();
		const blob = item ? await ex.itemBlob(item.id) : null;
		return { name: item?.name ?? null, size: blob?.size ?? -1, type: blob?.type ?? '' };
	});
	check(
		/Saved to Explorer/.test(kept) && keptBack.name && keptBack.size === og.bytes && keptBack.type === 'image/gif',
		`the GIF is kept in the Explorer (${kept || 'no note'}) and reads back whole (${keptBack.name}: ${keptBack.size} of ${og.bytes} bytes, ${keptBack.type})`
	);
	await h.closePeer(O);

	await h.finish(browser);
});
