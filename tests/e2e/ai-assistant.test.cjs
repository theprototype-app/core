// AI scene assistant (roadmap #10, A8). Drives the assistant against a MOCKED
// OpenAI-compatible endpoint (page.route -> canned SSE tool_calls) and asserts:
//   1. a prompt creates the objects locally,
//   2. it BROADCASTS the standard replicated messages (create/color/move) so peers
//      rebuild the same scene — captured via a send stub (the receive path itself is
//      the existing create/color/move/delete handlers, covered by other two-peer
//      suites; the public cloud is too flaky to gate this feature's suite on),
//   3. ONE undo removes the whole batch (the aibatch history kind) and broadcasts
//      the deletes, and redo restores + re-broadcasts.
// Also checks the Settings AI section renders and the backquote pill shows.
const h = require('./helpers.cjs');

const BASE = 'https://theprototype.app:5173/mock-ai/v1';

const ev = (obj) => 'data: ' + JSON.stringify(obj) + '\n\n';
const ARGS = JSON.stringify({
	objects: [
		{ kind: 'primitive', primitive: 'Box', color: '#ff0000', position: [0, 0.5, 0], name: 'RedBox1' },
		{ kind: 'primitive', primitive: 'Box', color: '#ff0000', position: [2, 0.5, 0], name: 'RedBox2' },
		{ kind: 'primitive', primitive: 'Box', color: '#ff0000', position: [4, 0.5, 0], name: 'RedBox3' }
	]
});
const TOOL_SSE =
	ev({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'create_objects', arguments: '' } }] } }] }) +
	ev({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ARGS } }] } }] }) +
	ev({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
	'data: [DONE]\n\n';
const DONE_SSE =
	ev({ choices: [{ delta: { content: 'Done — created 3 red boxes.' } }] }) +
	ev({ choices: [{ delta: {}, finish_reason: 'stop' }] }) +
	'data: [DONE]\n\n';

const count = (peer) =>
	peer.page.evaluate(
		() => new Promise((r) => window.__tp.test.v1.objectsGroup.subscribe((g) => r(g ? g.children.length : 0))())
	);

// Capture every message the app tries to broadcast (proves replication without
// depending on the public PeerJS cloud). Wraps the live PeerConnection.send.
const captured = (peer) => peer.page.evaluate(() => window.__captured || []);

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');

	await A.page.route('**/mock-ai/v1/chat/completions', (route) => {
		const body = route.request().postData() || '';
		const followup = body.includes('"role":"tool"');
		route.fulfill({ status: 200, contentType: 'text/event-stream', body: followup ? DONE_SSE : TOOL_SSE });
	});
	await A.page.route('**/mock-ai/v1/models', (route) =>
		route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'mock' }] }) })
	);

	// Configure the provider.
	await A.page.evaluate((base) => {
		window.__tp.test.v1.aiProviders.addAiProvider({ preset: 'custom', label: 'Mock', baseUrl: base, apiKey: 'test', model: 'mock' });
		window.__tp.test.v1.aiProviders.setAiEnabled(true);
	}, BASE);
	h.check(await A.page.evaluate(() => window.__tp.test.v1.aiProviders.aiReady()), 'provider configured -> aiReady() true');

	// Settings AI section + backquote pill.
	await A.page.evaluate(() => {
		window.__tp.test.v1.settingsSection.set('ai');
		window.__tp.test.v1.settingsOpen.set(true);
	});
	// 59 T4: the 'ai' deep link lands on Tools & connections, the provider is a Chat providers row. Settings loads
	// ToolsHub in a lazy chunk on its first open (Settings.svelte), so WAIT for the section; a fixed 400 ms read it
	// before the chunk landed on a loaded slot (red 11/1 on v1.89.0 untouched: the test, sweep-2). A red says what was there.
	const chat = A.page.locator('#settings-main [data-tool-section="chat"]').first();
	const shown = await chat.waitFor({ state: 'visible', timeout: 20000 }).then(() => true, () => false);
	const there = shown
		? ''
		: await A.page.evaluate(() => ({
				main: !!document.querySelector('#settings-main'),
				sections: [...document.querySelectorAll('#settings-main [data-tool-section]')].map((e) => e.getAttribute('data-tool-section')),
				heading: document.querySelector('#settings-main h2, #settings-main h3')?.textContent?.trim() ?? null
			}));
	h.check(shown, `Settings -> Tools & connections renders the Chat providers section${shown ? '' : ' (after 20 s: ' + JSON.stringify(there) + ')'}`);
	await A.page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	await A.page.waitForTimeout(200);
	// The pill is rendered by AiAssistant.svelte from its OWN static import of the
	// providers/appStore modules; on an HMR-churned dev server the __stores hook can
	// be a second module instance, so seed persisted state then reload to one
	// instance (see helpers.freshReload). aiProviders + aiEnabled persist; the pill
	// toggle is session-only so it's set AFTER the reload.
	await h.freshReload(A);
	await A.page.evaluate(() => window.__tp.test.v1.aiPromptBarOpen.set(true));
	await A.page.waitForTimeout(300);
	h.check(await A.page.locator('.ai-pill').first().isVisible(), 'backquote prompt pill shows');
	await A.page.evaluate(() => window.__tp.test.v1.aiPromptBarOpen.set(false));

	// Install a broadcast-capture stub on the live peer instance.
	await A.page.evaluate(() => {
		window.__captured = [];
		let inst;
		window.__tp.test.v1.peers.subscribe((p) => (inst = p))();
		if (inst && !inst.__wrapped) {
			const orig = inst.send.bind(inst);
			inst.send = (m) => {
				try {
					window.__captured.push(m);
				} catch (e) {}
				return orig(m);
			};
			inst.__wrapped = true;
		}
	});

	const base0 = await count(A);

	// Run the prompt (awaits the whole tool loop).
	await A.page.evaluate(async () => {
		await window.__tp.test.v1.aiAssistant.runPrompt('make three red boxes in a row');
	});

	await h.eventually(() => count(A), (n) => n === base0 + 3, 'prompt created 3 boxes locally');

	// first box is red (executor set the color)
	const red = await A.page.evaluate(
		() =>
			new Promise((r) =>
				window.__tp.test.v1.objectsGroup.subscribe((g) => {
					const box = g.children.find((c) => c.material && c.material.color);
					r(box ? box.material.color.getHexString() : null);
				})()
			)
	);
	h.check(red === 'ff0000', 'created box is red');

	// broadcast the standard replicated messages so peers rebuild it
	const msgs = await captured(A);
	const typeCount = (t) => msgs.filter((m) => m && m.type === t).length;
	h.check(msgs.filter((m) => m && m.type === 'object' && m.made === true).length === 3, 'broadcast 3 new objects (replicated)');
	h.check(typeCount('color') === 3, 'broadcast 3 color messages');
	h.check(typeCount('move') >= 3, 'broadcast move messages for placement');

	// One undo reverts the WHOLE batch (aibatch) and broadcasts the deletes.
	const beforeUndo = (await captured(A)).length;
	await A.page.evaluate(() => window.__tp.test.v1.history.undo());
	await h.eventually(() => count(A), (n) => n === base0, 'one undo removed all 3 (single aibatch step)');
	const undoMsgs = (await captured(A)).slice(beforeUndo);
	h.check(undoMsgs.filter((m) => m && m.type === 'delete').length === 3, 'undo broadcast 3 deletes');

	// Redo restores them and re-broadcasts the objects.
	const beforeRedo = (await captured(A)).length;
	await A.page.evaluate(() => window.__tp.test.v1.history.redo());
	await h.eventually(() => count(A), (n) => n === base0 + 3, 'redo restored 3 boxes');
	const redoMsgs = (await captured(A)).slice(beforeRedo);
	h.check(redoMsgs.filter((m) => m && m.type === 'object').length >= 3, 'redo re-broadcast the objects');

	await h.finish(browser);
});
