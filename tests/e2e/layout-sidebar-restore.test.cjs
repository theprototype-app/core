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
		let r = await show({ action: 'layout', layout: { name } });
		if (r?.result?.needsConfirm) {
			await page.evaluate(() => window.__tp.test.v1.personAsk.answerNewestAsk('Apply'));
			await page.waitForTimeout(500);
		}
		return r;
	};

	// ---- 1. Node editor in the right sidebar, saved
	await show({ action: 'panel', panel: { name: 'Node editor', to: 'right' } });
	let s = await settle();
	h.check(inRight(s), `the Node editor stands in the right sidebar (${short(s)})`);
	await show({ action: 'layout', layout: { name: 'Side', state: 'save' } });

	// ---- 2. another layout: Node editor in the bottom dock
	await show({ action: 'panel', panel: { name: 'Node editor', to: 'dock' } });
	s = await settle();
	h.check(s.where === 'dock', `moved to the bottom dock (${short(s)})`);
	await show({ action: 'layout', layout: { name: 'Dock', state: 'save' } });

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

	// ---- 5. the way a person does it: drag the dock tab to the right edge with the mouse, save, and come back to it
	await apply('Dock');
	await settle();
	await show({ action: 'panel', panel: { name: 'Explorer', to: 'dock' } });
	await show({ action: 'panel', panel: { name: 'Node editor', to: 'dock' } });
	await settle();
	const tab = await page.evaluate(() => {
		const panel = [...document.querySelectorAll('#flow-list, #explorer-list, #timeline-dock, #uv-dock, #shader-editor, #hud-dock, #animation-dock')].find((el) => !el.classList.contains('hidden'));
		const b = panel?.querySelector('[data-dock-tab="flow"]')?.getBoundingClientRect();
		return b ? { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) } : null;
	});
	h.check(!!tab, `the Node editor has a tab in the bottom dock (${short(tab)})`);
	if (tab) {
		await page.mouse.move(tab.x, tab.y);
		await page.mouse.down();
		await page.mouse.move(tab.x + 10, tab.y, { steps: 3 });
		await page.mouse.move(1588, 420, { steps: 14 });
		await page.waitForTimeout(200);
		await page.mouse.up();
		s = await settle();
		h.check(inRight(s), `a tab dragged to the right edge stands in the right sidebar (${short(s)})`);
		await show({ action: 'layout', layout: { name: 'Dragged', state: 'save' } });
		await apply('Dock');
		s = await settle();
		h.check(s.where === 'dock', `Dock again (${short(s)})`);
		await apply('Dragged');
		s = await settle();
		h.check(inRight(s), `applying Dragged brings the right sidebar back (${short(s)})`);
		// every panel closed, then the layout
		await page.evaluate(() => window.__tp.test.v1.workspace?.closeWorkspace?.());
		await page.waitForTimeout(500);
		await apply('Dragged');
		s = await settle();
		h.check(inRight(s), `from everything closed, applying Dragged brings it back (${short(s)})`);
	}

	// ---- 6. the Inspector open too, the right column collapsed by hand, a smaller window
	await apply('Side');
	await settle();
	await page.evaluate(() => window.__tp.test.v1.appStore?.inspectorClose?.set?.(false));
	await page.evaluate(() => window.__tp.test.v1.sidebars.toggleSidebar('right', false));
	await page.waitForTimeout(500);
	await apply('Dock');
	await settle();
	await page.setViewportSize({ width: 1100, height: 700 });
	await page.waitForTimeout(500);
	await apply('Side');
	s = await settle();
	h.check(inRight(s), `a collapsed right column and a 1100 px window: applying Side shows the Node editor in it (${short(s)})`);
	await apply('Dock');
	await settle();
	await page.evaluate(() => window.__tp.test.v1.sidebars.toggleSidebar('right', false));
	await apply('Side');
	s = await settle();
	h.check(inRight(s), `and with the column collapsed when applying (${short(s)})`);

	// ---- 7. a layout saved before anything was ever docked (no stored sides at all), then back to the sidebar one
	await apply('Dock');
	await settle();
	await page.evaluate(() => {
		for (const k of Object.keys(localStorage)) if (k === 'dockedWindows' || k.startsWith('sidebar:') || k.startsWith('sidebarWidth:')) localStorage.removeItem(k);
	});
	await show({ action: 'layout', layout: { name: 'Bare', state: 'save' } });
	await apply('Side');
	s = await settle();
	h.check(inRight(s), `Side after a layout with no stored sides (${short(s)})`);
	await apply('Bare');
	await settle();
	await apply('Side');
	s = await settle();
	h.check(inRight(s), `Side again after Bare (${short(s)})`);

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
