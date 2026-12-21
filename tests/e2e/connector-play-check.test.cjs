// gaps-play-check G3: THE PLAY CHECK through a real connector tab (the fake relay): play_mode {do: "check", seconds, go}.
//   1. a check asks first on a question of its own (what it would do is in it), ALSO when the app already holds an
//      Always for start and stop Play; nothing starts before the answer
//   2. PREMISE: a check that goes nowhere does not fire the pad's On Enter (the player starts away from it)
//   3. THE PROOF ROW: go: [pad] puts the player on the pad, its On Enter fires and the stop names it; the tab is back in
//      the editor, the editor view is exactly where it was, and an object moved during the run is back in its place
//      Always answered on the check is a grant of its own, and the Play grant stays as it was
//   3b. a Travel node (On Play start) does not replace the open scene in a check or in the AI's own Play: the answer
//      names the scene the game asked for; in the editor the node travels as before and a never-saved scene is kept
//   4. refused on top of the person's own Play, and while somebody else is connected (nothing starts)
// The crate's move during Play is staged from the page (the stand-in for game logic that moves things): the put-back
// is the app's own.
// Run: APP_URL='https://localhost:6370/' npm run e2e -- connector-play-check
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	const call = async (tool, args = {}, timeout = 90000) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit');
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 400);
	const err = (r) => String(r?.error?.message ?? '');
	const answerAsk = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if (await btn.isVisible().catch(() => false) && (await btn.dispatchEvent('click', {}, { timeout: 3000 }).then(() => true, () => false))) return 'clicked';
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
	const locked = () => page.evaluate(() => { let v; window.__tp.test.v1.isLocked.subscribe((x) => (v = x))(); return v; });
	const view = () => page.evaluate(() => { let c; window.__tp.test.v1.editorCam.subscribe((x) => (c = x))(); return c ? [...c.position.toArray(), ...c.quaternion.toArray()].map((n) => +n.toFixed(4)) : null; });
	const placeOf = (uuid) => page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); const o = g?.getObjectByProperty('uuid', u); return o ? o.position.toArray().map((n) => +n.toFixed(4)) : null; }, uuid);
	await page.evaluate(() => { const s = window.__tp.test.v1; s.showGrants.revokeAllGrants(); s.showGrants.sessionAnswers.clear(); });

	// ---- the scene: a pad far from the start with an On Enter for the player, and a crate ----------------------
	const made = await call('create_objects', {
		objects: [
			{ kind: 'primitive', primitive: 'Box', params: [2, 0.2, 2], name: 'PadPC', position: [14, 0.1, 9] },
			{ kind: 'primitive', primitive: 'Box', params: [1, 1, 1], name: 'CratePC', position: [-6, 0.5, -4] }
		]
	});
	const [pad, crate] = (made?.result?.created ?? []).map((o) => o.uuid);
	h.check(!!pad && !!crate, `premise: a pad and a crate (${short(made)})`);
	const sensor = await call('set_physics', { updates: [{ uuid: pad, mode: 'static', sensor: true }] });
	h.check(!sensor?.error, `premise: the pad is a sensor (${short(sensor)})`);
	const flow = await call('create_flow_nodes', { graph: pad, text: 'e = onenter {who: "player"}\nc = counter\ne -> c' });
	const enterNode = flow?.result?.created?.[0]?.id;
	h.check(!!enterNode, `premise: On Enter (the player) on the pad feeds a counter (${short(flow)})`);
	const crateHome = await placeOf(crate);
	// game logic that moves things in Play (staged): the crate jumps away whenever this tab enters Play
	await page.evaluate((u) => {
		const s = window.__tp.test.v1;
		s.isLocked.subscribe((v) => {
			if (v !== true) return;
			let g;
			s.objectsGroup.subscribe((x) => (g = x))();
			g?.getObjectByProperty('uuid', u)?.position.set(30, 7, 30);
		});
	}, crate);

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. a check asks first ===');
	const viewBefore = await view();
	// the app's name on this page: a first question tells it; then give that app an Always for start and stop Play
	const first = await call('play_mode', { do: 'check', seconds: 2 });
	const grantsNow = () => page.evaluate(() => window.__tp.test.v1.showGrants.showGrants().filter((g) => g.answer === 'always').map((g) => g.app + ':' + g.kind + ':' + g.what).sort());
	const by = await page.evaluate(() => document.body.innerText.match(/Let (.+?) test Play for you\?/)?.[1] ?? null);
	h.check(first?.result?.needsConfirm === true && !!by, `premise: the question on screen names the app (${by})`);
	await page.evaluate((a) => window.__tp.test.v1.showGrants.setAlways('play', true, a), by);
	h.check((await grantsNow()).join() === by + ':play:start and stop Play for you', `premise: the app holds Always for start and stop Play only (${(await grantsNow()).join()})`);
	const ask = await call('play_mode', { do: 'check', seconds: 2 });
	h.check(ask?.result?.needsConfirm === true && (await locked()) !== true, `an Always for start and stop Play does not cover a check: it asks (${short(ask)})`);
	h.check(ask?.result?.needsConfirm === true && /run a Play check \(start Play for about 2 s, then stop and put things back\)/.test(JSON.stringify(ask.result)), `the play question says what the check would do (${short(ask)})`);
	h.check((await locked()) !== true && JSON.stringify(await placeOf(crate)) === JSON.stringify(crateHome), 'nothing started before the answer');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. premise: a check that goes nowhere does not reach the pad ===');
	await answerAsk('Always');
	const plain = await call('play_mode', { do: 'check', seconds: 2, confirmId: ask?.result?.confirmId, wait: 30 });
	const firedNodes = (r) => (r?.result?.fired ?? []).map((f) => f.node);
	h.check(plain?.result?.checked === true && plain.result.playing === false, `the check ran and left Play (${short(plain)})`);
	h.check(!firedNodes(plain).includes(enterNode), 'the pad\'s On Enter did not fire from the start point');
	h.check(plain?.result?.restored?.scene === true && plain.result.restored.putBack >= 1, `the run moved the crate and the check put it back (${short(plain?.result?.restored)})`);
	h.check(JSON.stringify(await placeOf(crate)) === JSON.stringify(crateHome), 'the crate is in its place again');

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. the proof row: go puts the player on the pad ===');
	const went = await call('play_mode', { do: 'check', seconds: 3, go: ['PadPC'] });
	h.check(went?.result?.checked === true && !went.result.needsConfirm, `Always covers the next check: no question (${short(went)})`);
	const stop = went?.result?.stops?.[0];
	h.check(stop?.at === 'PadPC' && Math.abs(stop.feet[0] - 14) < 0.01 && Math.abs(stop.feet[1] - 0.1) < 0.01 && Math.abs(stop.feet[2] - 9) < 0.01, `the player stood in the pad (${short(stop)})`);
	h.check((stop?.fired ?? []).some((f) => f.node === enterNode) && firedNodes(went).includes(enterNode), `the pad's On Enter fired at that stop (${short(went?.result?.fired)})`);
	h.check((await locked()) !== true, 'the tab is back in the editor');
	h.check(went?.result?.restored?.viewBack === true && JSON.stringify(await view()) === JSON.stringify(viewBefore), 'the editor view is exactly where it was');
	h.check(went?.result?.restored?.scene === true && JSON.stringify(await placeOf(crate)) === JSON.stringify(crateHome), `the scene is back as it was (${short(went?.result?.restored)})`);
	h.check((await grantsNow()).join() === [by + ':play:start and stop Play for you', by + ':playcheck:run a Play check'].sort().join(), `Always on the check stored a grant of its own, the Play grant as it was (${(await grantsNow()).join()})`);
	const badPlace = await call('play_mode', { do: 'check', go: ['No such object PC'] });
	h.check(!!err(badPlace) && !/too many/.test(err(badPlace)) && (await locked()) !== true, `an unknown place is refused before anything starts (${short(badPlace)})`);

	// ---- 3b: a Travel node in a Play the AI starts ------------------------------------------------------------
	console.log('\n=== 3b. a Travel node never replaces the open scene in the AI\'s own Play; in the editor the unsaved scene is kept ===');
	const other = await page.evaluate(() => window.__tp.test.v1.levels.newLevel('Elsewhere PC'));
	const levelName = () => page.evaluate(() => { let v; window.__tp.test.v1.levels.currentLevel.subscribe((x) => (v = x))(); return v?.name ?? null; });
	const backups = () => page.evaluate(() => new Promise((r) => window.__tp.test.v1.sessions.sessions.subscribe((l) => r(l.filter((x) => /^Backup before "Elsewhere PC"/.test(x.name)).length))()));
	const nameBefore = await levelName();
	const hop = await call('create_flow_nodes', { graph: crate, text: 's = onplaystart\nk = onclick\nt = travel {level: "' + other.hash + '", levelName: "Elsewhere PC"}\ns -> t\nk -> t' });
	const clickNode = (hop?.result?.created ?? []).find((n) => n.type === 'onclick')?.id;
	h.check(!!other?.hash && (hop?.result?.created ?? []).some((n) => n.type === 'travel') && !!clickNode, `premise: On Play start and On Click feed a Travel node to another scene (${short(hop)})`);
	let tr = await call('play_mode', { do: 'check', seconds: 2 });
	const paced = /too many Play checks: wait (\d+) s/.exec(err(tr)); // the suite's earlier checks used this minute's two
	if (paced) {
		await h.sleep((Number(paced[1]) + 1) * 1000);
		tr = await call('play_mode', { do: 'check', seconds: 2 });
	}
	await h.sleep(2500); // past the hold's grace: nothing travels late either
	h.check(tr?.result?.checked === true && (tr.result.travel?.held ?? []).includes('Elsewhere PC'), `the check ran and says the game asked to travel (${short(tr?.result?.travel ?? tr?.error)})`);
	h.check((await placeOf(crate)) !== null && (await placeOf(pad)) !== null && (await levelName()) === nameBefore, `the open scene is still here after the check (${await levelName()})`);
	h.check(tr?.result?.restored?.scene === true && JSON.stringify(await placeOf(crate)) === JSON.stringify(crateHome), `and it is back as it was (${short(tr?.result?.restored)})`);
	const st = await call('play_mode', { do: 'start' });
	await h.eventually(locked, (v) => v === true, `the AI started Play (${short(st)})`, 10000);
	await h.sleep(1200);
	const sp = await call('play_mode', { do: 'stop' });
	await h.sleep(2500);
	h.check((sp?.result?.travel?.held ?? []).includes('Elsewhere PC') && (await placeOf(crate)) !== null && (await levelName()) === nameBefore, `the AI's own Play: Travel held, the scene stays, stop says so (${short(sp?.result?.travel)})`);
	// in the editor the node only asks (Go / Stay). No answer and Stay keep the scene; the person's Go opens the other
	// one, and a never-saved scene goes into Sessions first
	h.check((await backups()) === 0, 'premise: no backup of this scene yet');
	const pulse = () => page.evaluate((id) => window.__tp.test.v1.flowRuntime.applyNodeTrigger(id, (Date.now() % 86400000) / 1000, true), clickNode);
	const card = h.toast(page, 'The game wants to go to "Elsewhere PC".').first();
	await pulse();
	await card.waitFor({ state: 'visible', timeout: 15000 });
	await h.sleep(1500);
	h.check((await placeOf(crate)) !== null && (await levelName()) === nameBefore && (await backups()) === 0, 'a pulse in the editor: the card asks, the scene stays open');
	h.check(JSON.stringify(await card.locator('button.tp-toast-action').allTextContents()) === JSON.stringify(['Go', 'Stay']), 'the card has Go and Stay');
	// the AI cannot answer it: it is not among the questions the app lists for an agent, and a level does not press it
	const offers = await page.evaluate(() => {
		let list;
		window.__tp.test.v1.toastStore?.subscribe((v) => (list = v))();
		return (list ?? []).filter((t) => t && typeof t === 'object' && String(t.id ?? '').startsWith('node-travel:')).map((t) => ({ offer: t.offer ?? null, ask: t.ask ?? null }));
	});
	h.check(offers.length === 1 && offers[0].offer === null, `the card carries no agent kind: a person's question (${JSON.stringify(offers)})`);
	const st2 = await call('status', {});
	h.check((await placeOf(crate)) !== null && (await levelName()) === nameBefore, `an AI call meanwhile changes nothing (${short(st2).slice(0, 80)})`);
	await card.locator('button', { hasText: /^Stay$/ }).click();
	await h.sleep(1200);
	h.check((await placeOf(crate)) !== null && (await levelName()) === nameBefore && !(await card.isVisible().catch(() => false)), 'Stay: the card goes, the scene stays');
	await pulse();
	await h.sleep(1500);
	h.check(!(await card.isVisible().catch(() => false)) && (await placeOf(crate)) !== null, 'a second pulse right after does not ask again (one question per scene per 20 s)');
	await h.sleep(20000);
	await pulse();
	await h.travelGo(page, 'Elsewhere PC');
	await h.eventually(() => placeOf(crate), (v) => v === null, 'Go, pressed by the person: the Travel node opens the other scene', 30000);
	await h.eventually(backups, (n) => n === 1, 'the never-saved scene it left is kept in Sessions', 15000);
	// back to a scene with the pad and the crate for the rows below is not needed: section 4 only starts and refuses

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. never on top of a Play, never with somebody else connected ===');
	await page.evaluate(() => window.__tp.test.v1.playMode.requestPlay({ flat: true }));
	await h.eventually(locked, (v) => v === true, 'the person started Play by hand', 10000);
	const onTop = await call('play_mode', { do: 'check' });
	h.check(/already running/.test(err(onTop)) && (await locked()) === true, `a check on top of the person's Play is refused, their Play goes on (${short(onTop)})`);
	await h.leavePlay(A);
	await h.eventually(locked, (v) => v !== true, 'the person left Play', 10000);
	const B = await h.setupPage(browser, 'B');
	await h.connect(B, A);
	const shared = await call('play_mode', { do: 'check' });
	h.check(/nobody else is connected/.test(err(shared)) && (await locked()) !== true, `with B connected the check is refused and nothing starts (${short(shared)})`);

	await h.finish(browser);
});
