// offline-parts-e2e -- PARTS OF THE APP FIRST OPENED WHILE THE NETWORK IS OFF, ON THE BUILT APP (2.11.0).
//
// The page boots with nothing preloaded, goes offline (Playwright setOffline: navigator.onLine is false and every fetch
// fails), and opens parts whose files were never asked for: the Sessions window, the Timeline (a dock window), the Node
// editor, the command palette, the Profiler and the gizmo's orientation chip.
// 1  each stays away quietly: one short note that it opens by itself, no page error, no "A new version is ready" card
// 2  the keyboard is not held by a window that is not there; a load nobody catches is no page error either
// 3  back online, without a press: every part shows, the note goes, and the page was never reloaded
// Counterfactual: on d011fa7b4 (without the fix) 1 and 3 are red.
//
// Run (after `npm run build`): node scripts/serve-build.cjs --port <port>, then
//   APP_URL=https://localhost:<port>/ node tests/e2e/offline-parts.test.cjs
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', {
		context: { viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' },
		storage: { debugFirstUse: 'cold', debugLazyPanels: 'cold', debugPanelPrefetch: 'off' }
	});
	const page = A.page;
	const built = await page.evaluate(() => performance.getEntriesByType('resource').some((e) => e.name.includes('/_app/immutable/')));
	if (!built) return h.fixtureMissing('a built app (scripts/serve-build.cjs): the parts are lazy files only in a build');
	const set = (/** @type {string} */ k, /** @type {any} */ v) => page.evaluate(([k, v]) => window.__tp.test.v1[k].set(v), [k, v]);
	const PARTS = {
		'the Sessions window': '#session-save, #session-total',
		'the Timeline': '#timeline-dock, #timeline-window',
		'the Node editor': '.svelte-flow',
		'the command palette': '#command-palette'
	};
	const shown = () => page.evaluate((p) => Object.entries(p).filter(([, sel]) => document.querySelector(sel)).map(([k]) => k), PARTS);
	const text = (/** @type {string} */ t) => page.getByText(t).count();
	const CHIP = '#gizmo-orient-chip, #gizmo-chip-pill';
	const notes = () => page.locator('[data-toast-id="offline-part"]', { hasText: 'This opens by itself when the network is back' }).count();
	const errors = () => h.pageErrors(A).map((e) => String(e).slice(0, 160));

	await page.evaluate(async () => {
		/** @type {any} */ (window).__samepage = true;
		const p = await window.__tp.test.v1.gizmoPrefs;
		for (const g of ['A', 'B', 'C', 'D']) p.setGizmoChips('compact', g);
	});
	h.check((await shown()).length === 0, `0.1 premise: none of the parts is there yet (${await shown()})`);
	const before = errors().length;

	console.log('\n=== 1. opened while offline ===');
	await page.context().setOffline(true);
	/** @type {string[]} */
	const lost = [];
	page.on('requestfailed', (r) => r.url().includes('/_app/immutable/') && lost.push(r.url().split('/').pop() ?? ''));
	await set('sessionsOpen', true);
	await h.eventually(notes, (n) => n === 1, '1.1 one note: it opens by itself when the network is back', 8000);
	await set('timelineClose', false);
	await set('flowGraphClose', false);
	await page.evaluate(() => {
		const S = window.__tp.test.v1;
		S.commandsHandler.sceneCommand('/create box');
		let g;
		S.objectsGroup.subscribe((/** @type {any} */ v) => (g = v))();
		S.objectActions.selectObject(g.children[g.children.length - 1].uuid, true);
	});
	await set('commandPaletteOpen', true);
	await page.waitForTimeout(3000);
	h.check(lost.length >= 4, `1.2 premise: their files were asked for and lost (${lost.length})`);
	h.check((await shown()).length === 0, `1.3 no part shows (${await shown()})`);
	h.check((await notes()) === 1, '1.4 still one note, not one a part');
	h.check((await text('A new version is ready')) === 0, '1.5 no "A new version is ready" card');

	console.log('\n=== 2. the page goes on ===');
	const key = await page.evaluate(() => {
		let heard = false;
		const on = () => (heard = true);
		window.addEventListener('keydown', on);
		document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'F9', bubbles: true, cancelable: true }));
		window.removeEventListener('keydown', on);
		return heard;
	});
	h.check(key, '2.1 a key still reaches the page while the palette waits');
	await page.evaluate(() => void Promise.reject(new TypeError('Failed to fetch dynamically imported module: https://x/_app/immutable/chunks/none.js')));
	await page.waitForTimeout(500);
	h.check(errors().length === before, '2.2 no page error while offline: ' + JSON.stringify(errors().slice(before, before + 4)));

	console.log('\n=== 3. back online ===');
	await page.context().setOffline(false);
	await h.eventually(shown, (v) => v.length === Object.keys(PARTS).length, '3.1 every part shows by itself', 30000);
	console.log('shown:', JSON.stringify(await shown()));
	await h.eventually(notes, (n) => n === 0, '3.2 the note is gone', 8000);
	// the chip needs a free side of the gizmo: put the windows away first
	for (const [k, v] of /** @type {[string, any][]} */ ([['commandPaletteOpen', false], ['sessionsOpen', false], ['timelineClose', true], ['flowGraphClose', true]])) await set(k, v);
	await h.eventually(() => page.locator(CHIP).count(), (n) => n > 0, "3.3 the gizmo's orientation chip came too, without a new selection", 10000);
	await page.waitForTimeout(12000); // longer than the last retry: nothing gives up late
	h.check(await page.evaluate(() => /** @type {any} */ (window).__samepage === true), '3.4 the page was not reloaded');
	h.check((await text('A new version is ready')) === 0, '3.5 no "A new version is ready" card');
	h.check(errors().length === before, '3.6 no page error: ' + JSON.stringify(errors().slice(before, before + 4)));
	await h.finish(browser);
});
