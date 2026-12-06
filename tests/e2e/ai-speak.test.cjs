// fw-voice-replies: SPOKEN REPLIES for the AI window and the VR AI panel, end to end.
// A headless browser has no voices and no speech server, so both are stood in for: `speechSynthesis` is a
// recording fake (its voices are the test's), and a MOCKED OpenAI-style server answers /audio/speech with a real
// short WAV (plus /models and /audio/voices). What a voice sounds like on a real device is the person's check.
//   A  the person's tab alone
//      1  Settings > AI > Voice: the Spoken replies rows, the four engines, off by default, the switch persists
//      2  a reply of the app's own assistant is spoken sentence by sentence by the browser voice, in order,
//         cleaned (no code, no ids), the first two sentences only
//      3  a Russian reply takes the Russian voice; with no Russian voice on the device it stays silent and says why
//      4  Esc, the mic and a new message each cut the voice at once; the switch off = no speech
//      5  a custom OpenAI-style server: lists fetched, one request per sentence {model, voice, input,
//         response_format}, a voice per language, a blank language silent, Test speaks, an error says why once
//      6  the VR panel's speaker is the same switch
//   B  through the AGENT PACKAGE (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>): an agent's
//      streamed `reply` is spoken from its first complete sentence, before the reply is final; Esc empties the queue
// Run: e2e-slot --dev <tree> 7307 -- node tests/e2e/ai-speak.test.cjs      (SHOT_DIR=<dir> also saves screenshots)
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const root = path.resolve(__dirname, '../..');
const agentDir = path.join(root, 'tools/agent');
const sdk = (f) => import(pathToFileURL(path.join(agentDir, 'node_modules/@modelcontextprotocol/sdk/dist/esm', f)).href);
const BASE = h.URL.replace(/\/+$/, '');
const SHOT_DIR = process.env.SHOT_DIR || '';
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: ai-speak passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

const ev = (obj) => 'data: ' + JSON.stringify(obj) + '\n\n';
const answer = (text) => ev({ choices: [{ delta: { content: text } }] }) + ev({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n';

/** 0.3 s of a quiet 440 Hz tone, 16 kHz mono 16-bit: audio a browser really decodes and plays */
function wav() {
	const n = 4800;
	const b = Buffer.alloc(44 + n * 2);
	b.write('RIFF', 0);
	b.writeUInt32LE(36 + n * 2, 4);
	b.write('WAVEfmt ', 8);
	b.writeUInt32LE(16, 16);
	b.writeUInt16LE(1, 20);
	b.writeUInt16LE(1, 22);
	b.writeUInt32LE(16000, 24);
	b.writeUInt32LE(32000, 28);
	b.writeUInt16LE(2, 32);
	b.writeUInt16LE(16, 34);
	b.write('data', 36);
	b.writeUInt32LE(n * 2, 40);
	for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / 16000) * 2 * Math.PI * 440) * 2000), 44 + i * 2);
	return b;
}

const VOICES = [
	{ voiceURI: 'fake-en', name: 'Fake English', lang: 'en-US', localService: true, default: true },
	{ voiceURI: 'fake-en-2', name: 'Fake English Two', lang: 'en-GB', localService: false, default: false },
	{ voiceURI: 'fake-ru', name: 'Fake Russian', lang: 'ru-RU', localService: true, default: false }
];

/** a recording `speechSynthesis`: window.__spoken = every utterance, window.__cancels = cancel() calls; an utterance
 * "lasts" window.__utterMs */
const installFakeSpeech = (page, voices) =>
	page.evaluate((list) => {
		const w = /** @type {any} */ (window);
		w.__spoken = [];
		w.__cancels = 0;
		w.__utterMs = 120;
		w.__voices = list;
		let live = null;
		class Utterance {
			constructor(text) {
				this.text = text;
				this.voice = null;
				this.lang = '';
				this.rate = 1;
				this.onend = null;
				this.onerror = null;
			}
		}
		const done = (u) => {
			if (live === u) live = null;
			u.onend?.({});
		};
		const synth = {
			getVoices: () => w.__voices,
			speak(u) {
				w.__spoken.push({ text: u.text, voice: u.voice?.voiceURI ?? null, lang: u.lang, rate: u.rate });
				live = u;
				u.__t = setTimeout(() => done(u), w.__utterMs);
			},
			cancel() {
				w.__cancels++;
				if (live) {
					clearTimeout(live.__t);
					done(live);
				}
			},
			resume() {},
			pause() {},
			addEventListener() {},
			removeEventListener() {}
		};
		Object.defineProperty(w, 'speechSynthesis', { value: synth, configurable: true });
		w.SpeechSynthesisUtterance = Utterance;
	}, voices);

const v1 = (page, fn, arg) => page.evaluate(fn, arg);
const spoken = (page) => page.evaluate(() => /** @type {any} */ (window).__spoken.map((s) => ({ ...s })));
const cancels = (page) => page.evaluate(() => /** @type {any} */ (window).__cancels);
const speakLog = (page) => page.evaluate(() => window.__tp.test.v1.aiAssistant.speech.ttsPlayback.spokenLog.map((s) => ({ ...s })));
const store = (page, pathText) =>
	page.evaluate((p) => {
		let node = window.__tp?.test.v1;
		for (const k of p.split('.')) node = node[k];
		let v;
		node.subscribe((x) => (v = x))();
		return JSON.parse(JSON.stringify(v ?? null));
	}, pathText);
const setTts = (page, patch) => page.evaluate((p) => void window.__tp.test.v1.aiAssistant.speech.tts.setTtsConfig(p), patch);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** type a prompt into the AI window and send it; resolves when the assistant has answered */
async function ask(page, text) {
	const input = page.locator('#ai-assistant-window input[type="text"]');
	await input.fill(text);
	await page.locator('#ai-send').click();
	await h.eventually(() => store(page, 'aiAssistant.aiMessages'), (list) => list.some((m) => m.role === 'user' && m.content === text) && list[list.length - 1]?.role === 'assistant' && !list[list.length - 1]?.streaming, 'premise: the assistant answered "' + text.slice(0, 30) + '"', 20000);
}

async function openVoicePage(page) {
	await page.evaluate(() => {
		window.__tp.test.v1.settingsSection.set('ai');
		window.__tp.test.v1.settingsOpen.set(true);
	});
	await page.waitForSelector('#tool-chat-voice-configure', { state: 'visible', timeout: 15000 });
	await page.click('#tool-chat-voice-configure');
	await page.waitForSelector('#ai-tts-preset', { state: 'visible', timeout: 15000 });
}
const closeSettings = (page) => page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false));
const shot = async (page, name) => {
	if (!SHOT_DIR) return;
	fs.mkdirSync(SHOT_DIR, { recursive: true });
	await page.screenshot({ path: path.join(SHOT_DIR, name + '.png') });
};

async function startMcp(link) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', link], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	await client.connect(transport);
	return { client, transport };
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 300000 });
const json = (r) => JSON.parse(r.content.find((c) => c.type === 'text').text);

h.run(async () => {
	const browser = await h.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	const origin = new URL(page.url()).origin;

	// ---- the stand-ins: the assistant's model, the speech server, the transcription server (for the mic) ----
	let aiText = 'On it.';
	await page.route('**/mock-ai/v1/chat/completions', (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: answer(aiText) }));
	/** every /audio/speech request, as the server saw it */
	const ttsCalls = [];
	let ttsStatus = 200;
	let ttsLists = true;
	await page.route('**/mock-tts/v1/audio/speech', async (route) => {
		const req = route.request();
		let body = null;
		try {
			body = JSON.parse(req.postData() || 'null');
		} catch {}
		ttsCalls.push({ auth: req.headers()['authorization'] ?? null, type: req.headers()['content-type'] ?? '', body });
		if (ttsStatus !== 200) return route.fulfill({ status: ttsStatus, contentType: 'application/json', body: JSON.stringify({ error: { message: 'voice not found' } }) });
		await route.fulfill({ status: 200, contentType: 'audio/wav', body: wav() });
	});
	await page.route('**/mock-tts/v1/models', (route) => (ttsLists ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'kokoro' }, { id: 'piper-irina' }] }) }) : route.fulfill({ status: 404, body: 'no' })));
	await page.route('**/mock-tts/v1/audio/voices', (route) => (ttsLists ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ voices: ['af_heart', 'bf_emma', 'irina'] }) }) : route.fulfill({ status: 404, body: 'no' })));
	await page.route('**/mock-stt/v1/audio/transcriptions', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ text: 'make a red cube' }) }));

	await installFakeSpeech(page, VOICES);
	await page.evaluate((o) => {
		const v = window.__tp.test.v1;
		v.aiProviders.addAiProvider({ preset: 'custom', label: 'Mock', baseUrl: o + '/mock-ai/v1', apiKey: 'k', model: 'mock' });
		v.aiProviders.setAiEnabled(true);
		v.aiStt.setSttConfig({ preset: 'custom', baseUrl: o + '/mock-stt/v1', model: 'whisper-1' });
		v.aiAssistantHidden.set('');
	}, origin);
	await page.waitForSelector('#ai-speak', { state: 'visible', timeout: 20000 });
	await h.eventually(() => page.evaluate(() => !!window.__tp.test.v1.aiAssistant?.speech?.ttsPlayback?.spokenLog && !!window.__tp.test.v1.aiAssistant?.speech?.state?.speakReplies), (ok) => ok === true, 'premise: the speech modules are loaded', 20000);

	// ================= 1. Settings > AI > Voice =================
	const fresh = await store(page, 'aiAssistant.speech.tts.ttsConfig');
	const freshOn = await store(page, 'aiAssistant.speech.state.speakReplies');
	h.check(freshOn === false && fresh.preset === 'browser', `spoken replies are off by default, on the browser voice (${freshOn}, ${fresh.preset})`);
	h.check((await page.getAttribute('#ai-speak', 'aria-pressed')) === 'false', 'the AI window\'s Speak replies button reads off');
	await openVoicePage(page);
	h.check((await page.locator('#ai-stt-preset').count()) === 1 && (await page.locator('#row-tts-speak').count()) === 1, 'ONE Voice page holds voice typing and spoken replies');
	const engines = await page.$$eval('#ai-tts-preset [role=radio]', (o) => o.map((x) => x.getAttribute('data-value')));
	h.check(engines.join(',') === 'browser,openai,custom,lab', `four engines, the browser voice first (${engines})`);
	h.check((await page.locator('#ai-tts-status').textContent()).includes('Ready'), 'the browser voice is ready with nothing set up');
	h.check(/cloud service/.test(await page.locator('#row-tts-preset').textContent()), 'the engine row says a browser voice may send the text to a cloud service');
	h.check((await page.locator('#row-tts-voice-en').count()) === 1 && (await page.locator('#row-tts-voice-ru').count()) === 1, 'a voice row per language: English and Russian');
	h.check((await page.locator('#ai-tts-base').count()) === 0, 'the browser voice shows no server fields');
	await page.locator('#ai-tts-speak').click();
	await h.eventually(() => store(page, 'aiAssistant.speech.state.speakReplies'), (on) => on === true, 'the Settings switch turns spoken replies on', 5000);
	h.check((await page.evaluate(() => localStorage.getItem('aiSpeak'))) === '1', 'the switch is persisted on this device (aiSpeak)');
	h.check((await page.getAttribute('#ai-speak', 'aria-pressed')) === 'true', 'the AI window\'s button follows the same switch');
	// the Test button speaks one sentence in that language through the chosen voice
	await page.locator('#ai-tts-test-ru').click();
	await h.eventually(() => spoken(page), (s) => s.length === 1, 'Test (Russian) spoke one sentence', 8000);
	const testRu = (await spoken(page))[0];
	h.check(testRu.voice === 'fake-ru' && /[а-я]/i.test(testRu.text), `the Russian test used the Russian voice with a Russian sentence (${testRu.voice}: ${testRu.text})`);
	await h.eventually(() => page.locator('#ai-tts-test-result-ru').textContent().catch(() => ''), (t) => /Spoken/.test(t || ''), 'the Test row says it was spoken', 8000);
	await shot(page, 'desktop-settings-voice');
	await closeSettings(page);

	// ================= 2. a reply is spoken, sentence by sentence =================
	await page.evaluate(() => (window.__spoken.length = 0));
	aiText = 'Added three trees by the fire. They are `Cone` shapes with id 3f2504e0-4f89-41d3-9a0c-0305e82c3301.\n```js\nconst secret = 1;\n```\nA third sentence nobody hears. And a fourth one.';
	await ask(page, 'add three trees');
	await h.eventually(() => spoken(page), (s) => s.length >= 2, 'the reply was spoken', 10000);
	await sleep(600);
	const said = await spoken(page);
	h.check(said.length === 2, `the first two sentences only (${said.length})`);
	h.check(said[0]?.text === 'Added three trees by the fire.' && said[1]?.text === 'They are Cone shapes with id.', 'in order, one sentence per utterance, cleaned of the id and the code: ' + JSON.stringify(said.map((s) => s.text)));
	h.check(said.every((s) => s.voice === 'fake-en' && s.lang === 'en-US'), 'an English reply takes the device\'s default English voice');
	h.check(!said.some((s) => /secret|3f2504e0|```/.test(s.text)), 'no code and no id was read out');
	await h.eventually(() => store(page, 'aiAssistant.speech.state.speaking'), (v) => v === false, 'speaking ends when the queue is empty', 5000);
	await shot(page, 'desktop-ai-window-speaking-on');
	// the whole reply, and the chosen voice and speed
	await setTts(page, { length: 'full', speed: 1.5 });
	await page.evaluate(() => window.__tp.test.v1.aiAssistant.speech.tts.setTtsVoice('en', { voice: 'fake-en-2' }));
	await page.evaluate(() => (window.__spoken.length = 0));
	aiText = 'One sentence here. Two sentences here. Three sentences here.';
	await ask(page, 'say three things');
	await h.eventually(() => spoken(page), (s) => s.length === 3, '"Whole reply" speaks all three sentences', 10000);
	const full = await spoken(page);
	h.check(full.every((s) => s.voice === 'fake-en-2' && s.rate === 1.5), `the chosen English voice and the speed are used (${full[0]?.voice}, ${full[0]?.rate})`);
	await setTts(page, { length: 'short', speed: 1 });

	// ================= 3. the reply's language picks the voice =================
	await page.evaluate(() => (window.__spoken.length = 0));
	aiText = 'Добавил три дерева у костра. Они стоят по кругу.';
	await ask(page, 'добавь три дерева');
	await h.eventually(() => spoken(page), (s) => s.length === 2, 'a Russian reply was spoken', 10000);
	h.check((await spoken(page)).every((s) => s.voice === 'fake-ru' && s.lang === 'ru-RU'), 'a Russian reply takes the Russian voice, not the chosen English one');
	// no Russian voice on the device: silent, and the hint says why
	await page.evaluate((list) => {
		window.__voices = list;
		window.__tp.test.v1.aiAssistant.speech.tts.browserVoiceList.set(list);
		window.__spoken.length = 0;
	}, VOICES.filter((v) => !v.lang.startsWith('ru')));
	aiText = 'Сделал куб красным. Он стоит в центре.';
	await ask(page, 'сделай куб красным');
	await h.eventually(() => store(page, 'aiAssistant.speech.state.ttsHint'), (t) => /no Russian voice/.test(t), 'with no Russian voice the hint says so', 8000);
	h.check((await spoken(page)).length === 0, 'and the Russian reply stays silent (never an English voice reading Russian)');
	h.check(/no Russian voice/.test((await page.getAttribute('#ai-speak', 'title')) || ''), 'the button\'s tooltip carries the hint');
	h.check((await page.locator('.tp-toast', { hasText: /voice/i }).count()) === 0, 'no error toast for a missing voice');
	aiText = 'English still works fine. It is spoken.';
	await ask(page, 'and in english');
	await h.eventually(() => spoken(page), (s) => s.length === 2, 'an English reply is still spoken on that device', 10000);
	await page.evaluate((list) => {
		window.__voices = list;
		window.__tp.test.v1.aiAssistant.speech.tts.browserVoiceList.set(list);
	}, VOICES);

	// ================= 4. what stops the voice =================
	const longReply = async (prompt) => {
		await h.eventually(() => store(page, 'aiAssistant.speech.state.speaking'), (v) => v === false, 'premise: quiet before ' + prompt, 8000);
		await page.evaluate(() => {
			window.__spoken.length = 0;
			window.__utterMs = 30000;
		});
		aiText = 'This first sentence takes a long time to say. This second one must never be heard.';
		await ask(page, prompt);
		await h.eventually(() => store(page, 'aiAssistant.speech.state.speaking'), (v) => v === true, 'premise: the reply is being spoken (' + prompt + ')', 8000);
		await h.eventually(() => spoken(page), (s) => s.length === 1, 'premise: the first sentence is in the air', 8000);
		return cancels(page);
	};
	// Esc
	let before = await longReply('long one');
	await page.keyboard.press('Escape');
	await sleep(150);
	h.check((await store(page, 'aiAssistant.speech.state.speaking')) === false && (await cancels(page)) > before, 'Esc cuts the voice at once');
	await sleep(700);
	h.check((await spoken(page)).length === 1, 'the waiting second sentence was dropped, not spoken later');
	// the mic
	before = await longReply('long two');
	await page.locator('#ai-mic').click();
	await h.eventually(() => store(page, 'sttCapture.dictation'), (d) => d.state === 'recording', 'premise: the mic is listening', 10000);
	h.check((await store(page, 'aiAssistant.speech.state.speaking')) === false && (await cancels(page)) > before, 'a mic press cuts the voice (listening and speaking never overlap)');
	await page.locator('#ai-mic').click();
	await h.eventually(() => store(page, 'sttCapture.dictation'), (d) => d.state === 'idle', 'premise: the mic is off again', 15000);
	await page.locator('#ai-assistant-window input[type="text"]').fill('');
	// a new message
	before = await longReply('long three');
	await page.evaluate(() => (window.__utterMs = 120));
	aiText = 'A short new answer for you.';
	await ask(page, 'something new');
	h.check((await cancels(page)) > before, 'a new message from the person cuts the old reply\'s voice');
	await h.eventually(() => spoken(page), (s) => s.some((x) => x.text === 'A short new answer for you.'), 'and the new reply is spoken', 8000);
	h.check(!(await spoken(page)).some((s) => /never be heard/.test(s.text)), 'the old reply\'s second sentence was never heard');
	// the switch off, from the AI window
	before = await longReply('long four');
	await page.locator('#ai-speak').click();
	await sleep(150);
	h.check((await store(page, 'aiAssistant.speech.state.speakReplies')) === false && (await store(page, 'aiAssistant.speech.state.speaking')) === false && (await cancels(page)) > before, 'switching Speak replies off cuts the voice');
	await page.evaluate(() => {
		window.__spoken.length = 0;
		window.__utterMs = 120;
	});
	aiText = 'Nobody hears this reply. It is text only.';
	await ask(page, 'quiet please');
	await sleep(800);
	h.check((await spoken(page)).length === 0, 'with the switch off a reply is text only');
	await page.locator('#ai-speak').click();
	h.check((await store(page, 'aiAssistant.speech.state.speakReplies')) === true, 'the button switches it back on');

	// ================= 5. a custom OpenAI-style speech server =================
	await openVoicePage(page);
	await page.click('#ai-tts-preset-lab');
	await page.waitForSelector('#ai-tts-base', { state: 'visible', timeout: 5000 });
	h.check((await page.inputValue('#ai-tts-base')) === '' && /Needs a base URL/.test(await page.locator('#ai-tts-status').textContent()), 'the Mac/PC lab engine has no address built in and says it needs one');
	await page.click('#ai-tts-preset-custom');
	await page.fill('#ai-tts-base', origin + '/mock-tts/v1/audio/speech');
	await page.locator('#ai-tts-base').blur();
	await h.eventually(() => store(page, 'aiAssistant.speech.tts.ttsConfig'), (c) => c.baseUrl === origin + '/mock-tts/v1', 'the pasted /audio/speech tail is forgiven', 5000);
	await h.eventually(() => page.locator('#ai-tts-lists-note').textContent().catch(() => ''), (t) => /2 models and 3 voices/.test(t || ''), 'the server\'s model and voice lists are fetched', 8000);
	h.check((await page.locator('#ai-tts-models option').count()) === 2 && (await page.locator('#ai-tts-voices option').count()) === 3, 'and offered in the fields (free text still works)');
	h.check((await page.locator('#ai-tts-status').textContent()).includes('Ready'), 'a custom server needs no key');
	await page.fill('#ai-tts-model-en', 'kokoro');
	await page.locator('#ai-tts-model-en').blur();
	await page.fill('#ai-tts-voice-en', 'af_heart');
	await page.locator('#ai-tts-voice-en').blur();
	await h.eventually(() => store(page, 'aiAssistant.speech.tts.ttsConfig'), (c) => c.voices.en.model === 'kokoro' && c.voices.en.voice === 'af_heart' && c.voices.ru.voice === '', 'the English model and voice are set; Russian is still blank', 5000);
	await shot(page, 'desktop-settings-voice-server');
	// Test (English) really fetches and plays
	await page.locator('#ai-tts-test-en').click();
	await h.eventually(() => page.locator('#ai-tts-test-result-en').textContent().catch(() => ''), (t) => /Spoken/.test(t || ''), 'Test (English) fetched a sentence from the server and played it', 15000);
	h.check(ttsCalls.length === 1 && ttsCalls[0].body?.input === 'This is how replies will sound.', 'one request for the test sentence');
	// Test (Russian) with no Russian voice set: says so, asks the server nothing
	await page.locator('#ai-tts-test-ru').click();
	await h.eventually(() => page.locator('#ai-tts-test-result-ru').textContent().catch(() => ''), (t) => /No Russian voice is set/.test(t || ''), 'Test (Russian) with a blank Russian row says no voice is set', 8000);
	h.check(ttsCalls.length === 1, 'and sends nothing');
	await closeSettings(page);
	// a reply: one request per sentence
	ttsCalls.length = 0;
	await setTts(page, { length: 'full', format: 'wav' });
	aiText = 'Added three trees by the fire. They stand in a ring. Want more of them?';
	await ask(page, 'server trees');
	await h.eventually(() => speakLog(page), (l) => l.filter((x) => x.engine === 'custom').length >= 4, 'the three sentences were played from the server', 20000);
	h.check(ttsCalls.length === 3, `one request per sentence (${ttsCalls.length})`);
	h.check(ttsCalls.map((c) => c.body?.input).join('|') === 'Added three trees by the fire.|They stand in a ring.|Want more of them?', 'in order: ' + JSON.stringify(ttsCalls.map((c) => c.body?.input)));
	h.check(ttsCalls.every((c) => c.body?.model === 'kokoro' && c.body?.voice === 'af_heart' && c.body?.response_format === 'wav' && c.type.includes('application/json') && c.auth === null), 'each is {model, voice, input, response_format} as JSON, with no Authorization when there is no key: ' + JSON.stringify(ttsCalls[0]));
	h.check((await spoken(page)).filter((s) => /three trees|in a ring/.test(s.text)).length === 0, 'the browser voice stayed out of it');
	// a Russian reply with the Russian row blank: silent + hint, no request
	ttsCalls.length = 0;
	aiText = 'Добавил три дерева у костра. Они стоят по кругу.';
	await ask(page, 'сервер, по-русски');
	await h.eventually(() => store(page, 'aiAssistant.speech.state.ttsHint'), (t) => /No Russian voice is set/.test(t), 'a Russian reply with no Russian voice set says so', 8000);
	h.check(ttsCalls.length === 0, 'and the server is not asked to read Russian with the English voice');
	// its own model and voice
	await page.evaluate(() => window.__tp.test.v1.aiAssistant.speech.tts.setTtsVoice('ru', { model: 'piper-irina', voice: 'irina' }));
	await setTts(page, { apiKey: 'sk-lab' });
	aiText = 'Сделал куб красным. Он стоит в центре.';
	await ask(page, 'ещё раз по-русски');
	await h.eventually(() => ttsCalls.length, (n) => n === 2, 'the Russian reply is fetched once a Russian voice is set', 15000);
	h.check(ttsCalls.every((c) => c.body?.model === 'piper-irina' && c.body?.voice === 'irina' && c.auth === 'Bearer sk-lab'), 'with the Russian row\'s own model and voice, and the key as a bearer token');
	await h.eventually(() => store(page, 'aiAssistant.speech.state.speaking'), (v) => v === false, 'the server voice finishes', 15000);
	// a server error: said once, the rest of the reply dropped
	ttsCalls.length = 0;
	ttsStatus = 400;
	aiText = 'First sentence of four. Second sentence of four. Third sentence of four. Fourth sentence of four.';
	await ask(page, 'break it');
	await h.eventually(() => store(page, 'aiAssistant.speech.state.ttsHint'), (t) => /Spoken replies:/.test(t), 'a refusing server is named in the hint', 10000);
	await sleep(800);
	h.check(ttsCalls.length <= 2, `the rest of the reply is not sent to a failing server (${ttsCalls.length} of 4 requests)`);
	h.check((await store(page, 'aiAssistant.speech.state.speaking')) === false, 'and the queue is idle');
	ttsStatus = 200;
	// a server with no lists keeps free text
	ttsLists = false;
	await openVoicePage(page);
	await page.locator('#ai-tts-lists').click();
	await h.eventually(() => page.locator('#ai-tts-lists-note').textContent().catch(() => ''), (t) => /offers no lists/.test(t || ''), 'a server without /models and /audio/voices keeps the free-text fields', 8000);
	await closeSettings(page);

	// ================= 6. the VR panel's speaker is the same switch =================
	await page.evaluate(() => window.__tp.test.v1.vrAiPanel.handleAiAction('speak'));
	h.check((await store(page, 'aiAssistant.speech.state.speakReplies')) === false, 'the VR panel\'s speaker button switches Speak replies off');
	h.check((await page.getAttribute('#ai-speak', 'aria-pressed')) === 'false', 'and the desktop button shows it');
	await page.evaluate(() => window.__tp.test.v1.vrAiPanel.handleAiAction('speak'));
	h.check((await store(page, 'aiAssistant.speech.state.speakReplies')) === true, 'and on again');

	// ================= B. the agent package: a streamed reply is spoken =================
	await page.evaluate(() => {
		const v = window.__tp.test.v1;
		v.aiAssistant.speech.tts.applyTtsPreset('browser');
		v.aiAssistant.speech.tts.setTtsConfig({ length: 'full', speed: 1 });
		v.aiAssistant.speech.state.speakReplies.set(true);
		window.__spoken.length = 0;
		window.__utterMs = 400;
	});
	const B = await startMcp(BASE + '/#' + A.id);
	try {
		await h.approveButton(page).click({ timeout: 120000 });
		let st = null;
		for (let i = 0; i < 120 && !st?.joined; i++) {
			st = json(await call(B.client, 'status'));
			if (!st.joined) await sleep(1000);
		}
		h.check(st?.joined === true, 'the agent (tools/agent, MCP stdio) joined after Approve');
		const agentId = st?.session?.peerId;
		const waiting = call(B.client, 'wait_for_message', { timeoutS: 120 });
		await sleep(1500);
		await page.evaluate(
			(m) =>
				new Promise((r) =>
					window.__tp.test.v1.peers.subscribe((p) => {
						p.send({ type: 'agentchat', from: p.peer.id, ...m });
						r(true);
					})()
				),
			{ id: 'speak-r1', chatId: 'speak-chat-1', to: agentId, text: 'plant three trees' }
		);
		const got = json(await waiting);
		h.check(got.text === 'plant three trees', 'premise: the agent received the person\'s message');
		// a PARTIAL reply: its first sentence is complete, the second is still being written
		await call(B.client, 'reply', { text: 'Planting three trees now. They will stand by the fire' });
		await h.eventually(() => spoken(page), (s) => s.length === 1, 'the first sentence is spoken while the reply still streams', 15000);
		h.check((await spoken(page))[0].text === 'Planting three trees now.', 'it is the first complete sentence, not the unfinished tail');
		// a second reply({text}) call ADDS a paragraph to the same streamed reply (agentInboxCore): the paragraph break completes the tail
		await call(B.client, 'reply', { text: 'Done: three trees with uuid 3f2504e0-4f89-41d3-9a0c-0305e82c3301.', final: true });
		await h.eventually(() => spoken(page), (s) => s.length === 3, 'the rest is spoken when the reply is final', 15000);
		const agentSaid = (await spoken(page)).map((s) => s.text);
		h.check(agentSaid.join('|') === 'Planting three trees now.|They will stand by the fire|Done: three trees with uuid.', 'each sentence once, in order, the uuid never read out: ' + JSON.stringify(agentSaid));
		// Esc empties the queue of an agent's reply too
		await h.eventually(() => store(page, 'aiAssistant.speech.state.speaking'), (v) => v === false, 'premise: quiet again', 10000);
		await page.evaluate(() => {
			window.__spoken.length = 0;
			window.__utterMs = 30000;
		});
		const waiting2 = call(B.client, 'wait_for_message', { timeoutS: 120 });
		await sleep(1000);
		await page.evaluate(
			(m) =>
				new Promise((r) =>
					window.__tp.test.v1.peers.subscribe((p) => {
						p.send({ type: 'agentchat', from: p.peer.id, ...m });
						r(true);
					})()
				),
			{ id: 'speak-r2', chatId: 'speak-chat-1', to: agentId, text: 'and a rock' }
		);
		await waiting2;
		await call(B.client, 'reply', { text: 'A rock is next to the trees now. It is grey and round. It weighs a lot.', final: true });
		await h.eventually(() => spoken(page), (s) => s.length === 1, 'premise: the second reply started speaking', 15000);
		const c0 = await cancels(page);
		await page.keyboard.press('Escape');
		await sleep(700);
		h.check((await cancels(page)) > c0 && (await spoken(page)).length === 1 && (await store(page, 'aiAssistant.speech.state.speaking')) === false, 'Esc empties the speech queue of an agent\'s reply');
		// a reply to SOMEBODY ELSE is never spoken here
		await page.evaluate(() => {
			window.__spoken.length = 0;
			window.__utterMs = 120;
		});
		await page.evaluate((from) => window.__tp.test.v1.agentChat.applyAgentChatMessage(from, { type: 'agentchat', id: 'other-1', chatId: 'other-chat', from, to: 'somebody-else', replyTo: 'x1', text: 'This answer is for another person. Not for this tab.' }), agentId);
		await sleep(600);
		h.check((await spoken(page)).length === 0, 'an agent\'s reply addressed to another person is not spoken in this tab');
	} finally {
		await B.client.close().catch(() => {});
	}

	// ---- screenshots on a phone (SHOT_DIR only): the AI window's button and the Voice page ----
	if (SHOT_DIR) {
		const P = await h.setupPage(browser, 'phone', { context: PHONE });
		await installFakeSpeech(P.page, VOICES);
		await P.page.evaluate((o) => {
			const v = window.__tp.test.v1;
			v.aiProviders.addAiProvider({ preset: 'custom', label: 'Mock', baseUrl: o + '/mock-ai/v1', apiKey: 'k', model: 'mock' });
			v.aiProviders.setAiEnabled(true);
			v.aiAssistantHidden.set('');
		}, origin);
		await P.page.waitForSelector('#ai-speak', { state: 'visible', timeout: 30000 });
		await P.page.locator('#ai-speak').click();
		await sleep(400);
		await shot(P.page, 'phone-ai-window-speaking-on');
		await openVoicePage(P.page);
		await P.page.locator('#row-tts-speak').scrollIntoViewIfNeeded();
		await sleep(400);
		await shot(P.page, 'phone-settings-voice');
	}

	await h.finish(browser);
});
