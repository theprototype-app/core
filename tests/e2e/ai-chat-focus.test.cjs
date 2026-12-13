// fix-ai-chat-focus (1.89.1 candidate) — TYPING IN THE AI CHAT SURVIVES AN AGENT AT WORK.
// Owner bug: while the person types in the Assistant composer, a connected AI that changes the viewport (creates or
// moves objects, changes the selection, moves the camera, opens a panel) took the focus away and typing stopped
// mid-word. The agent side runs through the in-tab connector (the fake relay the connector-* suites use).
// After EACH agent step: the composer still has the focus, the caret is where the person left it, and every
// character typed so far (before, and straight after, the step) is in the field.
// Consent / permission asks are NOT part of this row: their focus rule is theirs (grants are given before typing).
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'f' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const short = (x) => JSON.stringify(x ?? null).slice(0, 200);
	const answer = (label) => page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label);
	/** ask once, answer Always, so the typed part below meets no ask */
	const grant = async (tool, args) => {
		const first = await call(tool, args);
		if (!first?.result?.needsConfirm) return first;
		await answer('Always');
		return call(tool, { ...args, confirmId: first.result.confirmId, wait: 10 });
	};

	// ---- grants + a scene, before anyone types ------------------------------------------------------------------
	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Seed', position: [0, 0.5, 0] }] });
	const seed = made?.result?.created?.[0]?.uuid;
	h.check(!!seed, `premise: a box to work on (${short(made)})`);
	await grant('show', { action: 'select', select: { uuids: [seed] } });
	await grant('show', { action: 'panel', panel: { name: 'Explorer' } });
	await grant('show', { action: 'panel', panel: { name: 'Explorer', state: 'close' } });
	await grant('show', { action: 'camera', camera: { position: [6, 4, 6], target: [0, 0, 0] } });
	await page.evaluate(() => window.__tp.test.v1.selectedObjects?.set?.([]));
	await page.waitForTimeout(2200); // the camera's one-move-per-2-s pace

	// every focus loss of the composer, with the stack that caused it (diagnostic, not a check)
	await page.evaluate(() => {
		const w = /** @type {any} */ (window);
		w.__focusLog = [];
		const note = (kind) => function (/** @type {any} */ ...a) {
			const input = document.querySelector('#ai-assistant-window input[type="text"]');
			if (input && document.activeElement === input && this !== input)
				w.__focusLog.push(kind + ' ' + (this?.id || this?.tagName) + '\n' + new Error().stack.split('\n').slice(2, 9).join('\n'));
			return kind === 'focus' ? HTMLElement.prototype.__f.apply(this, a) : HTMLElement.prototype.__b.apply(this, a);
		};
		HTMLElement.prototype.__f = HTMLElement.prototype.focus;
		HTMLElement.prototype.__b = HTMLElement.prototype.blur;
		HTMLElement.prototype.focus = note('focus');
		HTMLElement.prototype.blur = note('blur');
		document.addEventListener('focusout', (e) => {
			const t = /** @type {any} */ (e.target);
			if (t?.matches?.('#ai-assistant-window input[type="text"]'))
				w.__focusLog.push('focusout -> ' + ((/** @type {any} */ (e.relatedTarget))?.id || (/** @type {any} */ (e.relatedTarget))?.tagName || 'nothing') + ' disabled=' + t.disabled + ' connected=' + t.isConnected);
		}, true);
	});

	// ---- open the Assistant and start typing ---------------------------------------------------------------------
	const input = page.locator('#ai-assistant-window input[type="text"]');
	if (!(await input.isVisible().catch(() => false))) await page.locator('#ai-hud-button').click();
	await input.waitFor({ state: 'visible', timeout: 15000 });
	await input.click();
	let typed = '';
	const type = async (s) => {
		await page.keyboard.type(s, { delay: 15 });
		typed += s;
	};
	await type('make ');
	const state = () =>
		page.evaluate(() => {
			const el = /** @type {HTMLInputElement | null} */ (document.querySelector('#ai-assistant-window input[type="text"]'));
			const a = /** @type {any} */ (document.activeElement);
			return { focused: !!el && a === el, active: a?.id || a?.tagName || null, value: el?.value ?? null, caret: el?.selectionStart ?? null, disabled: !!el?.disabled };
		});
	const s0 = await state();
	h.check(s0.focused && s0.value === typed, `premise: the composer has the focus and the text (${short(s0)})`);

	/** run one agent step mid-word, then keep typing: focus, caret and every character must hold */
	const step = async (label, run, word) => {
		await type(word.slice(0, 2));
		const r = await run();
		await page.waitForTimeout(700); // let the viewport, the selection and any panel settle
		const mid = await state();
		await type(word.slice(2) + ' ');
		await page.waitForTimeout(150);
		const end = await state();
		h.check(mid.focused, `${label}: the composer keeps the focus (active ${mid.active}, ${short(r)})`);
		h.check(mid.focused && mid.caret === (mid.value ?? '').length, `${label}: the caret stays at the end of what was typed (caret ${mid.caret}, length ${(mid.value ?? '').length})`);
		h.check(end.value === typed, `${label}: every typed character is in the field (${JSON.stringify(end.value)} vs ${JSON.stringify(typed)})`);
		if (!end.focused || end.value !== typed) {
			// put the person back where they were, so the next step measures only itself
			await input.click();
			await page.evaluate((t) => {
				const el = /** @type {HTMLInputElement} */ (document.querySelector('#ai-assistant-window input[type="text"]'));
				el.value = t;
				el.dispatchEvent(new Event('input', { bubbles: true }));
				el.setSelectionRange(t.length, t.length);
			}, typed);
		}
	};

	await step('create objects', () => call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'Ball', position: [2, 0.5, 0] }, { kind: 'primitive', primitive: 'Cone', name: 'Hat', position: [-2, 0.5, 0] }] }), 'three');
	await step('move objects', () => call('update_objects', { objects: [{ uuid: seed, position: [1, 2, -1] }] }), 'red');
	await step('change the selection', () => call('show', { action: 'select', select: { uuids: [seed] } }), 'boxes');
	await step('clear the selection', () => call('show', { action: 'select', select: { mode: 'clear' } }), 'please');
	await step('move the camera', () => call('show', { action: 'camera', camera: { position: [8, 5, 8], target: [0, 0, 0] } }), 'near');
	await step('open a panel', () => call('show', { action: 'panel', panel: { name: 'Explorer' } }), 'the');
	await step('delete objects', () => call('delete_objects', { uuids: [seed] }), 'door');

	let log = await page.evaluate(() => /** @type {any} */ (window).__focusLog);
	console.log('focus log, connector (' + log.length + '):\n' + log.slice(0, 12).join('\n---\n'));

	// ---- 2. an agent in the session (the agent page, window.tpAgent), the composer addressed to it --------------
	console.log('\n=== 2. an agent peer at work while the person types to it ===');
	const B = await h.setupPage(browser, 'B', { storage: { agentApi: '1' } });
	await h.connect(B, A);
	await h.eventually(() => B.page.evaluate(() => !!window.tpAgent?.status?.().joined), (v) => v === true, 'the agent joined', 40000);
	await B.page.evaluate(() => window.tpAgent.chatStatus('listening', { mode: 'mcp' }));
	await page.locator(`#ai-target option[value="a:${B.id}"]`).waitFor({ state: 'attached', timeout: 15000 });
	await page.selectOption('#ai-target', `a:${B.id}`);
	const toAgent = page.locator('#ai-assistant-window input[aria-label^="Message"]');
	await toAgent.waitFor({ state: 'visible', timeout: 15000 });
	const heard = B.page.evaluate(() => window.tpAgent.nextMessage(60000, 'focus'));
	await toAgent.fill('add some boxes');
	await page.locator('#ai-send').click();
	const msg = await heard;
	h.check(!!msg, `premise: the agent heard the request (${short(msg?.text ?? msg)})`);
	await B.page.evaluate(() => window.tpAgent.chatStatus('working', { mode: 'mcp' }));
	await toAgent.click();
	typed = '';
	await type('and ');
	const agent = (tool, args) => B.page.evaluate(([t, a]) => window.tpAgent.exec(t, a), [tool, args]);
	let made2 = null;
	await step('agent: create objects', async () => (made2 = await agent('create_objects', { objects: [{ type: 'box', name: 'AgentBox', position: [3, 0.5, 3] }, { type: 'sphere', name: 'AgentBall', position: [-3, 0.5, 3] }] })), 'then');
	const ab = made2?.created?.[0]?.uuid ?? made2?.result?.created?.[0]?.uuid;
	await step('agent: move objects', () => agent('update_objects', { objects: [{ uuid: ab, position: [3, 2, -3] }] }), 'paint');
	await step('agent: a progress line', () => B.page.evaluate((to) => window.tpAgent.reply({ to, text: 'Two boxes so far.', final: false }), A.id), 'them');
	await step('agent: delete objects', () => agent('delete_objects', { uuids: [ab] }), 'blue');
	await step('agent: its answer', () => B.page.evaluate((to) => window.tpAgent.reply({ to, text: 'Done.', final: true }), A.id), 'thanks');

	// ---- 3. the Assistant itself at work (a provider's tool calls) while the person types the next message ------
	console.log('\n=== 3. the Assistant runs tools while the person types the next message ===');
	const ev = (o) => 'data: ' + JSON.stringify(o) + '\n\n';
	const toolSse = (name, args) =>
		ev({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_' + name, type: 'function', function: { name, arguments: '' } }] } }] }) +
		ev({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: JSON.stringify(args) } }] } }] }) +
		ev({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) + 'data: [DONE]\n\n';
	const sayDone = ev({ choices: [{ delta: { content: 'Done.' } }] }) + ev({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n';
	const PLAN = [
		toolSse('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'AsstBox', position: [0, 0.5, 4] }] }),
		toolSse('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'AsstBall', position: [2, 0.5, 4] }] }),
		toolSse('create_objects', { objects: [{ kind: 'primitive', primitive: 'Cone', name: 'AsstCone', position: [-2, 0.5, 4] }] }),
		sayDone
	];
	let turn = 0;
	await page.route('**/mock-ai/v1/chat/completions', async (route) => {
		const n = turn++;
		const body = PLAN[Math.min(n, PLAN.length - 1)];
		// the model thinking: time to type; the SECOND turn is long, so the run is surely still going when Enter is pressed
		await new Promise((r) => setTimeout(r, n === 1 ? 4000 : 900));
		await route.fulfill({ status: 200, contentType: 'text/event-stream', body }).catch(() => {});
	});
	await page.route('**/mock-ai/v1/models', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'mock' }] }) }));
	const pid = await page.evaluate((base) => {
		const p = window.__tp.test.v1.aiProviders;
		p.addAiProvider({ preset: 'custom', label: 'Mock', baseUrl: base, apiKey: 'test', model: 'mock' });
		p.setAiEnabled(true);
		let id = null;
		p.aiActiveProvider.subscribe((v) => (id = v))();
		return id;
	}, h.URL.replace(/\/+$/, '') + '/mock-ai/v1');
	await page.selectOption('#ai-target', `p:${pid}`);
	await input.waitFor({ state: 'visible', timeout: 15000 });
	await input.fill('make three things');
	await input.press('Enter');
	await h.eventually(() => page.evaluate(() => { let b; window.__tp.test.v1.aiAssistant?.aiBusy?.subscribe((v) => (b = v))(); return b ?? null; }), (b) => b !== false, 'the Assistant is working', 5000);
	// no click: the person is already in the field (Enter just sent from it); a click would also wait behind the held model turn
	typed = '';
	const watch = [];
	const userTurns = () => page.evaluate(() => { let m = []; window.__tp.test.v1.aiAssistant.aiMessages.subscribe((v) => (m = v))(); return m.filter((x) => x.role === 'user').length; });
	const usersBefore = await userTurns();
	let enterMid = null;
	let busyBefore = null;
	for (const word of ['and ', 'then ', 'make ', 'it ', 'red ']) {
		await type(word);
		watch.push({ ...(await state()), busy: await page.evaluate(() => { let b; window.__tp.test.v1.aiAssistant.aiBusy.subscribe((v) => (b = v))(); return b; }), turns: turn });
		if (word === 'then ') {
			busyBefore = await page.evaluate(() => { let b; window.__tp.test.v1.aiAssistant.aiBusy.subscribe((v) => (b = v))(); return b; });
			// Enter while the Assistant works: nothing is sent, the words stay for after the run
			await page.keyboard.press('Enter');
			enterMid = {
				...(await state()),
				users: await userTurns(),
				busy: await page.evaluate(() => { let b; window.__tp.test.v1.aiAssistant.aiBusy.subscribe((v) => (b = v))(); return b; }),
				stop: await page.locator('#ai-assistant-window button', { hasText: /^\s*Stop\s*$/ }).isVisible().catch(() => false),
				send: await page.locator('#ai-send').count()
			};
		}
		await page.waitForTimeout(500);
	}
	const after3 = await state();
	h.check(watch.every((s) => s.busy === true) && watch[watch.length - 1].turns >= 2, `premise: every word was typed while the Assistant worked, after a tool ran (${short(watch.map((s) => s.busy + '@' + s.turns))})`);
	h.check(watch.every((s) => s.focused), `the composer kept the focus through the Assistant's run (${short(watch.map((s) => s.active + (s.disabled ? '/disabled' : '')))})`);
	h.check(busyBefore === true, `premise: the Assistant is still working when Enter is pressed (busy ${busyBefore})`);
	h.check(enterMid?.value === 'and then ' && enterMid.focused, `Enter during the run keeps the typed text in the field, focused (${short(enterMid)})`);
	h.check(enterMid?.users === usersBefore && enterMid.busy === true, `Enter during the run sends nothing: no new user turn, the Assistant still busy (${enterMid?.users} vs ${usersBefore} user turns, busy ${enterMid?.busy})`);
	h.check(enterMid?.stop === true && enterMid.send === 0, `the send button still shows busy: Stop in its place, no Send (stop ${enterMid?.stop}, #ai-send x${enterMid?.send})`);
	h.check(after3.value === typed, `every character typed during the run is in the field (${JSON.stringify(after3.value)} vs ${JSON.stringify(typed)})`);

	log = await page.evaluate(() => /** @type {any} */ (window).__focusLog);
	console.log('focus log, all (' + log.length + '):\n' + log.slice(0, 16).join('\n---\n'));
	await h.finish(browser);
});
