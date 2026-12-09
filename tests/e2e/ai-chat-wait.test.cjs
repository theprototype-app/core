// 197-chat-wait — the in-app chat while it waits and after, against a MOCK provider (an in-page fetch stub: no
// network, no keys). What a person sees in the assistant window:
//   1. the status row: a running clock and what it waits on (request sent / thinking / rate limit retry), with the
//      silence limit said up front;
//   2. Details on every reply and error: provider, model, tokens, times, the server and its status code, the raw
//      answer with keys removed;
//   3. provider errors in plain words (rate limit with the wait and the tries, too large for the plan with the
//      numbers), never raw JSON;
//   4. an empty reply is its own error with "Choose a model" (it opens Settings > AI), and "Always show details
//      line" prints the line without a press;
//   8. (197-chat-actions) the action row under each message: Copy, Details, Raw with their own copy buttons inside
//      the panels, Resend / Edit & resend on a sent message, Retry / Retry with another model on a reply;
//   5. Stop keeps what arrived and says so (no bare "Cancelled");
//   6. the limit is silence: nothing for the provider's limit ends the request with its own words, before and
//      after the first byte, and the text that came is kept;
//   7. thirty silent seconds: Keep waiting / Stop / Switch model.
const h = require('./helpers.cjs');

const APP = (process.env.APP_URL || 'https://theprototype.app:5173/').replace(/\/+$/, '');
const BASE = APP + '/mock-chat-wait/v1';
const HOST = new URL(APP).hostname;
const KEY = 'sk-e2emockkey12345678';

const say = (content, finish = null) => ({ choices: [{ delta: { content }, finish_reason: finish }] });
const think = (text) => ({ choices: [{ delta: { reasoning_content: text } }] });
const usage = (i, o) => ({ id: 'cmpl-e2e', model: 'mock-1', choices: [], usage: { prompt_tokens: i, completion_tokens: o } });
const GROQ_413 = JSON.stringify({
	error: {
		message:
			'Request too large for model `qwen/qwen3.8-27b` in organization `org_01abc` service tier `on_demand` on input tokens per minute (ITPM): Limit 7000, Requested 8421, please reduce your message size and try again.',
		type: 'tokens',
		code: 'rate_limit_exceeded'
	}
});

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	// ---- the mock provider: window.__mock.plan is a queue of answers, one per request ----
	await page.evaluate((base) => {
		const real = window.fetch.bind(window);
		const enc = new TextEncoder();
		const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
		const M = (window.__mock = { plan: [], requests: [], streams: [] });
		window.fetch = (url, init = {}) => {
			// the client may send an absolute or a same-origin relative address
			if (!new URL(String(url?.url ?? url), location.href).href.startsWith(base)) return real(url, init);
			const body = JSON.parse(init.body || '{}');
			M.requests.push({ url: String(url), body });
			const step = M.plan.shift() || { chunks: [{ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }] };
			return new Promise((resolve, reject) => {
				let ctl = null;
				init.signal?.addEventListener('abort', () => {
					const e = new DOMException('The user aborted a request.', 'AbortError');
					reject(e);
					try {
						ctl?.error(e);
					} catch {}
				});
				const go = () => {
					if (init.signal?.aborted) return;
					if (step.status && step.status !== 200) return resolve(new Response(step.body || '', { status: step.status, headers: step.headers || {} }));
					if (body.stream === false)
						return resolve(new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: step.text || '' }, finish_reason: 'stop' }], ...(step.usage ? { usage: step.usage } : {}) }), { status: 200, headers: { 'content-type': 'application/json' } }));
					const stream = new ReadableStream({ start: (c) => void (ctl = c) });
					const send = (o) => ctl.enqueue(enc.encode('data: ' + (typeof o === 'string' ? o : JSON.stringify(o)) + '\n\n'));
					const handle = {
						send,
						end: () => {
							send('[DONE]');
							ctl.close();
						}
					};
					M.streams.push(handle);
					resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
					(async () => {
						for (const c of step.chunks || []) {
							if (c.wait) await sleep(c.wait);
							else if (!init.signal?.aborted) send(c);
						}
						if (!step.hold && !init.signal?.aborted) handle.end();
					})();
				};
				// gate: the answer starts only when the test calls __mock.release() (a slow slot cannot miss a phase)
				if (step.gate) M.release = go;
				else setTimeout(go, step.delay || 0);
			});
		};
	}, BASE);
	const plan = (...steps) => page.evaluate((s) => void (window.__mock.plan = s), steps);
	const requests = () => page.evaluate(() => window.__mock.requests.map((r) => r.body));

	const providerId = await page.evaluate(
		([base, key]) => {
			const p = window.__tp.test.v1.aiProviders;
			const id = p.addAiProvider({ preset: 'custom', label: 'E2EMock', baseUrl: base, apiKey: key, model: 'mock-1' });
			p.setAiEnabled(true);
			return typeof id === 'string' ? id : null;
		},
		[BASE, KEY]
	);
	const activeId = () =>
		page.evaluate(() => new Promise((r) => window.__tp.test.v1.aiProviders.aiActiveProvider.subscribe((v) => r(v))()));
	const pid = providerId || (await activeId());
	const patchProvider = (patch) => page.evaluate(([id, p]) => void window.__tp.test.v1.aiProviders.updateAiProvider(id, p), [pid, patch]);

	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	await page.waitForSelector('#ai-send');
	const W = '#ai-assistant-window ';
	const send = async (text) => {
		await page.fill(W + 'input[type="text"]', text);
		await page.click('#ai-send');
	};
	const text = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((e) => e.textContent.trim().replace(/\s+/g, ' ')), W + sel);
	const last = async (sel) => (await text(sel)).at(-1) || '';
	const busy = () => page.evaluate(() => new Promise((r) => window.__tp.test.v1.aiAssistant.aiBusy.subscribe((v) => r(v))()));
	const idle = (label) => h.eventually(busy, (b) => b === false, label, 20000);
	const rows = () => page.evaluate(() => new Promise((r) => window.__tp.test.v1.aiAssistant.aiMessages.subscribe((m) => r(m.map((x) => ({ role: x.role, content: x.content, stats: x.stats ?? null, action: x.action ?? null, more: !!x.statsMore }))))()));
	const reset = () => page.evaluate(() => window.__tp.test.v1.aiAssistant.resetAiConversation());

	// ---- 1: the status row ----------------------------------------------------------------------------------
	// each phase is held until the test has seen it: a read from the page can take seconds on a loaded slot
	await plan({ gate: true, hold: true });
	await send('hi');
	await h.eventually(() => last('.ai-wait'), (t) => /^Waiting \d:\d\d · request sent, waiting for the first reply( · large request ~\d+k tokens, thinking models may take a minute or more)? · will stop if nothing arrives for 3:00$/.test(t), '1.1 the row says the request is sent, the clock runs, and when it would stop', 20000);
	h.check((await page.getAttribute(W + '.ai-wait', 'role')) === 'status', '1.2 the row is a status region');
	await page.evaluate((c) => {
		window.__mock.release();
		return new Promise((r) => setTimeout(() => r(window.__mock.streams.at(-1).send(c)), 50));
	}, think('let me see'));
	await h.eventually(() => last('.ai-wait'), (t) => /^Thinking \d:\d\d · the model is thinking$/.test(t), '1.3 thinking deltas turn the row to "Thinking m:ss"', 20000);
	await page.evaluate((cs) => {
		const st = window.__mock.streams.at(-1);
		for (const c of cs) st.send(c);
		st.end();
	}, [say('Hello there', 'stop'), usage(12, 3)]);
	await idle('1.4 the prompt ends');
	h.check((await last('.ai-reply')) === 'Hello there', '1.5 the reply arrived (' + (await last('.ai-reply')) + ')');
	h.check((await text('.ai-wait')).length === 0, '1.6 no status row after the reply');

	// ---- 2: Details on the reply ----------------------------------------------------------------------------
	h.check((await text('.ai-stats-line')).length === 0, '2.1 the details line is hidden by default');
	h.check((await last('.ai-stats-i')) === 'Details', '2.2 the reply has a Details button');
	await page.click(W + '.ai-stats-i');
	const line = await last('.ai-stats-line');
	h.check(/^E2EMock · mock-1 · 12 in \/ 3 out tokens · first reply \d[\d.]* s · total \d[\d.]* s · /.test(line), '2.3 provider, model, tokens and times (' + line + ')');
	h.check(line.endsWith(' · ' + HOST + ' (200)'), '2.4 the server and its status code');
	h.check((await last('.ai-stats-i')) === 'Hide details', '2.7 the button closes them again');
	// 197-chat-actions: the raw answer is its own panel (the Raw button of the same row)
	await page.locator(W + '.ai-acts[data-side="reply"] .ai-raw-i').last().click();
	const raw = await last('.ai-raw');
	h.check(/"finish_reason": "stop"/.test(raw) && /"prompt_tokens": 12/.test(raw), '2.5 the raw answer is there');
	h.check(!raw.includes(KEY) && !line.includes(KEY), '2.6 no key in the details');

	// ---- 3: provider errors in plain words --------------------------------------------------------------------
	await reset();
	await plan({ status: 429, body: 'slow down', headers: { 'retry-after': '15' } }, { chunks: [say('After the wait', 'stop'), usage(5, 2)] });
	await send('again');
	await h.eventually(() => last('.ai-wait'), (t) => /^Waiting \d:\d\d · rate limited \(429\), retry in \d+ s$/.test(t), '3.1 a 429 shows the wait until the retry', 14000);
	await h.eventually(busy, (b) => b === false, '3.2 the retry ends the prompt', 40000);
	h.check((await last('.ai-reply')) === 'After the wait', '3.3 the retry got the reply');
	await page.click(W + '.ai-stats-i');
	h.check(/ · 1 retry · /.test(await last('.ai-stats-line')), '3.4 the details count the retry (' + (await last('.ai-stats-line')) + ')');

	await reset();
	const limited = { status: 429, body: '{"error":{"message":"Rate limit reached","code":"rate_limit_exceeded"}}', headers: { 'retry-after': '1' } };
	await plan(limited, limited, limited);
	await send('thrice');
	await idle('3.5 three 429s end the prompt');
	const e429 = await last('.ai-err');
	h.check(e429.startsWith('Rate limited (429). E2EMock asks to wait 1 s. Tried again 2 times and it is still limited.'), '3.6 the final 429 names the wait and the tries (' + e429 + ')');
	h.check((await text('.ai-stats-i')).length >= 1, '3.7 the error has a Details button');
	await page.click(W + '.ai-stats-i');
	h.check((await last('.ai-stats-line')).endsWith(HOST + ' (429)'), '3.8 its details carry the status code');
	await page.locator(W + '.ai-acts[data-side="reply"] .ai-raw-i').first().click();
	h.check(/rate_limit_exceeded/.test(await last('.ai-raw')), '3.9 and the provider’s own JSON');

	await reset();
	await plan({ status: 413, body: GROQ_413 });
	await send('a very long request');
	await idle('3.10 a 413 ends the prompt');
	const e413 = await last('.ai-err');
	h.check(e413 === 'Too large for E2EMock on_demand tier, model qwen/qwen3.8-27b: this request is 8,421 tokens, your limit is 7,000 tokens/min. Use a smaller tool set (compact) or another model/plan.', '3.11 too large reads as a sentence with the numbers (' + e413 + ')');
	h.check(!/[{}]|Request failed/.test(e413), '3.12 no raw JSON in the error row');

	// a streamed request answered with an error status (the sweep's 404: the app sat on "thinking"): the error shows
	// at once and the prompt ends; and an error line inside a 200 stream ends the reply as that error, text kept
	await reset();
	await plan({ status: 404, body: '[{"error":{"code":404,"message":"models/gemini-decision-1 is not found for API version v1main, or is not supported for generateContent.","status":"NOT_FOUND"}}]', headers: { 'content-type': 'text/event-stream' } });
	await send('a model that is gone');
	await h.eventually(() => last('.ai-err'), (t) => t.length > 0, '3.13 a 404 on a streamed request shows an error', 8000);
	await idle('3.14 and the prompt ends (no endless thinking)');
	h.check((await text('.ai-wait')).length === 0 && (await requests()).at(-1).stream === true, '3.15 no status row is left; the request was a streamed one');
	await page.click(W + '.ai-stats-i');
	const line404 = await last('.ai-stats-line');
	await page.locator(W + '.ai-acts[data-side="reply"] .ai-raw-i').first().click();
	h.check(line404.endsWith(HOST + ' (404)') && /gemini-decision-1 is not found/.test(await last('.ai-raw')), '3.16 Details carry the 404 and the provider’s words');
	await reset();
	await plan({ chunks: [say('Half a reply'), { error: { code: 503, message: 'The model is overloaded. Please try again later.', status: 'UNAVAILABLE' } }], hold: true });
	await send('break midway');
	await h.eventually(() => last('.ai-err'), (t) => t === 'E2EMock is busy (503) — try again in a moment, or switch model.', '3.17 an error line inside the stream ends the reply as that error', 8000);
	await idle('3.18 the prompt ends');
	h.check((await last('.ai-reply')) === 'Half a reply', '3.19 the text before the error is kept');

	// (section 4 runs LAST: an empty streamed turn makes the client ask this provider unstreamed for the rest of the
	// session, and the sections before it need a stream)
	// ---- 5: Stop keeps what arrived -------------------------------------------------------------------------
	await reset();
	await plan({ chunks: [say('Partial answer')], hold: true });
	await send('stop me');
	await h.eventually(() => last('.ai-reply'), (t) => t === 'Partial answer', '5.1 part of a reply is on screen');
	await page.evaluate(() => window.__tp.test.v1.aiAssistant.stopAi());
	await idle('5.2 Stop ends the prompt');
	h.check((await last('.ai-reply')) === 'Partial answer', '5.3 the partial reply stays');
	const stopped = await last('.ai-stopped');
	h.check(/^Stopped after 0:\d\d\. Kept the reply so far\.$/.test(stopped), '5.4 the stop line says what was kept (' + stopped + ')');
	const after = await rows();
	h.check(!after.some((m) => /^Cancelled/.test(m.content)), '5.5 no bare "Cancelled"');
	h.check(after.filter((m) => m.stats && m.role !== 'user').length === 2 && after.find((m) => m.role === 'user' && m.stats)?.more === true && after.at(-1).stats.end === 'stopped' && after.at(-2).more, '5.6 the reply and the stop line both carry the details');
	await page.locator(W + '.ai-stats-i').last().click();
	h.check(/ · stopped · /.test(await last('.ai-stats-line')), '5.7 the details say stopped (' + (await last('.ai-stats-line')) + ')');

	// ---- 6: the limit is silence ----------------------------------------------------------------------------
	await patchProvider({ idleSec: 5, thinking: 'high' });
	await reset();
	await plan({ delay: 600000 });
	await send('nobody home');
	await h.eventually(() => last('.ai-err'), (t) => /^No reply started within 5 s — the server sent nothing at all/.test(t), '6.1 no byte for the limit: its own error', 12000);
	await idle('6.2 the silent request ended');
	h.check((await requests()).at(-1).reasoning_effort === 'high', '6.3 the provider’s thinking level went out as reasoning_effort');
	await reset();
	await plan({ chunks: [say('Half an ans')], hold: true });
	await send('half');
	await h.eventually(() => last('.ai-err'), (t) => /^The reply went silent for 5 s — .*what arrived is kept/.test(t), '6.4 silence after the first byte: its own error', 12000);
	h.check((await last('.ai-reply')) === 'Half an ans', '6.5 the half reply is kept');
	await idle('6.6 ended');
	// a stream that keeps sending is never cut, however long it runs (9 s here against a 5 s limit)
	await reset();
	await plan({ chunks: [think('a'), { wait: 3000 }, think('b'), { wait: 3000 }, think('c'), { wait: 3000 }, say('Long thought', 'stop')] });
	await send('think long');
	await h.eventually(() => last('.ai-reply'), (t) => t === 'Long thought', '6.7 nine seconds of thinking under a five second limit: not cut off', 20000);
	await idle('6.8 ended');
	h.check(!(await rows()).some((m) => m.role === 'error'), '6.9 no error on the long thinking run');
	await patchProvider({ idleSec: undefined, thinking: undefined });

	// ---- 7: thirty silent seconds ---------------------------------------------------------------------------
	await reset();
	await plan({ chunks: [think('hm')], hold: true });
	await send('go quiet');
	await page.waitForSelector('#ai-keep-waiting', { timeout: 45000 });
	const quiet = await last('.ai-wait');
	h.check(/^Gone quiet \d:\d\d · nothing more for \d:\d\d, will stop at 3:00 of silence$/.test(quiet), '7.1 the row says it went quiet and when it stops (' + quiet + ')');
	h.check((await text('.ai-quiet button')).join('|') === 'Keep waiting|Stop|Switch model', '7.2 the three choices');
	await page.click('#ai-keep-waiting');
	await h.eventually(() => page.$$eval('#ai-keep-waiting', (l) => l.length), (n) => n === 0, '7.3 Keep waiting takes the choices away');
	h.check(/^Thinking /.test(await last('.ai-wait')) && (await busy()), '7.4 and the request goes on');
	await page.evaluate(() => {
		const s = window.__mock.streams.at(-1);
		s.send({ choices: [{ delta: { content: 'Worth the wait' }, finish_reason: 'stop' }] });
		s.end();
	});
	await idle('7.5 the reply ends it');
	h.check((await last('.ai-reply')) === 'Worth the wait', '7.6 the late reply arrived');

	await page.evaluate((base) => void window.__tp.test.v1.aiProviders.addAiProvider({ preset: 'custom', label: 'E2EOther', baseUrl: base, apiKey: 'k', model: 'mock-2' }), BASE);
	await page.evaluate((id) => void window.__tp.test.v1.aiProviders.setAiActiveProvider(id), pid);
	await reset();
	await plan({ delay: 600000 });
	await send('nothing at all');
	await page.waitForSelector('#ai-switch-model', { timeout: 45000 });
	const none = await last('.ai-wait');
	h.check(/^No reply yet \d:\d\d · nothing for \d:\d\d, will stop at 3:00 of silence$/.test(none), '7.7 before any byte it reads "No reply yet" (' + none + ')');
	await page.click('#ai-switch-model');
	await idle('7.8 Switch model stops the request');
	h.check(/^Stopped after 0:\d\d\. Nothing had arrived yet\.$/.test(await last('.ai-stopped')), '7.9 the stop line says nothing had arrived');
	h.check((await page.evaluate(() => document.activeElement && document.activeElement.id)) === 'ai-target', '7.10 and the Talk-to list has the focus');


	// ---- 4: an empty reply; Choose a model; the always-on line -------------------------------------------------
	await reset();
	await plan({ chunks: [{ choices: [{ delta: {}, finish_reason: 'stop' }] }] }, { text: '' }); // streamed, then the unstreamed retry
	await send('say nothing');
	await idle('4.1 an empty reply ends the prompt');
	const empty = await last('.ai-err');
	h.check(empty.startsWith('Empty reply: E2EMock ended the answer with no text and no tool call.'), '4.2 an empty reply is an error with its own words (' + empty + ')');
	h.check(!(await rows()).some((m) => m.content === '(no response)'), '4.3 no "(no response)" bubble');
	h.check((await text('.ai-err-link')).join() === 'Choose a model', '4.4 it offers Choose a model');
	await page.click(W + '.ai-err-link');
	await page.waitForSelector('#ai-reply-details', { timeout: 10000 });
	h.check(true, '4.5 Choose a model opens Settings > AI');
	await page.click('#ai-reply-details');
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
	await reset();
	await plan({ text: 'With the line', usage: { prompt_tokens: 4, completion_tokens: 2 } }); // unstreamed by now, see above
	await send('line please');
	await idle('4.6 a reply with the setting on');
	await h.eventually(() => last('.ai-sum'), (t) => /^4 in \/ 2 out · \d[\d.]* s$/.test(t), '4.7 "Always show details line": the one-line summary is there without a press');
	h.check((await text('.ai-raw')).length === 0 && (await text('.ai-stats-line')).length === 0, '4.8 the details and the raw answer still wait for their buttons');

	// ---- 8: the action row under each message (197-chat-actions) --------------------------------------------
	// one exchange is on screen: "line please" -> "With the line", the summary setting is on
	const ans = (t, i, o) => ({ text: t, usage: { prompt_tokens: i, completion_tokens: o }, chunks: [say(t, 'stop'), usage(i, o)] });
	const acts = (side) => page.evaluate(([w, sd]) => [...document.querySelectorAll(w + '.ai-acts[data-side="' + sd + '"]')].map((r) => [...r.querySelectorAll('button')].map((b) => b.dataset.act).join(',')), [W, side]);
	const act = (side, name, nth = -1) => {
		const all = page.locator(W + '.ai-acts[data-side="' + side + '"] [data-act="' + name + '"]');
		return (nth < 0 ? all.last() : all.nth(nth)).click();
	};
	const users = async () => (await rows()).filter((r) => r.role === 'user').map((r) => r.content);
	const sentTurns = async () => (await requests()).at(-1).messages.filter((m) => m.role === 'user').length;
	await page.evaluate(() => {
		window.__copied = null;
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => ((window.__copied = t), Promise.resolve()) } });
	});
	const copied = () => page.evaluate(() => window.__copied);
	// a resend starts a moment after the press (it loads its helper first): wait for the answer, then for the end
	const arrived = async (reply, label) => {
		await h.eventually(() => last('.ai-reply'), (t) => t === reply, label, 20000);
		await h.eventually(busy, (b) => b === false, label + ' (ended)', 20000);
	};

	h.check((await acts('sent')).join('|') === 'copy,details,raw,resend,edit', '8.1 a sent message: Copy, Details, Raw, Resend, Edit & resend (' + (await acts('sent')).join('|') + ')');
	h.check((await acts('reply')).join('|') === 'copy,details,raw,retry,model', '8.2 a reply: Copy, Details, Raw, Retry, Retry with another model; no Copy raw in the row (' + (await acts('reply')).join('|') + ')');
	h.check(/^2 words · 4 tokens sent$/.test((await text('.ai-sum'))[0] || ''), '8.3 the summary under the sent message (' + (await text('.ai-sum'))[0] + ')');
	await page.click(W + '.ai-reply');
	h.check(await page.evaluate((w) => document.querySelector(w + '.ai-reply + .ai-acts')?.classList.contains('ai-acts-on') === true, W), '8.4 a tap on the message opens its action row');
	// a11y-controls A6: a closed action row is still in the Tab order; Tab into it shows the row (focus-within)
	await page.click(W + '.ai-reply'); // a second tap closes it
	const tabbed = await page.evaluate(async (w) => {
		const row = document.querySelector(w + '.ai-reply + .ai-acts');
		const btn = row?.querySelector('[data-act="copy"]');
		const closed = !row?.classList.contains('ai-acts-on');
		btn?.focus();
		// the row fades in (and may still be fading out from the tap that closed it): read it once the fade has ended
		await new Promise((r) => setTimeout(r, 600));
		const cs = row ? getComputedStyle(row) : null;
		return { closed, focused: document.activeElement === btn, opacity: cs?.opacity, display: cs?.display, h: Math.round(row?.getBoundingClientRect().height ?? 0) };
	}, W);
	h.check(tabbed.closed && tabbed.focused && tabbed.opacity === '1' && tabbed.display !== 'none' && tabbed.h > 0, '8.4b a closed action row takes focus from the keyboard and shows itself (' + JSON.stringify(tabbed) + ')');
	await page.click(W + '.ai-reply');
	await act('reply', 'copy');
	h.check((await copied()) === 'With the line', '8.5 Copy copies the message text');

	await act('sent', 'details');
	const sd = await last('[data-panel="details"] .ai-dl');
	h.check(/Message 2 words · 11 characters/.test(sd) && /Tokens sent 4 \(the provider’s count\)/.test(sd), '8.6 sent Details: words, characters, the tokens sent (' + sd.slice(0, 90) + ')');
	h.check(/Estimate ~[\d.]+k? in the first request: system [\d.]+k? · tools [\d.]+k? \(\d+\) · history 0 · scene [\d.]+k? · message 3/.test(sd), '8.7 and the estimate by part: system, tools (count), history, scene, message');
	h.check(sd.includes('Model E2EMock · mock-1') && sd.includes('Endpoint ' + HOST) && sd.includes('Thinking provider default'), '8.8 model, provider, endpoint and the thinking setting');
	await page.click(W + '[data-panel="details"] [data-act="copy-details"]');
	h.check(/^Message: 2 words/.test((await copied()) || '') && /\nEndpoint: /.test(await copied()), '8.9 Copy details is inside the Details panel');

	await act('sent', 'raw');
	const req = await last('.ai-raw-req');
	h.check(/"model": "mock-1"/.test(req) && /Request: line please/.test(req) && !req.includes(KEY), '8.10 sent Raw: the request as JSON, no key');
	const folded = await page.evaluate((w) => { const d = document.querySelector(w + '.ai-raw-tools'); return d ? [d.open, d.querySelector('summary').textContent.trim()] : null; }, W);
	h.check(!!folded && folded[0] === false && /^Tool schemas \(\d+\)$/.test(folded[1]) && /listed apart/.test(req), '8.11 the tool schemas are folded (' + JSON.stringify(folded) + ')');
	await page.click(W + '[data-panel="raw"] [data-act="copy-raw"]');
	h.check(/^\/\/ request\n/.test((await copied()) || '') && /\n\/\/ tools\n/.test(await copied()) && !(await copied()).includes(KEY), '8.12 Copy raw is inside the Raw panel: request and tools, no key');
	await act('sent', 'raw');

	await act('reply', 'details');
	const rd = await last('[data-panel="details"] .ai-dl');
	h.check(/Tokens out 2/.test(rd) && /Total time \d[\d.]* s/.test(rd) && /Stop reason stop/.test(rd), '8.13 reply Details: tokens out, times, stop reason (' + rd + ')');
	await act('reply', 'details');

	await plan(ans('Second try', 5, 2));
	await act('reply', 'retry');
	await arrived('Second try', '8.14 Retry runs the prompt again');
	h.check((await users()).join('|') === 'line please' && (await last('.ai-reply')) === 'Second try', '8.15 the reply is replaced, the sent message stays once (' + (await users()).join('|') + ' / ' + (await last('.ai-reply')) + ')');
	h.check((await sentTurns()) === 1, '8.16 the model got the message once, not twice (' + (await sentTurns()) + ' user turns)');

	await act('sent', 'edit');
	await h.eventually(async () => [await page.inputValue(W + 'input[type="text"]'), (await text('#ai-editing')).length].join('|'), (v) => v === 'line please|1', '8.17 Edit & resend puts the words back in the composer and says so', 20000);
	await plan(ans('Edited answer', 6, 2));
	await send('line two');
	await arrived('Edited answer', '8.18 the edited message is sent');
	h.check((await users()).join('|') === 'line two' && (await last('.ai-reply')) === 'Edited answer' && (await text('#ai-editing')).length === 0, '8.19 it replaces the message it came from (' + (await users()).join('|') + ')');
	h.check(/Request: line two$/.test(String((await requests()).at(-1).messages.at(-1).content)) && (await sentTurns()) === 1, '8.20 the model sees the new words only');

	await plan(ans('Third', 7, 1));
	await send('and another');
	await idle('8.21 a second exchange');
	await plan(ans('From the first again', 8, 3));
	const preCut = (await rows()).map((r) => r.role + ':' + r.content).join('\n');
	const preCutN = (await rows()).length;
	await act('sent', 'resend', 0);
	await arrived('From the first again', '8.22 Resend on the first sent message');
	h.check((await users()).join('|') === 'line two' && (await last('.ai-reply')) === 'From the first again' && (await sentTurns()) === 1, '8.23 the conversation is cut there: later turns are gone from the window and from the request (' + (await users()).join('|') + ')');

	// 1.99: the cut is not a one-way door — the toast's Undo brings every row back
	await page.click('.toasts-stack button:has-text("Undo")');
	await h.eventually(async () => (await rows()).map((r) => r.role + ':' + r.content).join('\n'), (v) => v === preCut, '8.23a Undo puts every cut row back (' + preCutN + ' rows)', 20000);
	h.check((await users()).length === 2, '8.23b both exchanges are in the window again (' + (await users()).join('|') + ')');
	await plan(ans('From the first again', 8, 3));
	await act('sent', 'resend', 0);
	await arrived('From the first again', '8.23c the resend runs again so the rest of the run starts from the same state');

	const otherId = await page.evaluate(([base, key, back]) => {
		const p = window.__tp.test.v1.aiProviders;
		// a call that reaches the page twice (a slow slot) must not add it twice
		let have = null;
		p.aiProviders.subscribe((l) => void (have = l.find((x) => x.label === 'E2EOther')?.id ?? null))();
		const id = have ?? p.addAiProvider({ preset: 'custom', label: 'E2EOther', baseUrl: base, apiKey: key, model: 'mock-2' });
		p.setAiActiveProvider(back);
		return id;
	}, [BASE, KEY, pid]);
	await act('reply', 'model');
	h.check((await text('[data-panel="model"] .ai-model-pick')).join('|') === 'E2EOther · mock-2', '8.24 Retry with another model lists the other models (' + (await text('[data-panel="model"] .ai-model-pick')).join('|') + ')');
	await plan(ans('From the other model', 9, 4));
	await page.click(W + '[data-panel="model"] .ai-model-pick');
	await arrived('From the other model', '8.25 the retry runs');
	h.check((await requests()).at(-1).model === 'mock-2' && (await activeId()) === otherId, '8.26 it went to the other model, which is now the one talked to (' + (await requests()).at(-1).model + ')');
	h.check((await last('.ai-reply')) === 'From the other model' && (await users()).join('|') === 'line two', '8.27 and its answer replaced the reply');
	h.check(/^9 in \/ 4 out · /.test(await last('.ai-sum')), '8.28 the summary line is the new reply’s (' + (await last('.ai-sum')) + ')');
	const kept = await rows();
	h.check(kept.every((r) => !r.stats || !JSON.stringify(r.stats).includes(KEY)), '8.29 no key anywhere in the kept figures or raw JSON');

	await h.finish(browser);
});
