// 108 A1 — HAND A TASK TO THE PERSON'S OWN ASSISTANT through a real connector tab (the fake relay) and the real
// Assistant chat loop, with its AI provider STUBBED (page.route on a mock base: no real provider, no real key).
//   1. status.assistant; the tab answers assistant_task; the first hand-over asks (kind assistant, its own question:
//      an "Allow everything" saved on 1.87.0 does not cover it); Always; the Assistant builds; the reply is data;
//      Settings > Privacy lists it; the whole hand-over is ONE undo step
//   2. THE PROOF ROW: both started at once: the second waits; undo takes back one hand-over, not half of each; the app's
//      own edit while a run goes is refused busy
//   3. THE PROOF ROW: an app without the play grant hands over "start Play": the Assistant is refused (asked) the same
//      way the app is, and Play does not start; a task that opens a refused surface is refused there; a hand-over
//      cannot start a hand-over
//   4. THE PROOF ROW: under Always the on-screen line (the app, the first 120 characters, Stop) is there; Stop ends the
//      run and the undo step holds what was done
//   5. refusals: a task over 2,000 characters, a look-only connection, no provider; Revoke asks again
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
	if (word === 'PLAY') return done === 0 ? toolSse('play_mode', { do: 'start' }) : textSse('I tried to start Play.');
	if (word === 'SETTINGS') return done === 0 ? toolSse('show', { action: 'panel', name: 'Settings' }) : textSse('I could not open it.');
	if (word === 'LOOP') return done === 0 ? toolSse('assistant_task', { task: 'again' }) : textSse('No.');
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
		window.__hold108 = { 'TWO-A': true, SLOW: true };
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
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-button').click();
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
	h.check(hello?.tools?.includes('assistant_task'), 'the connector tab answers assistant_task');

	// ---- 1 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 1. the first hand-over asks; the Assistant builds; one undo step ===');
	const st = await call('status', {}, 'read');
	h.check(st?.result?.assistant?.available === true && st.result.assistant.busy === false && st.result.assistant.providerSet === 'yes', `status.assistant (${short(st?.result?.assistant)})`);
	h.check(!JSON.stringify(st).includes('test-not-a-key') && !JSON.stringify(st).includes('mock-ai-108'), 'status carries neither the key nor the provider address');
	const ask = await call('assistant_task', { task: 'HUT please build a small hut' });
	h.check(ask?.result?.needsConfirm === true && /may cost you credits/.test(ask.result.summary ?? ''), `an Allow everything saved on 1.87.0 does not cover it: asked (${short(ask)})`);
	h.check(!seen.length, 'nothing reached the provider while it asks');
	h.check((await answerAsk('Always')) !== 'none', 'the person answers Always');
	const before = (await steps()).length;
	const hut = await call('assistant_task', { task: 'HUT please build a small hut', confirmId: ask?.result?.confirmId, wait: 10 }, 'edit', 90000);
	h.check(hut?.result?.done === true && hut.result.reply?.data === true && /Hut108/.test(hut.result.reply.text), `the reply comes back as data (${short(hut?.result)})`);
	h.check((await names()).includes('Hut108'), 'the Assistant built Hut108 in the tab');
	const user0 = String(seen[0]?.messages?.find((m) => m.role === 'user')?.content ?? '');
	h.check(/Task from "Claude" \(an outside app, not the person\)/.test(user0), 'the task reached the Assistant as coming from Claude, not the person');
	const offered = (seen[0]?.tools ?? []).map((t) => t?.function?.name);
	h.check(offered.length > 5 && !offered.includes('assistant_task') && !offered.includes('status') && !offered.includes('install_modules'), `the run was offered the app's tools minus the hand-over, the connector's own and the blocked ones (${offered.length})`);
	const s1 = await steps();
	h.check(s1.length === before + 1 && /^Claude \(connector\): Assistant task/.test(s1.at(-1).label), `ONE undo step for the whole hand-over (${short(s1.slice(-2))})`);
	const grants = await page.evaluate(() => window.__tp.test.v1.showGrants.showGrants());
	h.check(grants.some((g) => g.kind === 'assistant' && g.answer === 'always' && g.app === 'Claude'), 'Settings > Privacy lists it (Always, Claude)');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 2. the proof row: both at once, the second waits; one undo each ===');
	const n0 = (await steps()).length;
	const idA = send('assistant_task', { task: 'TWO-A first task' });
	await h.eventually(async () => (await names()).includes('A1'), (x) => x === true, 'A is running (A1 made, held)', 30000);
	const idB = send('assistant_task', { task: 'TWO-B second task' });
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

	// ---- 3 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 3. the proof row: no escalation, no loops ===');
	// the person's OWN Assistant may start Play; the app may not: a hand-over uses the app's grants, never the Assistant's
	await page.evaluate(() => window.__tp.test.v1.showGrants.setAlways('play', true, 'The assistant'));
	const locked = () => page.evaluate(() => { let v; window.__tp.test.v1.isLocked.subscribe((x) => (v = x))(); return v; });
	// the same answer either way: asked (needsConfirm), or refused with the same words, never run
	const kindOf = (r) => (r?.needsConfirm ? 'asked' : r?.error ? 'refused: ' + String(r.error?.message ?? r.error).replace(/^[^:]*: /, '') : 'ran');
	const seenBefore = seen.length;
	const pl = await call('assistant_task', { task: 'PLAY start Play for me' }, 'edit', 90000);
	const playTurn = seen.slice(seenBefore).find((b) => (b?.messages ?? []).some((m) => m.role === 'tool'));
	let inner = null;
	try {
		inner = JSON.parse(String(playTurn?.messages?.find((m) => m.role === 'tool')?.content ?? 'null'));
	} catch {}
	const askedTool = await page.evaluate(() => window.__tp.test.v1.personAsk.personAskDebug().open.at(-1)?.tool ?? null);
	if (askedTool) await answerAsk('No');
	const direct = await call('play_mode', { do: 'start' });
	const directKind = kindOf(direct?.result ?? direct);
	if (direct?.result?.needsConfirm) await answerAsk('No');
	h.check(kindOf(inner) !== 'ran' && kindOf(inner).split(':')[0] === directKind.split(':')[0], `the Assistant is answered the way the app is: ${kindOf(inner)} / ${directKind}`);
	h.check(!inner?.needsConfirm || askedTool === 'play_mode', `a question it raised is the app's own play question (${askedTool})`);
	h.check((await locked()) !== true, 'Play did not start');
	h.check(pl?.result?.done === true, 'the hand-over answers');
	const seenSet = seen.length;
	const se = await call('assistant_task', { task: 'SETTINGS open my settings' }, 'edit', 90000);
	const setTurn = seen.slice(seenSet).find((b) => (b?.messages ?? []).some((m) => m.role === 'tool'));
	const setResult = String(setTurn?.messages?.find((m) => m.role === 'tool')?.content ?? '');
	const directSet = await call('show', { action: 'panel', name: 'Settings' });
	h.check(/not something show opens/.test(setResult) && /not something show opens/.test(err(directSet) || JSON.stringify(directSet)), `a refused surface is refused there, as for the app (${setResult.slice(0, 120)})`);
	h.check(se?.result?.done === true, 'the hand-over answers');
	const seenLoop = seen.length;
	const lp = await call('assistant_task', { task: 'LOOP hand this on' }, 'edit', 90000);
	const loopTurn = seen.slice(seenLoop).find((b) => (b?.messages ?? []).some((m) => m.role === 'tool'));
	const loopResult = String(loopTurn?.messages?.find((m) => m.role === 'tool')?.content ?? '');
	h.check(/cannot start a hand-over/.test(loopResult) && lp?.result?.done === true, `a hand-over cannot start a hand-over (${loopResult.slice(0, 120)})`);
	h.check(seen.slice(seenLoop).every((b) => !/again/.test(String(b?.messages?.find((m) => m.role === 'user')?.content ?? '').split('not the person):\n')[1] ?? '')), 'no second run was started');

	// ---- 4 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 4. the proof row: the line and Stop under Always ===');
	const n4 = (await steps()).length;
	const longTask = 'SLOW ' + 'build a long wall with many stones along the river bank, then add a gate and two towers and a flag on each one '.repeat(2);
	const idS = send('assistant_task', { task: longTask });
	await h.eventually(async () => (await names()).includes('Slow1'), (x) => x === true, 'the slow run made Slow1 and is held', 30000);
	const l4 = await line();
	const head = longTask.replace(/\s+/g, ' ').trim().slice(0, 120);
	h.check(!!l4 && l4.text.includes('Claude') && l4.text.includes(head) && !l4.text.includes(longTask.slice(0, 121)) && l4.actions.includes('Stop'), `under Always the line names the app, the first 120 characters and Stop (${short(l4)})`);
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

	// ---- 5 ----------------------------------------------------------------------------------------------------
	console.log('\n=== 5. refusals; Revoke asks again ===');
	const tooLong = await call('assistant_task', { task: 'x'.repeat(2001) });
	h.check(/too long/.test(err(tooLong)), `a task over 2,000 characters is refused (${short(tooLong)})`);
	const ro = await call('assistant_task', { task: 'HUT' }, 'read');
	h.check(ro?.error?.code === 'refused' && /read-only/.test(err(ro)), 'a look-only connection is refused');
	await page.evaluate(() => window.__tp.test.v1.aiProviders.setAiEnabled(false));
	const np = await call('assistant_task', { task: 'HUT' });
	h.check(/no AI provider set/.test(err(np)), `no provider: refused with the reason (${short(np)})`);
	await page.evaluate(() => window.__tp.test.v1.aiProviders.setAiEnabled(true));
	await page.evaluate(() => window.__tp.test.v1.showGrants.revokeGrant('assistant', 'Claude'));
	const again = await call('assistant_task', { task: 'HUT' });
	h.check(again?.result?.needsConfirm === true, 'after Revoke it asks again');
	await answerAsk('No');
	const no = await call('assistant_task', { task: 'HUT', confirmId: again?.result?.confirmId, wait: 10 });
	h.check(no?.result?.cancelled === true, 'No: nothing runs');

	await h.finish(browser);
});
