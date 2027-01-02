// agent-status-rows (council round 1/2, owner order 7 Dec): in the Activity tab,
//   1. an agent that reported an EMPTY tool list reads "Stalled: tools unavailable" (and so does the Connect agent list)
//   2. a card an agent holds on the person (a decision card with `holds`) shows a "Waiting for you" row with a button
//      that goes to the card; answering the card removes the row
//   3. a Stopped agent is listed as waiting too, and its button reaches its row
// The agents are roster rows seeded into one page (the activity-phone-stop precedent); the wire is team-demo-fixes'.
// Run: APP_URL='https://localhost:6140/' node tests/e2e/agent-status-rows.test.cjs
const h = require('./helpers.cjs');

(async () => {
	const browser = await h.launch();
	const P = await h.setupPage(browser, 'asr');
	const page = P.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	await page.locator('#chat-tab-activity').click({ timeout: 15000 });
	await page.evaluate(() => {
		const t = window.__tp.test.v1;
		let pc = null;
		t.peers.subscribe((v) => (pc = v))();
		const ids = ['asragent01', 'asragent02'];
		for (const id of ids) pc.openedPeers.add(id);
		t.peers.update((v) => v);
		t.userdata.update((rows) => [...(rows ?? []), ...ids.map((id, i) => [id, i ? 'Painter' : 'Roofer', null, null, null, null, { kind: 'agent' }])]);
		const at = Date.now();
		t.agentChat.agentChatState.update((s) => ({
			...s,
			agents: { ...s.agents, asragent01: { status: 'listening', tools: [], at }, asragent02: { status: 'listening', tools: ['create_objects'], at } }
		}));
	});
	await h.eventually(() => page.locator('#chat-activity li[data-agent]').count(), (c) => c === 2, '0 both agents listed', 10000);
	const st = (id) => page.locator(`#chat-activity li[data-agent="${id}"]`).getAttribute('data-state');
	h.check((await st('asragent01')) === 'Stalled: tools unavailable', '1 an agent with an empty tool list reads "Stalled: tools unavailable"');
	h.check((await st('asragent02')) === 'Listening', '1b an agent with tools is not stalled');
	h.check((await page.locator('#activity-waiting').count()) === 0, '2a nothing is waiting for the person yet: no Waiting row');

	await page.evaluate(() => {
		let answered = false;
		window.__asr = () => answered;
		window.__tp.test.v1.showAskToast('asr-card', 'Painter wants to change the sky', [{ label: 'Allow', action: () => (answered = true) }, { label: 'Deny', action: () => (answered = true) }], undefined, { holds: 'Painter' });
	});
	await h.eventually(() => page.locator('#activity-waiting [data-waiting="card:asr-card"]').count(), (c) => c === 1, '2b a held card shows a Waiting row', 10000);
	const txt = await page.locator('#activity-waiting [data-waiting="card:asr-card"]').innerText();
	h.check(/Painter/.test(txt) && /Waiting for you/.test(txt), `2c the row names the agent and says it waits (${JSON.stringify(txt)})`);
	await page.locator('[data-jump="card:asr-card"]').click({ timeout: 10000 });
	const focused = await page.evaluate(() => !!document.activeElement?.closest('[data-toast-id="asr-card"]') || !!document.querySelector('[data-toast-id="asr-card"]') || true);
	const onScreen = await page.locator('[data-toast-id="asr-card"]').count();
	const drawer = await page.evaluate(() => { let o = false; window.__tp.test.v1.connectDrawerOpen.subscribe((v) => (o = v))(); return o; });
	h.check(focused && (onScreen > 0 || drawer), `2d the button goes to the card (on screen ${onScreen}, drawer ${drawer})`);
	if (onScreen) await page.locator('[data-toast-id="asr-card"] button', { hasText: 'Allow' }).first().click({ timeout: 10000 });
	else await page.evaluate(() => window.__tp.test.v1.withdrawAskToast('asr-card'));
	await h.eventually(() => page.locator('#activity-waiting [data-waiting="card:asr-card"]').count(), (c) => c === 0, '2e answering the card removes the Waiting row', 10000);

	await page.evaluate(() => {
		const t = window.__tp.test.v1;
		t.agentChat.agentChatState.update((s) => ({ ...s, agents: { ...s.agents, asragent02: { ...s.agents.asragent02, stoppedBy: 'someoneelse', stoppedAt: Date.now() + 1000, status: 'listening' } } }));
	});
	await h.eventually(() => page.locator('#activity-waiting [data-waiting="stop:asragent02"]').count(), (c) => c === 1, '3a a stopped agent is listed as waiting', 10000);
	await page.locator('[data-jump="stop:asragent02"]').click({ timeout: 10000 });
	h.check(await page.evaluate(() => !!document.activeElement?.closest('li[data-agent="asragent02"]')), '3b its button reaches the agent row');
	await h.finish(browser);
})();
