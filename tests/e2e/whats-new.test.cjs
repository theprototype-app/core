// RW (ship-qa B1/B4) — the first-visit welcome overlay and the what's-new badge.
// Single page, no signaling needed. This suite deliberately does NOT use
// h.setupPage: that helper pre-sets `hasSeenWelcome` so every OTHER suite runs
// without the overlay in the way, and the whole point here is the first-visit path.
const h = require('./helpers.cjs');

/** Fresh context with debug stores but a virgin first-run state. */
async function firstVisitPage(browser, seed) {
	const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
	await ctx.addInitScript((seed) => {
		localStorage.setItem('debugStores', 'true');
		localStorage.setItem('hasSeenDisclaimer', 'true');
		// seeds are INITIAL values only: addInitScript re-runs on every navigation, so
		// overwriting here would undo what the app itself wrote before a reload.
		if (seed)
			for (const [k, v] of Object.entries(seed)) {
				if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
			}
	}, seed || null);
	const page = await ctx.newPage();
	page.on('pageerror', (err) => console.log('[pageerror] ' + err.stack));
	await page.goto(h.URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
	// the suite's 4th page boots slowly on a loaded box (options are waitForFunction's THIRD argument)
	await page.waitForFunction(() => window.__tp?.test.v1 && !!window.__tp.test.v1.whatsNew, null, { timeout: 150000 });
	await page.waitForTimeout(600);
	return { ctx, page };
}

h.run(async () => {
	const browser = await h.launch();

	// --- first visit: the welcome overlay --------------------------------------
	const A = await firstVisitPage(browser);
	h.check(await A.page.locator('#welcome-overlay').isVisible(), 'RW: first visit opens the welcome overlay');
	h.check(
		(await A.page.locator('#welcome-overlay').innerText()).includes('peer'),
		'RW: overlay explains the peer-to-peer pitch'
	);

	// the version line comes from the V1 vite define (…-dev off the dev server)
	const verText = await A.page.locator('#welcome-overlay .welcome-ver').innerText();
	h.check(/\d+\.\d+\.\d+(-dev)? \(([0-9a-f]{7,}|unknown)\)/.test(verText), 'RW: overlay shows the baked version (' + verText + ')');

	// "Start building" closes it and remembers that
	await A.page.locator('#welcome-start').click();
	await A.page.waitForTimeout(300);
	h.check(!(await A.page.locator('#welcome-overlay').isVisible()), 'RW: Start building closes the overlay');
	h.check(
		(await A.page.evaluate(() => localStorage.getItem('hasSeenWelcome'))) === 'true',
		'RW: closing records hasSeenWelcome'
	);

	// first visit also counts the current version as seen, so no update badge can
	// fire on top of the welcome
	const seenAfterWelcome = await A.page.evaluate(() => localStorage.getItem('lastSeenVersion'));
	h.check(!!seenAfterWelcome, 'RW: first visit marks the current version seen (' + seenAfterWelcome + ')');
	h.check(
		!(await A.page.locator('#logo-menu .update-dot').isVisible().catch(() => false)),
		'RW: no update dot on a first visit'
	);

	// --- second visit: nothing greets the user ---------------------------------
	await h.freshReload(A, { atLeast: 90000, ready: () => window.__tp?.test.v1 && !!window.__tp.test.v1.whatsNew });
	await A.page.waitForTimeout(600);
	h.check(!(await A.page.locator('#welcome-overlay').isVisible()), 'RW: a returning user gets no overlay');
	await A.ctx.close();

	// --- a returning user on a NEW version: badge + toast, never a modal -------
	const B = await firstVisitPage(browser, { hasSeenWelcome: 'true', lastSeenVersion: '0.0.0-old' });
	h.check(!(await B.page.locator('#welcome-overlay').isVisible()), 'RW: version change shows no boot modal');
	h.check(await B.page.locator('#logo-menu .update-dot').isVisible(), 'RW: version change dots the logo menu');
	h.check(
		(await B.page.locator('.tp-toast-text').first().innerText()).includes('Updated to'),
		'RW: version change toasts once'
	);

	// the toast action opens the changelog window and clears the badge. Target the
	// toast's own action button — the sidebar has a "What's new" row with the same label.
	await B.page.locator('.tp-toast .tp-toast-action', { hasText: "What's new" }).first().click();
	await B.page.waitForTimeout(400);
	h.check(await B.page.locator('#whats-new-window').isVisible(), 'RW: the toast action opens the changelog window');
	const body = await B.page.locator('#whats-new-window .wn-body').innerText();
	// 2.0 DOCS-24: the app ships the newest part of the changelog only, so look for this build's own release
	h.check(body.includes(require('../../package.json').version), 'RW: changelog renders the release heading');
	h.check(body.length > 400, 'RW: changelog renders real content (' + body.length + ' chars)');
	// markdown was parsed into real elements, not dumped raw
	const wn = B.page.locator('#whats-new-window .wn-body');
	h.check(
		(await wn.locator('li').count()) > 3 &&
			(await wn.locator('h2').count()) >= 1 &&
			(await wn.locator('strong').count()) >= 1 &&
			!body.includes('**'),
		'RW: markdown is rendered (headings, bullets, bold — no raw ** left)'
	);
	// maintainer HTML comments never reach the user-facing window
	h.check(!body.includes('<!--') && !body.includes('maintainer notes'), 'RW: HTML comments are stripped');
	h.check(
		!(await B.page.locator('#logo-menu .update-dot').isVisible().catch(() => false)),
		'RW: opening the changelog clears the dot'
	);
	const seen = await B.page.evaluate(() => localStorage.getItem('lastSeenVersion'));
	h.check(seen && seen !== '0.0.0-old', 'RW: opening the changelog marks this version seen (' + seen + ')');

	// --- the changelog window folds per RELEASE -------------------------------
	// The file grows with every release, so the window opens on the newest one and
	// keeps the history behind its heading. <details> does the folding, so keyboard
	// and screen readers get it without any open/closed state of ours.
	const folds = await B.page.evaluate(() => {
		const sections = [...document.querySelectorAll('#whats-new-window details.wn-release:not(.wn-cloud)')];
		return {
			count: sections.length,
			first: sections[0]?.querySelector('h2')?.textContent?.trim() ?? '',
			open: sections.map((s) => s.open),
			bullets: sections[0]?.querySelectorAll('li').length ?? 0
		};
	});
	// The cloud plugin's own section (production) is open by design and sits first: whats-new-cloud covers it, so the
	// release folds skip it (:not(.wn-cloud)).
	// From 2.0 the app ships only the 2.x releases plus an "Older releases" link section (changelogTrim.js),
	// so the first 2.x build shows two sections; a 1.x build kept three releases and the link.
	h.check(folds.count >= 2, `RW: one foldable section per release (${folds.count})`);
	h.check(
		folds.open[0] === true && folds.open.slice(1).every((o) => o === false),
		`RW: the newest release is open, the rest folded (${JSON.stringify(folds.open)})`
	);
	h.check(
		folds.bullets > 0,
		`RW: the open release still renders its bullets (${folds.bullets} in "${folds.first}")`
	);
	await B.page.evaluate(() =>
		/** @type {any} */ (
			document.querySelectorAll('#whats-new-window details.wn-release:not(.wn-cloud)')[1]
		).querySelector('summary').click()
	);
	await B.page.waitForTimeout(250);
	h.check(
		await B.page.evaluate(
			() =>
				/** @type {any} */ (
					document.querySelectorAll('#whats-new-window details.wn-release:not(.wn-cloud)')[1]
				).open
		),
		'RW: clicking an older heading expands that release'
	);

	// Esc closes the window
	await B.page.locator('#whats-new-window').press('Escape');
	await B.page.waitForTimeout(250);
	h.check(!(await B.page.locator('#whats-new-window').isVisible()), 'RW: Esc closes the changelog window');

	// a reload no longer nags
	await h.freshReload(B, { atLeast: 90000, ready: () => window.__tp?.test.v1 && !!window.__tp.test.v1.whatsNew });
	await B.page.waitForTimeout(600);
	h.check(
		!(await B.page.locator('#logo-menu .update-dot').isVisible().catch(() => false)),
		'RW: the update cue does not come back after being seen'
	);

	// --- the logo menu always has a way back ----------------------------------
	await B.page.locator('#logo-menu').click();
	await B.page.waitForTimeout(250);
	await B.page.locator('#open-version').click();
	await B.page.waitForTimeout(350);
	h.check(await B.page.locator('#whats-new-window').isVisible(), 'RW: the logo menu reopens the changelog (the version beside Settings, uir-polish C2)');

	// --- the "announce new versions" setting silences the cue -----------------
	const C = await firstVisitPage(browser, {
		hasSeenWelcome: 'true',
		lastSeenVersion: '0.0.0-old',
		showWhatsNewNotice: 'false'
	});
	h.check(
		!(await C.page.locator('#logo-menu .update-dot').isVisible().catch(() => false)),
		'RW: announce-off means no dot on a new version'
	);
	// no UPDATE toast (unrelated toasts, e.g. a signaling-server warning in headless,
	// are none of this feature's business)
	h.check(
		(await C.page.locator('.tp-toast-text', { hasText: 'Updated to' }).count()) === 0,
		'RW: announce-off means no update toast'
	);

	// --- "show welcome on start" brings the overlay back ----------------------
	const D = await firstVisitPage(browser, { hasSeenWelcome: 'true', showWelcomeOnStart: 'true' });
	h.check(await D.page.locator('#welcome-overlay').isVisible(), 'RW: show-on-start reopens the overlay for a returning user');

	await h.finish(browser);
});
