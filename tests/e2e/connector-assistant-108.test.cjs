// 108 A1 — HAND A TASK TO THE PERSON'S OWN ASSISTANT through a real connector tab (the fake relay) and the real
// Assistant chat loop, with its AI provider STUBBED (page.route on a mock base: no real provider, no real key).
//   1. status.assistant; the tab answers show {action: "assistant"}; the first hand-over asks (kind assistant, its own question:
//      an "Allow everything" saved on 1.87.0 does not cover it); This time; the Assistant builds; the reply is data;
//      the whole hand-over is ONE undo step; review change 2: This time is not kept (no Privacy row)
//   3. (runs before 2) review change 2: the next hand-over asks again; Always; Settings > Privacy lists it. THE PROOF ROW:
//      an app without the play grant hands over "start Play": the Assistant is refused (asked) the same way the app is,
//      and Play does not start; a task that opens a refused surface is refused there; a hand-over cannot start one
//   2. THE PROOF ROW: both started at once: the second waits; undo takes back one hand-over, not half of each; the app's
//      own edit while a run goes is refused busy
//   4. THE PROOF ROW: under Always the on-screen line (the app, the first 120 characters, Stop) is there; review change 4:
//      another connection of the same app name cannot read this run's reply; review change 5: a hand-over while the tab is
//      in the background is refused and the run already going goes on; Stop ends the run and the undo step holds what
//      was done; the closing line stays (sticky, with its close button)
//   5. refusals: a task over 2,000 characters, a look-only connection, no provider; Revoke asks again; No; review change 3:
//      after No the next hand-over is refused without a card
//   6. review change 1 (no shared pin), two apps: ChatGPT (no play grant) hands over "start Play" while Claude holds Always
//      for play: the run's play_mode asks as ChatGPT and Play does not start; during ChatGPT's run Claude's read runs
//      (as Claude) and Claude's edit is refused busy
// One page, nothing asserted on a frame (drawing paused once the tab is connected). Holds live in a PAGE fetch wrapper,
// never in a route handler (a sleeping route handler stalls later clicks).
// Run: APP_URL='https://theprototype.app:7450/' npm run e2e -- connector-assistant-108
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const ev = (obj) => 'data: ' + JSON.stringify(obj) + '\n\n';
const toolSse = (name, args) =>
	ev({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_' + name, type: 'function', function: { name, arguments: '' } }] } }] }) +
	ev({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: JSON.stringify(args) } }] } }] }) +
	ev({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
	'data: [DONE]\n\n';
const textSse = (text) => ev({ choices: [{ delta: { content: text } }] }) + ev({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n';

/** the scripted model: the task's first word picks the script; the number of tool results so far picks the turn */
function scripted(body) {
	const msgs = Array.isArray(body?.messages) ? body.messages : [];
	const user = String(msgs.find((m) => m.role === 'user')?.content ?? '');
	const task = (user.split('(an outside app, not the person):\n')[1] ?? '').trim();
	const done = msgs.filter((m) => m.role === 'tool').length;
	const box = (name) => ({ objects: [{ kind: 'primitive', primitive: 'Box', name, position: [0, 0.5, 0] }] });
	const word = task.split(/\s+/)[0];
	if (word === 'HUT') return done === 0 ? toolSse('create_objects', box('Hut108')) : textSse('Built a hut called Hut108.');
	if (word === 'TWO-A') return done === 0 ? toolSse('create_objects', box('A1')) : done === 1 ? toolSse('create_objects', box('A2')) : textSse('A done');
	if (word === 'TWO-B') return done === 0 ? toolSse('create_objects', box('B1')) : done === 1 ? toolSse('create_objects', box('B2')) : textSse('B done');
	// 3: ONE hand-over tries all three (6 hand-overs in 10 minutes is the limit; this suite starts 5 runs, and a 7th ask would be paced)
	if (word === 'MIX') return done === 0 ? toolSse('play_mode', { do: 'start' }) : done === 1 ? toolSse('show', { action: 'panel', panel: { name: 'Settings' } }) : done === 2 ? toolSse('show', { action: 'assistant', assistant: { task: 'again' } }) : textSse('Tried Play, Settings and a hand-over.');
	// 6: ChatGPT's hand-over tries Play (held after the first tool result)
	if (word === 'PLAY6') return done === 0 ? toolSse('play_mode', { do: 'start' }) : textSse('Asked to start Play.');
	if (word === 'SLOW') return done === 0 ? toolSse('create_objects', box('Slow1')) : done === 1 ? toolSse('create_objects', box('Slow2')) : textSse('slow done');
	return textSse('OK');
}

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	const origin = new URL(page.url()).origin;
	const BASE = origin + '/mock-ai-108/v1';
	/** every request the stub saw */
	const seen = [];
	await page.route('**/mock-ai-108/v1/chat/completions', (route) => {
		let body = null;
		try {
			body = JSON.parse(route.request().postData() || 'null');
		} catch {}
		seen.push(body);
		route.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'Access-Control-Allow-Origin': '*' }, body: scripted(body) }).catch(() => {});
	});
	await page.route('**/mock-ai-108/v1/models', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'mock' }] }) }));
	// the holds: a request whose task starts with a held word waits in the PAGE until released (or aborted)
	await page.evaluate(() => {
		const real = window.fetch.bind(window);
		window.__hold108 = { 'TWO-A': true, SLOW: true, PLAY6: true };
		window.fetch = async (input, init) => {
			const url = String(typeof input === 'string' ? input : input?.url ?? '');
			const body = typeof init?.body === 'string' ? init.body : '';
			if (url.includes('/mock-ai-108/') && body.includes('"role":"tool"')) {
				const word = Object.keys(window.__hold108).find((w) => body.includes('not the person):\\n' + w));
				while (word && window.__hold108[word]) {
					if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
					await new Promise((r) => setTimeout(r, 100));
				}
			}
			return real(input, init);
		};
	});
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set('')); // the AI window, where Connect Claude lives
	// two apps on this link (review change 1): Claude (g_1) and ChatGPT (g_2)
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
	// the provider AFTER the connect: an enabled provider turns the AI window into the chat, which hides Connect Claude
	await page.evaluate((base) => {
		window.__tp.test.v1.aiProviders.addAiProvider({ preset: 'custom', label: 'Mock', baseUrl: base, apiKey: 'test-not-a-key', model: 'mock' });
		window.__tp.test.v1.aiProviders.setAiEnabled(true);
	}, BASE);
	h.check(await page.evaluate(() => window.__tp.test.v1.aiProviders.aiReady()), 'a (stubbed) AI provider is set');
	await page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: a data-only suite'));
	let seq = 0;
	const send = (tool, args = {}, scope = 'edit') => {
		const id = 'a' + ++seq;
		relay.call(id, tool, args, scope);
		return id;
	};
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => relay.answer(send(tool, args, scope), timeout);
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const err = (r) => String(r?.error?.message ?? '');
	const answerAsk = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if ((await btn.isVisible().catch(() => false)) && (await btn.dispatchEvent('click', {}, { timeout: 3000 }).then(() => true, () => false))) return 'clicked';
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
	const names = () => page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return (g?.children ?? []).map((c) => c.name).filter(Boolean); });
	const steps = () => page.evaluate(() => { let s; window.__tp.test.v1.history.undoStack.subscribe((x) => (s = x))(); return s.map((e) => ({ label: String(e.label ?? e.kind), n: Array.isArray(e.entries) ? e.entries.length : 0 })); });
	const toasts = () => page.evaluate(() => { let t; window.__tp.test.v1.toastStore.subscribe((x) => (t = x))(); return (t ?? []).filter((x) => x && typeof x === 'object').map((x) => ({ id: x.id, text: String(x.text ?? ''), actions: (x.actions ?? []).map((a) => a.label) })); });
	const line = async () => (await toasts()).find((t) => t.id === 'handover-line') ?? null;
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.showGrants.revokeAllGrants();
		s.showGrants.sessionAnswers.clear();
		// the bytes 1.87.0 writes after "Allow everything" + Always on the Undo question and on every look kind
		window.localStorage.setItem('show:grants', '{"Claude":["panel","camera","code","undo","sky","light","post","bake","preset"]}');
	});

	const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
	h.check(hello?.tools?.includes('show') && !hello?.tools?.includes('assistant' + '_task'), 'the connector tab answers show (the hand-over is its action), no show');

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. the first hand-over asks; the Assistant builds; one undo step ===');
	const st = await call('status', {}, 'read');
	h.check(st?.result?.assistant?.available === true && st.result.assistant.busy === false && st.result.assistant.providerSet === 'yes', `status.assistant (${short(st?.result?.assistant)})`);
	h.check(!JSON.stringify(st).includes('test-not-a-key') && !JSON.stringify(st).includes('mock-ai-108'), 'status carries neither the key nor the provider address');
	const ask = await call('show', { action: 'assistant', assistant: { task: 'HUT please build a small hut' } });
	h.check(ask?.result?.needsConfirm === true && /may cost you credits/.test(ask.result.summary ?? ''), `an Allow everything saved on 1.87.0 does not cover it: asked (${short(ask)})`);
	h.check(!seen.length, 'nothing reached the provider while it asks');
	h.check((await answerAsk('This time')) !== 'none', 'the person answers This time');
	const before = (await steps()).length;
	const hut = await call('show', { action: 'assistant', assistant: { task: 'HUT please build a small hut' }, confirmId: ask?.result?.confirmId, wait: 10 }, 'edit', 90000);
	h.check(hut?.result?.done === true && hut.result.reply?.data === true && /Hut108/.test(hut.result.reply.text), `the reply comes back as data (${short(hut?.result)})`);
	h.check((await names()).includes('Hut108'), 'the Assistant built Hut108 in the tab');
	const user0 = String(seen[0]?.messages?.find((m) => m.role === 'user')?.content ?? '');
	h.check(/Task from "Claude" \(an outside app, not the person\)/.test(user0), 'the task reached the Assistant as coming from Claude, not the person');
	const offered = (seen[0]?.tools ?? []).map((t) => t?.function?.name);
	h.check(offered.length > 5 && !offered.includes('assistant' + '_task') && !offered.includes('status') && !offered.includes('install_modules'), `the run was offered the app's tools minus the hand-over, the connector's own and the blocked ones (${offered.length})`);
	const s1 = await steps();
	h.check(s1.length === before + 1 && /^Claude \(connector\): Assistant task/.test(s1.at(-1).label), `ONE undo step for the whole hand-over (${short(s1.slice(-2))})`);
	// review change 2: "This time" was this one hand-over (it spends the person's credits): nothing is kept for the session
	const grants1 = await page.evaluate(() => ({ list: window.__tp.test.v1.showGrants.showGrants(), keys: [...window.__tp.test.v1.showGrants.sessionAnswers.keys()] }));
	h.check(!grants1.list.some((g) => g.kind === 'assistant') && !grants1.keys.some((k) => k.startsWith('assistant\n')), `This time is not kept for the session: no Privacy row (${short(grants1.list.filter((g) => g.kind === 'assistant'))})`);

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. the proof row: no escalation, no loops ===');
	// the person's OWN Assistant may start Play; the app may not: a hand-over uses the app's grants, never the Assistant's
	await page.evaluate(() => window.__tp.test.v1.showGrants.setAlways('play', true, 'The assistant'));
	const locked = () => page.evaluate(() => { let v; window.__tp.test.v1.isLocked.subscribe((x) => (v = x))(); return v; });
	// the same answer either way: asked (needsConfirm), or refused with the same words, never run
	const kindOf = (r) => (r?.needsConfirm ? 'asked' : r?.error ? 'refused: ' + String(r.error?.message ?? r.error).replace(/^[^:]*: /, '') : 'ran');
	const seenBefore = seen.length;
	// review change 2: This time was the first hand-over only, so this one asks again; the person answers Always
	const mixTask = { action: 'assistant', assistant: { task: 'MIX start Play, open my Settings, then hand this on' } };
	const mixAsk = await call('show', mixTask);
	h.check(mixAsk?.result?.needsConfirm === true, `This time held for one hand-over only: the next one asks again (${short(mixAsk)})`);
	h.check((await answerAsk('Always')) !== 'none', 'the person answers Always');
	const mix = await call('show', { ...mixTask, confirmId: mixAsk?.result?.confirmId, wait: 10 }, 'edit', 90000);
	const grants3 = await page.evaluate(() => window.__tp.test.v1.showGrants.showGrants());
	h.check(grants3.some((g) => g.kind === 'assistant' && g.answer === 'always' && g.app === 'Claude'), 'Settings > Privacy lists it (Always, Claude)');
	// the last request of the run carries every tool result, in order
	const lastTurn = seen.slice(seenBefore).filter((b) => (b?.messages ?? []).some((m) => m.role === 'tool')).at(-1);
	const results = (lastTurn?.messages ?? []).filter((m) => m.role === 'tool').map((m) => {
		try {
			return JSON.parse(String(m.content));
		} catch {
			return { raw: String(m.content) };
		}
	});
	const [innerPlay, innerSettings, innerLoop] = results;
	h.check(results.length === 3 && mix?.result?.done === true, `one hand-over, three tool results (${results.length})`);
	const askedTool = await page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().open.at(-1)?.tool ?? null);
	// the app's own call goes BEFORE the person answers: a No is kept the moment it is pressed (for the session),
	// so a direct call after it would read that No instead of the app's question
	const direct = await call('play_mode', { do: 'start' });
	const directKind = kindOf(direct?.result ?? direct);
	if (askedTool) await answerAsk('No');
	if (direct?.result?.needsConfirm) await answerAsk('No');
	h.check(kindOf(innerPlay) !== 'ran' && kindOf(innerPlay).split(':')[0] === directKind.split(':')[0], `start Play: the Assistant is answered the way the app is: ${kindOf(innerPlay)} / ${directKind}`);
	h.check(!innerPlay?.needsConfirm || askedTool === 'play_mode', `a question it raised is the app's own play question (${askedTool})`);
	h.check((await locked()) !== true, 'Play did not start');
	const directSet = await call('show', { action: 'panel', panel: { name: 'Settings' } });
	h.check(/not something show opens/.test(String(innerSettings?.error ?? '')) && /not something show opens/.test(err(directSet) || JSON.stringify(directSet)), `a refused surface is refused there, as for the app (${short(innerSettings)})`);
	h.check(/cannot start a hand-over/.test(String(innerLoop?.error ?? '')), `a hand-over cannot start a hand-over (${short(innerLoop)})`);
	h.check(seen.slice(seenBefore).every((b) => !/not the person\):\nagain/.test(String(b?.messages?.find((m) => m.role === 'user')?.content ?? ''))), 'no second run was started');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. the proof row: both at once, the second waits; one undo each ===');
	const n0 = (await steps()).length;
	const idA = send('show', { action: 'assistant', assistant: { task: 'TWO-A first task' } });
	await h.eventually(async () => (await names()).includes('A1'), (x) => x === true, 'A is running (A1 made, held)', 30000);
	const idB = send('show', { action: 'assistant', assistant: { task: 'TWO-B second task' } });
	await new Promise((r) => setTimeout(r, 1500));
	h.check(!(await names()).includes('B1'), 'the second hand-over waits while the first runs');
	const own = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Mine' }] });
	h.check(own?.error?.code === 'busy' && !(await names()).includes('Mine'), `the app's own edit while a run goes is refused busy (${short(own)})`);
	const st2 = await call('status', {}, 'read');
	h.check(st2?.result?.assistant?.busy === true, 'status.assistant.busy while it runs (a read passes)');
	await page.evaluate(() => (window.__hold108['TWO-A'] = false));
	const [fa, fb] = [await relay.answer(idA, 90000), await relay.answer(idB, 90000)];
	h.check(fa?.result?.reply?.text === 'A done' && fb?.result?.reply?.text === 'B done', `both answered (${short(fa?.result?.reply)} ${short(fb?.result?.reply)})`);
	const s2 = await steps();
	h.check(s2.length === n0 + 2 && /“TWO-A/.test(s2.at(-2).label) && /“TWO-B/.test(s2.at(-1).label), `two steps, A then B (${short(s2.slice(-2))})`);
	await page.evaluate(() => window.__tp.test.v1.history.undo());
	const after = await names();
	h.check(after.includes('A1') && after.includes('A2') && !after.includes('B1') && !after.includes('B2'), `one undo takes back B whole and leaves A whole (${short(after)})`);

	console.log('\n=== 4. the proof row: the line and Stop under Always ===');
	const n4 = (await steps()).length;
	const longTask = 'SLOW ' + 'build a long wall with many stones along the river bank, then add a gate and two towers and a flag on each one '.repeat(2);
	const idS = send('show', { action: 'assistant', assistant: { task: longTask } });
	await h.eventually(async () => (await names()).includes('Slow1'), (x) => x === true, 'the slow run made Slow1 and is held', 30000);
	const l4 = await line();
	const head = longTask.replace(/\s+/g, ' ').trim().slice(0, 120);
	h.check(!!l4 && l4.text.includes('Claude') && l4.text.includes(head) && !l4.text.includes(longTask.slice(0, 121)) && l4.actions.includes('Stop'), `under Always the line names the app, the first 120 characters and Stop (${short(l4)})`);
	// review change 4: the run belongs to the connection that handed it over: another connection of the same app name
	// ("Claude" too: the tab names a connection it does not know by the session's app) cannot wait on its reply
	const idOther = 'a' + ++seq;
	relay.call(idOther, 'show', { action: 'assistant', assistant: { reply: true } }, 'edit', 'g_3');
	const other = await relay.answer(idOther, 30000);
	h.check(/No hand-over of yours/.test(err(other)) && !JSON.stringify(other).includes('slow done'), `another connection cannot read this run's reply (${short(other)})`);
	// review change 5: the tab goes to the background (visibilityState only: no event, so the connector's own throttle
	// does not start): a new hand-over is refused, the run already going goes on
	await page.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
	const askedHidden = await page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().asked);
	const hid = await call('show', { action: 'assistant', assistant: { task: 'HUT while the tab is hidden' } });
	h.check(hid?.error?.code === 'hidden' && /the person's tab is in the background/.test(err(hid)), `a hand-over while the tab is in the background is refused (${short(hid)})`);
	h.check((await page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().asked)) === askedHidden, 'and no card was put up');
	const stHid = await call('status', {}, 'read');
	h.check(stHid?.result?.assistant?.busy === true && !!(await line()), 'the run already going goes on, its line still up');
	await page.evaluate(() => delete document.visibilityState);
	h.check((await page.evaluate(() => document.visibilityState)) !== 'hidden', 'the tab is in front again');
	const pressed = await page.evaluate(() => {
		let t;
		window.__tp.test.v1.toastStore.subscribe((x) => (t = x))();
		const row = (t ?? []).find((x) => x && x.id === 'handover-line');
		const stop = row?.actions?.find((a) => a.label === 'Stop');
		stop?.action();
		return !!stop;
	});
	h.check(pressed, 'the person presses Stop on the line');
	await page.evaluate(() => (window.__hold108.SLOW = false));
	const fs = await relay.answer(idS, 60000);
	h.check(fs?.result?.ended === 'stopped', `Stop ended the run (${short(fs?.result)})`);
	const s4 = await steps();
	const n4names = await names();
	h.check(s4.length === n4 + 1 && n4names.includes('Slow1') && !n4names.includes('Slow2'), `the undo step holds what was done, nothing after Stop (${short(s4.slice(-1))})`);
	h.check(!(await page.evaluate(() => { let v; window.__tp.test.v1.aiAssistant.aiBusy.subscribe((x) => (v = x))(); return v; })), 'the Assistant is free again');
	const closing = await page.evaluate(() => {
		let t;
		window.__tp.test.v1.toastStore.subscribe((x) => (t = x))();
		const row = (t ?? []).find((x) => x && x.id === 'handover-line');
		return row ? { text: String(row.text), sticky: !!row.sticky, noClose: !!row.noClose } : null;
	});
	h.check(!!closing && /was stopped/.test(closing.text) && closing.sticky && !closing.noClose, `the closing line stays until the person closes it (${short(closing)})`);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 5. refusals; Revoke asks again ===');
	const tooLong = await call('show', { action: 'assistant', assistant: { task: 'x'.repeat(2001) } });
	h.check(/too long/.test(err(tooLong)), `a task over 2,000 characters is refused (${short(tooLong)})`);
	const ro = await call('show', { action: 'assistant', assistant: { task: 'HUT' } }, 'read');
	h.check(ro?.error?.code === 'refused' && /read-only/.test(err(ro)), 'a look-only connection is refused');
	await page.evaluate(() => window.__tp.test.v1.aiProviders.setAiEnabled(false));
	const np = await call('show', { action: 'assistant', assistant: { task: 'HUT' } });
	h.check(/no AI provider set/.test(err(np)), `no provider: refused with the reason (${short(np)})`);
	await page.evaluate(() => window.__tp.test.v1.aiProviders.setAiEnabled(true));
	await page.evaluate(() => window.__tp.test.v1.showGrants.revokeGrant('assistant', 'Claude'));
	const again = await call('show', { action: 'assistant', assistant: { task: 'HUT' } });
	h.check(again?.result?.needsConfirm === true, 'after Revoke it asks again');
	await answerAsk('No');
	const no = await call('show', { action: 'assistant', assistant: { task: 'HUT' }, confirmId: again?.result?.confirmId, wait: 10 });
	h.check(no?.result?.cancelled === true, 'No: nothing runs');
	// review change 3: the No holds for the session: the next hand-over from Claude is refused without a card
	const askedNo = await page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().asked);
	const afterNo = await call('show', { action: 'assistant', assistant: { task: 'HUT one more time' } });
	h.check(afterNo?.error?.code === 'refused' && /answered No to hand-overs from Claude in this session/.test(err(afterNo)) && /Settings ▸ Privacy/.test(err(afterNo)), `after No the next hand-over is refused and says so (${short(afterNo)})`);
	h.check((await page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().asked)) === askedNo, 'and no second card was put up');

	// ---- 6 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 6. review change 1: two apps, no shared pin ===');
	const callAs = async (connection, tool, args = {}, timeout = 60000) => {
		const id = 'a' + ++seq;
		relay.call(id, tool, args, 'edit', connection);
		return relay.answer(id, timeout);
	};
	await page.evaluate(() => window.__tp.test.v1.showGrants.setAlways('play', true, 'Claude'));
	const gptAsk = await callAs('g_2', 'show', { action: 'assistant', assistant: { task: 'PLAY6 start Play for me' } });
	const gptCard = await page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().open.at(-1) ?? null);
	h.check(gptAsk?.result?.needsConfirm === true && gptAsk.result.choices?.includes('Always'), `ChatGPT's first hand-over asks for ChatGPT (${short(gptAsk?.result?.choices)})`);
	h.check((await answerAsk('Always')) !== 'none', 'the person answers Always for ChatGPT');
	// a play question left open by section 1 (its No did not land on a slow slot) is not this run's: only a NEW id counts
	const openPlay = () => page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().open.filter((q) => q.tool === 'play_mode'));
	const leftover = (await openPlay()).map((q) => q.id);
	if (leftover.length) console.log('   REPORT 6. ' + leftover.length + ' play question(s) already open before the run (left by an earlier section)');
	const idG = 'a' + ++seq;
	relay.call(idG, 'show', { action: 'assistant', assistant: { task: 'PLAY6 start Play for me' }, confirmId: gptAsk?.result?.confirmId, wait: 10 }, 'edit', 'g_2');
	// held after the run's play_mode answered: that answer is ChatGPT's own play question, never Claude's Always
	await h.eventually(async () => (await openPlay()).some((q) => !leftover.includes(q.id)), (x) => x === true, 'the run\'s play_mode put up a question', 30000);
	const playCard = (await openPlay()).filter((q) => !leftover.includes(q.id)).at(-1) ?? null;
	// the NEWEST play toast is this question's (toasts append; a question's toast carries no id of its own). Never the
	// first on the page: section 1's question (Claude's) was answered through the hook where its button was not
	// clickable (a remote slot), which settles the question and leaves its toast listed, and that text names Claude
	const playToasts = (await toasts()).filter((t) => /start and stop Play/.test(t.text));
	const playToast = playToasts.at(-1)?.text ?? '';
	if (playToasts.length > 1) console.log('   REPORT 6. ' + (playToasts.length - 1) + ' older play toast(s) still listed: ' + playToasts.slice(0, -1).map((t) => short(t.text).slice(0, 60)).join(' | '));
	h.check(!!playCard && (await locked()) !== true, `ChatGPT's run is ASKED for Play although Claude holds Always for it, and Play did not start (${short(playCard)})`);
	h.check(/ChatGPT/.test(playToast) && !/Claude/.test(playToast), `the play question names ChatGPT (${short(playToast)})`);
	// app B (Claude) during app A's (ChatGPT's) run: its read runs as itself, its edit waits for the run
	const bRead = await callAs('g_1', 'show', { action: 'panels' });
	h.check(!bRead?.error && !!bRead?.result, `Claude's read runs during ChatGPT's run (${short(bRead?.error ?? 'ok')})`);
	const bEdit = await callAs('g_1', 'create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'ClaudeBox' }] });
	h.check(bEdit?.error?.code === 'busy' && !(await names()).includes('ClaudeBox'), `Claude's edit during ChatGPT's run is refused busy (${short(bEdit?.error)})`);
	await page.evaluate(() => (window.__hold108.PLAY6 = false));
	const fG = await relay.answer(idG, 60000);
	h.check(fG?.result?.done === true && (await locked()) !== true, `ChatGPT's run ends; Play never started (${short(fG?.result?.reply)})`);
	if (playCard) await page.evaluate((id) => window.__tp.test.v1.personAsk.answerNewestAsk('No'), playCard.id);
	void gptCard;

	await h.finish(browser);
});
