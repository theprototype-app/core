// mac-keyboard-path (scene panel card G5) — CONFIGURE SCENE AND THE INSPECTOR BY KEYBOARD ONLY. No mouse anywhere
// (the one exception is §6's canvas press, which proves the viewport still owns its keys after a press on it).
//   1. Configure Scene opens from the main menu by keys; opening it does not move the keyboard into it
//   2. a full Tab walk of Configure Scene: every closed section header opens with Enter (a button with
//      aria-expanded), every stop wears the focus ring (a typing field on its well), the stops go in VISUAL order,
//      a pill row is ONE stop (roving tabindex), and every control in the panel is reached by Tab or by the
//      arrows of its row
//      With every section closed again, each one costs ONE stop: its header (no (i) link, no ⋯, no rows)
//   3. one value of each control kind in Configure Scene: header (Enter / Space), pill row (arrows + Enter),
//      range (arrow), number box (type + Enter; type + Escape = no commit), colour (hex field + Enter),
//      segmented (arrows), switch (Space), menu select (Enter, arrow, Enter), native select (type-ahead),
//      search field (type; Escape reverts)
//   4. the same walk of the Inspector (a box, opened by keys from the Object list) and one value of each kind:
//      text (Escape = not renamed; Enter = renamed), number box (Escape / Enter), swatch row, collision chips,
//      switch, range, menu select, colour hex, tags field (Escape = no tag; Enter = tag)
//   5. viewport shortcuts do NOT fire while a pill or a field has focus (2 3 G F W P Delete Backspace Ctrl+D Ctrl+A;
//      O and N are window keys that answer from panels by design), and DO on the 3D view (2, F)
//   6. nothing steals focus: a tool opening Configure Scene / a deep link / a tool's select (the paths the agent's
//      `show` and the tool windows take) and a PEER's edits leave the keyboard where it was
//   7. axe on both panels (gated: serious + critical, as a11y-axe) and the ring in both themes (screenshots
//      into KEYS_SHOTS_DIR when it is set)
// COUNTERFACTUAL (v1.88.0): 2 is red on "pill row is one stop" (the environment presets were 6 stops, the
// snapping steps 4 each) and on the typing fields' ring; 3/4 are red on Escape in the search / Name / Tags fields
// (the text stayed, focus stayed, the Name committed on the next Tab).
// Run: APP_URL=https://localhost:5473/ node tests/e2e/scene-panel-keyboard.test.cjs
const h = require('./helpers.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { AxeBuilder } = require('@axe-core/playwright');

const SHOTS = process.env.KEYS_SHOTS_DIR || '';
const PANEL = '#inspector';

/** what has focus, and everything §2 checks about it */
const active = (page) =>
	page.evaluate((sel) => {
		const e = /** @type {HTMLElement | null} */ (document.activeElement);
		if (!e || e === document.body) return { body: true, tag: 'body', in: false };
		const panel = document.querySelector(sel);
		const typing = (e.tagName === 'INPUT' && /^(|text|search|number|email|url|tel|password)$/.test(e.getAttribute('type') ?? '')) || e.tagName === 'TEXTAREA';
		const well = /** @type {HTMLElement} */ (e.closest('.dn-wrap, .sf') ?? e);
		const ringOn = (/** @type {Element} */ el) => {
			const cs = getComputedStyle(el);
			return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2;
		};
		// a roving row = the focused item's parent, when its siblings carry a tabindex too
		const row = e.hasAttribute('tabindex') && e.parentElement ? e.parentElement : null;
		const peers = row ? [...row.children].filter((c) => c.matches('button') && c.hasAttribute('tabindex') && c.getClientRects().length) : [];
		const box = (peers.length > 1 ? /** @type {HTMLElement} */ (row) : e).getBoundingClientRect();
		const top = panel ? panel.getBoundingClientRect().top - panel.scrollTop : 0;
		const sticky = panel?.querySelector(':scope > #drawer-label');
		const inSticky = !!sticky && sticky.contains(e);
		// the sticky title (with the filter field) is the panel's top whatever the scroll
		const yOf = inSticky ? -1 : Math.round(box.top - top);
		const stickyBottom = sticky && getComputedStyle(sticky).position === 'sticky' ? sticky.getBoundingClientRect().bottom : -1;
		const r = e.getBoundingClientRect();
		const sec = e.closest('section.sec-panel')?.querySelector('.sec-title')?.textContent?.trim() ?? '';
		return {
			body: false,
			in: !!panel && panel.contains(e),
			tag: e.tagName.toLowerCase(),
			type: e.getAttribute('type') ?? '',
			role: e.getAttribute('role') ?? '',
			id: e.id,
			cls: String(e.className || ''),
			aria: e.getAttribute('aria-label') ?? '',
			lbl: (e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 48),
			sec,
			header: e.matches('button.sec-panel-head'),
			expanded: e.getAttribute('aria-expanded'),
			popup: e.getAttribute('aria-haspopup'),
			typing,
			ring: ringOn(typing ? well : e),
			rowSize: peers.length,
			rowStops: peers.filter((c) => c.getAttribute('tabindex') === '0').length,
			y: yOf,
			x: Math.round(box.left),
			h: Math.round(box.height),
			obscured: !inSticky && stickyBottom > 0 && r.top < stickyBottom - 1,
			picker: !!e.closest('.color-picker, [class*="picker"]')
		};
	}, PANEL);
const store = (page, expr) => page.evaluate((src) => new Promise((r) => (0, eval)(src)(window.__tp.test.v1).subscribe(r)()), expr);
const press = async (page, key, times = 1, ms = 90) => {
	for (let i = 0; i < times; i++) {
		await page.keyboard.press(key);
		await page.waitForTimeout(ms);
	}
};
/** how many Tab stops the panel holds right now (it grows when a closed section opens on the way) */
const panelStops = (page) =>
	page.evaluate((sel) => {
		const panel = document.querySelector(sel);
		if (!panel) return 0;
		const all = /** @type {HTMLElement[]} */ ([...panel.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')]);
		return all.filter((e) => e.tabIndex >= 0 && !(/** @type {any} */ (e).disabled) && e.getClientRects().length > 0).length;
	}, PANEL);
/** Tab (or `key`) until `want(active)`; returns the presses it took, or -1. `max` 'panel' = as many presses as
 * the panel has stops (counted again at each press) plus a few: a fixed number went stale when sections grew */
const tabUntil = async (page, want, max = 60, key = 'Tab') => {
	for (let i = 1; i <= (max === 'panel' ? (await panelStops(page)) + 10 : max); i++) {
		await press(page, key, 1, 70);
		const a = await active(page);
		if (want(a)) return i;
		// a closed section on the way opens with Enter, as a keyboard user does
		if (a.header && a.expanded === 'false' && key === 'Tab') {
			await press(page, 'Enter', 1, 250);
		}
	}
	return -1;
};
/** mark the focused element as reached (§2's reachability check reads the mark) */
const mark = (page) => page.evaluate(() => document.activeElement?.setAttribute('data-kb-reached', ''));

/**
 * §2 / §4: Tab from the panel's first stop until focus leaves the panel, opening each closed section with Enter.
 * @returns {Promise<{stops: any[], opened: number, flips: number}>}
 */
async function walk(page, name) {
	await page.evaluate((sel) => document.querySelectorAll(`${sel} [data-kb-reached]`).forEach((e) => e.removeAttribute('data-kb-reached')), PANEL);
	const stops = [];
	let opened = 0;
	let flips = 0;
	let a = await active(page);
	for (let i = 0; i < 600 && a.in; i++) {
		await mark(page);
		stops.push(a);
		if (a.header && a.expanded === 'false') {
			await press(page, 'Enter', 1, 150);
			// some sections load their rows on open ({#await import()}): wait for the body to have a control
			await page
				.waitForFunction(() => {
					const body = document.activeElement?.closest('section.sec-panel')?.querySelector('.sec-panel-body');
					return !!body && (!!body.querySelector('button, input, select, textarea, [tabindex]') || body.textContent.trim().length > 0);
				}, null, { timeout: 4000 })
				.catch(() => {});
			await page.waitForTimeout(250);
			const b = await active(page);
			opened++;
			if (b.expanded === 'true') flips++;
		}
		await press(page, 'Tab', 1, 45);
		a = await active(page);
	}
	console.log(`  [${name}] ${stops.length} stops, ${opened} sections opened with Enter`);
	return { stops, opened, flips };
}

/** the checks §2 and §4 make on a walk @param {any} page @param {string} name @param {{stops: any[], opened: number, flips: number}} w */
async function judge(page, name, w) {
	const { stops } = w;
	h.check(w.opened === w.flips, `${name}: every closed section header opened with Enter and says so (aria-expanded ${w.flips} of ${w.opened})`);
	const ringless = stops.filter((s) => !s.ring).map((s) => `${s.sec}/${s.tag}${s.type ? '[' + s.type + ']' : ''}#${s.id || s.lbl.slice(0, 16)}`);
	h.check(ringless.length === 0, `${name}: every stop wears the focus ring, typing fields on their well (${ringless.length} without: ${ringless.slice(0, 8).join(', ') || 'none'})`);
	const multiRows = stops.filter((s) => s.rowSize > 1 && s.rowStops !== 1).map((s) => `${s.sec}/${s.lbl.slice(0, 14)} (${s.rowStops} of ${s.rowSize})`);
	h.check(multiRows.length === 0, `${name}: a pill row has exactly one tab stop (${multiRows.slice(0, 6).join(', ') || 'all'})`);
	// the same row twice in a row = a row that is more than one stop
	let twice = 0;
	for (let i = 1; i < stops.length; i++) if (stops[i].rowSize > 1 && stops[i - 1].rowSize > 1 && stops[i].y === stops[i - 1].y && stops[i].x === stops[i - 1].x) twice++;
	h.check(twice === 0, `${name}: Tab leaves a pill row at once (${twice} repeat stops)`);
	// visual order: down the panel, left to right on one line. The colour picker's own inner order is the library's.
	const back = [];
	for (let i = 1; i < stops.length; i++) {
		const p = stops[i - 1];
		const s = stops[i];
		if (p.picker || s.picker) continue;
		const sameLine = s.y < p.y + p.h && p.y < s.y + s.h;
		if (sameLine ? s.x < p.x : s.y < p.y) back.push(`${p.sec}/${p.lbl.slice(0, 14)} y${p.y} -> ${s.lbl.slice(0, 14)} y${s.y}`);
	}
	h.check(back.length === 0, `${name}: the stops go in visual order (${back.length} backwards: ${back.slice(0, 4).join(' | ') || 'none'})`);
	const hidden = stops.filter((s) => s.obscured).map((s) => s.lbl.slice(0, 16));
	h.check(hidden.length === 0, `${name}: no stop lands under the sticky title (${hidden.slice(0, 4).join(', ') || 'none'})`);
	// reachability: every visible, enabled control was a stop, or is an arrow-key item of a row that was
	const missed = await page.evaluate((sel) => {
		const panel = document.querySelector(sel);
		const out = [];
		for (const e of panel.querySelectorAll('a[href], button, input, select, textarea, [tabindex], [role="slider"], [role="switch"]')) {
			const el = /** @type {HTMLElement} */ (e);
			if (/** @type {any} */ (el).disabled || el.getClientRects().length === 0 || getComputedStyle(el).visibility === 'hidden' || el.closest('[inert]')) continue;
			if (el.hasAttribute('data-kb-reached') || el.querySelector('[data-kb-reached]')) continue;
			if (el.getAttribute('tabindex') === '-1' && el.parentElement && el.parentElement.querySelector(':scope > [data-kb-reached]')) continue;
			if (el.getAttribute('tabindex') === '-1' && el.tagName !== 'BUTTON' && el.tagName !== 'INPUT') continue; // a focus target only (scroll boxes)
			out.push(`${el.closest('section.sec-panel')?.querySelector('.sec-title')?.textContent?.trim() ?? ''}/${el.tagName.toLowerCase()}#${el.id || (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 16)}`);
		}
		return out;
	}, PANEL);
	h.check(missed.length === 0, `${name}: every control is reached by Tab or by its row's arrows (${missed.length} missed: ${missed.slice(0, 8).join(', ') || 'none'})`);
	const kinds = new Set(stops.map((s) => (s.header ? 'header' : s.rowSize > 1 ? (s.role === 'radio' ? 'segmented' : 'pill row') : s.role === 'switch' ? 'switch' : s.popup ? 'menu select' : s.tag === 'select' ? 'select' : s.type === 'range' ? 'range' : s.cls.includes('dn-input') ? 'number box' : s.typing ? 'text' : s.type === 'color' ? 'colour' : s.role || s.tag)));
	console.log(`  [${name}] control kinds Tab reached: ${[...kinds].sort().join(', ')}`);
}

/** every section closed: Tab from the filter field meets ONE stop a section. Leaves the outer sections open again.
 * @param {any} page @param {string} name */
async function closedSections(page, name) {
	const heads = (/** @type {string} */ want) =>
		page.evaluate(([sel, w]) => {
			// the inner ones first: closing an outer section takes them out of the page
			const list = /** @type {HTMLElement[]} */ ([...document.querySelectorAll(`${sel} button.sec-panel-head[aria-expanded="${w}"]`)]).reverse();
			for (const b of list) b.click();
			return list.length;
		}, [PANEL, want]);
	const helpOpen = await page.evaluate((sel) => [...document.querySelectorAll(`${sel} a[data-section-help]`)].map((e) => /** @type {HTMLElement} */ (e).tabIndex), PANEL);
	h.check(helpOpen.length > 0 && helpOpen.every((t) => t === 0), `${name}: an open section's (i) link is a Tab stop (${helpOpen.filter((t) => t === 0).length} of ${helpOpen.length})`);
	await heads('true');
	await page.waitForTimeout(500);
	const sections = await page.evaluate((sel) => document.querySelectorAll(`${sel} button.sec-panel-head[aria-expanded="false"]`).length, PANEL);
	await toSearch(page);
	const inSections = [];
	let total = 0;
	let a = await active(page);
	for (let i = 0; i < 300 && a.in; i++) {
		total++;
		if (a.sec) inSections.push(`${a.sec}/${a.header ? 'header' : a.lbl.slice(0, 20)}`);
		await press(page, 'Tab', 1, 45);
		a = await active(page);
	}
	console.log(`  [${name}] all closed: ${sections} sections, ${total} stops`);
	h.check(sections >= 10 && inSections.length === sections, `${name}: a closed section is ONE Tab stop (${inSections.length} stops for ${sections} sections${inSections.length > sections ? ': ' + inSections.filter((s) => !s.endsWith('/header')).slice(0, 6).join(', ') : ''})`);
	await heads('false');
	await page.waitForTimeout(1200);
}

/** the panel's first stop, its filter field (where a section of this suite starts its keyboard path) */
const toSearch = (page) => page.evaluate((sel) => /** @type {HTMLElement | null} */ (document.querySelector(`${sel} #inspector-search`))?.focus(), PANEL);
/** keyboard: Tab down from the panel's first stop to the first stop `want` matches */
async function fromTop(page, want, max = 260) {
	await toSearch(page);
	return tabUntil(page, want, max);
}
/** the keyboard to the 3D view the way a keyboard user gives it: the skip link (53 A3) */
async function toViewport(page) {
	await page.evaluate(() => /** @type {HTMLElement} */ (document.getElementById('skip-to-viewport'))?.focus());
	await press(page, 'Enter', 1, 300);
	return (await active(page)).id === 'viewport';
}

async function axe(page, surface) {
	const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).include(PANEL).analyze();
	const gated = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
	for (const v of res.violations) console.log(`  [axe ${surface}] ${String(v.impact).padEnd(8)} ${v.id} (${v.nodes.length}) ${v.help}`);
	for (const v of gated) for (const n of v.nodes.slice(0, 5)) console.log(`      ${n.target.join(' ')}`);
	h.check(gated.length === 0, `axe ${surface}: no serious/critical violations (${gated.map((v) => `${v.id}x${v.nodes.length}`).join(', ') || 'none'})`);
	if (process.env.AXE_REPORT_DIR) {
		fs.mkdirSync(process.env.AXE_REPORT_DIR, { recursive: true });
		fs.writeFileSync(path.join(process.env.AXE_REPORT_DIR, `keys-axe-${surface.replace(/\W+/g, '-')}-${process.env.AXE_PHASE || 'after'}.json`), JSON.stringify(res.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(' ')) })), null, 1));
	}
}

/** the ring, in both themes, on the focused control (screenshots only when KEYS_SHOTS_DIR is set) */
async function shoot(page, name) {
	if (!SHOTS) return;
	fs.mkdirSync(SHOTS, { recursive: true });
	const was = await store(page, 's => s.themes.theme');
	for (const th of ['dark', 'light']) {
		await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), th);
		await page.waitForTimeout(400);
		const clip = await page.evaluate(() => {
			const e = /** @type {HTMLElement} */ (document.activeElement);
			const r = (e.closest('.dn-wrap, .sf') ?? e).getBoundingClientRect();
			return { x: Math.max(0, Math.min(r.left - 90, innerWidth - 360)), y: Math.max(0, Math.min(r.top - 50, innerHeight - 110)), width: 360, height: 110 };
		});
		await page.screenshot({ path: path.join(SHOTS, `ring-${name}-${th}.png`), clip });
	}
	await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), was);
	await page.waitForTimeout(200);
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } } });
	const page = A.page;
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.themes.theme.set('dark');
		s.commandsHandler.sceneCommand('/create box');
	});
	await page.waitForTimeout(1200);
	await page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([], false));
	await page.waitForTimeout(400);

	// ---- 1. Configure Scene from the main menu, by keys
	h.check((await active(page)).body, 'premise: a fresh load has focus on <body>');
	await press(page, 'Tab', 2);
	h.check((await active(page)).id === 'logo-menu', `Tab twice reaches the main menu button (${(await active(page)).id})`);
	await press(page, 'Enter', 1, 400);
	const toRow = await tabUntil(page, (a) => a.lbl === 'Configure Scene', 50);
	h.check(toRow > 0, `Tab walks the main menu to Configure Scene (${toRow} presses)`);
	await press(page, 'Enter', 1, 300);
	await page.waitForSelector(PANEL, { state: 'visible', timeout: 15000 }).catch(() => {});
	await page.waitForTimeout(600);
	h.check((await store(page, 's => s.inspectorKind')) === 'scene' && (await store(page, 's => s.inspectorClose')) === false, 'Enter opens Configure Scene');
	h.check(!(await active(page)).in, `opening it did not pull the keyboard into it (${(await active(page)).tag}#${(await active(page)).id})`);
	const intoPanel = await tabUntil(page, (a) => a.in, 120);
	h.check(intoPanel > 0, `Tab reaches Configure Scene (${intoPanel} presses)`);
	let a = await active(page);
	h.check(a.id === 'inspector-search', `its first stop is the filter field (${a.tag}#${a.id})`);

	// ---- 2. the full walk
	const wScene = await walk(page, 'Configure Scene');
	await judge(page, 'Configure Scene', wScene);
	await closedSections(page, 'Configure Scene');
	h.check(wScene.opened >= 10, `the walk opened the closed sections by keys (${wScene.opened})`);

	// ---- 3. one value of each kind
	// header: Enter closes, Space opens (Environment)
	await fromTop(page, (x) => x.header && x.lbl.startsWith('Environment'));
	await press(page, 'Enter', 1, 300);
	a = await active(page);
	const envClosed = await page.evaluate(() => !document.querySelector('#environment-presets'));
	h.check(a.expanded === 'false' && envClosed, `Enter on a section header closes it (aria-expanded ${a.expanded}, rows gone ${envClosed})`);
	await press(page, ' ', 1, 300);
	a = await active(page);
	h.check(a.expanded === 'true' && (await page.evaluate(() => !!document.querySelector('#environment-presets'))), `Space opens it again (aria-expanded ${a.expanded})`);
	// pill row: one stop, arrows move without pressing, Enter presses
	const env0 = await store(page, 's => s.environment.environment');
	await press(page, 'Tab');
	a = await active(page);
	// the header's (i) docs link (202 G3) is its own stop after the header: step past it
	if (a.tag === 'a' && /help/i.test(a.lbl || '')) {
		await press(page, 'Tab');
		a = await active(page);
	}
	h.check(a.rowSize >= 4 && a.rowStops === 1 && a.tag === 'button', `Tab lands on the preset row as ONE stop (${a.lbl}, ${a.rowStops} of ${a.rowSize})`);
	const firstPill = a.lbl;
	await shoot(page, 'pill');
	await press(page, 'ArrowRight');
	a = await active(page);
	const moved = a.lbl;
	h.check(moved !== firstPill && a.rowStops === 1, `ArrowRight moves along the row (${firstPill} -> ${moved}) and the stop moves with it`);
	h.check((await store(page, 's => s.environment.environment')).preset === env0.preset, 'an arrow does not press a pill (the preset is unchanged)');
	await press(page, 'Enter', 1, 600);
	const env1 = await store(page, 's => s.environment.environment');
	h.check(env1.preset !== env0.preset, `Enter presses it: the environment preset changes (${env0.preset} -> ${env1.preset})`);
	await press(page, 'Tab');
	a = await active(page);
	h.check(a.rowSize <= 1, `the next Tab leaves the row (${a.tag}#${a.id || a.lbl.slice(0, 20)})`);
	// range: Exposure
	await tabUntil(page, (x) => x.type === 'range' && /Exposure/.test(x.lbl), 6);
	const exp0 = (await store(page, 's => s.environment.environment')).exposure;
	await press(page, 'ArrowRight', 3);
	const exp1 = (await store(page, 's => s.environment.environment')).exposure;
	h.check(exp1 > exp0, `ArrowRight on the Exposure slider raises it (${exp0} -> ${exp1})`);
	// number box: Enter commits, Escape does not
	await press(page, 'Tab');
	a = await active(page);
	h.check(a.cls.includes('dn-input') && /Exposure/.test(a.lbl), `Tab goes on to the Exposure box (${a.lbl})`);
	await shoot(page, 'number');
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('1.5');
	await press(page, 'Enter', 1, 300);
	h.check(Math.abs((await store(page, 's => s.environment.environment')).exposure - 1.5) < 1e-6, 'typing 1.5 + Enter sets the exposure');
	h.check(!(await active(page)).typing, 'Enter leaves the field');
	await press(page, 'Tab');
	a = await active(page);
	h.check(a.in && !/Exposure/.test(a.lbl), `the next Tab goes on from the field, not to the top (${a.tag}#${a.id || a.lbl.slice(0, 20)})`);
	await press(page, 'Shift+Tab');
	a = await active(page);
	h.check(a.cls.includes('dn-input') && /Exposure/.test(a.lbl), `Shift+Tab goes back to the Exposure box (${a.lbl})`);
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('0.7');
	await press(page, 'Escape', 1, 300);
	h.check(Math.abs((await store(page, 's => s.environment.environment')).exposure - 1.5) < 1e-6, `typing 0.7 + Escape commits nothing (${(await store(page, 's => s.environment.environment')).exposure})`);
	h.check(!(await active(page)).typing, 'Escape leaves the field');
	await press(page, 'Tab');
	a = await active(page);
	h.check(a.in && !/Exposure/.test(a.lbl) && a.id !== 'inspector-search', `the next Tab continues from the field, not from the top (${a.tag}#${a.id || a.lbl.slice(0, 20)})`);
	// colour: the Background picker's hex field
	const hex = await tabUntil(page, (x) => x.typing && /hex/i.test(x.lbl), 30);
	h.check(hex > 0, `Tab reaches the Background colour's hex field (${hex} presses)`);
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('#336699');
	await press(page, 'Enter', 1, 500);
	const bg = String(await store(page, 's => s.backgroundColor')).toLowerCase();
	h.check(bg.includes('336699'), `typing #336699 + Enter sets the background colour (${bg})`);
	// segmented: Lights ▸ shadows (arrows select)
	const seg = await tabUntil(page, (x) => x.role === 'radio' && /^scene-shadow-level/.test(x.id), 60);
	h.check(seg > 0, `Tab reaches the Lights shadow choice (${seg} presses)`);
	a = await active(page);
	h.check(a.rowStops === 1, `a segmented control is one stop too (${a.rowStops} of ${a.rowSize})`);
	const seg0 = a.id;
	await press(page, 'ArrowRight', 1, 300);
	a = await active(page);
	h.check(a.id !== seg0 && (await page.evaluate((id) => document.getElementById(id)?.getAttribute('aria-checked'), a.id)) === 'true', `ArrowRight selects the next option (${seg0} -> ${a.id})`);
	await press(page, 'ArrowLeft', 1, 300);
	// native select: Scene look ▸ bake quality (type-ahead, the same on every platform)
	const sel = await tabUntil(page, (x) => x.id === 'bake-quality', 40);
	h.check(sel > 0, `Tab reaches the bake quality select (${sel} presses)`);
	const q0 = await page.evaluate(() => /** @type {HTMLSelectElement} */ (document.getElementById('bake-quality')).value);
	await press(page, q0.startsWith('h') ? 'd' : 'h', 1, 300);
	const q1 = await page.evaluate(() => /** @type {HTMLSelectElement} */ (document.getElementById('bake-quality')).value);
	h.check(q1 !== q0, `a letter picks another quality (${q0} -> ${q1})`);
	// menu select: Play ▸ interaction
	const ms = await tabUntil(page, (x) => x.id === 'physics-play-interaction', 40);
	h.check(ms > 0, `Tab reaches the Play interaction menu (${ms} presses)`);
	const m0 = (await active(page)).lbl;
	await press(page, 'Enter', 1, 400);
	await press(page, 'ArrowDown', 1, 200);
	await press(page, 'Enter', 1, 500);
	a = await active(page);
	h.check(a.id === 'physics-play-interaction' && a.lbl !== m0, `Enter, ArrowDown, Enter picks another option and hands focus back (${m0} -> ${a.lbl})`);
	// switch: Grid ▸ Show grid
	const sw = await tabUntil(page, (x) => x.id === 'grid-show', 'panel');
	h.check(sw > 0, `Tab reaches Grid ▸ Show grid (${sw} presses)`);
	await shoot(page, 'switch');
	const sg0 = await store(page, 's => s.showGrid');
	await press(page, ' ', 1, 300);
	const sg1 = await store(page, 's => s.showGrid');
	h.check(sg1 === !sg0, `Space flips the switch (showGrid ${sg0} -> ${sg1})`);
	await press(page, ' ', 1, 300);
	// a second pill row: the snapping steps
	const snap0 = (await store(page, 's => s.snapping.snapSettings')).translate;
	const sp = await tabUntil(page, (x) => x.rowSize >= 4 && x.sec === 'Snapping', 40);
	h.check(sp > 0, `Tab reaches the snapping steps as one stop (${(await active(page)).lbl})`);
	await press(page, 'End');
	await press(page, 'Enter', 1, 300);
	const snap1 = (await store(page, 's => s.snapping.snapSettings')).translate;
	h.check(snap1 === 1 && snap0 !== 1, `End + Enter picks the last step (${snap0} -> ${snap1})`);
	// search field: type filters, Escape puts it back and leaves
	await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#inspector #inspector-search'))?.focus());
	await shoot(page, 'search');
	await page.keyboard.type('fog');
	await page.waitForTimeout(400);
	const filtered = await store(page, 's => s.inspectorFilter');
	await press(page, 'Escape', 1, 400);
	const after = await store(page, 's => s.inspectorFilter');
	a = await active(page);
	h.check(filtered === 'fog' && after === '' && !a.typing, `Escape in the filter field puts it back and leaves it ('${filtered}' -> '${after}', focus ${a.tag})`);
	await axe(page, 'Configure Scene');

	// ---- 4. the Inspector: a box from the Object list, by keys
	h.check(await toViewport(page), 'the skip link gives the keyboard to the 3D view');
	// O shows the list (a list that is already open would be raised or hidden, so only when it is closed)
	if (await store(page, 's => s.objectListClose')) await press(page, 'o', 1, 700);
	h.check((await store(page, 's => s.objectListClose')) === false, 'the Object list is open');
	await page.evaluate(() => /** @type {HTMLElement} */ (document.getElementById('skip-to-viewport'))?.focus());
	const tree = await tabUntil(page, (x) => x.id === 'object-tree', 120);
	h.check(tree > 0, `Tab reaches the Object list's tree (${tree} presses)`);
	await press(page, 'Home', 1, 400); // the first row is selected (24-B2: the tree's arrows select)
	await press(page, 'Enter', 1, 900);
	h.check((await store(page, 's => s.inspectorKind')) === 'selection' && (await store(page, 's => s.selectedObjects')).length === 1, 'Enter on the tree selects the box and Properties shows it');
	const intoIns = await tabUntil(page, (x) => x.in, 160);
	h.check(intoIns > 0, `Tab reaches the Inspector (${intoIns} presses)`);
	await toSearch(page);
	const wIns = await walk(page, 'Inspector');
	await judge(page, 'Inspector', wIns);
	const nameOf = () => store(page, 's => ({ subscribe: (f) => s.selectedObject.subscribe((o) => f(o?.name)) })');
	// text: Escape does not rename, Enter does
	const name0 = await nameOf();
	await fromTop(page, (x) => x.id === 'name', 5);
	await shoot(page, 'text');
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('Crate');
	await press(page, 'Escape', 1, 300);
	a = await active(page);
	h.check((await nameOf()) === name0 && !a.typing, `Name: typing + Escape leaves the field, not renamed (${await nameOf()})`);
	await press(page, 'Tab');
	a = await active(page);
	h.check((await nameOf()) === name0 && a.id !== 'name' && a.in, `…and the next Tab neither commits it nor goes to the top (${await nameOf()}, ${a.id || a.lbl.slice(0, 16)})`);
	await press(page, 'Shift+Tab');
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('Crate');
	await press(page, 'Enter', 1, 400);
	h.check((await nameOf()) === 'Crate', `Name: typing + Enter renames (${await nameOf()})`);
	// header: Transform
	const hd = await tabUntil(page, (x) => x.header && x.lbl.startsWith('Transform'), 20);
	h.check(hd > 0, 'Tab reaches the Transform header');
	await press(page, 'Enter', 1, 300);
	h.check((await active(page)).expanded === 'false', 'Enter closes it');
	await press(page, ' ', 1, 300);
	h.check((await active(page)).expanded === 'true', 'Space opens it');
	// number box: Position X
	const posX = () => store(page, 's => ({ subscribe: (f) => s.selectedObject.subscribe((o) => f(o?.position?.x)) })');
	await press(page, 'Tab');
	a = await active(page);
	h.check(a.cls.includes('dn-input') && a.aria === 'X', `Tab goes on to Position X (${a.aria})`);
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('2');
	await press(page, 'Enter', 1, 300);
	h.check(Math.abs((await posX()) - 2) < 1e-6, `Position X: 2 + Enter moves the box (${await posX()})`);
	await press(page, 'Shift+Tab');
	await press(page, 'Tab');
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('9');
	await press(page, 'Escape', 1, 300);
	h.check(Math.abs((await posX()) - 2) < 1e-6, `Position X: 9 + Escape commits nothing (${await posX()})`);
	// swatch row: Material presets
	const mat0 = await store(page, 's => ({ subscribe: (f) => s.selectedObject.subscribe((o) => f(JSON.stringify([o?.material?.color?.getHexString?.(), o?.material?.roughness, o?.material?.metalness]))) })');
	const sw0 = await tabUntil(page, (x) => x.rowSize >= 5 && /apply to the selection/.test(x.lbl), 80);
	h.check(sw0 > 0, `Tab reaches the material presets as one stop (${(await active(page)).lbl.slice(0, 24)})`);
	await press(page, 'ArrowRight');
	await press(page, 'Enter', 1, 600);
	const mat1 = await store(page, 's => ({ subscribe: (f) => s.selectedObject.subscribe((o) => f(JSON.stringify([o?.material?.color?.getHexString?.(), o?.material?.roughness, o?.material?.metalness]))) })');
	h.check(mat1 !== mat0, `ArrowRight + Enter applies the next preset (${mat0} -> ${mat1})`);
	// colour hex
	const mh = await tabUntil(page, (x) => x.typing && /hex/i.test(x.lbl), 20);
	h.check(mh > 0, 'Tab reaches the material colour hex field');
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.type('#cc3311');
	await press(page, 'Enter', 1, 500);
	const col = await store(page, 's => ({ subscribe: (f) => s.selectedObject.subscribe((o) => f(o?.material?.color?.getHexString?.())) })');
	h.check(col === 'cc3311', `typing #cc3311 + Enter colours the box (${col})`);
	// range: Roughness
	const rg = await tabUntil(page, (x) => x.type === 'range' && /Roughness/.test(x.lbl), 60);
	h.check(rg > 0, 'Tab reaches the Roughness slider');
	const r0 = await store(page, 's => ({ subscribe: (f) => s.selectedObject.subscribe((o) => f(o?.material?.roughness)) })');
	await press(page, 'ArrowLeft', 3);
	const r1 = await store(page, 's => ({ subscribe: (f) => s.selectedObject.subscribe((o) => f(o?.material?.roughness)) })');
	h.check(r1 < r0, `ArrowLeft lowers the roughness (${r0} -> ${r1})`);
	// switch: wireframe
	await tabUntil(page, (x) => x.id === 'inspector-wireframe', 20);
	await press(page, ' ', 1, 300);
	const wf = await store(page, 's => ({ subscribe: (f) => s.selectedObject.subscribe((o) => f(o?.material?.wireframe)) })');
	h.check(wf === true, `Space turns wireframe on (${wf})`);
	await press(page, ' ', 1, 300);
	// menu select: Physics mode
	const pm = await tabUntil(page, (x) => x.id === 'physics-mode', 60);
	h.check(pm > 0, 'Tab reaches the physics mode menu');
	const pm0 = (await active(page)).lbl;
	await press(page, 'Enter', 1, 400);
	await press(page, 'ArrowUp', 1, 200); // Dynamic is the last of Auto / Static / Dynamic
	await press(page, 'Enter', 1, 600);
	a = await active(page);
	h.check(a.id === 'physics-mode' && a.lbl !== pm0, `Enter, ArrowUp, Enter picks another mode (${pm0} -> ${a.lbl})`);
	// chip row: collision group
	const cg = await tabUntil(page, (x) => x.rowSize >= 5 && /Collision group/.test(x.lbl), 30);
	h.check(cg > 0, `Tab reaches the collision group chips as one stop (${(await active(page)).lbl})`);
	await press(page, 'ArrowRight');
	await press(page, 'Enter', 1, 400);
	const grp = await store(page, 's => ({ subscribe: (f) => s.selectedObject.subscribe((o) => f(o?.userData?.physics?.group ?? null)) })');
	h.check(grp === 'a', `ArrowRight + Enter puts the box in group A (${grp})`);
	// tags: Escape adds nothing, Enter adds
	const tagsOf = () => store(page, 's => ({ subscribe: (f) => s.selectedObject.subscribe((o) => f(JSON.stringify(o?.userData?.tags ?? []))) })');
	await fromTop(page, (x) => x.id === 'tags-add', 160);
	const t0 = await tagsOf();
	await page.keyboard.type('crate');
	await press(page, 'Escape', 1, 300);
	a = await active(page);
	const draft = await page.evaluate(() => /** @type {HTMLInputElement} */ (document.getElementById('tags-add'))?.value);
	h.check((await tagsOf()) === t0 && !a.typing && draft === '', `Tags: typing + Escape adds nothing and empties the field (${await tagsOf()}, '${draft}')`);
	await press(page, 'Shift+Tab');
	a = await active(page);
	if (a.id !== 'tags-add') await tabUntil(page, (x) => x.id === 'tags-add', 4);
	await page.keyboard.type('crate');
	await press(page, 'Enter', 1, 400);
	h.check((await tagsOf()).includes('crate'), `Tags: typing + Enter adds the tag (${await tagsOf()})`);
	await press(page, 'Escape');
	await axe(page, 'Inspector');

	// ---- 5. shortcuts on a pill and in a field: none fire; on the 3D view: they do
	const mode = () => store(page, 's => ({ subscribe: (f) => s.TControls.subscribe((c) => f(c?.mode)) })');
	const count = () => store(page, 's => ({ subscribe: (f) => s.objectsGroup.subscribe((g) => f(g?.children?.length ?? 0)) })');
	const cam = () => page.evaluate(() => new Promise((r) => window.__tp.test.v1.globalCamera.subscribe((c) => r(c ? c.position.toArray().map((v) => v.toFixed(3)).join() : ''))()));
	const state = async () => ({
		mode: await mode(),
		count: await count(),
		sel: (await store(page, 's => s.selectedObjects')).length,
		cam: await cam(),
		list: await store(page, 's => s.objectListClose'),
		flow: await store(page, 's => s.flowClose ?? { subscribe: (f) => f(null) }'),
		mesh: !!(await store(page, 's => s.meshEdit.editingObject'))
	});
	// the VIEWPORT's keys (shortcuts.js scope 'viewport' with no panel scope): Rotate, Scale, Grab, Frame, fly,
	// Physics, Delete, Backspace, Duplicate, Select all. O (Object list) and N (node editor) are WINDOW keys that answer
	// from a panel on purpose (36 F2: alsoScopes panel), so they are not in the list.
	const KEYS = ['2', '3', 'g', 'f', 'w', 'p', 'Delete', 'Backspace', 'ControlOrMeta+d', 'ControlOrMeta+a'];
	const pill = await fromTop(page, (x) => x.rowSize >= 5 && /apply to the selection/.test(x.lbl), 200);
	h.check(pill > 0, 'premise: a material pill has focus');
	if (pill < 0) throw new Error('no material pill to press the shortcuts on');
	let s0 = await state();
	for (const k of KEYS) await press(page, k, 1, 120);
	let s1 = await state();
	h.check(JSON.stringify(s1) === JSON.stringify(s0) && (await active(page)).rowSize >= 5, `on a pill, ${KEYS.join(' ')} fire nothing (${JSON.stringify(s0)} -> ${JSON.stringify(s1)})`);
	const onY = await fromTop(page, (x) => x.cls.includes('dn-input') && x.aria === 'Y', 20);
	h.check(onY > 0, 'premise: Position Y has focus');
	if (onY < 0) throw new Error('no Position Y field to press the shortcuts in');
	s0 = await state();
	const y0 = await store(page, 's => ({ subscribe: (f) => s.selectedObject.subscribe((o) => f(o?.position?.y)) })');
	for (const k of KEYS) await press(page, k, 1, 100);
	await press(page, 'Escape', 1, 300);
	s1 = await state();
	const y1 = await store(page, 's => ({ subscribe: (f) => s.selectedObject.subscribe((o) => f(o?.position?.y)) })');
	h.check(JSON.stringify(s1) === JSON.stringify(s0) && y1 === y0, `in a number field, the same keys only type, and Escape puts the value back (${JSON.stringify(s1)}, y ${y0} -> ${y1})`);
	// the 3D view still owns them
	h.check(await toViewport(page), 'the skip link gives the keyboard back to the 3D view');
	await press(page, '2', 1, 300);
	h.check((await mode()) === 'rotate', `on the 3D view, 2 arms Rotate (${await mode()})`);
	const c0 = await cam();
	await press(page, 'f', 1, 1200);
	h.check((await cam()) !== c0, 'on the 3D view, F frames the selection (the camera moved)');
	await press(page, '1', 1, 200);

	// ---- 6. nothing steals focus
	// a toolbar cell has the keyboard; tools open the panels the agent's `show` and the deep links open
	await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#controls-pill [tabindex="0"]'))?.focus());
	const holder = await active(page);
	const same = async (why) => {
		const n = await active(page);
		h.check(n.id === holder.id && n.lbl === holder.lbl && !n.in, `${why}: the keyboard stays where it was (${n.tag}#${n.id || n.lbl.slice(0, 20)})`);
	};
	await page.evaluate(() => window.__tp.test.v1.inspectorClose.set(true));
	await page.waitForTimeout(500);
	await page.evaluate(() => window.__tp.test.v1.showSidebar('scene', { focus: true }));
	await page.waitForTimeout(900);
	await same('a tool opens Configure Scene (showSidebar scene, focus: true — the agent show path)');
	await page.evaluate(() => window.__tp.test.v1.openSceneSection('Grid'));
	await page.waitForTimeout(900);
	await same('a deep link opens Configure Scene at Grid');
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		s.objectActions.selectObject(g.children.find((c) => c.isMesh).uuid, true);
	});
	await page.waitForTimeout(900);
	await same('a tool selects the box and Properties opens');
	// a PEER's edits: B joins, changes the environment and moves the box while A's keyboard is in A's Inspector
	const B = await h.setupPageQuiet(browser, 'B', [A], { context: { viewport: { width: 1280, height: 800 } } });
	await h.connect(B, A);
	await fromTop(page, (x) => x.cls.includes('dn-input') && x.aria === 'X', 20);
	await press(page, 'Escape', 1, 200);
	await press(page, 'Shift+Tab');
	await press(page, 'Tab');
	const mine = await active(page);
	h.check(mine.in && mine.aria === 'X', `premise: A's keyboard is on its Inspector's Position X (${mine.aria})`);
	await B.page.evaluate(() => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		const box = g.children.find((c) => c.isMesh);
		s.objectActions.selectObject(box.uuid, true);
	});
	await B.page.waitForTimeout(600);
	await B.page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create sphere');
	});
	await page.waitForTimeout(2500);
	let n = await active(page);
	h.check(n.in && n.aria === 'X' && n.typing, `a peer adds an object: A's keyboard stays on Position X (${n.tag} ${n.aria})`);
	await press(page, 'Escape', 1, 200);
	// …and on A's Configure Scene preset row, the row a peer's environment edit re-draws
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.objectActions.applySelectionSet([], false);
		s.inspectorKind.set('scene');
		s.inspectorClose.set(false);
	});
	await page.waitForTimeout(900);
	const onRow = await fromTop(page, (x) => x.rowSize >= 4 && x.sec === 'Environment', 12);
	h.check(onRow > 0, `premise: A's keyboard is on its environment preset row (${(await active(page)).lbl})`);
	const night = (await store(page, 's => s.environment.environment')).preset === 'night' ? 'daylight' : 'night';
	await B.page.evaluate((k) => window.__tp.test.v1.environment.setEnvironment(k), night);
	await h.eventually(() => store(page, 's => s.environment.environment'), (e) => e.preset === night, `A hears B's preset (${night})`, 15000);
	await page.waitForTimeout(600);
	n = await active(page);
	h.check(n.in && n.sec === 'Environment' && n.rowSize >= 4 && n.rowStops === 1, `a peer's environment edit: A's keyboard stays on the preset row (${n.tag} ${n.lbl}, ${n.rowStops} stop)`);

	h.check(h.pageErrors(A).length === 0, `no page errors (${h.pageErrors(A).join(' | ').slice(0, 200)})`);
	await h.closePeer(B);
	await h.finish(browser);
});
