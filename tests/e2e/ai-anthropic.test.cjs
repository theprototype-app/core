// 197-anthropic-provider — the Anthropic (Claude) chat provider, against a FAKE Messages endpoint (an in-page fetch
// stub for the API address: no network, no key). What a person sees:
//   1. Settings > AI > Add provider lists "Anthropic (Claude)": the API address, "Will call .../v1/messages", the
//      newest models offered, no Temperature row;
//   2. a streamed reply, with the same Details line as every provider; the request carries the key header, the
//      API version and the browser access header, and no bearer token;
//   3. thinking shows in the status row; a tool call runs in the scene and its result goes back in ONE user turn,
//      after the model's own turn exactly as it wrote it;
//   4. errors in the same plain words: a rejected key (401), overloaded (529) waited out like a rate limit.
const h = require('./helpers.cjs');

const API = 'https://api.anthropic.com/v1';
const KEY = 'sk-ant-e2efakekey12345678';

const start = { type: 'message_start', message: { id: 'msg_e2e', model: 'claude-haiku-5-5', role: 'assistant', content: [], usage: { input_tokens: 12, output_tokens: 1 } } };
const end = (stop, out) => [{ type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: out } }, { type: 'message_stop' }];
const textTurn = (text, out = 3) => [
	start,
	{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
	{ type: 'ping' },
	{ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
	{ type: 'content_block_stop', index: 0 },
	...end('end_turn', out)
];
const toolTurn = [
	start,
	{ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
	{ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'One box will do.' } },
	{ wait: 2500 },
	{ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'E2ESIG' } },
	{ type: 'content_block_stop', index: 0 },
	{ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_e2e1', name: 'create_objects', input: {} } },
	{ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"objects": [{"kind": "primitive", "primitive": "Box", ' } },
	{ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '"name": "E2E Claude Box"}]}' } },
	{ type: 'content_block_stop', index: 1 },
	...end('tool_use', 30)
];
const err = (type, message) => JSON.stringify({ type: 'error', error: { type, message }, request_id: 'req_e2e' });

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	// ---- the fake endpoint: window.__fake.plan is a queue of answers, one per request to the API address ----
	await page.evaluate((api) => {
		const real = window.fetch.bind(window);
		const enc = new TextEncoder();
		const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
		const F = (window.__fake = { plan: [], requests: [], models: { data: [{ id: 'claude-fable-5-2' }, { id: 'claude-opus-5-5' }, { id: 'claude-sonnet-5-5' }, { id: 'claude-haiku-5-5' }, { id: 'claude-e2e-listed' }] } });
		window.fetch = async (url, init = {}) => {
			if (!String(url).startsWith(api)) return real(url, init);
			const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
			F.requests.push({ url: String(url), method: init.method || 'GET', headers, body: init.body ? JSON.parse(init.body) : null });
			if (String(url).startsWith(api + '/models')) return new Response(JSON.stringify(F.models), { status: 200, headers: { 'content-type': 'application/json' } });
			const step = F.plan.shift() || { events: [] };
			if (step.status && step.status !== 200) return new Response(step.body || '', { status: step.status, headers: step.headers || {} });
			let ctl = null;
			const stream = new ReadableStream({ start: (c) => void (ctl = c) });
			(async () => {
				for (const e of step.events) {
					if (e.wait) await sleep(e.wait);
					else ctl.enqueue(enc.encode('event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n'));
				}
				ctl.close();
			})();
			return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
		};
	}, API);
	const plan = (...steps) => page.evaluate((s) => void (window.__fake.plan = s), steps);
	const requests = (tail = '/messages') => page.evaluate(([api, t]) => window.__fake.requests.filter((r) => r.url === api + t), [API, tail]);

	// ---- 1: the preset in Settings ---------------------------------------------------------------------------
	await page.evaluate(() => {
		window.__tp.test.v1.settingsSection.set('ai');
		window.__tp.test.v1.settingsOpen.set(true);
	});
	await page.locator('#tools-add-chat').first().click({ timeout: 15000 });
	const options = await page.$$eval('#ai-form-preset option', (l) => l.map((o) => o.textContent.trim()));
	h.check(options.includes('Anthropic (Claude)') && options.at(-1).startsWith('Custom'), '1.1 the preset list has Anthropic (Claude), Custom stays last (' + options.join(' | ') + ')');
	await page.locator('#ai-form-preset').selectOption('anthropic');
	await page.waitForTimeout(250);
	h.check((await page.locator('#ai-form-base').inputValue()) === API, '1.2 the API address is filled in');
	const willCall = ((await page.locator('#ai-will-call').textContent().catch(() => '')) || '').trim();
	h.check(willCall === 'Will call ' + API + '/messages', '1.3 "Will call" names the Messages endpoint (' + willCall + ')');
	h.check((await page.locator('#ai-model-input').inputValue()) === 'claude-opus-5-5', '1.4 the default model is the newest Opus');
	h.check((await page.locator('#row-ai-temp').count()) === 0 && (await page.locator('#row-ai-thinking').count()) === 1, '1.5 no Temperature row (the API takes none), Thinking stays');
	await page.locator('#ai-form-key').fill(KEY);
	await page.locator('#ai-form-key').evaluate((el) => el.dispatchEvent(new Event('change', { bubbles: true })));
	await h.eventually(() => requests('/models?limit=1000'), (r) => r.length >= 1, '1.6 with a key the models are asked for');
	const m = (await requests('/models?limit=1000'))[0];
	h.check(m.headers['x-api-key'] === KEY && m.headers['anthropic-version'] === '2026-10-21' && m.headers['anthropic-dangerous-direct-browser-access'] === 'true' && !m.headers.authorization, '1.7 the models call carries the key header, the version and the browser access header');
	await page.locator('#ai-form-test').click();
	await page.locator('#ai-form-test', { hasText: 'Test connection' }).waitFor({ timeout: 25000 });
	const tested = ((await page.locator('#ai-test-result').textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
	h.check(/Connected|Configuration OK/.test(tested), '1.8 Test connection passes (' + tested + ')');
	await page.locator('#ai-model-input').fill('claude-haiku-5-5');
	await page.locator('#ai-model-input').evaluate((el) => el.blur());
	await page.locator('#ai-form-save').click();
	const saved = await page.evaluate(() => new Promise((r) => window.__tp.test.v1.aiProviders.aiProviders.subscribe((v) => r(v.map((p) => ({ id: p.id, preset: p.preset, baseUrl: p.baseUrl, model: p.model }))))()));
	const mine = saved.find((p) => p.preset === 'anthropic');
	h.check(!!mine && mine.baseUrl === API && mine.model === 'claude-haiku-5-5', '1.9 the provider is saved (' + JSON.stringify(mine) + ')');
	await page.evaluate((id) => {
		const p = window.__tp.test.v1.aiProviders;
		p.setAiActiveProvider(id);
		p.setAiEnabled(true);
		window.__tp.test.v1.settingsOpen.set(false);
		window.__tp.test.v1.aiAssistantHidden.set('');
	}, mine && mine.id);

	await page.waitForSelector('#ai-send');
	const W = '#ai-assistant-window ';
	const send = async (text) => {
		await page.fill(W + 'input[type="text"]', text);
		await page.click('#ai-send');
	};
	const text = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.textContent.trim().replace(/\s+/g, ' ')), W + sel);
	const last = async (sel) => (await text(sel)).at(-1) || '';
	const busy = () => page.evaluate(() => new Promise((r) => window.__tp.test.v1.aiAssistant.aiBusy.subscribe((v) => r(v))()));
	const idle = (label) => h.eventually(busy, (b) => b === false, label, 30000);
	const reset = () => page.evaluate(() => window.__tp.test.v1.aiAssistant.resetAiConversation());
	const sent = async () => (await requests()).length;

	// ---- 2: a streamed reply ---------------------------------------------------------------------------------
	await plan({ events: textTurn('Hello from the fake') });
	await send('hi');
	// the first send loads the assistant's code before it turns busy: wait for the reply itself, then for the end
	await h.eventually(() => last('.ai-reply'), (t) => t === 'Hello from the fake', '2.1a the reply arrives', 30000);
	await idle('2.1 the prompt ends');
	h.check((await last('.ai-reply')) === 'Hello from the fake', '2.2 the streamed text is the reply (' + (await last('.ai-reply')) + ')');
	const first = (await requests())[0];
	h.check(first.method === 'POST' && first.headers['x-api-key'] === KEY && first.headers['anthropic-version'] === '2026-10-21' && first.headers['anthropic-dangerous-direct-browser-access'] === 'true' && !first.headers.authorization, '2.3 POST /v1/messages with the key header, the version, the browser access header, no bearer');
	const b = first.body;
	h.check(b.model === 'claude-haiku-5-5' && b.stream === true && b.max_tokens > 0 && Array.isArray(b.system) && b.system.length === 1 && b.system[0].type === 'text' && b.system[0].text.length > 0 && !('temperature' in b) && !('tool_choice' in b), '2.4 the body: model, stream, max_tokens, the system prompt on top, no temperature, no forced tool');
	h.check(b.system[0]?.cache_control?.type === 'ephemeral' && b.messages.at(-1).content.at(-1).cache_control?.type === 'ephemeral' && (JSON.stringify(b).match(/"cache_control"/g) || []).length === 2, '2.4b prompt caching: one mark after tools + system, one on the newest message, no other');
	h.check(Array.isArray(b.tools) && b.tools.length > 0 && b.tools.every((t) => t.name && t.input_schema && !t.function), '2.5 the app tools go as name + input_schema (' + (b.tools || []).length + ' tools)');
	h.check(b.messages.every((x) => x.role === 'user' || x.role === 'assistant') && b.messages.at(-1).content.at(-1).text.includes('hi'), '2.6 only user and assistant turns in messages');
	await page.click(W + '.ai-stats-i');
	const line = await last('.ai-stats-line');
	h.check(/· claude-haiku-5-5 · 12 in \/ 3 out tokens · /.test(line) && line.endsWith(' · api.anthropic.com (200)'), '2.7 the Details line: model, tokens, the server and its status (' + line + ')');
	// 197-int: #1024 moved the raw answer under the reply's Raw button (ai-chat-wait 2.x opens it the same way)
	await page.locator(W + '.ai-acts[data-side="reply"] .ai-raw-i').last().click();
	const raw = await last('.ai-raw');
	h.check(/"stop_reason": "end_turn"/.test(raw) && !raw.includes(KEY) && !line.includes(KEY), '2.8 the raw answer is there, without the key');

	// ---- 3: thinking, then a tool call round trip ------------------------------------------------------------
	await reset();
	const before = await sent();
	await plan({ events: toolTurn }, { events: textTurn('The box is in.', 6) });
	await send('add a box');
	await h.eventually(() => last('.ai-wait'), (t) => /^Thinking 0:0\d · the model is thinking$/.test(t), '3.1 thinking events turn the status row to "Thinking m:ss"');
	await idle('3.2 the prompt ends');
	h.check((await last('.ai-reply')) === 'The box is in.', '3.3 the answer after the tool call (' + (await last('.ai-reply')) + ')');
	const turn = (await requests()).slice(before);
	h.check(turn.length === 2, '3.4 two requests: the call, then its result (' + turn.length + ')');
	const back = turn[1] ? turn[1].body.messages : [];
	const own = back.at(-2) || {};
	const result = back.at(-1) || {};
	h.check(own.role === 'assistant' && JSON.stringify(own.content.map((c) => c.type)) === '["thinking","tool_use"]' && own.content[0].signature === 'E2ESIG' && own.content[0].thinking === 'One box will do.', '3.5 the model turn goes back as written: thinking with its signature, then tool_use');
	h.check(own.content[1].id === 'toolu_e2e1' && own.content[1].input.objects[0].primitive === 'Box', '3.6 the tool input was put together from its pieces');
	h.check(result.role === 'user' && result.content.length === 1 && result.content[0].type === 'tool_result' && result.content[0].tool_use_id === 'toolu_e2e1' && !result.content[0].is_error, '3.7 one user turn with the tool_result, not an error (' + String(result.content && result.content[0] && result.content[0].content).slice(0, 80) + ')');
	h.check(/E2E Claude Box|uuid/.test(String(result.content && result.content[0] && result.content[0].content)), '3.8 the result is the scene tool own answer');

	// ---- 4: errors in plain words ----------------------------------------------------------------------------
	await reset();
	await plan({ status: 401, body: err('authentication_error', 'invalid x-api-key') });
	await send('with a bad key');
	await idle('4.1 a 401 ends the prompt');
	const e401 = await last('.ai-err');
	h.check(/Anthropic rejected the key \(401\)/.test(e401) && !e401.includes(KEY) && !/authentication_error/.test(e401), '4.2 a rejected key reads as a sentence, no raw JSON (' + e401.slice(0, 160) + ')');

	await reset();
	const n = await sent();
	await plan({ status: 529, body: err('overloaded_error', 'Overloaded'), headers: { 'retry-after': '2' } }, { events: textTurn('Back again') });
	await send('when it is busy');
	await h.eventually(() => last('.ai-wait'), (t) => /\(529\), retry in [12] s$/.test(t), '4.3 overloaded (529) shows the wait until the retry');
	await idle('4.4 the retry ends the prompt');
	h.check((await last('.ai-reply')) === 'Back again' && (await sent()) === n + 2, '4.5 the retry got the reply');

	await h.finish(browser);
});
