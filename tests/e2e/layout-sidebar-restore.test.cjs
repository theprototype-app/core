// T98-1: applying a named layout brings its sidebars back. Node editor in the right sidebar, saved; another layout (or a
// change by hand) moves it to the bottom dock; applying the first puts it back in the right sidebar, shown.
// Driven through the connector tab (`show {action: 'layout'}`), against the fake relay.
// Run: APP_URL='https://theprototype.app:8030/' npm run e2e -- layout-sidebar-restore
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1600, height: 900 } } });
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set('hidden'));
	let seq = 0;
	const show = async (args) => {
		const id = 's' + ++seq;
		relay.call(id, 'show', args, 'edit');
		const r = await relay.answer(id, 60000);
		await page.evaluate(() => window.__tp.test.v1.showTool.showToolResetForTest());
		return r;
	};
	await page.evaluate(() => window.__tp.test.v1.safeStorage.setItem('show:allow:panel', 'always'));
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);

	/** what the person sees: where the Node editor is, and whether the right column holds it */
	const state = () =>
		page.evaluate(() => {
			const v = window.__tp.test.v1;
			const el = document.querySelector('#flow-window');
			const r = el?.getBoundingClientRect();
			return {
				where: v.dockMenu.windowWhere('flow'),
				docked: el?.dataset.docked ?? '',
				visible: !!r && r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none',
				atRight: !!r && Math.abs(window.innerWidth - r.right) < 4,
				stored: localStorage.getItem('dockedWindows'),
				flowDocked: localStorage.getItem('flowDocked')
			};
		});
	const inRight = (s) => s.where === 'right' && s.docked === 'right' && s.visible && s.atRight;
	const settle = async () => {
		await page.waitForTimeout(1500);
		return state();
	};
	const apply = async (name) => {
		let r = await show({ action: 'layout', name });
		if (r?.result?.needsConfirm) {
			await page.evaluate(() => window.__tp.test.v1.personAsk.answerNewestAsk('Apply'));
			await page.waitForTimeout(500);
		}
		return r;
	};

	// ---- 1. Node editor in the right sidebar, saved
	await show({ action: 'panel', name: 'Node editor', to: 'right' });
	let s = await settle();
	h.check(inRight(s), `the Node editor stands in the right sidebar (${short(s)})`);
	await show({ action: 'layout', name: 'Side', state: 'save' });

	// ---- 2. another layout: Node editor in the bottom dock
	await show({ action: 'panel', name: 'Node editor', to: 'dock' });
	s = await settle();
	h.check(s.where === 'dock', `moved to the bottom dock (${short(s)})`);
	await show({ action: 'layout', name: 'Dock', state: 'save' });

	// ---- 3. apply the first: back in the right sidebar
	await apply('Side');
	s = await settle();
	h.check(inRight(s), `applying Side brings the right sidebar back (${short(s)})`);
	await apply('Dock');
	s = await settle();
	h.check(s.where === 'dock', `applying Dock puts it in the dock (${short(s)})`);
	await apply('Side');
	s = await settle();
	h.check(inRight(s), `and Side again (${short(s)})`);

	// ---- 4. after a reload on the Dock layout
	await apply('Dock');
	await page.reload();
	await page.waitForFunction(() => window.__tp?.test?.v1?.uiLayouts, null, { timeout: 120000 });
	await page.waitForTimeout(4000);
	await page.evaluate(async () => {
		const u = window.__tp.test.v1.uiLayouts;
		let l;
		u.uiLayouts.subscribe((v) => (l = v))();
		await u.applyLayout(l.find((x) => x.name === 'Side').id);
	});
	s = await settle();
	h.check(inRight(s), `after a reload, applying Side brings the right sidebar back (${short(s)})`);

	await h.finish(browser);
});
