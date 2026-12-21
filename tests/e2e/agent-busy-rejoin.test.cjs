// plan 90, a person RECONNECTS while an agent's task is under way. A (a person, the host), B (an agent page) and
// C (a person, guest) in one session, one box X.
//   1  B marks X busy (a task in progress); C sees the marker
//   2  C closes its tab; while it is gone B moves X and updates its status (its last marker change)
//   3  C comes back in a new tab (no markers) and sees B's marker on X again (handed over when the link opens), holds B's move,
//      and is asked "Edit anyway?" before it may select X
//   4  B ends the task (busy: false): the marker is gone on C and A, and C selects X without a question
// Counterfactual: remove the busy hand-over when a link opens (wire/handshake.js, busyHooks.sendTo): row 3 goes red.
// Run: APP_URL=... node tests/e2e/agent-busy-rejoin.test.cjs
const h = require('./helpers.cjs');

const short = (x) => JSON.stringify(x ?? null).slice(0, 240);
const dbg = (page) => page.evaluate(() => window.__tp.test.v1.lockHeld.busyHooks.debug?.() ?? null);
const markedBy = (d, peer, u) => ((d?.remote ?? []).find((r) => r[0] === peer)?.[1] ?? []).includes(u);
const dialog = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.confirmDialog.confirmDialog.subscribe((d) => r(d ? { title: d.title, message: d.message } : null))()));
const selected = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.selectedObjects.subscribe((l) => r(l.length === 1 ? l[0] : l.length ? 'many' : null))()));
const exec = (page, tool, args) => page.evaluate(([t, a]) => window.tpAgent.exec(t, a), [tool, args]);
const xOf = (page, u) =>
	page.evaluate((x) => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => {
		const o = g?.getObjectByProperty('uuid', x);
		r(o ? Math.round(o.position.x * 100) / 100 : null);
	})()), u);
const openPeers = (page) => page.evaluate(() => new Promise((r) => window.__tp.test.v1.peers.subscribe((pc) => r([...(pc?.openedPeers ?? [])]))())).catch(() => []);

h.run(async () => {
	const browser = await h.launch({ args: [...h.GPU_ARGS] });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B', { storage: { agentApi: '1' } });
	const C = await h.setupPage(browser, 'C');
	await B.page.waitForFunction(() => !!window.tpAgent, null, { timeout: 30000 });
	await h.connect(B, A);
	await h.connect(C, A);
	await h.eventually(() => B.page.evaluate(() => window.tpAgent.status().joined), (j) => j === true, 'B (agent page) joined A', 20000);

	const X = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		s.commandsHandler.sceneCommand('/create box');
		await new Promise((r) => setTimeout(r, 300));
		const g = await new Promise((r) => s.objectsGroup.subscribe(r)());
		const u = g.children[g.children.length - 1].uuid;
		s.objectActions.deselectObject();
		return u;
	});
	for (const P of [B, C]) await h.eventually(() => xOf(P.page, X), (v) => v !== null, (P === B ? 'B' : 'C') + ' has the box', 20000);
	h.check((await selected(A.page)) !== X, 'premise: nobody holds X');

	console.log('\n=== 1. B marks X ===');
	const m1 = await exec(B.page, 'update_objects', { updates: [{ uuid: X }], busy: { label: 'Tower', progress: 0.3, status: 'walls' } });
	h.check((m1?.marked ?? []).includes(X), '1. update_objects busy marks X: ' + short(m1));
	await h.eventually(() => dbg(C.page), (d) => markedBy(d, B.id, X), "1. C sees B's marker on X", 10000);

	console.log('\n=== 2. C closes its tab while B works ===');
	const Cid = C.id;
	await C.page.close();
	await h.eventually(() => openPeers(A.page), (l) => !l.includes(Cid), '2. premise: A sees C gone', 60000);
	const moved = await exec(B.page, 'update_objects', { updates: [{ uuid: X, position: [4, 0.5, 0] }], busy: { label: 'Tower', progress: 0.7, status: 'roof' } });
	h.check(!!moved && !moved.error, '2. B moves X and updates its status while C is away: ' + short(moved));
	await h.eventually(() => xOf(A.page, X), (v) => v === 4, "2. A holds B's move", 10000);
	// nothing B does after this point changes its markers: the only way C can learn of them is the hand-over at link open
	await A.page.waitForTimeout(1500);

	console.log('\n=== 3. C comes back in a new tab ===');
	const C2 = await h.setupPage(browser, 'C2');
	h.check(((await dbg(C2.page))?.remote ?? []).length === 0, '3. premise: the new tab starts with no markers');
	await h.connect(C2, A);
	await h.eventually(() => xOf(C2.page, X), (v) => v === 4, "3. C holds B's move made while it was away", 30000);
	await h.eventually(() => dbg(C2.page), (d) => (d?.remote ?? []).some((r) => r[1].includes(X)), "3. C sees the agent's marker on X again", 15000);
	await C2.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), X);
	await h.eventually(() => dialog(C2.page), (d) => !!d, '3. C is asked before editing X', 5000);
	const d3 = await dialog(C2.page);
	h.check(/Edit anyway\?$/.test(d3?.message ?? ''), '3. the ask is Edit anyway: ' + short(d3));
	await C2.page.evaluate(() => window.__tp.test.v1.confirmDialog.resolveConfirm(false));
	await C2.page.waitForTimeout(300);
	h.check((await selected(C2.page)) !== X, '3. Leave it: X stays unselected on C');

	console.log('\n=== 4. B ends the task ===');
	const e4 = await exec(B.page, 'update_objects', { updates: [{ uuid: X }], busy: false });
	h.check(!e4?.error, '4. busy: false answers: ' + short(e4));
	for (const [P, who] of [[A, 'A'], [C2, 'C']])
		await h.eventually(() => dbg(P.page), (d) => !(d?.remote ?? []).some((r) => r[1].includes(X)), `4. the marker is gone on ${who}`, 10000);
	await C2.page.evaluate((u) => window.__tp.test.v1.objectActions.selectObject(u), X);
	await h.eventually(() => selected(C2.page), (u) => u === X, '4. C selects X', 5000);
	h.check((await dialog(C2.page)) === null, '4. without a question');
	await C2.page.evaluate(() => window.__tp.test.v1.objectActions.deselectObject());

	await h.finish(browser);
});
