// 1.99.1: the Connect bar's hide (Edit positions) must hold: gone at once, gone after ✓ and after a reload.
const h = require('./helpers.cjs');
const vis = (page) => page.evaluate(() => {
	const v = (s) => { const e = document.querySelector(s); if (!e) return 'none'; const r = e.getBoundingClientRect(); return getComputedStyle(e).display === 'none' || !r.width ? 'hidden' : 'shown'; };
	const L = JSON.parse(localStorage.getItem('controlsLayout') ?? 'null');
	return { wrap: v('.connect-wrap'), more: v('#connect-info-button'), pill: v('.connect-pill'), stored: L?.connect, storedMore: L?.connectMore, attr: document.documentElement.hasAttribute('data-cxmore-off') };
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
	// ---- 1.99.1: the "more" chevron alone (the bar stays) ----
	await P.waitForTimeout(4000);
	// bring the whole bar back first: Edit positions, the "+ Connect" in its place
	const editMode = async () => {
		// after a reload the prerendered bar is on screen seconds before Controls mounts (1991-int, PC slot: a right-click
		// 4 s after the reload opened nothing, at 10 s it did): press until the menu is there
		const item = P.getByRole('menuitem', { name: 'Edit positions', exact: true });
		for (let i = 0; i < 40 && !(await item.isVisible().catch(() => false)); i++) {
			await P.locator('#controls-pill > div > [title="Explorer"]').click({ button: 'right' });
			await P.waitForTimeout(500);
		}
		await item.click();
		await P.waitForTimeout(600);
	};
	await editMode();
	await P.locator('#connect-edit-add').click({ force: true });
	await P.waitForTimeout(300);
	await P.locator('#toolbar-edit-apply').click();
	await P.waitForTimeout(500);
	v = await vis(P);
	h.check(v.pill === 'shown' && v.stored !== false, 'whole bar restored ' + JSON.stringify(v));
	await editMode();
	await P.locator('#connect-more-remove').click({ force: true });
	await P.waitForTimeout(300);
	v = await vis(P);
	h.check(v.more === 'hidden' && v.pill === 'shown', 'chevron alone removed in the draft: bar stays ' + JSON.stringify(v));
	h.check(await P.locator('#connect-more-add').count() === 1, 'its "+" is offered');
	await P.locator('#toolbar-edit-apply').click();
	await P.waitForTimeout(500);
	v = await vis(P);
	h.check(v.more === 'hidden' && v.pill === 'shown' && v.storedMore === false && v.stored !== false, 'applied: only the chevron is gone ' + JSON.stringify(v));
	// reload: never drawn, checked at the first paint (DOMContentLoaded of the next document)
	await P.addInitScript(() => {
		window.__cmSeen = [];
		const look = () => { const e = document.querySelector('#connect-info-button'); if (e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width) window.__cmSeen.push(1); };
		new MutationObserver(look).observe(document, { childList: true, subtree: true });
		document.addEventListener('DOMContentLoaded', look);
	});
	await P.reload();
	await P.waitForTimeout(1500);
	v = await vis(P);
	h.check(v.more === 'hidden' && v.pill === 'shown' && v.attr, 'after reload: still only the chevron gone ' + JSON.stringify(v));
	h.check((await P.evaluate(() => window.__cmSeen.length)) === 0, 'the chevron never showed while loading');
	// its items are in the app menu and work
	await P.waitForTimeout(1500);
	// a click right after the reload can land before the menu listens, and a second click can close it again:
	// click only while it is closed, until the rows are there
	for (let i = 0; i < 8 && !(await P.locator('#open-command-palette').count()); i++) {
		await P.locator('#logo-menu').click({ timeout: 8000 });
		await P.waitForTimeout(800);
	}
	const row = P.locator('#open-connect-toasts');
	h.check(await row.count() === 1, 'the app menu carries the items ' + JSON.stringify(await P.evaluate(() => ({ rows: document.querySelectorAll('.side-row').length, logo: !!document.querySelector('#logo-menu'), open: document.querySelector('#logo-menu')?.className.includes('logo-open'), st: JSON.stringify(window.__tpSlots ?? null) }))));
	if (await row.count()) {
		await row.click({ force: true });
		await P.waitForTimeout(500);
		h.check(await P.evaluate(() => !!document.querySelector('.cxd-tab.active')), 'a menu row opens the drawer on its tab');
	}
	// restore with "+"
	await P.keyboard.press('Escape');
	await editMode();
	await P.locator('#connect-more-add').click({ force: true });
	await P.waitForTimeout(300);
	await P.locator('#toolbar-edit-apply').click();
	await P.waitForTimeout(500);
	v = await vis(P);
	h.check(v.more === 'shown' && v.storedMore !== false && !v.attr, 'restored with "+": the chevron is back ' + JSON.stringify(v));
	await h.finish(browser);
});
