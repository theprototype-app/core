// 107b P1 — PLAY AND TEST INPUT through a real connector tab (the fake relay), with a second person (B) in the session.
//   1. the tab answers play_mode + press_game; a press outside Play is refused (the HUD is inert in the editor)
//   2. play start asks first (kind play, its own question); This time: A is in Play FLAT (no XR), B is not: B only
//      hears A's presence; This time is one call, so Settings > Privacy holds no row
//   3. THE PROOF ROW: a HAND press of the Start button and a TOOL press of it fire the same nodes; the tool press asks
//      first (kind press, its own question, the play grant does not cover it); B's trigger log has the press
//   4. a shared slider set by press_game reaches B; a text field is refused; an element on another screen is refused
//   5. THE PROOF ROW: play stop: A is back in the editor with the editor view exactly where it was (viewBack); Play here
//      (the grant holds for the page, no second question) the same; revoke asks again; a headset refuses
// Nothing below asserts on a frame: both pages stop drawing once B has the scene (the 206b94a5 pattern, addendum 4).
// Run: APP_URL='https://theprototype.app:7355/' npm run e2e -- connector-play-107b
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, timeout = 60000) => {
		const id = 'p' + ++seq;
		relay.call(id, tool, args, 'edit');
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	// a refusal comes back as {error: {code, message}} (the dispatcher's frame)
	const err = (r) => String(r?.error?.message ?? '');
	const answerAsk = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		// the ask card's own button (its click handler; the render-paused card covers pointer clicks), else the answer hook
		if (await btn.isVisible().catch(() => false) && (await btn.dispatchEvent('click', {}, { timeout: 3000 }).then(() => true, () => false))) return 'clicked';
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
	const locked = (P) => P.page.evaluate(() => { let v; window.__tp.test.v1.isLocked.subscribe((x) => (v = x))(); return v; });
	const triggers = (P) => P.page.evaluate(() => { let v; window.__tp.test.v1.flowTriggers.subscribe((x) => (v = x))(); return JSON.parse(JSON.stringify(v ?? {})); });
	const hudValue = (P, id) => P.page.evaluate((i) => window.__tp.test.v1.hudDocs.hudValueOf(i), id);
	const view = () => page.evaluate(() => { let c; window.__tp.test.v1.editorCam.subscribe((x) => (c = x))(); return c ? [...c.position.toArray(), ...c.quaternion.toArray()].map((n) => +n.toFixed(5)) : null; });
	const changed = (before, after) => Object.keys(after).filter((k) => !before[k] || before[k].lastT !== after[k].lastT || before[k].count !== after[k].count).sort();
	await page.evaluate(() => { const s = window.__tp.test.v1; s.showGrants.revokeAllGrants(); s.showGrants.sessionAnswers.clear(); });

	const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
	h.check(hello?.tools?.includes('play_mode') && hello?.tools?.includes('press_game'), 'the connector tab answers play_mode and press_game');

	// ---- the game: a menu with Start (-> a counter), a shared Volume slider, a Name field; a second screen ----------
	await page.evaluate(() => {
		window.__tp.test.v1.hudDocs.setHudDocFor('scene', {
			screens: [
				{
					id: 'menu',
					name: 'Menu',
					elements: [
						{ id: 'start', kind: 'button', label: 'Start', anchor: 'center', x: 0, y: 40, w: 180, h: 40 },
						{ id: 'vol', kind: 'slider', label: 'Volume', anchor: 'center', x: 0, y: 100, w: 180, h: 30, min: 0, max: 10, step: 1, value: 5, shared: true },
						{ id: 'name', kind: 'textfield', label: 'Name', anchor: 'center', x: 0, y: 150, w: 180, h: 30 }
					]
				},
				{ id: 'over', name: 'Game over', elements: [{ id: 'again', kind: 'button', label: 'Again', anchor: 'center', w: 180, h: 40 }] }
			],
			active: 'menu'
		});
	});
	const flow = await call('create_flow_nodes', { graph: 'scene', text: 'b = hudbutton {element: "start"}\nc = counter\nb -> c' });
	const ids = flow?.result?.created?.map((n) => n.id) ?? [];
	h.check(ids.length === 2, `a HUD Button node on Start feeds a Counter (${short(flow)})`);
	const pressNode = ids[0];
	await h.eventually(() => B.page.evaluate(() => window.__tp.test.v1.hudDocs.hudDocOf('scene')?.screens?.length ?? 0), (n) => n === 2, 'B has the HUD', 20000);
	await h.eventually(() => B.page.evaluate((id) => window.__tp.test.v1.allNodes().some((n) => n.id === id), pressNode), (x) => x === true, 'B has the press node', 20000);
	for (const p of [A, B]) await p.page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: a data-only suite'));

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. a press needs Play ===');
	const early = await call('press_game', { hud: 'start' });
	h.check(early?.error?.code === 'refused' && /not in Play/.test(err(early)) && /play \{action: "play"/.test(err(early)), `outside Play a press is refused and names play {play} (${short(early)})`);

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. play start: its own question; only this tab ===');
	const viewBefore = await view();
	const ask = await call('play_mode', { do: 'start' });
	h.check(ask?.result?.needsConfirm === true && /start Play/.test(ask.result.summary ?? ''), `the first start asks the person (${short(ask)})`);
	h.check((await locked(A)) !== true, 'nothing starts while it asks');
	h.check((await answerAsk('This time')) !== 'none', 'the person answers This time');
	const st = await call('play_mode', { do: 'start', confirmId: ask?.result?.confirmId, wait: 10 });
	h.check(st?.result?.playing === true && st.result.changed === true, `Play started (${short(st)})`);
	h.check((await locked(A)) === true, 'A is in Play');
	h.check((await page.evaluate(() => { let v; window.__tp.test.v1.isVRMode.subscribe((x) => (v = x))(); return !!v; })) === false, 'flat: no XR session was asked for');
	const aId = A.id;
	await h.eventually(() => B.page.evaluate((id) => window.__tp.test.v1.gamePresence.playModeOf(id), aId), (m) => m === 'playing', 'B hears that A plays (presence)', 10000);
	h.check((await locked(B)) !== true, 'B is NOT in Play: entering Play changed only A\'s tab');
	const grants = await page.evaluate(() => window.__tp.test.v1.showGrants.showGrants());
	h.check(!grants.some((g) => g.kind === 'play'), `This time is that one call: Settings > Privacy holds no row for it (${short(grants)})`);

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. the proof row: a hand press and a tool press fire the same nodes ===');
	await h.eventually(() => page.locator('#hud-layer [data-hud-id="start"] button').isVisible().catch(() => false), (v) => v === true, 'the Start button shows in A\'s Play', 10000);
	const t0 = await triggers(A);
	// the button's own click handler, the one a hand press runs (the render-paused card covers the page, so a pointer
	// click would land on it: drawing stays paused, nothing here asserts on a frame)
	await page.locator('#hud-layer [data-hud-id="start"] button').dispatchEvent('click');
	await page.waitForTimeout(400);
	const t1 = await triggers(A);
	const hand = changed(t0, t1);
	h.check(hand.includes(pressNode), `the hand press fired the HUD Button node (${short(hand)})`);
	// a press moves the node's stamp (`lastT`; a HUD Button entry keeps count 0), and the stamp travels as it is
	await h.eventually(() => triggers(B), (t) => t[pressNode]?.lastT === t1[pressNode]?.lastT, 'B has the hand press (the same stamp)', 10000);
	const q3 = await call('press_game', { hud: 'start' });
	h.check(q3?.result?.needsConfirm === true && q3.result.summary === 'pressed Start', `the first tool press asks on its own: the play grant does not cover it (${short(q3)})`);
	h.check((await triggers(A))[pressNode]?.lastT === t1[pressNode]?.lastT, 'nothing pressed while it asks');
	await answerAsk('This time');
	const r3 = await call('press_game', { hud: 'start', confirmId: q3?.result?.confirmId, wait: 10 });
	const tool = (r3?.result?.fired ?? []).map((f) => f.node).sort();
	h.check(r3?.result?.did?.reached === 1, `the tool press reached the HUD Button node (${short(r3?.result?.did)})`);
	h.check(JSON.stringify(tool) === JSON.stringify(hand), `the fired-nodes report matches the hand press (${short(tool)} vs ${short(hand)})`);
	const aTool = (await triggers(A))[pressNode]?.lastT;
	h.check(typeof aTool === 'number' && aTool > (t1[pressNode]?.lastT ?? 0), 'the tool press stamped the node on A');
	await h.eventually(() => triggers(B), (t) => t[pressNode]?.lastT === aTool, 'B has the tool press too (the same stamp): a real game event for everyone', 10000);
	// 2.0: This time is the one call that asked; the next press asks again, and Always lets the rows below run
	const q3b = await call('press_game', { hud: 'start' });
	h.check(q3b?.result?.needsConfirm === true && !q3b.result.fired, `This time was one press: the next press asks again (${short(q3b)})`);
	h.check((await triggers(A))[pressNode]?.lastT === aTool, 'nothing is pressed while it asks');
	await answerAsk('Always');
	const r3b = await call('press_game', { hud: 'start', confirmId: q3b?.result?.confirmId, wait: 10 });
	h.check((r3b?.result?.fired ?? []).length === tool.length, `Always: the press runs (${short(r3b?.result?.say)})`);

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. a shared slider; what a player cannot press ===');
	const r4 = await call('press_game', { hud: 'vol', value: 3 });
	h.check(r4?.result?.did?.value === 3 && r4.result.did.shared === true, `the slider is set to 3 (${short(r4?.result?.did)})`);
	await h.eventually(() => hudValue(B, 'vol'), (v) => v === 3, 'B has Volume 3 (a shared element)', 10000);
	const tf = await call('press_game', { hud: 'name', value: 'x' });
	h.check(/text field/.test(err(tf)), `a text field is refused (${short(tf)})`);
	const off = await call('press_game', { hud: 'again' });
	h.check(off?.error?.code === 'refused' && /not on the screen the player sees/.test(err(off)), `a button on another screen is refused (${short(off)})`);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 5. the proof row: Stop puts the view back ===');
	const stop = await call('play_mode', { do: 'stop' });
	h.check(stop?.result?.playing === false && stop.result.viewBack === true && !stop.result.needsConfirm, `Play stopped, view back, no second question (${short(stop)})`);
	h.check((await locked(A)) !== true, 'A is back in the editor');
	h.check(JSON.stringify(await view()) === JSON.stringify(viewBefore), 'the editor view is exactly where it was before Play');
	await h.eventually(() => B.page.evaluate((id) => window.__tp.test.v1.gamePresence.playModeOf(id), aId), (m) => m === 'editor', 'B hears A left Play', 10000);
	const hereAsk = await call('play_mode', { do: 'start', here: true });
	h.check(hereAsk?.result?.needsConfirm === true && (await locked(A)) !== true, `This time was one start: the next start asks again (${short(hereAsk)})`);
	await answerAsk('Always');
	// kept at the press: the grant is in the Privacy list before the app has read the answer
	const atPress = await page.evaluate(() => window.__tp.test.v1.showGrants.showGrants().filter((g) => g.answer === 'always').map((g) => g.kind));
	h.check(atPress.includes('play') && (await locked(A)) !== true, `Always is stored at the press, before the app reads it (${atPress.join()})`);
	const here = await call('play_mode', { do: 'start', here: true, confirmId: hereAsk?.result?.confirmId, wait: 10 });
	h.check(here?.result?.playing === true && here.result.here === true, `Always: Play here starts (${short(here)})`);
	const stop2 = await call('play_mode', { do: 'stop' });
	h.check(stop2?.result?.viewBack === true && JSON.stringify(await view()) === JSON.stringify(viewBefore), `after Play here the view is back too (${short(stop2)})`);
	// play-start-choice: the AI may pass where THIS run starts (FREE, per run); it never writes the person's preference
	const prefOf = () => page.evaluate(() => { let v; window.__tp.test.v1.playStart.playStartFrom.subscribe((x) => (v = x))(); return v; });
	const prefBefore = await prefOf();
	const look = await call('play_mode', { do: 'start', from: 'look' });
	h.check(look?.result?.playing === true && look.result.from === 'look', `from: "look" starts this run where the view looks (${short(look)})`);
	h.check((await prefOf()) === prefBefore, `the person's own "Play starts from" is untouched (${prefBefore})`);
	// stopped by hand: the tool's own stop would be a 6th start/stop this minute (PLAY_PER_MINUTE) and pace the rows below
	await h.leavePlay(A);
	h.check((await locked(A)) !== true, 'the from: "look" round is left by hand');
	const badFrom = await call('play_mode', { do: 'start', from: 'roof' });
	h.check(/"start", "here", "look"|"start", "here" or "look"/.test(err(badFrom)) && (await locked(A)) !== true, `an unknown from is refused (${short(badFrom)})`);
	await page.evaluate(() => window.__tp.test.v1.showGrants.revokeGrant('play', 'Claude'));
	const again = await call('play_mode', { do: 'start' });
	h.check(again?.result?.needsConfirm === true, 'after Revoke it asks again');
	await answerAsk('No');
	// kept at the press: before the app has read that No, its next call is refused and no new question opens
	const unread = await call('play_mode', { do: 'start', here: true });
	h.check(unread?.error?.code === 'refused' && /said no/.test(err(unread)) && unread?.result?.needsConfirm !== true && (await locked(A)) !== true, `a No the app has not read yet already refuses (${short(unread)})`);
	const no = await call('play_mode', { do: 'start', confirmId: again?.result?.confirmId, wait: 10 });
	h.check(no?.result?.cancelled === true && (await locked(A)) !== true, `No: nothing starts (${short(no)})`);
	await page.evaluate(() => { const s = window.__tp.test.v1; s.showGrants.sessionAnswers.clear(); s.isVRMode.set(true); });
	const vr = await call('play_mode', { do: 'start' });
	h.check(vr?.error?.code === 'refused' && /headset/.test(err(vr)) && (await locked(A)) !== true, `in a headset it refuses before asking (${short(vr)})`);
	await page.evaluate(() => window.__tp.test.v1.isVRMode.set(false));

	await h.finish(browser);
});
