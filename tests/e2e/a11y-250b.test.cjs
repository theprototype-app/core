// a11y-250b: ACCESSIBILITY PASS 2 for 2.5.0, on what pass 1 (a11y-250) left out, one page, dark AND light theme,
// then the OPPO Find N6 folded (390x896) and unfolded (770x850) on a touch screen:
//   1. the guide-mark chip (an AI's marks on screen): axe clean, "Clear the marks" named and reachable by Tab, Esc clears
//   2. the node palette's My nodes group (a signed-in stand-in): axe clean (a palette item has its list), every item is
//      ONE tab stop with arrows inside, Shift+F10 opens a My nodes node's menu, Enter on it places it
//   3. Inspector > Tidy > Spread out / Pull in on a selection: axe clean, both buttons named
//   4. touch: the chip's Clear, Spread out / Pull in, a tool window's header buttons (the reference images window,
//      standing for every ToolboxWindow) take a 44 px press; on the folded phone the sheet's grab bar is 24 px tall across the sheet
// Busy markers have no DOM of their own (a 3D label, read out by the polite live region; their menu rows and the
// "Edit anyway?" question are the shared ContextMenu and confirm dialog, which a11y-axe covers).
// Run: APP_URL='https://localhost:7390/' npm run e2e -- a11y-250b
const h = require('./helpers.cjs');
const { AxeBuilder } = require('@axe-core/playwright');

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const GATED = new Set(['serious', 'critical']);
const FOLDED = { width: 390, height: 896 };
const UNFOLDED = { width: 770, height: 850 };
const SEED = `export default node({\n\tlib: "mine/halver",\n\tversion: "1.0.0",\n\tname: "Halver",\n\tdoc: "Halves a number.",\n\tinputs: { x: { id: "x", type: "number", value: 10 } },\n\toutputs: { out: { id: "out", type: "number" } },\n\teval(inputs) {\n\t\treturn { out: inputs.x / 2 };\n\t}\n});\n`;

/** @param {any} page @param {string} surface @param {string} include */
async function gate(page, surface, include) {
	const shown = await page
		.locator(include)
		.first()
		.isVisible()
		.catch(() => false);
	h.check(shown, `${surface}: premise, ${include} is on screen`);
	if (!shown) return;
	const res = await new AxeBuilder({ page }).withTags(TAGS).include(include).analyze();
	const bad = res.violations.filter((v) => GATED.has(v.impact));
	for (const v of res.violations) {
		console.log(`  [${surface}] ${v.impact} ${v.id} (${v.nodes.length}) ${v.help}`);
		for (const n of v.nodes.slice(0, 5)) console.log(`      ${n.target}  ${String(n.failureSummary).split('\n').slice(0, 2).join(' | ').slice(0, 220)}`);
	}
	h.check(bad.length === 0, `${surface}: no serious/critical axe violations (${bad.map((v) => `${v.id}x${v.nodes.length}`).join(', ') || 'none'})`);
}

/** every visible element under `sel`: does a press 21 px above, below, left and right of its centre still land on it?
 * @param {any} page @param {string} sel */
const minTarget = (page, sel) =>
	page.evaluate((s) => {
		const out = [];
		for (const el of document.querySelectorAll(s)) {
			const r = el.getBoundingClientRect();
			if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
			const cx = r.left + r.width / 2;
			const cy = r.top + r.height / 2;
			const miss = [];
			for (const [x, y] of [
				[cx, cy - 21],
				[cx, cy + 21],
				[cx - 21, cy],
				[cx + 21, cy]
			]) {
				const hit = document.elementFromPoint(Math.min(Math.max(x, 0), innerWidth - 1), Math.min(Math.max(y, 0), innerHeight - 1));
				if (!hit || !(hit === el || el.contains(hit))) miss.push(hit ? hit.id || hit.className?.toString().slice(0, 30) || hit.tagName : 'none');
			}
			out.push({ t: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24), h: Math.round(r.height), w: Math.round(r.width), ok: !miss.length, ...(miss.length ? { miss } : {}) });
		}
		return out;
	}, sel);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 }, hasTouch: true }, storage: { toursSeen: '{"editor":true,"editor-touch":true}' } });
	const page = A.page;
	await page.locator('#restore-session-dismiss').click({ timeout: 3000 }).catch(() => {});
	await page.waitForFunction(() => !!window.__tp?.test.v1?.aiTools && !!window.__tp?.test.v1?.cloudHooks, null, { timeout: 60000 });
	const marks = () =>
		page.evaluate(() => {
			window.__tp.test.v1.guideMarks.setMarks([{ kind: 'label', anchor: { screen: [0.5, 0.5] }, text: 'Here' }], { by: 'Claude', life: 60 });
		});
	const marksGone = () => page.evaluate(() => !document.querySelector('#guide-marks-chip') || !document.querySelector('#guide-marks-chip').offsetParent);
	// two parts selected: Inspector > Tidy offers Spread out / Pull in
	const made = await page.evaluate(() =>
		window.__tp.test.v1.aiTools.executeAiTool('create_objects', {
			objects: [
				{ kind: 'primitive', primitive: 'Box', name: 'PartA', position: [-1, 0.5, 0] },
				{ kind: 'primitive', primitive: 'Box', name: 'PartB', position: [1, 0.5, 0] }
			]
		})
	);
	const parts = (made?.created ?? []).map((c) => c.uuid);
	h.check(parts.length === 2, 'premise: two parts made');
	const selectParts = () => page.evaluate((u) => window.__tp.test.v1.objectActions.applySelectionSet(u, true), parts);
	const showSpread = async () => {
		await selectParts();
		await page.waitForSelector('#tidy-spread', { state: 'attached', timeout: 20000 }).catch(() => {});
		await page.evaluate(() => document.querySelector('#tidy-spread')?.scrollIntoView({ block: 'center' }));
		await page.waitForTimeout(300);
	};

	for (const theme of ['dark', 'light']) {
		await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), theme);
		await page.waitForTimeout(300);
		const T = `[${theme}]`;

		// ---- 1. the guide-mark chip -----------------------------------------------------------------------------
		await marks();
		await page.locator('#guide-marks-chip').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
		await gate(page, `${T} 1. guide-mark chip`, '#guide-marks-chip');
		if (theme === 'dark') {
			const name = await page.locator('#guide-marks-clear').getAttribute('aria-label');
			h.check(/clear/i.test(name ?? ''), `1. Clear is named (${name})`);
			// Tab reaches Clear from the page (it is the last thing in the body: Shift+Tab from the body's start lands on it)
			const reach = await page.evaluate(() => {
				const b = document.querySelector('#guide-marks-clear');
				return !!b && b.tabIndex >= 0 && !b.closest('[aria-hidden="true"], [inert]');
			});
			h.check(reach, '1. Clear is in the Tab order (not hidden from the keyboard or a reader)');
			await page.locator('#guide-marks-clear').focus();
			await page.keyboard.press('Escape');
			await h.eventually(marksGone, (v) => v === true, '1. Esc clears the marks and the chip', 5000);
		} else await page.evaluate(() => window.__tp.test.v1.guideMarks.clearMarks('test'));

		// ---- 2. My nodes in the node palette ---------------------------------------------------------------------
		if (theme === 'dark') {
			await page.evaluate((seed) => {
				window.__tp.test.v1.cloudHooks.setMyNodesProvider({ list: async () => [{ lib: 'mine/halver', version: '1.0.0', code: seed }], save: async () => ({ ok: true }), remove: async () => ({ ok: true, removed: 0 }), removeOld: async () => ({ ok: true, removed: 0 }) });
			}, SEED);
		}
		{
			await page.locator('p[title="Node editor (N)"]').click();
			// a touch screen opens the editor with its palette folded away: unfold it by its own edge handle
			await page.locator('#palette-filter, #palette-toggle').first().waitFor({ timeout: 30000 });
			if (!(await page.locator('#palette-filter').isVisible().catch(() => false))) await page.locator('#palette-toggle').click();
			await page.locator('#palette-filter').waitFor({ timeout: 30000 });
		}
		await h.eventually(() => page.locator('aside [data-palette="library:mine/halver"]').count(), (n) => n === 1, `${T} 2. premise: My nodes lists Halver`, 15000);
		await gate(page, `${T} 2. node palette (My nodes group)`, 'aside:has(#palette-filter)');
		if (theme === 'dark') {
			const item = page.locator('aside [data-palette="library:mine/halver"]');
			const name = await item.evaluate((el) => el.getAttribute('aria-label') || el.textContent.replace(/\s+/g, ' ').trim());
			h.check(/Halver/.test(name), `2. the My nodes item is named (${name})`);
			// Tab from the filter lands on ONE palette item (a roving stop); ArrowDown moves inside; Tab leaves the palette
			await page.locator('#palette-filter').focus();
			await page.keyboard.press('Tab');
			const first = await page.evaluate(() => document.activeElement?.getAttribute('data-palette') ?? document.activeElement?.tagName);
			await page.keyboard.press('ArrowDown');
			const second = await page.evaluate(() => document.activeElement?.getAttribute('data-palette') ?? document.activeElement?.tagName);
			await page.keyboard.press('Tab');
			const out = await page.evaluate(() => !document.activeElement?.closest('aside:has(#palette-filter)'));
			h.check(!!first && first !== 'BODY' && /:|^[a-z]/i.test(first) && !!second && second !== first && out, `2. the palette is one Tab stop, arrows move inside (${first} -> ${second}, Tab leaves: ${out})`);
			// the keyboard's way to a My nodes node's menu (right-click / long press): Shift+F10 on the focused node
			await item.focus();
			await page.keyboard.press('Shift+F10');
			const menu = page.locator('[role="menu"]').filter({ hasText: 'Remove from My nodes' });
			await menu.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
			h.check((await menu.count()) === 1, '2. Shift+F10 on a focused My nodes node opens its menu (Remove from My nodes)');
			await page.keyboard.press('Escape');
			await menu.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
			const back = await page.evaluate(() => document.activeElement?.getAttribute('data-palette'));
			h.check((await menu.count()) === 0 && back === 'library:mine/halver', `2. Escape closes it and the keyboard is back on the node (${back})`);
			// Enter on the My nodes item places it (the same as a tap)
			const count = () => page.evaluate(() => new Promise((r) => window.__tp.test.v1.flowNodes.subscribe((l) => r(l.length))()));
			const before = await count();
			await item.focus();
			await page.keyboard.press('Enter');
			await h.eventually(count, (n) => n === before + 1, '2. Enter on the focused My nodes item places it', 8000);
		}

		// ---- 3. Inspector > Tidy > Spread out / Pull in ----------------------------------------------------------
		// close the editor by its own Close (it docks over the Inspector's sheet on a phone otherwise)
		await page.keyboard.press('Escape');
		await page.locator('button[title="Close Node editor"]').first().click();
		await page.locator('#palette-filter').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
		await page.waitForTimeout(300);
		await showSpread();
		await gate(page, `${T} 3. Tidy (Spread out)`, '#tidy-section');
		if (theme === 'dark') {
			const names = await page.evaluate(() => ['#tidy-spread', '#tidy-pull-in'].map((s) => (document.querySelector(s)?.getAttribute('aria-label') || document.querySelector(s)?.textContent || '').trim()));
			h.check(/Spread out/.test(names[0]) && /Pull in/.test(names[1]), `3. Spread out and Pull in are named (${JSON.stringify(names)})`);
		}
	}
	await page.evaluate(() => window.__tp.test.v1.themes.theme.set('dark'));

	// ---- 4. phone: touch targets ---------------------------------------------------------------------------------
	for (const [name, vp] of [
		['folded', FOLDED],
		['unfolded', UNFOLDED]
	]) {
		await page.setViewportSize(vp);
		await page.waitForTimeout(1200);
		await marks();
		await page.locator('#guide-marks-chip').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
		const cl = await minTarget(page, '#guide-marks-clear');
		h.check(cl.length === 1 && cl[0].ok, `4. ${name}: the guide-mark chip's Clear takes a 44 px press (${JSON.stringify(cl)})`);
		await page.evaluate(() => window.__tp.test.v1.guideMarks.clearMarks('test'));

		await showSpread();
		// premise: the button's own centre is on top (the sheet scrolled it into view), or the measure reads the chrome over it
		const top = await page.evaluate(() => { const b = document.querySelector('#tidy-spread')?.getBoundingClientRect(); const e = b && document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return !!e?.closest('#tidy-spread') || (e ? e.className?.toString().slice(0, 40) || e.tagName : 'none'); });
		h.check(top === true, `4. ${name}: premise, Spread out is on screen and on top (${top})`);
		const sp = await minTarget(page, '#tidy-spread, #tidy-pull-in');
		h.check(sp.length === 2 && sp.every((b) => b.ok), `4. ${name}: Spread out and Pull in take a 44 px press (${JSON.stringify(sp)})`);
		await page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([], true));

		await page.evaluate(() => window.__tp.test.v1.underlays.underlayWindowOpen.set(true));
		await page.locator('#underlay-close').waitFor({ state: 'attached', timeout: 10000 }).catch(() => {});
		await page.waitForTimeout(500);
		const hb = await minTarget(page, '.toolbox:has(#underlay-close) .toolbox-header button');
		// on the folded phone the window is a sheet: its own close is hidden (a swipe down closes), the grab bar is the way
		h.check(hb.length > 0 || name === 'folded', `4. ${name}: premise, the reference images window shows header buttons (${hb.length})`);
		h.check(hb.every((b) => b.ok), `4. ${name}: a tool window's header buttons take a 44 px press (${JSON.stringify(hb)})`);
		if (name === 'folded') {
			// the bar stays 24 px tall (a 44 px bar ate the next tap in a phone sheet) and spans the sheet's width:
			// WCAG 2.5.8's 24 px minimum, met by size, not by a 44 px press
			const grip = await page.evaluate(() => {
				const sheet = document.querySelector('.toolbox:has(#underlay-close)');
				const bar = sheet?.querySelector('[data-sheet-grip]');
				if (!sheet || !bar) return null;
				const b = bar.getBoundingClientRect();
				return { h: Math.round(b.height), w: Math.round(b.width), sheet: Math.round(sheet.getBoundingClientRect().width) };
			});
			h.check(!!grip && grip.h >= 24 && grip.w >= grip.sheet * 0.9, `4. folded: a sheet's grab bar is at least 24 px tall and spans the sheet (${JSON.stringify(grip)})`);
		}
		await page.evaluate(() => window.__tp.test.v1.underlays.underlayWindowOpen.set(false));
		await page.waitForTimeout(300);
	}
	await h.finish(browser);
});
