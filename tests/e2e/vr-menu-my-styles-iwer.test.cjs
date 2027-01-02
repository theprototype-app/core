// MENU STYLE: A PERSON'S OWN STYLE FILES (vr/myStyles.js, myStylesCore.js). Emulated Quest 3.
//   1. with no files the selector offers the app's own styles only
//   2. a private .json style file in the Explorer is listed as "<name>, my file"; a file shared by a peer is not
//   3. the person picks it: the tablet is drawn with the file's shapes; a file the list does not offer cannot be chosen
//   4. a save of the chosen file is drawn at once (no reload); an item that joins the menu later takes its shape too
//   5. nothing moves under a finger: two hands, a press another tool takes, VR left with a press held
//   6. a faulty save keeps the last good look and the row says what is wrong; no good look yet = the plain tablet
//   7. only the person picks: the AI's preference tool and its press are both tried
//   8. the Explorer away for a moment: Round is drawn and the choice is kept
//   9. the file is deleted: the choice ends
//  10. also when it was the person's only style file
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

	// ── 4. a save is drawn at once; ids the menu gets LATER take their shape too ──
	await save(mine, style({ shape: 'square', shapes: { chat: 'hexagon', 't:late': 'hexagon' } }));
	const square = await poll(() => cut('objects'), (c) => c && c.points !== hex.points);
	h.check(square && square.points !== hex.points && square.points < plain.points, `a save of the chosen file is drawn with no reload (${hex.points} -> ${square?.points} points)`);
	h.check((await cut('chat'))?.points === hex.points, `a built-in item named by the file has its own shape (chat: ${(await cut('chat'))?.points} points)`);
	h.check((await cut('t:late')) === null, 'premise: the late item is not in the menu yet');
	await g(() => window.__tp.test.v1.vrRadialMenu.registerVRMenuEntry({ id: 't:late', label: 'Late', order: 50, action: () => {} }));
	const late = await poll(() => cut('t:late'), (c) => !!c);
	h.check(late?.points === hex.points, `an item that joins the menu after the file was read takes the shape the file names (${late?.points} points, six sides = ${hex.points})`);
	await g(() => window.__tp.test.v1.vrRadialMenu.unregisterVRMenuEntry('t:late'));

	// ── 5. nothing moves under a finger ──
	await g(() => { const s = window.__tp.test.v1; window.__styleLog = []; s.vrMyStyleState.myStyleActive.subscribe((a) => window.__styleLog.push({ at: performance.now(), hash: a?.hash })); });
	const lastDrawn = () => g(() => window.__styleLog[window.__styleLog.length - 1].at);
	const wait = async (ms) => { await iwer.frames(page, 6); await page.waitForTimeout(ms); await iwer.frames(page, 6); };
	// both hands hold a press; one lets go: still held
	await send('left', 'selectstart'); await send('right', 'selectstart');
	await save(mine, style({ shape: 'hexagon' }));
	await wait(1300);
	h.check((await cut('objects')).points === square.points, `while a press is held a saved change is not drawn (${(await cut('objects')).points} points, as before)`);
	await send('left', 'selectend');
	await wait(1100);
	h.check((await cut('objects')).points === square.points, 'one of two hands let go: the other still holds, still not drawn');
	let released = await g(() => performance.now());
	await send('right', 'selectend');
	let after = await poll(() => cut('objects'), (c) => c && c.points === hex.points);
	h.check(after.points === hex.points, `after the last press it is drawn (${after.points} points)`);
	h.check((await lastDrawn()) - released >= 380, `and not sooner than 0.4 s after the press ended (${Math.round((await lastDrawn()) - released)} ms)`);
	// a press that another tool takes for itself is a held press all the same, and its end is seen too
	await g(() => { window.__unhook = window.__tp.test.v1.vrControls.registerVRTriggerHooks({ start: () => true, end: () => true, swallow: () => true }); });
	await send('left', 'selectstart');
	await save(mine, style({ shape: 'square' }));
	await wait(1300);
	h.check((await cut('objects')).points === hex.points, 'a press taken by another tool holds the redraw as well');
	await send('left', 'selectend');
	after = await poll(() => cut('objects'), (c) => c && c.points === square.points);
	h.check(after.points === square.points, 'and when that press ends the change is drawn (its end is not lost)');
	await g(() => window.__unhook());
	// VR is left with the trigger held: the next session does not wait for an end that never comes
	await send('left', 'selectstart');
	await iwer.exit(page);
	await iwer.enter(page); await iwer.frames(page, 8);
	await iwer.pose(page, 'left', [-0.2, 1.25, -0.35]); await iwer.pose(page, 'right', [0.2, 1.25, -0.35]);
	await g(() => window.__tp.test.v1.vrMenuOpen.set(false)); await iwer.frames(page, 4); await openMenu();
	await save(mine, style({ shape: 'hexagon' }));
	after = await poll(() => cut('objects'), (c) => c && c.points === hex.points, 6000);
	h.check(after?.points === hex.points, `VR left with a press held, entered again: a save is drawn (${after?.points} points)`);

	// ── 6. a faulty save keeps the last good look ──
	await save(mine, style({ shape: 'no-such-shape' }));
	r = await poll(row, (v) => /fault/.test(v.note));
	await iwer.frames(page, 8);
	const kept = await cut('objects');
	h.check(kept.points === hex.points, `a faulty save keeps the last good look (${kept.points} points)`);
	h.check(/last good look stays/.test(r.note) && /shape/.test(r.note), `and the row says what is wrong: "${r.note.slice(0, 110)}"`);
	h.check(r.value === 'my:' + mine, 'the file stays the chosen style');
	// a file that never had a good look: the words do not claim one
	await setStyle('my:' + other);
	r = await poll(row, (v) => /plain tablet/.test(v.note));
	const plainAgain = await poll(() => cut('objects'), (c) => c && c.points === plain.points);
	h.check(/plain tablet is shown/.test(r.note) && !/last good look/.test(r.note) && plainAgain?.points === plain.points, `a faulty file with no good look yet: the plain tablet, and the row says so ("${r.note.slice(0, 80)}")`);
	await save(mine, style({ shape: 'hexagon' }));
	await setStyle('my:' + mine);
	await poll(() => cut('objects'), (c) => c && c.points === hex.points);

	// ── 7. only the person picks: the AI's two ways ──
	const exec = (tool, args) => g(([t, a]) => window.__tp.test.v1.aiTools.executeAiTool(t, a, { person: true, by: 'Test AI' }).then((x) => JSON.stringify(x ?? null), (e) => 'ERROR ' + e.message), [tool, args]);
	const viaPref = await exec('show', { action: 'preference', preference: { name: 'Menu style', value: 'round' } });
	const viaFile = await exec('show', { action: 'preference', preference: { name: 'Menu style file', value: 'my:' + other } });
	const viaPress = await exec('show', { action: 'panel', panel: { name: 'Settings', state: 'open', press: 'Menu style', set: { 'Menu style': 'Round' } } });
	await iwer.frames(page, 6);
	r = await row();
	h.check(/person picks it in Settings/.test(viaPref) && /person picks it in Settings/.test(viaFile), `the AI's preference tool is refused by name with the reason (${viaPref.slice(0, 120)})`);
	h.check(r.value === 'my:' + mine && (await ls('vrMenuStyle')) === 'tablet' && (await ls('vrMyStyle')) === mine, `after the AI tried the preference and a press in Settings the choice is the person's (${r.value}); press answer: ${viaPress.slice(0, 120)}`);

	// ── 8. the Explorer is away for a moment (an Open project that fails): Round, and the choice is kept ──
	const styleDrawn = () => g(() => { const s = window.__tp.test.v1; let sc; s.globalScene.subscribe((v) => (sc = v))(); return sc.getObjectByName('vr-quick-menu')?.userData.menuStyle ?? 'round'; });
	await g(async () => { window.__detached = await window.__tp.test.v1.explorer.detachLibrary(); });
	const awayStyle = await poll(styleDrawn, (v) => v !== 'tablet');
	r = await row();
	h.check(awayStyle !== 'tablet', `the library is taken off: the round menu is drawn (${awayStyle})`);
	h.check((await ls('vrMyStyle')) === mine && r.value === 'my:' + mine && /choice is kept/.test(r.note), `and the choice is kept (${r.value}; "${r.note.slice(0, 70)}")`);
	await g(() => window.__detached.rollback());
	const backLook = await poll(() => cut('objects'), (c) => c?.style === 'tablet' && c.points === hex.points);
	h.check(backLook?.points === hex.points && (await ls('vrMyStyle')) === mine, `the library is back: the file's look is drawn again with no new pick (${backLook?.points} points)`);

	// ── 9. the file is deleted: Round by itself ──
	await g((id) => window.__tp.test.v1.explorer.deleteItem(id), mine);
	const back = await poll(() => ls('vrMyStyle'), (v) => (v ?? '') === '');
	const round = await poll(styleDrawn, (v) => v !== 'tablet');
	r = await row();
	h.check((back ?? '') === '' && round !== 'tablet' && (await ls('vrMenuStyle')) === 'round', `the chosen file is deleted: the choice ends and the round menu is drawn (${round})`);
	h.check(!r.options.some((o) => o.value === 'my:' + mine), 'and the deleted file is no longer in the selector');

	// ── 10. the chosen file is the ONLY style file and is deleted: the choice ends all the same ──
	await g((id) => window.__tp.test.v1.explorer.deleteItem(id), other);
	const only = await file('only menu.json', style({ name: 'The only one', shape: 'hexagon' }));
	r = await poll(row, (v) => v.options.some((o) => o.value === 'my:' + only) && !v.options.some((o) => o.value === 'my:' + other));
	const ownLeft = r.options.filter((o) => o.value.startsWith('my:')).map((o) => o.value);
	h.check(ownLeft.join() === 'my:' + only, `premise: it is the person's only style file (${ownLeft.length} listed)`);
	await setStyle('my:' + only);
	await poll(() => cut('objects'), (c) => c?.style === 'tablet' && c.points === hex.points);
	h.check((await ls('vrMyStyle')) === only, 'premise: it is the chosen style');
	await g((id) => window.__tp.test.v1.explorer.deleteItem(id), only);
	const ended = await poll(() => ls('vrMyStyle'), (v) => (v ?? '') === '', 6000);
	r = await row();
	h.check((ended ?? '') === '' && (await ls('vrMenuStyle')) === 'round' && r.value === 'round', `the only style file is deleted: the choice ends (${r.value}; note "${r.note.slice(0, 60)}")`);
	h.check(h.pageErrors(A).length === 0, `no page error (${h.pageErrors(A).slice(0, 2).join(' | ') || 'none'})`);

	await iwer.exit(page).catch(() => {});
	await h.finish(browser);
});
