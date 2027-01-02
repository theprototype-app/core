// MENU STYLE: A PERSON'S OWN STYLE FILES (vr/myStyles.js, myStylesCore.js). Emulated Quest 3.
//   1. with no files the selector offers the app's own styles only
//   2. a private .json style file in the Explorer is listed as "<name>, my file"; a file shared by a peer is not
//   3. the person picks it: the tablet is drawn with the file's shapes; a file the list does not offer cannot be chosen
//   4. a save of the chosen file is drawn at once (no reload)
//   5. nothing moves under a finger: no redraw while a press is held, and not sooner than 0.4 s after it
//   6. a faulty save keeps the last good look and the row says what is wrong
//   7. the file is deleted: Round is back by itself
// Run: APP_URL=https://localhost:7700/ node tests/e2e/vr-menu-my-styles-iwer.test.cjs
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { init: iwer.initScript(), context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const g = (fn, arg) => page.evaluate(fn, arg);
	await iwer.enter(page);
	await g(() => window.__tp.test.v1.vrMenuHand.set('right'));
	await iwer.pose(page, 'left', [-0.2, 1.25, -0.35]); await iwer.pose(page, 'right', [0.2, 1.25, -0.35]); await iwer.frames(page, 4);

	const read = (name) => g((n) => { let v; const s = window.__tp.test.v1; (s[n] ?? s.vrControls[n]).subscribe((x) => (v = x))(); return v; }, name);
	const ls = (key) => page.evaluate((k) => localStorage.getItem(k), key); // the prefs are kept per device
	const row = () => g(() => { const r = window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuStyle'); return { value: r.get(), options: r.options.map((o) => ({ value: o.value, label: o.label })), note: r.note }; });
	const setStyle = (v) => g((v) => window.__tp.test.v1.vrSettingsSchema.vrSettingRow('menuStyle').set(v), v); // the way a person sets it
	const send = (hand, type) => g(({ hand, type }) => {
		let r; window.__tp.test.v1.globalRenderer.subscribe((v) => (r = v))();
		[0, 1].map((i) => r.xr.getController(i)).find((x) => x.userData.handedness === hand).dispatchEvent({ type });
	}, { hand, type });
	/** how a button is cut: the corner count of its plate (a hexagon has few, a rounded box many) */
	const cut = (id) => g((id) => {
		const s = window.__tp.test.v1; let sc; s.globalScene.subscribe((v) => (sc = v))();
		const m = sc.getObjectByName('vr-quick-menu'), o = m?.getObjectByName('vrmenu-' + id);
		return o ? { style: m.userData.menuStyle, points: o.geometry.attributes.position.count } : null;
	}, id);
	const poll = async (fn, ok, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (ok(v)) return v; await iwer.frames(page, 3); await page.waitForTimeout(120); } return v; };
	const file = (name, text, opts) => g(async ({ name, text, opts }) => (await window.__tp.test.v1.explorer.addItemFromBytes(new TextEncoder().encode(text).buffer, name, null, opts)).id, { name, text, opts: opts ?? {} });
	const save = (id, text) => g(({ id, text }) => window.__tp.test.v1.explorer.updateItemBytes(id, text), { id, text });
	const style = (more) => JSON.stringify({ format: 1, name: 'Six sides', base: 'tablet', ...more });
	const openMenu = async () => {
		if (await read('vrMenuOpen')) return;
		await iwer.button(page, 'right', 'b-button', true); await iwer.frames(page, 4);
		await iwer.button(page, 'right', 'b-button', false); await iwer.frames(page, 10);
	};

	// ── 1. no files: the app's own styles only ──
	let r = await poll(row, (v) => v.options.length >= 2);
	h.check(r.options.map((o) => o.value).join() === 'round,tablet' && r.value === 'round', `with no style files the selector offers Round and Tablet (${r.options.map((o) => o.value).join()}), Round chosen`);

	// ── 2. the person's own file is listed; a peer's is not ──
	const mine = await file('my menu.json', style({ shape: 'hexagon' }));
	const peers = await file('their menu.json', style({ name: 'From a peer', shape: 'pill' }), { share: 'peer', owner: { name: 'Somebody' }, allowDuplicate: true });
	const other = await file('notes.json', '{"hello": 1}');
	r = await poll(row, (v) => v.options.length >= 4);
	const labels = r.options.map((o) => o.label);
	h.check(r.options.some((o) => o.value === 'my:' + mine && o.label === 'Six sides, my file'), `the person's own style file is listed by its name as their file (${labels.join(' | ')})`);
	h.check(!r.options.some((o) => o.value === 'my:' + peers) && !labels.some((l) => l.includes('From a peer')), 'a style file that came from a peer is not listed');
	h.check(r.options.some((o) => o.value === 'my:' + other), 'a .json file that is no style is listed too (so its fault can be seen)');
	h.check(r.value === 'round', `listing files switches nothing: still ${r.value}`);

	// ── 3. the person picks it ──
	await openMenu();
	await setStyle('tablet'); await iwer.frames(page, 10);
	const plain = await poll(() => cut('objects'), (c) => c?.style === 'tablet');
	h.check(plain?.style === 'tablet' && plain.points > 12, `premise: the app's tablet cuts its buttons round-cornered (${plain?.points} points)`);
	await setStyle('my:' + peers); await iwer.frames(page, 6);
	r = await row();
	h.check(r.value === 'tablet' && ((await ls('vrMyStyle')) ?? '') === '', `a file the list does not offer cannot be chosen (still ${r.value})`);
	await setStyle('my:' + mine);
	const hex = await poll(() => cut('objects'), (c) => c && c.points < plain.points);
	r = await row();
	h.check(r.value === 'my:' + mine, `the row shows the chosen file (${r.value})`);
	h.check(hex && hex.style === 'tablet' && hex.points < plain.points, `the tablet is drawn with the file's shape: six-sided buttons (${plain.points} -> ${hex?.points} points)`);

	// ── 4. a save is drawn at once ──
	await save(mine, style({ shape: 'square' }));
	const square = await poll(() => cut('objects'), (c) => c && c.points !== hex.points);
	h.check(square && square.points !== hex.points && square.points < plain.points, `a save of the chosen file is drawn with no reload (${hex.points} -> ${square?.points} points)`);

	// ── 5. nothing moves under a finger ──
	await g(() => { const s = window.__tp.test.v1; window.__styleLog = []; s.vrMyStyleState.myStyleActive.subscribe((a) => window.__styleLog.push({ at: performance.now(), hash: a?.hash })); });
	await send('left', 'selectstart');
	await save(mine, style({ shape: 'hexagon' }));
	await iwer.frames(page, 6); await page.waitForTimeout(1300); await iwer.frames(page, 6);
	const held = await cut('objects');
	h.check(held.points === square.points, `while a press is held a saved change is not drawn (${held.points} points, as before)`);
	const released = await g(() => performance.now());
	await send('left', 'selectend');
	const after = await poll(() => cut('objects'), (c) => c && c.points === hex.points);
	const drawnAt = await g(() => window.__styleLog[window.__styleLog.length - 1].at);
	h.check(after.points === hex.points, `after the press it is drawn (${after.points} points)`);
	h.check(drawnAt - released >= 380, `and not sooner than 0.4 s after the press ended (${Math.round(drawnAt - released)} ms)`);

	// ── 6. a faulty save keeps the last good look ──
	await save(mine, style({ shape: 'no-such-shape' }));
	r = await poll(row, (v) => /fault/.test(v.note));
	await iwer.frames(page, 8);
	const kept = await cut('objects');
	h.check(kept.points === hex.points, `a faulty save keeps the last good look (${kept.points} points)`);
	h.check(/fault/.test(r.note) && /shape/.test(r.note), `and the row says what is wrong: "${r.note.slice(0, 110)}"`);
	h.check(r.value === 'my:' + mine, 'the file stays the chosen style');

	// ── 7. the file is deleted: Round by itself ──
	await g((id) => window.__tp.test.v1.explorer.deleteItem(id), mine);
	const back = await poll(() => ls('vrMenuStyle'), (v) => v === 'round');
	r = await row();
	h.check(back === 'round' && r.value === 'round' && ((await ls('vrMyStyle')) ?? '') === '', `the chosen file is deleted: Round is back by itself (${r.value})`);
	const round = await poll(() => g(() => { const s = window.__tp.test.v1; let sc; s.globalScene.subscribe((v) => (sc = v))(); return sc.getObjectByName('vr-quick-menu')?.userData.menuStyle ?? 'round'; }), (v) => v !== 'tablet');
	h.check(round !== 'tablet', 'and the round menu is what is drawn');
	h.check(h.pageErrors(A).length === 0, `no page error (${h.pageErrors(A).slice(0, 2).join(' | ') || 'none'})`);

	await iwer.exit(page).catch(() => {});
	await h.finish(browser);
});
