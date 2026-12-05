// 102b-agent-plan through the CONNECTOR (the AI in the person's own tab, the fake relay): the card is the person's own,
// with OK / Change / No, pressed by a real click.
//   1  undo_last {plan}: a card reads the plan as one sentence with OK / Change / No; Change answers change, nothing done
//   2  OK opens the turn; 2 calls; plain undo_last takes both back; a person's own edit made meanwhile stays
//   3  No: nothing done, no turn (undo_last then takes back one call, as before)
//   4  clear_scene {confirm: true}: a Clear / Cancel card; the AI's re-call is no press; Clear clears
// Run: APP_URL='https://localhost:8045/' node tests/e2e/connector-plan-102b.test.cjs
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
	const call = async (tool, args = {}, timeout = 60000) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit');
		const a = await relay.answer(id, timeout);
		return a?.type === 'result' ? a.result : { error: a?.error?.message ?? JSON.stringify(a) };
	};
	const short = (x) => JSON.stringify(x ?? null).slice(0, 300);
	const names = () =>
		page.evaluate(() => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			return (g?.children ?? []).map((c) => c.name).sort();
		});
	const mk = (name, x) => call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name, position: [x, 0.5, 0] }] });
	/** a real click on the newest card that says `text` */
	const press = async (text, word) => {
		const toast = page.locator('.tp-toast').filter({ hasText: text }).last();
		await toast.waitFor({ timeout: 20000 });
		await toast.getByRole('button', { name: word, exact: true }).click({ timeout: 20000 });
	};

	console.log('\n=== 1. the plan card, Change ===');
	const plan = { request: 'two posts', add: ['Post A', 'Post B'] };
	const a1 = await call('undo_last', { plan });
	h.check(a1.needsConfirm === true && /plans, for "two posts", to add 2 objects \(Post A, Post B\)\.$/.test(String(a1.say)), '1. the plan asks, one sentence: ' + short(a1));
	const card = page.locator('.tp-toast').filter({ hasText: 'for "two posts"' }).last();
	await card.waitFor({ timeout: 20000 });
	const buttons = await card.getByRole('button').allInnerTexts();
	h.check(['OK', 'Change', 'No'].every((b) => buttons.map((x) => x.trim()).includes(b)), '1. the card has OK / Change / No: ' + short(buttons));
	await press('for "two posts"', 'Change');
	const c1 = await call('undo_last', { plan, confirmId: a1.confirmId, wait: 10 });
	h.check(c1.change === true && (await names()).length === 0, '1. Change: answered, nothing done: ' + short(c1));

	console.log('\n=== 2. OK, a turn, one undo; the person edits meanwhile ===');
	const a2 = await call('undo_last', { plan });
	await press('for "two posts"', 'OK');
	const ok = await call('undo_last', { plan, confirmId: a2.confirmId, wait: 10 });
	h.check(ok.ok === true && ok.turn === 'Before: two posts', '2. OK opens the turn: ' + short(ok));
	await mk('Post A', 0);
	// the person adds their own chair meanwhile (the tab's own hand: the objectActions path, not the AI's)
	await page.evaluate(() => window.__tp.test.v1.aiTools.executeAiTool('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'My chair', position: [-3, 0.5, 0] }] }));
	await mk('Post B', 1);
	const back = await call('undo_last', {});
	h.check(back.turn === 'Before: two posts' && back.count === 2, '2. plain undo_last takes the whole turn back (2 calls): ' + short(back));
	const after2 = await names();
	h.check(!after2.includes('Post A') && !after2.includes('Post B') && after2.includes('My chair'), "2. the posts are gone, the person's chair stays: " + short(after2));

	console.log('\n=== 3. No ===');
	const a3 = await call('undo_last', { plan: { request: 'a fence', add: ['Fence'] } });
	await press('for "a fence"', 'No');
	const no = await call('undo_last', { plan: { request: 'a fence', add: ['Fence'] }, confirmId: a3.confirmId, wait: 10 });
	h.check(no.cancelled === true, '3. No: cancelled: ' + short(no));
	await mk('Lone', 5);
	const u3 = await call('undo_last', {});
	h.check(!u3.turn && (u3.count === 1 || (u3.undone ?? []).length === 1), '3. with no open turn, undo_last is one call, as before: ' + short(u3));

	console.log('\n=== 4. clear_scene waits for Clear ===');
	await mk('Keep', 0);
	const clr = await call('clear_scene', { confirm: true });
	h.check(clr.needsConfirm === true, "4. the AI's own confirm asks: " + short(clr));
	const again = await call('clear_scene', { confirm: true, confirmId: clr.confirmId, wait: 1 });
	h.check(again.needsConfirm === true || again.status === 'pending', '4. COUNTERFACTUAL: the re-call is no press: ' + short(again));
	h.check((await names()).includes('Keep'), '4. nothing cleared before the press');
	await press('clear the scene', 'Clear');
	const done = await call('clear_scene', { confirm: true, confirmId: clr.confirmId, wait: 10 });
	h.check(Number(done.cleared) >= 2 && (await names()).length === 0, '4. Clear: the scene is empty: ' + short(done));

	await h.finish(browser);
});
