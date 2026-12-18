// keyboard-nav: the command palette's four modes and what each pick does: '>' commands (typed in
// on open), nothing = objects then files, '@' objects, '#' files; Tab cycles them and the status
// line says which. An object row glows without selecting; Enter / Shift+Enter / Ctrl+Enter select
// + frame / frame / go to the Inspector. A file row shows in the Explorer (Enter) or opens
// (Ctrl+Enter; a scene over unsaved work asks first). Then the tool rows as one Tab stop, and F6.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	const st = (name) => page.evaluate((n) => new Promise((r) => window.__tp.test.v1[n].subscribe(r)()), name);
	const isOpen = () => page.evaluate(() => !!document.querySelector('#command-palette'));
	const value = () => page.evaluate(() => document.querySelector('#command-palette-input')?.value ?? null);
	const status = () => page.evaluate(() => document.querySelector('#command-palette [role="status"]')?.textContent ?? null);
	const kinds = () => page.evaluate(() => [...new Set([...document.querySelectorAll('#command-palette .cp-item')].map((b) => b.dataset.kind))]);
	const pressed = () => page.evaluate(() => document.querySelector('#command-palette .cp-mode[aria-pressed="true"]')?.dataset.mode ?? null);
	const open = async () => {
		await page.evaluate(() => document.activeElement?.blur?.());
		await page.keyboard.press('ControlOrMeta+K');
		await h.eventually(() => page.evaluate(() => document.activeElement?.id), (v) => v === 'command-palette-input', 'the palette opens with its field focused', 15000);
	};

	for (const cmd of ['/create Box 1 1 1', '/create Sphere 1 1 1']) await page.evaluate((c) => window.__tp.test.v1.commandsHandler.sceneCommand(c), cmd);
	await h.eventually(() => page.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g.children.length))())), (n) => n >= 2, 'two objects in the scene');
	// two scenes in the library; the second one saved is the open one
	const saved = await page.evaluate(async () => {
		const s = window.__tp.test.v1;
		const a = await s.levels.saveSceneAsLevel('Palette Alpha', null);
		s.commandsHandler.sceneCommand('/create Torus 1 1 1'); // the two files must differ
		await new Promise((r) => setTimeout(r, 500));
		const b = await s.levels.saveSceneAsLevel('Palette Beta', null);
		return !!a && !!b;
	});
	h.check(saved, 'two scene files saved to the Explorer');
	const box = await page.evaluate(() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g.children.find((c) => /box/i.test(c.name))?.uuid))()));
	await page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));

	// ---- modes ----
	await open();
	h.check((await value()) === '>' && (await pressed()) === 'commands', "opens on '>' in Commands mode", await value());
	h.check((await status()) === '', 'opening says nothing in the status line');
	await page.keyboard.type('@');
	h.check((await value()) === '@', "'@' typed on open replaces the '>'", await value());
	await page.fill('#command-palette-input', '>');
	await page.keyboard.press('Backspace');
	await h.eventually(status, (v) => v === 'All mode', "Backspace over '>' says All mode");
	const all = await kinds();
	h.check(all.join() === 'object,file', 'All lists objects first, then files, no commands', all);
	h.check(
		await page.evaluate(() => [...document.querySelectorAll('#command-palette [role="group"]')].map((g) => g.getAttribute('aria-label')).join() === 'Objects,Files'),
		'the two groups are named'
	);
	await page.keyboard.press('Tab');
	await h.eventually(status, (v) => v === 'Objects mode', 'Tab moves All to Objects');
	h.check((await value()) === '@' && (await kinds()).join() === 'object', "Objects mode is '@' and lists objects only", await kinds());
	await page.keyboard.press('Tab');
	h.check((await value()) === '#' && (await kinds()).join() === 'file', "Files mode is '#' and lists files only", await kinds());
	await page.keyboard.press('Tab');
	h.check((await value()) === '>' && (await pressed()) === 'commands', 'Tab wraps back to Commands');
	await page.keyboard.press('Shift+Tab');
	h.check((await pressed()) === 'files', 'Shift+Tab steps back');

	// ---- an object: glow, Enter, Shift+Enter, Ctrl+Enter ----
	await page.fill('#command-palette-input', '@box');
	await h.eventually(() => st('paletteGlow'), (v) => v === box, 'the highlighted object row is the glow target');
	await h.eventually(() => page.evaluate(() => window.__outlineDebug?.().selected ?? -1), (n) => n > 0, 'the 3D view outlines it');
	h.check((await st('selectedObjects')).length === 0, 'the glow selects nothing');
	await page.keyboard.press('Escape');
	await h.eventually(() => st('paletteGlow'), (v) => v === null, 'closing puts the glow out');
	await h.eventually(() => page.evaluate(() => window.__outlineDebug?.().selected ?? -1), (n) => n === 0, 'and the outline with it');

	await open();
	await page.fill('#command-palette-input', '@box');
	await page.keyboard.press('Shift+Enter');
	await h.eventually(isOpen, (v) => !v, 'Shift+Enter closes');
	h.check((await st('selectedObjects')).length === 0, 'Shift+Enter only frames');

	await open();
	await page.fill('#command-palette-input', '@box');
	await page.keyboard.press('Enter');
	await h.eventually(() => st('selectedObjects'), (v) => v.length === 1 && v[0] === box, 'Enter selects the object');
	await h.eventually(() => page.evaluate(() => document.activeElement?.id), (v) => v === 'viewport', 'and the 3D view has the keyboard');

	await open();
	await page.fill('#command-palette-input', '@box');
	await page.keyboard.press('ControlOrMeta+Enter');
	await h.eventually(() => page.evaluate(() => !!document.activeElement?.closest?.('#inspector')), (v) => v, 'Ctrl+Enter puts focus in the Inspector', 15000);

	// ---- Esc gives focus back ----
	await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('#controls-pill [tabindex="0"]'))?.focus());
	await page.keyboard.press('ControlOrMeta+K');
	await h.eventually(isOpen, (v) => v, 'open from a toolbar cell');
	await page.keyboard.press('Escape');
	await h.eventually(() => page.evaluate(() => !!document.activeElement?.closest?.('#controls-pill')), (v) => v, 'Esc returns focus to where it was');

	// ---- files ----
	await page.evaluate(() => window.__tp.test.v1.explorerClose.set(true));
	await open();
	await page.fill('#command-palette-input', '#alpha');
	await page.keyboard.press('Enter');
	await h.eventually(() => st('explorerClose'), (v) => v === false, 'Enter opens the Explorer');
	await h.eventually(
		() => page.evaluate(() => document.querySelector('[data-card-id].border-accent')?.textContent ?? ''),
		(v) => /Palette Alpha/.test(v),
		'and highlights the file',
		15000
	);

	await page.evaluate((c) => window.__tp.test.v1.commandsHandler.sceneCommand(c), '/create Cone 1 1 1');
	await open();
	await page.fill('#command-palette-input', '#alpha');
	await page.keyboard.press('ControlOrMeta+Enter');
	await h.eventually(
		() => page.evaluate(() => document.body.textContent.includes('has unsaved changes, and opening a scene replaces what is on screen.')),
		(v) => v,
		'Ctrl+Enter on a scene over unsaved work asks first',
		15000
	);
	await page.keyboard.press('Escape');

	// ---- a tool row is one Tab stop, and F6 reaches it ----
	await page.evaluate(() => window.__tp.test.v1.commandsHandler.sceneCommand('/create Box 1 1 1'));
	await page.evaluate(async () => {
		const s = window.__tp.test.v1;
		let g;
		s.objectsGroup.subscribe((v) => (g = v))();
		const last = g.children[g.children.length - 1];
		s.objectActions.selectObject(last.uuid);
		s.faceEdit.enterFaceEdit(last.uuid);
	});
	await h.eventually(() => page.evaluate(() => document.querySelectorAll('.toolbox .tbx-cmd, .toolbox .tbx-btn').length), (n) => n > 3, 'the mesh toolbox is up', 20000);
	const stops = () => page.evaluate(() => [...document.querySelectorAll('.toolbox .toolbox-body .tbx-btn, .toolbox .toolbox-body .tbx-cmd')].filter((b) => !b.disabled && b.getClientRects().length && b.getAttribute('tabindex') !== '-1').length);
	await h.eventually(stops, (n) => n === 1, 'the tool buttons hold exactly one Tab stop');
	// counterfactual: two stops is what the same count catches
	await page.evaluate(() => document.querySelector('.toolbox .toolbox-body [tabindex="-1"]:not([disabled])')?.setAttribute('tabindex', '0'));
	h.check((await stops()) === 2, '(counterfactual) a second stop is caught');
	await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement)?.blur?.());
	let reached = false;
	for (let i = 0; i < 16 && !reached; i++) {
		await page.keyboard.press('F6');
		reached = await page.evaluate(() => !!document.activeElement?.closest?.('.toolbox'));
	}
	h.check(reached, 'F6 reaches the toolbox');
	h.check(await page.evaluate(() => !!document.activeElement?.matches?.('.tbx-btn, .tbx-cmd')), 'and lands on a tool');

	h.check(h.pageErrors(A).length === 0, 'no page errors', h.pageErrors(A));
	await h.finish(browser);
});
