// 37 R14: named workspace layouts — save the windows you have open under a name and switch
// between arrangements live (no page reload). The load-bearing checks are the ones on
// windows that STAY MOUNTED while closed (chat, the object list, the dock-family panels'
// docked flag): only the `onLayoutRestore` re-reads can move those.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { storage: { flowDocked: 'false', explorerDocked: 'true' } });
	const page = A.page;

	const st = (/** @type {string} */ k) => page.evaluate((key) => localStorage.getItem(key), k);
	// test-health-6dec: wait for an outcome (a slow runner applies a layout in more than the old fixed 600-1500 ms),
	// then read it; returns the last value (the check after it reports a miss)
	const settle = async (/** @type {() => Promise<any>} */ read, /** @type {(v: any) => boolean} */ ok, ms = 6000) => {
		const t0 = Date.now();
		let v = await read();
		while (!ok(v) && Date.now() - t0 < ms) {
			await page.waitForTimeout(150);
			v = await read();
		}
		return v;
	};
	const rectOf = (/** @type {string} */ sel) =>
		page.evaluate((s) => {
			const el = document.querySelector(s);
			if (!el) return null;
			const r = el.getBoundingClientRect();
			return { left: Math.round(r.left), top: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), shown: r.width > 0 };
		}, sel);
	/** drag a window by its header by (dx, dy) with the real mouse */
	async function dragHeader(/** @type {string} */ sel, dx, dy) {
		const r = await page.evaluate((s) => {
			// a point of the header that is really the header: another floating window (the
			// node editor opens at its own default rect) can sit over part of it
			const win = document.querySelector(s);
			const hd = win.querySelector('.move-handle');
			const b = hd.getBoundingClientRect();
			const y = b.top + b.height / 2;
			for (let x = b.left + 20; x < b.right - 20; x += 15) {
				const at = document.elementFromPoint(x, y);
				if (at && hd.contains(at) && !at.closest('button, input, select, a')) return { x, y };
			}
			return { x: b.left + 40, y };
		}, sel);
		await page.mouse.move(r.x, r.y);
		await page.mouse.down();
		await page.mouse.move(r.x + dx / 2, r.y + dy / 2, { steps: 5 });
		await page.mouse.move(r.x + dx, r.y + dy, { steps: 5 });
		await page.mouse.up();
		await page.waitForTimeout(200);
	}

	// ---- 1. arrangement Alpha: node editor FLOATING, Explorer docked, chat open at a dragged spot
	await page.evaluate(() => {
		const s = window.__tp?.test.v1;
		s.flowGraphClose.set(false);
		s.explorerClose.set(false);
		s.chatHidden.set('');
	});
	await page.waitForTimeout(800);
	h.check(!!(await rectOf('#flow-window'))?.shown, 'premise: the node editor opens floating');
	await dragHeader('#chat-window', -300, -120);
	const chatAlpha = await rectOf('#chat-window');
	const storedAlpha = JSON.parse((await st('win:chat')) ?? 'null');
	h.check(!!storedAlpha && Math.abs(storedAlpha.left - chatAlpha.left) <= 2, `premise: the chat drag persisted its rect (${JSON.stringify(storedAlpha)})`);
	await page.evaluate(() => window.__tp.test.v1.bottomDock.dockHeight.set(300));
	const saveA = await page.evaluate(() => window.__tp.test.v1.uiLayouts.saveLayout('Alpha'));
	h.check(saveA.ok && !saveA.updated, 'Alpha saved as a new layout');

	// ---- 2. arrangement Beta: node editor closed, profiler open, chat moved again, taller dock
	await page.evaluate(() => {
		const s = window.__tp?.test.v1;
		s.flowGraphClose.set(true);
		s.profilerClose.set(false);
	});
	await dragHeader('#chat-window', 220, 80);
	await page.evaluate(() => window.__tp.test.v1.bottomDock.dockHeight.set(420));
	await page.waitForTimeout(300);
	const chatBeta = await rectOf('#chat-window');
	h.check(Math.abs(chatBeta.left - chatAlpha.left) > 100, `premise: chat moved between the two (${chatAlpha.left} -> ${chatBeta.left})`);
	const saveB = await page.evaluate(() => window.__tp.test.v1.uiLayouts.saveLayout('Beta'));
	h.check(saveB.ok, 'Beta saved');
	const ids = await page.evaluate(() => {
		let list = [];
		window.__tp.test.v1.uiLayouts.uiLayouts.subscribe((v) => (list = v))();
		return list.map((l) => ({ id: l.id, name: l.name }));
	});
	h.check(ids.length === 2 && ids[0].name === 'Alpha' && ids[1].name === 'Beta', 'two layouts listed in save order');

	// ---- 3. apply Alpha
	const okA = await page.evaluate((id) => window.__tp.test.v1.uiLayouts.applyLayout(id), ids[0].id);
	await settle(() => rectOf('#chat-window'), (r) => !!r && Math.abs(r.left - chatAlpha.left) <= 2 && Math.abs(r.top - chatAlpha.top) <= 2);
	await settle(() => rectOf('#flow-window'), (r) => !!r?.shown);
	h.check(okA === true, 'applyLayout(Alpha) resolves true');
	const afterA = await page.evaluate(() => {
		const s = window.__tp?.test.v1;
		const read = (/** @type {any} */ store) => {
			let v;
			store.subscribe((x) => (v = x))();
			return v;
		};
		return {
			flowOpen: read(s.flowGraphClose) === false,
			profilerOpen: read(s.profilerClose) === false,
			explorerOpen: read(s.explorerClose) === false,
			chatOpen: read(s.chatHidden) === '',
			dockH: read(s.bottomDock.dockHeight)
		};
	});
	h.check(afterA.flowOpen, 'Alpha: the node editor is open again');
	h.check(!afterA.profilerOpen, 'Alpha: the profiler (opened after the save) is closed');
	h.check(afterA.explorerOpen && afterA.chatOpen, 'Alpha: Explorer and chat are open');
	h.check(afterA.dockH === 300, `Alpha: the bottom dock height comes back (${afterA.dockH})`);
	h.check(!!(await rectOf('#flow-window'))?.shown, 'Alpha: the node editor came back FLOATING');
	// the chat window never unmounts (class-hidden): only the dragWindow re-read can move it
	const chatAfterA = await rectOf('#chat-window');
	h.check(Math.abs(chatAfterA.left - chatAlpha.left) <= 2 && Math.abs(chatAfterA.top - chatAlpha.top) <= 2, `Alpha: the live chat window moved back (${chatAfterA.left},${chatAfterA.top} vs ${chatAlpha.left},${chatAlpha.top})`);

	// ---- 4. apply Beta
	await page.evaluate((id) => window.__tp.test.v1.uiLayouts.applyLayout(id), ids[1].id);
	await settle(() => rectOf('#chat-window'), (r) => !!r && Math.abs(r.left - chatBeta.left) <= 2);
	const chatAfterB = await rectOf('#chat-window');
	h.check(Math.abs(chatAfterB.left - chatBeta.left) <= 2, `Beta: the chat window moved to Beta's spot (${chatAfterB.left} vs ${chatBeta.left})`);
	const flowB = await page.evaluate(() => {
		let v;
		window.__tp.test.v1.flowGraphClose.subscribe((x) => (v = x))();
		return v;
	});
	h.check(flowB === true, 'Beta: the node editor is closed');

	// ---- 5. a docked flag on a mounted panel follows the layout (the panel re-read)
	await page.evaluate(() => localStorage.setItem('flowDocked', 'true'));
	await page.evaluate((id) => window.__tp.test.v1.uiLayouts.applyLayout(id), ids[0].id);
	await settle(async () => !!(await rectOf('#flow-window'))?.shown && (await st('flowDocked')) === 'false', (ok) => ok);
	h.check(!!(await rectOf('#flow-window'))?.shown && (await st('flowDocked')) === 'false', 'a stale docked flag is overwritten: Alpha re-floats the node editor');

	// ---- 6. the UI: menu ▸ Layouts popover saves, lists, applies, renames, deletes
	await page.evaluate(() => window.__tp.test.v1.closeMenu.set(false));
	await page.waitForTimeout(300);
	await page.click('#open-layouts');
	await page.waitForSelector('#layouts-menu');
	h.check(true, 'menu ▸ Layouts opens the popover');
	await page.fill('#layouts-menu-name', 'Gamma');
	await page.click('#layouts-menu-save');
	await page.waitForTimeout(200);
	const rows = await page.$$eval('#layouts-menu-list li', (els) => els.map((e) => e.textContent?.trim()));
	h.check(rows.length === 3 && rows[2]?.includes('Gamma'), `the saved layout is listed (${rows.join(' | ')})`);
	await page.fill('#layouts-menu-name', 'gamma');
	await page.click('#layouts-menu-save');
	await page.waitForTimeout(200);
	h.check((await page.$$('#layouts-menu-list li')).length === 3, 'saving the same name (any case) updates instead of adding');
	await page.click('#layouts-menu-list li:nth-child(1) .wl-apply');
	await settle(() => st('uiLayouts:active'), (a) => a === ids[0].id);
	h.check(await page.evaluate(() => localStorage.getItem('uiLayouts:active')) === ids[0].id, 'clicking a row applies it (Alpha marked active)');
	// rename Beta via the pencil
	await page.click('#open-layouts').catch(() => {});
	if (!(await page.$('#layouts-menu'))) {
		await page.evaluate(() => window.__tp.test.v1.uiLayouts.layoutsMenuOpen.set(true));
		await page.waitForSelector('#layouts-menu');
	}
	await page.click('#layouts-menu-list li:nth-child(2) .wl-icon[title="Rename"]');
	await page.fill('#layouts-menu-list .wl-rename', 'Beta two');
	await page.keyboard.press('Enter');
	await page.waitForTimeout(200);
	const names = await page.$$eval('#layouts-menu-list .wl-name', (els) => els.map((e) => e.textContent));
	h.check(names[1] === 'Beta two', `rename sticks (${names.join(',')})`);
	await page.click('#layouts-menu-list li:nth-child(3) .wl-danger');
	await page.waitForTimeout(200);
	h.check((await page.$$('#layouts-menu-list li')).length === 2, 'delete removes the row');
	await page.keyboard.press('Escape');
	await page.waitForTimeout(200);
	h.check(!(await page.$('#layouts-menu')), 'Escape closes the popover');

	// ---- 7. a reload is still a clean slate, and the list survives
	await h.freshReload(A);
	const reload = await page.evaluate(() => {
		let flow, list;
		window.__tp.test.v1.flowGraphClose.subscribe((x) => (flow = x))();
		window.__tp.test.v1.uiLayouts.uiLayouts.subscribe((x) => (list = x))();
		return { flowClosed: flow, count: list.length };
	});
	h.check(reload.flowClosed === true, 'after a reload nothing is open (no layout is applied at boot)');
	h.check(reload.count === 2, 'the saved layouts survive the reload');

	// ---- 8. Settings ▸ Interface carries the same list, searchable
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(true));
	await page.waitForTimeout(500);
	await page.getByText('Interface', { exact: true }).first().click();
	await settle(() => page.$$eval('#settings-layouts-list li', (els) => els.length).catch(() => 0), (n) => n === 2);
	const inSettings = await page.$$eval('#settings-layouts-list li', (els) => els.length).catch(() => 0);
	h.check(inSettings === 2, `Settings ▸ Interface lists the layouts (${inSettings})`);
	await page.click('#settings-layouts-list li:nth-child(1) .wl-apply');
	await settle(async () => (await page.evaluate(() => { let v; window.__tp.test.v1.settingsOpen.subscribe((x) => (v = x))(); return !v; })) && !!(await rectOf('#flow-window'))?.shown, (ok) => ok);
	const settingsClosed = await page.evaluate(() => {
		let v;
		window.__tp.test.v1.settingsOpen.subscribe((x) => (v = x))();
		return !v;
	});
	h.check(settingsClosed && !!(await rectOf('#flow-window'))?.shown, 'applying from Settings closes Settings and the layout STAYS (not undone by the panel restore)');

	// ---- 9. card 141.9904: a named layout over an UNSAVED Code tab asks first, as the Code window's own ✕ does.
	// Neither saved layout has Code open, so applying one closes it. The unsaved text lives in codeTabs (outside
	// the window), so it is never lost either way; what was missing is the question.
	const CODE_EDIT = 'object.position.y = 7; // unsaved 141.9904';
	const codeTab = await page.evaluate(async () => {
		const v = window.__tp.test.v1;
		await v.explorer.loadExplorer();
		const item = await v.explorer.addItemFromBytes(new TextEncoder().encode('object.position.y = 1;\n').buffer, 'layout-ask-141.js', null);
		return v.codeWorkspace.openCode({ source: 'script', ref: { itemId: item.id } });
	});
	const codeOpen = () => page.evaluate(() => {
		let v;
		window.__tp.test.v1.codeWorkspaceClose.subscribe((x) => (v = x))();
		return v === false;
	});
	const dirtyCode = () => page.evaluate(() => window.__tp.test.v1.codeWorkspace.dirtyTabs().map((t) => t.code));
	await h.eventually(codeOpen, (o) => o === true, 'premise (9): the Code window is open', 8000);
	await page.evaluate(([id, code]) => window.__tp.test.v1.codeWorkspace.setTabCode(id, code), [codeTab, CODE_EDIT]);
	h.check((await dirtyCode()).includes(CODE_EDIT), 'premise (9): the Code tab holds unsaved text');
	const flowBeforeAsk = !!(await rectOf('#flow-window'))?.shown;
	// the person's own click: menu ▸ Layouts ▸ Beta two (closes the node editor and Code)
	const openLayoutsMenu = async () => {
		await page.evaluate(() => window.__tp.test.v1.uiLayouts.layoutsMenuOpen.set(true));
		await page.waitForSelector('#layouts-menu');
	};
	await openLayoutsMenu();
	await page.click('#layouts-menu-list li:nth-child(2) .wl-apply');
	// 1.92 test-health: the question arrives after a lazy load on slow hosts: wait for it (5 s), never a fixed sleep
	const asked = await page.locator('#code-ws-confirm-all').waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false);
	h.check(asked, 'a layout over an unsaved Code tab asks Save all / Don\'t save / Cancel first');
	h.check((await codeOpen()) === true && !!(await rectOf('#flow-window'))?.shown === flowBeforeAsk, 'nothing is applied while it asks (Code still open, the node editor where it was)');
	if (asked) {
		await page.locator('#code-ws-confirm-all-cancel').click();
		await page.locator('#code-ws-confirm-all').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
	}
	h.check((await codeOpen()) === true && (await page.locator('#code-ws-confirm-all').count()) === 0, 'Cancel keeps the Code window open');
	h.check(!!(await rectOf('#flow-window'))?.shown === flowBeforeAsk && (await st('uiLayouts:active')) === ids[0].id, 'Cancel applies nothing (the node editor and the active layout unchanged)');
	h.check((await dirtyCode()).includes(CODE_EDIT), 'after Cancel the unsaved text is still in its tab');
	// Save all: the layout applies and the text is saved, not lost
	if (!(await page.$('#layouts-menu'))) await openLayoutsMenu();
	await page.click('#layouts-menu-list li:nth-child(2) .wl-apply');
	if (await page.locator('#code-ws-confirm-all').waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) {
		await page.locator('#code-ws-confirm-all-save').click();
		// 1.92 test-health: the save + the layout land after lazy work on slow hosts: wait for the outcome (5 s), not 900 ms
		const t0 = Date.now();
		while (Date.now() - t0 < 5000 && ((await codeOpen()) !== false || !!(await rectOf('#flow-window'))?.shown)) await page.waitForTimeout(150);
	}
	h.check((await codeOpen()) === false && !(await rectOf('#flow-window'))?.shown, 'Save all: the layout is applied (Code and the node editor closed)');
	const savedText = await page.evaluate((id) => window.__tp.test.v1.codeWorkspace.tabById(id)?.saved ?? null, codeTab);
	h.check(savedText === CODE_EDIT, `Save all saved the text before the window closed (${JSON.stringify(savedText)})`);
	// counterfactual: with nothing unsaved a layout applies at once, no question
	await page.evaluate(() => window.__tp.test.v1.codeWorkspaceClose.set(false));
	await h.eventually(codeOpen, (o) => o === true, 'premise (9): Code open again, nothing unsaved', 8000);
	if (!(await page.$('#layouts-menu'))) await openLayoutsMenu();
	await page.click('#layouts-menu-list li:nth-child(2) .wl-apply');
	// 1.92 test-health: wait for the outcome (Code closed, 6 s) instead of sampling after 700 ms; the question's absence is read after it
	{ const t0 = Date.now(); while (Date.now() - t0 < 6000 && (await codeOpen()) !== false) await page.waitForTimeout(150); }
	h.check((await page.locator('#code-ws-confirm-all').count()) === 0 && (await codeOpen()) === false, 'counterfactual: with nothing unsaved the layout applies without asking');


	// ---- 10. card 141.9904b: a scene's REMEMBERED layout (Remember layout per scene) never shuts unsaved Code tabs
	// away and never asks (opening a scene is not the moment for a question): it applies the rest, Code stays open
	// with its tabs, and ONE toast says so.
	const v1 = (/** @type {string} */ path) => page.evaluate((p) => {
		let v;
		p.split('.').reduce((o, k) => o[k], window.__tp.test.v1).subscribe((x) => (v = x))();
		return v;
	}, path);
	const setScene = (/** @type {string | null} */ name) =>
		page.evaluate((n) => window.__tp.test.v1.levels.currentLevel.set(n ? { hash: '', name: n, unsaved: true } : null), name);
	const keptToasts = () => page.evaluate(() => {
		let list = [];
		window.__tp.test.v1.toastStore.subscribe((t) => (list = t))();
		return list.map((t) => (typeof t === 'string' ? t : t?.text || '')).filter((t) => /Code stayed open/.test(t));
	});
	await page.evaluate(() => {
		const v = window.__tp.test.v1;
		v.uiLayouts.layoutsMenuOpen.set(false); // section 9's popover is modal: it would cover the editor typed into below
		v.windowPrefs.layoutPerScene.set(true);
		v.codeWorkspaceClose.set(true);
		v.explorerClose.set(true);
	});
	await setScene('Layouts 10 A');
	await page.waitForTimeout(400);
	await setScene('Layouts 10 B'); // A is remembered with Code (and the Explorer) closed
	await page.waitForTimeout(400);
	await page.evaluate(() => window.__tp.test.v1.codeWorkspaceClose.set(false));
	await h.eventually(codeOpen, (o) => o === true, 'premise (10): Code open in scene B, nothing unsaved', 8000);
	h.check((await dirtyCode()).length === 0, 'premise (10): no unsaved Code tab yet');
	// counterfactual: nothing unsaved, so scene A's layout closes Code as it always did, no toast
	await setScene('Layouts 10 A');
	// 1.92 test-health: wait for the outcome (Code closed, 6 s) instead of sampling after 1.5 s; the toast's absence is read after it
	{ const t0 = Date.now(); while (Date.now() - t0 < 6000 && (await codeOpen()) !== false) await page.waitForTimeout(150); }
	h.check((await codeOpen()) === false && (await keptToasts()).length === 0, "counterfactual (10): with nothing unsaved a scene's layout closes Code, no toast");
	await setScene('Layouts 10 B'); // B is remembered with Code open
	await h.eventually(codeOpen, (o) => o === true, "premise (10): scene B's layout opens Code again", 8000);
	const CODE_EDIT_10 = 'object.position.y = 9; // unsaved 141.9904b';
	// typed into its editor, as a person does (a store write under a mounted editor is overwritten by its buffer)
	await page.locator(`[data-pane="${codeTab}"] .cm-content`).click();
	await page.keyboard.press('ControlOrMeta+A');
	await page.keyboard.insertText(CODE_EDIT_10);
	await page.waitForTimeout(300);
	// a window scene A's layout closes: proof the rest of the layout was applied
	await page.evaluate(() => window.__tp.test.v1.explorerClose.set(false));
	h.check((await dirtyCode()).includes(CODE_EDIT_10), 'premise (10): the Code tab holds unsaved text');
	await page.waitForTimeout(300);
	await setScene('Layouts 10 A');
	// the layout applies after the Code ask resolves: wait for its outcome (toast + Explorer) up to 10 s, not a fixed 1.5 s (slow hosts)
	{ const t0 = Date.now(); while (Date.now() - t0 < 10000 && ((await keptToasts()).length === 0 || (await v1('explorerClose')) !== true)) await page.waitForTimeout(150); }
	h.check((await page.locator('#code-ws-confirm-all').count()) === 0, 'opening a scene asks nothing (no Save all / Don\'t save / Cancel)');
	h.check((await codeOpen()) === true, "the scene's layout leaves the Code window open over its unsaved tab");
	h.check((await dirtyCode()).includes(CODE_EDIT_10), '...with the unsaved text still in its tab');
	h.check((await v1('explorerClose')) === true, "...and the rest of the layout is applied (the Explorer, open in B, is closed as scene A had it)");
	const kept = await keptToasts();
	h.check(kept.length === 1 && /1 unsaved tab\b/.test(kept[0]), `ONE toast says Code stayed open and why (${JSON.stringify(kept)})`);
	await page.evaluate(() => window.__tp.test.v1.windowPrefs.layoutPerScene.set(false));
	await setScene(null);

	await h.finish(browser);
});
