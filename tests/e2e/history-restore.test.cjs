// 1.89.1 (owner report, 1 Dec 2026) — A TAB THAT COMES BACK WITHOUT THE ROUTER'S NOTES.
// The report, from a phone: "TypeError: Cannot set properties of undefined (setting 'scroll')", once from a
// promise, then at every switch to another app. SvelteKit's router keeps a note per history entry
// (sessionStorage 'sveltekit:history-info') and throws when it has to write the scroll position of an entry it
// has no note of. The browser can hand a tab back with its history entries and without that storage (a discarded
// or restored tab, blocked or full storage), and this app keeps a shallow marker entry on top while any window,
// menu or Play is open: such a tab starts ON the marker, closing the window is a Back onto an entry with no
// note, and from then on the next Back throws (the promise) and every hide throws again.
// scripts/kit-history-entry.cjs makes the note on demand.
//
// The tab restore is made here the only way a test can: a reload with a window open, with the router's notes
// removed before any app code runs (an init script). A hide is the real event with the page told it is hidden;
// Back and Forward are the real history. Every error is read from the page's own error events.
const h = require('./helpers.cjs');

const PHONE = {
	viewport: { width: 691, height: 634 },
	deviceScaleFactor: 3.25,
	isMobile: true,
	hasTouch: true,
	userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36'
};
const NOTES = 'sveltekit:history-info';
// before any app code: the armed reload starts without the router's notes (once)
const DROP = () => {
	try {
		if (localStorage.getItem('__dropRouterNotes')) {
			localStorage.removeItem('__dropRouterNotes');
			sessionStorage.removeItem('sveltekit:history-info');
		}
	} catch {
		/* no storage: nothing to drop */
	}
};

h.run(async () => {
	const browser = await h.launch();
	const P = await h.setupPage(browser, 'phone', { context: PHONE, init: DROP });
	const page = P.page;
	/** @type {string[]} */
	const errors = [];
	page.on('pageerror', (e) => errors.push(String(e?.message ?? e).split('\n')[0].slice(0, 140)));
	const scrollErrors = () => errors.filter((m) => /setting 'scroll'/.test(m));
	const stack = () => page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.backStack.backStackState());
	const set = (/** @type {string} */ name, /** @type {any} */ v) => page.evaluate(([n, v]) => /** @type {any} */ (window).__tp.test.v1[n].set(v), [name, v]);
	/** where the browser stands: the router's index on the current entry, its marker, and the indices the notes hold */
	const where = () =>
		page.evaluate((key) => {
			const meta = history.state?.['sveltekit:metadata'];
			let notes = {};
			try {
				notes = JSON.parse(sessionStorage.getItem(key) ?? '{}');
			} catch {
				/* unreadable = none */
			}
			return { index: meta?.historyIndex ?? null, marker: /tpBack/.test(meta?.state ?? ''), notes: Object.keys(notes).map(Number) };
		}, NOTES);
	/** the tab goes to the background and comes back: the router persists on the hidden half */
	const hide = async () => {
		await page.evaluate(() => {
			Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
			window.dispatchEvent(new Event('visibilitychange'));
			document.dispatchEvent(new Event('visibilitychange'));
			delete (/** @type {any} */ (document).visibilityState);
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await page.waitForTimeout(250);
	};
	const paletteCycle = async () => {
		await set('commandPaletteOpen', true);
		await page.waitForTimeout(500);
		await set('commandPaletteOpen', false);
		await page.waitForTimeout(600);
	};

	await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.templatesModalOpen?.set(false));
	await page.waitForTimeout(400);

	// ---- premise: a window is open, its marker is the top history entry, and the router has its notes
	await set('commandPaletteOpen', true);
	await h.eventually(stack, (v) => v.open.length > 0 && v.onTop, 'premise: an open window holds a marker on top of the history');
	await hide();
	const before = await where();
	h.check(before.marker && before.notes.includes(before.index) && before.notes.includes(before.index - 1), `premise: the router has a note for the marker and for the entry under it (${JSON.stringify(before)})`);
	h.check(scrollErrors().length === 0, `premise: no error so far (${JSON.stringify(errors)})`);

	// ---- the tab comes back without the router's notes: same history, the marker still on top
	await page.evaluate(() => localStorage.setItem('__dropRouterNotes', '1'));
	await h.freshReload(P);
	await h.answerRestore(P, 'dismiss', 3000).catch(() => false);
	await page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.templatesModalOpen?.set(false));
	await page.waitForTimeout(800);
	const back0 = await where();
	h.check(back0.index === before.index && back0.marker, `the restored tab stands on the old marker entry (${JSON.stringify(back0)})`);
	await hide();
	const back1 = await where();
	h.check(!back1.notes.includes(before.index - 1), `premise: the router has no note of the entry under the marker (${JSON.stringify(back1.notes.map((n) => n - before.index))} relative to the marker)`);
	h.check(scrollErrors().length === 0, `a hide on the marker is quiet (${JSON.stringify(scrollErrors())})`);

	// ---- Back onto the entry with no note (what closing the restored window does), then the report's two throws
	await page.evaluate(() => history.back());
	await page.waitForTimeout(900);
	const on = await where();
	h.check(on.index === before.index - 1 && !on.marker, `Back lands on the entry under the marker (${JSON.stringify({ index: on.index - before.index, marker: on.marker })})`);
	await hide();
	h.check(scrollErrors().length === 0, `switching to another app there throws nothing (${JSON.stringify(scrollErrors())})`);
	const noted = await where();
	h.check(noted.notes.includes(on.index), `...and the router now has a note of that entry (${JSON.stringify(noted.notes.map((n) => n - before.index))} relative to the marker)`);
	await page.evaluate(() => history.forward());
	await page.waitForTimeout(900);
	h.check(scrollErrors().length === 0, `Forward from there throws nothing: the report's first error, from a promise (${JSON.stringify(scrollErrors())})`);
	await page.waitForTimeout(600);

	// ---- the app carries on: a window opens with its marker, Back closes it, hides stay quiet
	await paletteCycle();
	await set('commandPaletteOpen', true);
	await h.eventually(stack, (v) => v.open.includes('command-palette') && v.onTop, 'a window opened after that joins the Back stack with its marker on top');
	await page.evaluate(() => history.back());
	await h.eventually(() => page.locator('#command-palette').first().isVisible().catch(() => false), (v) => v === false, 'Back closes it');
	await page.waitForTimeout(500);
	const end = await stack();
	h.check(end.open.length === 0 && !end.marker, `the Back stack is empty again (${JSON.stringify(end)})`);
	await hide();
	await hide();
	h.check(scrollErrors().length === 0, `two more switches to another app: no "setting 'scroll'" error at all (${JSON.stringify(scrollErrors())})`);
	h.check(errors.length === 0, `no page error of any kind in the whole run (${JSON.stringify(errors.slice(0, 4))})`);
	await h.finish(browser);
});
