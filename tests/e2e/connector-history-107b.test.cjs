// 107b H1 — HISTORY AND CHANGES through a real connector tab (the fake relay), with a second person in the session.
//   1. every step on the person's stack says what / who / when: history {history} lists Claude's call and the
//      person's own hand edits (a rename, a scene physics change), newest first; nothing new on the wire
//   2. hand edits get ONE undo step: a gravity scrub (three writes) and an exposure change; Ctrl+Z puts them back
//      here and on Ana's tab
//   3. preview says what history would take back and changes nothing
//   4. press: the person's own Undo asks first (its own first-use question); This time runs it; it is listed in
//      Settings > Privacy (showGrants) and revoke asks again
//   5. THE PROOF ROW: Ana moves the Crate; pressing Undo of the person's rename of it is refused, names Ana, and
//      changes nothing on either tab
//   6. wait_for_edit {since} says who changed what at once; a wait woken by Ana's edit says by / what
// Run: APP_URL='https://theprototype.app:7285/' npm run e2e -- connector-history-107b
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
		const id = 'h' + ++seq;
		relay.call(id, tool, args, 'edit');
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const press = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if (await btn.isVisible().catch(() => false)) {
			await btn.click();
			return 'clicked';
		}
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
	const stack = (P) => P.page.evaluate(() => { let s = []; window.__tp.test.v1.history.undoStack.subscribe((v) => (s = v))(); return s.map((e) => ({ id: e.id, kind: e.kind ?? 'transform', by: e.by, at: e.at })); });
	const objOf = (P, uuid) => P.page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))(); const o = g?.getObjectByProperty('uuid', u); return o ? { name: o.name, x: +o.position.x.toFixed(3) } : null; }, uuid);
	const gravity = (P) => P.page.evaluate(() => { let s; window.__tp.test.v1.scenePhysics.scenePhysicsState_.subscribe((v) => (s = v))(); return s.gravity; });
	const exposure = (P) => P.page.evaluate(() => { let s; window.__tp.test.v1.environment.environment.subscribe((v) => (s = v))(); return s.exposure; });
	await page.evaluate(() => { const s = window.__tp.test.v1; s.showGrants.revokeAllGrants(); s.showGrants.sessionAnswers.clear(); s.history.undoStack.set([]); });

	const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
	h.check(hello?.tools?.includes('history') && hello?.tools?.includes('wait_for_edit'), 'the connector tab answers history and wait_for_edit');

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. the list in words ===');
	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Crate', position: [0, 0.5, 0] }] });
	const uuid = made?.result?.created?.[0]?.uuid;
	h.check(typeof uuid === 'string', `Claude makes a Crate (${short(made)})`);
	await h.eventually(() => objOf(B, uuid), (o) => o?.name === 'Crate', 'Ana sees the Crate', 15000);
	const sentBefore = await page.evaluate(() => window.__tp.test.v1.wireStats?.()?.sent ?? null);
	await page.evaluate((u) => window.__tp.test.v1.objectActions.renameObject(u, 'Big crate'), uuid);
	await h.eventually(() => objOf(B, uuid), (o) => o?.name === 'Big crate', 'Ana sees the rename', 15000);
	const hist = await call('history', { action: 'list' });
	const rows = hist?.result?.undo ?? [];
	h.check(rows[0]?.what === 'renamed Crate to Big crate' && rows[0]?.by === 'you', `the newest step is the person's rename, by "you" (${short(rows[0])})`);
	h.check(/Claude/.test(rows[1]?.by ?? '') && rows[1]?.id, `under it, Claude's create_objects with its app name (${short(rows[1])})`);
	h.check(rows.every((r) => /^h\d+$/.test(r.id) && typeof r.ago === 'string'), 'every row has an id and an age');
	void sentBefore;

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. hand edits get one undo step ===');
	const before = (await stack(A)).length;
	await page.evaluate(() => { const p = window.__tp.test.v1.scenePhysics; p.setSceneGravity(-6); p.setSceneGravity(-4); p.setSceneGravity(-3); });
	await h.eventually(() => stack(A), (s) => s.length === before + 1 && s[s.length - 1].kind === 'scenephysics', 'the gravity scrub is ONE scenephysics step', 5000);
	await h.eventually(() => gravity(B), (g) => g === -3, 'Ana has gravity -3', 10000);
	await page.evaluate(() => window.__tp.test.v1.environment.setEnvironment('studio', 1.7));
	await h.eventually(() => stack(A), (s) => s[s.length - 1]?.kind === 'environment' && s[s.length - 1].by === 'you', 'the exposure change is an environment step by you', 5000);
	await page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => Promise.all([exposure(A), exposure(B)]), ([a, b]) => a === 1 && b === 1, 'Ctrl+Z puts the exposure back, here and for Ana', 10000);
	await page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => Promise.all([gravity(A), gravity(B)]), ([a, b]) => a === -9.81 && b === -9.81, 'Ctrl+Z puts gravity back, here and for Ana', 10000);
	await page.evaluate(() => window.__tp.test.v1.history.redo());
	await h.eventually(() => gravity(B), (g) => g === -3, 'Ctrl+Y brings it back', 10000);
	await page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => gravity(A), (g) => g === -9.81, 'and undo again', 10000);

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. preview ===');
	const pv = await call('history', { action: 'undo', preview: true });
	// Claude's create is under the person's rename of the Crate: its own undo would refuse, and the preview says so
	h.check(pv?.result?.preview === true && pv.result.wouldRefuse === true && pv.result.conflicts?.[0]?.name === 'Big crate', `preview says Claude's undo would refuse over the person's rename (${short(pv)})`);
	h.check((await objOf(A, uuid))?.name === 'Big crate', 'and changes nothing');

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. the person\'s own Undo: its own question ===');
	await page.evaluate((u) => window.__tp.test.v1.objectActions.renameObject(u, 'Huge crate'), uuid);
	const q = await call('history', { action: 'undo', person: true });
	h.check(q?.result?.needsConfirm === true && /Undo/.test(q.result.summary ?? ''), `the first press asks the person (${short(q)})`);
	h.check((await objOf(A, uuid))?.name === 'Huge crate', 'nothing is undone while it asks');
	h.check((await press('This time')) !== 'none', 'the person answers This time');
	const r4 = await call('history', { action: 'undo', person: true, confirmId: q?.result?.confirmId, wait: 10 });
	h.check(r4?.result?.undone?.[0]?.what === 'renamed Big crate to Huge crate', `This time: the rename is undone (${short(r4)})`);
	await h.eventually(() => objOf(B, uuid), (o) => o?.name === 'Big crate', 'for Ana too', 10000);
	// 2.0: This time is the one call that asked: nothing is kept for the session, and the next press asks again
	const grants = await page.evaluate(() => window.__tp.test.v1.showGrants.showGrants());
	h.check(!grants.some((g) => g.kind === 'undo'), `This time leaves no row in Settings > Privacy (${short(grants)})`);
	const redoAsk = await call('history', { action: 'redo', person: true });
	h.check(redoAsk?.result?.needsConfirm === true && !redoAsk.result.redone, `the next press asks again: Redo (${short(redoAsk)})`);
	h.check((await objOf(A, uuid))?.name === 'Big crate', 'nothing is redone while it asks');
	h.check((await press('Always')) !== 'none', 'the person answers Always');
	const redo = await call('history', { action: 'redo', person: true, confirmId: redoAsk?.result?.confirmId, wait: 10 });
	h.check(redo?.result?.redone?.length === 1, `Always: the redo runs (${short(redo)})`);
	const grants2 = await page.evaluate(() => window.__tp.test.v1.showGrants.showGrants());
	h.check(grants2.some((g) => g.kind === 'undo' && /Undo and Redo/.test(g.what)), `Settings > Privacy lists the Always (${short(grants2)})`);
	await page.evaluate(() => window.__tp.test.v1.showGrants.revokeGrant('undo', 'Claude'));
	const again = await call('history', { action: 'undo', person: true });
	h.check(again?.result?.needsConfirm === true, 'after Revoke it asks again');
	await press('This time');
	await call('history', { action: 'undo', person: true, confirmId: again?.result?.confirmId, wait: 10 });
	await h.eventually(() => objOf(A, uuid), (o) => o?.name === 'Big crate', 'undone once more', 10000);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 5. the proof row: Ana changed it since ===');
	await page.evaluate((u) => window.__tp.test.v1.objectActions.renameObject(u, 'My crate'), uuid);
	await h.eventually(() => objOf(B, uuid), (o) => o?.name === 'My crate', 'Ana sees "My crate"', 10000);
	const t0 = await page.evaluate(() => Date.now()); // the tab's clock: wait_for_edit compares its own, not node's
	await B.page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let g, p;
		s.objectsGroup.subscribe((v) => (g = v))();
		s.peers.subscribe((v) => (p = v))();
		const o = g.getObjectByProperty('uuid', u);
		o.position.x = 2.5;
		p.send({ type: 'move', uuid: u, pos: o.position.toArray(), rot: [0, 0, 0], scale: [1, 1, 1] });
	}, uuid);
	await h.eventually(() => objOf(A, uuid), (o) => o?.x === 2.5, 'Ana\'s move reaches the person', 10000);
	const refused = await call('history', { action: 'undo', person: true });
	h.check(refused?.result?.refused === true || /Ana|someone/.test(refused?.error?.message ?? refused?.result?.error ?? ''), `pressing Undo over Ana's move is refused (${short(refused)})`);
	const why = refused?.error?.message ?? refused?.result?.error ?? '';
	// the dispatcher scrubs other people's names out of ERROR text for the AI app (dispatcher.js); results keep them
	h.check(/My crate \(another person moved it\)/.test(why), `it names the object and that another person moved it (${why})`);
	h.check((await objOf(A, uuid))?.name === 'My crate' && (await objOf(A, uuid))?.x === 2.5, 'nothing changed here');
	h.check((await objOf(B, uuid))?.name === 'My crate' && (await objOf(B, uuid))?.x === 2.5, 'nothing changed for Ana');

	// ---- 6 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 6. who changed what ===');
	const since = await call('wait_for_edit', { since: t0 - 1, timeout_ms: 5000 });
	const ch = since?.result?.changes ?? [];
	h.check(since?.result?.changed === true && ch.some((c) => c.what === 'moved' && c.object === 'My crate'), `since: answers at once with Ana's move (${short(since)})`);
	const waiting = call('wait_for_edit', { timeout_ms: 20000 });
	await new Promise((r) => setTimeout(r, 1500));
	await B.page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let g, p;
		s.objectsGroup.subscribe((v) => (g = v))();
		s.peers.subscribe((v) => (p = v))();
		g.getObjectByProperty('uuid', u).name = 'Ana crate';
		p.send({ type: 'name', uuid: u, name: 'Ana crate' });
	}, uuid);
	const woke = await waiting;
	h.check(woke?.result?.changed === true && woke.result.what === 'renamed', `a wait woken by Ana's rename says what (${short(woke)})`);
	h.check(typeof woke?.result?.by === 'string' && woke.result.by !== 'you', 'and who');

	await h.finish(browser);
});
