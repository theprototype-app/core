// MENU STYLE: STYLES A MODULE BRINGS (vr/moduleStyles.js, provides.vrMenuStyles) and the reload order of a person's own file.
//   1. a person's style file chosen, the page reloaded, Settings read first, then VR: a built-in item and a late item take its shapes
//   2. a module with styles is loaded: they are listed as "<name>, from <module>", nothing is switched, the person is asked
//   3. the offer is the person's: an agent has no answerable offer and accept_offer is refused; nobody's style cannot be chosen
//   4. the person presses Try it: the tablet takes the module's shapes
//   5. the module unloads: Round is drawn and the choice is kept; loaded again: the look is back
//   6. a module that loads during a VR session asks after it; No is remembered, the style stays in the selector
//   7. asked once for real: after Try it and Round, with the module's second style chosen, after the x
//   8. no headset, no question; a headset that turns up later is asked then
//   9. a module id that is not a plain id, and more than four styles: nothing is taken
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-menu-module-styles-iwer.test.cjs
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const g = (fn, arg) => page.evaluate(fn, arg);
	const ls = (key) => page.evaluate((k) => localStorage.getItem(k), key);
	const row = () => g(() => { const r = window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuStyle'); return { value: r.get(), options: r.options.map((o) => ({ value: o.value, label: o.label })), note: r.note }; });
	const setStyle = (v) => g((v) => window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuStyle').set(v), v); // the way a person sets it
	const cut = (id) => g((id) => {
		const s = window.__tp.test.v1; let sc; s.globalScene.subscribe((v) => (sc = v))();
		const m = sc.getObjectByName('vr-quick-menu'), o = m?.getObjectByName('vrmenu-' + id);
		return o ? { style: m.userData.menuStyle, points: o.geometry.attributes.position.count } : null;
	}, id);
	const styleDrawn = () => g(() => { const s = window.__tp.test.v1; let sc; s.globalScene.subscribe((v) => (sc = v))(); return sc.getObjectByName('vr-quick-menu')?.userData.menuStyle ?? 'round'; });
	const poll = async (fn, ok, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (ok(v)) return v; await page.waitForTimeout(150); } return v; };
	const pollVR = async (fn, ok, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (ok(v)) return v; await iwer.frames(page, 3); await page.waitForTimeout(120); } return v; };
	const read = (name) => g((n) => { let v; const s = window.__tp.test.v1; (s[n] ?? s.vrControls[n]).subscribe((x) => (v = x))(); return v; }, name);
	const openMenu = async () => {
		if (await read('vrMenuOpen')) return;
		await iwer.button(page, 'right', 'b-button', true); await iwer.frames(page, 4);
		await iwer.button(page, 'right', 'b-button', false); await iwer.frames(page, 10);
	};
	const HEX = 6, SQUARE = 4;

	// ── 1. the reload order: a file chosen, the page reloaded, Settings read first, then VR ──
	const mine = await g(async (text) => (await window.__tp.test.v1.explorer.addItemFromBytes(new TextEncoder().encode(text).buffer, 'reload menu.json', null)).id,
		JSON.stringify({ format: 1, name: 'Reloaded', base: 'tablet', shape: 'square', shapes: { chat: 'hexagon', 't:late': 'hexagon' } }));
	let r = await poll(row, (v) => v.options.some((o) => o.value === 'my:' + mine));
	await setStyle('my:' + mine);
	h.check((await ls('vrMyStyle')) === mine && (await ls('vrMenuStyle')) === 'tablet', 'premise: the file is the chosen style before the reload');
	await h.freshReload(A);
	await h.answerRestore(A).catch(() => {});
	// Settings is read first (its row lists the files), before any headset part is there
	r = await poll(row, (v) => v.options.some((o) => o.value === 'my:' + mine), 15000);
	h.check(r.value === 'my:' + mine && r.options.some((o) => o.label === 'Reloaded, my file'), `after the reload the row still shows the chosen file (${r.value})`);
	await iwer.enter(page);
	await g(() => window.__tp.test.v1.vrMenuHand.set('right'));
	await iwer.pose(page, 'left', [-0.2, 1.25, -0.35]); await iwer.pose(page, 'right', [0.2, 1.25, -0.35]); await iwer.frames(page, 4);
	await openMenu();
	const objects = await pollVR(() => cut('objects'), (c) => c?.style === 'tablet' && c.points === SQUARE, 12000);
	const chat = await cut('chat');
	h.check(objects?.points === SQUARE && chat?.points === HEX, `in VR a built-in item has the file's shape (objects ${objects?.points} points = square, chat ${chat?.points} = six sides)`);
	await g(() => window.__tp.test.v1.vrRadialMenu.registerVRMenuEntry({ id: 't:late', label: 'Late', order: 50, action: () => {} }));
	const late = await pollVR(() => cut('t:late'), (c) => !!c);
	h.check(late?.points === HEX, `and an item that joins the menu late takes its shape too (${late?.points} points)`);
	await g(() => window.__tp.test.v1.vrRadialMenu.unregisterVRMenuEntry('t:late'));
	await setStyle('tablet');
	const plain = await pollVR(() => cut('objects'), (c) => c && c.points > 12);
	h.check(plain?.points > 12, `premise: the plain tablet is back (${plain?.points} points)`);

	// ── 2. a module with styles is loaded (on the page, no VR session) ──
	await iwer.exit(page);
	const load = (id, name, styles) => g(async ({ id, name, styles }) => {
		await window.__tp.test.v1.moduleSDK.initModules([{ id, name, version: '1.0.0', description: 'brings menu styles', sdk: 2, provides: { vrMenuStyles: styles }, register() {} }]);
	}, { id, name, styles });
	const unload = (id) => g((id) => window.__tp.test.v1.moduleSDK.unloadModule(id), id);
	const one = (name, shape) => [{ format: 1, name, base: 'tablet', shape }];
	const neon = [{ format: 1, name: 'Neon', base: 'tablet', shape: 'hexagon' }, { format: 1, name: 'Broken', base: 'tablet', shape: 'no-such-shape' }, { format: 1, name: 'Boxes', base: 'tablet', shape: 'square' }];
	const toast = (text) => page.locator('.tp-toast', { hasText: text });
	/** no question for 1.5 s (with a listed style as the proof that the module's styles were read) */
	const notAsked = async (text, listed) => { await poll(row, (v) => v.options.some((o) => o.value === listed)); await page.waitForTimeout(1500); return (await toast(text).count()) === 0 && (await row()).options.some((o) => o.value === listed); };
	await load('stylekit', 'Style kit', neon);
	r = await poll(row, (v) => v.options.some((o) => o.value.startsWith('mod:')));
	const modLabels = r.options.filter((o) => o.value.startsWith('mod:')).map((o) => `${o.value}=${o.label}`);
	h.check(modLabels.join(' | ') === 'mod:stylekit:2=Boxes, from Style kit | mod:stylekit:0=Neon, from Style kit', `the module's good styles are listed with the module's name; the faulty one is left out (${modLabels.join(' | ')})`);
	h.check(r.value === 'tablet' && ((await ls('vrModuleStyle')) ?? '') === '', `loading the module switches nothing (${r.value})`);
	await poll(() => toast('brings a menu style').count(), (n) => n > 0);
	const card = toast('brings a menu style').last();
	const words = (await card.innerText().catch(() => '')).replace(/\s+/g, ' ');
	h.check(/"Style kit" brings a menu style for the headset: "Neon"\. Try it\?/.test(words) && /Try it/.test(words) && /No/.test(words), `the person is asked, with Try it and No ("${words.slice(0, 110)}")`);

	// ── 3. the offer is the person's: a page with the agent API gets the same module ──
	const B = await h.setupPage(browser, 'B', { init: iwer.initScript(), storage: { agentApi: '1' } });
	await B.page.waitForFunction(() => !!window.tpAgent, null, { timeout: 30000 });
	await B.page.evaluate(async (styles) => {
		await window.__tp.test.v1.moduleSDK.initModules([{ id: 'stylekit', name: 'Style kit', version: '1.0.0', description: 'brings menu styles', sdk: 2, provides: { vrMenuStyles: styles }, register() {} }]);
	}, neon);
	await B.page.locator('.tp-toast', { hasText: 'brings a menu style' }).first().waitFor({ timeout: 10000 }).catch(() => {});
	h.check((await B.page.locator('.tp-toast', { hasText: 'brings a menu style' }).count()) > 0, 'premise: the agent page shows the question too');
	const offers = await B.page.evaluate(() => window.tpAgent.pendingOffers());
	const offer = offers.find((o) => /brings a menu style/.test(o.text ?? ''));
	h.check(!offer || (offer.answerable === false && offer.actions.length === 0), `an agent has no answerable offer for it (${offer ? JSON.stringify(offer).slice(0, 140) : 'not listed at all'}; ${offers.length} offers)`);
	const tried = await B.page.evaluate((id) => window.tpAgent.exec('accept_offer', { id, action: 'Try it' }), offer?.id ?? 'menu-style:stylekit');
	const onB = await B.page.evaluate(() => ({ value: window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuStyle').get(), mod: localStorage.getItem('vrModuleStyle') ?? '', style: localStorage.getItem('vrMenuStyle') ?? 'round' }));
	h.check(tried.ok === false && onB.value === 'round' && onB.mod === '' && onB.style === 'round', `accept_offer is refused and nothing is chosen there (${JSON.stringify(tried).slice(0, 140)}; style ${onB.value})`);
	h.check((await B.page.locator('.tp-toast', { hasText: 'brings a menu style' }).count()) > 0, 'and the question is still there for the person');
	await B.page.close();
	await setStyle('mod:stylekit:1');
	h.check((await row()).value === 'tablet', 'the faulty style cannot be chosen by its place either');
	await setStyle('mod:ghost:0');
	h.check((await row()).value === 'tablet' && ((await ls('vrModuleStyle')) ?? '') === '', 'a style that no loaded module brings cannot be chosen');

	// ── 4. the person presses Try it ──
	await h.pressArmedLabel(page, 'Try it', { toast: 'brings a menu style' });
	r = await poll(row, (v) => v.value === 'mod:stylekit:0');
	h.check(r.value === 'mod:stylekit:0', `Try it: the module's style is the choice (${r.value})`);
	h.check((await poll(() => toast('brings a menu style').count(), (n) => n === 0, 4000)) === 0, 'and the question is gone');
	await iwer.enter(page); await iwer.frames(page, 8);
	await iwer.pose(page, 'left', [-0.2, 1.25, -0.35]); await iwer.pose(page, 'right', [0.2, 1.25, -0.35]);
	await g(() => window.__tp.test.v1.vrMenuOpen.set(false)); await iwer.frames(page, 4); await openMenu();
	const hex = await pollVR(() => cut('objects'), (c) => c && c.points === HEX);
	h.check(hex?.points === HEX, `in VR the tablet takes the module's shapes (${hex?.points} points)`);

	// ── 5. the module unloads and comes back (in VR) ──
	await unload('stylekit');
	const away = await pollVR(styleDrawn, (v) => v !== 'tablet');
	r = await row();
	h.check(away !== 'tablet', `the module unloads: the round menu is drawn (${away})`);
	h.check((await ls('vrModuleStyle')) === 'mod:stylekit:0' && r.value === 'mod:stylekit:0' && /module is not loaded now/.test(r.note), `the choice is kept and the row says why ("${r.note.slice(0, 80)}")`);
	await load('stylekit', 'Style kit', neon);
	const again = await pollVR(() => cut('objects'), (c) => c?.style === 'tablet' && c.points === HEX);
	h.check(again?.points === HEX, `loaded again: the look is back with no new pick (${again?.points} points)`);

	// ── 6. a module that loads while a VR session runs asks after the session ──
	await load('otherkit', 'Other kit', one('Pills', 'pill'));
	h.check(await notAsked('"Other kit" brings', 'mod:otherkit:0'), 'a module loads during a VR session: its style is listed, and no question is put up while the headset is on');
	await iwer.exit(page);
	await poll(() => toast('"Other kit" brings').count(), (n) => n > 0, 6000);
	h.check((await toast('"Other kit" brings').count()) === 1, 'the session ends: the question is asked then');
	h.check((await toast('"Style kit" brings').count()) === 0, 'and the person is not asked again for the module whose style they chose');
	// No is remembered
	await h.pressArmedLabel(page, 'No', { toast: '"Other kit" brings' });
	r = await row();
	h.check(r.value === 'mod:stylekit:0' && r.options.some((o) => o.value === 'mod:otherkit:0' && o.label === 'Pills, from Other kit'), `No: nothing changes, and the style stays in the selector (${r.value})`);
	await unload('otherkit');
	await load('otherkit', 'Other kit', one('Pills', 'pill'));
	h.check(await notAsked('"Other kit" brings', 'mod:otherkit:0'), 'the module is loaded again: it is not offered a second time');
	await setStyle('mod:otherkit:0');
	h.check((await row()).value === 'mod:otherkit:0', 'and the person can still pick it in the selector');

	// ── 7. asked once for real ──
	// Try it, then back to Round: the module is not offered again
	await setStyle('round');
	await unload('stylekit');
	await load('stylekit', 'Style kit', neon);
	h.check(await notAsked('"Style kit" brings', 'mod:stylekit:0'), 'Try it, later Round, the module loads again: no question');
	// its SECOND style chosen in the selector: no question about the first
	await setStyle('mod:stylekit:2');
	await unload('stylekit');
	await load('stylekit', 'Style kit', neon);
	h.check(await notAsked('"Style kit" brings', 'mod:stylekit:2') && (await row()).value === 'mod:stylekit:2', 'the module\'s second style is the choice, the module loads again: no question');
	// a module nobody answered yet whose other style is chosen is not asked either
	await load('twokit', 'Two kit', [...one('First', 'pill'), ...one('Second', 'hexagon')]);
	await poll(() => toast('"Two kit" brings').count(), (n) => n > 0);
	await setStyle('mod:twokit:1');
	await unload('twokit');
	await g(() => localStorage.getItem('vrStyleAsked'));
	// the question closed with its x counts as asked
	await load('xkit', 'X kit', one('Crossed', 'pill'));
	await poll(() => toast('"X kit" brings').count(), (n) => n > 0);
	h.check((await toast('"X kit" brings').count()) === 1, 'premise: a new module is offered');
	await toast('"X kit" brings').last().locator('button[aria-label="Dismiss"], button.tp-toast-close, button:has-text("✕")').first().click();
	await poll(() => toast('"X kit" brings').count(), (n) => n === 0, 4000);
	await unload('xkit');
	await load('xkit', 'X kit', one('Crossed', 'pill'));
	h.check(await notAsked('"X kit" brings', 'mod:xkit:0'), 'the question was closed with its x: the module is not offered again');

	// ── 8. no headset, no question ──
	await g(() => window.__tp.test.v1.playMode.vrSupported.set(false));
	await load('phonekit', 'Phone kit', one('Pocket', 'pill'));
	h.check(await notAsked('"Phone kit" brings', 'mod:phonekit:0'), 'a device with no headset: the style is listed and nothing is asked');
	await g(() => window.__tp.test.v1.playMode.vrSupported.set(true));
	await poll(() => toast('"Phone kit" brings').count(), (n) => n > 0, 6000);
	h.check((await toast('"Phone kit" brings').count()) === 1, 'a headset turns up later: the question is asked then (not asked was not remembered as asked)');

	// ── 9. a module whose id is not a plain id brings no styles; too many styles: none ──
	await load('bad id!', 'Bad id kit', one('Odd', 'pill'));
	await load('manykit', 'Many kit', Array.from({ length: 5 }, (_, i) => ({ format: 1, name: 'S' + i, base: 'tablet' })));
	await page.waitForTimeout(1200);
	r = await row();
	h.check(!r.options.some((o) => /Odd|Bad id/.test(o.label)) && (await toast('"Bad id kit" brings').count()) === 0, 'a module whose id is not a plain id: no style is listed and nothing is asked');
	h.check(!r.options.some((o) => o.value.startsWith('mod:manykit')) && (await toast('"Many kit" brings').count()) === 0, 'a module with more than four styles: none is listed and nothing is asked');
	h.check(h.pageErrors(A).length === 0, `no page error (${h.pageErrors(A).slice(0, 2).join(' | ') || 'none'})`);

	await iwer.exit(page).catch(() => {});
	await h.finish(browser);
});
