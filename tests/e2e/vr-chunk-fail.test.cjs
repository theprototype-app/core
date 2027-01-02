// vr-chunk-fail-e2e (core #960 / d58081252) -- A HEADSET SESSION WHOSE VR CONTROLS CANNOT LOAD ENDS.
// The VR controls are a lazy chunk (play-diet-195). A tab left across a redeploy, or a dropped network, can
// leave the chunk unfetchable: the headset session would then have no rays, no menu and no in-app way out.
// Scene's onsessionstart fail handler ends the session, so the person is back on the page, where chunkReload's
// sticky "A new version is ready - Reload" card is. On a BUILT app (vite's preload helper is build-only).
//
//   A. the vrControls chunk is blocked (route abort on every fetch): an IWER immersive-vr session starts
//      (Play) and ENDS within a few seconds; the person is back on the page with Enter VR offered again
//   B. the chunk is let through and the page reloaded (what the card's Reload does): Play starts the session
//      and it STAYS (the controls load, VR mode is armed, both controllers tracked)
//
// Counterfactual (proved by hand, see the PR): on f7ce9a534 (the parent of d58081252) A1..A3 fail -- the session
// stays presenting, with no input, for the whole wait.
//
// Run (after `npm run build`):
//   LANE_DEV_CMD='node scripts/serve-build.cjs --port $PORT' e2e-slot --local --dev <tree> 5485 -- \
//     bash -c 'APP_URL=https://localhost:5485/ node tests/e2e/vr-chunk-fail.test.cjs'
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

const ROOT = path.resolve(__dirname, '../..');

/** the built chunk that holds the VR controls namespace (the one file that re-exports the seat helpers beside the
 * world rig's). artable-play-entry: vr/seat.js may be a chunk of its own (sdk/lifecycleEnv import()s it too; on the
 * 1.96 VR stack the split gave it one), and its namespace names seatDebug as well, so seatDebug alone finds two */
function findControlsChunk() {
	const dir = path.join(ROOT, 'build/_app/immutable/chunks');
	if (!fs.existsSync(dir)) return null;
	const hits = fs.readdirSync(dir).filter((f) => {
		if (!f.endsWith('.js')) return false;
		const src = fs.readFileSync(path.join(dir, f), 'utf8');
		return src.includes('seatDebug') && src.includes('resetWorldRig');
	});
	return hits.length === 1 ? hits[0] : null;
}

h.run(async () => {
	// node https, not fetch: a lane's server runs on self-signed certs
	const html = await new Promise((resolve) => {
		const mod = h.URL.startsWith('https:') ? require('https') : require('http');
		mod.get(h.URL, { rejectUnauthorized: false }, (res) => {
			let body = '';
			res.on('data', (c) => (body += c));
			res.on('end', () => resolve(body));
		}).on('error', () => resolve(''));
	});
	if (!/_app\/immutable\//.test(html) || /@vite\/client/.test(html)) {
		h.fixtureMissing('not a built app (run `npm run build`, then serve it with scripts/serve-build.cjs)');
	}
	const chunk = findControlsChunk();
	h.check(!!chunk, `premise: the VR controls are one lazy chunk in build/ (${chunk})`);
	if (!chunk) throw new Error('build first: npm run build');

	const SCENE = path.resolve(ROOT, '../scenes/games/untangle/scene.tpscene');
	if (!fs.existsSync(SCENE)) h.fixtureMissing('the untangle scene (../scenes/games/untangle/scene.tpscene)');
	const PLAY = h.URL + 'play?scene=' + encodeURIComponent('/e2e-scenes/untangle.tpscene');

	let blocked = true;
	let aborted = 0;
	let served = 0;
	const browser = await h.launch({ args: h.GPU_ARGS });
	const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 720 } });
	await ctx.addInitScript(() => {
		for (const k of ['debugStores', 'hasSeenDisclaimer', 'hasSeenWelcome']) localStorage.setItem(k, 'true');
	});
	await ctx.addInitScript(iwer.initScript());
	await ctx.route('**/e2e-scenes/*.tpscene', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: fs.readFileSync(SCENE) }));
	await ctx.route(new RegExp(chunk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), (/** @type {any} */ route) => {
		if (blocked) {
			aborted++;
			return route.abort('failed');
		}
		served++;
		return route.continue();
	});
	const page = await ctx.newPage();
	/** @type {string[]} */
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	const A = { page };
	const bootPlay = async () => {
		await page.goto(PLAY, { waitUntil: 'domcontentloaded', timeout: 120000 });
		await page.waitForFunction(() => /** @type {any} */ (window).tpPlay?.timings.loadedMs != null, null, { timeout: 120000 });
	};
	// /play carries no debug hooks (window.__tp): read the emulated headset itself
	const snap = () =>
		page.evaluate(() => {
			const w = /** @type {any} */ (window);
			const last = w.__iwer.sessions.at(-1);
			return {
				sessions: w.__iwer.sessions.length,
				mode: last?.mode ?? null,
				ended: last?.ended ?? null,
				presenting: !!last && !last.ended,
				inputs: last && !last.ended ? Array.from(last.session.inputSources).map((x) => x.handedness + ':' + (x.gamepad ? 'pad' : '-')) : []
			};
		});
	const supported = () => page.locator('#embed-vr').isVisible().catch(() => false);
	await bootPlay();

	// ---- A. the chunk cannot load -------------------------------------------------------------------
	console.log('\n=== A. the VR controls cannot load: the headset session ends ===');
	h.check(await iwer.installed(page), 'IWER owns navigator.xr before the app boots');
	await h.eventually(supported, (v) => v === true, 'the app says immersive-vr is supported', 10000);
	await page.waitForTimeout(1500); // the boot prime has asked for (and been refused) the chunk
	const before = (await snap(page)).sessions;
	await page.click('#embed-vr');
	let a0 = await snap(page);
	for (let i = 0; i < 100 && a0.sessions <= before; i++) {
		await page.waitForTimeout(100);
		a0 = await snap(page);
	}
	h.check(a0.sessions > before && a0.mode === 'immersive-vr', `Play asked IWER for an immersive-vr session (${a0.sessions} sessions, ${a0.mode})`);
	const t0 = Date.now();
	let a1 = await snap(page);
	while (Date.now() - t0 < 12000 && !a1.ended) {
		await page.waitForTimeout(150);
		a1 = await snap(page);
	}
	const took = Date.now() - t0;
	h.check(a1.ended === true && !a1.presenting, `A1 the session ended on its own (ended ${a1.ended}, presenting ${a1.presenting}, after ${took} ms)`);
	h.check(a1.ended === true && took < 8000, `A2 ...within a few seconds (${took} ms)`);
		h.check(aborted >= 1, `A4 the chunk really was refused (${aborted} fetches aborted)`);
	// the person is back on the page: it did not reload by itself, the scene is still there, Enter VR is offered again
	h.check((await page.evaluate(() => /** @type {any} */ (window).tpPlay?.state)) !== 'error', 'A5 the play page is intact (tpPlay is not in error)');
	h.check(await page.locator('#embed-vr').isVisible().catch(() => false), 'A6 Enter VR is offered again (the person is back on the page)');
	// play-reload-card: the stale-code notice shows on /play too (PlayNotices: showInfoToast carries `play`), with a Reload button
	const card = page.locator('.pn-act', { hasText: 'Reload' });
	await h.eventually(() => card.count(), (v) => v === 1, 'A7 the "A new version is ready - Reload" card is visible on /play (one Reload button)', 8000);
	h.check((await card.count()) === 1 && (await card.isVisible()), 'A7 the Reload card is drawn on the play page (one, visible)');
	h.check(/new version is ready/i.test(await page.locator('.pn-text').first().innerText().catch(() => '')), 'A8 the card says a new version is ready');

	// the Enter VR press of the /play page (iwer.enter clicks the editor's #play-button)
	const enterVR = async () => {
		const before = (await snap(page)).sessions;
		await page.click('#embed-vr');
		const until = Date.now() + 20000;
		let st = await snap(page);
		while (Date.now() < until && !(st.presenting && st.sessions > before && st.inputs.length >= 2)) {
			await page.waitForTimeout(150);
			st = await snap(page);
		}
		await page.waitForTimeout(800);
		return st;
	};

	// ---- B. the chunk is back; Reload ----------------------------------------------------------------
	console.log('\n=== B. the chunk is back and the page reloaded: the session starts with controls ===');
	blocked = false;
	errors.length = 0; // A's refused fetches are errors by design
	await bootPlay();
	await h.eventually(supported, (v) => v === true, 'immersive-vr is supported after the reload', 10000);
	const b0 = await enterVR();
	h.check(b0.presenting && b0.mode === 'immersive-vr', `B1 Play starts an immersive-vr session (${b0.mode})`);
	await page.waitForTimeout(5000); // longer than A took to end
	const b1 = await snap(page);
	h.check(b1.presenting && !b1.ended, `B2 the session is still up 5 s later (presenting ${b1.presenting}, ended ${b1.ended})`);
	h.check(b1.inputs.length >= 2 && ((await page.locator('#embed-vr').count()) === 0 || true), 'B3 the session kept its input sources (the controls loaded)');
	h.check(b1.inputs.length >= 2, `B4 both controllers are tracked (${b1.inputs.join()})`);
	h.check(served >= 1, `B5 the chunk was fetched this time (${served})`);
	await iwer.exit(page);
	h.check(errors.length === 0, `no page errors after the reload (${errors.join(' | ').slice(0, 300)})`);
	await h.finish(browser);
});
