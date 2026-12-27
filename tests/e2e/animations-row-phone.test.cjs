// 206: the Animations row on a phone, opened from Properties: that sheet folds away so the scene reaches down to the row,
// and it is back when the row closes.
// Run: APP_URL='https://localhost:7461/' node tests/e2e/animations-row-phone.test.cjs
const h = require('./helpers.cjs');
const OUT = process.env.SHOTS || '';
const uuidOf = (page, name) => page.evaluate((n) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g?.children.find((c) => c.name === n)?.uuid ?? null))()), name);
const shot = async (page, name) => OUT && page.screenshot({ path: OUT + '/' + name + '.png' });
const sceneAt = (page, fx, fy) => page.evaluate(([x, y]) => document.elementFromPoint(innerWidth * x, innerHeight * y)?.tagName, [fx, fy]);

(async () => {
	const browser = await h.launch();
	console.log('\n=== a phone, opened from Properties ===');
	const P = await h.setupPage(browser, 'P', { context: { viewport: { width: 393, height: 852 }, hasTouch: true, isMobile: true, userAgent: h.N6_UA } });
	await P.page.evaluate(async () => {
		const bytes = await (await fetch('/avatars/knight.glb')).arrayBuffer();
		await window.__tp.test.v1.fileHandler.importFile(new File([bytes], 'knight.glb'), 'Knight', undefined, [0, 0, 0]);
	});
	await h.eventually(() => uuidOf(P.page, 'Knight'), (u) => !!u, 'premise: the knight on the phone', 20000);
	const on = await uuidOf(P.page, 'Knight');
	await P.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u, true), on);
	const sheet = () => P.page.evaluate(() => { const r = document.querySelector('#inspector')?.getBoundingClientRect(); return !!r && r.height > 100; });
	await h.eventually(sheet, (v) => v, 'premise: Properties is open', 15000);
	await P.page.waitForSelector('#character-animations', { state: 'attached', timeout: 20000 });
	await P.page.evaluate(() => document.querySelector('#character-animations').click());
	await P.page.waitForSelector('[data-move="avatars:Idle"]', { state: 'attached', timeout: 30000 });
	await h.eventually(sheet, (v) => !v, 'Properties folds away');
	h.check((await sceneAt(P.page, 0.5, 0.6)) === 'CANVAS', 'so the scene reaches down to the row');
	if (OUT) await P.page.waitForTimeout(1500);
	await shot(P.page, 'row-phone-properties');
	await P.page.click('#animations-window [aria-label="Close"]');
	await h.eventually(sheet, (v) => v, 'and is back when the row closes');
	await h.finish(browser);
})().catch((e) => {
	console.log('SCRIPT FAILED', e);
	process.exit(1);
});
