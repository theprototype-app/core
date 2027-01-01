// A FILM KEEPS THE QUALITY THAT WAS PICKED. A slow computer lowers what it shows live, step by step; an export waits for
// every picture, so slow drawing is no reason to draw it worse, and a step in the middle of a film can be seen in it.
//   1. Cinematic view, High, a page held up 45 ms a frame: every picture of a film of 3 s is drawn in High
//   2. the premise: live, the same hold does lower it; and a film made after that is High again from its first picture
//   3. afterwards the live view steps down by itself again: after a whole film and after one that was stopped
//   4. the plain view on a phone, where the app's own auto quality judges every scene: its level stays for the whole film
// Wants WebGPU. APP_URL=https://localhost:7280/ node tests/e2e/film-quality.test.cjs
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch({ args: [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS] });
	const { page } = await h.setupPage(browser, 'A', { context: { viewport: { width: 900, height: 640 } }, storage: { debugCinematicSoftware: '1' } });
	const debug = () => page.evaluate(async () => (await window.__tp.test.v1.cinematicState.cinematicView()).cinematicDebug());
	const setup = (page) =>
		page.evaluate(() => {
			const S = window.__tp.test.v1;
			S.commandsHandler.sceneCommand('/create sphere');
			S.objectActions.deselectObject();
			window.__seq = S.sequences.createSequence('Still', { duration: 3 });
			const hold = () => {
				const end = performance.now() + (window.__hold ?? 0);
				while (performance.now() < end);
				requestAnimationFrame(hold);
			};
			hold();
		});
	await setup(page);
	/** export 3 s; what each picture was drawn with */
	const film = (page) =>
		page.evaluate(async () => {
			const S = window.__tp.test.v1;
			const read = (st) => {
				let v;
				st.subscribe((x) => (v = x))();
				return v;
			};
			const view = await S.cinematicState.cinematicView();
			const rows = [];
			const proto = CanvasRenderingContext2D.prototype;
			// a picture is copied with drawImage, or read on the gpu and written with putImageData (offlineRender.js: installed
			// Chrome copies the Cinematic view's canvas as one flat colour): each is counted once, whichever way it came
			const was = { drawImage: proto.drawImage, putImageData: proto.putImageData };
			const ways = { drawImage: 0, putImageData: 0 };
			for (const way of Object.keys(was))
				proto[way] = function (...a) {
					const d = S.videoExport.exportDebug();
					if (d && d.phase === 'rendering' && this.canvas.width === d.size.w && this.canvas.height === d.size.h && rows.length === d.frame) {
						ways[way]++;
						rows.push([view.cinematicDebug().quality, read(S.qualityGovernor.qualityState).level]);
					}
					return was[way].apply(this, a);
				};
			const t0 = performance.now();
			window.__hold = 45;
			await S.videoExport.startExport({ mode: 'timeline', sequence: window.__seq, format: 'webp', resolution: 'square480', fps: 24, duration: 3, sound: false });
			const status = await new Promise((r) => {
				const look = () => {
					const s = read(S.recordingStores.recordingState);
					if (s.status === 'done' || s.status === 'error' || performance.now() - t0 > 100000) r(s.status + ' ' + (s.error ?? ''));
					else setTimeout(look, 100);
				};
				look();
			});
			window.__hold = 0;
			Object.assign(proto, was);
			const runs = (k) => rows.map((r) => r[k]).reduce((l, v) => (l.at(-1)?.[0] === v ? l.at(-1)[1]++ : l.push([v, 1]), l), []);
			return { status, seconds: (performance.now() - t0) / 1000, pictures: rows.length, ways, quality: runs(0), level: runs(1) };
		});
	const say = (f) => `${f.status}, ${f.pictures} pictures in ${f.seconds.toFixed(0)} s, ${f.ways.drawImage} copied + ${f.ways.putImageData} read on the gpu: ${JSON.stringify(f.quality)}`;

	// ---- 1
	await page.evaluate(async () => {
		const S = window.__tp.test.v1;
		S.qualityGovernor.autoQuality.set(false);
		await S.cinematicState.setCinematicQuality('high');
		await S.cinematicState.setCinematic(true);
	});
	await h.eventually(debug, (d) => d.quality === 'high' && d.drops === 0, 'setup: the Cinematic view draws in High', 60000);
	const one = await film(page);
	h.check(one.pictures === 72 && one.seconds > 5, `1. premise: a slow film of 72 pictures (${say(one)})`);
	h.check(one.quality.length === 1 && one.quality[0][0] === 'high', `1. every picture is drawn in High (${JSON.stringify(one.quality)})`);

	// ---- 2
	await page.evaluate(() => void (window.__hold = 60));
	await h.eventually(debug, (d) => d.drops > 0 && d.quality !== 'high', '2. premise: live, the same hold lowers it', 30000);
	const two = await film(page);
	h.check(two.quality.length === 1 && two.quality[0][0] === 'high', `2. a film made then is High from its first picture (${say(two)})`);

	// ---- 3: afterwards the live view looks after itself again, also when the film was stopped half way
	const lowers = (say) => h.eventually(debug, (d) => d.drops > 0 && d.quality !== 'high', say, 30000);
	h.check((await debug()).drops === 0, '3. premise: right after the film the view is still in High');
	await page.evaluate(() => void (window.__hold = 60));
	await lowers('3. after a film, live, the hold lowers it again');
	const cut = await page.evaluate(async () => {
		const S = window.__tp.test.v1;
		await S.videoExport.startExport({ mode: 'timeline', sequence: window.__seq, format: 'webp', resolution: 'square480', fps: 24, duration: 3, sound: false });
		const t0 = performance.now();
		while ((S.videoExport.exportDebug()?.frame ?? 0) < 10 && performance.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 50));
		const at = S.videoExport.exportDebug()?.frame;
		const before = (await S.cinematicState.cinematicView()).cinematicDebug().drops;
		S.videoExport.cancelExport();
		return { at, before, left: !!S.videoExport.exportDebug() };
	});
	h.check(cut.at >= 10 && cut.at < 72 && cut.before === 0 && !cut.left, `3. premise: a film is stopped half way, in High until then (${JSON.stringify(cut)})`);
	await lowers('3. after a stopped film, live, the hold lowers it again');
	await page.evaluate(() => void (window.__hold = 0));

	// ---- 4
	await page.evaluate(() => window.__tp.test.v1.cinematicState.setCinematic(false));
	const P = await h.setupPage(browser, 'P', { context: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } });
	await setup(P.page);
	const level = () => P.page.evaluate(() => { let v; window.__tp.test.v1.qualityGovernor.qualityState.subscribe((x) => (v = x))(); return v.level; });
	await P.page.waitForTimeout(6000);
	const was = await level();
	const three = await film(P.page);
	h.check(three.level.length === 1 && three.level[0][0] === was, `4. the plain view keeps its level, ${was} (${three.status}, ${JSON.stringify(three.level)})`);
	await P.page.evaluate(() => void (window.__hold = 60));
	await h.eventually(level, (v) => v > was, '4. premise: live, the same hold lowers it', 30000);
	await h.finish(browser);
});
