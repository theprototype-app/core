// a11y-labels: axe counts for the NAME rules (label, aria-input-field-name, select-name,
// aria-toggle-field-name, aria-command-name, aria-dialog-name) on Settings (9 pages), the Explorer and
// the Add menu. Same suite before and after: run it on both trees, compare the printed JSON.
// The gate: after the lane, no input without an accessible name on these surfaces.
// Run: APP_URL=https://theprototype.app:5474/ npm run e2e -- a11y-labels-axe
const h = require('./helpers.cjs');
const { AxeBuilder } = require('@axe-core/playwright');

const NAME_RULES = new Set(['label', 'aria-input-field-name', 'select-name', 'aria-toggle-field-name', 'aria-command-name', 'aria-dialog-name', 'label-title-only']);
const PAGES = ['interface', 'accessibility', 'ai', 'connection', 'controls', 'scene', 'explorer', 'privacy', 'storage'];
const counts = {};

async function scan(page, surface, include) {
	let b = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']);
	if (include) b = b.include(include);
	const res = await b.analyze();
	const all = res.violations.reduce((n, v) => n + v.nodes.length, 0);
	const named = res.violations.filter((v) => NAME_RULES.has(v.id));
	const byRule = Object.fromEntries(named.map((v) => [v.id, v.nodes.length]));
	const nameNodes = named.reduce((n, v) => n + v.nodes.length, 0);
	// axe accepts a placeholder as a name (the label rule passes on non-empty-placeholder), so also count
	// visible fields whose name is the placeholder alone: no aria-label, aria-labelledby, <label> or title.
	const bare = await page.evaluate((root) => {
		const scope = root ? document.querySelector(root) : document;
		const out = [];
		for (const el of scope.querySelectorAll('input, select, textarea')) {
			const t = el.getAttribute('type');
			if (['hidden', 'button', 'submit', 'reset', 'image', 'radio', 'checkbox', 'file', 'range', 'color'].includes(t)) continue;
			const r = el.getBoundingClientRect();
			if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
			if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.labels?.length || el.getAttribute('title')) continue;
			out.push(el.id || el.className.toString().slice(0, 30) || el.tagName);
		}
		return out;
	}, include);
	counts[surface] = { all, nameNodes, byRule, bare: bare.length, bareIds: bare };
	console.log(`AXE ${surface}: all=${all} name=${nameNodes} bare=${bare.length} ${JSON.stringify(byRule)} ${bare.join(',')}`);
	return nameNodes + bare.length;
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } } });
	const page = A.page;
	let total = 0;
	for (const key of PAGES) {
		await page.evaluate((k) => {
			const s = window.__tp.test.v1;
			s.settingsOpen.set(false);
			s.settingsSection.set(k);
			s.settingsOpen.set(true);
		}, key);
		await page.waitForSelector('dialog.settings-dialog .ss-page', { timeout: 15000 });
		await page.waitForTimeout(500);
		total += await scan(page, `settings:${key}`, 'dialog.settings-dialog');
	}
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	await page.waitForTimeout(400);
	await page.evaluate(() => window.__tp.test.v1.explorerClose.set(false));
	await page.waitForSelector('#explorer-search', { state: 'visible', timeout: 15000 });
	await page.waitForTimeout(800);
	h.check(true, 'premise: explorer search is on screen');
	total += await scan(page, 'explorer', null);
	await page.evaluate(() => window.__tp.test.v1.explorerClose.set(true));
	await page.waitForTimeout(400);
	await page.evaluate(() => window.__tp.test.v1.enableShiftAdd.set(true));
	await page.keyboard.press('Shift+KeyA');
	await page.locator('#add-search-input').waitFor({ state: 'visible', timeout: 15000 });
	h.check(true, 'premise: add menu search is on screen');
	total += await scan(page, 'add menu', null);
	console.log('AXE-JSON ' + JSON.stringify({ total, counts }));
	if (!process.env.BEFORE) h.check(total === 0, `no unnamed field (axe name rules + placeholder-only fields) on Settings, Explorer, Add menu (${total})`);
	await h.finish(browser);
});
