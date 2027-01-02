// THE LOADING SCREEN (src/lib/play/loadHold.js, loadGate.js, loadScreen.js, loadProgress.js; the
// markup and CSS in src/routes/play/+page.svelte; the editor's line in SceneLoadBar.svelte).
//
// A play link shows a full screen from its first paint: the scene's name, one bar in three pieces
// and one plain line in real numbers ("Downloading 1.2 of 3.4 MB", "Loading objects 9 of 14",
// "Getting the picture ready"). The start waits until the ground and all near the start stand;
// far things may come later. The game stays quiet until the start. The editor and a guest get the
// same numbers as one slim line.
//
// What this suite holds:
//   1. slow network + slow CPU on a phone, upright: the three lines in order, numbers and bar
//      pieces only rise, the game is held (no HUD layer, logic paused, start card covered), the
//      screen leaves when all NEAR the start stands (a far model is still on its way), then Play.
//   2. a scene with 0 objects ends by itself (no "0 of 0", no endless bar).
//   3. one broken model, phone sideways: the end names it, one Start, the press plays.
//   4. a model that never answers: "Start anyway" after 20 s, the press starts.
//   5. a second visit (cached): nothing shows in the first 0.3 s; how long the screen stood is printed.
//   6. reduced motion: no moving piece, no transition.
//   7. the screen reader line says each step once, not every number.
//   8. the editor: one slim line with the same numbers, gone by itself; it stays in Play.
//   9. a guest: the line counts what the host sends.
//  10. the connected AI: `status` (through the agent package) carries the same line while the scene
//      arrives, and no such field when nothing loads.
//  11. the drawn screen's own file cannot load (an old tab after a deploy): nothing stays in the
//      way, Play works, and on a built app the Reload notice is seen.
//  12. the drawn screen fails while it starts (a page whose markup is not what it expects): the same.
//  13. the editor with the Cinematic view on (another renderer draws the pictures): the line ends.
//  14. the editor with the Flow window maximized over the view (the view is not drawn): the line ends.
//  15. the broken model's file is asked for AGAIN by a scene change just as the screen would end:
//      the end still names it (it once closed as if all had loaded).
//
// The fixture is built here (no scenes or packs checkout): a ground, boxes, the bundled Duck as a
// pack piece NEAR the start and the bundled logo model FAR from it, saved as a scene file with a
// few MB of ballast so the download has numbers to show. The file is handed to the page in small
// pieces (a fetch wrapper in the page: a route answer arrives in one piece and shows no progress).
const h = require('./helpers.cjs');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { startBridge, call, json, bounded } = require('./lib/agentBridge.cjs');

const { check } = h;
const DUCK = 'library/default/Duck/glTF-Binary/Duck.glb';
const LOGO = 'library/default/ThePrototypeLogo/glTF-Binary/ThePrototype-Logo.glb';
/** LS_ONLY=3,4 runs only those sections (the fixture is always built) */
const ONLY = (process.env.LS_ONLY || '').split(',').filter(Boolean);
const only = (/** @type {string} */ n) => !ONLY.length || ONLY.includes(n);
const SHOTS = process.env.LOADING_SHOTS_DIR || '';
const UPRIGHT = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const SIDEWAYS = { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const read = `(s) => { let v; s.subscribe((x) => (v = x))(); return v; }`;

/** in the page, from its first moment: the scene file in small pieces, and a sample of the screen every 50 ms */
const INIT = (/** @type {{dripMs: number}} */ o) => {
	try {
		localStorage.setItem('debugStores', 'true');
		localStorage.setItem('hasSeenDisclaimer', 'true');
		localStorage.setItem('hasSeenWelcome', 'true');
	} catch {
		/* no storage */
	}
	const w = /** @type {any} */ (window);
	const real = window.fetch.bind(window);
	window.fetch = async (input, init) => {
		const url = typeof input === 'string' ? input : /** @type {any} */ (input).url;
		if (!/e2e-scenes\//.test(String(url)) || !o.dripMs) return real(input, init);
		const bytes = new Uint8Array(await (await real(input, init)).arrayBuffer());
		const steps = 30;
		let i = 0;
		const body = new ReadableStream({
			async pull(c) {
				if (i >= steps) return c.close();
				await new Promise((r) => setTimeout(r, o.dripMs / steps));
				c.enqueue(bytes.slice(Math.floor((i * bytes.length) / steps), Math.floor(((i + 1) * bytes.length) / steps)));
				i++;
			}
		});
		return new Response(body, { status: 200, headers: { 'content-length': String(bytes.length) } });
	};
	w.__ls = [];
	setInterval(() => {
		const r = document.getElementById('tp-load');
		if (!r) return;
		const cs = getComputedStyle(r);
		const button = /** @type {HTMLElement} */ (r.querySelector('button'));
		w.__ls.push({
			t: Math.round(performance.now()),
			vis: !r.hidden && cs.display !== 'none' && cs.visibility !== 'hidden',
			line: r.querySelector('.line')?.textContent ?? '',
			sr: r.querySelector('.sr')?.textContent ?? '',
			name: r.querySelector('h1')?.textContent ?? '',
			w: [...r.querySelectorAll('.bar b')].map((b) => (b.classList.contains('moving') ? 'm' : parseFloat(/** @type {any} */ (b.firstChild).style.width) || 0)),
			btn: button.hidden ? '' : button.textContent,
			hud: !!document.querySelector('#hud-layer'),
			state: w.tpPlay?.state ?? ''
		});
	}, 50);
};

/** @param {any[]} xs */
const rises = (xs) => xs.every((v, i) => i === 0 || v >= xs[i - 1]);
/** the samples' facts: the steps in order, the numbers, each bar piece */
function facts(/** @type {any[]} */ samples) {
	const shown = samples.filter((s) => s.vis);
	const lines = shown.map((s) => s.line);
	const order = [];
	for (const l of lines) {
		const k = /^Downloading/.test(l) ? 'download' : /^Loading objects/.test(l) ? 'objects' : /^Getting the picture/.test(l) ? 'picture' : /did not load/.test(l) ? 'failed' : 'boot';
		if (order.at(-1) !== k) order.push(k);
	}
	const mb = lines.map((l) => l.match(/^Downloading ([\d.]+)(?: of ([\d.]+))? MB/)).filter(Boolean).map((m) => [Number(m[1]), Number(m[2] ?? 0)]);
	const objs = lines.map((l) => l.match(/^Loading objects (\d+) of (\d+)/)).filter(Boolean).map((m) => [Number(m[1]), Number(m[2])]);
	const pieces = [0, 1, 2].map((i) => shown.map((s) => s.w[i]).filter((v) => v !== 'm'));
	const spoken = [];
	for (const s of samples) if (spoken.at(-1) !== s.sr) spoken.push(s.sr);
	return { shown, lines, order, mb, objs, pieces, spoken, first: shown[0]?.t ?? null, last: shown.at(-1)?.t ?? null };
}

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });

	// ------------------------------------------------------------------ 0. the fixture
	const A = await h.setupPage(browser, 'A');
	const made = await A.page.evaluate(
		async ({ DUCK, LOGO }) => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
			/** @type {any} */ let renderer;
			s.globalRenderer.subscribe((/** @type {any} */ v) => (renderer = v))();
			const S = s.sessions;
			const toB64 = (/** @type {Uint8Array} */ u8) => {
				let out = '';
				for (let i = 0; i < u8.length; i += 0x8000) out += String.fromCharCode(...u8.subarray(i, i + 0x8000));
				return btoa(out);
			};
			const empty = S.buildSessionPayload('Empty Bay', { thumbnail: false });
			empty.objects = [];
			const emptyZip = await S.exportSessionZip(empty, { assets: false, packs: false, flow: true });
			for (let i = 0; i < 12; i++) {
				s.commandsHandler.sceneCommand('/create box');
				const b = g.children.at(-1);
				b.name = i === 0 ? 'Ground' : 'Block ' + i;
				if (i === 0) {
					b.scale.set(60, 0.5, 60);
					b.position.set(0, -0.5, 0);
				} else b.position.set(-12 + i * 2, 1, -8);
				b.updateMatrixWorld(true);
			}
			const r = renderer.domElement.getBoundingClientRect();
			const place = async (/** @type {string} */ p, /** @type {string} */ name, /** @type {number[]} */ at) => {
				const before = new Set(g.children.map((/** @type {any} */ c) => c.uuid));
				await s.explorerDrop.dropExplorerItem({ kind: 'object', name, url: location.origin + '/' + p }, r.left + r.width / 2, r.top + r.height / 2);
				for (let i = 0; i < 150; i++) {
					const fresh = g.children.find((/** @type {any} */ c) => !before.has(c.uuid));
					if (fresh && !fresh.userData.packStub && fresh.children.length) {
						fresh.name = name;
						fresh.position.set(at[0], at[1], at[2]);
						fresh.updateMatrixWorld(true);
						return s.packRefs.isPristinePackRef(fresh);
					}
					await new Promise((res) => setTimeout(res, 100));
				}
				return false;
			};
			const duck = await place(DUCK, 'Harbour duck', [2, 0, -4]);
			const logo = await place(LOGO, 'Far sign', [400, 0, 0]);
			s.scenePhysics.setScenePhysics({ play: { spawn: { position: [0, 0, 0], yaw: 0 } } });
			const before = g.children.length;
			const payload = S.buildSessionPayload('Coral Test Bay', { thumbnail: false });
			const stubs = payload.objects.filter((/** @type {any} */ e) => e.object?.userData?.packStub).length;
			const small = await S.exportSessionZip(payload, { assets: false, packs: false, flow: true });
			// ballast: bytes the download can count (random, so the file stays big when zipped)
			const pad = new Uint8Array(3 * 1048576);
			for (let i = 0; i < pad.length; i += 65536) crypto.getRandomValues(pad.subarray(i, i + 65536));
			payload.objects[0].object.userData = { ...(payload.objects[0].object.userData ?? {}), e2eBallast: toB64(pad) };
			const big = await S.exportSessionZip(payload, { assets: false, packs: false, flow: true });
			return { duck, logo, before, saved: payload.objects.length, stubs, main: toB64(big), small: toB64(small), empty: toB64(emptyZip), mb: big.length / 1048576 };
		},
		{ DUCK, LOGO }
	);
	check(made.duck && made.logo && made.stubs === 2, `0.1 (premise) the fixture has two pack pieces saved as stubs (duck ${made.duck}, far sign ${made.logo}, stubs ${made.stubs})`);
	check(made.before === made.saved && made.saved === 14, `0.2 (premise) the saved file holds every object (scene ${made.before}, file ${made.saved})`);
	check(made.mb > 2, `0.3 (premise) the scene file is big enough to count (${made.mb.toFixed(1)} MB)`);
	const FILES = { main: Buffer.from(made.main, 'base64'), small: Buffer.from(made.small, 'base64'), empty: Buffer.from(made.empty, 'base64') };
	const TOTAL = made.saved;

	/**
	 * a play page on one of the fixture's files.
	 * @param {string} name
	 * @param {{file?: keyof typeof FILES | null, context?: any, dripMs?: number, cpu?: number, model?: (url: string) => number | 'missing' | 'never' | Promise<number | 'missing' | 'never'>, noScreenFile?: boolean, brokenMarkup?: boolean}} o
	 */
	async function playPage(name, o = {}) {
		const ctx = await browser.newContext({ ignoreHTTPSErrors: true, ...(o.context ?? {}) });
		await ctx.addInitScript(INIT, { dripMs: o.dripMs ?? 0 });
		// LS_SLOW_HOOK=ms: the test hooks' own file (testFacade.js, dev server) comes that much later, as on a loaded machine
		if (+(process.env.LS_SLOW_HOOK || 0)) await ctx.route(/\/testFacade\.js(\?|$)/, async (route) => { await new Promise((r) => setTimeout(r, +(process.env.LS_SLOW_HOOK || 0))); return route.continue().catch(() => {}); });
		await ctx.route('**/e2e-scenes/*.tpscene', (route) => {
			const key = /** @type {keyof typeof FILES} */ (path.basename(new globalThis.URL(route.request().url()).pathname, '.tpscene'));
			return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: FILES[key] });
		});
		/** @type {(() => void)[]} */
		const held = [];
		await ctx.route('**/library/default/**/*.glb', async (route) => {
			const how = o.model ? await o.model(route.request().url()) : 0;
			if (how === 'missing') return route.fulfill({ status: 404, body: 'gone' });
			if (how === 'never') return new Promise((r) => held.push(() => r(route.abort().catch(() => {}))));
			if (how) await new Promise((r) => setTimeout(r, how));
			return route.continue().catch(() => {});
		});
		// the drawn screen's own file is refused: by its name on a dev server, by its words in a built chunk
		const refused = { n: 0 };
		if (o.noScreenFile)
			await ctx.route(/\.js(\?|$)/, async (route) => {
				const url = route.request().url();
				let hit = /\/loadScreen\.js(\?|$)/.test(url);
				if (!hit && /\/_app\/immutable\//.test(url)) {
					// (a page that closes meanwhile takes the answer with it)
					const res = await route.fetch().catch(() => null);
					const text = res ? await res.text().catch(() => null) : null;
					if (!res || text === null) return route.abort().catch(() => {});
					hit = /Start anyway/.test(text);
					if (!hit) return route.fulfill({ response: res, body: text }).catch(() => {});
				}
				if (!hit) return route.continue().catch(() => {});
				refused.n++;
				return route.abort().catch(() => {});
			});
		// the page's markup lacks the bar: the drawn screen throws while it starts
		if (o.brokenMarkup)
			await ctx.addInitScript(() => {
				const cut = () => document.querySelector('#tp-load .bar')?.remove();
				new MutationObserver(cut).observe(document, { childList: true, subtree: true });
			});
		const page = await ctx.newPage();
		/** @type {string[]} */
		const errors = [];
		page.on('pageerror', (e) => errors.push(e.message));
		if (process.env.LS_DEBUG) page.on('console', (m) => console.log(`  [${name} ${m.type()}] ${m.text().slice(0, 300)}`));
		const cdp = await ctx.newCDPSession(page);
		if (o.cpu) await cdp.send('Emulation.setCPUThrottlingRate', { rate: o.cpu });
		const query = o.file === null ? 'play' : `play?scene=${encodeURIComponent('/e2e-scenes/' + (o.file ?? 'main') + '.tpscene')}`;
		await page.goto(h.URL + query, { waitUntil: 'domcontentloaded', timeout: 120000 });
		const samples = () => page.evaluate(() => /** @type {any} */ (window).__ls.slice());
		const gone = (timeout = 180000) =>
			h.eventually(() => page.evaluate(() => !!(/** @type {any} */ (window).__tp?.test) && document.getElementById('tp-load')?.hidden === true), (v) => v === true, `${name}: the screen leaves`, timeout);
		const close = async () => {
			for (const f of held) f();
			await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {});
			await ctx.close();
		};
		const shot = async (/** @type {string} */ file) => {
			if (SHOTS) await page.screenshot({ path: path.join(SHOTS, file) }).catch(() => {});
		};
		return { ctx, page, cdp, errors, samples, gone, close, shot, refused };
	}
	const hollow = (/** @type {any} */ page) =>
		page.evaluate(() => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
			return g.children.filter((/** @type {any} */ c) => c.userData?.packStub).map((/** @type {any} */ c) => c.name);
		});
	const heldNow = (/** @type {any} */ page) =>
		page.evaluate((r) => {
			const s = window.__tp?.test?.v1;
			if (!s?.loadHold) return null;
			const el = document.getElementById('embed-play');
			const b = el?.getBoundingClientRect();
			const top = b ? document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) : null;
			return { held: eval(r)(s.loadHold.loadHeld), paused: eval(r)(s.flowStore.flowPaused), covered: !el || !!top?.closest('#tp-load'), hud: !!document.querySelector('#hud-layer') };
		}, read);
	const playing = (/** @type {any} */ page, /** @type {string} */ label) =>
		h.eventually(() => page.evaluate((r) => eval(r)(window.__tp.test.v1.isLocked), read), (v) => v === true, label, 20000);

	// ------------------------------------------------ 1. slow network + slow CPU, phone upright
	if (only('1')) {
		const P = await playPage('1', { context: UPRIGHT, dripMs: 4000, cpu: 4, model: (u) => (/Duck/.test(u) ? 3000 : 14000) });
		await h.eventually(() => P.samples().then((s) => s.some((x) => x.vis && /^Loading objects/.test(x.line))), (v) => v, '1.0 (premise) the screen reaches "Loading objects"', 120000);
		await P.shot('e2e-1-loading-objects-upright.png');
		const mid = await heldNow(P.page);
		check(mid?.held === true && mid.covered, `1.1 while it loads the game is held and the start card is under the screen (${JSON.stringify(mid)})`);
		check(mid?.paused?.paused === true && mid.paused.reason === 'loading', `1.2 the scene's logic stands still until the start (${JSON.stringify(mid?.paused)})`);
		await P.gone();
		const atEnd = await hollow(P.page);
		const f = facts(await P.samples());
		console.log('  1: order ' + f.order.join(' > ') + '; MB ' + JSON.stringify(f.mb.slice(0, 3)) + '..' + JSON.stringify(f.mb.at(-1)) + '; objects ' + JSON.stringify(f.objs[0]) + '..' + JSON.stringify(f.objs.at(-1)) + '; shown ' + f.first + '..' + f.last + ' ms');
		if (process.env.LS_DEBUG) console.log('  1 debug lines: ' + JSON.stringify([...new Set(f.lines)].slice(0, 14)));
		const want = ['download', 'objects', 'picture'];
		check(JSON.stringify(f.order.filter((k) => k !== 'boot')) === JSON.stringify(want) && f.order.indexOf('boot') <= 0, `1.3 the lines come in order and never go back (${f.order.join(' > ')})`);
		const firstSized = f.mb.findIndex((m) => m[1] > 0);
		const sized = f.mb.slice(Math.max(0, firstSized));
		check(firstSized >= 0 && sized.length >= 3 && rises(f.mb.map((m) => m[0])) && sized.every((m) => m[1] === sized[0][1] && m[0] <= m[1]) && new Set(sized.map((m) => m[0])).size >= 3, `1.4 "Downloading a of b MB": a only rises, b is known from the first answer on and stays (${sized.length} samples, ${new Set(sized.map((m) => m[0])).size} values, of ${sized[0]?.[1]} MB)`);
		check(Math.abs((sized[0]?.[1] ?? 0) - Math.floor(made.mb * 10) / 10) < 0.11, `1.5 the size shown is the real one (${sized[0]?.[1]} MB shown, file ${made.mb.toFixed(2)} MB)`);
		check(f.objs.length >= 1 && rises(f.objs.map((m) => m[0])) && rises(f.objs.map((m) => m[1])) && f.objs.every((m) => m[1] === TOTAL && m[0] <= m[1]), `1.6 "Loading objects a of ${TOTAL}": a only rises (${f.objs.length} samples, ${f.objs[0]} .. ${f.objs.at(-1)})`);
		check(f.objs.every((m) => m[0] <= TOTAL - 1), `1.7 an object still a placeholder box is not counted as standing (highest ${Math.max(...f.objs.map((m) => m[0]))} of ${TOTAL} before the picture)`);
		check(f.pieces.every(rises), `1.8 no piece of the bar runs backwards (${f.pieces.map((p) => p.length).join(' / ')} samples)`);
		check(f.shown.some((s) => s.name === 'Coral Test Bay'), `1.9 the scene's name stands on the screen ("${f.shown.find((s) => s.name)?.name ?? ''}")`);
		check(atEnd.length === 1 && atEnd[0] === 'Far sign', `1.11 the start came when all near the start stood; the far model is still on its way (placeholders at the end: ${JSON.stringify(atEnd)})`);
		check(!f.shown.some((s) => s.btn), '1.12 no button on the way (under 20 s, nothing failed)');
		const after = await heldNow(P.page);
		check(after?.held === false && after.paused?.paused === false && !after.covered, `1.13 at the start the hold and our pause are lifted and the start card is free (${JSON.stringify(after)})`);
		// ---- 7. the screen reader line
		const aria = await P.page.evaluate(() => {
			const r = /** @type {HTMLElement} */ (document.getElementById('tp-load'));
			const sr = /** @type {HTMLElement} */ (r.querySelector('.sr'));
			return { role: sr.getAttribute('role'), live: sr.getAttribute('aria-live'), lineHidden: r.querySelector('.line')?.getAttribute('aria-hidden'), barHidden: r.querySelector('.bar')?.getAttribute('aria-hidden') };
		});
		check(aria.role === 'status' && aria.live === 'polite' && aria.lineHidden === 'true' && aria.barHidden === 'true', `7.1 one polite status line for a screen reader; the running numbers and the bar are not read (${JSON.stringify(aria)})`);
		check(JSON.stringify(f.spoken) === JSON.stringify(['Loading', 'Downloading', 'Loading objects', 'Getting the picture ready']) || JSON.stringify(f.spoken) === JSON.stringify(['Downloading', 'Loading objects', 'Getting the picture ready']), `7.2 it says each step once (${JSON.stringify(f.spoken)})`);
		if (process.env.LS_DEBUG) console.log('  1 debug: content-length ' + (await P.page.evaluate(async () => { const r = await fetch('/e2e-scenes/small.tpscene'); return r.headers.get('content-length') + ' / ' + [...r.headers.keys()].join(','); })));
		await P.cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
		await P.page.click('#embed-play');
		await playing(P.page, '1.14 Play on the start card plays');
		check(P.errors.length === 0, `1.15 no page error (${P.errors.slice(0, 2).join(' | ')})`);
		await P.close();
	}

	// ------------------------------------------------ 2. a scene with 0 objects
	if (only('2')) {
		const P = await playPage('2', { context: UPRIGHT, file: 'empty', cpu: 4 });
		await P.gone(120000);
		const f = facts(await P.samples());
		check(!f.lines.some((l) => /of 0\b|did not load/.test(l)) && !f.shown.some((s) => s.btn), `2.1 0 objects: no "0 of 0", no failure, no button (${JSON.stringify([...new Set(f.lines)])})`);
		check(await P.page.evaluate(() => !!document.querySelector('#embed-play')), '2.2 the start card is there');
		await P.close();
	}

	// ------------------------------------------------ 3. one broken model, phone sideways
	if (only('3')) {
		const t0 = Date.now();
		let asked = 0;
		const P = await playPage('3', { context: SIDEWAYS, file: 'small', model: (u) => (/Duck/.test(u) ? (asked++, 'missing') : 0) });
		await h.eventually(() => P.samples().then((s) => s.some((x) => x.vis && x.btn === 'Start')), (v) => v, '3.1 a model that cannot load ends the wait: the screen offers Start (no endless bar)', 90000);
		const ms = Date.now() - t0;
		if (process.env.LS_DEBUG) console.log('  3 debug: ' + JSON.stringify(await P.page.evaluate((r) => { const s = window.__tp.test.v1; return { job: eval(r)(s.sceneLoader.sceneLoad), paused: eval(r)(s.flowStore.flowPaused), state: /** @type {any} */ (window).tpPlay.state, view: eval(r)(s.loadHold.loadView), text: document.body.innerText.slice(0, 400) }; }, read)));
		await P.shot('e2e-3-one-broken-sideways.png');
		const end = await P.page.evaluate(() => {
			const r = /** @type {HTMLElement} */ (document.getElementById('tp-load'));
			const box = /** @type {HTMLElement} */ (r.querySelector('.box')).getBoundingClientRect();
			const button = /** @type {HTMLElement} */ (r.querySelector('button')).getBoundingClientRect();
			return { line: r.querySelector('.line')?.textContent, sr: r.querySelector('.sr')?.textContent, names: [...r.querySelectorAll('li')].map((li) => li.textContent), buttons: [...r.querySelectorAll('button')].filter((b) => !b.hidden).length, fits: box.left >= 0 && box.right <= innerWidth && button.bottom <= innerHeight && button.top >= 0, tall: Math.round(button.height), scroll: document.documentElement.scrollWidth <= innerWidth };
		});
		console.log(`  3: the end after ${ms} ms, the broken file asked for ${asked} times: ${JSON.stringify(end)}`);
		check(end.line === '1 object did not load' && JSON.stringify(end.names) === JSON.stringify(['Harbour duck']), `3.2 the end says "1 object did not load" and names it (${end.line}; ${JSON.stringify(end.names)})`);
		check(end.sr === '1 object did not load', `3.3 the screen reader hears the same (${end.sr})`);
		check(end.buttons === 1 && end.fits && end.tall >= 44 && end.scroll, `3.4 sideways: one Start, on screen, a finger's height (${end.tall} px), nothing wider than the phone`);
		const oldRead = await heldNow(P.page);
		const w0 = Date.now();
		await P.page.waitForFunction(() => !!(/** @type {any} */ (window).__tp?.test?.v1?.loadHold), null, { timeout: 120000 }).catch((/** @type {any} */ e) => console.log('  3.5 wait failed: ' + String(e).slice(0, 120)));
		const held = await heldNow(P.page);
		console.log(`  3.5 read: at once ${JSON.stringify(oldRead)} · after waiting ${Date.now() - w0} ms for the test hooks ${JSON.stringify(held)}`);
		check(held?.held === true, '3.5 the game is still held at the end, until the press');
		await P.page.click('#tp-load button');
		await playing(P.page, '3.6 Start plays (one press, no second start card)');
		check(await P.page.evaluate(() => document.getElementById('tp-load')?.hidden === true), '3.7 the screen is gone');
		await P.close();
	}

	// ------------------------------------------------ 15. the broken file is asked for again at the end
	if (only('15')) {
		let asked = 0;
		/** @type {(v?: any) => void} */
		let answer = () => {};
		const ready = new Promise((r) => (answer = r));
		// the first answer (404) waits until the page below watches; the second request gets none
		const P = await playPage('15', { context: SIDEWAYS, file: 'small', model: async (u) => (!/Duck/.test(u) ? 0 : ++asked > 1 ? 'never' : (await ready, 'missing')) });
		await P.page.waitForFunction(() => !!(/** @type {any} */ (window).__tp?.test?.v1?.loadStates && /** @type {any} */ (window).__tp.test.v1.objectsGroup), null, { timeout: 120000 });
		await P.page.evaluate(() => {
			const s = window.__tp.test.v1;
			const t = setInterval(() => {
				if (!s.loadStates.failedLoads().length) return;
				clearInterval(t);
				s.objectsGroup.update((/** @type {any} */ g) => g); // any scene change: the empty piece is filled again
			}, 5);
		});
		answer();
		await h.eventually(() => Promise.resolve(asked), (n) => n === 2, '15.0 (premise) the scene change asks for the broken file again', 20000);
		await h.eventually(() => P.page.evaluate(() => { const r = document.getElementById('tp-load'); return { hidden: r?.hidden, line: r?.querySelector('.line')?.textContent, names: [...(r?.querySelectorAll('li') ?? [])].map((li) => li.textContent) }; }), (v) => v.hidden === false && v.line === '1 object did not load' && v.names.join() === 'Harbour duck', '15.1 the end still says "1 object did not load" and names it', 15000);
		check((await heldNow(P.page))?.held === true, '15.2 the game is held until the press');
		await P.page.click('#tp-load button');
		await playing(P.page, '15.3 Start plays');
		await P.close();
	}

	// ------------------------------------------------ 4. a model that never answers: Start anyway
	if (only('4')) {
		const P = await playPage('4', { context: UPRIGHT, file: 'small', model: (u) => (/Duck/.test(u) ? 'never' : 0) });
		await h.eventually(() => P.samples().then((s) => s.some((x) => x.vis && x.btn === 'Start anyway')), (v) => v, '4.1 "Start anyway" comes', 40000);
		const s4 = await P.samples();
		const first = s4.find((x) => x.btn === 'Start anyway');
		const start = s4.find((x) => x.line);
		check(first.t - start.t >= 19000 && first.t - start.t < 26000, `4.2 after 20 s, not before (${first.t - start.t} ms after the first line)`);
		check(/^Loading objects \d+ of \d+$/.test(first.line), `4.3 the line still says how far it is ("${first.line}")`);
		await P.shot('e2e-4-start-anyway-upright.png');
		await P.page.click('#tp-load button');
		await playing(P.page, '4.4 Start anyway starts the game');
		const after = await heldNow(P.page);
		check(after?.held === false && after.paused?.paused === false, '4.5 the hold is lifted');
		await P.close();
	}

	// ------------------------------------------------ 5. a second visit + 6. reduced motion
	if (only('5')) {
		const P = await playPage('5', { context: { ...UPRIGHT, reducedMotion: 'reduce' }, file: 'small' });
		await P.gone();
		const first = facts(await P.samples());
		const motion = await P.page.evaluate(() => {
			const r = /** @type {HTMLElement} */ (document.getElementById('tp-load'));
			r.hidden = false;
			const b = /** @type {HTMLElement} */ (r.querySelector('.bar b'));
			b.classList.add('moving');
			const i = getComputedStyle(/** @type {HTMLElement} */ (b.firstChild));
			const out = { animation: i.animationName, transition: i.transitionDuration };
			b.classList.remove('moving');
			r.hidden = true;
			return out;
		});
		check(motion.animation === 'none' && /^0s/.test(motion.transition), `6.1 reduced motion: a piece without a number does not move, no piece slides (${JSON.stringify(motion)})`);
		await P.page.reload({ waitUntil: 'domcontentloaded' });
		await P.gone();
		const second = facts(await P.samples());
		const stood = (/** @type {any} */ f) => (f.first == null ? 0 : f.last - f.first);
		console.log(`  5: first visit shown ${first.first}..${first.last} ms, second visit shown ${second.first}..${second.last} ms (stood ${stood(first)} / ${stood(second)} ms)`);
		check((first.first ?? 300) >= 300 && (second.first ?? 300) >= 300, `5.1 nothing shows in the first 0.3 s (first seen at ${first.first} / ${second.first} ms)`);
		const early = await P.page.evaluate(async () => {
			// the rule itself: a screen ended inside 0.3 s was never visible
			const d = document.createElement('div');
			d.id = 'tp-load';
			document.getElementById('tp-load')?.remove();
			document.body.appendChild(d);
			const seen = [];
			for (let i = 0; i < 5; i++) {
				seen.push(getComputedStyle(d).visibility);
				await new Promise((r) => setTimeout(r, 50));
			}
			await new Promise((r) => setTimeout(r, 200));
			seen.push(getComputedStyle(d).visibility);
			return seen;
		});
		check(early.slice(0, 5).every((v) => v === 'hidden') && early.at(-1) === 'visible', `5.2 the screen is not visible for its first 0.3 s, then it is (${early.join(', ')})`);
		await P.close();
	}

	// ------------------------------------------------ 8. the editor's line
	if (only('8')) {
		const E = await h.setupPage(browser, 'E', { context: UPRIGHT });
		await E.page.context().route('**/e2e-scenes/*.tpscene', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: FILES.small }));
		await E.page.context().route('**/library/default/**/*.glb', async (route) => {
			await new Promise((r) => setTimeout(r, /Duck/.test(route.request().url()) ? 3000 : 6000));
			return route.continue().catch(() => {});
		});
		await E.page.evaluate(() => {
			const w = /** @type {any} */ (window);
			w.__line = [];
			w.__lineTimer = setInterval(() => {
				const el = document.querySelector('#scene-load-bar');
				if (el) w.__line.push({ text: el.querySelector('.scene-load-text')?.textContent ?? '', step: el.getAttribute('data-step'), inChrome: !!el.closest('#editor-chrome'), playing: el.classList.contains('playing'), w: [...el.querySelectorAll('.scene-load-parts b')].map((b) => (b.classList.contains('moving') ? 'm' : parseFloat(/** @type {any} */ (b.firstChild).style.width) || 0)) });
			}, 50);
			void window.__tp.test.v1.sceneTemplates.loadRemoteScene({ slug: 'bay', title: 'Coral Test Bay', sceneUrl: '/e2e-scenes/small.tpscene' });
		});
		await h.eventually(() => E.page.evaluate(() => /** @type {any} */ (window).__line.some((/** @type {any} */ x) => /^Loading objects \d+ of \d+$/.test(x.text))), (v) => v, '8.1 the editor shows one slim line: "Loading objects a of b"', 60000);
		if (SHOTS) await E.page.screenshot({ path: path.join(SHOTS, 'e2e-8-editor-line-upright.png') }).catch(() => {});
		const usable = await E.page.evaluate((r) => {
			const s = window.__tp.test.v1;
			const el = /** @type {HTMLElement} */ (document.querySelector('#scene-load-bar'));
			return { events: getComputedStyle(el).pointerEvents, held: eval(r)(s.loadHold.loadHeld), paused: eval(r)(s.flowStore.flowPaused).paused, tall: Math.round(el.getBoundingClientRect().height) };
		}, read);
		check(usable.events === 'none' && usable.held === false && usable.paused === false && usable.tall <= 32, `8.2 the view and the tools stay usable: the line takes no press, nothing is held (${JSON.stringify(usable)})`);
		// Play from the editor before all is there: the same line, for the player
		await E.page.evaluate(() => window.__tp.test.v1.playMode.requestPlay({ flat: true }));
		await playing(E.page, '8.3 (premise) Play started from the editor while the far model is still loading');
		const inPlay = await E.page.evaluate(() => {
			const el = document.querySelector('#scene-load-bar');
			const chrome = document.querySelector('#editor-chrome');
			return { line: el?.querySelector('.scene-load-text')?.textContent ?? null, visible: !!el && getComputedStyle(el).visibility === 'visible' && el.getBoundingClientRect().height > 0, chromeHidden: !chrome || getComputedStyle(chrome).display === 'none' || chrome.classList.contains('hidden') };
		});
		check(inPlay.visible && inPlay.chromeHidden && /^Loading objects \d+ of \d+$/.test(inPlay.line ?? ''), `8.4 in Play the line is still there for the player, the editor's own chrome is not (${JSON.stringify(inPlay)})`);
		await h.leavePlay(E).catch(() => {});
		await h.eventually(() => E.page.evaluate(() => !document.querySelector('#scene-load-bar')), (v) => v, '8.5 the line goes by itself when all is there', 60000);
		const line = await E.page.evaluate(() => {
			const w = /** @type {any} */ (window);
			clearInterval(w.__lineTimer);
			return w.__line;
		});
		const objs = line.map((/** @type {any} */ x) => x.text.match(/^Loading objects (\d+) of (\d+)$/)).filter(Boolean).map((/** @type {any} */ m) => [Number(m[1]), Number(m[2])]);
		check(objs.length > 3 && rises(objs.map((/** @type {any} */ m) => m[0])) && objs.every((/** @type {any} */ m) => m[1] === TOTAL), `8.6 its numbers only rise, of ${TOTAL} (${objs[0]} .. ${objs.at(-1)})`);
		check([0, 1, 2].every((i) => rises(line.map((/** @type {any} */ x) => x.w[i]).filter((/** @type {any} */ v) => v !== 'm'))), '8.7 no piece of its bar runs backwards');
		check(line.every((/** @type {any} */ x) => !x.inChrome), '8.8 the line lives outside the editor chrome (Play hides that)');
		check(line.filter((/** @type {any} */ x) => x.step === 'objects').every((/** @type {any} */ x) => x.w[2] === 0), '8.9 the third piece is empty until its turn');
		await h.closePeer(E).catch(() => {});
	}

	// ------------------------------------------------ 9. a guest's line
	if (only('9')) {
		const B = await h.setupPage(browser, 'B');
		const cdp = await B.page.context().newCDPSession(B.page);
		await B.page.evaluate(() => {
			const w = /** @type {any} */ (window);
			w.__views = [];
			window.__tp.test.v1.loadHold.loadView.subscribe((/** @type {any} */ v) => v && w.__views.push({ step: v.step, line: v.line, done: v.done, total: v.total }));
		});
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
		await h.connect(B, A);
		await h.eventually(() => B.page.evaluate((r) => eval(r)(window.__tp.test.v1.objectsGroup).children.length, read), (n) => n >= TOTAL, '9.0 (premise) the guest has the host\'s objects', 120000);
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
		await B.page.waitForTimeout(1500);
		const views = await B.page.evaluate(() => /** @type {any} */ (window).__views);
		const objs = views.filter((/** @type {any} */ v) => v.step === 'objects');
		console.log('  9: guest lines ' + JSON.stringify([...new Set(views.map((/** @type {any} */ v) => v.line))].slice(0, 12)));
		check(objs.length >= 1 && objs.every((/** @type {any} */ v) => /^Loading objects \d+ of \d+$/.test(v.line) && v.total > 0 && v.done <= v.total), `9.1 a guest's line counts what the host sends (${objs.length} updates, ${objs[0]?.line} .. ${objs.at(-1)?.line})`);
		check(rises(objs.map((/** @type {any} */ v) => v.done)), '9.2 its count only rises');
		check(await B.page.evaluate((r) => eval(r)(window.__tp.test.v1.loadHold.loadView) === null, read), '9.3 the line is gone when the guest has everything');
	}

	// ------------------------------------------------ 10. the connected AI reads the same line
	// AI: the existing tool `status` (read): `loadingLine` while the scene arrives, gone after.
	if (only('10')) {
		const BASE = h.URL.replace(/\/+$/, '');
		// a scene big enough that its arrival spans several status answers
		const held = await A.page.evaluate(() => {
			const s = window.__tp.test.v1;
			/** @type {any} */ let g;
			s.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
			for (let i = 0; i < 1600; i++) {
				s.commandsHandler.sceneCommand('/create box');
				const b = g.children.at(-1);
				b.name = 'Crate ' + i;
				b.position.set(-40 + (i % 40) * 2, 1, 10 + Math.floor(i / 40) * 2);
				b.updateMatrixWorld(true);
			}
			return g.children.length;
		});
		await A.page.waitForTimeout(1500);
		console.log(`  10: the host holds ${held} objects`);
		const J = await startBridge([BASE + '/#' + A.id], () => {});
		try {
			// the host lets it in once the AI's page answers, so the scene arrives while the AI is asking. Let in at once, a
			// loaded machine had the whole scene in before the page's first answer: no answer could carry the line
			/** @type {Promise<void> | null} */
			let approved = null;
			/** @type {any[]} */
			const seen = [];
			let last = null;
			const t0 = Date.now();
			const until = t0 + 150000;
			let quiet = 0;
			while (Date.now() < until && quiet < 10) {
				try {
					last = json(await call(J.client, 'status'));
				} catch {
					await new Promise((r) => setTimeout(r, 100));
					continue;
				}
				// the package's answer carries the page's own status under `session`
				const sess = last.session ?? {};
				if (last.session) approved ??= h.approveButton(A.page).click({ timeout: 120000 });
				seen.push({ t: Date.now() - t0, joined: last.joined, loading: sess.loading, objects: sess.objects, line: sess.loadingLine ?? null });
				quiet = last.joined && sess.loading === false && !sess.loadingLine ? quiet + 1 : 0;
				await new Promise((r) => setTimeout(r, quiet ? 100 : 5));
			}
			await approved;
			if (process.env.LS_DEBUG) {
				/** @type {any[]} */
				const runs = [];
				for (const x of seen) {
					const k = JSON.stringify([x.joined, x.loading ?? null, x.objects ?? null, x.line]);
					if (runs.at(-1)?.k === k) runs.at(-1).n++;
					else runs.push({ k, n: 1, t: x.t });
				}
				console.log('  10 debug: ' + runs.map((r) => `${r.t}ms ${r.k} x${r.n}`).join(' | ').slice(0, 2500));
			}
			const lines = seen.map((x) => x.line).filter(Boolean);
			console.log(`  10: ${seen.length} status answers, lines ${JSON.stringify([...new Set(lines)].slice(0, 12))}`);
			check(last?.joined === true, '10.0 (premise) the AI is in the session');
			check(lines.length >= 1 && lines.every((/** @type {string} */ l) => /^(Loading|Loading objects \d+ of \d+|Getting the picture ready)$/.test(l)), `10.1 status carries the line a person reads while the scene arrives (${lines.length} answers with a line, first "${lines[0]}")`);
			const counts = lines.map((/** @type {string} */ l) => Number(/^Loading objects (\d+) of/.exec(l)?.[1] ?? NaN)).filter((n) => !Number.isNaN(n));
			check(rises(counts), '10.2 its count only rises');
			check(last?.session?.loading === false && !('loadingLine' in last.session) && !('notLoaded' in last.session), '10.3 nothing loads: the answer has no loadingLine and no notLoaded');
		} finally {
			await bounded(J.client.close().catch(() => {}), 10000);
			try {
				if (J.transport.pid) process.kill(J.transport.pid);
			} catch {}
		}
	}

	// ------------------------------------------------ 11. the drawn screen's own file cannot load
	/** nothing of the screen is in the way: hidden, and the start card is what a press reaches */
	const wayFree = async (/** @type {any} */ P, /** @type {string} */ n) => {
		await h.eventually(() => P.page.evaluate(() => !!(/** @type {any} */ (window).__tp?.test) && document.getElementById('tp-load')?.hidden === true), (v) => v === true, `${n}.1 the full screen is gone though nothing drew it`, 60000);
		const now = await heldNow(P.page);
		check(now?.held === false && now.paused?.paused === false && !now.covered, `${n}.2 the hold and our pause are lifted and the start card is free (${JSON.stringify(now)})`);
		await P.page.click('#embed-play', { timeout: 10000 }).catch(() => {});
		await playing(P.page, `${n}.3 Play on the start card plays`);
	};
	if (only('11')) {
		const P = await playPage('11', { context: UPRIGHT, file: 'small', noScreenFile: true });
		await h.eventually(() => Promise.resolve(P.refused.n), (v) => v > 0, '11.0 (premise) the page asked for the drawn screen\'s file and was refused', 120000);
		const html = await P.page.content();
		const built = /_app\/immutable\//.test(html) && !/@vite\/client/.test(html);
		if (built) {
			const card = P.page.getByText('A new version is ready').first();
			await h.eventually(() => card.count(), (v) => v > 0, '11.4 the Reload notice is there', 20000);
			if (!(await card.count()) || process.env.LS_DEBUG)
				console.log('  11 why: ' + JSON.stringify(await P.page.evaluate(() => {
					const w = /** @type {any} */ (window);
					return {
						up: w.__tpAppUp ?? null,
						bootCard: !!document.getElementById('stale-boot'),
						online: navigator.onLine,
						retry: { ...(w.__tp?.test?.v1?.chunkReload?.chunkReloadDebug ?? {}) },
						notice: [...document.querySelectorAll('[role=alert],[role=status]')].map((e) => (e.textContent ?? '').trim().slice(0, 60)).filter(Boolean)
					};
				})) + `, refused ${P.refused.n}`);
			// its text lets presses through to the view: what must be reachable is its Reload button
			const reload = P.page.getByRole('button', { name: 'Reload', exact: true }).first();
			const top = () =>
				reload
					.evaluate((/** @type {HTMLElement} */ el) => {
						const b = el.getBoundingClientRect();
						const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
						return { seen: !!at && (el === at || el.contains(at) || at.contains(el)), under: !!at?.closest('#tp-load'), at: at ? `${at.tagName}#${at.id}.${String(at.className).slice(0, 40)}` : null, box: [b.left, b.top, b.width, b.height].map(Math.round) };
					})
					.catch(() => null);
			await h.eventually(top, (v) => v?.seen === true && v.under === false, '11.5 the Reload notice is seen and its Reload button can be pressed: nothing lies over it', 15000);
			if (process.env.LS_DEBUG) console.log('  11 debug: ' + JSON.stringify(await top()));
			await P.shot('e2e-11-reload-notice.png');
		} else console.log('  SECTION NOT RUN 11.4-11.5: the Reload notice comes from a built app\'s chunk retry (npm run build, then scripts/serve-build.cjs)');
		await wayFree(P, '11');
		await P.close();
	}

	// ------------------------------------------------ 12. the drawn screen fails while it starts
	if (only('12')) {
		const P = await playPage('12', { context: UPRIGHT, file: 'small', brokenMarkup: true });
		await h.eventually(() => P.page.evaluate(() => !!document.getElementById('tp-load') && !document.querySelector('#tp-load .bar')), (v) => v === true, '12.0 (premise) the page\'s screen has no bar', 60000);
		await wayFree(P, '12');
		await P.close();
	}

	// ------------------------------------------------ 13 + 14. the editor's line ends where the usual view does not draw
	/**
	 * the editor loads the small scene while `prepare` holds; the line must end by itself.
	 * @param {string} n @param {any} br @param {(page: any) => Promise<string | null>} prepare the state's name, or null = not to be had here
	 * @param {(page: any) => Promise<boolean>} still is the state still there?
	 */
	const lineEnds = async (n, br, prepare, still) => {
		const E = await h.setupPage(br, 'E' + n, { context: { viewport: { width: 1440, height: 900 } } });
		await E.page.context().route('**/e2e-scenes/*.tpscene', (route) => route.fulfill({ status: 200, contentType: 'application/octet-stream', body: FILES.small }));
		const what = await prepare(E.page);
		if (!what) return h.closePeer(E).catch(() => {});
		await E.page.evaluate(() => {
			const w = /** @type {any} */ (window);
			w.__line = [];
			w.__lineTimer = setInterval(() => {
				const el = document.querySelector('#scene-load-bar');
				w.__line.push({ t: performance.now(), text: el ? (el.querySelector('.scene-load-text')?.textContent ?? '') : null });
			}, 50);
			void window.__tp.test.v1.sceneTemplates.loadRemoteScene({ slug: 'bay', title: 'Coral Test Bay', sceneUrl: '/e2e-scenes/small.tpscene' });
		});
		await h.eventually(() => E.page.evaluate(() => /** @type {any} */ (window).__line.some((/** @type {any} */ x) => x.text === 'Getting the picture ready')), (v) => v, `${n}.1 (premise) ${what}: the line reaches "Getting the picture ready"`, 90000);
		check(await still(E.page), `${n}.2 (premise) ${what} still holds while the line stands`);
		await h.eventually(() => E.page.evaluate((r) => !document.querySelector('#scene-load-bar') && eval(r)(window.__tp.test.v1.loadHold.loadView) === null, read), (v) => v, `${n}.3 ${what}: the line goes by itself (what the AI reads goes with it)`, 30000);
		const line = await E.page.evaluate(() => {
			const w = /** @type {any} */ (window);
			clearInterval(w.__lineTimer);
			return w.__line;
		});
		const pic = line.filter((/** @type {any} */ x) => x.text === 'Getting the picture ready');
		const stood = pic.length ? (pic[pic.length - 1].t - pic[0].t) / 1000 : -1;
		check(stood >= 0 && stood <= 6, `${n}.4 "Getting the picture ready" stands a few seconds at most (${stood.toFixed(1)} s)`);
		check(await still(E.page), `${n}.5 (premise) ${what} held to the end`);
		await h.closePeer(E).catch(() => {});
	};
	const cinematicMode = (/** @type {any} */ page) => page.evaluate((r) => eval(r)(window.__tp.test.v1.cinematicState.cinematicState).mode, read);
	if (only('13')) {
		// this machine's graphics card, as the Cinematic suites ask for it (cinematic-fx.test.cjs)
		const gpu = await h.launch({ args: [...(process.env.E2E_GPU === '1' ? h.GPU_ARGS : []), ...h.WEBGPU_ARGS] });
		await lineEnds(
			'13',
			gpu,
			async (page) => {
				const offered = await page.evaluate(async () => !!navigator.gpu && (await window.__tp.test.v1.cinematicState.probeCinematic()));
				if (offered) {
					await page.evaluate(async () => {
						await window.__tp.test.v1.cinematicState.setCinematicQuality('basic');
						await window.__tp.test.v1.cinematicState.setCinematic(true, false);
					});
					await h.eventually(() => cinematicMode(page), (v) => v === 'on', '13.0 (premise) the Cinematic view is on', 120000);
					if ((await cinematicMode(page)) === 'on') return 'Cinematic on';
				}
				const why = await page.evaluate((r) => (navigator.gpu ? '' : 'no navigator.gpu; ') + eval(r)(window.__tp.test.v1.cinematicState.cinematicState).why, read).catch(() => '');
				console.log(`  SECTION NOT RUN 13: the Cinematic view is not to be had in this browser (WebGPU with a real graphics card; ${why || 'no reason given'})`);
				return null;
			},
			async (page) => (await cinematicMode(page)) === 'on'
		);
		await gpu.close().catch(() => {});
	}
	if (only('14')) {
		const covered = (/** @type {any} */ page) => page.evaluate(() => window.__tp.test.v1.pipViews.pipViewsDebug().mainCovered === true);
		await lineEnds(
			'14',
			browser,
			async (page) => {
				await page.evaluate(async () => {
					const s = window.__tp.test.v1;
					// no small view over the window either: nothing draws the scene
					s.viewportPip.viewportPipClosed.set(true);
					s.flowGraphClose.set(false);
					await new Promise((r) => setTimeout(r, 700));
					s.bottomDock.activateDock('flow');
					await new Promise((r) => setTimeout(r, 900));
					s.focusMode.maximizeDockTab('flow');
				});
				await h.eventually(() => covered(page), (v) => v === true, '14.0 (premise) the Flow window is maximized and the view under it is not drawn', 20000);
				return 'the Flow window maximized';
			},
			covered
		);
	}

	await h.finish(browser);
});
