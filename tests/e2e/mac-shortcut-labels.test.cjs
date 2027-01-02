// mac-shortcut-labels: on a Mac every shortcut label reads as the macOS glyphs (⌘S, ⇧⌘Z: Control,
// Option, Shift, Command in Apple order, then the key, no plus signs), and the Cmd form of each one
// works; everywhere else every label is unchanged. ONE formatter (src/lib/keyLabel.js) decides, and it
// reads navigator.platform / userAgentData.platform once, so the platform is SPOOFED per page from the
// first frame: the suite proves both halves on any machine (a Mac, the Deck, a GitHub runner).
//
// Five labels, each read on a "Mac" page and pressed in its Cmd form there, then read again on a
// "Linux" page where they must be exactly what v1.88.1 printed:
//   1 Explorer's Save scene button title   (Ctrl+S)   -> Meta+S saves the open scene
//   2 the burger's command-search hint      (Ctrl+K)   -> Meta+K opens the palette
//   3 a command palette row (Duplicate)     (Ctrl+D)   -> Meta+D duplicates the selection
//   4 Settings > Shortcuts (Undo)           (Ctrl+Z)   -> Meta+Z undoes
//   5 the shortcut sheet (Select all)       (Ctrl+A)   -> Meta+A selects every object
// plus the one deliberate exception: focus mode keeps the real Control on a Mac, ⌃Space (Cmd+Space is
// Spotlight). Prose ("hold Cmd and click") keeps the words; tests/unit/keyLabel.test.js covers it.
const h = require('./helpers.cjs');

/** @param {'mac' | 'linux'} os */
const spoof = (os) => [
	(o) => {
		const platform = o === 'mac' ? 'MacIntel' : 'Linux x86_64';
		const uaPlatform = o === 'mac' ? 'macOS' : 'Linux';
		Object.defineProperty(Navigator.prototype, 'platform', { get: () => platform, configurable: true });
		const real = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgentData');
		if (real) {
			Object.defineProperty(Navigator.prototype, 'userAgentData', {
				configurable: true,
				get() {
					const d = real.get.call(this);
					return new Proxy(d, { get: (t, k) => (k === 'platform' ? uaPlatform : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
				}
			});
		}
	},
	os
];

const store = (page, path) =>
	page.evaluate((p) => {
		let v;
		const s = p.split('.').reduce((o, k) => o[k], window.__tp.test.v1);
		s.subscribe((x) => (v = x))();
		return v;
	}, path);
const set = (page, path, value) =>
	page.evaluate(
		({ p, value }) => p.split('.').reduce((o, k) => o[k], window.__tp.test.v1).set(value),
		{ p: path, value }
	);
const childCount = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g.children.length))()));
const selectedCount = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.selectedObjects.subscribe((s) => r((s ?? []).length))()));
const create = (page, cmd) => page.evaluate((c) => window.__tp.test.v1.commandsHandler.sceneCommand(c), cmd);
const blur = (page) => page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur?.());

/** read the five labels (and the exception) on one page; leaves every surface closed */
// mac-shortcut-labels-4: how a hint element draws its glyphs. `g` = the text of its .key-glyphs span(s) (the ONE
// shared KeyHint class), `sans` = every such span is in a non-mono stack, `loose` = it starts with a modifier
// glyph that is NOT inside .key-glyphs (a hint that skipped the shared renderer).
const GLYPH_SRC = '^[\\u2303\\u2325\\u21E7\\u2318]';
function glyphInfo(el, src) {
	const spans = [...el.querySelectorAll('.key-glyphs')];
	const first = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim() ? 1 : 3) }).nextNode();
	return {
		g: spans.map((s) => s.textContent).join(''),
		sans: spans.length > 0 && spans.every((s) => !/mono/i.test(getComputedStyle(s).fontFamily)),
		loose: !!first && new RegExp(src).test(first.textContent.trim()) && !first.parentElement.closest('.key-glyphs')
	};
}
const glyphsOf = (loc) => loc.evaluate((el, [fn, src]) => new Function('return ' + fn)()(el, src), [glyphInfo.toString(), GLYPH_SRC]);
const glyphsAll = (page, sel) => page.evaluate(([sel, fn, src]) => [...document.querySelectorAll(sel)].map((el) => ({ t: el.textContent.trim(), ...new Function('return ' + fn)()(el, src) })), [sel, glyphInfo.toString(), GLYPH_SRC]);

async function readLabels(page) {
	const out = {};
	// 1 — Save scene: a named scene, dirty, with the Explorer mounted
	await page.evaluate(() => window.__tp.test.v1.levels.saveSceneAsLevel('Keys'));
	await h.eventually(() => store(page, 'levels.currentLevel'), (l) => l?.name === 'Keys', 'premise: a named scene is open');
	await create(page, '/create cone');
	await h.eventually(() => store(page, 'sceneIdentity.sceneDirty'), (d) => d === true, 'premise: the scene is dirty', 15000);
	await page.evaluate(() => {
		window.__tp.test.v1.explorerClose.set(false);
		window.__tp.test.v1.bottomDock.bottomDockActive.set('explorer');
	});
	await page.waitForSelector('#explorer-save-scene', { timeout: 15000 });
	out.save = await page.locator('#explorer-save-scene').getAttribute('title');

	// 2 — the burger's search row
	await set(page, 'closeMenu', false);
	await page.waitForSelector('#open-command-palette .side-hint', { timeout: 5000 });
	out.search = (await page.locator('#open-command-palette .side-hint').textContent())?.trim();
	out.gSearch = await glyphsOf(page.locator('#open-command-palette .side-hint'));
	await set(page, 'closeMenu', true);

	// 2b — a ContextMenu row (the viewport menu's Undo), mac-shortcut-labels-4
	await page.evaluate(() => window.__tp.test.v1.viewportMenu.set({ x: 260, y: 160, point: [0, 0, 0] }));
	const undoRow = page.locator('[role="menuitem"]').filter({ hasText: 'Undo' }).first().locator('.ctx-hint');
	await undoRow.waitFor({ timeout: 5000 });
	out.ctx = (await undoRow.textContent())?.trim();
	out.gCtx = await glyphsOf(undoRow);
	out.gCtxAll = await glyphsAll(page, '.ctx-hint');
	await page.evaluate(() => window.__tp.test.v1.viewportMenu.set(null));
	await page.waitForTimeout(300);

	// 3 — a palette row
	await set(page, 'commandPaletteOpen', true);
	await page.waitForSelector('#command-palette-input', { timeout: 5000 });
	await page.locator('#command-palette-input').fill('>Duplicate');
	const row = page.locator('#command-palette-list [data-command="shortcut:objects.duplicate"] .cp-keys').first();
	await row.waitFor({ timeout: 5000 });
	out.palette = (await row.textContent())?.trim();
	out.gPalette = await glyphsOf(row);
	await set(page, 'commandPaletteOpen', false);

	// 4 — Settings > Shortcuts
	await set(page, 'settingsSection', 'shortcuts');
	await set(page, 'settingsOpen', true);
	const undoKeys = page.locator('[data-shortcut="history.undo"] .sc-keys').first();
	await undoKeys.waitFor({ timeout: 10000 });
	out.settings = (await undoKeys.textContent())?.trim();
	out.focus = (await page.locator('[data-shortcut="view.focus"] .sc-keys').first().textContent().catch(() => ''))?.trim();
	out.settingsKeys = (await page.locator('.sc-keys').allTextContents()).map((t) => t.trim()).filter((t) => t && t !== 'Not set');
	out.gSettings = await glyphsOf(undoKeys);
	out.gSettingsAll = await glyphsAll(page, '.sc-keys');
	await set(page, 'settingsOpen', false);

	// 5 — the shortcut sheet
	await set(page, 'shortcutsRegistry.cheatSheetOpen', true);
	const kbd = page.locator('.sheet-row[data-shortcut-id="objects.select-all"] .sheet-keys kbd');
	await kbd.first().waitFor({ timeout: 5000 });
	out.sheet = (await kbd.allTextContents()).map((s) => s.trim());
	out.gSheet = await glyphsOf(kbd.first());
	out.gSheetAll = await glyphsAll(page, '.sheet-keys kbd');
	await set(page, 'shortcutsRegistry.cheatSheetOpen', false);
	await page.waitForTimeout(300);

	// every visible title / aria-label / hint text on the page while the burger is open: none may say Cmd
	// or Option off a Mac (the corpus check beside the five exact ones)
	await set(page, 'closeMenu', false);
	await page.waitForTimeout(400);
	out.corpus = await page.evaluate(() => {
		const all = [];
		for (const el of document.querySelectorAll('[title], [aria-label], [placeholder], kbd, .side-hint, .ctx-hint')) {
			for (const a of ['title', 'aria-label', 'placeholder']) if (el.getAttribute(a)) all.push(el.getAttribute(a));
			if (el.matches('kbd, .side-hint, .ctx-hint')) all.push(el.textContent || '');
		}
		return all;
	});
	out.hints = await page.evaluate(() => [...document.querySelectorAll('kbd, .side-hint, .ctx-hint')].map((el) => (el.textContent || '').trim()).filter(Boolean));
	out.gBurgerAll = await glyphsAll(page, '.side-hint');
	await set(page, 'closeMenu', true);
	return out;
}

h.run(async () => {
	const browser = await h.launch();

	// ---------------- the Mac page ----------------
	const M = await h.setupPage(browser, 'Mac', { init: spoof('mac') });
	const mac = await readLabels(M.page);
	h.check(mac.save === 'Save "Keys" (\u2318S)', `1.1 Mac: Save scene title says ⌘S (${JSON.stringify(mac.save)})`);
	h.check(mac.search === '\u2318K', `1.2 Mac: the burger's search hint says ⌘K, two characters (${JSON.stringify(mac.search)})`);
	h.check(mac.palette === '\u2318D', `1.3 Mac: the palette's Duplicate row says ⌘D (${JSON.stringify(mac.palette)})`);
	h.check(mac.settings === '\u2318Z', `1.4 Mac: Settings > Shortcuts Undo says ⌘Z (${JSON.stringify(mac.settings)})`);
	h.check(JSON.stringify(mac.sheet) === '["\u2318","A"]', `1.5 Mac: the shortcut sheet's Select all reads ⌘ A (${JSON.stringify(mac.sheet)})`);
	h.check(mac.focus === '\u2303Space', `1.6 Mac: focus mode keeps the real Control, ⌃Space (Cmd+Space is Spotlight) (${JSON.stringify(mac.focus)})`);
	const macCtrl = mac.corpus.filter((t) => /\bCtrl\+(?!Space)/.test(t));
	h.check(macCtrl.length === 0, `1.7 Mac: no other label on the open burger names Ctrl+ (${JSON.stringify(macCtrl.slice(0, 5))})`);
	// a combo with a key in a hint is glyphs, never the words with plus signs (Apple order: ⌃⌥⇧⌘ then the key)
	const keyed = mac.hints.concat(mac.settingsKeys);
	const wordy = keyed.filter((t) => /\b(Cmd|Option|Shift)\+[^\s]/.test(t));
	const badOrder = keyed.filter((t) => /[\u2318][\u2303\u2325\u21E7]|[\u21E7][\u2303\u2325]|[\u2325][\u2303]|\uFE0F/.test(t));
	h.check(mac.hints.length >= 2 && mac.settingsKeys.length > 30 && wordy.length === 0 && badOrder.length === 0, `1.8 Mac: all ${mac.hints.length} burger hints and ${mac.settingsKeys.length} Settings > Shortcuts keys are glyphs in Apple order, text not emoji (${JSON.stringify(wordy.concat(badOrder).slice(0, 5))})`);
	h.check(mac.hints.includes('\u21E7\u2318S'), `1.9 Mac: the burger's Save as row reads Shift then Command (${JSON.stringify(mac.hints.slice(0, 8))})`);
	// mac-shortcut-labels-4: every surface draws its glyph run through the ONE shared class, in the sans stack
	h.check(mac.ctx === '\u2318Z', `1.10 Mac: the viewport ContextMenu's Undo row says ⌘Z (${JSON.stringify(mac.ctx)})`);
	const surfaces = { burger: [mac.gSearch, '\u2318'], contextMenu: [mac.gCtx, '\u2318'], palette: [mac.gPalette, '\u2318'], settings: [mac.gSettings, '\u2318'], sheet: [mac.gSheet, '\u2318'] };
	const offShared = Object.entries(surfaces).filter(([, [gi, want]]) => !(gi && gi.g === want && gi.sans && !gi.loose)).map(([k, [gi]]) => k + ':' + JSON.stringify(gi));
	h.check(offShared.length === 0, `1.11 Mac: burger, ContextMenu row, palette, Settings > Shortcuts and the sheet each draw the Command glyph in .key-glyphs, sans (${JSON.stringify(offShared)})`);
	const looseAll = [...mac.gBurgerAll, ...mac.gCtxAll, ...mac.gSettingsAll, ...mac.gSheetAll].filter((gi) => gi.loose || (gi.g && !gi.sans));
	const withGlyphs = [...mac.gBurgerAll, ...mac.gCtxAll, ...mac.gSettingsAll, ...mac.gSheetAll].filter((gi) => gi.g).length;
	h.check(withGlyphs > 30 && looseAll.length === 0, `1.12 Mac: all ${withGlyphs} glyph hints on those surfaces sit in the shared class, none outside it (${JSON.stringify(looseAll.slice(0, 5))})`);

	// ---- each label's Cmd form works ----
	// 2.1 Meta+S saves the open scene (dirty -> clean)
	await blur(M.page);
	h.check((await store(M.page, 'sceneIdentity.sceneDirty')) === true, 'premise: still dirty before Meta+S');
	await M.page.keyboard.press('Meta+s');
	await h.eventually(() => store(M.page, 'sceneIdentity.sceneDirty'), (d) => d === false, '2.1 Meta+S saves the open scene', 20000);

	// 2.2 Meta+K opens the command palette
	await blur(M.page);
	await M.page.keyboard.press('Meta+k');
	await h.eventually(() => store(M.page, 'commandPaletteOpen'), (o) => o === true, '2.2 Meta+K opens the command palette');
	await set(M.page, 'commandPaletteOpen', false);

	// 2.3 Meta+D duplicates the selection (a creation selects the new object; duplicate-after-create's way)
	await create(M.page, '/create Box 1 1 1');
	await M.page.waitForTimeout(600);
	h.check((await selectedCount(M.page)) === 1, 'premise: the new box is selected');
	const beforeDup = await childCount(M.page);
	await blur(M.page);
	await M.page.keyboard.press('Meta+d');
	await h.eventually(() => childCount(M.page), (n) => n === beforeDup + 1, `2.3 Meta+D duplicates the selection (${beforeDup} -> +1)`);

	// 2.4 Meta+Z undoes it
	await blur(M.page);
	await M.page.keyboard.press('Meta+z');
	await h.eventually(() => childCount(M.page), (n) => n === beforeDup, `2.4 Meta+Z undoes the duplicate (back to ${beforeDup})`);

	// 2.5 Meta+A selects every object
	await M.page.evaluate(() => window.__tp.test.v1.selectedObjects.set([]));
	await M.page.waitForTimeout(300);
	const all = await childCount(M.page);
	h.check(all >= 2 && (await selectedCount(M.page)) === 0, `premise: ${all} objects, none selected`);
	await blur(M.page);
	await M.page.keyboard.press('Meta+a');
	await h.eventually(() => selectedCount(M.page), (n) => n === all, `2.5 Meta+A selects every object (${all})`);

	const macErrs = await h.pageErrors(M);
	h.check(macErrs.length === 0, `2.6 no page errors on the Mac page (${JSON.stringify(macErrs)})`);
	await h.closePeer(M);

	// ---------------- the Linux page: every label exactly as v1.88.1 printed it ----------------
	const L = await h.setupPage(browser, 'Linux', { init: spoof('linux') });
	const lin = await readLabels(L.page);
	h.check(lin.save === 'Save "Keys" (Ctrl+S)', `3.1 Linux: Save scene title unchanged (${JSON.stringify(lin.save)})`);
	h.check(lin.search === 'Ctrl+K', `3.2 Linux: search hint unchanged (${JSON.stringify(lin.search)})`);
	h.check(lin.palette === 'Ctrl+D', `3.3 Linux: palette row unchanged (${JSON.stringify(lin.palette)})`);
	h.check(lin.settings === 'Ctrl+Z', `3.4 Linux: Settings > Shortcuts unchanged (${JSON.stringify(lin.settings)})`);
	h.check(JSON.stringify(lin.sheet) === '["Ctrl","A"]', `3.5 Linux: shortcut sheet unchanged (${JSON.stringify(lin.sheet)})`);
	const linAll = [lin.gSearch, lin.gCtx, lin.gPalette, lin.gSettings, lin.gSheet, ...lin.gBurgerAll, ...lin.gCtxAll, ...lin.gSettingsAll, ...lin.gSheetAll];
	h.check(lin.ctx === 'Ctrl+Z' && linAll.length > 30 && linAll.every((gi) => gi.g === ''), `3.10 Linux: the ContextMenu Undo row reads Ctrl+Z and none of ${linAll.length} hints has a .key-glyphs span (${JSON.stringify(lin.ctx)})`);
	h.check(lin.focus === 'Ctrl+Space', `3.6 Linux: focus mode unchanged (${JSON.stringify(lin.focus)})`);
	const linMac = lin.corpus.filter((t) => /\bCmd\b|\bOption\+|⌘/.test(t));
	h.check(lin.corpus.length > 20 && linMac.length === 0, `3.7 Linux: none of ${lin.corpus.length} labels names Cmd / Option (${JSON.stringify(linMac.slice(0, 5))})`);
	// counterfactual: the corpus check can see a Ctrl label at all
	h.check(lin.corpus.some((t) => /\bCtrl\+K\b/.test(t)), '3.8 counterfactual: the Linux corpus does contain Ctrl+K');
	const linErrs = await h.pageErrors(L);
	h.check(linErrs.length === 0, `3.9 no page errors on the Linux page (${JSON.stringify(linErrs)})`);

	await h.finish(browser);
});
