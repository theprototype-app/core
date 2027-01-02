// a11y-roles: the search menus are comboboxes over a listbox (Add search, Object search, Command
// palette) and the graph tree's rows are treeitems with level + selected. Counterfactual: on the
// tree before this lane every row was a bare button inside role=tree (axe aria-required-children).
// Run: APP_URL=https://localhost:<port>/ npm run e2e -- a11y-roles
const h = require('./helpers.cjs');
const { AxeBuilder } = require('@axe-core/playwright');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => {
		localStorage.setItem('flowDockHeight', '460');
		localStorage.setItem('graphTree:shader', 'true');
	});
	await h.freshReload(A);

	// ---- 1. Add search: combobox + listbox + options, the active one named by aria-activedescendant
	await page.evaluate(() => window.__tp.test.v1.enableShiftAdd.set(true));
	await page.keyboard.press('Shift+KeyA');
	await page.waitForSelector('#add-search-input', { timeout: 5000 });
	await page.keyboard.type('a');
	await page.waitForTimeout(300);
	const add = await page.evaluate(() => {
		const i = document.querySelector('#add-search-input');
		const list = document.querySelector('#add-search-list');
		const opts = [...document.querySelectorAll('#add-search-list [role=option]')];
		return {
			role: i?.getAttribute('role'),
			controls: i?.getAttribute('aria-controls'),
			listRole: list?.getAttribute('role'),
			n: opts.length,
			selected: opts.filter((o) => o.getAttribute('aria-selected') === 'true').length,
			active: i?.getAttribute('aria-activedescendant'),
			activeIsSelected: document.getElementById(i?.getAttribute('aria-activedescendant') ?? '')?.getAttribute('aria-selected')
		};
	});
	h.check(add.role === 'combobox' && add.controls === 'add-search-list' && add.listRole === 'listbox', `Add search is a combobox over a listbox (${JSON.stringify(add)})`);
	h.check(add.n > 0 && add.selected === 1 && add.activeIsSelected === 'true', 'exactly one option selected and aria-activedescendant names it');
	await page.keyboard.press('ArrowDown');
	const moved = await page.evaluate(() => document.querySelector('#add-search-input')?.getAttribute('aria-activedescendant'));
	h.check(moved === 'add-opt-1', `ArrowDown moves the active descendant (${moved})`);
	const axeAdd = await new AxeBuilder({ page }).include('#add-search-box').analyze();
	const bad = axeAdd.violations.filter((v) => ['serious', 'critical'].includes(v.impact));
	h.check(bad.length === 0, `axe: no serious/critical on the Add search (${bad.map((v) => v.id)})`);
	await page.keyboard.press('Escape');

	// ---- 2. Command palette
	await page.keyboard.press('Control+KeyK');
	await page.waitForSelector('#command-palette-input', { timeout: 5000 }).catch(() => {});
	const cp = await page.evaluate(() => {
		const i = document.querySelector('#command-palette-input');
		return { role: i?.getAttribute('role'), exp: i?.getAttribute('aria-expanded'), ctl: i?.getAttribute('aria-controls') };
	});
	h.check(cp.role === 'combobox' && cp.exp === 'true' && cp.ctl === 'command-palette-list', `Command palette input is a combobox (${JSON.stringify(cp)})`);
	await page.keyboard.press('Escape');

	// ---- 3. the shader tree: rows are treeitems
	await page.evaluate(async () => {
		const w = window.__tp.test.v1;
		w.commandsHandler.sceneCommand('/create box 1 1 1');
		await new Promise((r) => setTimeout(r, 500));
		await w.shaderGraph.openShaderEditor();
		await new Promise((r) => setTimeout(r, 1400));
	});
	const tree = await page.evaluate(() => {
		const body = document.querySelector('#graph-tree-shader .gt-body');
		if (!body) return { present: false };
		const rows = [...body.querySelectorAll('.gt-row')];
		return {
			present: true,
			role: body.getAttribute('role'),
			n: rows.length,
			allItems: rows.every((r) => r.getAttribute('role') === 'treeitem' && r.getAttribute('aria-level') && r.hasAttribute('aria-selected'))
		};
	});
	h.check(tree.present && tree.role === 'tree' && tree.n > 0 && tree.allItems, `every shader tree row is a treeitem with level + selected (${JSON.stringify(tree)})`);
	const axeTree = await new AxeBuilder({ page }).include('#graph-tree-shader').analyze();
	const badT = axeTree.violations.filter((v) => ['serious', 'critical'].includes(v.impact));
	h.check(badT.length === 0, `axe: no serious/critical on the shader tree (${badT.map((v) => v.id)})`);

	await h.finish(browser);
});
