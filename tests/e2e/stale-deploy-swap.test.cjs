// 80a-fix4-ui aa (fix-batch-3 aa / 54-int): a REAL deployment swap under an open tab. stale-chunk (54i) deletes one
// chunk from the build, so it never sees what a redeploy is: EVERY hashed file renamed, a new index.html and a new
// version.json, the old names answering 404 (Cloudflare Pages serves the active deployment only), and the service
// worker live (sw.js passes everything to the network, so it caches nothing a stale tab could fall back on).
//
//   deployment A = build/ as built; deployment B = a copy of it in which every file under _app/immutable/ has a new
//   name (every reference rewritten) and version.json says a new version. This suite serves `live`, a symlink, with
//   scripts/serve-build.cjs, and swaps it from A to B while a tab of A is open — the atomic switch a deploy is.
//
//   1  the tab of A boots and works; nothing of B was ever fetched
//   2  swap. Ctrl+K (the palette is a lazy chunk since boot-diet-190) closes again with the notice; a question asked
//      now is answered Cancel (its dialog chunk is gone: nothing deleted); the tab opens the Profiler by its toggle
//      (a lazy chunk A never loaded): the old names 404 (its CSS and its JS — a real
//      deploy loses both, and vite's CSS preload fails BEFORE the JS import reaches the one retry, so retries may be
//      0), then ONE sticky "A new version is ready – Reload" — no crash (nothing uncaught but the chunk's own failure,
//      errorReportCore's CHUNK_LOAD_RE), no reload (the window this test marked is still the same one), editor works
//   3  the tab comes back to the foreground (the update check polls version.json): still ONE reload prompt in all,
//      20 s after it showed (110: it stays until the person acts), and no "Unexpected error" card beside it
//   4  Reload: the page is deployment B (its renamed chunks), boots, and the Profiler opens
//
// Run (after `npm run build`; the suite starts its own server on APP_URL's port):
//   e2e-slot --local -- bash -c 'APP_URL=https://localhost:5831/ node tests/e2e/stale-deploy-swap.test.cjs'
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const h = require('./helpers.cjs');

const ROOT = path.resolve(__dirname, '../..');
const BUILD = path.join(ROOT, 'build');
const WORK = path.join(ROOT, 'test-results', 'deploy-swap');
const LIVE = path.join(WORK, 'live');
const B_DIR = path.join(WORK, 'deployment-b');
const TEXT = /\.(html?|m?js|css|json|webmanifest|svg|txt|map)$/i;

/** every file below `dir`, relative @param {string} dir @returns {string[]} */
function walk(dir, base = dir) {
	/** @type {string[]} */
	const out = [];
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) out.push(...walk(p, base));
		else out.push(path.relative(base, p));
	}
	return out;
}

/** deployment B: build/ with every immutable file renamed (and every reference to it), version.json bumped */
function makeDeploymentB() {
	fs.rmSync(B_DIR, { recursive: true, force: true });
	const files = walk(BUILD);
	/** @type {Map<string, string>} old basename -> new basename */
	const rename = new Map();
	for (const f of files) {
		if (!f.startsWith('_app/immutable/')) continue;
		const base = path.basename(f);
		const ext = path.extname(base);
		rename.set(base, base.slice(0, base.length - ext.length) + '-b2' + ext);
	}
	const esc = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	// longest first, so a name that contains another is replaced whole
	const names = [...rename.keys()].sort((a, b) => b.length - a.length);
	const re = names.length ? new RegExp('(?<=[/"\'`])(' + names.map(esc).join('|') + ')(?![A-Za-z0-9_.-])', 'g') : null;
	let rewritten = 0;
	for (const f of files) {
		const src = path.join(BUILD, f);
		const name = path.basename(f);
		const dest = path.join(B_DIR, path.dirname(f), rename.get(name) ?? name);
		fs.mkdirSync(path.dirname(dest), { recursive: true });
		if (TEXT.test(f) && re) {
			let body = fs.readFileSync(src, 'utf8');
			let next = body.replace(re, (m) => /** @type {string} */ (rename.get(m)));
			if (next !== body) rewritten++;
			// a real deploy hashes its own inline boot script into the page's CSP; renaming the chunks it names changes
			// the script, so carry the hash along or the browser refuses B's boot (o22: CSP 'sha256-...' mismatch)
			if (/\.html?$/i.test(f) && next !== body) next = rehashInlineScripts(body, next);
			body = next;
			if (f === 'version.json') {
				const v = JSON.parse(body);
				v.version = String(v.version) + '-swap';
				body = JSON.stringify(v);
			}
			fs.writeFileSync(dest, body);
		} else fs.linkSync(src, dest);
	}
	return { renamed: rename.size, rewritten };
}

/** the CSP hash of every inline <script> body @param {string} html @returns {string[]} */
function inlineScriptHashes(html) {
	return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => crypto.createHash('sha256').update(m[1], 'utf8').digest('base64'));
}

/** swap each inline script's old CSP hash for the new one (pairs by position) @param {string} before @param {string} after */
function rehashInlineScripts(before, after) {
	const was = inlineScriptHashes(before);
	const now = inlineScriptHashes(after);
	let out = after;
	was.forEach((h, i) => {
		if (now[i] && now[i] !== h) out = out.split(`'sha256-${h}'`).join(`'sha256-${now[i]}'`);
	});
	return out;
}

/** point `live` at a deployment, atomically (a rename over the old link) @param {string} target */
function goLive(target) {
	const tmp = LIVE + '.next';
	fs.rmSync(tmp, { force: true });
	fs.symlinkSync(target, tmp);
	fs.renameSync(tmp, LIVE);
}

h.run(async () => {
	if (!fs.existsSync(path.join(BUILD, 'index.html')) || !fs.existsSync(path.join(BUILD, 'version.json'))) {
		h.fixtureMissing('build (npm run build first)');
	}
	fs.mkdirSync(WORK, { recursive: true });
	const made = makeDeploymentB();
	h.check(made.renamed > 50 && made.rewritten > 10, `premise: deployment B renames every immutable file (${made.renamed}) and rewrites the files naming them (${made.rewritten})`);
	const bHtml = fs.readFileSync(path.join(B_DIR, 'index.html'), 'utf8');
	const bHashes = inlineScriptHashes(bHtml);
	h.check(bHashes.length > 0 && bHashes.every((x) => bHtml.includes(`'sha256-${x}'`)), `premise: B's CSP names B's own inline boot script (${bHashes.length} hashed)`);
	const versionA = JSON.parse(fs.readFileSync(path.join(BUILD, 'version.json'), 'utf8')).version;
	goLive(BUILD);

	const port = new URL(h.URL).port || '443';
	const server = spawn(process.execPath, [path.join(ROOT, 'scripts/serve-build.cjs'), '--port', port, '--dir', LIVE], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
	const stop = () => server.exitCode === null && server.kill();
	process.on('exit', stop);
	await new Promise((resolve) => {
		server.stdout.on('data', (d) => String(d).includes('serve-build:') && resolve(null));
		setTimeout(resolve, 5000);
	});

	try {
		const browser = await h.launch();
		const A = await h.setupPage(browser, 'tab', { storage: { 'errorReports:url': 'https://errors.mock.test/community/api/errors' } });
		// 1.99.1 (T99-5): a clean tab now reloads itself ONCE after a stale chunk (stale-chunk C/D cover that). This suite
		// is about the sticky notice, so it spends the session's one automatic reload first.
		await A.page.evaluate(() => sessionStorage.setItem('tp-stale-auto-reload', '1'));
		const page = A.page;
		/** @type {string[]} */
		const uncaught = [];
		page.on('pageerror', (/** @type {any} */ e) => uncaught.push(String(e?.message ?? e)));
		/** @type {string[]} */
		const fetched = [];
		page.on('request', (/** @type {any} */ r) => fetched.push(r.url()));
		/** @type {{url: string, status: number}[]} */
		const missing = [];
		page.on('response', (/** @type {any} */ r) => r.status() === 404 && missing.push({ url: r.url(), status: r.status() }));
		/** @type {string[]} */
		const navigated = [];
		page.on('framenavigated', (/** @type {any} */ f) => f === page.mainFrame() && navigated.push(f.url()));
		// a reload is a NEW window; framenavigated also fires for same-document URL changes (the hash), so mark the window
		const sameWindow = () => page.evaluate(() => /** @type {any} */ (window).__deploySwapMark === true).catch(() => false);
		const reloadPrompts = () =>
			page.evaluate(() => [...document.querySelectorAll('.tp-toast')].filter((t) => /new version/i.test(t.textContent || '')).length);
		const openProfiler = async () => {
			await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
			await page.keyboard.press('ControlOrMeta+k');
			await page.waitForSelector('#command-palette-input', { timeout: 10000 });
			await page.fill('#command-palette-input', '>Profiler');
			await page.waitForTimeout(400);
			await page.keyboard.press('Enter');
		};
		const objects = () =>
			page.evaluate(() => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
				return g.children.length;
			});

		// ---- 1. a tab of A
		const appVersion = await page.evaluate(() => /** @type {any} */ (window).__tp?.test.v1?.appVersion ?? null);
		h.check(!fetched.some((u) => /-b2\.(m?js|css)/.test(u)), `1 the tab is deployment A (version ${versionA}${appVersion ? ', app ' + appVersion : ''}; nothing of B fetched)`);
		const before = await objects();
		await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create box'));
		await page.waitForTimeout(500);
		h.check((await objects()) === before + 1, '1 the tab works before the deploy (a box is created)');

		// ---- 2. the deploy lands; a lazy chunk A never loaded is asked for
		await page.evaluate(() => { /** @type {any} */ (window).__deploySwapMark = true; });
		goLive(B_DIR);
		const firstNav = navigated.length;
		// 2a (191-int, claude:9 option b): since boot-diet-190 the palette is itself a lazy chunk A never loaded, so
		// Ctrl+K is the first thing the deploy breaks: its load fails after the one retry, the palette CLOSES (not left
		// half-open holding every key) and the ONE sticky notice shows. Before 1.91 this suite waited for the palette
		// input here, which a swapped tab can no longer show (the premise went stale with boot-diet-190).
		const paletteFetchedBefore = fetched.some((u) => /CommandPalette[^/]*\.js/.test(u));
		h.check(!paletteFetchedBefore, '2a premise: the tab of A never loaded the palette chunk before the deploy');
		await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
		await page.keyboard.press('ControlOrMeta+k');
		await h.toast(page, 'A new version is ready').first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
		// 110 (claude:9): when the notice went up — row 3 holds the tab past a transient card's 15 s lifetime
		const noticeAt = Date.now();
		await page.waitForFunction(() => !(/** @type {any} */ (window).__tp.test.v1.commandPaletteOpen.get?.() ?? (() => { let o; window.__tp.test.v1.commandPaletteOpen.subscribe((/** @type {any} */ v) => (o = v))(); return o; })()), null, { timeout: 10000 }).catch(() => {});
		const paletteAfter = await page.evaluate(() => {
			let o;
			window.__tp.test.v1.commandPaletteOpen.subscribe((/** @type {any} */ v) => (o = v))();
			return { open: !!o, input: !!document.querySelector('#command-palette-input') };
		});
		const noticeText = await page.evaluate(() => [...document.querySelectorAll('.tp-toast')].map((t) => (t.textContent || '').trim()).filter((t) => /new version/i.test(t)).join(' | '));
		console.log(`  Ctrl+K after the swap: palette ${JSON.stringify(paletteAfter)}, notice text ${JSON.stringify(noticeText)}`);
		h.check(!paletteAfter.open && !paletteAfter.input, `2a Ctrl+K after the deploy: the palette does not stay half-open (${JSON.stringify(paletteAfter)})`);
		h.check(/A new version is ready/.test(noticeText), `2a and the sticky notice is on screen ("${noticeText.slice(0, 120)}")`);
		// keys reach the editor again once the palette closed (the hold drops every key only while it is open)
		await page.keyboard.press('Escape').catch(() => {});

		// 2b (NEW, claude:9): an action that ASKS after the deploy. The confirm dialog is a lazy chunk too (1.90
		// ConfirmModalLazy): its load fails, so the asker must get CANCEL (false) and nothing is deleted, with the same notice
		const askFetchedBefore = fetched.some((u) => /ConfirmModal[^/]*\.js/.test(u));
		const nAsk = await objects();
		const asked = await page.evaluate(async () => {
			const v1 = /** @type {any} */ (window).__tp.test.v1;
			const group = (() => { let g; v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))(); return g; })();
			const victim = group.children[group.children.length - 1];
			const answer = await Promise.race([
				v1.confirmDialog.showConfirm({ title: 'Delete this object?', message: 'deploy-swap 2b', confirmLabel: 'Delete' }),
				new Promise((r) => setTimeout(() => r('no answer in 20 s'), 20000))
			]);
			if (answer === true) victim.parent?.remove(victim);
			let pending;
			v1.confirmDialog.confirmDialog.subscribe((/** @type {any} */ d) => (pending = d))();
			return { answer, pending: !!pending };
		});
		console.log(`  question after the swap: ${JSON.stringify(asked)} (dialog chunk loaded before: ${askFetchedBefore})`);
		h.check(!askFetchedBefore, '2b premise: the tab of A never loaded the confirm dialog before the deploy');
		h.check(asked.answer === false && !asked.pending, `2b a question asked after the deploy is answered CANCEL, none left pending (${JSON.stringify(asked)})`);
		h.check((await objects()) === nAsk, '2b nothing deleted');
		h.check(await h.toastShown(page, 'A new version is ready'), '2b with the same notice on screen');

		// 2c the Profiler (a lazy dock chunk A never loaded) asked for WITHOUT the palette: the menu's own toggle
		await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.panelToggles.togglePanel('profiler')).catch((e) => console.log(`  togglePanel: ${e}`));
		await page.waitForTimeout(3000);
		const dbg = await page.evaluate(() => ({ .../** @type {any} */ (window).__tp.test.v1.chunkReload?.chunkReloadDebug }));
		const lost = missing.filter((m) => /\/_app\/immutable\//.test(m.url));
		console.log(`  after the swap: 404s ${JSON.stringify(lost.map((m) => m.url.split('/').pop()))}, chunkReload ${JSON.stringify(dbg)}`);
		h.check(lost.length >= 1, `2 premise: the old tab's lazy chunk is gone after the deploy (${lost.length} immutable 404s)`);
		h.check(lost.some((m) => /\.js$/.test(m.url)), '2 premise: the lazy chunk\'s JS is gone too, not only its CSS');
		h.check(dbg.notices === 1, `2 ONE notice (${JSON.stringify(dbg)}; retries counts JS imports that reached the retry)`);
		h.check(await h.toastShown(page, 'A new version is ready'), '2 "A new version is ready – Reload" shows');
		h.check(await sameWindow(), `2 the page did not reload by itself (same window; URL changes meanwhile: ${JSON.stringify(navigated.slice(firstNav))})`);
		const crashes = uncaught.filter((m) => !/dynamically imported module|Importing a module script failed|error loading dynamically|unable to preload/i.test(m));
		h.check(crashes.length === 0, `2 no crash: no uncaught error besides the chunk's own (${JSON.stringify(uncaught).slice(0, 300)})`);
		const n2 = await objects();
		await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create sphere'));
		await page.waitForTimeout(500);
		h.check((await objects()) === n2 + 1, '2 the editor still works after the failed chunk (a sphere is created)');

		// ---- 3. back to the foreground: the update check polls version.json (B's says a new version)
		await page.evaluate(() => {
			Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await page.waitForTimeout(2500);
		// 110: the notice is the person's to answer. On the cloud build (the deployed bytes, slower to reach here) it was
		// a 15 s transient card: gone by row 3 in 4 of 5 runs, or leaving under the Reload press (no navigation)
		const held = Date.now() - noticeAt;
		if (held < 20000) await page.waitForTimeout(20000 - held);
		const prompts = await reloadPrompts();
		const cards = await page.evaluate(() => [...document.querySelectorAll('.tp-toast')].map((t) => (t.textContent || '').trim().slice(0, 90)));
		console.log(`  ${Math.round((Date.now() - noticeAt) / 1000)} s after the notice: cards ${JSON.stringify(cards)}`);
		h.check(prompts === 1, `3 one deploy, ONE reload prompt on screen, still there ${Math.round((Date.now() - noticeAt) / 1000)} s after it showed (${prompts})`);
		// 110: a lazy chunk's failed CSS preload IS the stale-deploy case: no generic error card beside the notice
		const generic = cards.filter((t) => /Unexpected error/i.test(t));
		h.check(generic.length === 0, `3 the chunk's own failure raises no "Unexpected error" card (${JSON.stringify(generic)})`);

		// ---- 4. Reload is deployment B
		const reload = page.locator('.tp-toast', { hasText: /new version/i }).getByRole('button', { name: 'Reload' }).first();
		const reloadShown = await reload.isVisible().catch(() => false);
		/** @type {string | null} */
		let pressFailed = null;
		if (reloadShown) await reload.click({ timeout: 5000 }).catch((/** @type {any} */ e) => { pressFailed = String(e?.message ?? e).split('\n')[0]; });
		// 110: ONE press of the notice's own Reload navigates (a fallback page.reload() only keeps the later rows running)
		h.check(reloadShown && !pressFailed, `4 the notice's Reload is on screen and takes the press (shown ${reloadShown}${pressFailed ? ', ' + pressFailed : ''})`);
		if (!reloadShown || pressFailed) await page.reload();
		const afterReload = missing.length;
		const errsBefore = uncaught.length;
		const consoleBefore = (page.__console || []).length;
		const booted = await page
			.waitForFunction(() => !(/** @type {any} */ (window).__deploySwapMark) && window.__tp?.test.v1 && !!window.__tp.test.v1.moduleSDK, null, { timeout: 90000 })
			.then(() => true, () => false);
		if (!booted) {
			console.log(`  B did not boot: url ${page.url()}, 404s ${JSON.stringify(missing.slice(afterReload).map((m) => m.url.split('/').slice(-2).join('/')).slice(0, 12))}, errors ${JSON.stringify(uncaught.slice(errsBefore)).slice(0, 600)}`);
			const facade = await page.evaluate(() => ({ tp: !!window.__tp, test: !!window.__tp?.test, v1: !!window.__tp?.test?.v1, stores: !!(/** @type {any} */ (window).__tp?.test.v1) })).catch((e) => String(e));
			const said = (page.__console || []).slice(consoleBefore).filter((/** @type {any} */ m) => m.type === 'error' || m.type === 'warning').map((/** @type {any} */ m) => m.text.slice(0, 300));
			console.log(`  B facade ${JSON.stringify(facade)}; console errors/warnings after Reload (${said.length}): ${JSON.stringify(said.slice(0, 15))}`);
			await page.screenshot({ path: path.join(WORK, '..', 'deploy-swap-b.png') }).catch(() => {});
		}
		h.check(booted, '4 Reload boots deployment B (a NEW window, the app up)');
		await h.answerRestore(A).catch(() => {});
		const scripts = await page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\/_app\/immutable\//.test(n)));
		h.check(scripts.length > 0 && scripts.every((n) => /-b2\./.test(n)), `4 after Reload the tab runs deployment B (${scripts.length} chunks, all renamed)`);
		await openProfiler();
		await page.waitForSelector('#profiler-import', { timeout: 20000 }).catch(() => {});
		h.check(await page.locator('#profiler-import').isVisible().catch(() => false), '4 and the Profiler opens');
		await h.finish(browser);
	} finally {
		stop();
		fs.rmSync(B_DIR, { recursive: true, force: true });
		fs.rmSync(LIVE, { force: true });
	}
});
