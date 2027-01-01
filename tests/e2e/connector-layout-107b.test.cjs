// 107b L1 (roadmap 107 part 2, Layouts and docking) — show arrange / layout / maximize / popout / Inspector sections
// through a real connector tab, against the fake relay. One page, no frames needed (layout is DOM + stores).
//   1. arrange: Explorer left, Flow + Code docked and split 60/40, dock height + left width, in ONE call; the answer
//      lists every move; Back puts the EXACT layout back (the layout keys and the open set compared before/after)
//   2. all or nothing: a bad name in step 2 changes nothing (planned first); a step the app refuses at run time
//      (Inspector as half of a dock split) puts step 1 back
//   3. group two floating windows as tabs of one window; Back ungroups; a window that takes no tabs says so
//   4. Lock layout on: arrange and layout apply are refused; a VR headset refuses arrange
//   5. named layouts: list reads with no question; delete, Back puts the same record back
//   6. (proof row) a layout applied while Code holds an unsaved tab asks first: Cancel changes nothing, Apply applies
//      and the text is kept
//   7. maximize a floating window: Statistics (its own full size) and the Flow editor (into the dock, maximized);
//      restore puts each back
//   8. popout and fullscreen put the person's own button up and change nothing by themselves
//   9. Configure Scene: open at a section, collapse it, filter, an unknown section lists the real ones, Back
// Run: APP_URL='https://theprototype.app:7350/' npm run e2e -- connector-layout-107b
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
	const call = async (tool, args = {}, timeout = 60000) => {
		const id = 'l' + ++seq;
		relay.call(id, tool, args, 'edit');
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const reset = () => page.evaluate(() => window.__tp.test.v1.showTool.showToolResetForTest());
	const show = (args) => call('show', args);
	const errOf = (r) => (r?.type === 'error' ? r.error?.message ?? '' : '');
	const where = (key) => page.evaluate((k) => window.__tp.test.v1.dockMenu.windowWhere(k), key);
	const press = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if (await btn.isVisible().catch(() => false)) {
			await btn.click();
			return 'clicked';
		}
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
	/** the layout as Windows > Layouts would save it: every layout key + the open set (the exact-Back fingerprint) */
	const fingerprint = () =>
		page.evaluate(() => {
			const r = window.__tp.test.v1.uiLayouts.captureLayout('fp');
			const st = Object.fromEntries(Object.entries(r.storage).filter(([k]) => !/^win:/.test(k)).sort(([a], [b]) => a.localeCompare(b)));
			return JSON.stringify({ open: r.open, dockTab: r.dockTab, storage: st });
		});
	const read = (fn) => page.evaluate(fn);
	await page.evaluate(() => window.__tp.test.v1.safeStorage.setItem('show:allow:panel', 'always'));

	// ---- 1 ----------------------------------------------------------------------------------------------------
	await reset();
	await show({ action: 'panel', panel: { name: 'Explorer', to: 'dock' } });
	await reset();
	const fp0 = await fingerprint();
	const arr = await show({
		action: 'arrange',
		arrange: { moves: [
			{ name: 'Explorer', to: 'left' },
			{ name: 'Flow editor', to: 'dock' },
			{ name: 'Code', to: 'dock' },
			{ split: ['Flow editor', 'Code'], ratio: 0.6 },
			{ size: { dock: 380, left: 320 } }
		] }
	});
	h.check(arr?.result?.arranged?.length === 5, `arrange: five moves in one call (${short(arr)})`);
	// the lazy Code window lands in the dock a moment after the answer (measured 0.1-0.9 s on 1.92.1 and 1.92.2 alike):
	// wait for the same three places instead of reading them at once
	await h.eventually(
		async () => [await where('explorer'), await where('flow'), await where('code')].join(' '),
		(w) => w === 'left dock dock',
		'Explorer left, Flow and Code in the dock',
		10000
	);
	const split = await read(() => { let s; window.__tp.test.v1.bottomDock.dockSplits.subscribe((v) => (s = v))(); return s; });
	h.check(split.some((p) => p.a === 'flow' && p.b === 'code' && Math.abs(p.r - 0.6) < 0.01), `the dock splits Flow | Code at 0.6 (${short(split)})`);
	const sizes = await read(() => { const v = window.__tp.test.v1; let d, w; v.bottomDock.dockHeight.subscribe((x) => (d = x))(); v.sidebars.sidebarWidth.subscribe((x) => (w = x))(); return { d, left: w.left, want: v.bottomDock.clampDockHeight(380), wantL: v.sidebars.clampWidth(320) }; });
	h.check(sizes.d === sizes.want && sizes.left === sizes.wantL, `the dock is ${sizes.want} px high and the left sidebar ${sizes.wantL} px wide, as clamped (${short(sizes)})`);
	h.check((await fingerprint()) !== fp0, 'the layout changed');
	const bk1 = await show({ action: 'back' });
	h.check(bk1?.result?.back === true && /put your layout back/.test(bk1.result.did ?? ''), `ONE Back (${short(bk1)})`);
	await page.waitForTimeout(600);
	const fp1 = await fingerprint();
	h.check(fp1 === fp0, `Back restores the exact layout (${fp1 === fp0 ? 'same' : fp0.slice(0, 200) + ' vs ' + fp1.slice(0, 200)})`);
	h.check((await where('explorer')) === 'dock', 'the Explorer is in the dock again');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	await reset();
	const bad = await show({ action: 'arrange', arrange: { moves: [{ name: 'Explorer', to: 'right' }, { name: 'Animations window', to: 'left' }] } });
	h.check(/move 2: no panel "Animations window"/.test(errOf(bad)) && /Nothing changed/.test(errOf(bad)), `a bad name in step 2: refused before anything moves (${errOf(bad).slice(0, 120)})`);
	h.check((await where('explorer')) === 'dock' && (await fingerprint()) === fp0, 'and nothing moved');
	const late = await show({ action: 'arrange', arrange: { moves: [{ name: 'Explorer', to: 'right' }, { split: ['Inspector', 'Code'] }] } });
	h.check(/move 2: .*cannot be a dock tab/.test(errOf(late)) && /put back/.test(errOf(late)), `a run-time refusal in step 2 puts step 1 back (${errOf(late).slice(0, 160)})`);
	await page.waitForTimeout(400);
	h.check((await where('explorer')) === 'dock', 'the Explorer is in the dock again (all or nothing)');
	const refused = await show({ action: 'arrange', arrange: { moves: [{ name: 'Settings', to: 'left' }] } });
	h.check(/not something show opens \(settings\)/.test(errOf(refused)), `a refused surface is refused in arrange too (${errOf(refused).slice(0, 100)})`);

	// ---- 3 ----------------------------------------------------------------------------------------------------
	await reset();
	const grp = await show({ action: 'arrange', arrange: { moves: [{ group: ['Statistics', 'Objects'] }] } });
	h.check(/grouped Statistics \+ Objects/.test(grp?.result?.arranged?.[0] ?? ''), `group two floating windows (${short(grp)})`);
	const members = await read(() => window.__tp.test.v1.windowTabs.groupOfKey('stats')?.members ?? []);
	h.check(members.includes('stats') && members.includes('objects'), `one window, two tabs (${short(members)})`);
	await show({ action: 'back' });
	await page.waitForTimeout(600);
	const membersAfter = await read(() => window.__tp.test.v1.windowTabs.groupOfKey('stats')?.members ?? []);
	h.check(!membersAfter.includes('objects'), `Back ungroups them (${short(membersAfter)})`);
	const noTabs = await show({ action: 'arrange', arrange: { moves: [{ group: ['Statistics', 'Free assets'] }] } });
	h.check(/Free assets has no floating window to group/.test(errOf(noTabs)), `a window that does not take tabs says so (${errOf(noTabs).slice(0, 100)})`);

	// ---- 4 ----------------------------------------------------------------------------------------------------
	await reset();
	await show({ action: 'layout', layout: { name: 'E2E L1', state: 'save' } });
	await page.evaluate(() => window.__tp.test.v1.windowPrefs.layoutLocked.set(true));
	const lockedA = await show({ action: 'arrange', arrange: { moves: [{ name: 'Explorer', to: 'left' }] } });
	const lockedL = await show({ action: 'layout', layout: { name: 'E2E L1' } });
	await page.evaluate(() => window.__tp.test.v1.windowPrefs.layoutLocked.set(false));
	h.check(/locked the layout/.test(errOf(lockedA)) && /locked the layout/.test(errOf(lockedL)), `Lock layout refuses arrange and apply (${errOf(lockedA).slice(0, 80)})`);
	h.check((await where('explorer')) === 'dock', 'and nothing moved under the lock');
	await page.evaluate(() => window.__tp.test.v1.isVRMode.set(true));
	const vr = await show({ action: 'arrange', arrange: { moves: [{ name: 'Explorer', to: 'left' }] } });
	await page.evaluate(() => window.__tp.test.v1.isVRMode.set(false));
	h.check(/VR headset/.test(errOf(vr)), `a headset refuses arrange (${errOf(vr).slice(0, 80)})`);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	await reset();
	await page.evaluate(() => window.__tp.test.v1.safeStorage.removeItem('show:allow:panel'));
	await page.evaluate(() => { const v = window.__tp.test.v1; v.showGrants.revokeAllGrants?.(); v.showGrants.sessionAnswers?.clear?.(); });
	const ls = await show({ action: 'layout', layout: { state: 'list' } });
	h.check(!ls?.result?.needsConfirm && ls?.result?.layouts?.some((l) => l.name === 'E2E L1'), `list reads with no question (${short(ls)})`);
	await page.evaluate(() => window.__tp.test.v1.safeStorage.setItem('show:allow:panel', 'always'));
	const idBefore = await read(() => { let l; window.__tp.test.v1.uiLayouts.uiLayouts.subscribe((v) => (l = v))(); return l.find((x) => x.name === 'E2E L1')?.id; });
	const del = await show({ action: 'layout', layout: { name: 'e2e l1', state: 'delete' } });
	h.check(del?.result?.deleted === true && !del.result.layouts.includes('E2E L1'), `delete by name, any case (${short(del)})`);
	await show({ action: 'back' });
	const idAfter = await read(() => { let l; window.__tp.test.v1.uiLayouts.uiLayouts.subscribe((v) => (l = v))(); return l.find((x) => x.name === 'E2E L1')?.id; });
	h.check(!!idBefore && idAfter === idBefore, `Back puts the same layout back (${idBefore} / ${idAfter})`);

	// ---- 6 (proof row) ----------------------------------------------------------------------------------------
	await reset();
	const EDIT = '// unsaved 107b\nreturn { out: 9 };\n';
	const tabId = await page.evaluate(async () => {
		const v = window.__tp.test.v1;
		await v.explorer.loadExplorer();
		const item = await v.explorer.addItemFromBytes(new TextEncoder().encode('// a file\nreturn { out: 1 };\n').buffer, 'layout-107b.js', null);
		return v.codeWorkspace.openCode({ source: 'script', ref: { itemId: item.id } });
	});
	await h.eventually(() => where('code'), (w) => w !== null, 'Code is open', 8000);
	await page.evaluate(([id, code]) => window.__tp.test.v1.codeWorkspace.setTabCode(id, code), [tabId, EDIT]);
	await show({ action: 'panel', panel: { name: 'Explorer', state: 'close' } });
	await reset();
	const q1 = await show({ action: 'layout', layout: { name: 'E2E L1' } });
	h.check(q1?.result?.needsConfirm === true && /unsaved Code tab/.test(q1.result.summary ?? ''), `apply over an unsaved Code tab asks first (${short(q1)})`);
	h.check((await where('explorer')) === null, 'nothing applied while asking');
	h.check((await press('Cancel')) !== 'none', 'the person presses Cancel');
	const c1 = await show({ action: 'layout', layout: { name: 'E2E L1' }, confirmId: q1?.result?.confirmId, wait: 10 });
	h.check(c1?.result?.cancelled === true && (await where('explorer')) === null, `Cancel: nothing changed (${short(c1)})`);
	const q2 = await show({ action: 'layout', layout: { name: 'E2E L1' } });
	h.check(q2?.result?.needsConfirm === true, 'asked again');
	h.check((await press('Apply')) !== 'none', 'the person presses Apply');
	const c2 = await show({ action: 'layout', layout: { name: 'E2E L1' }, confirmId: q2?.result?.confirmId, wait: 10 });
	h.check(c2?.result?.applied === true, `Apply: the layout is applied (${short(c2)})`);
	await h.eventually(() => where('explorer'), (w) => w !== null, 'the layout brought the Explorer back', 8000);
	const kept = await read(() => window.__tp.test.v1.codeWorkspace.dirtyTabs().map((t) => t.code));
	h.check(kept.includes(EDIT), 'the unsaved text is kept, still unsaved');
	await page.evaluate((id) => { const v = window.__tp.test.v1.codeWorkspace; const t = v.tabById(id); if (t) v.setTabCode(id, t.saved); }, tabId);

	// ---- 7 ----------------------------------------------------------------------------------------------------
	await reset();
	await show({ action: 'panel', panel: { name: 'Statistics', to: 'floating' } });
	await h.eventually(() => where('stats'), (w) => w === 'floating', 'Statistics floats', 5000);
	const rectOf = (sel) => page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null; }, sel);
	const statsSel = await read(() => { const n = window.__tp.test.v1.windowTabs.nodeOf('stats'); return n?.id ? '#' + n.id : null; });
	const r0 = statsSel ? await rectOf(statsSel) : null;
	const mxS = await show({ action: 'panel', panel: { name: 'Statistics', state: 'maximize' } });
	h.check(mxS?.result?.maximized === true && /Size > Full/.test(mxS.result.note ?? ''), `maximize a floating window with sizes: its full size (${short(mxS)})`);
	await page.waitForTimeout(400);
	const r1 = statsSel ? await rectOf(statsSel) : null;
	h.check(!!r0 && !!r1 && r1.w * r1.h > r0.w * r0.h, `it grew (${short(r0)} -> ${short(r1)})`);
	const rsS = await show({ action: 'panel', panel: { name: 'Statistics', state: 'restore' } });
	h.check(rsS?.result?.maximized === false, `restore (${short(rsS)})`);
	await page.waitForTimeout(600);
	await reset();
	await show({ action: 'panel', panel: { name: 'Flow editor', to: 'floating' } });
	await h.eventually(() => where('flow'), (w) => w === 'floating', 'the Flow editor floats', 5000);
	const mxF = await show({ action: 'panel', panel: { name: 'Flow editor', state: 'maximize' } });
	h.check(mxF?.result?.maximized === true && mxF.result.where === 'dock' && /dock/.test(mxF.result.note ?? ''), `a floating editor with no sizes: into the dock, maximized (${short(mxF)})`);
	h.check((await read(() => { let f; window.__tp.test.v1.focusMode.focusMode.subscribe((v) => (f = v))(); return f; })) === 'dock', 'focus mode is the dock');
	await show({ action: 'panel', panel: { name: 'Flow editor', state: 'restore' } });
	await h.eventually(() => where('flow'), (w) => w === 'floating', 'restore floats it again', 8000);

	// ---- 8 ----------------------------------------------------------------------------------------------------
	await reset();
	const po = await show({ action: 'panel', panel: { name: 'Flow editor', state: 'popout' } });
	h.check(po?.result?.asked === true && po.result.changed === false, `popout asks for the person's click (${short(po)})`);
	h.check(await page.locator('button', { hasText: /^\s*Pop out Flow editor\s*$/ }).last().isVisible().catch(() => false), 'a "Pop out Flow editor" button is on their screen');
	h.check((await where('flow')) === 'floating', 'nothing popped out by itself');
	const fs = await show({ action: 'layout', layout: { state: 'fullscreen' } });
	h.check(fs?.result?.asked === true && !(await read(() => !!document.fullscreenElement)), `fullscreen asks for the person's click (${short(fs)})`);

	// ---- 9 ----------------------------------------------------------------------------------------------------
	await reset();
	await page.evaluate(() => window.__tp.test.v1.inspectorFilter.set(''));
	const sec = await show({ action: 'panel', panel: { name: 'Configure Scene', section: 'Physics' } });
	h.check(sec?.result?.section === 'Physics' && sec.result.sectionOpen === true, `Configure Scene opens at Physics, expanded (${short(sec)})`);
	h.check((sec?.result?.sections ?? []).some((s) => s.name === 'Environment'), 'the answer lists its sections');
	const fogAlias = await show({ action: 'panel', panel: { name: 'Configure Scene', section: 'Fog' } });
	h.check(fogAlias?.result?.section === 'Environment', `an alias lands on its section (${short(fogAlias?.result?.section)})`);
	const colS = await show({ action: 'panel', panel: { name: 'Configure Scene', section: 'Physics', state: 'collapse' } });
	h.check(colS?.result?.sectionOpen === false, `collapse Physics (${short(colS?.result)})`);
	const stored = await read(() => localStorage.getItem('inspector:sec:Physics'));
	h.check(stored === 'closed', `the person's own stored collapse key says closed (${stored})`);
	const flt = await show({ action: 'panel', panel: { name: 'Configure Scene', filter: 'fog' } });
	h.check(flt?.result?.filter === 'fog' && (await read(() => { let f; window.__tp.test.v1.inspectorFilter.subscribe((v) => (f = v))(); return f; })) === 'fog', `filter sets the search box (${short(flt?.result?.filter)})`);
	await show({ action: 'back' });
	h.check((await read(() => { let f; window.__tp.test.v1.inspectorFilter.subscribe((v) => (f = v))(); return f; })) === '', 'Back clears the filter again');
	// a section inside another one opens both (Play was closed; the inner one is a lazy chunk)
	const inner = await show({ action: 'panel', panel: { name: 'Configure Scene', section: 'Step and hit sounds' } });
	h.check(inner?.result?.section === 'Step and hit sounds' && inner.result.sectionOpen === true && (inner.result.sections ?? []).some((s) => s.name === 'Play' && s.open), `the step sounds inside Play open by name, Play with them (${short(inner?.result ?? inner)})`);
	const unkS = await show({ action: 'panel', panel: { name: 'Configure Scene', section: 'Nope section' } });
	h.check(/no section "Nope section"/.test(errOf(unkS)) && /Physics/.test(errOf(unkS)), `an unknown section lists the real ones (${errOf(unkS).slice(0, 160)})`);
	const pl = await call('show', { action: 'panels' });
	h.check((pl?.result?.panels?.find((p) => p.id === 'scene')?.sections ?? []).some((s) => s.name === 'Physics'), 'panels lists the open Configure Scene\'s sections');

	await h.finish(browser);
});
