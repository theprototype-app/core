// stale-tab-500: a tab restored or reopened with the PREVIOUS release's page. Its hashed chunks are gone (a static
// host answers 404), and the app's own stale-code notice is in the code that did not load. stale-chunk (54i) and
// stale-deploy-swap cover a tab that had already booted; this one covers the boot.
//
//   1  a normal boot never shows the card
//   2  the route chunks answer 404 (editor `/`, player `/play`): the card with Reload, never "500 Internal Error"
//   3  only the PAGE chunk 404 (the small layout and error chunks keep their names across releases): the case that
//      showed SvelteKit's bare "500 Internal Error"; its error page shows the same card
//   4  the entry chunks 404: the card, not a dead prerendered page
//   5  Reload once the files are served again: the app boots, no card
//   6  a chunk the boot can do without fails before the app is up: the card gives way to the app's own notice
//
// Run (after `npm run build`; the suite starts its own server on APP_URL's port):
//   E2E_PC=pc:8 e2e-slot --remote-only -- bash -c 'APP_URL=https://localhost:5831/ node tests/e2e/stale-boot-card.test.cjs'
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const h = require('./helpers.cjs');

const ROOT = path.resolve(__dirname, '../..');
const BUILD = process.env.STALE_BUILD_DIR || path.join(ROOT, 'build');

h.run(async () => {
	if (!fs.existsSync(path.join(BUILD, 'index.html'))) h.fixtureMissing('build (npm run build first)');
	const origin = new URL(h.URL).origin;
	const server = spawn(process.execPath, [path.join(ROOT, 'scripts/serve-build.cjs'), '--port', new URL(h.URL).port || '443', '--dir', BUILD], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
	const stop = () => server.exitCode === null && server.kill();
	process.on('exit', stop);
	await new Promise((resolve) => {
		server.stdout.on('data', (d) => String(d).includes('serve-build:') && resolve(null));
		setTimeout(resolve, 5000);
	});

	try {
		const browser = await h.launch();

		/** one tab whose requests matching `gone` answer 404 until `heal()` @param {string} route @param {RegExp | null} gone */
		const open = async (route, gone) => {
			// no service worker: its fetches would pass these routes by
			const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' });
			const page = await context.newPage();
			let broken = !!gone;
			let missed = 0;
			if (gone) {
				await page.route(gone, (/** @type {any} */ r) => {
					if (!broken) return r.continue();
					missed++;
					return r.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' });
				});
			}
			await page.goto(origin + route);
			return { context, page, missed: () => missed, heal: () => (broken = false) };
		};
		const state = (/** @type {any} */ page) =>
			page.evaluate(() => {
				const card = document.getElementById('stale-boot');
				const button = card?.querySelector('button');
				const r = button?.getBoundingClientRect();
				return {
					cards: document.querySelectorAll('#stale-boot').length,
					text: card?.textContent ?? '',
					// the press lands on the card's own button: nothing (SvelteKit's error page included) is over it
					onTop: !!r && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === button,
					seen: document.body.innerText,
					// SvelteKit 3.5 draws its own "500 Internal Error" page UNDER the card: is any of it in sight?
					errorShows: [...document.querySelectorAll('body *')].some((el) => {
						if (card?.contains(el) || ![...el.childNodes].some((n) => n.nodeType === 3 && /Internal Error/.test(n.textContent ?? ''))) return false;
						const b = el.getBoundingClientRect();
						return b.width > 0 && b.height > 0 && !card?.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
					}),
					appUp: !!(/** @type {any} */ (window).__tpAppUp)
				};
			});
		const settled = async (/** @type {any} */ page) => {
			await page.waitForSelector('#stale-boot', { timeout: 20000 }).catch(() => {});
			await page.waitForTimeout(1500); // SvelteKit's error page renders after the first failure
			return state(page);
		};

		// ---- 1. a normal boot
		for (const route of ['/', '/play']) {
			const tab = await open(route, null);
			await tab.page.waitForFunction(() => !!(/** @type {any} */ (window).__tpAppUp), null, { timeout: 60000 }).catch(() => {});
			await tab.page.waitForTimeout(1500);
			const s = await state(tab.page);
			h.check(s.appUp && s.cards === 0, `1 ${route} boots normally: the app is up and there is no card (up ${s.appUp}, cards ${s.cards})`);
			await tab.context.close();
		}

		// ---- 2..4. the old page, its files gone
		const cases = [
			['2 route chunks gone', '/', /\/_app\/immutable\/nodes\//],
			['2 route chunks gone', '/play', /\/_app\/immutable\/nodes\//],
			['3 page chunk gone', '/', /\/_app\/immutable\/nodes\/(?![01]\.)/],
			['3 page chunk gone', '/play', /\/_app\/immutable\/nodes\/(?![01]\.)/],
			['4 entry chunks gone', '/', /\/_app\/immutable\/entry\//]
		];
		let last;
		for (const [name, route, gone] of /** @type {[string, string, RegExp][]} */ (cases)) {
			const tab = await open(route, gone);
			const s = await settled(tab.page);
			h.check(tab.missed() > 0, `${name} (${route}): premise, ${tab.missed()} requests answered 404`);
			h.check(s.cards === 1 && /Reload/.test(s.text), `${name} (${route}): one card with Reload (cards ${s.cards}: "${s.text}")`);
			h.check(s.onTop && !s.errorShows, `${name} (${route}): the card is on top, its button takes the press (page text: ${JSON.stringify(s.seen.slice(0, 80))})`);
			if (last) await last.context.close();
			last = tab;
		}

		// ---- 5. Reload, with the files served again
		if (last) {
			last.heal();
			await last.page.click('#stale-boot button').catch(() => {});
			await last.page.waitForFunction(() => !!(/** @type {any} */ (window).__tpAppUp), null, { timeout: 60000 }).catch(() => {});
			const s = await state(last.page);
			h.check(s.appUp && s.cards === 0, `5 Reload boots the app, no card (up ${s.appUp}, cards ${s.cards})`);
			await last.context.close();
		}

		// ---- 6. a failure the boot survives
		for (const route of ['/', '/play']) {
			const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' });
			const page = await context.newPage();
			await page.addInitScript(() => {
				document.addEventListener('DOMContentLoaded', () => {
					window.dispatchEvent(new Event('vite:preloadError'));
					/** @type {any} */ (window).__earlyCard = !!document.getElementById('stale-boot');
				});
			});
			await page.goto(origin + route);
			await page.waitForFunction(() => !!(/** @type {any} */ (window).__tpAppUp), null, { timeout: 60000 }).catch(() => {});
			await page.getByText('A new version is ready').first().waitFor({ state: 'attached', timeout: 15000 }).catch(() => {});
			const early = await page.evaluate(() => /** @type {any} */ (window).__earlyCard);
			const s = await state(page);
			h.check(early === true, `6 ${route} premise: the failure came before the app was up and drew the card`);
			h.check(s.appUp && s.cards === 0 && /A new version is ready/.test(s.seen), `6 ${route} the app is up, the card is gone, its own notice says it (cards ${s.cards})`);
			await context.close();
		}

		await h.finish(browser);
	} finally {
		stop();
	}
});
