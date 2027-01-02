// connect-any-ai-finish: the new provider presets, their get-a-key links, and "Find local servers"
// against routed loopback ports (no real server, no GPU, no keys). Counterfactual: before this
// change the preset list has no OpenAI and there is no #ai-find-local button.
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	/** @type {{url: string, auth: string | undefined}[]} */
	const asked = [];
	const cors = { 'access-control-allow-origin': '*' };
	// Ollama answers and allows us, LM Studio answers but blocks this site, the other two are down
	await page.route(/^http:\/\/localhost:(11434|1234|8080|8000)\//, (route) => {
		const req = route.request();
		const port = new URL(req.url()).port;
		asked.push({ url: req.url(), auth: req.headers()['authorization'] });
		if (port === '11434') return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'mock-a' }, { id: 'mock-b' }] }) });
		// a wrong allowed origin is what makes the browser block it (a fulfilled answer with no header passes)
		if (port === '1234') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': 'https://elsewhere.example' }, contentType: 'application/json', body: '{"data":[]}' });
		return route.abort('connectionrefused');
	});

	await page.evaluate(() => {
		window.__tp.test.v1.settingsSection.set('ai');
		window.__tp.test.v1.settingsOpen.set(true);
	});
	await page.locator('#tools-add-chat').first().click({ timeout: 15000 });

	const options = await page.$$eval('#ai-form-preset option', (l) => l.map((o) => o.textContent.trim()));
	h.check(['OpenAI', 'OpenRouter', 'Ollama', 'LM Studio', 'llama.cpp', 'vLLM'].every((n) => options.includes(n)), '1.1 the new presets are listed (' + options.join(' | ') + ')');

	await page.locator('#ai-form-preset').selectOption('openrouter');
	await page.waitForTimeout(200);
	h.check((await page.locator('#ai-form-base').inputValue()) === 'https://openrouter.ai/api/v1', '1.2 OpenRouter fills its base URL');
	const link = page.locator('#ai-key-link');
	h.check((await link.getAttribute('href')) === 'https://openrouter.ai/keys' && /noopener/.test((await link.getAttribute('rel')) || ''), '1.3 it offers a get-a-key link');
	await page.locator('#ai-form-preset').selectOption('custom');
	h.check((await page.locator('#ai-key-link').count()) === 0, '1.4 Custom has no key link');

	h.check(asked.length === 0, '2.0 nothing asks the local ports before the button is pressed');
	await page.locator('#ai-find-local').click();
	await page.locator('#ai-found .ai-found-row').first().waitFor({ timeout: 15000 });
	const rows = await page.$$eval('#ai-found .ai-found-row', (l) => l.map((r) => r.getAttribute('data-server') + ':' + r.getAttribute('data-state')));
	h.check(rows.join(',') === 'ollama:ok,lmstudio:blocked', '2.1 the running server is listed, the blocking one is marked (' + rows.join(',') + ')');
	h.check(asked.every((q) => !q.auth), '2.2 no key is sent to the local ports');

	await page.locator('#ai-found [data-server="ollama"] button').click();
	await page.waitForTimeout(400);
	h.check((await page.locator('#ai-form-preset').inputValue()) === 'ollama', '3.1 Use selects the preset');
	h.check((await page.locator('#ai-form-base').inputValue()) === 'http://localhost:11434/v1', '3.2 and fills the address');
	h.check((await page.locator('#ai-model-input').inputValue()) === 'mock-a', '3.3 and the first model');

	await h.finish(browser);
});
