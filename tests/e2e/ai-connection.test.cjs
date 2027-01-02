// fix-batch-2 (1.45.1): AI connection setup against a mock OpenAI server (mockOpenAi.cjs — no
// GPU, no real keys). Drives Settings ▸ AI ▸ Add provider like a user: a base URL typed with no
// scheme and a pasted /chat/completions tail, then Test connection, through each failure mode.
// Counterfactuals on 1.45.0: §1 (no "Will call", the scheme-less URL fails to fetch), §3 (a
// raw "Request failed (400)"), §4 (always "CORS … vLLM"), §6 ("Testing…" forever), §7 (no hint).
// provider-cors-message (1.92): §9 the Allow-Headers '*' + key case, §10 a 401, §5b down + key.
// provider-redirect: §11 a request with a key stops at a redirect (the key never reaches the address
// redirected to) and the result says "Redirect refused"; without a key the redirect is followed.
const h = require('./helpers.cjs');
const { startMockOpenAi } = require('./mockOpenAi.cjs');

h.run(async () => {
	// provider-redirect: a SECOND origin (its own port), where the redirect mode points
	const other = await startMockOpenAi();
	const mock = await startMockOpenAi({ redirectTo: `https://localhost:${other.port}/ok` });
	// a port nothing listens on (the network case)
	const closed = await startMockOpenAi();
	const closedPort = closed.port;
	await closed.close();

	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	const openForm = async () => {
		await page.evaluate(() => {
			window.__tp.test.v1.settingsSection.set('ai');
			window.__tp.test.v1.settingsOpen.set(true);
		});
		await page.locator('#tools-add-chat').first().click({ timeout: 15000 });
		await page.locator('#ai-form-preset').selectOption('custom');
		await page.waitForTimeout(200);
	};
	/** fill the form and press Test; returns {text, ms} */
	const test = async (base, model = 'mock-model', key = '') => {
		await page.locator('#ai-form-base').fill(base);
		await page.locator('#ai-form-key').fill(key);
		await page.locator('#ai-model-input').fill(model);
		// close the model list without a key (Escape would close Settings)
		await page.locator('#ai-model-input').evaluate((el) => el.blur());
		await page.waitForTimeout(250);
		if (!(await page.locator('#ai-form-test').count()))
			console.log('DIAG settings', await page.evaluate(() => document.querySelector('[role=dialog]')?.textContent?.slice(0, 400)));
		const t0 = Date.now();
		await page.locator('#ai-form-test').click();
		await page.locator('#ai-form-test', { hasText: 'Test connection' }).waitFor({ timeout: 25000 });
		const text = ((await page.locator('#ai-test-result').textContent().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
		return { text, ms: Date.now() - t0 };
	};

	await openForm();

	// §1 B1: no scheme + a pasted endpoint tail -> https, the tail stripped, shown under the field
	await page.locator('#ai-form-base').fill(mock.bare('ok') + '/chat/completions');
	const willCall = ((await page.locator('#ai-will-call').textContent().catch(() => '')) || '').trim();
	h.check(willCall === 'Will call ' + mock.base('ok') + '/chat/completions', `§1 "Will call" shows the resolved address (${willCall})`);
	let r = await test(mock.bare('ok') + '/chat/completions');
	h.check(/Configuration OK/.test(r.text), `§1 a scheme-less URL with a pasted tail connects (${r.text})`);
	h.check(mock.requests.some((q) => q.mode === 'ok' && q.path === '/v1/models'), '§1 the app called <base>/v1/models');

	// §2 B6 + B3: a model the server does not list -> the completion probe decides, WITHOUT
	// max_tokens, and its reason is shown (it used to be thrown away)
	r = await test(mock.bare('unknownmodel'), 'mock-model');
	h.check(/did not respond/.test(r.text) && /Unknown model/.test(r.text) && /served-model-name/.test(r.text), `§2 the probe's reason is shown (${r.text})`);
	const probe = mock.requests.filter((q) => q.mode === 'unknownmodel' && q.path === '/v1/chat/completions' && q.method === 'POST').pop();
	h.check(!!probe && !('max_tokens' in (probe.body || {})) && !('max_completion_tokens' in (probe.body || {})), '§2 the probe sends no max_tokens');

	// §3 B3: Google's 400 API_KEY_INVALID reads as a key error
	r = await test(mock.bare('badkey'));
	h.check(/Key rejected/.test(r.text), `§3 a 400 API_KEY_INVALID is a key error (${r.text})`);

	// §4 B2: the server answers but sends no CORS header -> CORS, and NO vLLM flag for a
	// server that does not look like vLLM
	r = await test(mock.bare('nocors'));
	h.check(/browser blocked it \(CORS\)/.test(r.text), `§4 a missing CORS header is named as CORS (${r.text})`);
	h.check(!/vLLM|allowed-origins/.test(r.text), '§4 ... without naming vLLM for a non-vLLM server');

	// §5 B2: nothing listens -> unreachable, NOT CORS
	r = await test(`localhost:${closedPort}/v1`);
	h.check(/Could not reach/.test(r.text) && !/CORS/.test(r.text), `§5 a closed port is "could not reach", not CORS (${r.text})`);
	// §5b provider-cors-message: the same with a key (the gap's shape) still never claims CORS
	r = await test(`localhost:${closedPort}/v1`, 'mock-model', 'sk-e2e-secret');
	h.check(/Could not reach/.test(r.text) && !/CORS/.test(r.text), `§5b a closed port with a key is "could not reach", not CORS (${r.text})`);

	// §9 provider-cors-message (gap 8): Access-Control-Allow-Headers without Authorization and a key
	// (the bench's '*', which Firefox and Safari read that way). The preflight fails; the probe reaches
	// the server, so the message says CORS and names Authorization. Counterfactual on v1.91.0: "does not allow this site (CORS) — the
	// server must allow this site as an origin", no Authorization, and the probe went to /v1/models.
	const before9 = mock.requests.length;
	r = await test(mock.bare('noauthheader'), 'mock-model', 'sk-e2e-secret');
	h.check(/server is up but the browser blocked it \(CORS\)/.test(r.text), `§9 Allow-Headers without Authorization, with a key reads "server is up ... blocked (CORS)" (${r.text})`);
	h.check(/name Authorization in Access-Control-Allow-Headers/.test(r.text), `§9 ... and names Authorization (${r.text})`);
	h.check(!/Could not reach/.test(r.text), '§9 ... and not "Could not reach"');
	h.check((await page.locator('#ai-test-help').count()) === 1, '§9 the result links the setup guide');
	const probes9 = mock.requests.slice(before9).filter((q) => q.mode === 'noauthheader' && q.headers?.['sec-fetch-mode'] === 'no-cors');
	h.check(probes9.length === 1, `§9 one probe per press (${probes9.length})`);
	const p9 = probes9[0];
	h.check(!!p9 && p9.path === '/v1' && p9.method === 'GET', `§9 the probe goes to the typed URL only (${p9 && p9.method + ' ' + p9.path})`);
	h.check(!!p9 && !p9.headers.authorization && !p9.headers.cookie && !p9.headers.referer, `§9 the probe carries no key, no cookie, no referrer (${JSON.stringify(p9 && p9.headers)})`);
	h.check(!mock.requests.slice(before9).some((q) => q.mode === 'noauthheader' && q.method !== 'OPTIONS' && q.headers?.authorization), '§9 no request with the key got past the preflight');
	// the same server with no key works: the message above is about the header, not the server
	r = await test(mock.bare('noauthheader'));
	h.check(/Configuration OK/.test(r.text), `§9b the same server without a key connects (${r.text})`);
	h.check((await page.locator('#ai-test-help').count()) === 0, '§9b no guide link on success');

	// §10 (c) the server answered and refused the key: a key error, never CORS or "Could not reach"
	r = await test(mock.bare('needkey'), 'mock-model', 'wrong-key');
	h.check(/Invalid API key/.test(r.text) && !/CORS|Could not reach/.test(r.text), `§10 a 401 is a key error (${r.text})`);
	r = await test(mock.bare('needkey'), 'mock-model', 'good-key');
	h.check(/Configuration OK/.test(r.text), `§10b the right key connects (${r.text})`);
	await page.locator('#ai-form-key').fill('');

	// §11 provider-redirect: the server answers the keyed request with a redirect to another origin.
	// Before: the browser followed it and the Test said "Configuration OK" off the other server.
	// the key goes in BEFORE the redirecting URL: typing the URL lists the models, and a list request made
	// while the key field is still empty (cleared in §10) carries no key, so it may follow the redirect by design
	await page.locator('#ai-form-key').fill('sk-e2e-secret');
	const before11 = mock.requests.length;
	r = await test(mock.bare('redirect'), 'mock-model', 'sk-e2e-secret');
	h.check(/Redirect refused: localhost:\d+ answered with a redirect/.test(r.text), `§11 a keyed request that meets a redirect reads "Redirect refused" (${r.text})`);
	h.check(!/CORS|Could not reach|Configuration OK|sk-e2e-secret/.test(r.text), '§11 ... and not CORS, "Could not reach" or OK, and no key in the words');
	h.check((await page.locator('#ai-test-help').count()) === 0, '§11 no CORS guide link under a redirect result');
	h.check(other.requests.length === 0, `§11 nothing reached the address redirected to (${other.requests.length} requests)`);
	const seen11 = mock.requests.slice(before11).filter((q) => q.mode === 'redirect');
	// (the form's own model-list refresh asks /models too, so this is a floor, not a count)
	h.check(seen11.some((q) => q.method === 'GET' && q.headers.authorization === 'Bearer sk-e2e-secret'), `§11 the keyed request reached the typed server (${seen11.map((q) => q.method + ' ' + q.path).join(', ')})`);
	h.check(!seen11.some((q) => q.headers['sec-fetch-mode'] === 'no-cors'), '§11 no probe was needed to tell a redirect');
	// a redirect the page may not read (no Allow-Origin on it) stays a CORS result, and still goes nowhere with the key
	r = await test(mock.bare('redirectblind'), 'mock-model', 'sk-e2e-secret');
	h.check(/browser blocked it \(CORS\)/.test(r.text) && !/Could not reach/.test(r.text), `§11b a redirect the page may not read is a CORS result (${r.text})`);
	h.check(!other.requests.some((q) => q.headers.authorization), '§11b ... and the key did not reach the other address');
	// without a key the redirect is followed as before (the keyless requests are unchanged)
	const otherBefore = other.requests.length;
	r = await test(mock.bare('redirect'));
	h.check(/Configuration OK/.test(r.text), `§11c the same server without a key follows the redirect and connects (${r.text})`);
	h.check(other.requests.slice(otherBefore).some((q) => q.path === '/v1/models' && !q.headers.authorization), '§11c ... through the other address, with no key');
	// the three results are three different sentences
	const down11 = await test(`localhost:${closedPort}/v1`, 'mock-model', 'sk-e2e-secret');
	h.check(/Could not reach/.test(down11.text) && !/Redirect|CORS/.test(down11.text), `§11d a closed port with a key is "Could not reach", not a redirect or CORS (${down11.text})`);
	await page.locator('#ai-form-key').fill('');

	// §6 B3: a server that never answers -> a timeout message in ~10 s, not "Testing…" forever
	r = await test(mock.bare('slow'));
	h.check(/No answer/.test(r.text), `§6 a silent server times out (${r.text})`);
	h.check(r.ms < 16000, `§6 ... within the stage timeout (${r.ms} ms)`);

	// §8 B3: the result is scrolled into view
	const inView = await page.locator('#ai-test-result').evaluate((el) => {
		const rect = el.getBoundingClientRect();
		return rect.bottom > 0 && rect.top < window.innerHeight;
	});
	h.check(inView, '§8 the test result is in view');
	await page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));

	// §7 B4: the assistant against a vLLM without the tool flags -> the one-line fix
	await page.evaluate((base) => {
		window.__tp.test.v1.aiProviders.addAiProvider({ preset: 'custom', label: 'Mock', baseUrl: base, apiKey: 'test', model: 'mock-model' });
		window.__tp.test.v1.aiProviders.setAiEnabled(true);
	}, mock.bare('notools'));
	await page.evaluate(async () => {
		await window.__tp.test.v1.aiAssistant.runPrompt('make a box');
	});
	const errs = await page.evaluate(
		() => new Promise((r) => window.__tp.test.v1.aiAssistant.aiMessages.subscribe((m) => r(m.filter((x) => x.role === 'error').map((x) => x.content)))())
	);
	h.check(errs.some((e) => /--enable-auto-tool-choice/.test(e)), `§7 the tool-flag 400 becomes a hint (${errs.join(' | ').slice(0, 200)})`);

	h.check(h.pageErrors(A).length === 0, 'no page errors');
	await mock.close();
	await other.close();
	await h.finish(browser);
});
