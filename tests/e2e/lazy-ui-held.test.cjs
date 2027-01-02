// boot-diet-190-fix — THE THREE ON-DEMAND UI PIECES WHEN THEIR CHUNK IS HELD OR FAILS.
// boot-diet-190 made the confirm dialog, the command palette and the touch layout editor load on first use.
// C1 a confirm whose dialog chunk fails (after the retry): the asker gets false, nothing is done, the next ask loads.
// C2 Ctrl+K while the palette chunk is HELD: typed x / Delete reach no editor shortcut (the scene is unchanged),
//    Escape closes; a failed palette chunk closes the palette; after the hold the palette opens and takes focus.
// C3 the touch layout editor whose chunk fails: editing ends (no stuck mode).
// M  the Modules manager (on first open since boot-diet-190-fix): a failed chunk closes it; HELD, typed x / Delete
//    reach no editor shortcut and Escape closes; the first open after the hold shows the manager with its tabs.
// The hold is a raw CDP Fetch interception (the browser holds the request; no Playwright route handler sleeps,
// memory playwright-route-hold-stalls; a page fetch wrapper cannot see an import()).
// Counterfactual: on 8b10a22d5 (boot-diet-190 before this fix) C1a, C1b, C2a, C2b (the box is deleted), C2d, C3a are red.
// Run: APP_URL='https://theprototype.app:6167/' npm run e2e -- lazy-ui-held
const h = require('./helpers.cjs');

const CHUNK = {
	confirm: /\/ConfirmModal(\.svelte|-[\w-]+\.js)/,
	palette: /\/CommandPalette(\.svelte|-[\w-]+\.js)/,
	touch: /\/TouchLayoutEditor(\.svelte|-[\w-]+\.js)/,
	modules: /\/ModulesManager(\.svelte|-[\w-]+\.js)/
};

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { storage: { debugLazyPanels: 'cold' } });
	const page = A.page;
	const v = (name) => page.evaluate((n) => new Promise((r) => window.__tp.test.v1[n].subscribe(r)()), name);

	/** @type {Record<string, 'hold'|'fail'|undefined>} */
	const mode = {};
	/** @type {{id: string, key: string}[]} */
	const held = [];
	const seen = { confirm: 0, palette: 0, touch: 0, modules: 0 };
	const cdp = await page.context().newCDPSession(page);
	cdp.on('Fetch.requestPaused', (ev) => {
		const key = Object.keys(CHUNK).find((k) => CHUNK[k].test(new URL(ev.request.url).pathname));
		if (key) seen[key]++;
		const m = key && mode[key];
		if (m === 'fail') return void cdp.send('Fetch.failRequest', { requestId: ev.requestId, errorReason: 'Failed' }).catch(() => {});
		if (m === 'hold') return void held.push({ id: ev.requestId, key });
		cdp.send('Fetch.continueRequest', { requestId: ev.requestId }).catch(() => {});
	});
	await cdp.send('Fetch.enable', { patterns: ['ConfirmModal', 'CommandPalette', 'TouchLayoutEditor', 'ModulesManager'].map((n) => ({ urlPattern: `*${n}*` })) });
	const release = async (key) => {
		mode[key] = undefined;
		for (const r of held.splice(0).filter((x) => x.key === key)) await cdp.send('Fetch.continueRequest', { requestId: r.id }).catch(() => {});
	};

	// ---- C1 the confirm dialog ---------------------------------------------------------------------------
	mode.confirm = 'fail';
	const answer = await page.evaluate(() =>
		Promise.race([
			window.__tp.test.v1.confirmDialog.showConfirm({ title: 'C1', message: 'held' }),
			new Promise((r) => setTimeout(() => r('still waiting'), 8000))
		])
	);
	h.check(seen.confirm > 0, `C1 premise: the question fetched the dialog chunk (${seen.confirm} requests, failed)`);
	h.check(answer === false, `C1a the chunk failed after the retry: the asker gets false, nothing done (${JSON.stringify(answer)})`);
	h.check((await page.evaluate(() => { let d; window.__tp.test.v1.confirmDialog.confirmDialog.subscribe((x) => (d = x))(); return d; })) == null, 'C1a ...and no question is left pending');
	mode.confirm = undefined;
	const second = page.evaluate(() => window.__tp.test.v1.confirmDialog.showConfirm({ title: 'C1 again', message: 'next ask' }));
	await h.eventually(() => page.evaluate(() => !!document.querySelector('#confirm-dialog-ok')), (x) => x, 'C1b the next question loads the dialog and shows it', 15000);
	await page.evaluate(() => window.__tp.test.v1.confirmDialog.resolveConfirm(false));
	h.check((await second) === false, 'C1b ...and its answer reaches the asker');

	// ---- C2 the command palette --------------------------------------------------------------------------
	const box = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		let grp;
		s.objectsGroup.subscribe((g) => (grp = g))();
		const b = grp.children[grp.children.length - 1];
		s.objectActions.selectObject(b.uuid);
		return b.uuid;
	});
	const scene = () =>
		page.evaluate((u) => {
			let grp;
			window.__tp.test.v1.objectsGroup.subscribe((g) => (grp = g))();
			return { n: grp.children.length, box: grp.children.some((c) => c.uuid === u) };
		}, box);
	const blur = () => page.evaluate(() => /** @type {any} */ (document.activeElement)?.blur?.());
	const before = await scene();
	h.check(before.box, `C2 premise: a selected box in the scene (${before.n} objects)`);

	mode.palette = 'fail';
	await blur();
	await page.keyboard.press('ControlOrMeta+K');
	await h.eventually(() => v('commandPaletteOpen'), (x) => x === false, 'C2a a palette chunk that fails (after the retry) closes the palette', 10000);
	h.check(seen.palette > 0, `C2a premise: Ctrl+K fetched the palette chunk (${seen.palette} requests)`);

	mode.palette = 'hold';
	const heldBefore = seen.palette;
	await blur();
	await page.keyboard.press('ControlOrMeta+K');
	await h.eventually(() => held.some((x) => x.key === 'palette'), (x) => x, 'C2 premise: the next Ctrl+K fetches the chunk again and it is held', 10000);
	h.check((await v('commandPaletteOpen')) === true && !(await page.evaluate(() => !!document.querySelector('#command-palette'))), 'C2 premise: open, not mounted');
	await page.keyboard.press('x');
	await page.keyboard.press('Delete');
	await page.waitForTimeout(600);
	const after = await scene();
	h.check(after.box && after.n === before.n, `C2b Ctrl+K then x / Delete while the chunk is held change nothing in the scene (${before.n} -> ${after.n}, box ${after.box})`);
	await page.keyboard.press('Escape');
	await h.eventually(() => v('commandPaletteOpen'), (x) => x === false, 'C2c Escape closes the palette that is still loading', 5000);
	await release('palette');
	await page.waitForTimeout(400);
	await blur();
	await page.keyboard.press('ControlOrMeta+K');
	await h.eventually(() => page.evaluate(() => document.activeElement?.id === 'command-palette-input'), (x) => x, 'C2d after the hold the next Ctrl+K opens the palette with its field focused', 10000);
	h.check(seen.palette > heldBefore, 'C2d premise: the chunk was fetched after the failure');
	await page.keyboard.press('Escape');
	await h.eventually(() => v('commandPaletteOpen'), (x) => x === false, 'C2d Escape closes the mounted palette', 5000);

	// ---- C3 the touch layout editor ----------------------------------------------------------------------
	mode.touch = 'fail';
	await page.evaluate(() => window.__tp.test.v1.touchActions.openTouchLayoutEditor());
	await h.eventually(() => page.evaluate(() => window.__tp.test.v1.touchActions.touchLayoutEditorOpen && new Promise((r) => window.__tp.test.v1.touchActions.touchLayoutEditorOpen.subscribe(r)())), (x) => x === false, 'C3a a layout editor chunk that fails ends editing (no stuck mode)', 10000);
	h.check(seen.touch > 0, `C3a premise: opening fetched the editor chunk (${seen.touch} requests)`);
	mode.touch = undefined;
	await page.evaluate(() => window.__tp.test.v1.touchActions.openTouchLayoutEditor());
	await h.eventually(() => page.evaluate(() => !!document.querySelector('#touch-layout-editor')), (x) => x, 'C3b the next open loads the editor and shows it', 15000);
	await page.evaluate(() => window.__tp.test.v1.touchActions.closeTouchLayoutEditor());

	// ---- M the modules manager -----------------------------------------------------------------------------
	const tabs = () =>
		page.evaluate(() => (document.querySelector('#install-module-zip') ? 1 : 0) + ([...document.querySelectorAll('dialog')].some((d) => d.open && /Modules/.test(d.textContent || '')) ? 1 : 0));
	await page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), box);
	const mBefore = await scene();
	mode.modules = 'fail';
	await page.evaluate(() => window.__tp.test.v1.modulesOpen.set(true));
	await h.eventually(() => v('modulesOpen'), (x) => x === false, 'M2 a manager chunk that fails (after the retry) closes it', 10000);
	h.check(seen.modules > 0, `M2 premise: opening fetched the manager chunk (${seen.modules} requests)`);
	mode.modules = 'hold';
	await page.evaluate(() => window.__tp.test.v1.modulesOpen.set(true));
	await h.eventually(() => held.some((x) => x.key === 'modules'), (x) => x, 'M3 premise: the next open fetches it again and it is held', 10000);
	await blur();
	await page.keyboard.press('x');
	await page.keyboard.press('Delete');
	await page.waitForTimeout(600);
	const mAfter = await scene();
	h.check(mAfter.box && mAfter.n === mBefore.n, `M3 x / Delete while the manager is held change nothing in the scene (${mBefore.n} -> ${mAfter.n}, box ${mAfter.box})`);
	await page.keyboard.press('Escape');
	await h.eventually(() => v('modulesOpen'), (x) => x === false, 'M3 Escape closes the manager that is still loading', 5000);
	await release('modules');
	await page.waitForTimeout(400);
	h.check((await tabs()) === 0, 'M3 closed before its chunk landed: the manager does not show by itself');
	await page.evaluate(() => window.__tp.test.v1.modulesOpen.set(true));
	await h.eventually(tabs, (n) => n >= 2, 'M1 the first open after the hold shows the manager (mounted, its dialog on screen)', 15000);
	await page.keyboard.press('Escape');
	await h.eventually(() => v('modulesOpen'), (x) => x === false, 'M1 Escape closes the mounted manager', 5000);

	await cdp.send('Fetch.disable').catch(() => {});
	await h.finish(browser);
});
