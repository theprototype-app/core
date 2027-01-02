// Roadmap 67 S6/S7: SCENE PANELS REACH. One person (A):
//   1  Scene panels list: the empty-list hint; the Tree tool example adds a panel that is A's own
//   2  Scatter makes 40 trees (the example's default) as ONE undo step
//   3  Pin it from its window; the optional "Scene panels" toolbar button (placed on the bar) closes and
//      reopens the pinned panel
//   4  the headset: the same board that shows agent panels shows the scene panel; the laser presses Scatter
//   5  a held (someone else's) panel is drawn in the headset but its Scatter does nothing
//   6  phone width: the panel is the bottom sheet (ToolboxWindow's own)
// Run: APP_URL='https://localhost:5981/' npm run e2e -- scene-panels-reach
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

const BAR = JSON.stringify({
	order: ['move', 'rotate', 'scale', 'pivot', 'mode', 'objects', 'flow', 'explorer', 'animation', 'scenepanels'],
	hidden: [],
	spacerIndex: 5,
	seen: ['move', 'rotate', 'scale', 'pivot', 'mode', 'objects', 'flow', 'explorer', 'animation', 'scenepanels', 'ai', 'add', 'chat', 'mic', 'notes', 'notifications', 'peers', 'undo', 'redo', 'multiselect']
});
const parts = (p) =>
	p.page.evaluate(() => {
		// the whole scene, by name: a tree the laser's trigger picks up leaves the objects group's direct children
		let g;
		window.__tp.test.v1.globalScene.subscribe((x) => (g = x))();
		const names = new Set();
		g?.traverse((c) => { if (/^Tree \d+$/.test(c.name)) names.add(c.name); });
		return names.size;
	});
const panels = (p) =>
	p.page.evaluate(() => {
		let v;
		window.__tp.test.v1.scenePanels.scenePanels.subscribe((x) => (v = x))();
		return v.list.map((x) => ({ id: x.id, title: x.spec.title, pinned: !!x.pinned }));
	});
const open = (p) =>
	p.page.evaluate(() => {
		let v;
		window.__tp.test.v1.scenePanels.openScenePanels.subscribe((x) => (v = x))();
		return v;
	});
const vr = (page) => page.evaluate(() => {
	const d = window.__tp.test.v1.agentPanelsVR.agentPanelsVRDebug();
	return { visible: d.visible, hits: d.hits, presses: d.presses, shown: d.shown, hover: d.hover };
});
const pointOf = (page, id, u = 0.5) => page.evaluate(([id, u]) => window.__tp.test.v1.agentPanelsVR.agentPanelsVRDebug().point(id, u), [id, u]);
async function aimAt(page, target) {
	await iwer.pose(page, 'right', [0.2, 1.3, -0.1]);
	await iwer.frames(page, 3);
	const at = (await iwer.controllerWorld(page)).right.pos;
	const d = [target[0] - at[0], target[1] - at[1], target[2] - at[2]];
	await iwer.pose(page, 'right', [0.2, 1.3, -0.1], { yaw: Math.atan2(-d[0], -d[2]), pitch: Math.atan2(d[1], Math.hypot(d[0], d[2])) });
	await iwer.frames(page, 4);
	return (await vr(page)).hover;
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } }, storage: { controlsLayout: BAR }, init: iwer.initScript() });
	await A.page.waitForFunction(() => !!window.__tp?.test.v1?.scenePanels && !!window.__tp?.test.v1?.objectsGroup, null, { timeout: 60000 });
	await A.page.evaluate(() => window.__tp.test.v1.scenePanels.forgetScenePanelsMine());

	// ---- 1. list, hint, example ---------------------------------------------------------------------
	await h.eventually(() => A.page.locator('#scene-panels-button').isVisible().catch(() => false), (v) => v === true, 'the optional toolbar button is on the bar when placed', 20000);
	await A.page.click('#scene-panels-button');
	await h.eventually(() => A.page.locator('[data-scene-panels-list]').isVisible().catch(() => false), (v) => v === true, 'with none pinned the button opens the Scene panels list', 20000);
	const listText = await A.page.locator('[data-scene-panels-list]').innerText();
	h.check(/Tree tool example/.test(listText) && /no panels yet/.test(listText), 'the empty list carries the hint and the example button');
	await A.page.locator('[data-tree-example]').click();
	await h.eventually(() => panels(A), (l) => l.length === 1 && l[0].title === 'Tree tool', 'the example button makes the Tree tool', 10000);
	const id = (await panels(A))[0].id;
	const win = A.page.locator('[data-scene-panel="' + id + '"]');
	await h.eventually(() => win.isVisible().catch(() => false), (v) => v === true, 'its window opens', 10000);
	h.check((await win.getAttribute('data-held')) === '0', "the example is A's own (not held)");

	// ---- 2. Scatter, one undo ------------------------------------------------------------------------
	await win.getByRole('button', { name: 'Scatter', exact: true }).click();
	await h.eventually(() => parts(A), (n) => n === 40, 'Scatter makes 40 trees', 20000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => parts(A), (n) => n === 0, 'ONE undo takes every tree away', 20000);

	// ---- 3. pin + the toolbar button -----------------------------------------------------------------
	await A.page.getByRole('button', { name: /^Pin Tree tool/ }).click();
	await h.eventually(() => panels(A), (l) => l[0].pinned === true, 'Pin marks the panel', 10000);
	await A.page.evaluate(() => window.__tp.test.v1.scenePanels.scenePanelsListOpen.set(false));
	await A.page.click('#scene-panels-button');
	await h.eventually(() => open(A), (o) => o.length === 0, 'the button closes the open pinned panel', 10000);
	await A.page.click('#scene-panels-button');
	await h.eventually(() => open(A), (o) => o.length === 1 && o[0] === id, 'the button opens the pinned panel again', 10000);

	// ---- 4. the headset -------------------------------------------------------------------------------
	await iwer.enter(A.page);
	await iwer.pose(A.page, 'head', [0, 1.6, 0]);
	await h.eventually(() => vr(A.page), (s) => s.visible && s.hits.includes('c:scatter'), 'the board shows the scene panel with its Scatter button', 20000);
	console.log('diag isLocked', await A.page.evaluate(() => { let v; window.__tp.test.v1.isLocked?.subscribe((x) => (v = x))(); return String(v); }).catch((e) => 'n/a ' + e.message));
	const scatter = await pointOf(A.page, 'c:scatter');
	const hov = await aimAt(A.page, scatter);
	h.check(hov.includes('c:scatter'), `the laser hovers Scatter (${JSON.stringify(hov)})`);
	await iwer.tap(A.page, 'right', 'trigger');
	await h.eventually(() => parts(A), (n) => n === 40, 'the trigger pressed Scatter: 40 trees', 20000);
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => parts(A), (n) => n === 0, 'one undo again', 20000);

	// ---- 5. a panel someone else edited is held: drawn but not pressable -----------------------------------------------------
	await A.page.evaluate(() => { const v = window.__tp.test.v1.scenePanels; let l; v.scenePanels.subscribe((x) => (l = x))(); v.setScenePanels(l.list.map((p) => ({ ...p, script: p.script + '\n// edited by someone else' }))); });
	await h.eventually(() => vr(A.page), (s) => s.shown !== null, 'premise: the board still shows the panel', 10000);
	await iwer.frames(A.page, 4);
	const before = (await vr(A.page)).presses;
	await aimAt(A.page, await pointOf(A.page, 'c:scatter'));
	await iwer.tap(A.page, 'right', 'trigger');
	await iwer.frames(A.page, 6);
	h.check((await parts(A)) === 0, `a held panel: the trigger makes no trees (${await parts(A)}; held=${await A.page.evaluate(() => { const v = window.__tp.test.v1.scenePanels; let l; v.scenePanels.subscribe((x) => (l = x))(); let m; v.scenePanelsMine.subscribe((x) => (m = x))(); return String(!v.isScenePanelMine(l.list[0], m)); })})`);
	h.check((await vr(A.page)).presses >= before, 'premise: the board still drew it');
	await iwer.exit(A.page);

	// ---- 6. phone width: the bottom sheet --------------------------------------------------------------
	await A.page.setViewportSize({ width: 390, height: 780 });
	await A.page.waitForTimeout(500);
	const box = await win.boundingBox().catch(() => null);
	h.check(!!box && box.width >= 340 && box.y > 300 && box.y + box.height >= 700, `at phone width the panel is a bottom sheet (${JSON.stringify(box)})`);

	h.check(h.pageErrors(A).length === 0, `no page errors (${JSON.stringify(h.pageErrors(A))})`);
	await h.finish(browser);
});
