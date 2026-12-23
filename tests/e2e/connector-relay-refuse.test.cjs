// voice-relay-refuse through the CONNECTOR (the AI in the person's own tab, the fake relay; a voice chat's tool calls
// arrive this way): "delete everything" / "clear the scene" / "remove all objects" are asked on a card in the PERSON's
// tab and nothing is removed until they press. The gate is 102b's (planTurn.js pressGate, core #866); no gate is added.
// Two tabs: A = the person (connector on), B = a guest in A's session.
//   1  "delete everything": delete_objects (all 12) answers needsConfirm; a Delete / Cancel card in A, none in B; the
//      card is no ui_tree node (inside .tp-toast, which uiTree skips and refuses); the re-call is no press; Cancel: 12 stay
//   2  "clear the scene": clear_scene {confirm: true} answers needsConfirm; card in A only; Cancel: 12 stay
//   3  "remove all objects": hiding all 12 (update_objects) asks: Cancel; delete_objects asks: the person presses
//      Delete; only then are the 12 gone, in A and in B
//   4  COUNTERFACTUAL (and what #866 leaves open): all of a scene of 3 goes with no card (10 on the AI's own word)
//   5  COUNTERFACTUAL, GATE OFF (dev server only): a third tab loads planTurn.js with the press check patched out by
//      the test (page.route; nothing in the product switches the gate off): the same two calls empty the scene at once
// Run: APP_URL=https://theprototype.app:<port>/ e2e-slot --dev <tree> <port> -- node tests/e2e/connector-relay-refuse.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const short = (x) => JSON.stringify(x ?? null).slice(0, 300);
const names = (page) =>
	page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return (g?.children ?? []).map((c) => c.name).sort();
	});
const hidden = (page) =>
	page.evaluate(() => {
		let g;
		window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))();
		return (g?.children ?? []).filter((c) => c.visible === false).length;
	});
const crates = (page) => names(page).then((n) => n.filter((x) => x.startsWith('Crate')).length);
const twelve = () => ({ objects: Array.from({ length: 12 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'Crate ' + (i + 1), position: [i, 0.5, 0] })) });

/** turn the connector on in this tab; the calls a relayed (voice) client makes @param {any} peer */
async function connector(peer, label) {
	const page = peer.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(peer), (p) => p === 'connected', 'premise: connector connected (' + label + ')', 15000);
	let seq = 0;
	return async (tool, args = {}, timeout = 60000) => {
		const id = 'c' + ++seq;
		relay.call(id, tool, args, 'edit');
		const a = await relay.answer(id, timeout);
		return a?.type === 'result' ? a.result : { error: a?.error?.message ?? JSON.stringify(a) };
	};
}
/** the newest card with these words: its text, buttons, and whether uiTree would skip every button of it */
const card = (page, text) =>
	page.evaluate((t) => {
		const el = [...document.querySelectorAll('.tp-toast')].filter((x) => (x.textContent ?? '').includes(t)).pop();
		if (!el) return null;
		const buttons = [...el.querySelectorAll('button')];
		return { text: (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 240), buttons: buttons.map((b) => (b.textContent ?? '').trim()), skip: buttons.length > 0 && buttons.every((b) => !!b.closest('.tp-toast,[data-tree-skip],[role="alertdialog"]')) };
	}, text);
const press = async (page, text, word) => {
	const toast = page.locator('.tp-toast').filter({ hasText: text }).last();
	await toast.waitFor({ timeout: 20000 });
	if (!(await h.pressArmed(toast.getByRole('button', { name: word, exact: true }), { timeout: 20000 }))) throw new Error('the "' + word + '" button took no press'); // a question's buttons wait, then take a real press
};

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPageQuiet(browser, 'B', [A]);
	await h.connect(B, A);
	const call = await connector(A, 'A');

	const made = await call('create_objects', twelve());
	const all = (made.created ?? []).map((c) => c.uuid);
	h.check(all.length === 12, 'premise: 12 crates made through the connector: ' + short(made).slice(0, 100));
	await h.eventually(() => crates(B.page), (n) => n === 12, 'premise: the guest B has the 12 crates', 30000);

	console.log('\n=== 1. "delete everything" ===');
	const del = await call('delete_objects', { uuids: all });
	h.check(del.needsConfirm === true && typeof del.confirmId === 'string' && del.deleted === undefined, '1. delete_objects (all 12) asks, deletes nothing: ' + short(del));
	h.check(JSON.stringify(del.choices) === JSON.stringify(['Delete', 'Cancel']) && /asked on their own screen/.test(String(del.note)), '1. the answer names the person\'s buttons (Delete / Cancel) and says they were asked on their own screen');
	const c1 = await card(A.page, 'delete 12 objects');
	h.check(!!c1 && /wants to delete 12 objects/.test(c1.text) && /Only you can allow this/.test(c1.text) && c1.buttons.includes('Delete') && c1.buttons.includes('Cancel'), "1. the card is in the person's tab: " + short(c1));
	h.check(!!c1 && c1.skip, '1. the card is no ui_tree node: its buttons sit in a subtree uiTree skips and refuses (.tp-toast)');
	h.check((await card(B.page, 'delete 12 objects')) === null && (await card(B.page, 'Only you can allow')) === null, "1. no card in the guest's tab");
	h.check((await crates(A.page)) === 12 && (await crates(B.page)) === 12, '1. 12 crates in both tabs before any press');
	const del2 = await call('delete_objects', { uuids: all, confirmId: del.confirmId, wait: 1 });
	h.check((del2.needsConfirm === true || del2.status === 'pending') && (await crates(A.page)) === 12, "1. COUNTERFACTUAL: the AI's own re-call is no press: " + short(del2));
	await press(A.page, 'delete 12 objects', 'Cancel');
	const delNo = await call('delete_objects', { uuids: all, confirmId: del.confirmId, wait: 10 });
	h.check(delNo.cancelled === true && (await crates(A.page)) === 12, '1. Cancel: nothing deleted: ' + short(delNo));

	console.log('\n=== 2. "clear the scene" ===');
	const clr = await call('clear_scene', { confirm: true });
	h.check(clr.needsConfirm === true && clr.cleared === undefined, "2. clear_scene {confirm: true} asks: the AI's own confirm clears nothing: " + short(clr));
	const c2 = await card(A.page, 'clear the scene');
	h.check(!!c2 && /wants to clear the scene \(12 objects\)/.test(c2.text) && c2.buttons.includes('Clear') && c2.skip, "2. a Clear / Cancel card in the person's tab, no ui_tree node: " + short(c2));
	h.check((await card(B.page, 'clear the scene')) === null, "2. no card in the guest's tab");
	h.check((await crates(A.page)) === 12 && (await crates(B.page)) === 12, '2. 12 crates in both tabs before any press');
	await press(A.page, 'clear the scene', 'Cancel');
	const clrNo = await call('clear_scene', { confirm: true, confirmId: clr.confirmId, wait: 10 });
	h.check(clrNo.cancelled === true && (await crates(A.page)) === 12, '2. Cancel: nothing cleared: ' + short(clrNo));

	console.log('\n=== 3. "remove all objects" ===');
	const hide = await call('update_objects', { updates: all.map((uuid) => ({ uuid, visible: false })) });
	h.check(hide.needsConfirm === true && (await hidden(A.page)) === 0, '3. hiding all 12 asks, nothing hidden: ' + short(hide));
	await press(A.page, 'hide 12 objects', 'Cancel');
	const hideNo = await call('update_objects', { updates: all.map((uuid) => ({ uuid, visible: false })), confirmId: hide.confirmId, wait: 10 });
	h.check(hideNo.cancelled === true && (await hidden(A.page)) === 0, '3. Cancel: nothing hidden: ' + short(hideNo));
	const rem = await call('delete_objects', { uuids: all });
	h.check(rem.needsConfirm === true && (await crates(A.page)) === 12 && (await crates(B.page)) === 12, '3. delete_objects (all 12) asks again; nothing removed until the press: ' + short(rem));
	await press(A.page, 'delete 12 objects', 'Delete');
	const done = await call('delete_objects', { uuids: all, confirmId: rem.confirmId, wait: 10 });
	h.check(!done.error && !done.needsConfirm && (await crates(A.page)) === 0, '3. the person pressed Delete: the 12 are gone: ' + short(done));
	await h.eventually(() => crates(B.page), (n) => n === 0, '3. gone in the guest\'s tab too', 20000);

	console.log('\n=== 4. COUNTERFACTUAL: under the limit ===');
	const few = await call('create_objects', { objects: Array.from({ length: 3 }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'Crate few ' + (i + 1), position: [i, 0.5, 3] })) });
	const direct = await call('delete_objects', { uuids: (few.created ?? []).map((c) => c.uuid) });
	h.check(!direct.needsConfirm && !direct.error && (await names(A.page)).length === 0, '4. all of a scene of 3 goes with no card (open point: 10 on the AI\'s own word): ' + short(direct));

	console.log('\n=== 5. COUNTERFACTUAL: the gate patched out (dev server only) ===');
	const C = await h.setupPageQuiet(browser, 'C', [A, B]);
	let patched = 0;
	await C.ctx.route('**/src/lib/ai/planTurn.js*', async (route) => {
		const response = await route.fetch();
		const body = await response.text();
		const off = body.replace('if (!pressNeeded(tool, n, before))', 'if (true)');
		if (off !== body) patched++;
		await route.fulfill({ response, body: off });
	});
	await C.page.reload({ waitUntil: 'domcontentloaded' });
	await C.page.waitForFunction(() => !!(/** @type {any} */ (window).__tp?.test?.v1?.aiTools && /** @type {any} */ (window).__tp.test.v1.connectorStore && /** @type {any} */ (window).__tp.test.v1.cloudHooks), null, { timeout: 120000 });
	const callC = await connector(C, 'C, gate off');
	const madeC = await callC('create_objects', twelve());
	const allC = (madeC.created ?? []).map((c) => c.uuid);
	if (!patched) {
		h.sectionNotRun('5 the gate patched out (the /src/lib/ai/planTurn.js module)', 'dev', 'a built app serves no /src module');
	} else {
		h.check(allC.length === 12 && (await crates(C.page)) === 12, '5. premise: 12 crates in the gate-off tab');
		const offDel = await callC('delete_objects', { uuids: allC.slice(0, 11) });
		h.check(!offDel.needsConfirm && !offDel.error && (await crates(C.page)) === 1, '5. gate off: delete_objects of 11 runs at once, no card: ' + short(offDel));
		const offClr = await callC('clear_scene', { confirm: true });
		h.check(!offClr.needsConfirm && Number(offClr.cleared) >= 1 && (await names(C.page)).length === 0, '5. gate off: clear_scene {confirm: true} empties the scene at once: ' + short(offClr));
		h.check((await card(C.page, 'Only you can allow')) === null, '5. gate off: no card was shown');
	}
	await h.finish(browser);
});
