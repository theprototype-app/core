// 206: the Animations ROW under the figure (the start setting), with a second person in the session:
//   1. it opens as a low row: the scene above it is free, the figure can still be reached;
//   2. one press uses a movement for both; every use is ONE undo step that gives back what played before; redo too;
//      pressed again later it is not added a second time; two quick presses are two uses, the last one plays;
//   3. View: "Big page" is the window as before and tries first; "Tries it" in the row changes nothing until Use; kept;
//   4. on a phone the row is a strip along the bottom, above the bar, with most of the screen left to the scene;
//   5. Escape closes it; a figure that is deleted leaves the row saying so.
// Opened from Properties on a phone: animations-row-phone.
// Counterfactual: on the base the window opens as a dialog in the middle and a press only tries.
// Run: APP_URL='https://localhost:7461/' node tests/e2e/animations-row.test.cjs
const h = require('./helpers.cjs');
const OUT = process.env.SHOTS || '';

const states = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.animatedImports.animatedObjects.subscribe((m) => r(JSON.parse(JSON.stringify(m))))()));
const uuidOf = (page, name) => page.evaluate((n) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g?.children.find((c) => c.name === n)?.uuid ?? null))()), name);
const undoSteps = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.history.undoStack.subscribe((s) => r(s.length))()));
const shot = async (page, name) => OUT && page.screenshot({ path: OUT + '/' + name + '.png' });
/** what the middle of the scene is made of: the canvas, when nothing covers it */
const sceneAt = (page, fx, fy) => page.evaluate(([x, y]) => document.elementFromPoint(innerWidth * x, innerHeight * y)?.tagName, [fx, fy]);

(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	await A.page.evaluate(async () => {
		const bytes = await (await fetch('/avatars/knight.glb')).arrayBuffer();
		await window.__tp.test.v1.fileHandler.importFile(new File([bytes], 'knight.glb'), 'Knight', undefined, [0, 0, 0]);
	});
	await h.eventually(() => uuidOf(B.page, 'Knight'), (u) => !!u, 'premise: B has the knight', 30000);
	const knight = await uuidOf(A.page, 'Knight');
	const open = () => A.page.evaluate((u) => window.__tp.test.v1.characterUi.openAnimations({ targets: [u] }), knight);
	const both = async (want, text) => {
		for (const [p, who] of [[A, 'A'], [B, 'B']]) await h.eventually(() => states(p.page), (m) => want(m[knight] ?? {}), text + ' (' + who + ')', 20000);
	};
	const box = () => A.page.locator('#animations-window').boundingBox();
	const tile = (id) => A.page.locator(`[data-move="${id}"]`);

	console.log('\n=== 1. a low row ===');
	await open();
	await tile('avatars:Walking_A').waitFor({ state: 'attached', timeout: 30000 });
	const size = A.page.viewportSize(), b1 = await box();
	h.check(b1.height < 230 && b1.y > size.height * 0.6, '1. low, at the bottom: ' + JSON.stringify(b1));
	h.check((await sceneAt(A.page, 0.5, 0.5)) === 'CANVAS', '1. the middle of the scene is free');
	const pill = await A.page.evaluate(() => document.querySelector('#controls-pill')?.getBoundingClientRect().top ?? innerHeight);
	h.check(b1.y + b1.height <= pill + 1, '1. the bottom bar is not covered: ' + pill);
	h.check(!(await A.page.locator('#animations-use').count()), '1. no Use button: a press uses');
	const wide = await A.page.evaluate(() => { const s = document.querySelector('#animations-list'); s.scrollLeft = 0; return [s.scrollWidth, s.clientWidth]; });
	h.check(wide[0] > wide[1], '1. the pictures run sideways: ' + wide);

	console.log('\n=== 2. a press uses, one undo each ===');
	const n0 = await undoSteps(A.page), first = (await states(A.page))[knight];
	await tile('avatars:Walking_A').click();
	await both((s) => s.clip === 'Walking_A' && s.playing, '2. one press: the knight walks');
	await h.eventually(() => tile('avatars:Walking_A').getAttribute('aria-pressed'), (v) => v === 'true', '2. it is marked');
	h.check((await undoSteps(A.page)) === n0 + 1, '2. one undo step');
	await shot(A.page, 'row-desktop');
	await tile('avatars:Running_A').click();
	await both((s) => s.clip === 'Running_A' && s.playing, '2. another press: it runs');
	h.check((await undoSteps(A.page)) === n0 + 2, '2. one more undo step');
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await both((s) => s.clip === 'Walking_A' && s.playing && !s.clips.includes('Running_A'), '2. undo: it walks again');
	await h.eventually(() => A.page.$$eval('#animations-list .chosen', (l) => l.map((e) => e.textContent.trim())), (l) => l.length === 1 && /walking a/i.test(l[0]), '2. and the mark follows');
	await A.page.evaluate(() => window.__tp.test.v1.history.redo());
	await both((s) => s.clip === 'Running_A' && s.playing, '2. redo: it runs');
	await tile('avatars:Walking_A').click();
	await both((s) => s.clip === 'Walking_A' && s.playing && !s.clips.includes('Walking_A 2'), '2. used before: it plays, no second copy');
	h.check((await undoSteps(A.page)) === n0 + 3, '2. that is one undo step too');
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await both((s) => s.clip === 'Running_A' && s.playing, '2. and undo gives the run back');
	const n1 = await undoSteps(A.page);
	await A.page.evaluate(() => ['Walking_Backwards', 'Idle'].forEach((n) => document.querySelector(`[data-move="avatars:${n}"]`).click()));
	await both((s) => s.clip === 'Idle' && s.playing && s.clips.includes('Walking_Backwards'), '2. two quick presses: the last one plays');
	h.check((await undoSteps(A.page)) === n1 + 2, '2. and each is its own undo step');
	while ((await undoSteps(A.page)) > n0) await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await both((s) => s.playing === first.playing && s.clips.length === first.clips.length, '2. all undone: as it was at the start');

	console.log('\n=== 3. View ===');
	const pickView = async (word) => {
		if (!(await A.page.locator('#animations-view-options').count())) await A.page.click('#animations-view');
		await A.page.locator('#animations-view-options').getByText(word, { exact: true }).click();
	};
	await pickView('Big page');
	await A.page.locator('dialog#animations-window').waitFor({ timeout: 5000 });
	await tile('avatars:Walking_A').click();
	await A.page.waitForSelector('#animations-stage');
	await A.page.waitForTimeout(600);
	h.check((await undoSteps(A.page)) === n0 && !(await states(A.page))[knight].clips.includes('Walking_A'), '3. big page: a press tries, nothing is used');
	h.check(!(await A.page.isDisabled('#animations-use')), '3. and Use waits');
	await A.page.click('#animations-window [aria-label="Close"]');
	await open();
	await A.page.locator('dialog#animations-window').waitFor({ timeout: 10000 }).then(() => h.check(true, '3. kept after closing'), () => h.check(false, '3. kept after closing'));
	await pickView('Row under the figure');
	await pickView('Tries it');
	await A.page.click('#animations-view');
	await tile('avatars:Walking_A').click();
	await A.page.waitForTimeout(600);
	h.check((await undoSteps(A.page)) === n0, '3. row that tries first: a press uses nothing');
	await A.page.click('#animations-use');
	await both((s) => s.clip === 'Walking_A' && s.playing, '3. Use does');
	h.check((await undoSteps(A.page)) === n0 + 1, '3. as one undo step');
	await pickView('Uses it');
	await A.page.click('#animations-view');

	console.log('\n=== 4. phone ===');
	await A.page.setViewportSize({ width: 393, height: 852 });
	await A.page.waitForTimeout(800);
	const b2 = await box(), bar = await A.page.evaluate(() => { const e = document.querySelector('#ps-bar, .ps-bar'); return e ? e.getBoundingClientRect().top : null; });
	h.check(b2.x === 0 && b2.width === 393 && b2.height < 230 && b2.y > 852 * 0.55, '4. a low strip: ' + JSON.stringify(b2));
	h.check(b2.y + b2.height <= (bar ?? 852) + 1, '4. above the bottom bar: ' + bar);
	h.check((await sceneAt(A.page, 0.5, 0.4)) === 'CANVAS', '4. the scene above it is free');
	h.check(await A.page.evaluate(() => { const w = document.querySelector('#animations-window').getBoundingClientRect(); return [...document.querySelectorAll('#animations-window .aw-top button, #animations-find')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= w.left && r.right <= w.right + 0.5; }); }), '4. every control is inside the screen');
	await tile('avatars:Running_A').scrollIntoViewIfNeeded();
	await tile('avatars:Running_A').click();
	await both((s) => s.clip === 'Running_A' && s.playing, '4. a press uses it');
	await shot(A.page, 'row-phone');
	await A.page.click('#animations-view');
	await A.page.waitForTimeout(300);
	const b3 = await box();
	h.check(b3.y >= 60 && b3.y + b3.height <= 853, '4. View open still fits: ' + JSON.stringify(b3));
	await shot(A.page, 'row-phone-view');
	await A.page.click('#animations-view');

	console.log('\n=== 5. closing, and a figure that goes ===');
	await A.page.setViewportSize(size);
	await A.page.focus('#animations-find');
	await A.page.keyboard.press('Escape');
	await h.eventually(() => A.page.locator('#animations-window').count(), (n) => n === 0, '5. Escape closes it');
	await open();
	await tile('avatars:Idle').waitFor({ state: 'attached', timeout: 20000 });
	await A.page.evaluate((u) => window.__tp.test.v1.objectActions.deleteObjectsByUuid([u]), knight);
	await h.eventually(() => A.page.textContent('#animations-window'), (t) => /No figure with a skeleton/.test(t), '5. the figure is deleted: the row says there is none', 10000);
	await h.finish(browser);
})().catch((e) => {
	console.log('SCRIPT FAILED', e);
	process.exit(1);
});
