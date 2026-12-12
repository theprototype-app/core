// 1.99.1: the Connect bar's hide (Edit positions) must hold: gone at once, gone after ✓ and after a reload.
const h = require('./helpers.cjs');
const vis = (page) => page.evaluate(() => {
	const v = (s) => { const e = document.querySelector(s); if (!e) return 'none'; const r = e.getBoundingClientRect(); return getComputedStyle(e).display === 'none' || !r.width ? 'hidden' : 'shown'; };
	return { wrap: v('.connect-wrap'), more: v('#connect-info-button'), stored: JSON.parse(localStorage.getItem('controlsLayout') ?? 'null')?.connect };
});
h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'cmh', { context: { viewport: { width: 1440, height: 900 } } });
	const P = A.page;
	let v = await vis(P);
	h.check(v.more === 'shown', 'premise: the more button shows ' + JSON.stringify(v));
	await P.locator('#controls-pill > div > [title="Explorer"]').click({ button: 'right' });
	await P.waitForTimeout(300);
	await P.getByRole('menuitem', { name: 'Edit positions', exact: true }).click();
	await P.waitForTimeout(500);
	await P.locator('[data-edit-wrap="__connect"] .hud-edit-remove').click({ force: true });
	await P.waitForTimeout(300);
	v = await vis(P);
	h.check(v.more === 'hidden', 'removed in the draft: gone ' + JSON.stringify(v));
	await P.locator('#toolbar-edit-apply').click();
	await P.waitForTimeout(500);
	v = await vis(P);
	h.check(v.more === 'hidden' && v.stored === false, 'applied: gone, stored ' + JSON.stringify(v));
	await P.reload();
	await P.waitForTimeout(150);
	v = await vis(P);
	h.check(v.more === 'hidden', 'after reload: still gone ' + JSON.stringify(v));
	await h.finish(browser);
});
