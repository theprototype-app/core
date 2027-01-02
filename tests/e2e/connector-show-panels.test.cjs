// 107-panels (roadmap 107, owner report 27 Nov) — the PANEL REGISTRY and `show` panel through a real connector tab,
// against the fake relay.
//   1. show {action: "panels"} reads with no question: every panel, the dock + sidebars, the refused surfaces
//   2. Animation opens the Animation editor and NOT the Timeline; UV / Shader / HUD editor, Statistics and Profiler open
//      (Profiler + Statistics are read-only and allowed)
//   3. an unknown name opens nothing and lists the valid names + the block list by reason (counterfactual: the same
//      call with the real name opens it); Settings / Profile are refused with their reason
//   4. focus is truthful: a covered dock tab answers changed:true front:true; again changed:false; a minimized dock
//      reads visible:false and focus brings it back
//   5. Dock / Left sidebar as targets: close hides (tabs stay open), Back reopens
//   6. move to the right sidebar and Back; maximize a docked panel and restore; collapse / expand the Explorer tree
//   7. layouts: save under a new name (an existing name is refused), apply, Back
//   8. (107-int) a named layout without Code, applied over a dirty Code tab (107b L1: after the person's Apply): text kept, tab still dirty after reopen
//   9. (67) a person's own tool panel: listed under custom, show panel by its title focuses / sets / closes it
// Run: APP_URL='https://theprototype.app:7240/' npm run e2e -- connector-show-panels
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'p' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const reset = () => page.evaluate(() => window.__tp.test.v1.showTool.showToolResetForTest());
	const show = (args) => call('show', args);
	const panels = async () => (await show({ action: 'panels' }))?.result;
	const P = async (id) => (await panels())?.panels?.find((p) => p.id === id);
	const where = (key) => page.evaluate((k) => window.__tp.test.v1.dockMenu.windowWhere(k), key);
	const errOf = (r) => (r?.type === 'error' ? r.error?.message ?? '' : '');

	// ---- 1 ----------------------------------------------------------------------------------------------------
	await page.evaluate(() => window.__tp.test.v1.safeStorage.removeItem('show:allow:panel'));
	const list = await panels();
	h.check(!list?.needsConfirm && Array.isArray(list?.panels), `panels reads with no question (${short(list)})`);
	const ids = (list?.panels ?? []).map((p) => p.id);
	for (const id of ['explorer', 'animation', 'timeline', 'uv', 'shader', 'hud', 'profiler', 'stats', 'preview']) h.check(ids.includes(id), `panels lists ${id}`);
	h.check((list?.panels ?? []).every((p) => typeof p.description === 'string' && 'open' in p && 'visible' in p && 'front' in p && 'where' in p), 'each panel has a description, open, where, visible, front');
	h.check((list?.panels ?? []).filter((p) => p.readOnly).map((p) => p.id).join() === 'profiler,stats', 'Profiler and Statistics are the read-only ones');
	h.check(list?.dock && list?.left && list?.right && Array.isArray(list?.blocked) && list.blocked.some((b) => b.reason === 'settings'), `the dock, both sidebars and the block list by reason (${short(list?.blocked)})`);
	h.check(list?.layouts && Array.isArray(list.layouts.names), 'the saved layouts are listed');
	await page.evaluate(() => window.__tp.test.v1.safeStorage.setItem('show:allow:panel', 'always'));

	// ---- 2 ----------------------------------------------------------------------------------------------------
	await page.evaluate(() => { const s = window.__tp.test.v1; s.animationClose?.set?.(true); s.timelineClose?.set?.(true); });
	await h.eventually(() => where('timeline'), (w) => w === null, 'the Timeline is closed to start', 5000);
	await reset();
	const anim = await show({ action: 'panel', panel: { name: 'Animation' } });
	h.check(anim?.result?.panel === 'Animation' && anim.result.changed === true, `"Animation" opens the Animation editor (${short(anim)})`);
	await h.eventually(() => where('animation'), (w) => w !== null, 'the Animation editor is open', 5000);
	h.check((await where('timeline')) === null, 'and the Timeline stays closed (the substitution is gone)');
	h.check(anim?.result?.visible === true && anim.result.front === true, `the answer says visible + front (${short(anim?.result)})`);
	for (const [name, id] of [['UV Editor', 'uv'], ['Shader Editor', 'shader'], ['HUD Editor', 'hud'], ['Statistics', 'stats'], ['Profiler', 'profiler']]) {
		await reset();
		const r = await show({ action: 'panel', panel: { name } });
		h.check(r?.result?.id === id && r.result.state === 'open', `"${name}" opens (${short(r)})`);
		if (id === 'profiler' || id === 'stats') h.check(r?.result?.readOnly === true, `${name} answers readOnly: true`);
	}

	// ---- 3 ----------------------------------------------------------------------------------------------------
	await reset();
	const openBefore = (await panels()).panels.filter((p) => p.open).map((p) => p.id).join();
	const unk = await show({ action: 'panel', panel: { name: 'Animations timeline' } });
	h.check(/no panel "Animations timeline": nothing was opened/.test(errOf(unk)) && /Animation, Timeline/.test(errOf(unk)) && /settings \(Settings/.test(errOf(unk)), `an unknown name errors with the valid names and the block list (${errOf(unk).slice(0, 200)})`);
	h.check((await panels()).panels.filter((p) => p.open).map((p) => p.id).join() === openBefore, 'and nothing opened');
	for (const [name, reason] of [['Settings', 'settings'], ['Profile', 'sign-in and account'], ['Generate 3D', 'connected apps']]) {
		const r = await show({ action: 'panel', panel: { name } });
		h.check(new RegExp('not something show opens \\(' + reason + '\\)').test(errOf(r)), `"${name}" is refused: ${reason} (${errOf(r).slice(0, 120)})`);
	}
	// 2.0 EDIT-07: Publish / Export is a prepare-only window now. This app has no Publish tab, so the one prepared
	// Publish path says so and opens nothing (with a tab: connector-publish-102b and connector-windows-20)
	for (const name of ['Publish', 'Export']) {
		const r = await show({ action: 'panel', panel: { name } });
		h.check(/this app has no publishing/.test(errOf(r)) && (await P('publish'))?.open !== true, `"${name}" without a Publish tab: said so, nothing opened (${errOf(r).slice(0, 120)})`);
	}
	const notSub = await show({ action: 'panel', panel: { name: 'Explorer settings' } });
	h.check(/^no panel "Explorer settings"/.test(errOf(notSub)), `no substring block: "Explorer settings" is unknown, not refused (${errOf(notSub).slice(0, 80)})`);
	await reset();
	const sceneSet = await show({ action: 'panel', panel: { name: 'Scene settings' } });
	h.check(sceneSet?.result?.id === 'scene' && sceneSet.result.state === 'open', `"Scene settings" opens Configure Scene (scene content, not app settings) (${short(sceneSet)})`);
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(true));
	const inPlay = await show({ action: 'panel', panel: { name: 'Timeline' } });
	const inPlayDock = await show({ action: 'panel', panel: { name: 'Dock', state: 'open' } });
	const readInPlay = await panels();
	await page.evaluate(() => window.__tp.test.v1.isLocked.set(false));
	h.check(/panels belong to Edit/.test(errOf(inPlay)) && inPlay?.error?.data?.playing !== false, `in Play a panel call is an error, never a success (${errOf(inPlay).slice(0, 100)})`);
	h.check(/panels belong to Edit/.test(errOf(inPlayDock)), 'and so is a dock call');
	h.check(readInPlay?.playing === true && readInPlay.panels.every((p) => !p.visible), 'panels still reads in Play: playing true, nothing visible');

	// ---- 4 ----------------------------------------------------------------------------------------------------
	await reset();
	await show({ action: 'panel', panel: { name: 'Explorer', to: 'dock' } });
	await show({ action: 'panel', panel: { name: 'Timeline', to: 'dock' } });
	await reset();
	const tl = await show({ action: 'panel', panel: { name: 'Timeline', state: 'focus' } });
	h.check(tl?.result?.front === true && tl.result.where === 'dock', `the Timeline is the dock's front tab (${short(tl?.result)})`);
	const exBefore = await P('explorer');
	h.check(exBefore?.open === true && exBefore.where === 'dock' && exBefore.front === false, `the Explorer is open in the dock but covered (${short(exBefore)})`);
	const f1 = await show({ action: 'panel', panel: { name: 'Explorer', state: 'focus' } });
	h.check(f1?.result?.changed === true && f1.result.front === true && f1.result.visible === true, `focus on a covered tab: changed:true, front:true (${short(f1?.result)})`);
	const f2 = await show({ action: 'panel', panel: { name: 'Explorer', state: 'focus' } });
	h.check(f2?.result?.changed === false && f2.result.front === true, `focus again: changed:false, still front (${short(f2?.result)})`);
	await reset();
	const dc = await show({ action: 'panel', panel: { name: 'Dock', state: 'close' } });
	h.check(dc?.result?.target === 'Dock' && dc.result.state === 'closed' && dc.result.changed === true, `Dock close hides the dock (${short(dc?.result)})`);
	const exMin = await P('explorer');
	h.check(exMin?.open === true && exMin.visible === false, `a minimized dock: the Explorer is open but not visible (${short(exMin)})`);
	const f3 = await show({ action: 'panel', panel: { name: 'Explorer', state: 'focus' } });
	h.check(f3?.result?.changed === true && f3.result.visible === true, `focus brings the minimized dock back (${short(f3?.result)})`);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	await reset();
	const d2 = await show({ action: 'panel', panel: { name: 'bottom dock', state: 'close' } });
	h.check(d2?.result?.changed === true && d2.result.tabs?.includes('Explorer'), `close again: hidden, its tabs listed (${short(d2?.result)})`);
	const bk = await show({ action: 'back' });
	h.check(bk?.result?.back === true, `back (${short(bk)})`);
	h.check((await panels()).dock.open === true, 'Back reopens the dock');
	const ls = await show({ action: 'panel', panel: { name: 'Left sidebar', state: 'toggle' } });
	h.check(ls?.result?.target === 'Left sidebar' && typeof ls.result.open === 'boolean', `Left sidebar toggles (${short(ls?.result)})`);
	await show({ action: 'back' });

	// ---- 6 ----------------------------------------------------------------------------------------------------
	await reset();
	const mv = await show({ action: 'panel', panel: { name: 'Explorer', state: 'move', to: 'right' } });
	h.check(mv?.result?.where === 'right' && mv.result.changed === true, `move to the right sidebar (${short(mv?.result)})`);
	await h.eventually(() => where('explorer'), (w) => w === 'right', 'the Explorer is in the right sidebar', 5000);
	await show({ action: 'back' });
	await h.eventually(() => where('explorer'), (w) => w === 'dock', 'Back puts it in the dock again', 5000);
	const mx = await show({ action: 'panel', panel: { name: 'Explorer', state: 'maximize' } });
	h.check(mx?.result?.maximized === true, `maximize a docked panel (${short(mx?.result)})`);
	h.check((await panels()).focusMode === 'dock', 'focus mode is the dock');
	const rs = await show({ action: 'panel', panel: { name: 'Explorer', state: 'restore' } });
	h.check(rs?.result?.maximized === false && (await panels()).focusMode === null, `restore (${short(rs?.result)})`);
	await reset();
	const mxf = await show({ action: 'panel', panel: { name: 'Statistics', state: 'maximize' } });
	h.check(/DOCKED panel/.test(errOf(mxf)) || mxf?.result?.maximized === true, `maximize on a non-docked panel says to dock it first (${errOf(mxf).slice(0, 120) || short(mxf?.result)})`);
	// 107b L1 (1.88): a floating window maximizes too (it fills the free screen) — put it back, or the Explorer under it
	// is not on screen for the collapse below
	if (mxf?.result?.maximized === true) await show({ action: 'panel', panel: { name: 'Statistics', state: 'restore' } });
	// 107b-int-2: the Explorer's panes register in an $effect after the dock's maximize/restore; on a loaded Deck slot
	// that lands after the next call (red on v1.87.0 Deck slots too, green on the Mac): wait for it, pacing reset between
	let col;
	for (let i = 0; i < 10; i++) {
		col = await show({ action: 'panel', panel: { name: 'Explorer', state: 'collapse', pane: 'tree' } });
		if (!/not on screen/.test(errOf(col))) break;
		await reset();
		await page.waitForTimeout(300);
	}
	h.check(col?.result?.pane === 'tree' && col.result.paneState === 'closed', `collapse the Explorer's folder tree (${short(col)})`);
	h.check((await P('explorer'))?.panes?.tree === false, 'panels reads the tree closed');
	const exp = await show({ action: 'panel', panel: { name: 'Explorer', state: 'expand', pane: 'left' } });
	h.check(exp?.result?.paneState === 'open' && (await P('explorer'))?.panes?.tree === true, `expand it again by side (${short(exp?.result)})`);

	// ---- 7 ----------------------------------------------------------------------------------------------------
	await reset();
	const sv = await show({ action: 'layout', layout: { name: 'E2E panels', state: 'save' } });
	h.check(sv?.result?.saved === true && sv.result.layouts.includes('E2E panels'), `save a layout (${short(sv)})`);
	const dup = await show({ action: 'layout', layout: { name: 'e2e panels', state: 'save' } });
	h.check(/show never overwrites one/.test(errOf(dup)), `an existing name is refused (${errOf(dup).slice(0, 100)})`);
	await show({ action: 'panel', panel: { name: 'Explorer', state: 'close' } });
	const ap = await show({ action: 'layout', layout: { name: 'E2E panels' } });
	h.check(ap?.result?.applied === true, `apply it (${short(ap)})`);
	await h.eventually(() => where('explorer'), (w) => w !== null, 'the layout brought the Explorer back', 8000);
	const nl = await show({ action: 'layout', layout: { name: 'No such layout' } });
	h.check(/no layout "No such layout": nothing changed/.test(errOf(nl)), 'an unknown layout changes nothing');

	// ---- 8 (107-int, claude:9 row; scout defect named-layout-closes-code-unasked) ------------------------------
	// a named layout WITHOUT Code applied while a Code tab holds unsaved text: the text is kept, the tab is still
	// dirty, and reopening Code shows the ● marker (closing the panel never discards a buffer)
	await reset();
	await show({ action: 'panel', panel: { name: 'Code', state: 'close' } });
	await h.eventually(() => where('code'), (w) => w === null, 'Code is closed before saving the layout', 5000);
	const sv2 = await show({ action: 'layout', layout: { name: 'E2E no code', state: 'save' } });
	h.check(sv2?.result?.saved === true, `save a layout with Code closed (${short(sv2)})`);
	const EDIT = '// unsaved 107-int\nreturn { out: 7 };\n';
	const tabId = await page.evaluate(async () => {
		const v = window.__tp.test.v1;
		const ex = v.explorer;
		await ex.loadExplorer();
		const item = await ex.addItemFromBytes(new TextEncoder().encode('// a file\nreturn { out: 1 };\n').buffer, 'layout-dirty.js', null);
		return v.codeWorkspace.openCode({ source: 'script', ref: { itemId: item.id } });
	});
	h.check(typeof tabId === 'string', `a .js file opens as a Code tab (${tabId})`);
	await h.eventually(() => where('code'), (w) => w !== null, 'Code is open', 8000);
	await page.evaluate(([id, code]) => window.__tp.test.v1.codeWorkspace.setTabCode(id, code), [tabId, EDIT]);
	const dirtyOf = () => page.evaluate((id) => { const t = window.__tp.test.v1.codeWorkspace.tabById(id); return t ? { code: t.code, dirty: t.code !== t.saved } : null; }, tabId);
	h.check((await dirtyOf())?.dirty === true, 'the tab is dirty before the layout');
	await reset();
	// 107b L1 (proof row): an apply over unsaved Code tabs asks the person first; their Apply applies it
	const ask2 = await show({ action: 'layout', layout: { name: 'E2E no code' } });
	h.check(ask2?.result?.needsConfirm === true, `the apply asks first over the unsaved tab (${short(ask2)})`);
	await page.evaluate(() => window.__tp.test.v1.personAsk.answerNewestAsk('Apply'));
	const ap2 = await show({ action: 'layout', layout: { name: 'E2E no code' }, confirmId: ask2?.result?.confirmId, wait: 10 });
	h.check(ap2?.result?.applied === true, `apply the layout without Code (${short(ap2)})`);
	await page.waitForTimeout(800);
	const after = await dirtyOf();
	h.check(after?.code === EDIT && after.dirty === true, `the unsaved text is kept and the tab is still dirty (${short(after)})`);
	await reset();
	await show({ action: 'panel', panel: { name: 'Code' } });
	await h.eventually(() => page.locator('.code-tab[data-dirty="true"]').count(), (n) => n >= 1, 'reopened Code shows the tab with the unsaved marker', 15000);
	h.check((await dirtyOf())?.code === EDIT, 'and the reopened tab holds the unsaved text');

	// 9. (67-panels-rebase) a person's own tool panel is a row of the read (custom) and answers show {panel: <its title>}:
	//    focus, set a value as the person would, a press is refused truthfully with no link to its tool, close; a
	//    move is refused (a tool panel is a floating window); with no tool panel open the read has no custom field
	await reset();
	h.check(!('custom' in ((await panels()) ?? {})), 'no tool panel open: the read has no custom field');
	await page.evaluate(() =>
		window.__tp.test.v1.agentPanels.applyAgentPanelMessage('e2e-tool-agent', {
			op: 'open',
			panel: {
				id: 'p1',
				owner: 'nobody',
				shared: true,
				agentName: 'E2E tool',
				spec: {
					v: 1,
					title: 'Sprite tool',
					controls: [
						{ type: 'slider', id: 'scale', label: 'Scale', min: 1, max: 8, step: 1, value: 2 },
						{ type: 'button', id: 'render', label: 'Render' }
					]
				}
			}
		})
	);
	await h.eventually(() => page.locator('[data-agent-panel]').count(), (n) => n === 1, 'the tool panel window is drawn (the one lazy chunk)', 15000);
	const row = (await panels())?.custom?.[0];
	h.check(row?.title === 'Sprite tool' && row.by === 'E2E tool' && row.usable === true && row.controls?.map((c) => c.id).join() === 'scale,render', `the read lists it under custom with its controls (${short(row)})`);
	const f9 = await show({ action: 'panel', panel: { name: 'sprite TOOL', state: 'focus' } });
	h.check(f9?.result?.custom === true && f9.result.front === true, `show panel by its title (any case) focuses it (${short(f9)})`);
	const s9 = await show({ action: 'panel', panel: { name: 'Sprite tool', set: { scale: 5 } } });
	h.check(s9?.result?.values?.scale === 5, `set moves the slider as the person would (${short(s9)})`);
	await h.eventually(() => page.locator('[data-agent-panel] [data-control="scale"] input[type=range]').inputValue(), (v) => v === '5', 'the slider on screen reads 5', 5000);
	const bad9 = await show({ action: 'panel', panel: { name: 'Sprite tool', set: { nope: 1 } } });
	h.check(/no control "nope"/.test(errOf(bad9)) && /scale slider/.test(errOf(bad9)), `an unknown control is refused with the list (${short(bad9)})`);
	await reset(); // show is paced at 6 a minute
	const p9 = await show({ action: 'panel', panel: { name: 'Sprite tool', press: 'render' } });
	h.check(/did not reach E2E tool/.test(errOf(p9)), `a press with no link to the tool says so, not success (${short(p9)})`);
	const m9 = await show({ action: 'panel', panel: { name: 'Sprite tool', state: 'move', to: 'dock' } });
	h.check(/floating window/.test(errOf(m9)), `a move is refused: a tool panel is a floating window (${short(m9)})`);
	await reset(); // show is paced at 6 a minute
	const anim9 = await show({ action: 'panel', panel: { name: 'Animation' } });
	h.check(anim9?.result?.panel === 'Animation', 'the app\'s own panel names still resolve to the registry');
	await reset(); // show is paced at 6 a minute
	const c9 = await show({ action: 'panel', panel: { name: 'Sprite tool', state: 'close' } });
	h.check(c9?.result?.state === 'closed', `close closes it (${short(c9)})`);
	await h.eventually(() => page.locator('[data-agent-panel]').count(), (n) => n === 0, 'the window is gone', 5000);
	const gone9 = await show({ action: 'panel', panel: { name: 'Sprite tool' } });
	h.check(/no panel "Sprite tool"/.test(errOf(gone9)), `once closed the title is unknown again (${short(gone9)})`);

	await h.finish(browser);
});
