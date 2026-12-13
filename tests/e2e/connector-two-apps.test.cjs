// Connector calls keep their app's name when several apps are connected (two grants on one tab, the fake relay).
//   1. control: ChatGPT presses the person's Undo with no grant of its own -> it asks ("Let ChatGPT ..."), nothing undone
//   2. ChatGPT's press queued behind a slow call while Claude (Always for undo) calls next: ChatGPT's press still asks,
//      under ChatGPT's name, and nothing is undone
//   3. the same for a scene-wide look change (post effects, Always for Claude only): ChatGPT's queued call still asks
//   4. Claude's own queued press behind ChatGPT's call runs under Claude's Always (the grant is not lost either way),
//      and its undo step / log line carry Claude's name
//   5. a question is its asker's: another app is told Claude's id does not exist (before and after the answer), never
//      sees it in status, and cannot run Claude's answer; ids are random
//   6. a grant the tab was never told about asks as an unnamed AI app (no borrowed name, no borrowed Always)
//   7. history and checkpoints are each app's own: ChatGPT's undo takes back its own call and never Claude's; it
//      neither sees nor restores Claude's checkpoint
//   8. a standing answer never reads another app's question: Claude (Always for camera) presenting ChatGPT's id (or a
//      made-up one) on a person tool is refused as unknown, moves nothing, and ChatGPT's question stays its own
// Run: APP_URL='https://theprototype.app:7460/' npm run e2e -- connector-two-apps
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page, undefined, {
		connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
		connections: [
			{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] },
			{ id: 'g_2', client: 'ChatGPT', app: 'ChatGPT', scopes: ['session:read', 'session:edit'] }
		]
	});
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	/** send a call and return its id (no wait) */
	const send = (tool, args = {}, grant = 'g_1') => {
		const id = 't' + ++seq;
		relay.call(id, tool, args, 'edit', grant);
		return id;
	};
	const call = (tool, args = {}, grant = 'g_1', timeout = 60000) => relay.answer(send(tool, args, grant), timeout);
	const short = (x) => String(JSON.stringify(x)).slice(0, 320);
	const nameOf = (uuid) =>
		page.evaluate((u) => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			return g?.getObjectByProperty('uuid', u)?.name ?? null;
		}, uuid);
	const stackBy = () =>
		page.evaluate(() => {
			let s = [];
			window.__tp.test.v1.history.undoStack.subscribe((v) => (s = v))();
			return s.map((e) => String(e.by ?? ''));
		});
	const vignette = () =>
		page.evaluate(() => {
			const st = window.__tp.test.v1.scenePost.postStackFor('scene');
			return JSON.stringify((st?.effects ?? []).map((e) => e.kind));
		});
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
		// Claude holds Always for the person's Undo and for post effects; ChatGPT holds nothing
		s.showGrants.setAlways('undo', true, 'Claude');
		s.showGrants.setAlways('post', true, 'Claude');
	});
	const always = await page.evaluate(() => {
		const g = window.__tp.test.v1.showGrants;
		return { claudeUndo: g.alwaysAllowed('undo', 'Claude'), gptUndo: g.alwaysAllowed('undo', 'ChatGPT'), claudePost: g.alwaysAllowed('post', 'Claude'), gptPost: g.alwaysAllowed('post', 'ChatGPT') };
	});
	h.check(always.claudeUndo && always.claudePost && !always.gptUndo && !always.gptPost, 'setup: Always for Claude only ' + short(always));

	// a slow scene call that holds the tab's one-at-a-time queue: a look question of Claude's, waited on for 4 s
	const blocker = async (seconds = 4) => {
		const q = await call('set_sky', { exposure: 1.05 + seq / 1000 });
		const id = q?.result?.confirmId;
		if (!id) throw new Error('no sky question to wait on: ' + short(q));
		return send('set_sky', { confirmId: id, wait: seconds }, 'g_1');
	};

	// the person's own step to undo
	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Crate', position: [0, 0.5, 0] }] });
	const uuid = made?.result?.created?.[0]?.uuid;
	h.check(typeof uuid === 'string', 'a Crate to work on ' + short(made));
	await page.evaluate((u) => window.__tp.test.v1.objectActions.renameObject(u, 'Mine'), uuid);
	await h.eventually(() => nameOf(uuid), (n) => n === 'Mine', 'the person renamed it Mine', 5000);

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. control: ChatGPT alone asks ===');
	const c1 = await call('history', { action: 'undo', person: true }, 'g_2');
	h.check(c1?.result?.needsConfirm === true, '1. ChatGPT pressing Undo with no grant asks: ' + short(c1));
	const card = await page.evaluate(() => {
		let t = [];
		window.__tp.test.v1.toastStore.subscribe((v) => (t = v))();
		return t.filter((e) => e && typeof e === 'object').map((e) => String(e.text ?? '')).filter((x) => /Undo and Redo/.test(x));
	});
	h.check(card.length === 1 && /ChatGPT/.test(card[0]) && !/Claude/.test(card[0]), '1. the card on screen names ChatGPT: ' + short(card));
	h.check((await nameOf(uuid)) === 'Mine', '1. nothing undone');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. ChatGPT\'s press queued while Claude calls ===');
	const b2 = await blocker(4);
	const gpt = send('history', { action: 'undo', person: true }, 'g_2');
	const cl = send('status', {}, 'g_1');
	const gptA = await relay.answer(gpt, 30000);
	await relay.answer(b2, 30000);
	await relay.answer(cl, 30000);
	h.check(gptA?.result?.needsConfirm === true && !gptA?.result?.undone, '2. ChatGPT\'s queued press still asks (not run under Claude\'s Always): ' + short(gptA));
	h.check((await nameOf(uuid)) === 'Mine', '2. nothing undone: ' + (await nameOf(uuid)));
	// the same question (tool, arguments AND its words, "Let ChatGPT press your Undo…") comes back while it is open: so
	// this call was asked as ChatGPT, not as Claude (whose words would be a different question)
	h.check(gptA?.result?.confirmId === c1?.result?.confirmId && gptA?.result?.reused === true, '2. it is ChatGPT\'s own question from section 1: ' + short({ was: c1?.result?.confirmId, now: gptA?.result?.confirmId, reused: gptA?.result?.reused }));

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. a look change queued the same way ===');
	const post0 = await vignette();
	const b3 = await blocker(4);
	const gptPost = send('set_post', { effects: [{ kind: 'vignette' }] }, 'g_2');
	const cl3 = send('status', {}, 'g_1');
	const gp = await relay.answer(gptPost, 90000);
	await relay.answer(b3, 30000);
	await relay.answer(cl3, 30000);
	h.check(gp?.result?.needsConfirm === true && gp?.result?.allowedFor === undefined, '3. ChatGPT\'s queued post change still asks: ' + short(gp));
	await page.waitForTimeout(1500);
	h.check((await vignette()) === post0, '3. no post effect applied: ' + (await vignette()));

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. Claude\'s own queued press keeps Claude\'s grant and name ===');
	const b4 = await blocker(4);
	const clPress = send('history', { action: 'undo', person: true }, 'g_1');
	const gpt4 = send('status', {}, 'g_2');
	const cp = await relay.answer(clPress, 30000);
	await relay.answer(b4, 30000);
	await relay.answer(gpt4, 30000);
	h.check(Array.isArray(cp?.result?.undone) && cp.result.undone.length === 1 && !cp.result.needsConfirm, '4. Claude\'s queued press runs under Claude\'s Always: ' + short(cp));
	await h.eventually(() => nameOf(uuid), (n) => n === 'Crate', '4. the rename is undone', 5000);
	const by = await stackBy();
	h.check(!by.some((b) => /ChatGPT/.test(b)), '4. no undo step carries ChatGPT\'s name: ' + short(by));

	// ---- 5 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 5. a question belongs to the app that asked it ===');
	const camAt = async () => (await call('show', { action: 'panels' }, 'g_1'))?.result?.screen?.camera?.position ?? null;
	const near = (p) => Array.isArray(p) && Math.abs(p[0] - 4) < 0.2 && Math.abs(p[1] - 4) < 0.2 && Math.abs(p[2] - 4) < 0.2;
	const cam = { action: 'camera', camera: { position: [4, 4, 4], target: [0, 0, 0] } };
	const q5 = await call('show', cam, 'g_1');
	const id5 = q5?.result?.confirmId;
	h.check(q5?.result?.needsConfirm === true && typeof id5 === 'string', '5. Claude\'s camera move asks: ' + short(q5));
	h.check(/^p[0-9a-f]{32}$/.test(String(id5)), '5. its id cannot be guessed (128 random bits): ' + id5);
	const mineOpen = ((await call('status', {}, 'g_1'))?.result?.openQuestions ?? []).map((x) => x.confirmId);
	const theirsOpen = ((await call('status', {}, 'g_2'))?.result?.openQuestions ?? []).map((x) => x.confirmId);
	h.check(mineOpen.includes(id5), '5. Claude\'s status lists its own question: ' + short(mineOpen));
	h.check(!theirsOpen.includes(id5), '5. ChatGPT\'s status never lists Claude\'s question: ' + short(theirsOpen));
	const madeUp5 = await call('show', { ...cam, confirmId: 'p0123456789abcdef0123456789abcdef', wait: 0 }, 'g_2');
	const same = (r, id) => String(r?.error?.message ?? r?.error ?? '').replace(id, '<id>');
	const pre = await call('show', { ...cam, confirmId: id5, wait: 0 }, 'g_2');
	h.check(pre?.type === 'error' && same(pre, id5) === same(madeUp5, 'p0123456789abcdef0123456789abcdef'), '5. ChatGPT presenting Claude\'s id before the answer is refused as unknown: ' + short(pre));
	// the person answers Claude's card with their own button
	const pressed = await page.evaluate(() => {
		const cards = [...document.querySelectorAll('.tp-toast')].filter((n) => /Let Claude/.test(n.textContent || '') && /move your view/.test(n.textContent || ''));
		const b = [...(cards.at(-1)?.querySelectorAll('button') ?? [])].find((n) => /^\s*This time\s*$/.test(n.textContent || ''));
		/** @type {any} */ (b)?.click();
		return !!b;
	});
	h.check(pressed, '5. the person presses This time on Claude\'s card');
	await page.waitForTimeout(500);
	const post5 = await call('show', { ...cam, confirmId: id5, wait: 0 }, 'g_2');
	h.check(post5?.type === 'error' && post5?.result?.moved !== true && same(post5, id5) === same(madeUp5, 'p0123456789abcdef0123456789abcdef'), '5. ChatGPT presenting it after the answer is refused as unknown: ' + short(post5));
	h.check(!near(await camAt()), '5. ChatGPT\'s call moved nothing');
	const own5 = await call('show', { ...cam, confirmId: id5, wait: 5 }, 'g_1');
	h.check(own5?.result?.moved === true, '5. Claude reads its own answer and the move runs: ' + short(own5));
	const again5 = await call('show', { ...cam, confirmId: id5, wait: 0 }, 'g_2');
	h.check(again5?.type === 'error' && again5?.result?.alreadyApplied !== true, '5. ChatGPT is still refused afterwards (no result of Claude\'s): ' + short(again5));

	// ---- 6 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 6. a grant the tab was never told about is not the link\'s app ===');
	// the tab linked as Claude (g_1, Always for Undo); g_9 was never in its list (added later, or revoked while waiting)
	await page.evaluate((u) => window.__tp.test.v1.objectActions.renameObject(u, 'Again'), uuid);
	await h.eventually(() => nameOf(uuid), (n) => n === 'Again', '6. the person renamed it Again', 5000);
	const g9 = await call('history', { action: 'undo', person: true }, 'g_9');
	h.check(g9?.result?.needsConfirm === true && !g9?.result?.undone, '6. its press asks (no borrowed Always): ' + short(g9));
	h.check((await nameOf(uuid)) === 'Again', '6. nothing undone');
	const cardText = await page.evaluate(() => [...document.querySelectorAll('.tp-toast')].map((n) => n.textContent || '').filter((t) => /Undo and Redo/.test(t)).at(-1) ?? '');
	h.check(/Let (an )?AI app press/i.test(cardText) && !/Claude/.test(cardText), '6. the card names an AI app, not Claude: ' + cardText.slice(0, 120));
	// an undo question (the scene tools' path, not the person tools') is its asker's too: ChatGPT's from section 1
	const gptQ = c1?.result?.confirmId;
	const cross = await call('history', { action: 'undo', person: true, confirmId: gptQ, wait: 0 }, 'g_1');
	h.check(cross?.type === 'error' && /no question/.test(String(cross?.error?.message ?? '')), '6. Claude presenting ChatGPT\'s undo question is refused as unknown: ' + short(cross));
	h.check((await nameOf(uuid)) === 'Again', '6. still nothing undone');

	// ---- 7 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 7. history and checkpoints are each app\'s own ===');
	const exists = async (u) => (await nameOf(u)) !== null;
	const mk = async (name, grant) => (await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name, position: [2, 0.5, 0] }] }, grant))?.result?.created?.[0]?.uuid;
	const c7 = await mk('ClaudeBox', 'g_1');
	const g7 = await mk('ChatBox', 'g_2');
	h.check(typeof c7 === 'string' && typeof g7 === 'string', '7. one box from each app');
	await page.waitForTimeout(300);
	const u1 = await call('history', { action: 'undo' }, 'g_2');
	h.check(Array.isArray(u1?.result?.undone) && u1.result.undone.length === 1, '7. ChatGPT\'s history takes back one call: ' + short(u1));
	await h.eventually(() => exists(g7), (e) => e === false, '7. ChatGPT\'s own box is gone', 5000);
	h.check(await exists(c7), '7. Claude\'s box is still there');
	const u2 = await call('history', { action: 'undo' }, 'g_2');
	await page.waitForTimeout(500);
	h.check(Array.isArray(u2?.result?.undone) && u2.result.undone.length === 0, '7. nothing of ChatGPT\'s is left to undo: ' + short(u2));
	h.check(await exists(c7), '7. Claude\'s box survives ChatGPT\'s second undo');
	const cp7 = await call('history', { action: 'checkpoint', name: 'cp7' }, 'g_1');
	h.check(cp7?.result?.saved === true, '7. Claude saves a checkpoint: ' + short(cp7));
	await page.waitForTimeout(50);
	const c7b = await mk('ClaudeBox2', 'g_1');
	await page.waitForTimeout(300);
	const list7 = await call('history', { action: 'list', checkpoints: true }, 'g_2');
	h.check(Array.isArray(list7?.result?.checkpoints) && !list7.result.checkpoints.some((c) => c?.name === 'cp7'), '7. ChatGPT\'s list has no Claude checkpoint: ' + short(list7));
	const r7 = await call('history', { action: 'restore', name: 'cp7' }, 'g_2');
	h.check(!r7?.result?.restored && !/there are/.test(short(r7)), '7. ChatGPT cannot restore Claude\'s checkpoint: ' + short(r7));
	await page.waitForTimeout(500);
	h.check(await exists(c7b), '7. Claude\'s box made after the checkpoint is still there');
	const own7 = await call('history', { action: 'restore', name: 'cp7' }, 'g_1');
	h.check(own7?.result?.restored === 'cp7', '7. Claude restores its own checkpoint: ' + short(own7));
	await h.eventually(() => exists(c7b), (e) => e === false, '7. and its box made since is gone', 5000);

	// ---- 8 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 8. a standing answer never reads another app\'s question (the person tools\' path) ===');
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.showTool.showToolResetForTest();
		s.showGrants.setAlways('camera', true, 'Claude');
	});
	await page.waitForTimeout(2100);
	const cam8 = { action: 'camera', camera: { position: [5, 4, 5], target: [0, 0, 0] } };
	const near8 = (p) => Array.isArray(p) && Math.abs(p[0] - 5) < 0.2 && Math.abs(p[1] - 4) < 0.2 && Math.abs(p[2] - 5) < 0.2;
	const q8 = await call('show', cam8, 'g_2');
	const id8 = q8?.result?.confirmId;
	h.check(q8?.result?.needsConfirm === true && typeof id8 === 'string', '8. ChatGPT\'s camera move asks: ' + short(q8));
	await page.waitForTimeout(1200);
	const made8 = await call('show', { ...cam8, confirmId: 'p0123456789abcdef0123456789abcdef', wait: 0 }, 'g_1');
	h.check(made8?.type === 'error' && made8?.result?.moved !== true, '8. Claude (Always for camera) presenting a made-up id is refused: ' + short(made8));
	await page.waitForTimeout(1200);
	const cross8 = await call('show', { ...cam8, confirmId: id8, wait: 0 }, 'g_1');
	h.check(cross8?.type === 'error' && cross8?.result?.moved !== true && same(cross8, id8) === same(made8, 'p0123456789abcdef0123456789abcdef'), '8. Claude presenting ChatGPT\'s id is refused in the same words: ' + short(cross8));
	h.check(!near8(await camAt()), '8. neither call moved the view');
	const open8 = ((await call('status', {}, 'g_2'))?.result?.openQuestions ?? []).map((x) => x.confirmId);
	h.check(open8.includes(id8), '8. ChatGPT\'s question is still its own and open: ' + short(open8));
	await page.waitForTimeout(1200);
	const own8 = await call('show', { action: 'camera', camera: { position: [3, 4, 3], target: [0, 0, 0] } }, 'g_1');
	h.check(own8?.result?.moved === true, '8. Claude\'s own Always still works without an id: ' + short(own8));

	await h.finish(browser);
});
