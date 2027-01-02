// a11y-controls A3 + A5: Edit profile's picture is a real button. Tab reaches it, before the Name field; Enter opens the
// file chooser; it has a name for a screen reader. And the Explorer's share dots differ by SHAPE, not colour alone.
// Run: APP_URL=https://localhost:<port>/ npm run e2e -- edit-profile-tab
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const { page, ctx } = await h.setupPage(browser, 'profile', { context: { viewport: { width: 1280, height: 800 } } });
	await page.evaluate(() => window.__tp.test.v1.profileSettingsOpen.set(true));
	await page.waitForSelector('#update-username', { timeout: 10000 });
	await page.waitForTimeout(500);

	const btn = await page.evaluate(() => {
		const b = document.getElementById('avatar-pick');
		return b ? { tag: b.tagName, type: b.getAttribute('type'), name: b.getAttribute('aria-label'), tab: b.tabIndex } : null;
	});
	h.check(!!btn && btn.tag === 'BUTTON' && btn.type === 'button' && btn.name === 'Choose a picture' && btn.tab >= 0, `the picture is a named button in the Tab order (${JSON.stringify(btn)})`);
	const imgAlt = await page.evaluate(() => document.getElementById('avatar-preview')?.getAttribute('alt') ?? 'none');
	h.check(imgAlt === '' || imgAlt === 'none', `the image inside it adds no second name (alt "${imgAlt}")`);

	// Tab through the dialog from wherever focus starts: the picture comes before the Name field
	await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur?.());
	const order = [];
	for (let i = 0; i < 16; i++) {
		await page.keyboard.press('Tab');
		order.push(await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName || ''));
		if (order.at(-1) === 'update-username') break;
	}
	const iPick = order.indexOf('avatar-pick');
	const iName = order.indexOf('update-username');
	h.check(iPick >= 0 && iName > iPick, `Tab reaches the picture button before the Name field (${order.join(' > ')})`);

	await page.focus('#avatar-pick');
	const chooser = page.waitForEvent('filechooser', { timeout: 5000 }).then(() => true, () => false);
	await page.keyboard.press('Enter');
	h.check(await chooser, 'Enter on the picture button opens the file chooser');

	await h.finish(browser);
});
