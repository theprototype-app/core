// 197 chat-compact — the in-app assistant's short tool list, end to end against a mock OpenAI-compatible endpoint
// (page.route records every request and answers a scripted turn):
//   1. a provider with no large-context host gets the short list: the everyday tools, the help tool, a first
//      request under the size budget, and the other tools named in the instructions
//   2. what_can_you_do {tool} answers the fields; the NEXT request lists that tool; calling it builds the object
//   3. a failed call to a tool the list did not show answers with its fields
//   4. Tool list = Full on the provider sends the whole list and the whole prompt again
const h = require('./helpers.cjs');

const ev = (obj) => 'data: ' + JSON.stringify(obj) + '\n\n';
const callSse = (name, args) =>
	ev({
		choices: [
			{
				delta: {
					tool_calls: [
						{ index: 0, id: 'call_' + name, type: 'function', function: { name, arguments: '' } }
					]
				}
			}
		]
	}) +
	ev({
		choices: [
			{ delta: { tool_calls: [{ index: 0, function: { arguments: JSON.stringify(args) } }] } }
		]
	}) +
	ev({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) +
	'data: [DONE]\n\n';
const textSse = (text) =>
	ev({ choices: [{ delta: { content: text } }] }) +
	ev({ choices: [{ delta: {}, finish_reason: 'stop' }] }) +
	'data: [DONE]\n\n';

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	/** every request body, in order @type {any[]} */
	const seen = [];
	/** the scripted answers, one per request @type {string[]} */
	let script = [];
	await page.route('**/mock-ai/v1/chat/completions', (route) => {
		seen.push(route.request().postDataJSON());
		route.fulfill({
			status: 200,
			contentType: 'text/event-stream',
			body: script.shift() ?? textSse('Done.')
		});
	});
	await page.route('**/mock-ai/v1/models', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ data: [{ id: 'mock' }] })
		})
	);

	const id = await page.evaluate(() => {
		const p = window.__tp.test.v1.aiProviders;
		const id = p.addAiProvider({
			preset: 'custom',
			label: 'Mock',
			baseUrl: location.origin + '/mock-ai/v1',
			apiKey: 'test',
			model: 'mock'
		});
		p.setAiActiveProvider(id);
		p.setAiEnabled(true);
		return id;
	});
	const prompt = (text) => page.evaluate((t) => window.__tp.test.v1.aiAssistant.runPrompt(t), text);
	const offered = (req) => (req?.tools ?? []).map((t) => t?.function?.name);
	const system = (req) => String(req?.messages?.find((m) => m.role === 'system')?.content ?? '');
	const lastTool = (req) =>
		String([...(req?.messages ?? [])].reverse().find((m) => m.role === 'tool')?.content ?? '');
	const sceneNames = () =>
		page.evaluate(
			() =>
				new Promise((r) =>
					window.__tp.test.v1.objectsGroup.subscribe((g) =>
						r(g ? g.children.map((c) => c.name) : [])
					)()
				)
		);

	// ---- 1 + 2: the short list, the lookup, the revealed tool ---------------------------------------------------
	script = [
		callSse('what_can_you_do', { tool: 'create_lathe' }),
		callSse('create_lathe', {
			name: 'Vase197',
			profile: [
				[0.3, 0],
				[0.6, 0.6],
				[0.2, 1.2]
			]
		}),
		textSse('Made a vase.')
	];
	await prompt('make a vase');
	h.check(seen.length === 3, `the prompt took three requests (${seen.length})`);
	const first = offered(seen[0]);
	h.check(
		first.includes('create_objects') &&
			first.includes('list_scene') &&
			first.includes('what_can_you_do'),
		`the first request lists the everyday tools and the help tool (${first.join(' ')})`
	);
	h.check(
		first.length <= 20 && !first.includes('create_lathe'),
		`a short list, without create_lathe (${first.length} tools)`
	);
	const firstBytes = Buffer.byteLength(JSON.stringify(seen[0]));
	h.check(
		firstBytes < 26500,
		`the whole first request is under 26,500 B, about 7k tokens (${firstBytes} B)`
	);
	h.check(
		/More tools, not listed/.test(system(seen[0])) && /\bcreate_lathe\b/.test(system(seen[0])),
		'the instructions name the tools the list leaves out'
	);
	const help = lastTool(seen[1]);
	h.check(
		/"tool":\s*"create_lathe"/.test(help) && /profile/.test(help) && /"fields"/.test(help),
		`the lookup answered create_lathe's fields (${help.slice(0, 120)})`
	);
	h.check(offered(seen[1]).includes('create_lathe'), 'the next request lists create_lathe');
	h.check(
		offered(seen[1]).length === first.length + 1,
		`and nothing else was added (${offered(seen[1]).length})`
	);
	await h.eventually(
		sceneNames,
		(n) => n.includes('Vase197'),
		'the looked-up tool ran: Vase197 is in the scene'
	);
	const shownSteps = await page.evaluate(
		() =>
			new Promise((r) =>
				window.__tp.test.v1.aiAssistant.aiMessages.subscribe((m) =>
					r(m.filter((x) => x.role === 'tool-status').map((x) => x.content))
				)()
			)
	);
	h.check(
		shownSteps.some((s) => /^Looking up create_lathe/.test(s)),
		`the window shows the lookup as a step (${JSON.stringify(shownSteps)})`
	);

	// ---- 3: a failed call to an unlisted tool answers with its fields ------------------------------------------
	seen.length = 0;
	script = [callSse('create_text', {}), textSse('Could not.')];
	await prompt('write hello');
	h.check(!offered(seen[0]).includes('create_text'), 'create_text was not listed');
	h.check(
		offered(seen[0]).includes('create_lathe'),
		'create_lathe stays listed in this conversation'
	);
	const failed = lastTool(seen[1]);
	h.check(
		/"error"/.test(failed) && /"fields"/.test(failed) && /"text"/.test(failed),
		`the failed unlisted call answers with its fields (${failed.slice(0, 160)}) [${seen.length} requests; ${seen.map((r) => (r?.messages ?? []).map((m) => m.role[0] + (m.name ? ':' + m.name : '')).join(' ')).join(' | ')}]`
	);

	// ---- 4: Tool list = Full ------------------------------------------------------------------------------------
	seen.length = 0;
	script = [textSse('Hello.')];
	await page.evaluate(
		(id) => window.__tp.test.v1.aiProviders.updateAiProvider(id, { toolList: 'full' }),
		id
	);
	await prompt('hello');
	const full = offered(seen[0]);
	h.check(
		// AGEN-31: the full list ends with what_can_you_do, for recipes only (the compact one has it as the help tool)
		full.length > 80 && full.includes('create_lathe') && full.at(-1) === 'what_can_you_do',
		`Full sends the whole list (${full.length} tools)`
	);
	h.check(
		!/More tools, not listed/.test(system(seen[0])),
		'and the whole instructions, without the short-list part'
	);
	h.check(
		Buffer.byteLength(JSON.stringify(seen[0])) > firstBytes * 5,
		'the full request is several times the short one'
	);

	// back to Automatic: the short list again
	seen.length = 0;
	script = [textSse('Hello.')];
	await page.evaluate(
		(id) => window.__tp.test.v1.aiProviders.updateAiProvider(id, { toolList: 'auto' }),
		id
	);
	await prompt('hello again');
	h.check(
		offered(seen[0]).length <= 20 && /More tools, not listed/.test(system(seen[0])),
		`Automatic is the short list for this address (${offered(seen[0]).length} tools)`
	);

	await h.finish(browser);
});
