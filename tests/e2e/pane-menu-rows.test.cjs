// mac-pane-menu-rows (PaneHandle O2 card, found by mac-triage-repair-c in packs-explorer): A ROW'S OWN MENU WINS IN
// A PANE'S TOP BAND.
//
// An open pane's handle is not drawn, so its menu (Hide <pane> / Switch sidebar side / Lock sidebars) is a
// right-click or a long press on the pane's top 44 px. That listener is DIRECT on the pane, so it ran before Svelte 5's
// delegated row handlers, and its `defaultPrevented` guard never saw the row's preventDefault: a row's own menu inside
// the band was replaced by the pane menu. The fix decides from the event's TARGET PATH ($lib/ui/paneMenuTarget).
//
// For every pane whose top band can hold a row with a menu of its own (the Explorer folder tree, whose band is the
// pinned Mounts strip, on the LEFT and, after Switch sidebar side, on the RIGHT; the Timeline's sequence list; the
// Code workspace's project tree when it has a row in the band), a row in the band is right-clicked (a REAL mouse right-click) and long-pressed (real CDP touches
// plus the contextmenu Android fires at the finger), and must open the ROW's menu; the pane's own strip (a spot in the
// band that no row owns) still opens the PANE menu, both ways.
//
// Counterfactual: on v1.88.1 every row case shows the pane menu ("Lock sidebars" in it) and is red; the strip cases
// are green there too.
const h = require('./helpers.cjs');

const PANE_MARK = 'Lock sidebars'; // in the pane menu (PaneHandle and WindowShell's head menu both), in no row menu
const BAND = 44;

/** the open context menu's item labels ([] = none open) */
const menuItems = (P) =>
	P.evaluate(() =>
		[...document.querySelectorAll('[role=menu] [role=menuitem], [role=menu] [role=menuitemcheckbox]')].map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim())
	);
async function closeMenus(P) {
	for (let i = 0; i < 3 && (await menuItems(P)).length; i++) {
		await P.keyboard.press('Escape');
		await P.waitForTimeout(150);
	}
	// a menu opened by a long press can leave its full-screen backdrop up after Escape: a press on it dismisses it
	for (let i = 0; i < 3; i++) {
		const back = await P.evaluate(() => {
			const el = document.elementFromPoint(window.innerWidth / 2, window.innerHeight - 4);
			return !!el && el.matches('.fixed.inset-0') && !el.closest('[role=menu]');
		});
		if (!back) break;
		await P.mouse.click(Math.round(1440 / 2), 900 - 4);
		await P.waitForTimeout(200);
	}
}

/**
 * Bring `rowSel` (the first VISIBLE match) into its pane's top band (scrolling the pane's own scroller when it is
 * below) and return a point on it inside the band, plus the premise facts.
 */
const rowInBand = (P, rowSel, text = '') =>
	P.evaluate(
		({ rowSel, text, BAND }) => {
			const vis = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
			const row = [...document.querySelectorAll(rowSel)].find((el) => vis(el) && (el.textContent || '').includes(text));
			if (!row) return { err: 'no visible ' + rowSel };
			const pane = row.closest('[data-ph-pane]');
			if (!pane) return { err: 'row not inside a PaneHandle pane' };
			const top = () => pane.getBoundingClientRect().top;
			for (let s = row.parentElement; s && s !== pane.parentElement; s = s.parentElement) {
				const r0 = row.getBoundingClientRect();
				if (r0.top - top() <= BAND - r0.height / 2 - 2) break;
				if (s.scrollHeight > s.clientHeight + 1 && getComputedStyle(s).overflowY !== 'visible') s.scrollTop += r0.top - top() - 4;
			}
			const r = row.getBoundingClientRect();
			const y = Math.min(r.top + r.height / 2, top() + BAND - 6);
			const x = Math.min(r.left + 24, r.right - 4);
			const hit = document.elementFromPoint(x, y);
			return { x, y, dy: Math.round(y - top()), onRow: !!hit && row.contains(hit), hit: hit ? hit.tagName.toLowerCase() + '#' + hit.id + '.' + String(hit.className).split(' ').slice(0, 3).join('.') + ' "' + (hit.textContent || '').trim().slice(0, 20) + '"' : '-', paneKey: pane.dataset.phPane, label: (row.textContent || '').trim().slice(0, 30) };
		},
		{ rowSel, text, BAND }
	);

/** a spot in the band of `paneSel`'s pane that no element with its own menu covers: the pane's strip */
const stripPoint = (P, paneSel) =>
	P.evaluate(
		({ paneSel, BAND }) => {
			const pane = document.querySelector(paneSel)?.closest('[data-ph-pane]') ?? document.querySelector(paneSel);
			if (!pane) return { err: 'no pane ' + paneSel };
			const r = pane.getBoundingClientRect();
			// the test's own reading of "has a menu of its own": the element or an ancestor below the pane declares a
			// contextmenu handler in the source (the app marks none of them; this list is the suite's, by selector)
			const OWN = '[data-tree-key], [data-folder], [data-pack], [data-seq-row], #deleted-folder, [data-session-volume], [data-vol-folder], [data-mount], [role=tree]';
			for (let y = r.top + 4; y < r.top + BAND - 2; y += 6)
				for (let x = r.right - 6; x > r.left + 4; x -= 12) {
					const el = document.elementFromPoint(x, y);
					if (!el || !pane.contains(el) || el.closest('.tp-scroll-thumb, .ws-resize')) continue;
					if (el.closest(OWN) || el.closest('input, textarea, select, [contenteditable]')) continue;
					return { x, y, dy: Math.round(y - r.top), on: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '') };
				}
			return { err: 'no strip spot in the band' };
		},
		{ paneSel, BAND }
	);

/** right-click (mouse) or long press (touch + Android's contextmenu at the finger) at a point, then the menu */
async function press(P, cdp, how, pt) {
	await closeMenus(P);
	if (how === 'mouse') {
		await P.mouse.click(pt.x, pt.y, { button: 'right' });
	} else {
		const touch = (type) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: pt.x, y: pt.y, id: 1 }] });
		await touch('touchStart');
		await P.waitForTimeout(650);
		await P.evaluate(({ x, y }) => {
			const t = document.elementFromPoint(x, y);
			t?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0 }));
		}, pt);
		await P.waitForTimeout(200);
		await touch('touchEnd');
	}
	await P.waitForTimeout(300);
	return menuItems(P);
}

const isPaneMenu = (items) => items.some((s) => s.includes(PANE_MARK));

h.run(async () => {
	const browser = await h.launch();
	for (const how of ['mouse', 'touch']) {
		const A = await h.setupPage(browser, 'pm-' + how, {
			context: { viewport: { width: 1440, height: 900 }, ...(how === 'touch' ? { hasTouch: true } : {}) },
			storage: { toursSeen: '{"editor-touch":true,"editor":true}' }
		});
		const P = A.page;
		const cdp = await P.context().newCDPSession(P);
		await h.t(P).ready();

		/** one row case + its pane's strip case */
		async function rowCase(name, rowSel, want, text = '') {
			const pt = await rowInBand(P, rowSel, text);
			if (pt.err) return h.check(false, `${how} ${name}: ${pt.err}`);
			h.check(pt.dy >= 0 && pt.dy <= BAND && pt.onRow, `${how} ${name}: premise: the row "${pt.label}" is under the pointer inside the band (dy ${pt.dy}, on row ${pt.onRow}, hit ${pt.hit})`);
			const items = await press(P, cdp, how, pt);
			h.check(items.length > 0 && !isPaneMenu(items) && (!want || items.some((s) => want.test(s))), `${how} ${name}: the ROW's menu opens, not the pane menu [${items.join(' | ')}]`);
			await closeMenus(P);
		}
		async function stripCase(name, paneSel) {
			const pt = await stripPoint(P, paneSel);
			if (pt.err) return h.check(false, `${how} ${name}: ${pt.err}`);
			const items = await press(P, cdp, how, pt);
			h.check(isPaneMenu(items), `${how} ${name}: the pane's strip (${pt.on}, dy ${pt.dy}) still opens the PANE menu [${items.join(' | ')}]`);
			await closeMenus(P);
		}

		// ---------- the Explorer folder tree (WindowShell primary), left, then right ----------
		await P.evaluate(async () => {
			const T = window.__tp.test.v1;
			// a saved project MOUNTED: its row sits in the pinned Mounts strip at the top of the folder tree, which is
			// the band (the Library's own rows scroll under that strip and never reach it)
			await T.explorer.loadExplorer();
			for (const v of await new Promise((r) => T.mountedVolumes.mountedVolumes.subscribe((x) => r(x ?? []))())) await T.mountedVolumes.unmountVolume(v.id);
			T.explorer.createFolder('Band', null);
			await T.explorer.addItemFromBytes(new TextEncoder().encode('band ' + Math.random()).buffer, 'band.txt', null);
			const saved = await T.sessions.saveSessionWithLibrary('Depot');
			await T.mountedVolumes.mountVolume(saved.id);
			T.explorerClose.set(false);
		});
		await P.locator('#explorer-slot, .ws-root').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
		await P.waitForTimeout(800);
		// a touch device starts with the folder tree folded away: unfold it with its handle (drawn while it is hidden)
		if (!(await P.locator('#explorer-tree').first().isVisible().catch(() => false))) {
			await P.locator('.ws-root > [data-ws-primary-toggle]').first().click().catch(() => {});
			await P.waitForTimeout(500);
		}
		await P.locator('#explorer-tree').first().waitFor({ state: 'visible', timeout: 15000 }).catch(async (e) => {
			await P.screenshot({ path: `test-results/pane-menu-rows-${how}-noexplorer.png` }).catch(() => {});
			throw e;
		});
		await P.waitForTimeout(600);
		for (const side of ['left', 'right']) {
			if (side === 'right') {
				const pt = await stripPoint(P, '#explorer-tree');
				if (!pt.err) {
					await press(P, cdp, 'mouse', pt);
					const item = P.locator('[role=menu] [role=menuitem]', { hasText: /Switch sidebar side|Move .* to the right/ }).first();
					if (await item.count()) await item.click();
					await P.waitForTimeout(500);
				}
				const onRight = await P.evaluate(() => {
					const pane = document.querySelector('#explorer-tree')?.closest('[data-ph-pane]');
					const main = document.querySelector('[data-ws-main-body]');
					return !!pane && !!main && pane.getBoundingClientRect().left > main.getBoundingClientRect().left;
				});
				h.check(onRight, `${how}: premise: Switch sidebar side moved the folder tree to the right`);
			}
			await rowCase(`Explorer tree (${side}) mounted project row`, '#explorer-tree [data-mount]', /Unmount/, 'Depot');
			await stripCase(`Explorer tree (${side})`, '#explorer-tree');
		}
		// the Explorer's right sidebar: its header is the strip (WindowShell head, data-pane-strip)
		await h.openWsMode(P, '', 'props');
		await P.waitForTimeout(400);
		await stripCase('Explorer secondary header', '.ws-panel-secondary [data-ws-panel-head]');
		// put the tree back on the left for the next page's run (a LOCAL pref)
		{
			const pt = await stripPoint(P, '#explorer-tree');
			if (!pt.err) {
				await press(P, cdp, 'mouse', pt);
				const item = P.locator('[role=menu] [role=menuitem]', { hasText: /Switch sidebar side|to the left/ }).first();
				if (await item.count()) await item.click();
			}
		}
		await closeMenus(P);
		await P.evaluate(() => window.__tp.test.v1.explorerClose.set(true));
		await P.waitForTimeout(400);

		// ---------- the Timeline's sequence list (WindowShell primary) ----------
		await P.evaluate(async () => {
			const S = window.__tp.test.v1;
			let g;
			S.objectsGroup.subscribe((v) => (g = v))();
			const before = new Set(g.children.map((o) => o.uuid));
			S.commandsHandler.sceneCommand('/create box');
			await new Promise((r) => setTimeout(r, 500));
			const o = g.children.find((x) => !before.has(x.uuid));
			if (o) S.selectedObjects.set([o]);
		});
		await P.keyboard.press('Alt+T');
		await P.locator('.tl-root').first().waitFor({ state: 'visible', timeout: 10000 });
		if (!(await P.locator('#timeline-new').first().isVisible().catch(() => false))) {
			const tog = P.locator('.tl-root [data-ws-primary-toggle]').first();
			if (await tog.count()) await tog.click().catch(() => {});
			await P.waitForTimeout(400);
		}
		for (let i = 0; i < 2; i++) {
			await P.locator('#timeline-new').first().click();
			await P.waitForTimeout(250);
		}
		await P.keyboard.press('Escape'); // a new sequence may open its name for editing
		await rowCase('Timeline sequence row', '[data-seq-row]', null);
		await stripCase('Timeline sequences', '[data-seq-row]');
		await P.keyboard.press('Alt+T');
		await P.waitForTimeout(300);

		// ---------- the Code workspace's project tree (its left sidebar), when a row sits in the band ----------
		await P.evaluate(() => window.__tp.test.v1.codeWorkspaceClose?.set(false));
		await P.waitForTimeout(1200);
		const codeRow = await rowInBand(P, '#code-ws-project [data-tree-key]');
		if (!codeRow.err && codeRow.onRow && codeRow.dy <= BAND) await rowCase('Code project tree row', '#code-ws-project [data-tree-key]', null);
		else console.log(`  (${how}) Code project tree: no row in the band (${codeRow.err ?? 'dy ' + codeRow.dy}), not a case here`);
		await P.evaluate(() => window.__tp.test.v1.codeWorkspaceClose?.set(true));

		h.check(h.pageErrors(A).length === 0, `${how}: no page errors ${JSON.stringify(h.pageErrors(A)).slice(0, 200)}`);
	}
	await h.finish(browser);
});
