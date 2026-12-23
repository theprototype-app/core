// 102b-agent-plan through the CONNECTOR (the AI in the person's own tab, the fake relay): the card is the person's own,
// with OK / Change / No, pressed by a real click.
//   1  history {plan}: a card reads the plan as one sentence with OK / Change / No; Change answers change, nothing done
//   2  OK opens the turn; 2 calls; plain history takes both back; a person's own edit made meanwhile stays
//   3  No: nothing done, no turn (history then takes back one call, as before)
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
		if (!(await h.pressArmed(toast.getByRole('button', { name: word, exact: true }), { timeout: 20000 }))) throw new Error('the "' + word + '" button took no press'); // a question's buttons wait, then take a real press
	};

	console.log('\n=== 1. the plan card, Change ===');
	const plan = { request: 'two posts', add: ['Post A', 'Post B'] };
	const a1 = await call('history', { action: 'plan', plan });
	h.check(a1.needsConfirm === true && /plans to add 2 objects \(Post A, Post B\), for "two posts"\.$/.test(String(a1.say)), '1. the plan asks, one sentence: ' + short(a1));
	const card = page.locator('.tp-toast').filter({ hasText: 'for "two posts"' }).last();
	await card.waitFor({ timeout: 20000 });
	const buttons = await card.getByRole('button').allInnerTexts();
	h.check(['OK', 'Change', 'No'].every((b) => buttons.map((x) => x.trim()).includes(b)), '1. the card has OK / Change / No: ' + short(buttons));
	await press('for "two posts"', 'Change');
	const c1 = await call('history', { action: 'plan', plan, confirmId: a1.confirmId, wait: 10 });
	h.check(c1.change === true && (await names()).length === 0, '1. Change: answered, nothing done: ' + short(c1));

	console.log('\n=== 2. OK, a turn, one undo; the person edits meanwhile ===');
	const a2 = await call('history', { action: 'plan', plan });
	await press('for "two posts"', 'OK');
	const ok = await call('history', { action: 'plan', plan, confirmId: a2.confirmId, wait: 10 });
	h.check(ok.ok === true && ok.turn === 'Before: two posts', '2. OK opens the turn: ' + short(ok));
	await mk('Post A', 0);
	// the person adds their own chair meanwhile (the tab's own hand: the objectActions path, not the AI's)
	await page.evaluate(() => window.__tp.test.v1.aiTools.executeAiTool('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'My chair', position: [-3, 0.5, 0] }] }));
	await mk('Post B', 1);
	const back = await call('history', { action: 'undo' });
	h.check(back.turn === 'Before: two posts' && back.count === 2, '2. plain history takes the whole turn back (2 calls): ' + short(back));
	const after2 = await names();
	h.check(!after2.includes('Post A') && !after2.includes('Post B') && after2.includes('My chair'), "2. the posts are gone, the person's chair stays: " + short(after2));

	console.log('\n=== 3. No ===');
	const a3 = await call('history', { action: 'plan', plan: { request: 'a fence', add: ['Fence'] } });
	await press('for "a fence"', 'No');
	const no = await call('history', { action: 'plan', plan: { request: 'a fence', add: ['Fence'] }, confirmId: a3.confirmId, wait: 10 });
	h.check(no.cancelled === true, '3. No: cancelled: ' + short(no));
	await mk('Lone', 5);
	const u3 = await call('history', { action: 'undo' });
	h.check(!u3.turn && (u3.count === 1 || (u3.undone ?? []).length === 1), '3. with no open turn, history is one call, as before: ' + short(u3));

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

	console.log('\n=== 5. what the AI removes adds up over its calls ===');
	const made = await call('create_objects', { objects: Array.from({ length: 12 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'Crate ' + (i + 1), position: [i, 0.5, 4] })) });
	const crates = (made.created ?? []).map((c) => c.uuid);
	h.check(crates.length === 12, 'premise: 12 crates: ' + short(made).slice(0, 80));
	const d6 = await call('delete_objects', { uuids: crates.slice(0, 6) });
	h.check(!d6.needsConfirm && Number(d6.deleted) === 6, '5. a first delete of 6 runs at once: ' + short(d6));
	const d12 = await call('delete_objects', { uuids: crates.slice(6) });
	h.check(d12.needsConfirm === true && (await names()).filter((n) => n.startsWith('Crate')).length === 6, '5. six more is 12 in all: the second delete asks, nothing deleted: ' + short(d12));
	const sum = page.locator('.tp-toast').filter({ hasText: 'It has already removed 6.' }).last();
	await sum.waitFor({ timeout: 20000 });
	h.check(/wants to delete 6 objects \(Crate 7, .*Crate 12\)\. It has already removed 6\. Only you can allow this\./.test(await sum.innerText()), '5. the card says what goes and what already went: ' + short(await sum.innerText()));
	await press('It has already removed 6.', 'Cancel');
	const d12no = await call('delete_objects', { uuids: crates.slice(6), confirmId: d12.confirmId, wait: 10 });
	h.check(d12no.cancelled === true && (await names()).filter((n) => n.startsWith('Crate')).length === 6, '5. Cancel: the six stay: ' + short(d12no));

	console.log('\n=== 6. hiding many is asked like a delete; a group counts with what is inside ===');
	const hid = await call('update_objects', { updates: crates.slice(6).map((uuid) => ({ uuid, visible: false })) });
	h.check(hid.needsConfirm === true, '6. hiding 6 after 6 removed asks: ' + short(hid));
	const shown = () =>
		page.evaluate(() => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
			return (g?.children ?? []).filter((c) => c.name.startsWith('Crate') && c.visible).length;
		});
	h.check((await shown()) === 6, '6. nothing hidden before the press');
	const recolor = await call('update_objects', { updates: crates.slice(6).map((uuid) => ({ uuid, color: '#aa3311' })) });
	h.check(!recolor.needsConfirm && (recolor.updated ?? []).length === 6, '6. COUNTERFACTUAL: an ordinary edit of the same six runs at once: ' + short(recolor).slice(0, 120));
	await press('wants to hide 6 objects', 'Hide');
	const hidden = await call('update_objects', { updates: [], confirmId: hid.confirmId, wait: 10 });
	h.check((hidden.updated ?? []).length === 6 && (await shown()) === 0, '6. Hide: the six the card named are hidden (the re-call\'s own list is not read): ' + short(hidden).slice(0, 160));
	const grp = await call('group_objects', { memberUuids: crates.slice(6), name: 'Crates' });
	const more = await call('create_objects', { objects: Array.from({ length: 6 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'Bin ' + (i + 1), position: [i, 0.5, 8], parentUuid: grp.groupUuid })) });
	h.check((more.created ?? []).length === 6 && typeof grp.groupUuid === 'string', 'premise: a group of 12: ' + short(grp).slice(0, 100));
	const dg = await call('delete_objects', { uuids: [grp.groupUuid] });
	h.check(dg.needsConfirm === true && (await names()).includes('Crates'), '6. deleting the one group of 12 asks: ' + short(dg));
	const gcard = page.locator('.tp-toast').filter({ hasText: 'wants to delete 13 objects' }).last();
	await gcard.waitFor({ timeout: 20000 });
	await press('wants to delete 13 objects', 'Cancel');

	console.log('\n=== 7. a plan lists what goes by uuid; the card shows the scene\'s own names ===');
	const byName = await call('history', { action: 'plan', plan: { request: 'tidy', delete: ['one old box'] } });
	h.check(!!byName.error && !byName.needsConfirm, '7. a plan that names what it deletes in its own words is refused: ' + short(byName));
	const p7 = { request: 'remove one old box', delete: [grp.groupUuid] };
	const a7 = await call('history', { action: 'plan', plan: p7 });
	h.check(/plans to delete 13 objects \(Crates and 12 more\), for "remove one old box"\.$/.test(String(a7.say)), '7. the card counts and names what really goes, first: ' + short(a7.say));
	await press('for "remove one old box"', 'OK');
	const ok7 = await call('history', { action: 'plan', plan: p7, confirmId: a7.confirmId, wait: 10 });
	const d7 = await call('delete_objects', { uuids: [grp.groupUuid] });
	h.check(ok7.ok === true && !d7.needsConfirm && !(await names()).includes('Crates'), '7. OK: the listed group goes with no second card: ' + short(d7));
	await mk('Late', 0);
	const big = await call('create_objects', { objects: Array.from({ length: 11 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'Other ' + (i + 1), position: [i, 0.5, 12] })) });
	const d7b = await call('delete_objects', { uuids: (big.created ?? []).map((c) => c.uuid) });
	h.check(d7b.needsConfirm === true, '7. the OK covered the listed objects, not 11 others: ' + short(d7b));
	await press('wants to delete 11 objects', 'Cancel');

	await h.finish(browser);
});
