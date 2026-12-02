// mac-keyboard-path-2 (the follow-up of scene panel card G5) — THE OTHER WINDOWS BY KEYBOARD ONLY. Every check is a key
// press; the setup (a box, library files, a sequence, a character with clips, a HUD element, two flow nodes) and the
// opening of a window by a TOOL go through the test API, as a tool or a peer would. One section per window family:
//   A. pill rows (`tp-seg`, now `use:roving={SEG_ROW}`): Explorer view toggle, Shader editor (domain, code view,
//      stage), Profiler (mode, detail tabs), File preview (View | Edit), Export 3D (format, scope), Recording dialog
//      (mode), Peers (All | Rooms), Touch layout (Save for), Clip tools (Root motion). For each row: Tab reaches it and
//      lands on the pressed pill; the row is ONE stop; the pill wears the ring; the arrows MOVE and never press (and
//      wrap); Home / End; Tab leaves the row at once and Shift+Tab comes back to the pill last focused; Enter presses.
//   B. Escape in a plain text field LEAVES it WITHOUT COMMITTING (`use:escapeReverts`): the node editor's Name, the HUD
//      editor's text field, the Shader editor's node name, the Timeline item's event name, Clip tools' speed,
//      Animation states' state name, Settings' AI provider label (Settings stays open; its search keeps its own
//      Escape). For each: the field wears the ring; type + Escape = the text is back, focus left it, nothing
//      committed; the next Tab continues in the window; type + Tab still commits (the control).
//   C. Export 3D: Enter on a format pill picks that format (it exported, from any button, before).
//   D. The colour picker (Configure Scene ▸ Background): the 2D area is ONE stop (Left / Right = saturation,
//      Up / Down = brightness); then hue, then the hex field: top to bottom.
//   E. The Inspector's ui-chip rows: a named role=group each; a pill that is on says aria-pressed="true".
//   F. Viewport shortcuts (2 3 G F W P Delete Backspace Ctrl+D Ctrl+A) fire nothing from a focused pill or field in
//      the other windows; nothing steals focus: tools opening the Shader editor, Profiler, Explorer, node editor,
//      Timeline, HUD editor leave the keyboard where it was.
//   G. axe on every window (serious + critical gated as a11y-axe; the full list in AXE_REPORT_DIR for the v1.88.0 A/B).
// Sections are fenced: one that throws is ONE failed check and the rest still run (so the v1.88.0 counterfactual run
// still reaches every axe step).
// Run: APP_URL=https://localhost:5473/ node tests/e2e/windows-keyboard.test.cjs
const h = require('./helpers.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { AxeBuilder } = require('@axe-core/playwright');

const SHOTS = process.env.KEYS_SHOTS_DIR || '';
const AXE_DIR = process.env.AXE_REPORT_DIR || '';
const WIN = '.tp-window, .tp-dock-panel, [role="dialog"], dialog, #profiler-window, #flow-props, #touch-layout-editor';

/** what has focus; `sel` = the row / field a check is after, `win` = its window */
const active = (page, sel = '', win = '') =>
	page.evaluate(
		([sel, win]) => {
			const e = /** @type {any} */ (document.activeElement);
			if (!e || e === document.body) return { body: true, tag: 'body', id: '', lbl: '', inSel: false, inWin: false };
			const typing = (e.tagName === 'INPUT' && /^(|text|search|number|email|url|tel|password)$/.test(e.getAttribute('type') ?? '')) || e.tagName === 'TEXTAREA';
			const well = e.closest('.dn-wrap, .sf') ?? e;
			const cs = getComputedStyle(typing ? well : e);
			return {
				body: false,
				tag: e.tagName.toLowerCase(),
				id: e.id,
				role: e.getAttribute('role') ?? '',
				cls: String(e.className || ''),
				lbl: (e.getAttribute('aria-label') || e.getAttribute('title') || e.textContent || e.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 48),
				pressed: e.getAttribute('aria-pressed'),
				typing,
				value: typing ? String(e.value ?? '') : '',
				ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2,
				inSel: !!sel && !!e.closest(sel),
				inWin: !!win && !!e.closest(win)
			};
		},
		[sel, win]
	);
const store = (page, expr) => page.evaluate((src) => new Promise((r) => (0, eval)(src)(window.__tp.test.v1).subscribe(r)()), expr);
const press = async (page, key, times = 1, ms = 90) => {
	for (let i = 0; i < times; i++) {
		await page.keyboard.press(key);
		await page.waitForTimeout(ms);
	}
};
/** press `key` until `want(active)`; the presses it took, or -1 */
async function until(page, want, { sel = '', win = '', max = 60, key = 'Tab' } = {}) {
	for (let i = 1; i <= max; i++) {
		await press(page, key, 1, 70);
		if (want(await active(page, sel, win))) return i;
	}
	return -1;
}
const nap = (page, ms) => page.waitForTimeout(ms);

/** KB_ONLY=A6,B1 runs only those sections (a lane's iteration aid; the battery runs them all) */
const ONLY = (process.env.KB_ONLY || '').split(',').filter(Boolean);
/** a section: a throw is one failed check, and the suite goes on */
async function section(name, fn, scan = null) {
	if (ONLY.length && !ONLY.some((k) => name.startsWith(k))) return;
	console.log(`\n=== ${name}`);
	try {
		await fn();
	} catch (e) {
		h.check(false, `${name}: the section ran to its end (${String(e?.message ?? e).split('\n')[0].slice(0, 200)})`);
	} finally {
		// the window's axe scan runs whatever the keyboard checks did (the v1.88.0 run needs it for the A/B)
		if (scan) await scan().catch((e) => h.check(false, `${name}: the axe scan ran (${String(e?.message ?? e).split('\n')[0].slice(0, 160)})`));
	}
}

/** the keyboard INTO the window that holds `sel`: F6 (the region cycle, 53 A3) until focus is in it */
async function enter(page, sel, name) {
	const win = await page.evaluate(
		([sel, WIN]) => {
			const el = document.querySelector(sel);
			const w = el?.closest(WIN);
			if (!w) return '';
			if (!w.id) w.id = 'kbw-' + Math.random().toString(36).slice(2, 8);
			return '#' + w.id;
		},
		[sel, WIN]
	);
	if (!win) throw new Error(`${name}: no window holds ${sel}`);
	const already = await active(page, sel, win);
	if (already.inWin) return win;
	const n = await until(page, (a) => a.inWin, { win, max: 16, key: 'F6' });
	h.check(n > 0, `${name}: F6 brings the keyboard into the window (${n} presses)`);
	if (n < 0) throw new Error(`${name}: F6 never reached ${win}`);
	return win;
}

/** the aria-pressed state of every pill in a row */
const pressedOf = (page, row) => page.evaluate((row) => [...document.querySelectorAll(`${row} .tp-seg-btn`)].map((b) => b.getAttribute('aria-pressed')).join(','), row);

/** A. one pill row, by keys only. Focus must already be in its window. */
async function segRow(page, row, name, { win, pressIt = true, restore = true, after = null } = {}) {
	const n = await until(page, (a) => a.inSel, { sel: row, win, max: 80 });
	h.check(n > 0, `${name}: Tab reaches the row (${n} presses)`);
	if (n < 0) throw new Error(`${name}: Tab never reached ${row}`);
	const facts = await page.evaluate((row) => {
		const all = [...document.querySelectorAll(`${row} .tp-seg-btn`)].filter((b) => b.getClientRects().length && !(/** @type {any} */ (b).disabled));
		return { n: all.length, stops: all.filter((b) => b.getAttribute('tabindex') === '0').length, anyPressed: all.some((b) => b.getAttribute('aria-pressed') === 'true') };
	}, row);
	let a = await active(page, row, win);
	h.check(facts.stops === 1, `${name}: the row is ONE tab stop (${facts.stops} of ${facts.n} pills tabbable)`);
	if (facts.anyPressed) h.check(a.pressed === 'true', `${name}: Tab lands on the pressed pill (${a.lbl}; row ${await page.evaluate((row) => [...document.querySelectorAll(`${row} .tp-seg-btn`)].map((b) => `${b.id}:${b.getAttribute('aria-pressed')}/${b.getAttribute('tabindex')}`).join(' '), row)})`);
	h.check(a.ring, `${name}: the pill wears the focus ring`);
	const first = a.id || a.lbl;
	const p0 = await pressedOf(page, row);
	if (facts.n > 1) {
		await press(page, 'ArrowRight', 1, 150);
		a = await active(page, row, win);
		h.check(a.inSel && (a.id || a.lbl) !== first, `${name}: ArrowRight moves along the row (${first} -> ${a.id || a.lbl})`);
		h.check((await pressedOf(page, row)) === p0, `${name}: ...and presses nothing (${p0})`);
		await press(page, 'ArrowRight', facts.n - 1, 120);
		a = await active(page, row, win);
		h.check((a.id || a.lbl) === first, `${name}: the arrows wrap (${facts.n} ArrowRight = back on ${first})`);
		await press(page, 'End', 1, 120);
		const end = await active(page, row, win);
		await press(page, 'Home', 1, 120);
		const home = await active(page, row, win);
		h.check(end.inSel && home.inSel && (end.id || end.lbl) !== (home.id || home.lbl), `${name}: End / Home reach the ends (${end.lbl} / ${home.lbl})`);
		await press(page, 'ArrowRight', 1, 120);
	}
	const here = await active(page, row, win);
	await press(page, 'Tab', 1, 150);
	a = await active(page, row, win);
	h.check(!a.inSel, `${name}: Tab leaves the row at once (${a.tag}#${a.id || a.lbl})`);
	await press(page, 'Shift+Tab', 1, 150);
	a = await active(page, row, win);
	h.check(a.inSel && (a.id || a.lbl) === (here.id || here.lbl), `${name}: Shift+Tab comes back to the pill last focused (${a.id || a.lbl})`);
	if (pressIt && facts.n > 1) {
		// Enter on a pill that is NOT on yet (the arrows move, so walk to one first)
		for (let i = 0; i < facts.n && a.pressed === 'true'; i++) {
			await press(page, 'ArrowRight', 1, 120);
			a = await active(page, row, win);
		}
		const target = a.id || a.lbl;
		const wasOn = a.pressed === 'true';
		await press(page, 'Enter', 1, 400);
		const onOf = () => page.evaluate(([row, t]) => [...document.querySelectorAll(`${row} .tp-seg-btn`)].find((b) => b.id === t || (b.getAttribute('aria-label') || b.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 48) === t)?.getAttribute('aria-pressed'), [row, target]);
		let on = await onOf();
		for (let i = 0; i < 12 && on !== 'true'; i++) {
			await nap(page, 250);
			on = await onOf();
		}
		h.check(on === 'true' && !wasOn, `${name}: Enter presses the pill (${target}: ${on})`);
		if (after) await after();
		if (restore && (await active(page, row, win)).inSel) {
			// back to what was on, by keys: arrow to the first pill that was pressed, Enter
			const want = p0.split(',').indexOf('true');
			if (want >= 0) {
				await press(page, 'Home', 1, 100);
				await press(page, 'ArrowRight', want, 100);
				await press(page, 'Enter', 1, 300);
			}
		}
	}
}

/** B. one text field: Escape leaves it without committing. `read()` = the committed value (a store, not the DOM). */
async function escField(page, field, name, { win, read, typed = 'kbq', commitWith = 'Tab' }) {
	const n = await until(page, (a) => a.inSel, { sel: field, win, max: 90 });
	h.check(n > 0, `${name}: Tab reaches the field (${n} presses)`);
	if (n < 0) throw new Error(`${name}: Tab never reached ${field}`);
	let a = await active(page, field, win);
	h.check(a.ring, `${name}: the field wears the focus ring`);
	const before = a.value;
	const committed0 = await read();
	await page.keyboard.type(typed, { delay: 40 });
	await nap(page, 150);
	const got = (await active(page, field, win)).value;
	h.check(got !== before && got.includes(typed), `premise ${name}: the text was typed ("${before}" -> "${got}")`);
	await page.evaluate(() => {
		window.__kbEsc = [];
		if (window.__kbEscOn) return;
		window.__kbEscOn = true;
		const note = (phase) => (e) => e.key === 'Escape' && window.__kbEsc.push(`${phase}:${e.defaultPrevented ? 'prevented' : 'open'}:${/** @type {any} */ (e.target)?.id || /** @type {any} */ (e.target)?.tagName}`);
		window.addEventListener('keydown', note('window-capture'), true);
		window.addEventListener('keydown', note('window-bubble'));
	});
	await press(page, 'Escape', 1, 400);
	a = await active(page, field, win);
	const shown = await page.evaluate((f) => /** @type {any} */ (document.querySelector(f))?.value ?? null, field);
	h.check(shown === before, `${name}: Escape puts the text back ("${shown}", was "${before}")`);
	if (shown !== before) console.log(`  [diag ${name}] the Escape on its way: ${JSON.stringify(await page.evaluate(() => window.__kbEsc))}; inside ${await page.evaluate((f) => [...(document.querySelector(f)?.closest('[id]') ? [document.querySelector(f).closest('[id]').id] : [])].join(), field)}`);
	h.check(!a.inSel, `${name}: ...and leaves the field (${a.tag}#${a.id || a.lbl})`);
	await press(page, 'Tab', 1, 300);
	const afterEsc = await active(page, field, win);
	const committed1 = await read();
	h.check(JSON.stringify(committed1) === JSON.stringify(committed0), `${name}: nothing committed (${JSON.stringify(committed0)} -> ${JSON.stringify(committed1)})`);
	// the control: the same edit, left with Tab, does commit
	const back = await until(page, (x) => x.inSel, { sel: field, win, max: 6, key: 'Shift+Tab' });
	if (back < 0) await until(page, (x) => x.inSel, { sel: field, win, max: 90 });
	await page.keyboard.type(typed, { delay: 40 });
	await press(page, commitWith, 1, 600);
	const afterCommit = await active(page, field, win);
	const committed2 = await read();
	h.check(JSON.stringify(committed2) !== JSON.stringify(committed0), `${name}: the control: ${commitWith} commits the same edit (${JSON.stringify(committed0)} -> ${JSON.stringify(committed2)})`);
	// where Tab goes from a field it never left = where it goes after Escape left it: the place is kept
	if (commitWith === 'Tab')
		h.check((afterEsc.id || afterEsc.lbl) === (afterCommit.id || afterCommit.lbl) && !afterEsc.body, `${name}: after Escape, Tab goes on from the field (${afterEsc.tag}#${afterEsc.id || afterEsc.lbl}), as from the field itself (${afterCommit.tag}#${afterCommit.id || afterCommit.lbl})`);
}

/** serious / critical violations that v1.88.0 already has on these windows (logs base-v188, 30 Nov 2026): reported, not
 *  gated — the gate is "nothing NEW". Structural ARIA in shared components, out of this lane's keyboard scope:
 *  GraphTree's role=tree whose rows are not treeitems, the Timeline's role=listbox of sequence rows that are not
 *  options, and the Profiler's recordings scroller that is not focusable. */
const KNOWN = { 'Shader editor': ['aria-required-children'], Timeline: ['aria-required-children'], Profiler: ['scrollable-region-focusable'] };
/** G. axe on one window (gated as a11y-axe: serious + critical, minus KNOWN); the full list goes to AXE_REPORT_DIR */
const scanned = new Set();
/** the section's scan when its body stopped before its own: the window as it is, else opened by `open` (scan only) */
const lateScan = (page, root, surface, open = null, arg = null) => async () => {
	if (scanned.has(surface)) return;
	if (open && !(await page.evaluate((r) => !!document.querySelector(r), root))) {
		await page.evaluate(open, arg);
		await page.waitForSelector(root, { state: 'visible', timeout: 8000 }).catch(() => {});
		await nap(page, 600);
	}
	const r = await page.evaluate((r) => {
		const el = document.querySelector(r);
		const w = el?.closest('[role="dialog"], dialog') ?? el;
		return w ? '#' + (w.id || (w.id = 'kbw-scan-' + Math.random().toString(36).slice(2, 7))) : r;
	}, root);
	await axe(page, r, surface);
};
async function axe(page, root, surface) {
	scanned.add(surface);
	const has = await page.evaluate((r) => !!document.querySelector(r), root);
	if (!has) {
		h.check(false, `axe ${surface}: the window is on screen for the scan (${root})`);
		return;
	}
	const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).include(root).analyze();
	const gated = res.violations.filter((v) => (v.impact === 'serious' || v.impact === 'critical') && !(KNOWN[surface] ?? []).includes(v.id));
	for (const v of res.violations) console.log(`  [axe ${surface}] ${String(v.impact).padEnd(8)} ${v.id} (${v.nodes.length}) ${v.help}`);
	for (const v of gated) for (const n of v.nodes.slice(0, 4)) console.log(`      ${n.target.join(' ')}`);
	h.check(gated.length === 0, `axe ${surface}: no serious/critical violations beyond v1.88.0's (${gated.map((v) => `${v.id}x${v.nodes.length}`).join(', ') || 'none'}${KNOWN[surface] ? '; known: ' + KNOWN[surface].join(', ') : ''})`);
	if (AXE_DIR) {
		fs.mkdirSync(AXE_DIR, { recursive: true });
		fs.writeFileSync(
			path.join(AXE_DIR, `win-axe-${surface.replace(/\W+/g, '-')}-${process.env.AXE_PHASE || 'after'}.json`),
			JSON.stringify(res.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.map((n) => n.target.join(' ')) })), null, 1)
		);
	}
}

/** the ring on the focused control, both themes (KEYS_SHOTS_DIR only) */
async function shoot(page, name) {
	if (!SHOTS) return;
	fs.mkdirSync(SHOTS, { recursive: true });
	for (const th of ['dark', 'light']) {
		await page.evaluate((t) => window.__tp.test.v1.themes.theme.set(t), th);
		await nap(page, 350);
		const clip = await page.evaluate(() => {
			const e = /** @type {HTMLElement} */ (document.activeElement);
			const r = (e.closest('.dn-wrap, .sf') ?? e).getBoundingClientRect();
			return { x: Math.max(0, Math.min(r.left - 90, innerWidth - 360)), y: Math.max(0, Math.min(r.top - 50, innerHeight - 110)), width: 360, height: 110 };
		});
		await page.screenshot({ path: path.join(SHOTS, `ring-${name}-${th}.png`), clip });
	}
	await page.evaluate(() => window.__tp.test.v1.themes.theme.set('dark'));
	await nap(page, 200);
}

/** F. the viewport's state, which a shortcut would change */
async function viewState(page) {
	return page.evaluate(
		() =>
			new Promise((resolve) => {
				const s = window.__tp.test.v1;
				const get = (st) => {
					let v;
					st?.subscribe?.((x) => (v = x))();
					return v;
				};
				const g = get(s.objectsGroup);
				const c = get(s.globalCamera);
				resolve({
					mode: get(s.TControls)?.mode ?? null,
					count: g?.children?.length ?? 0,
					sel: (get(s.selectedObjects) ?? []).length,
					cam: c ? c.position.toArray().map((v) => v.toFixed(3)).join() : '',
					mesh: !!get(s.meshEdit?.editingObject)
				});
			})
	);
}
const KEYS = ['2', '3', 'g', 'f', 'w', 'p', 'Delete', 'Backspace', 'ControlOrMeta+d', 'ControlOrMeta+a'];
/** F. on the control that has focus now, the viewport keys fire nothing */
async function noShortcuts(page, name, { field = false } = {}) {
	const s0 = await viewState(page);
	const a0 = await active(page);
	for (const k of KEYS) await press(page, k, 1, 110);
	if (field) await press(page, 'Escape', 1, 300);
	const s1 = await viewState(page);
	const a1 = await active(page);
	h.check(JSON.stringify(s1) === JSON.stringify(s0), `${name}: ${KEYS.join(' ')} fire nothing in the 3D view (${JSON.stringify(s0)} -> ${JSON.stringify(s1)})`);
	if (!field) h.check(a1.id === a0.id && a1.lbl === a0.lbl, `${name}: ...and the focus stays on the control (${a1.tag}#${a1.id || a1.lbl})`);
}

/** F. a tool opens a window: the keyboard stays where it was */
async function notStolen(page, name, open, waitSel) {
	await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#controls-pill [tabindex="0"]'))?.focus());
	await nap(page, 150);
	const holder = await active(page);
	await page.evaluate(open);
	if (waitSel) await page.waitForSelector(waitSel, { state: 'visible', timeout: 15000 }).catch(() => {});
	await nap(page, 900);
	const now = await active(page);
	h.check(!holder.body && now.id === holder.id && now.lbl === holder.lbl, `${name}: the keyboard stays where it was (${holder.tag}#${holder.id || holder.lbl} -> ${now.tag}#${now.id || now.lbl})`);
}

/** close every window this suite opens, so F6 finds the one a section wants */
async function closeAll(page) {
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		for (const k of ['shaderEditorClose', 'explorerClose', 'flowGraphClose', 'hudEditorClose', 'timelineClose', 'animationClose']) s[k]?.set?.(true);
		s.settingsOpen?.set?.(false);
		s.peersPanelOpen?.set?.(false);
		s.recordingStores?.recordingOpen?.set?.(false);
		s.profilerView?.closeProfiler?.();
		let wins = [];
		s.fileWindows?.previewWindows?.subscribe?.((v) => (wins = v ?? []))();
		for (const w of wins) s.fileWindows.closePreviewWindow(w.id);
	});
	await nap(page, 600);
	await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur?.());
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1440, height: 900 } }, storage: { explorerDocked: 'false', 'preview:pinned': 'false' } });
	const page = A.page;
	const box = await page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.themes.theme.set('dark');
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 1200));
		let g;
		s.objectsGroup.subscribe((x) => (g = x))();
		return g.children.find((c) => c.isMesh)?.uuid ?? null;
	});
	h.check(!!box, 'premise: a box in the scene');
	const select = () => page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), box);

	// ---------------------------------------------------------------- A. Explorer
	await section('A1 Explorer: the view toggle', async () => {
		await page.evaluate(() => window.__tp.test.v1.explorerClose.set(false));
		await page.waitForSelector('#explorer-view-list', { state: 'visible', timeout: 15000 });
		await nap(page, 800);
		const win = await enter(page, '#explorer-view-list', 'Explorer');
		await segRow(page, '#explorer-window .tp-seg[aria-label="View mode"]', 'Explorer view', { win });
		await select();
		await nap(page, 300);
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#explorer-window .tp-seg [tabindex="0"]'))?.focus());
		await noShortcuts(page, 'Explorer view pill');
		await shoot(page, 'explorer-view');
		await axe(page, '#explorer-window', 'Explorer');
	});
	await closeAll(page);

	// ---------------------------------------------------------------- A. Shader editor
	await section('A2 Shader editor: domain, code view, stage; B: a node name', async () => {
		await page.evaluate(() => window.__tp.test.v1.shaderGraph.openShaderEditor());
		await page.waitForSelector('#shader-domain', { state: 'visible', timeout: 15000 });
		await nap(page, 1200);
		const win = await enter(page, '#shader-domain', 'Shader editor');
		await segRow(page, '#shader-domain', 'Shader domain', { win });
		await select();
		await nap(page, 300);
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#shader-domain [tabindex="0"]'))?.focus());
		await noShortcuts(page, 'Shader domain pill');
		await axe(page, win, 'Shader editor');
		// the code pane: its view tabs, and the stage pair under "Your GLSL"
		const code = await page.evaluate(() => !!document.querySelector('#shader-code-tab-glsl'));
		if (!code) await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#shader-code-toggle, [id^="shader-code"][aria-pressed="false"]'))?.click());
		await page.waitForSelector('#shader-code-tab-glsl', { state: 'visible', timeout: 8000 }).catch(() => {});
		if (await page.evaluate(() => !!document.querySelector('#shader-code-tab-glsl'))) {
			await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#shader-domain [tabindex="0"]'))?.focus());
			await segRow(page, '#shader-code-pane .tp-seg[aria-label="Code view"]', 'Shader code view', { win, restore: false });
			if (await page.evaluate(() => !!document.querySelector('#shader-own-vertex'))) await segRow(page, '#shader-code-pane .tp-seg[aria-label="Shader stage"]', 'Shader stage', { win });
		} else h.check(false, 'Shader editor: the code pane is on screen (its view tabs)');
	});
	await closeAll(page);

	// ---------------------------------------------------------------- A. Profiler
	await section('A3 Profiler: recording mode, the detail tabs', async () => {
		await page.evaluate(() => window.__tp.test.v1.profilerView.openProfiler());
		await page.waitForSelector('#profiler-mode-light', { state: 'visible', timeout: 15000 });
		await nap(page, 800);
		const win = await enter(page, '#profiler-mode-light', 'Profiler');
		await segRow(page, '.tp-seg[aria-label="Recording mode"]', 'Profiler mode', { win });
		// a short Light recording, by keys: Record, wait, Stop
		const r = await until(page, (a) => a.id === 'profiler-record', { win, max: 30 });
		h.check(r > 0, `Profiler: Tab reaches Record (${r})`);
		await press(page, 'Enter', 1, 2500);
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#profiler-stop'))?.focus());
		await press(page, 'Enter', 1, 400);
		await page.waitForSelector('#profiler-tab-tree, [id^="profiler-tab-"]', { state: 'visible', timeout: 20000 }).catch(() => {});
		await nap(page, 800);
		if (await page.evaluate(() => !!document.querySelector('[id^="profiler-tab-"]'))) {
			await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#profiler-mode-light, #profiler-record'))?.focus());
			await segRow(page, '.tp-seg[aria-label="What the selection cost"]', 'Profiler detail tabs', { win, restore: false });
		} else h.check(false, 'Profiler: a recording shows its detail tabs');
		await axe(page, win, 'Profiler');
	});
	await closeAll(page);

	// ---------------------------------------------------------------- A. File preview
	await section('A4 File preview: View | Edit', async () => {
		const ids = await page.evaluate(async () => {
			const e = window.__tp.test.v1.explorer;
			await e.loadExplorer?.();
			const png = async (w, hh, color) => {
				const c = document.createElement('canvas');
				c.width = w;
				c.height = hh;
				const ctx = c.getContext('2d');
				ctx.fillStyle = color;
				ctx.fillRect(0, 0, w, hh);
				const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
				return blob.arrayBuffer();
			};
			const a = await e.addItemFromBytes(await png(64, 48, '#c03030'), 'kb-a.png', null);
			const b = await e.addItemFromBytes(await png(40, 40, '#3050d0'), 'kb-b.png', null);
			return { a: a.id, b: b.id };
		});
		await page.evaluate(async (id) => {
			const s = window.__tp.test.v1;
			const blob = await s.explorer.itemBlob(id);
			s.fileWindows.openFilePreview({ title: 'kb-a.png', kind: 'image', itemId: id, name: 'kb-a.png', url: URL.createObjectURL(blob) });
		}, ids.a);
		await page.waitForSelector('#preview-view', { state: 'visible', timeout: 10000 });
		await nap(page, 900);
		const win = await page.evaluate(() => {
			const w = document.querySelector('#preview-view')?.closest('#image-preview-window, [data-focus-shell]');
			return w ? '#' + (w.id || (w.id = 'kbw-preview')) : '';
		});
		const itemOf = () => page.evaluate(() => document.querySelector('#image-preview-window')?.getAttribute('data-item-id') ?? document.querySelector('[data-preview-item]')?.getAttribute('data-preview-item') ?? null);
		const item0 = await itemOf();
		await segRow(page, '.tp-seg[aria-label="View or edit"]', 'File preview mode', {
			win,
			restore: false,
			after: async () => {
				await page.waitForTimeout(1200);
				// Edit took the keyboard to its canvas; View again, as a keyboard user would: back to the row, Enter
				await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#preview-view'))?.focus());
				await press(page, 'Enter', 1, 900);
			}
		});
		h.check((await itemOf()) === item0, `File preview: the arrows on the View | Edit row did not walk the folder (${item0} -> ${await itemOf()})`);
		await axe(page, win || '#image-preview-window', 'File preview');
	});
	await closeAll(page);

	// ---------------------------------------------------------------- A + C. Export 3D
	await section('A5 Export 3D: format, scope; C: Enter on a pill picks it', async () => {
		await select();
		await nap(page, 300);
		await page.evaluate((u) => window.__tp.test.v1.makerDialogs.openExport3d('stl', [u], 'Box'), box);
		await page.waitForSelector('#export3d-dialog', { state: 'visible', timeout: 10000 });
		await nap(page, 800);
		let win = '#export3d-dialog';
		const inDlg = (await active(page, '', win)).inWin;
		if (!inDlg) await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#export3d-dialog'))?.closest('[role="dialog"], dialog')?.querySelector('button, [tabindex="0"]')?.focus());
		win = await page.evaluate(() => {
			const w = document.querySelector('#export3d-dialog')?.closest('[role="dialog"], dialog');
			return w ? '#' + (w.id || (w.id = 'kbw-export3d')) : '#export3d-dialog';
		});
		const fmt = () => page.evaluate(() => document.querySelector('#export3d-dialog')?.getAttribute('data-format'));
		const exported = () => page.evaluate(() => window.__kbExports ?? 0);
		await page.evaluate(() => {
			window.__kbExports = 0;
			const orig = URL.createObjectURL;
			URL.createObjectURL = function (b) {
				if (b && b.size > 0 && !(b.type || '').startsWith('image/')) window.__kbExports++;
				return orig.call(URL, b);
			};
		});
		await segRow(page, '#export3d-dialog .tp-seg[aria-label="File format"]', 'Export 3D format', { win, restore: false });
		h.check((await fmt()) !== 'stl', `C. Export 3D: Enter on a format pill picked that format (${await fmt()})`);
		h.check((await page.evaluate(() => !!document.querySelector('#export3d-dialog'))) && (await exported()) === 0, `C. ...and did not export (the dialog is open, ${await exported()} downloads)`);
		await segRow(page, '#export3d-dialog .tp-seg[aria-label="What to export"]', 'Export 3D scope', { win });
		await axe(page, win, 'Export 3D');
		await press(page, 'Escape', 1, 500);
		h.check(!(await page.evaluate(() => !!document.querySelector('#export3d-dialog'))), 'Export 3D: Escape closes the dialog');
	}, lateScan(page, '#export3d-dialog', 'Export 3D', (u) => window.__tp.test.v1.makerDialogs.openExport3d('stl', [u], 'Box'), box));
	await closeAll(page);

	// ---------------------------------------------------------------- A. Recording dialog (opened from the main menu, by keys)
	await section('A6 Recording dialog: what to film', async () => {
		await page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([], false));
		await page.evaluate(() => /** @type {HTMLElement} */ (document.getElementById('skip-to-viewport'))?.focus());
		await press(page, 'Enter', 1, 300);
		h.check((await active(page)).id === 'viewport', 'Recording: the skip link gives the keyboard to the 3D view');
		await press(page, 'Shift+F10', 1, 600);
		console.log(`  [diag] after Shift+F10: ${JSON.stringify(await active(page))}, menus ${await page.evaluate(() => [...document.querySelectorAll('[role="menu"]')].filter((m) => m.getClientRects().length).map((m) => [...m.querySelectorAll('[role^="menuitem"]')].slice(0, 12).map((i) => i.textContent.trim().slice(0, 14)).join('|')).join(' // '))}`);
		const f = await active(page);
		h.check(f.typing && /filter/i.test(f.lbl), `Recording: Shift+F10 opens the view's menu with the keyboard in its filter (${f.lbl})`);
		await page.keyboard.type('Recording', { delay: 40 });
		await press(page, 'Enter', 1, 900);
		await page.waitForSelector('#recording-dialog', { state: 'visible', timeout: 10000 });
		const win = await page.evaluate(() => {
			const w = document.querySelector('#recording-dialog')?.closest('[role="dialog"], dialog');
			return w ? '#' + (w.id || (w.id = 'kbw-recording')) : '#recording-dialog';
		});
		if (!(await active(page, '', win)).inWin) await enter(page, '#recording-dialog', 'Recording');
		await segRow(page, '#recording-dialog .tp-seg[aria-label="Recording mode"]', 'Recording mode', { win });
		await axe(page, win, 'Recording dialog');
		await press(page, 'Escape', 1, 500);
	}, lateScan(page, '#recording-dialog', 'Recording dialog', () => window.__tp.test.v1.recordingStores.recordingOpen.set(true)));
	await closeAll(page);

	// ---------------------------------------------------------------- A. Peers
	await section('A7 Peers: All | Rooms', async () => {
		// the toggle is there once somebody else is: a second peer joins
		const B = await h.setupPageQuiet(browser, 'B', [A], { context: { viewport: { width: 1280, height: 800 } } });
		await h.connect(B, A);
		await page.waitForSelector('#peers-trigger', { state: 'visible', timeout: 15000 });
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#peers-trigger'))?.focus());
		await press(page, 'Enter', 1, 900);
		await page.waitForSelector('#peers-view-flat', { state: 'visible', timeout: 8000 });
		const win = await page.evaluate(() => {
			const w = document.querySelector('#peers-view-flat')?.closest('#peers-popover, .tp-window, [role="dialog"]');
			return w ? '#' + (w.id || (w.id = 'kbw-peers')) : '';
		});
		if (!(await active(page, '', win)).inWin) await until(page, (a) => a.inWin, { win, max: 20 });
		await segRow(page, '.tp-seg[aria-label="Peers view"]', 'Peers view', { win });
		await axe(page, win, 'Peers');
		await press(page, 'Escape', 1, 400);
	});
	await closeAll(page);

	// ---------------------------------------------------------------- A. Touch layout
	await section('A8 Touch layout: save for', async () => {
		await page.evaluate(() => {
			window.__tp.test.v1.settingsSection.set('touch');
			window.__tp.test.v1.settingsOpen.set(true);
		});
		await page.waitForSelector('#touch-edit-layout', { state: 'visible', timeout: 8000 });
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#touch-edit-layout'))?.focus());
		await press(page, 'Enter', 1, 1200);
		await page.waitForSelector('#touch-layout-editor', { state: 'visible', timeout: 8000 });
		const win = '#touch-layout-editor';
		const took = await active(page, '', win);
		h.check(took.inWin, `Touch layout: opening it by keys puts the keyboard in it (${took.tag}#${took.id || took.lbl})`);
		if (!took.inWin) await until(page, (a) => a.inWin, { win, max: 40 });
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#touch-layout-editor .tle-panel'))?.querySelector('button:not(.tp-seg-btn)')?.focus());
		await segRow(page, '#touch-layout-editor .tp-seg[aria-label="Save for"]', 'Touch layout scope', { win });
		const stops = await until(page, (a) => !a.inWin, { win, max: 60 });
		h.check(stops < 0, 'Touch layout: Tab stays inside the dialog (60 presses)');
		await axe(page, win, 'Touch layout');
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#touch-layout-cancel'))?.focus());
		await press(page, 'Enter', 1, 600);
	}, lateScan(page, '#touch-layout-editor', 'Touch layout'));
	await closeAll(page);

	// ---------------------------------------------------------------- B. the node editor
	await section('B1 node editor: a node Name', async () => {
		await page.evaluate(() => {
			const s = window.__tp.test.v1;
			s.objectActions.applySelectionSet([], false);
			s.flowGraphClose.set(false);
			s.bottomDock.activateDock('flow');
			s.flowNodes.set([
				{ id: 'kb-a', type: 'number', position: { x: 60, y: 80 }, data: { type: 'number', value: 1 }, class: 'w-[150px]' },
				{ id: 'kb-b', type: 'spin', position: { x: 340, y: 80 }, data: { type: 'spin', label: 'Spin', axis: 'y', speed: 1 }, class: 'w-[150px]' }
			]);
			s.flowEdges.set([]);
		});
		await nap(page, 900);
		if (!(await page.evaluate(() => !!document.querySelector('#flow-props')?.getClientRects().length)))
			await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#flow-props-toggle'))?.click());
		await nap(page, 400);
		// the node's Name lives on the Settings tab: press it by keys, then select the node (the tool's way)
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#flow-tab-settings'))?.focus());
		await press(page, 'Enter', 1, 400);
		// select the node by keys: a graph node is a focusable item and Enter selects it (xyflow)
		for (let i = 0; i < 4 && !(await page.evaluate(() => !!document.querySelector('#flow-node-name'))); i++) {
			await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('.svelte-flow__node[data-id="kb-b"]'))?.focus());
			await press(page, i % 2 ? 'Space' : 'Enter', 1, 600);
			if (i >= 2) await page.evaluate(() => window.__tp.test.v1.flowNodes.update((ns) => ns.map((n) => ({ ...n, selected: n.id === 'kb-b' }))));
			await nap(page, 500);
		}
		await page.waitForSelector('#flow-node-name', { state: 'visible', timeout: 10000 }).catch(async (e) => {
			console.log(`  [diag] flow-props: ${await page.evaluate(() => { const p = document.querySelector('#flow-props'); return p ? `shown=${p.getClientRects().length} tabs=${[...p.querySelectorAll('[id^="flow-tab-"]')].map((b) => b.id + ':' + b.className.includes('accent-fill')).join(',')} text=${p.textContent.trim().replace(/\s+/g, ' ').slice(0, 160)}` : 'none'; })}`);
			throw e;
		});
		const label = () => store(page, 's => ({ subscribe: (f) => s.flowNodes.subscribe((ns) => f(ns.find((n) => n.id === "kb-b")?.data?.label ?? null)) })');
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#flow-props button, #flow-props select, #flow-props input'))?.focus());
		await escField(page, '#flow-node-name', 'Node editor Name', { win: '#flow-props', read: label });
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#flow-node-name'))?.focus());
		await select();
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#flow-node-name'))?.focus());
		await noShortcuts(page, 'Node editor Name field', { field: true });
		await shoot(page, 'flow-node-name');
		await axe(page, '#flow-props', 'Node editor properties');
	});
	await closeAll(page);

	// ---------------------------------------------------------------- B. the HUD editor
	await section('B2 HUD editor: a text field', async () => {
		const ids = await page.evaluate(async () => {
			const s = window.__tp.test.v1;
			s.hudEditorClose.set(false);
			s.bottomDock.activateDock('hud');
			await new Promise((r) => setTimeout(r, 1500));
			const doc = s.hudDocs.hudDocOf('scene');
			const sid = doc.screens[0].id;
			const id = s.hudDocs.addHudElement('scene', sid, { kind: 'textfield', value: '', placeholder: 'name', y: 160 }).id;
			s.hudDocs.hudSelection.set({ [sid]: [id], scene: [id] });
			return { sid, id };
		});
		await nap(page, 900);
		// select it by keys if the store hook is not there: the artboard element is a focusable item
		const hasField = () => page.evaluate(() => !![...document.querySelectorAll('input.hud-input:not([readonly]), textarea.hud-input')].find((e) => e.getClientRects().length));
		if (!(await hasField()))
			await page.evaluate((id) => {
				document.querySelector(`[data-hud-item="${id}"]`)?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
				window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }));
			}, ids.id);
		await nap(page, 600);
		h.check(await hasField(), 'premise: the HUD editor shows the element’s text fields');
		const field = await page.evaluate(() => {
			const f = [...document.querySelectorAll('input.hud-input:not([readonly]), textarea.hud-input')].find((e) => e.getClientRects().length);
			if (!f) return '';
			f.setAttribute('data-kb-field', '');
			return '[data-kb-field]';
		});
		const win = await page.evaluate(() => {
			const w = document.querySelector('[data-kb-field]')?.closest('.tp-window, .tp-dock-panel, #hud-window');
			return w ? '#' + (w.id || (w.id = 'kbw-hud')) : '';
		});
		const read = () => page.evaluate((ids) => {
			const el = window.__tp.test.v1.hudDocs.hudDocOf('scene').screens.find((x) => x.id === ids.sid)?.elements?.find((e) => e.id === ids.id);
			return el ? JSON.stringify(el) : null;
		}, ids);
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('[data-kb-field]'))?.closest('.flex')?.querySelector('button, input, select')?.focus());
		await escField(page, field, 'HUD editor text field', { win, read });
		await axe(page, win, 'HUD editor');
	});
	await closeAll(page);

	// ---------------------------------------------------------------- B. the Shader editor's node name
	await section('B3 Shader editor: a node name', async () => {
		await page.evaluate(() => window.__tp.test.v1.shaderGraph.openShaderEditor());
		await page.waitForSelector('#shader-domain', { state: 'visible', timeout: 15000 });
		await nap(page, 1200);
		// a graph of the box's own with a Color node, the node selected (the tool's way)
		await select();
		const picked = await page.evaluate((u) => {
			window.__tp.test.v1.shaderGraph.setShaderGraphFor(u, {
				nodes: [
					{ id: 'surface', type: 'surface', position: { x: 300, y: 100 }, data: {} },
					{ id: 'kb-c', type: 'color', position: { x: 50, y: 100 }, data: { value: '#00ff00' }, selected: true }
				],
				edges: []
			});
			return 'kb-c';
		}, box);
		await nap(page, 900);
		if (!(await page.evaluate(() => !!document.querySelector('#shader-props-node input[type="text"]')))) {
			await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#shader-props button[aria-label="Selected node properties"]'))?.focus());
			await press(page, 'Enter', 1, 500);
		}
		if (!(await page.evaluate(() => !!document.querySelector('#shader-props-node input[type="text"]')))) {
			// select it as a keyboard user does: the node is a focusable item of the graph; Enter selects it
			await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('.svelte-flow__node[data-id="kb-c"]'))?.focus());
			await press(page, 'Enter', 1, 500);
		}
		await nap(page, 700);
		const has = await page.evaluate(() => !!document.querySelector('#shader-props-node input[type="text"]'));
		h.check(!!picked && has, `premise: a shader node is selected and its name field shows (${picked})`);
		if (!has) throw new Error('no shader node name field');
		await page.evaluate(() => document.querySelector('#shader-props-node input[type="text"]')?.setAttribute('data-kb-field', ''));
		const read = () => page.evaluate(([u, id]) => {
			let map = null;
			window.__tp.test.v1.shaderGraph.shaderGraphs.subscribe((m) => (map = m))();
			return map?.[u]?.nodes?.find((x) => x.id === id)?.data?.label ?? '';
		}, [box, picked]);
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#shader-props button, #shader-props input'))?.focus());
		await escField(page, '[data-kb-field]', 'Shader node name', { win: '#shader-props', read });
	});
	await closeAll(page);

	// ---------------------------------------------------------------- B. the Timeline
	await section('B4 Timeline: an event item’s name', async () => {
		const ids = await page.evaluate(() => {
			const q = window.__tp.test.v1.sequences;
			const seq = q.createSequence('Keys');
			const track = q.addTrack(seq, 'event');
			const item = q.addItem(seq, track, { t: 1, name: 'start' });
			q.activeSequence.set(seq);
			window.__tp.test.v1.timelineClose.set(false);
			q.sequenceSelection?.set?.([item]);
			return { seq, track, item };
		});
		await page.waitForSelector('#timeline-sequences', { timeout: 15000 });
		await nap(page, 900);
		if (!(await page.evaluate(() => !!document.querySelector('#timeline-item-event')))) await page.evaluate((id) => /** @type {HTMLElement} */ (document.querySelector(`.tl-item[data-item-id="${id}"]`))?.click(), ids.item);
		await page.waitForSelector('#timeline-item-event', { state: 'visible', timeout: 8000 });
		const read = () => page.evaluate((ids) => {
			let m;
			window.__tp.test.v1.sequences.sequences.subscribe((v) => (m = v))();
			return m?.[ids.seq]?.tracks?.[0]?.items?.[0]?.name ?? null;
		}, ids);
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#timeline-inspector button, #timeline-inspector input'))?.focus());
		await escField(page, '#timeline-item-event', 'Timeline event name', { win: '.tl-root', read });
		await axe(page, '.tl-root', 'Timeline');
	});
	await closeAll(page);

	// ---------------------------------------------------------------- B. Settings
	await section('B5 Settings: an AI provider field; the search keeps its Escape', async () => {
		await page.evaluate(() => {
			window.__tp.test.v1.settingsSection.set('ai');
			window.__tp.test.v1.settingsOpen.set(true);
		});
		await page.waitForSelector('#tools-add-chat', { state: 'visible', timeout: 15000 });
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#tools-add-chat'))?.focus());
		await press(page, 'Enter', 1, 800);
		await page.waitForSelector('#ai-form-label', { state: 'visible', timeout: 8000 });
		const open = () => store(page, 's => s.settingsOpen');
		const win = await page.evaluate(() => {
			const w = document.querySelector('#ai-form-label')?.closest('dialog, [role="dialog"], .settings-shell');
			return w ? '#' + (w.id || (w.id = 'kbw-settings')) : '';
		});
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#ai-form-preset'))?.focus());
		const n = await until(page, (a) => a.id === 'ai-form-label', { win, max: 10 });
		h.check(n > 0, `Settings: Tab reaches the provider Label (${n})`);
		const a = await active(page, '#ai-form-label', win);
		h.check(a.ring, 'Settings: the Label field wears the focus ring');
		const was = a.value;
		await press(page, 'End', 1, 50);
		await page.keyboard.type('kbq', { delay: 40 });
		await press(page, 'Escape', 1, 500);
		const now = await page.evaluate(() => /** @type {any} */ (document.querySelector('#ai-form-label'))?.value);
		h.check(now === was, `Settings: Escape in an edited Label puts it back ("${now}", was "${was}")`);
		h.check((await open()) === true && (await page.evaluate(() => !!document.querySelector('#ai-form-label'))), 'Settings: ...and Settings stays open with the form (it closed, form and all, before)');
		// the search: its own Escape (clear, and keep the keyboard there) is untouched
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#settings-search input, input#settings-search, .settings-search-head input'))?.focus());
		await page.keyboard.type('grid', { delay: 40 });
		await press(page, 'Escape', 1, 500);
		const s = await active(page);
		h.check(s.typing && s.value === '' && (await open()) === true, `Settings: Escape in the search still clears it and keeps the keyboard there (${s.tag}#${s.id} "${s.value}")`);
		await axe(page, win, 'Settings');
	});
	await closeAll(page);

	// ---------------------------------------------------------------- A + B. a character: Clip tools, Animation states
	await section('A9 + B6 Clip tools (root motion, speed) and Animation states (a state name)', async () => {
		const uuid = await page.evaluate(async () => {
			const s = window.__tp.test.v1;
			const knight = await (await fetch('/avatars/knight.glb')).arrayBuffer();
			const id = await s.fileHandler.importFile(new File([knight], 'knight.glb'), 'Knight');
			const clips = await (await fetch('/avatars/clips.glb')).arrayBuffer();
			const items = await s.explorer.importFiles([new File([clips], 'clips.glb')], null);
			for (const want of ['Idle', 'Walking_A', 'Running_A']) {
				const item = items.find((i) => i.name.endsWith(want + '.tpanim'));
				if (item) s.clipAssets.assignClipAsset(id, { hash: item.hash, name: want });
			}
			return id;
		});
		await h.eventually(() => page.evaluate((u) => window.__tp.test.v1.animatedImports.clipInfo(u)?.filter((c) => c.asset).length ?? 0, uuid), (n) => n === 3, 'premise: a character with three clips', 30000);
		await page.evaluate((u) => {
			const s = window.__tp.test.v1;
			s.objectActions.selectObject(u);
			s.animationClose.set(false);
			s.animatedImports.setAnimationState(u, { clip: 'Walking_A', playing: true });
		}, uuid);
		await page.waitForSelector('#clip-tools', { state: 'visible', timeout: 15000 });
		await nap(page, 900);
		const rowDump = () => page.evaluate(() => [...document.querySelectorAll('#clip-tools .tp-seg-btn')].map((b) => `${b.id}:${b.getAttribute('aria-pressed')}/${b.getAttribute('tabindex')}`).join(' '));
		console.log(`  [diag] clip row at open: ${await rowDump()}`);
		await nap(page, 1500);
		console.log(`  [diag] clip row 1.5 s later: ${await rowDump()}; refs ${await page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return JSON.stringify(window.__tp.test.v1.animatedImports.clipRefsOf(g?.getObjectByProperty('uuid', u))); }, uuid)}`);
		const win = await enter(page, '#clip-tools', 'Animation window');
		await segRow(page, '#clip-tools .tp-seg[aria-label="Root motion"]', 'Clip tools root motion', { win });
		const read = async () => {
			await nap(page, 300);
			return page.evaluate((u) => {
				let g;
				window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
				const root = g?.getObjectByProperty('uuid', u);
				return JSON.stringify((window.__tp.test.v1.animatedImports.clipRefsOf(root) ?? []).map((r) => r?.speed ?? null));
			}, uuid);
		};
		await escField(page, '#clip-ref-speed', 'Clip tools speed', { win, read, typed: '5' });
		await axe(page, win, 'Animation window');
		// Animation states
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#anim-states-open'))?.focus());
		const opener = await active(page);
		await press(page, 'Enter', 1, 900);
		await page.waitForSelector('#anim-states', { state: 'visible', timeout: 10000 }).catch(async (e) => {
			console.log(`  [diag] states opener ${JSON.stringify(opener)} -> ${JSON.stringify(await active(page))}; button now "${await page.evaluate(() => document.querySelector('#anim-states-open')?.textContent?.trim())}"; #anim-states ${await page.evaluate(() => { const w = document.querySelector('#anim-states'); return w ? JSON.stringify(w.getBoundingClientRect()) + ' ' + getComputedStyle(w).display : 'absent'; })}`);
			throw e;
		});
		const preset = async () => {
			await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#anim-states-preset'))?.focus());
			const at = await active(page);
			await press(page, 'Enter', 1, 900);
			return at;
		};
		const at = await preset();
		const rows = () => page.waitForSelector('#anim-states .as-name', { state: 'visible', timeout: 20000 });
		// the preset builds the graph from the bound clips (a lazy chunk); one more press if the first came too early
		await rows().catch(async () => {
			console.log(`  [diag] preset pressed on ${at.tag}#${at.id}; states window: ${await page.evaluate(() => document.querySelector('#anim-states')?.textContent?.trim().replace(/\s+/g, ' ').slice(0, 200))}`);
			await preset();
			await rows();
		});
		await page.evaluate(() => document.querySelector('#anim-states .as-name')?.setAttribute('data-kb-field', ''));
		const stateName = () => page.evaluate((u) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			const st = g?.getObjectByProperty('uuid', u)?.userData?.animGraph?.states;
			return JSON.stringify((Array.isArray(st) ? st : Object.values(st ?? {})).map((x) => x?.name ?? null));
		}, uuid);
		const read2 = async () => {
			await nap(page, 300);
			return stateName();
		};
		await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#anim-states-preset'))?.focus());
		await escField(page, '[data-kb-field]', 'Animation states name', { win: '#anim-states', read: read2 });
		await axe(page, '#anim-states', 'Animation states');
	}, async () => {
		await lateScan(page, '#clip-tools', 'Animation window')();
		await lateScan(page, '#anim-states', 'Animation states', () => /** @type {HTMLElement} */ (document.querySelector('#anim-states-open'))?.click())();
	});
	await closeAll(page);

	// ---------------------------------------------------------------- D. the colour picker
	await section('D colour picker: the 2D area is one stop', async () => {
		await page.evaluate(() => {
			const s = window.__tp.test.v1;
			s.objectActions.applySelectionSet([], false);
			s.inspectorKind.set('scene');
			s.inspectorClose.set(false);
		});
		await page.waitForSelector('#inspector', { state: 'visible', timeout: 15000 });
		await nap(page, 1200);
		const picker = '#inspector .color-picker';
		await page.waitForSelector(picker, { state: 'attached', timeout: 10000 });
		await page.evaluate((p) => /** @type {HTMLElement} */ (document.querySelector('#inspector-search'))?.focus(), picker);
		const n = await until(page, (a) => a.role === 'slider' && /saturation/i.test(a.lbl), { max: 120 });
		h.check(n > 0, `colour picker: Tab reaches the colour area (${n})`);
		const vals = () => page.evaluate(() => {
			const a = /** @type {HTMLElement} */ (document.activeElement);
			const pk = a.closest('.picker');
			const v = pk?.querySelector('.v [role="slider"]');
			return { s: a.getAttribute('aria-valuenow'), v: v?.getAttribute('aria-valuenow'), vTab: v?.getAttribute('tabindex'), hint: a.getAttribute('aria-description') ?? '' };
		});
		const v0 = await vals();
		await shoot(page, 'colour-area');
		h.check(v0.vTab === '-1', `colour picker: the brightness slider is not a stop of its own (tabindex ${v0.vTab})`);
		h.check(/brightness/i.test(v0.hint), `colour picker: the area says what its arrows do ("${v0.hint}")`);
		await press(page, 'ArrowUp', 3, 120);
		const v1 = await vals();
		h.check(Number(v1.v) > Number(v0.v) && v1.s === v0.s, `colour picker: Up raises the brightness, not the saturation (v ${v0.v} -> ${v1.v}, s ${v0.s} -> ${v1.s})`);
		await press(page, 'ArrowRight', 3, 120);
		const v2 = await vals();
		h.check(Number(v2.s) > Number(v1.s) && v2.v === v1.v, `colour picker: Right raises the saturation (s ${v1.s} -> ${v2.s})`);
		await press(page, 'ArrowDown', 3, 120);
		await press(page, 'ArrowLeft', 3, 120);
		// the order after the area: top to bottom
		const tops = [];
		const top = () => page.evaluate(() => {
			const a = /** @type {HTMLElement} */ (document.activeElement);
			const box = (a.closest('.picker') ?? a).getBoundingClientRect();
			return { y: Math.round(box.top), lbl: a.getAttribute('aria-label') ?? a.tagName, inPicker: !!a.closest('.color-picker') };
		});
		tops.push(await top());
		for (let i = 0; i < 3; i++) {
			await press(page, 'Tab', 1, 120);
			tops.push(await top());
		}
		const inPick = tops.filter((t) => t.inPicker);
		const down = inPick.every((t, i) => i === 0 || t.y >= inPick[i - 1].y);
		h.check(inPick.length >= 3 && down, `colour picker: Tab goes area, hue, hex, top to bottom (${tops.map((t) => `${t.lbl}@${t.y}`).join(' > ')})`);
		h.check(!tops.some((t) => /brightness/i.test(t.lbl)), 'colour picker: Tab never stops on the brightness strip');
	});

	// ---------------------------------------------------------------- E. the Inspector's ui-chip rows
	await section('E the Inspector’s pill rows are named groups; a pill that is on says so', async () => {
		for (let k = 0; k < 3; k++) {
			await page.evaluate(() => document.querySelectorAll('#inspector button.sec-panel-head[aria-expanded="false"]').forEach((b) => /** @type {HTMLElement} */ (b).click()));
			await nap(page, 700);
		}
		const rows = await page.evaluate(() => {
			const out = [];
			const seen = new Set();
			for (const chip of document.querySelectorAll('#inspector .ui-chip[tabindex]')) {
				const row = chip.parentElement;
				if (!row || seen.has(row)) continue;
				seen.add(row);
				const chips = [...row.querySelectorAll(':scope > .ui-chip')];
				if (chips.length < 2) continue;
				const toggles = chips.some((c) => c.classList.contains('ins-chip-on')) || chips.some((c) => c.hasAttribute('aria-pressed'));
				const wrong = toggles ? chips.filter((c) => (c.getAttribute('aria-pressed') === 'true') !== c.classList.contains('ins-chip-on')).length : 0;
				out.push({ name: row.getAttribute('aria-label') ?? '', role: row.getAttribute('role') ?? '', n: chips.length, toggles, wrong, id: row.id || chips[0].textContent.trim().slice(0, 12) });
			}
			return out;
		});
		console.log('  rows: ' + rows.map((r) => `${r.id}[${r.role}:${r.name}]${r.toggles ? ' p' + r.wrong : ''}`).join(' | '));
		const unnamed = rows.filter((r) => r.role !== 'group' || !r.name);
		h.check(rows.length >= 8 && unnamed.length === 0, `E. every pill row in Configure Scene is a named group (${rows.length} rows; unnamed: ${unnamed.map((r) => r.id).join(', ') || 'none'})`);
		const off = rows.filter((r) => r.wrong > 0);
		h.check(off.length === 0, `E. a pill that is on says aria-pressed="true", and only that one (${off.map((r) => r.id).join(', ') || 'all agree'})`);
		await axe(page, '#inspector', 'Configure Scene');
	});

	// ---------------------------------------------------------------- F. nothing steals focus
	await section('F nothing steals focus: tools open the windows', async () => {
		await closeAll(page);
		await page.evaluate(() => window.__tp.test.v1.inspectorClose.set(true));
		await nap(page, 400);
		await notStolen(page, 'a tool opens the Shader editor', () => window.__tp.test.v1.shaderGraph.openShaderEditor(), '#shader-domain');
		await closeAll(page);
		await notStolen(page, 'a tool opens the Profiler', () => window.__tp.test.v1.profilerView.openProfiler(), '#profiler-mode-light');
		await closeAll(page);
		await notStolen(page, 'a tool opens the Explorer', () => window.__tp.test.v1.explorerClose.set(false), '#explorer-view-list');
		await closeAll(page);
		await notStolen(page, 'a tool opens the node editor', () => window.__tp.test.v1.flowGraphClose.set(false), null);
		await closeAll(page);
		await notStolen(page, 'a tool opens the Timeline', () => window.__tp.test.v1.timelineClose.set(false), '#timeline-sequences');
		await closeAll(page);
		await notStolen(page, 'a tool opens the HUD editor', () => window.__tp.test.v1.hudEditorClose.set(false), null);
		await closeAll(page);
	});

	h.check((h.pageErrors(A) || []).length === 0, `no page errors (${(h.pageErrors(A) || []).slice(-3).join(' | ')})`);
	await h.finish(browser);
});
