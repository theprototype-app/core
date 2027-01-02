// two-writers: THE PERSON'S ASSISTANT AND A CONNECTED AI APP BUILD IN ONE TAB AT ONCE. The Assistant's prompt keeps
// its step in a history lane of its own and tool calls take turns, so:
//   1  between two tool calls of a prompt the app builds and the person adds a box by hand: nobody waits for the whole
//      prompt, the prompt is ONE step, the app's calls are the app's steps, the person's box is the person's; no step
//      "Batch"; the app's history takes back only its own call, the person's Undo takes the prompt back whole
//   2  a call waits for the other writer's running call: the Assistant's status line says "Waiting for the other
//      writer", status.writers says who writes and who waits (both ways round); a wait past the limit is refused
//      "busy" and nothing was changed
//   3  both building for real with no holds (a prompt of three calls beside a five-part build with a rig and a clip):
//      one step each, nothing crossed
// Counterfactual: on lane/195-int 92b0b19f0 round 1 has a step "Batch" (the prompt's first half, flushed by the app's
// call), the prompt is three steps, and the app's history takes the Assistant's box with its own.
// Run: APP_URL=https://theprototype.app:<port>/ e2e-slot -- node tests/e2e/two-writers.test.cjs
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const ev = (obj) => 'data: ' + JSON.stringify(obj) + '\n\n';
const toolSse = (name, args) =>
	ev({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_' + name, type: 'function', function: { name, arguments: '' } }] } }] }) +
	ev({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: JSON.stringify(args) } }] } }] }) +
	ev({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
	'data: [DONE]\n\n';
const textSse = (text) => ev({ choices: [{ delta: { content: text } }] }) + ev({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n';
const box = (name, x) => ({ objects: [{ kind: 'primitive', primitive: 'Box', name, position: [x, 0.5, 0] }] });

/** the scripted model: the request's first word picks the prefix; the tool results so far in THIS prompt pick the turn */
function scripted(body) {
	const msgs = Array.isArray(body?.messages) ? body.messages : [];
	const text = (m) => (typeof m?.content === 'string' ? m.content : JSON.stringify(m?.content ?? ''));
	const lastUser = msgs.map((m) => m.role).lastIndexOf('user');
	const word = (text(msgs[lastUser]).split('Request: ')[1] ?? '').trim().split(/\s+/)[0];
	const done = msgs.slice(lastUser + 1).filter((m) => m.role === 'tool').length;
	if (!/^(ONE|TWO|SIX|SEVEN)$/.test(word)) return textSse('OK');
	const n = word === 'TWO' ? 1 : 3;
	const x = { ONE: 0, TWO: 6, SIX: 12, SEVEN: 18 }[word];
	return done < n ? toolSse('create_objects', box(word + '-A' + (done + 1), x + done)) : textSse(word + ' done');
}
const lamp = (p, x) => ({
	objects: [
		{ kind: 'primitive', primitive: 'Cylinder', name: p + 'base', params: [0.2, 0.2, 0.05], position: [x, 0.025, 3] },
		{ kind: 'primitive', primitive: 'Box', name: p + 'arm', params: [0.05, 0.6, 0.05], position: [x, 0.35, 3] },
		{ kind: 'primitive', primitive: 'Cone', name: p + 'shade', params: [0.15, 0.2], position: [x, 0.7, 3] }
	],
	groups: [
		{ name: p + 'head', members: [p + 'shade'], pivot: [x, 0.65, 3] },
		{ name: p + 'lamp', members: [p + 'base', p + 'arm', p + 'head'] }
	],
	rig: [{ object: p + 'head', kind: 'limit', x: [-40, 40] }],
	clip: { object: p + 'lamp', clip: p + 'Nod', tracks: [{ part: p + 'head', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [30, 0, 0] }] }], loop: true }
});

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	const BASE = new URL(page.url()).origin + '/mock-ai-2w/v1';
	await page.route('**/mock-ai-2w/v1/chat/completions', (route) => {
		let body = null;
		try {
			body = JSON.parse(route.request().postData() || 'null');
		} catch {}
		route.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'Access-Control-Allow-Origin': '*' }, body: scripted(body) }).catch(() => {});
	});
	await page.route('**/mock-ai-2w/v1/models', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'mock' }] }) }));
	// the hold: while window.__hold2w is set, the model's answer AFTER a tool result waits in the page (the model thinks)
	await page.evaluate(() => {
		const real = window.fetch.bind(window);
		window.__hold2w = false;
		window.fetch = async (input, init) => {
			const url = String(typeof input === 'string' ? input : input?.url ?? '');
			const body = typeof init?.body === 'string' ? init.body : '';
			if (url.includes('/mock-ai-2w/') && body.includes('"role":"tool"')) {
				while (window.__hold2w) {
					if (init?.signal?.aborted) throw new DOMException('aborted', 'AbortError');
					await new Promise((r) => setTimeout(r, 50));
				}
			}
			return real(input, init);
		};
	});
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	await page.evaluate((base) => {
		window.__tp.test.v1.aiProviders.addAiProvider({ preset: 'custom', label: 'Mock', baseUrl: base, apiKey: 'test-not-a-key', model: 'mock' });
		window.__tp.test.v1.aiProviders.setAiEnabled(true);
	}, BASE);
	h.check(await page.evaluate(() => window.__tp.test.v1.aiProviders.aiReady()), 'a (stubbed) AI provider is set');
	let seq = 0;
	const send = (tool, args = {}) => {
		const id = 'w' + ++seq;
		relay.call(id, tool, args, 'edit');
		return id;
	};
	const call = async (tool, args = {}, timeout = 60000) => relay.answer(send(tool, args), timeout);
	const short = (x) => String(JSON.stringify(x ?? null)).slice(0, 300);
	const names = () => page.evaluate(() => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); const out = []; g?.traverse((o) => o !== g && o.name && out.push(o.name)); return out; });
	const has = async (n) => (await names()).includes(n);
	const steps = () =>
		page.evaluate(() => {
			let s;
			window.__tp.test.v1.history.undoStack.subscribe((x) => (s = x))();
			return s.map((e) => ({ label: String(e.label ?? e.kind), n: Array.isArray(e.entries) ? e.entries.length : 0, lane: e.lane ?? null, actor: e.actor ?? null }));
		});
	/** start a prompt of the person's own Assistant; window.__prompt[word] turns true when it has ended */
	const prompt = (word) =>
		page.evaluate((word) => {
			window.__prompt = window.__prompt ?? {};
			window.__prompt[word] = false;
			window.__tp.test.v1.aiAssistant.runPrompt(word + ' build three boxes').finally(() => (window.__prompt[word] = true));
		}, word);
	const promptDone = (word, timeout = 60000) => h.eventually(() => page.evaluate((w) => !!window.__prompt?.[w], word), (v) => v === true, 'the prompt ' + word + ' ended', timeout);
	const aiStatus = () => page.evaluate(() => { let s; window.__tp.test.v1.aiAssistant.aiStatus.subscribe((x) => (s = x))(); return String(s ?? ''); });
	const writers = async () => (await call('status', {}))?.result?.writers ?? null;
	// the app may take back its own calls: the bytes "Always" on the Undo question writes
	await page.evaluate(() => {
		const t = window.__tp.test.v1;
		t.showGrants.revokeAllGrants();
		t.showGrants.sessionAnswers.clear();
		window.localStorage.setItem('show:grants', '{"Claude":["undo"]}');
	});
	const warmed = await call('create_objects', box('Warm', -6));
	h.check(!warmed?.error && (await has('Warm')), 'the connected app can build in this tab (a first box)', short(warmed));
	const depth0 = (await steps()).length;

	console.log('\n=== 1. between two tool calls of a prompt: the app builds, the person adds a box ===');
	await page.evaluate(() => (window.__hold2w = true));
	await prompt('ONE');
	await h.eventually(() => has('ONE-A1'), (v) => v === true, 'the prompt made its first box', 30000);
	const t0 = Date.now();
	const c1 = await call('create_objects', box('C1', 0));
	const waited = Date.now() - t0;
	h.check(!c1?.error && (await has('C1')), 'the app\'s call ran while the prompt is still open (it does not wait for the whole prompt)', waited + ' ms ' + short(c1?.error));
	h.check((await page.evaluate(() => window.__prompt.ONE)) === false, 'the prompt is still running');
	const mine = await page.evaluate(() => window.__tp.test.v1.addObjects.spawnAtPoint('/create Box 0.3 0.3 0.3', [0, 0.15, 5])?.uuid ?? null);
	h.check(!!mine, 'the person added a box by hand meanwhile');
	const c2 = await call('create_objects', box('C2', 1));
	h.check(!c2?.error && (await has('C2')), 'the app built a second time', short(c2?.error));
	await page.evaluate(() => (window.__hold2w = false));
	await promptDone('ONE');
	const all1 = await names();
	h.check(['ONE-A1', 'ONE-A2', 'ONE-A3', 'C1', 'C2'].every((n) => all1.includes(n)), 'everything both built is in the scene', all1.join(' '));
	const s1 = (await steps()).slice(depth0);
	console.log('steps: ' + short(s1));
	h.check(!s1.some((s) => s.label === 'Batch'), 'no step "Batch" (nothing of the prompt was flushed by the other writer)');
	const lane1 = s1.filter((s) => s.lane === 'assistant');
	const app1 = s1.filter((s) => /create_objects/.test(s.label) && s.actor);
	// one box = the same entries whoever makes it (its create and what the build runner records with it)
	const perBox = app1[0]?.n ?? 0;
	h.check(app1.length === 2 && perBox > 0 && app1.every((s) => s.n === perBox), 'the app\'s two calls are two steps of its own, one box each', short(app1));
	h.check(lane1.length === 1 && lane1[0].n === 3 * perBox && /^AI: ONE/.test(lane1[0].label), 'the prompt is ONE step holding exactly its three boxes', short(lane1));
	h.check(s1.length === 4, 'four steps in all: two of the app, the person\'s box, the prompt', String(s1.length));
	h.check(s1[s1.length - 1].lane === 'assistant', 'the prompt\'s step is the newest (it ended last)');
	// each undoes only its own
	const u1 = await call('history', { action: 'undo' });
	const after1 = await names();
	h.check(u1?.result?.count === 1 && !after1.includes('C2'), 'the app\'s history took back its own newest call', short(u1?.result ?? u1?.error));
	h.check(['ONE-A1', 'ONE-A2', 'ONE-A3', 'C1'].every((n) => after1.includes(n)) && (await page.evaluate((u) => { let g; window.__tp.test.v1.objectsGroup.subscribe((x) => (g = x))(); return !!g.getObjectByProperty('uuid', u); }, mine)), 'and nothing of the Assistant\'s or the person\'s');
	await page.evaluate(() => window.__tp.test.v1.history.undo());
	const after2 = await names();
	h.check(!after2.some((n) => /^ONE-A/.test(n)), 'the person\'s Undo took the prompt back whole (three boxes in one step)', after2.join(' '));
	h.check(after2.includes('C1'), 'and left the app\'s box');
	const u2 = await call('history', { action: 'undo' });
	h.check(u2?.result?.count === 1 && !(await has('C1')), 'the app\'s history still takes back its older call', short(u2?.result ?? u2?.error));

	console.log('\n=== 2. a call waits for the other writer\'s running call ===');
	// a connected app's call is running (a stand-in holds its turn): the Assistant's first tool call waits
	await page.evaluate(() => {
		window.__held = window.__tp.test.v1.history.writerTurn('connector:g_9', () => new Promise((r) => (window.__release = r)));
	});
	await prompt('TWO');
	// 197-int: #1021's status row words it with its clock: "Waiting 0:03 · the other writer"
	await h.eventually(aiStatus, (s) => /Waiting .*the other writer/.test(s), 'the Assistant\'s status line says it waits', 20000);
	h.check(!(await has('TWO-A1')), 'its box is not made while the other writer\'s call runs');
	const shown = await page.getByText(/Waiting .*the other writer/).first().isVisible().catch(() => false);
	h.check(shown, 'the person sees "Waiting … the other writer" in the AI window');
	const w1 = await writers();
	h.check(w1?.writing === 'app' && short(w1?.waiting) === '["assistant"]' && w1?.note === 'waiting for the other writer', 'status.writers: an app writes, the Assistant waits', short(w1));
	h.check(!/g_9/.test(short(w1)), 'status.writers names no connection');
	await page.evaluate(() => window.__release());
	await promptDone('TWO');
	h.check(await has('TWO-A1'), 'released: the Assistant\'s call ran');
	h.check(!/Waiting/.test(await aiStatus()), 'the status line is clear again');
	h.check((await writers()) === null, 'status has no writers field when nobody writes or waits');
	// the other way round: the Assistant's call is running, the app's call waits, then lands
	await page.evaluate(() => {
		window.__held = window.__tp.test.v1.history.writerTurn('assistant', () => new Promise((r) => (window.__release = r)));
	});
	const idWait = send('create_objects', box('C3', 7));
	await h.eventually(writers, (w) => w?.writing === 'assistant' && short(w?.waiting) === '["app"]', 'status.writers: the Assistant writes, an app waits', 20000);
	h.check(!(await has('C3')), 'the app\'s box is not made while the Assistant\'s call runs');
	await page.evaluate(() => window.__release());
	const c3 = await relay.answer(idWait, 30000);
	h.check(!c3?.error && (await has('C3')), 'released: the app\'s call ran, no error', short(c3?.error));
	// a wait past the limit: refused busy, nothing changed
	await page.evaluate(() => {
		window.__held = window.__tp.test.v1.history.writerTurn('assistant', () => new Promise((r) => (window.__release = r)));
	});
	// the page's clock: the limit is the app's own timer, and the test process's clock can run slow or jump beside it (WSL)
	const pageNow = () => page.evaluate(() => performance.now());
	const tb = await pageNow();
	const c4 = await call('create_objects', box('C4', 8), 40000);
	const took = Math.round((await pageNow()) - tb);
	const words = String(c4?.error?.message ?? c4?.result?.error ?? '');
	h.check(/^busy: the other writer \(the person's Assistant\)/.test(words) && /nothing was changed/.test(words), 'past the limit the app\'s call is refused "busy" in words that say who and that nothing changed', took + ' ms ' + short(c4));
	h.check(took >= 14000 && took < 30000, 'after the 15 s wait', took + ' ms');
	h.check(!(await has('C4')), 'and its box was not made');
	await page.evaluate(() => window.__release());
	const c5 = await call('create_objects', box('C5', 9));
	h.check(!c5?.error && (await has('C5')), 'the next call runs as soon as the turn is free', short(c5?.error));

	console.log('\n=== 3. both building for real, no holds ===');
	const depth3 = (await steps()).length;
	await prompt('SIX');
	const idLamp = send('create_objects', lamp('L-', 12));
	await prompt('SEVEN').catch(() => {}); // a second prompt while one runs is not started (the Assistant is busy): harmless
	const built = await relay.answer(idLamp, 60000);
	await promptDone('SIX');
	const all3 = await names();
	h.check(!built?.error && ['L-base', 'L-arm', 'L-shade', 'L-head', 'L-lamp'].every((n) => all3.includes(n)), 'the app\'s five-part build is whole', short(built?.error));
	h.check(['SIX-A1', 'SIX-A2', 'SIX-A3'].every((n) => all3.includes(n)), 'the prompt\'s three boxes are in');
	const s3 = (await steps()).slice(depth3);
	console.log('steps: ' + short(s3));
	const lane3 = s3.filter((s) => s.lane === 'assistant');
	h.check(lane3.length === 1 && lane3[0].n === 3 * perBox, 'the prompt is one step of exactly its three boxes', short(lane3));
	const app3 = s3.filter((s) => s.actor && !s.lane);
	h.check(app3.length === 1 && app3[0].n > 3 * perBox, 'the build is one step of the app', short(app3));
	h.check(s3.length === 2 && !s3.some((s) => s.label === 'Batch'), 'two steps, no "Batch"', String(s3.length));
	const u3 = await call('history', { action: 'undo' });
	const after3 = await names();
	h.check(u3?.result?.count === 1 && !after3.some((n) => /^L-/.test(n)), 'the app\'s history took its whole build back', short(u3?.result ?? u3?.error));
	h.check(['SIX-A1', 'SIX-A2', 'SIX-A3'].every((n) => after3.includes(n)), 'and none of the prompt\'s boxes');

	await h.finish(browser);
});
