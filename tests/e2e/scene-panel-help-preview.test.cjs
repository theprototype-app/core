// 202-panel-help (scene panel card G3 + G6):
//   G3 a panel section header can carry an (i) link to its docs section: Configure Scene's Environment, Lights, Grid,
//      Snapping, Music ... open the matching docs page + anchor in a new tab; a section with no help has none.
//   G6 a mouse resting on an environment preset chip PREVIEWS it (the sky shows it) without touching the store, storage
//      or a peer; leaving restores; a press applies for real (and replicates).
// COUNTERFACTUAL (v2.0.1): G3 red (no [data-section-help]); G6 red (no preview: the sky never changes on hover).
// Run: APP_URL=https://localhost:5473/ node tests/e2e/scene-panel-help-preview.test.cjs
const h = require('./helpers.cjs');

const envOf = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.environment.environment.subscribe(r)()));
const bg = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.backgroundColor.subscribe(r)()));

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } } });
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const page = A.page;
	await page.evaluate(() => {
		window.__tp.test.v1.environment.setEnvironment('studio');
		window.__tp.test.v1.openSceneSection('Environment');
	});
	await page.waitForTimeout(800);

	// ---- G3: help links
	const links = await page.evaluate(() =>
		[...document.querySelectorAll('#inspector a[data-section-help]')].map((a) => ({ s: a.getAttribute('data-section-help'), href: a.href, blank: a.target === '_blank', rel: a.rel }))
	);
	const env = links.find((l) => l.s === 'Environment');
	h.check(!!env && env.href === 'https://docs.theprototype.app/camera/#environment-presets', 'Environment carries its help link (' + (env && env.href) + ')');
	h.check(links.length >= 8, `Configure Scene shows ${links.length} help links`);
	h.check(links.every((l) => l.blank && /noopener/.test(l.rel) && l.href.startsWith('https://docs.theprototype.app/')), 'every help link opens the docs site in a new tab, noopener');
	const noHelp = await page.evaluate(() => [...document.querySelectorAll('#inspector button[aria-expanded]')].some((b) => /^Play/.test(b.textContent.trim())));
	h.check(noHelp, 'a section without help (Play) still renders its plain header');

	// ---- G6: preview
	const before = await envOf(page);
	const bgBefore = await bg(page);
	const chip = page.locator('#environment-presets .chip:not([aria-pressed="true"])').first();
	const key = await chip.locator('span').first().innerText();
	await chip.hover();
	await h.eventually(() => bg(page), (c) => c !== bgBefore, 'hovering a preset chip previews its sky');
	const during = await envOf(page);
	h.check(during.preset === before.preset && during.changedAt === before.changedAt, 'the preview never writes the environment store');
	const bOnce = await envOf(B.page);
	h.check(bOnce.preset === before.preset, 'a peer still sees the real preset while A previews');
	await page.mouse.move(5, 5);
	await h.eventually(() => bg(page), (c) => c === bgBefore, 'leaving the chip puts the real sky back');
	await chip.hover();
	await h.eventually(() => bg(page), (c) => c !== bgBefore, 'previewing again');
	await chip.click();
	const after = await envOf(page);
	h.check(after.preset !== before.preset, `pressing the chip applies it for real (${key})`);
	await h.eventually(() => envOf(B.page), (e) => e.preset === after.preset, 'and the peer gets it');

	await h.finish(browser);
});
