// MENU STYLE: STYLES A MODULE BRINGS (vr/moduleStyles.js, provides.vrMenuStyles) and the reload order of a person's own file.
//   1. a person's style file chosen, the page reloaded, Settings read first, then VR: a built-in item and a late item take its shapes
//   2. a module with styles is loaded: they are listed as "<name>, from <module>", nothing is switched, the person is asked once
//   3. the offer is the person's: an agent sees it as not answerable and accept_offer is refused
//   4. the person presses Try it: the tablet takes the module's shapes
//   5. the module unloads: Round is drawn and the choice is kept; loaded again: the look is back with no new question
//   6. No is remembered: the module is not offered again; its style stays in the selector
//   7. a faulty style is left out; a style that no loaded module brings cannot be chosen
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

	// ── 2. a module with styles is loaded ──
	const load = (id, name, styles) => g(async ({ id, name, styles }) => {
		await window.__tp.test.v1.moduleSDK.initModules([{ id, name, version: '1.0.0', description: 'brings menu styles', sdk: 2, provides: { vrMenuStyles: styles }, register() {} }]);
	}, { id, name, styles });
	const neon = [{ format: 1, name: 'Neon', base: 'tablet', shape: 'hexagon' }, { format: 1, name: 'Broken', base: 'tablet', shape: 'no-such-shape' }, { format: 1, name: 'Boxes', base: 'tablet', shape: 'square' }];
	const toast = (text) => page.locator('.tp-toast', { hasText: text });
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
	const B = await h.setupPage(browser, 'B', { storage: { agentApi: '1' } });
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
	const hex = await pollVR(() => cut('objects'), (c) => c && c.points === HEX);
	r = await row();
	h.check(r.value === 'mod:stylekit:0' && hex?.points === HEX, `Try it: the tablet takes the module's shapes (${r.value}, ${hex?.points} points)`);
	h.check((await poll(() => toast('brings a menu style').count(), (n) => n === 0, 4000)) === 0, 'and the question is gone');

	// ── 5. the module unloads and comes back ──
	await g(() => window.__tp.test.v1.moduleSDK.unloadModule('stylekit'));
	const away = await pollVR(styleDrawn, (v) => v !== 'tablet');
	r = await row();
	h.check(away !== 'tablet', `the module unloads: the round menu is drawn (${away})`);
	h.check((await ls('vrModuleStyle')) === 'mod:stylekit:0' && r.value === 'mod:stylekit:0' && /module is not loaded now/.test(r.note), `the choice is kept and the row says why ("${r.note.slice(0, 80)}")`);
	await load('stylekit', 'Style kit', neon);
	const again = await pollVR(() => cut('objects'), (c) => c?.style === 'tablet' && c.points === HEX);
	await page.waitForTimeout(600);
	h.check(again?.points === HEX, `loaded again: the look is back with no new pick (${again?.points} points)`);
	h.check((await toast('brings a menu style').count()) === 0, 'and the person is not asked again for the style they chose');

	// ── 6. No is remembered ──
	await load('otherkit', 'Other kit', [{ format: 1, name: 'Pills', base: 'tablet', shape: 'pill' }]);
	await poll(() => toast('"Other kit" brings').count(), (n) => n > 0);
	h.check((await toast('"Other kit" brings').count()) === 1, 'premise: a second module is offered');
	await h.pressArmedLabel(page, 'No', { toast: '"Other kit" brings' });
	r = await row();
	h.check(r.value === 'mod:stylekit:0' && r.options.some((o) => o.value === 'mod:otherkit:0' && o.label === 'Pills, from Other kit'), `No: nothing changes, and the style stays in the selector (${r.value})`);
	await g(() => window.__tp.test.v1.moduleSDK.unloadModule('otherkit'));
	await load('otherkit', 'Other kit', [{ format: 1, name: 'Pills', base: 'tablet', shape: 'pill' }]);
	await poll(row, (v) => v.options.some((o) => o.value === 'mod:otherkit:0'));
	await page.waitForTimeout(800);
	h.check((await toast('"Other kit" brings').count()) === 0, 'the module is loaded again: it is not offered a second time');
	// the person can still pick it in the selector
	await setStyle('mod:otherkit:0');
	const pill = await pollVR(() => cut('objects'), (c) => c && c.points !== HEX && c.style === 'tablet');
	h.check((await row()).value === 'mod:otherkit:0' && pill && pill.points !== HEX, `and the person can still pick it in the selector (${pill?.points} points)`);

	// ── 7. too many styles: none is taken ──
	await load('manykit', 'Many kit', Array.from({ length: 5 }, (_, i) => ({ format: 1, name: 'S' + i, base: 'tablet' })));
	await page.waitForTimeout(800);
	r = await row();
	h.check(!r.options.some((o) => o.value.startsWith('mod:manykit')) && (await toast('"Many kit" brings').count()) === 0, 'a module with more than four styles: none is listed and nothing is asked');
	h.check(h.pageErrors(A).length === 0, `no page error (${h.pageErrors(A).slice(0, 2).join(' | ') || 'none'})`);

	await iwer.exit(page).catch(() => {});
	await h.finish(browser);
});
