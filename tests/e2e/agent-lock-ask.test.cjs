// decision-toasts-sweep-2 (claude:9 row 2): AN AGENT PAGE THAT HOLDS A LOCK MUST NOT STRAND A PERSON.
// A (a person, the host) asks to take control of an object B (an agent page) holds. On B the ask is an offer of kind
// take-control: the agent answers it through its own API (pending_offers / accept_offer). Unanswered for 60 s, the lock
// goes to the person who asked (a person outranks an agent's lock).
//   1  B holds X; A asks; B's pending_offers lists the ask as answerable, kind take-control, Approve / Deny
//   2  the agent answers Deny through accept_offer: A is told no and B still holds X
//   3  A asks again and the agent does not answer: before 60 s B still holds X; after it, B has let go, A holds X,
//      and the offer is gone from B's list
const h = require('./helpers.cjs');

const locks = (page) =>
	page.evaluate(() => new Promise((r) => window.__tp.test.v1.lockedObjects.subscribe((l) => r(l.map((x) => [...x])))()));
const has = (l, peer, uuid) => l.some((x) => x[0] === peer && x[1] === uuid);
const toasts = (page) =>
	page.evaluate(() => new Promise((r) => window.__tp.test.v1.toastStore.subscribe((t) => r(t.map((x) => (typeof x === 'string' ? x : x.text))))()));
const short = (x) => JSON.stringify(x).slice(0, 240);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B', { storage: { agentApi: '1' } });
	await B.page.waitForFunction(() => !!window.tpAgent, null, { timeout: 30000 });
	await h.connect(B, A);
	await h.eventually(() => B.page.evaluate(() => window.tpAgent.status().joined), (j) => j === true, 'B (the agent page) joined A', 20000);

	const X = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 300));
		s.objectActions.deselectObject();
		const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
		return g.children[g.children.length - 1].uuid;
	});
	await h.eventually(
		() => B.page.evaluate((u) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(!!g?.getObjectByProperty('uuid', u)))()), X),
		(v) => v,
		'B has the box'
	);

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. the ask is the agent\'s offer ===');
	await B.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), X);
	await h.eventually(() => locks(A.page), (l) => has(l, B.id, X), '1. A sees B holding X');
	await A.page.evaluate((u) => window.__tp.test.v1.lockControl.requestControl(u), X);
	const listed = async () => (await B.page.evaluate(() => window.tpAgent.pendingOffers())).find((o) => /asks to control/.test(o.text));
	await h.eventually(listed, (o) => !!o, '1. B lists the take-control ask', 15000);
	const o1 = await listed();
	h.check(o1?.answerable === true && o1.kind === 'take-control' && (o1.actions ?? []).join() === 'Approve,Deny', '1. answerable, kind take-control, Approve / Deny: ' + short(o1));
	const viaTool = await B.page.evaluate(() => window.tpAgent.exec('pending_offers', {}));
	const toolRow = (viaTool?.offers ?? []).find((o) => /asks to control/.test(o.text ?? ''));
	h.check(toolRow?.answerable === true && toolRow.kind === 'take-control', '1. pending_offers (the tool) lists it, answerable: ' + short(viaTool));

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. the agent answers Deny ===');
	const deny = await B.page.evaluate((id) => window.tpAgent.exec('accept_offer', { id, action: 'Deny' }), o1?.id);
	h.check(deny?.ok === true, '2. accept_offer Deny: ' + short(deny));
	await h.eventually(() => toasts(A.page), (t) => t.some((x) => /Control request denied/.test(x)), '2. A is told no', 10000);
	h.check(has(await locks(A.page), B.id, X), '2. B still holds X');
	h.check(!(await listed()), '2. the answered offer is gone from B\'s list');

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. unanswered for 60 s: the person gets the lock ===');
	await A.page.waitForTimeout(3500); // the holder takes one request per asker and object per 3 s
	// the page's clock: the limit is the app's own timer, and the test process's clock can run slow or jump beside it (WSL)
	const pageNow = () => A.page.evaluate(() => performance.now());
	const t0 = await pageNow();
	await A.page.evaluate((u) => window.__tp.test.v1.lockControl.requestControl(u), X);
	await h.eventually(listed, (o) => !!o, '3. B lists the second ask', 15000);
	await A.page.evaluate(() => new Promise((r) => setTimeout(r, 55000)));
	// 55 s after this ask (and over 60 s after the answered first one, whose wait must not count)
	h.check(has(await locks(A.page), B.id, X), '3. 55 s on, B still holds X (' + Math.round(((await pageNow()) - t0) / 1000) + ' s)');
	await h.eventually(() => locks(A.page), (l) => !has(l, B.id, X), '3. after 60 s B has let go of X', 40000);
	const after = Math.round(((await pageNow()) - t0) / 1000);
	h.check(after >= 59, '3. released no earlier than 60 s after the ask (' + after + ' s)');
	await h.eventually(() => locks(B.page), (l) => has(l, A.id, X), '3. and A holds X (B sees A\'s lock)', 15000);
	h.check(!(await listed()), '3. the offer is gone from B\'s list');

	await h.finish(browser);
});
