// voice-hf-core: HANDS-FREE for the AI window, end to end, with no sound and no microphone.
// The microphone is a FAKE: a MediaStreamDestination of the test's own AudioContext (quiet noise = the room, a
// tone = a voice), handed to the app through aiAssistant.speech.handsFree.handsFreeTest.setMicSource. The
// transcription server, the speech server and the assistant's model are mocked routes (as in ai-speak). What a
// real room, loudspeaker or headset does is NOT tested here: the thresholds come from recordings and are retuned
// with the room test (tools/voice-room).
//   A  the person's tab alone
//      1  cannot start: no voice typing; the Browser voice engine (the exact messages)
//      2  first start: the text, Cancel, Start; Listening; the track is live; nothing stored but `seen`
//      3  a spoken turn is sent without a press and shows as the person's message (a WAV went to voice typing)
//      4  the reply is spoken through page audio (speechSynthesis got nothing), Speak replies stays off
//      5  while Speaking the clone is disabled and loud input starts no turn
//      6  Esc, the Speaking line and the mic button each stop the speech; Listening at once; a second turn works
//      7  headphones: 320 ms of voice while Speaking stops it and the words are sent
//      8  headphones, the microphone "hears" the app's own sentence twice: the switch turns itself off
//      9  noise (5 dropped turns) and a lost microphone turn it off with their messages
//     9b  (197) no chat target: a heard turn says "Not sent. <why>" (not noise), three end it with that reason,
//         and it does not start again until there is an assistant to talk to
//     10  the button, a hidden tab and closing the AI window each release the track; a reload starts with it off
//     11  voice chat with push-to-talk: hands-free works on a clone, the voice-chat track's `enabled` is untouched
//   B  through the AGENT PACKAGE (a real MCP stdio client spawns tools/agent/src/cli.js mcp <link>): the spoken
//      turn reaches the agent as a normal message, its streamed `reply` is spoken through page audio, and no
//      preference row opens hands-free or the headphones switch
// Run: e2e-slot --dev <tree> 7307 -- node tests/e2e/ai-handsfree.test.cjs
const path = require('path');
const { pathToFileURL } = require('url');
const h = require('./helpers.cjs');

const { agentDir, sdk } = require('./lib/agentBridge.cjs');
const BASE = h.URL.replace(/\/+$/, '');

const CAP_MS = 12 * 60 * 1000;
setTimeout(() => {
	console.error('SCRIPT FAILED: ai-handsfree passed its ' + CAP_MS / 60000 + ' min cap');
	process.exit(2);
}, CAP_MS).unref();

/**
 * The mocked assistant, speech and transcription servers live on ANOTHER origin, as a person's own server does. On a
 * deployed build /sw.js answers same-origin requests itself, and page.route() never sees a request a service worker
 * re-issues: the POST reached the real site (405) and no turn was ever sent (221-hf-live). Another origin it leaves alone.
 */
const MOCK = 'https://hands-free.example.test';
const CORS = { 'access-control-allow-origin': '*' };

const ev = (obj) => 'data: ' + JSON.stringify(obj) + '\n\n';
const answer = (text) => ev({ choices: [{ delta: { content: text } }] }) + ev({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n';

/** a quiet 440 Hz tone, 16 kHz mono 16-bit: audio a browser really decodes and plays (a headless browser has no device: nothing sounds) */
function wav(seconds) {
	const n = Math.round(16000 * seconds);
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

const { sleep } = require('./helpers.cjs');
const store = (page, pathText) =>
	page.evaluate((p) => {
		let node = window.__tp?.test.v1;
		for (const k of p.split('.')) node = node[k];
		let v;
		node.subscribe((x) => (v = x))();
		return JSON.parse(JSON.stringify(v ?? null));
	}, pathText);
const hfState = (page) => store(page, 'aiAssistant.speech.handsFree.handsFree');
/** the live session's own microphone handle (null while off) */
const liveTrack = (page) =>
	page.evaluate(() => {
		const live = window.__tp.test.v1.aiAssistant.speech.handsFree.handsFreeTest.live();
		if (live) /** @type {any} */ (window).__lastTrack = live.track;
		return live ? { id: live.track.id, enabled: live.track.enabled, state: live.track.readyState } : null;
	});
const lastTrackState = (page) => page.evaluate(() => /** @type {any} */ (window).__lastTrack?.readyState ?? 'none');
const trace = (page) => page.evaluate(() => window.__tp.test.v1.aiAssistant.speech.handsFree.handsFreeTest.trace.slice(-14).join(' | '));
/** the fake person speaks for `ms` */
const say = (page, ms) => page.evaluate((d) => /** @type {any} */ (window).__mic.say(d), ms);
const line = (page) => page.locator('#ai-handsfree-line').innerText().then((t) => t.trim(), () => '');
const messages = (page) => store(page, 'aiAssistant.aiMessages');
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('aiHandsFree') || 'null'));

/** the fake microphone: the room (noise near -62 dBFS) for ever, a voice (a tone near -20 dBFS) on demand */
const installFakeMic = (page) =>
	page.evaluate(async () => {
		const w = /** @type {any} */ (window);
		const ctx = new AudioContext();
		await ctx.resume();
		const dest = ctx.createMediaStreamDestination();
		const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
		const data = buffer.getChannelData(0);
		for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * 0.0014;
		const room = ctx.createBufferSource();
		room.buffer = buffer;
		room.loop = true;
		room.connect(dest);
		room.start();
		w.__mic = {
			state: () => ctx.state,
			stream: dest.stream,
			say(ms) {
				const osc = ctx.createOscillator();
				const gain = ctx.createGain();
				gain.gain.value = 0.14;
				osc.frequency.value = 220;
				osc.connect(gain).connect(dest);
				osc.start();
				osc.stop(ctx.currentTime + ms / 1000);
			}
		};
		window.__tp.test.v1.aiAssistant.speech.handsFree.handsFreeTest.setMicSource(() => w.__mic.stream);
		return ctx.state;
	});

/** a recording stand-in for speechSynthesis: hands-free must never reach it */
const installFakeSynth = (page) =>
	page.evaluate(() => {
		const w = /** @type {any} */ (window);
		w.__synth = 0;
		const synth = { speaking: false, pending: false, paused: false, getVoices: () => [{ voiceURI: 'fake-en', name: 'Fake English', lang: 'en-US', localService: true, default: true }], speak: () => void w.__synth++, cancel() {}, resume() {}, pause() {}, addEventListener() {}, removeEventListener() {} };
		Object.defineProperty(w, 'speechSynthesis', { value: synth, configurable: true });
		w.SpeechSynthesisUtterance = function () {};
	});

async function startMcp(link) {
	const { Client } = await sdk('client/index.js');
	const { StdioClientTransport } = await sdk('client/stdio.js');
	const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(agentDir, 'src/cli.js'), 'mcp', link], env: { ...process.env }, stderr: 'pipe' });
	const client = new Client({ name: 'claude-code', version: 'e2e' });
	await client.connect(transport);
	return { client, transport };
}
const call = (client, name, args = {}) => client.callTool({ name, arguments: args }, undefined, { timeout: 300000 });
const text = (r) => r.content.find((c) => c.type === 'text')?.text ?? '';
const json = (r) => JSON.parse(text(r));

const TEXT = {
	first: 'Hands-free keeps the microphone on. What it hears is sent to your voice typing service and then to the assistant as your message. People near you are heard too.',
	needsStt: 'Hands-free needs voice typing. Set it up in Settings > AI > Voice.',
	needsServer: 'Hands-free needs a speech server for the voice. Choose OpenAI or your own server in Settings > AI > Voice.',
	guard: 'Voice interruption turned off: the assistant was hearing itself. It needs headphones.',
	hidden: 'Hands-free turned off: the tab was hidden.',
	noise: 'Hands-free turned off: too much background noise.',
	mic: 'Hands-free turned off: the microphone was lost.',
	needsChat: 'Hands-free needs an assistant to talk to. Turn on the assistant and add a provider in Settings > AI, or choose a connected agent.',
	notSent: 'Not sent. ',
	unsent: 'Hands-free turned off: your messages could not be sent.'
};

h.run(async () => {
	const browser = await h.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
	const A = await h.setupPage(browser, 'A');
	let page = A.page;

	// ---- the stand-ins: the assistant's model, the speech server, the transcription server ----
	let aiText = 'Done.';
	let ttsSeconds = 0.4;
	/** what voice typing answers, in order; the last one repeats */
	let sttTexts = ['add a red cube'];
	const sttCalls = [];
	const ttsCalls = [];
	const routes = async (p) => {
		await p.route('**/mock-ai/v1/chat/completions', (route) => route.fulfill({ status: 200, headers: CORS, contentType: 'text/event-stream', body: answer(aiText) }));
		await p.route('**/mock-tts/v1/audio/speech', async (route) => {
			let body = null;
			try {
				body = JSON.parse(route.request().postData() || 'null');
			} catch {}
			ttsCalls.push(body);
			await route.fulfill({ status: 200, headers: CORS, contentType: 'audio/wav', body: wav(ttsSeconds) });
		});
		await p.route('**/mock-stt/v1/audio/transcriptions', (route) => {
			const raw = route.request().postDataBuffer() ?? Buffer.alloc(0);
			const at = raw.indexOf('RIFF');
			sttCalls.push({ type: route.request().headers()['content-type'] ?? '', wav: at >= 0 && raw.indexOf('WAVEfmt ', at) === at + 8, name: /filename="speech\.wav"/.test(raw.toString('latin1', 0, 400)), rate: at >= 0 ? raw.readUInt32LE(at + 24) : 0, samples: at >= 0 ? raw.readUInt32LE(at + 40) / 2 : 0 });
			const said = sttTexts.length > 1 ? sttTexts.shift() : sttTexts[0];
			return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ text: said }) });
		});
	};
	await routes(page);
	const setup = async (p, withStt = true) => {
		await installFakeSynth(p);
		await p.evaluate(
			(o) => {
				const v = window.__tp.test.v1;
				if (o.first) v.aiProviders.addAiProvider({ preset: 'custom', label: 'Mock', baseUrl: o.origin + '/mock-ai/v1', apiKey: 'k', model: 'mock' });
				v.aiProviders.setAiEnabled(true);
				if (o.withStt) v.aiStt.setSttConfig({ preset: 'custom', baseUrl: o.origin + '/mock-stt/v1', model: 'whisper-1' });
				v.aiAssistantHidden.set('');
			},
			{ origin: MOCK, withStt, first: withStt === false }
		);
		await p.waitForSelector('#ai-handsfree', { state: 'visible', timeout: 20000 });
	};
	const serverVoice = (p) =>
		p.evaluate((o) => {
			const T = window.__tp.test.v1.aiAssistant.speech.tts;
			T.applyTtsPreset('custom');
			T.setTtsConfig({ baseUrl: o + '/mock-tts/v1', model: 'kokoro', length: 'full', speed: 1 });
			T.setTtsVoice('en', { voice: 'af_heart' });
		}, MOCK);
	/** the floor needs its 3 s window after the microphone opens before a voice counts */
	const settle = () => sleep(3600);
	/** one spoken turn; resolves when its message is in the chat */
	const turn = async (words, ms = 900) => {
		sttTexts = [words];
		const before = (await messages(page)).filter((m) => m.role === 'user').length;
		await say(page, ms);
		await h.eventually(() => messages(page), (list) => list.filter((m) => m.role === 'user').length === before + 1, 'premise: the turn "' + words + '" became a message', 15000);
	};
	const listening = (label, timeout = 15000) => h.eventually(() => hfState(page), (s) => s.state === 'listening', label, timeout);
	const speaking = (label, timeout = 15000) => h.eventually(() => hfState(page), (s) => s.state === 'speaking', label, timeout);

	// ================= 1. cannot start =================
	await setup(page, false);
	h.check((await page.getAttribute('#ai-handsfree', 'aria-label')) === 'Hands-free' && (await page.getAttribute('#ai-handsfree', 'aria-pressed')) === 'false' && (await page.getAttribute('#ai-handsfree', 'title')) === 'Hands-free: talk without pressing anything', 'the Hands-free button is in the AI window, off, with its words');
	await page.locator('#ai-handsfree').click();
	await h.eventually(() => page.locator('#ai-handsfree-notice').innerText().catch(() => ''), (t) => t === TEXT.needsStt, 'no voice typing: it does not start and says "' + TEXT.needsStt + '"', 20000);
	h.check((await liveTrack(page)) === null && (await hfState(page)).state === 'off', 'nothing was opened');
	await page.evaluate((o) => window.__tp.test.v1.aiStt.setSttConfig({ preset: 'custom', baseUrl: o + '/mock-stt/v1', model: 'whisper-1' }), MOCK);
	h.check((await store(page, 'aiAssistant.speech.tts.ttsConfig')).preset === 'browser', 'premise: the voice engine is the Browser voice');
	await page.locator('#ai-handsfree').click();
	await h.eventually(() => page.locator('#ai-handsfree-notice').innerText().catch(() => ''), (t) => t === TEXT.needsServer, 'the Browser voice engine: it does not start and says "' + TEXT.needsServer + '"', 10000);
	h.check((await liveTrack(page)) === null && (await page.locator('#ai-handsfree-ask').count()) === 0, 'nothing was opened and nothing was asked');

	// ================= 2. the first start =================
	await serverVoice(page);
	h.check((await installFakeMic(page)) === 'running', 'premise: the fake microphone runs');
	await page.locator('#ai-handsfree').click();
	await page.waitForSelector('#ai-handsfree-ask', { state: 'visible', timeout: 10000 });
	h.check((await page.locator('#ai-handsfree-ask p').innerText()).trim() === TEXT.first, 'the first start says what an open microphone means, in the AI window');
	h.check((await liveTrack(page)) === null && (await stored(page)) === null, 'before Start: no microphone, nothing stored');
	await page.locator('#ai-handsfree-cancel').click();
	await sleep(200);
	h.check((await page.locator('#ai-handsfree-ask').count()) === 0 && (await liveTrack(page)) === null && (await stored(page)) === null, 'Cancel: the text goes, nothing opened, it will be asked again');
	await page.locator('#ai-handsfree').click();
	await page.waitForSelector('#ai-handsfree-start', { state: 'visible', timeout: 10000 });
	await page.locator('#ai-handsfree-start').click();
	await listening('Start: the state is Listening');
	h.check((await line(page)) === 'Listening' && (await page.getAttribute('#ai-handsfree-line', 'role')) === 'status', 'the state line reads "Listening" (role=status)');
	const t0 = await liveTrack(page);
	h.check(t0?.state === 'live' && t0.enabled === true, 'the microphone track is live and enabled');
	h.check((await page.getAttribute('#ai-handsfree', 'aria-label')) === 'Stop hands-free' && (await page.getAttribute('#ai-handsfree', 'aria-pressed')) === 'true' && (await page.getAttribute('#ai-handsfree', 'title')) === 'Hands-free is on. Click to stop', 'the button reads on: "Stop hands-free"');
	h.check(JSON.stringify(await stored(page)) === '{"headphones":false,"seen":true}', 'stored: only that the text was seen (the mode itself is not stored)');
	h.check((await page.locator('#ai-headphones').count()) === 1 && (await page.getAttribute('#ai-headphones', 'aria-label')) === 'I am wearing headphones' && !(await page.locator('#ai-headphones').isChecked()), 'the headphones switch shows while it is on, off');

	// ================= 3. a spoken turn is sent without a press =================
	// before the floor window has passed a voice does not count (the floor is not trusted yet)
	await say(page, 600);
	await sleep(1600);
	h.check(sttCalls.length === 0 && (await hfState(page)).state === 'listening', 'a voice in the first seconds after the microphone opens starts no turn (the room floor is not known yet)');
	await settle();
	aiText = 'Done. The cube is in the scene.';
	ttsSeconds = 0.5;
	await turn('add a red cube');
	const mine = (await messages(page)).filter((m) => m.role === 'user');
	h.check(mine.length === 1 && mine[0].content === 'add a red cube', 'what was said is the person\'s message, with no press: ' + JSON.stringify(mine.map((m) => m.content)));
	const c0 = sttCalls[0];
	h.check(sttCalls.length === 1 && c0.wav && c0.name && c0.rate === 16000 && /multipart\/form-data/.test(c0.type), 'voice typing got ONE 16 kHz WAV: ' + JSON.stringify(c0));
	h.check(c0.samples > 16000 * 1.1 && c0.samples < 16000 * 1.9, `the clip is the utterance with its pre-roll and a short tail, not the silence around it (${(c0.samples / 16000).toFixed(2)} s for 0.9 s of voice)`);

	// ================= 4. the reply is spoken through page audio =================
	await speaking('the reply is being spoken: Speaking');
	const speakLine = await line(page);
	h.check(speakLine === 'Speaking. Press Esc or click here to stop', 'the state line reads "' + speakLine + '"');
	await listening('after the last sentence (and the tail guard) it is Listening again');
	const log = await page.evaluate(() => window.__tp.test.v1.aiAssistant.speech.ttsPlayback.spokenLog.map((s) => s.engine + ':' + s.text));
	h.check(log.length >= 1 && log.every((l) => l.startsWith('custom:')) && log.map((l) => l.slice(7)).join(' ') === 'Done. The cube is in the scene.' && ttsCalls.length === log.length, 'the whole reply went through the speech server (Web Audio), one request per queue item: ' + JSON.stringify(log));
	h.check((await page.evaluate(() => /** @type {any} */ (window).__synth)) === 0, 'speechSynthesis got nothing');
	h.check((await store(page, 'aiAssistant.speech.state.speakReplies')) === false && (await page.evaluate(() => localStorage.getItem('aiSpeak'))) !== '1', 'the stored Speak replies switch is still off: hands-free speaks without changing it');

	// ================= 5. while Speaking the microphone is ignored =================
	aiText = 'This is a long answer.';
	ttsSeconds = 6;
	await turn('tell me more');
	await speaking('premise: a long reply is being spoken');
	const during = await liveTrack(page);
	h.check(during?.enabled === false && during.state === 'live', 'while Speaking the hands-free clone is disabled (and still live)');
	const sttBefore = sttCalls.length;
	await say(page, 1500);
	await sleep(2600);
	h.check(sttCalls.length === sttBefore && (await hfState(page)).state === 'speaking' && (await store(page, 'aiAssistant.speech.state.speaking')) === true, 'loud input while Speaking starts no turn and does not stop the voice');

	// ================= 6. what stops the voice =================
	await page.keyboard.press('Escape');
	await h.eventually(() => hfState(page), (s) => s.state === 'listening', 'Esc stops the speech and it is Listening at once', 1500);
	h.check((await store(page, 'aiAssistant.speech.state.speaking')) === false && (await liveTrack(page))?.enabled === true, 'the voice is cut and the microphone counts again');
	await turn('and a blue one');
	await speaking('a second turn works: Speaking again');
	await page.locator('#ai-handsfree-stop').click();
	await h.eventually(() => hfState(page), (s) => s.state === 'listening', 'a click on the Speaking line stops the speech: Listening', 1500);
	await turn('and a green one');
	await speaking('premise: a third reply is being spoken');
	await page.locator('#ai-mic').click();
	await h.eventually(() => hfState(page), (s) => s.state === 'listening', 'the mic button stops the speech: Listening', 1500);
	h.check((await store(page, 'sttCapture.dictation')).state === 'idle', 'the mic button did not start a second recording beside hands-free');

	// ================= 6b. ask-visible: an open AI question is spoken, and a spoken yes / no answers it =================
	// the question is raised the way a connector tool's does (personAsk.askPerson); what a tap would press, a spoken yes presses
	const PROMPT = 'Claude wants to start Play. Allow it?';
	const raise = (tag, extra = {}) =>
		page.evaluate(
			async (o) => {
				const v = window.__tp.test.v1;
				const w = /** @type {any} */ (window);
				w.__applied = w.__applied ?? {};
				const q = { summary: 'start Play', prompt: o.prompt, choices: [{ label: 'Always', value: 'always' }, { label: 'This time', value: 'once' }, { label: 'No', value: 'no', cancel: true }], apply: () => ((w.__applied[o.tag] = (w.__applied[o.tag] ?? 0) + 1), { ok: true }) };
				const r = await v.personAsk.askPerson('play', { tag: o.tag }, q);
				return r;
			},
			{ tag, prompt: PROMPT, ...extra }
		);
	const readAsk = (tag, confirmId) =>
		page.evaluate(async (o) => {
			const w = /** @type {any} */ (window);
			const r = await window.__tp.test.v1.personAsk.askPerson('play', { tag: o.tag, confirmId: o.confirmId, wait: 1 }, { summary: '', prompt: '', choices: [], apply: () => ({}) });
			return { r, applied: w.__applied?.[o.tag] ?? 0 };
		}, { tag, confirmId });
	const userCount = async () => (await messages(page)).filter((m) => m.role === 'user').length;
	const spokenNow = () => page.evaluate(() => window.__tp.test.v1.aiAssistant.speech.ttsPlayback.spokenLog.map((x) => x.text));
	const ask0 = await raise('yes');
	h.check(ask0.pending === true && ask0.asked === true && ask0.needsConfirm === true && /^Waiting for the person on screen/.test(ask0.note), 'the tool answer is at once pending + asked: ' + JSON.stringify(ask0).slice(0, 200));
	const av = await page.evaluate(() => window.__tp.test.v1.askVisible.debug());
	h.check(av.sounds >= 1 && av.lines >= 1, 'the soft sound hook fired and a Chat line was added: ' + JSON.stringify(av));
	const chatLines = await page.evaluate(() => { let l; window.__tp.test.v1.messages.subscribe((v) => (l = v))(); return l.map((m) => m.text); });
	h.check(chatLines.includes('Claude asks: ' + PROMPT), 'Chat shows "Claude asks: <the question>"');
	await h.eventually(() => spokenNow(), (l) => l.join(' ').includes('Say yes or no'), 'hands-free speaks the question and "Say yes or no"', 20000);
	await listening('the question was spoken: Listening again', 20000);
	const usersBase = await userCount();
	// a phrase that is not a whole yes / no is an ordinary message and leaves the question open
	sttTexts = ['yes and add a cube'];
	await say(page, 900);
	await h.eventually(() => userCount(), (n) => n === usersBase + 1, 'a longer phrase is a normal message', 15000);
	h.check((await readAsk('yes', ask0.confirmId)).r.pending === true, 'and the question is still open');
	await listening('premise: Listening', 25000);
	sttTexts = ['yes'];
	await say(page, 900);
	await h.eventually(() => readAsk('yes', ask0.confirmId), (x) => x.r.pending !== true, 'a spoken "yes" answered the question', 20000);
	const got = await readAsk('yes', ask0.confirmId);
	h.check(got.applied === 1 && got.r.answer === 'This time' && (await userCount()) === usersBase + 1, 'it ran the change ONCE as "This time" (never Always) and "yes" was not sent as a message: ' + JSON.stringify(got).slice(0, 200));
	const ask1 = await raise('no');
	await h.eventually(() => spokenNow(), (l) => l.filter((t) => t.includes('Say yes or no')).length >= 2, 'the second question is spoken', 20000);
	await listening('premise: Listening', 25000);
	sttTexts = ['no'];
	await say(page, 900);
	await h.eventually(() => readAsk('no', ask1.confirmId), (x) => x.r.pending !== true, 'a spoken "no" answered the question', 20000);
	const got1 = await readAsk('no', ask1.confirmId);
	h.check(got1.applied === 0 && got1.r.cancelled === true, 'it cancelled and changed nothing: ' + JSON.stringify(got1).slice(0, 200));
	await listening('premise: Listening', 25000);

	// ================= 7. headphones: talking interrupts =================
	await page.locator('#ai-headphones').check();
	h.check((await stored(page)).headphones === true && (await hfState(page)).headphones === true, 'the headphones switch is on, stored on this device');
	await turn('paint it yellow');
	await speaking('premise: a reply is being spoken, headphones on');
	h.check((await line(page)) === 'Speaking. Talk to interrupt', 'the state line reads "Speaking. Talk to interrupt"');
	h.check((await liveTrack(page))?.enabled === true, 'with headphones the microphone stays on while Speaking');
	await sleep(400);
	await say(page, 200);
	await sleep(1200);
	h.check((await hfState(page)).state === 'speaking' && (await store(page, 'aiAssistant.speech.state.speaking')) === true, '200 ms of voice does not interrupt');
	aiText = 'Here is your orange cube on the table.'; // the answer to the interrupting turn (set before it is sent)
	sttTexts = ['no make it orange'];
	const usersBefore = (await messages(page)).filter((m) => m.role === 'user').length;
	await say(page, 900);
	await h.eventually(() => store(page, 'aiAssistant.speech.state.speaking').then(async (on) => ({ on, state: (await hfState(page)).state })), (s) => s.on === false && s.state !== 'speaking', 'talking for longer stops the speech', 1200);
	await h.eventually(() => messages(page), (list) => list.filter((m) => m.role === 'user').length === usersBefore + 1 && list.filter((m) => m.role === 'user').pop().content === 'no make it orange', 'and the words are sent as the next message', 15000);

	// ================= 8. headphones on speakers: the self-hearing guard =================
	for (let strike = 1; strike <= 2; strike++) {
		await speaking('premise: a reply is being spoken (strike ' + strike + ')');
		await sleep(500);
		sttTexts = ['here is your orange cube on the table', 'next question please'];
		const sent = (await messages(page)).filter((m) => m.role === 'user').length;
		await say(page, 900); // the "microphone" hears the app's own sentence
		await h.eventually(() => hfState(page), (s) => s.state === 'listening', 'the echo was heard, transcribed and dropped (strike ' + strike + ')', 15000);
		h.check((await messages(page)).filter((m) => m.role === 'user').length === sent, 'the app\'s own words were NOT sent as a message (strike ' + strike + ')');
		if (strike === 1) {
			h.check((await hfState(page)).headphones === true, 'one self-heard interruption leaves the switch on');
			await turn('next question please');
		}
	}
	const guarded = await hfState(page);
	h.check(guarded.headphones === false && guarded.notice === TEXT.guard && guarded.state !== 'off', 'two in a minute: the switch turned itself off, hands-free goes on, it says "' + guarded.notice + '"');
	h.check((await stored(page)).headphones === false && !(await page.locator('#ai-headphones').isChecked()), 'the switch is stored off and reads off');
	h.check(await h.toastShown(page, TEXT.guard), 'the same words are a toast');
	if ((await hfState(page)).state !== 'listening') await listening('premise: listening again');

	// ================= 9. noise and a lost microphone =================
	ttsSeconds = 0.4;
	aiText = 'Ok.';
	await turn('one more');
	await listening('premise: Listening after a short reply', 20000);
	for (let i = 0; i < 5; i++) {
		await say(page, 160);
		await sleep(1100);
	}
	await h.eventually(() => hfState(page), (s) => s.state === 'off' && s.notice === TEXT.noise, '5 dropped turns in a row turn it off: "' + TEXT.noise + '"', 5000);
	h.check((await lastTrackState(page)) === 'ended' && (await liveTrack(page)) === null, 'the microphone was released');
	h.check(await h.toastShown(page, TEXT.noise), 'the same words are a toast');
	h.check((await page.locator('#ai-handsfree-notice').innerText()) === TEXT.noise, 'and the line stays in the AI window');
	await page.locator('#ai-handsfree').click();
	await listening('pressing the button starts it again, with no first-start text this time');
	h.check((await hfState(page)).notice === '', 'the old notice is gone at the next action');
	await liveTrack(page);
	await page.evaluate(() => /** @type {any} */ (window).__lastTrack.dispatchEvent(new Event('ended')));
	await h.eventually(() => hfState(page), (s) => s.state === 'off' && s.notice === TEXT.mic, 'the microphone track ending turns it off: "' + TEXT.mic + '"', 5000);

	// ================= 9b. (197) a turn that cannot be sent =================
	// the phone repro: voice typing and the speech server are set up, the assistant has no usable provider. Before,
	// every turn was heard, transcribed and silently dropped, and after five the mode ended with the NOISE text.
	await page.locator('#ai-handsfree').click();
	await listening('premise: on again (the assistant is set up)');
	await liveTrack(page);
	await settle();
	const hfProviderId = (await store(page, 'aiProviders.aiProviders'))[0].id;
	await page.evaluate((id) => window.__tp.test.v1.aiProviders.updateAiProvider(id, { model: '' }), hfProviderId);
	h.check((await page.evaluate(() => window.__tp.test.v1.aiProviders.aiReady())) === false && (await hfState(page)).state === 'listening', 'premise: the assistant lost its model while hands-free is on; it still listens');
	sttTexts = ['add a blue ball'];
	const unsentUsers = (await messages(page)).filter((m) => m.role === 'user').length;
	const unsentStt = sttCalls.length;
	await say(page, 900);
	await h.eventually(() => hfState(page), (s) => s.notice === TEXT.notSent + TEXT.needsChat && s.state === 'listening', 'a heard turn with no chat target: "' + TEXT.notSent + '<what is missing>" and it listens on', 15000);
	h.check(sttCalls.length === unsentStt + 1 && (await messages(page)).filter((m) => m.role === 'user').length === unsentUsers, 'premise: the turn was transcribed and no message was added');
	h.check(await h.toastShown(page, TEXT.notSent + TEXT.needsChat), 'the same words are a toast');
	h.check((await page.locator('#ai-handsfree-notice').innerText()) === TEXT.notSent + TEXT.needsChat, 'and the line shows in the AI window');
	await sleep(1200);
	await say(page, 900);
	await sleep(2500);
	h.check((await hfState(page)).state === 'listening', 'a second not-sent turn: still on');
	await say(page, 900);
	await h.eventually(() => hfState(page), (s) => s.state === 'off' && s.notice === TEXT.unsent + ' ' + TEXT.needsChat, 'three not-sent turns in a row turn it off with their own reason, not "' + TEXT.noise + '"', 15000);
	h.check((await lastTrackState(page)) === 'ended' && (await liveTrack(page)) === null, 'the microphone was released');
	await page.locator('#ai-handsfree').click();
	await h.eventually(() => hfState(page), (s) => s.state === 'off' && s.notice === TEXT.needsChat, 'pressing the button with no chat target: it does not start and says "' + TEXT.needsChat + '"', 10000);
	h.check((await liveTrack(page)) === null, 'no microphone was opened');
	await page.evaluate((id) => window.__tp.test.v1.aiProviders.updateAiProvider(id, { model: 'mock' }), hfProviderId);
	sttTexts = ['add a red cube'];

	// ================= 10. every end releases the track =================
	await page.locator('#ai-handsfree').click();
	await listening('premise: on again');
	h.check((await liveTrack(page))?.state === 'live', 'premise: a live track');
	await page.locator('#ai-handsfree').click();
	await h.eventually(() => lastTrackState(page), (s) => s === 'ended', 'the button turns it off and the track is ended (27-H)', 3000);
	h.check((await hfState(page)).state === 'off' && (await hfState(page)).notice === '' && (await page.locator('#ai-handsfree-line').count()) === 0, 'off by the person: no message');
	await page.locator('#ai-handsfree').click();
	await listening('premise: on again');
	await liveTrack(page);
	await page.evaluate(() => {
		Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
		document.dispatchEvent(new Event('visibilitychange'));
	});
	await h.eventually(() => hfState(page), (s) => s.state === 'off' && s.notice === TEXT.hidden, 'a hidden tab turns it off: "' + TEXT.hidden + '"', 3000);
	h.check((await lastTrackState(page)) === 'ended', 'and the track is ended');
	await page.evaluate(() => {
		delete (/** @type {any} */ (document).visibilityState);
		document.dispatchEvent(new Event('visibilitychange'));
	});
	await page.locator('#ai-handsfree').click();
	await listening('premise: on again');
	await liveTrack(page);
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set('hidden'));
	await h.eventually(() => lastTrackState(page), (s) => s === 'ended', 'closing the AI window ends the track', 3000);
	h.check((await hfState(page)).state === 'off', 'and hands-free is off');
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	await page.waitForSelector('#ai-handsfree', { state: 'visible', timeout: 10000 });
	await sleep(300);
	h.check((await hfState(page)).state === 'off' && (await page.getAttribute('#ai-handsfree', 'aria-pressed')) === 'false', 'opening the window again does not bring it back');

	// ================= 11. voice chat with push-to-talk =================
	// Voice chat opens the microphone itself, and hands-free borrows that track. The browser's own fake device BEEPS every
	// second: once the 3 s floor window has passed a beep is a voice, so a reply slower than that met "hearing", not
	// "speaking" (221-hf-live: 2 of 3 live runs). The quiet room is the device here.
	await installFakeMic(page);
	await page.evaluate(() => {
		const w = /** @type {any} */ (window);
		w.__gum = navigator.mediaDevices.getUserMedia;
		navigator.mediaDevices.getUserMedia = async () => w.__mic.stream.clone();
		w.__tp.test.v1.aiAssistant.speech.handsFree.handsFreeTest.setMicSource(null);
		w.__tp.test.v1.voiceChat.setPttHeld(true);
	});
	await h.eventually(() => page.evaluate(() => window.__tp.test.v1.voiceChat.voiceDebug()), (d) => d.live === 1 && d.enabled === 1, 'premise: voice chat holds the microphone, push-to-talk held', 10000);
	await page.locator('#ai-handsfree').click();
	await listening('hands-free starts beside voice chat');
	const clone = await liveTrack(page);
	h.check(clone?.state === 'live' && clone.enabled === true, 'it works on its own (cloned) track');
	aiText = 'A long answer for the voice chat row.';
	ttsSeconds = 5;
	await page.locator('#ai-assistant-window input[type="text"]').fill('say something long');
	await page.locator('#ai-send').click();
	await speaking('premise: a reply is being spoken');
	const vc1 = await page.evaluate(() => window.__tp.test.v1.voiceChat.voiceDebug());
	h.check((await liveTrack(page))?.enabled === false && vc1.enabled === 1 && vc1.live === 1, 'while Speaking only the hands-free clone is disabled; the voice-chat track is still enabled (push-to-talk held)');
	await page.keyboard.press('Escape');
	await listening('premise: Listening again');
	await page.evaluate(() => window.__tp.test.v1.voiceChat.setPttHeld(false));
	await sleep(300);
	const vc2 = await page.evaluate(() => window.__tp.test.v1.voiceChat.voiceDebug());
	h.check(vc2.enabled === 0 && (await liveTrack(page))?.enabled === true, 'push-to-talk released: the voice-chat track is muted by voice chat alone; the hands-free clone still listens');
	await page.locator('#ai-handsfree').click();
	await h.eventually(() => hfState(page), (s) => s.state === 'off', 'premise: off', 3000);
	await page.evaluate(() => {
		window.__tp.test.v1.voiceChat.releaseMic();
		navigator.mediaDevices.getUserMedia = /** @type {any} */ (window).__gum;
	});

	// ================= B. the agent package =================
	await installFakeMic(page);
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
		await h.eventually(() => page.$$eval('#ai-target option', (o) => o.map((x) => x.value)), (v) => v.includes('a:' + agentId), 'premise: the agent is in the Talk to list', 30000);
		await page.selectOption('#ai-target', 'a:' + agentId);
		// the stdio agent has no `show` of its own (the person-tab tools are the connector's: part C): the bridge
		// answers that show works only in a person's own tab
		const p1 = text(await call(B.client, 'show', { action: 'preference', preference: { name: 'hands_free', value: true } }).catch((e) => ({ content: [{ type: 'text', text: 'ERROR ' + e.message }] })));
		h.check(/unknown tool|works only in a person's own tab/i.test(p1) && (await hfState(page)).state === 'off' && (await liveTrack(page)) === null, 'the stdio agent has no preference tool: nothing of its own can open hands-free (' + p1.slice(0, 80) + ')');
		const tools = (await B.client.listTools()).tools;
		h.check(tools.length > 5 && !tools.some((t) => /hands.?free|headphones/i.test(t.name + ' ' + (t.description ?? '') + ' ' + JSON.stringify(t.inputSchema ?? {}))), `none of its ${tools.length} tools names hands-free or headphones`);

		// (b) the spoken turn reaches the agent as a normal message
		await page.locator('#ai-handsfree').click();
		await listening('hands-free on, talking to the agent');
		await settle();
		const waiting = call(B.client, 'wait_for_message', { timeoutS: 120 });
		await sleep(1500);
		sttTexts = ['plant three trees'];
		await say(page, 900);
		const got = json(await waiting);
		h.check(got.text === 'plant three trees', 'the spoken turn arrives at the agent as a normal message: ' + JSON.stringify(got.text));
		h.check(!('voice' in got) && !/voice|spoken|hands/i.test(JSON.stringify(Object.keys(got))), 'the message carries no mark that it was spoken: ' + JSON.stringify(Object.keys(got)));
		// (a) its streamed reply is spoken through page audio; Speaking, then Listening
		ttsSeconds = 1.5;
		const before = await page.evaluate(() => window.__tp.test.v1.aiAssistant.speech.ttsPlayback.spokenLog.length);
		await call(B.client, 'reply', { text: 'Planting three trees now. They will stand by the fire' });
		await speaking('the agent\'s reply is spoken from its first complete sentence: Speaking');
		await call(B.client, 'reply', { text: 'Done: three trees.', final: true });
		await h.eventually(() => page.evaluate((n) => window.__tp.test.v1.aiAssistant.speech.ttsPlayback.spokenLog.slice(n).map((s) => s.engine + ':' + s.text), before), (l) => l.length === 3, 'the rest is spoken when the reply is final', 20000);
		const said = await page.evaluate((n) => window.__tp.test.v1.aiAssistant.speech.ttsPlayback.spokenLog.slice(n).map((s) => s.engine + ':' + s.text), before);
		h.check(said.join('|') === 'custom:Planting three trees now.|custom:They will stand by the fire|custom:Done: three trees.', 'each sentence once, through the speech server: ' + JSON.stringify(said));
		h.check((await page.evaluate(() => /** @type {any} */ (window).__synth)) === 0, 'speechSynthesis got nothing for the agent\'s reply either');
		await listening('then Listening again', 20000);
		h.check((await liveTrack(page))?.enabled === true, 'and the microphone counts again');
	} catch (e) {
		h.check(false, 'the agent-package rows ran to the end: ' + (e?.message ?? e) + ' | ' + (await trace(page).catch(() => '')));
	} finally {
		await B.client.close().catch(() => {});
	}

	// ================= a reload starts with hands-free off =================
	h.check((await hfState(page)).state !== 'off', 'premise: hands-free is on before the reload');
	await page.reload();
	await page.waitForFunction(() => !!window.__tp?.test?.v1?.aiProviders, { timeout: 90000 });
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	await page.waitForSelector('#ai-handsfree', { state: 'visible', timeout: 30000 });
	await sleep(1500);
	h.check((await page.getAttribute('#ai-handsfree', 'aria-pressed')) === 'false' && (await page.locator('#ai-handsfree-line').count()) === 0, 'after a reload hands-free is off');
	const after = await page.evaluate(async () => {
		const speech = window.__tp.test.v1.aiAssistant?.speech;
		let state = 'not loaded';
		speech?.handsFree.handsFree.subscribe((s) => (state = s.state))();
		return { state, live: speech ? speech.handsFree.handsFreeTest.live() === null : true };
	});
	h.check((after.state === 'off' || after.state === 'not loaded') && after.live, 'no microphone is held after the reload (' + after.state + ')');

	// ================= C. the connector's preference rows (the agent package's listing, a fake relay) =================
	{
		const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');
		const catalog = require(path.join(agentDir, 'catalog.json'));
		const { resolveFamilyCall } = await import(pathToFileURL(path.join(agentDir, 'src/catalog.js')).href);
		const relay = await fakeRelay(page, undefined, {
			connection: { id: 'L1', client: 'Claude', app: 'Claude', account: 'ann' },
			connections: [{ id: 'g_1', client: 'Claude', app: 'Claude', scopes: ['session:read', 'session:edit'] }]
		});
		await installProvider(page);
		await page.locator('#connect-claude-switch').click();
		await h.eventually(() => connectorPhase({ page }), (p) => p === 'connected', 'premise: Claude is connected (fake relay)', 20000);
		let seq = 0;
		/** a call as the agent package's connector listing names it */
		const viaListing = async (name, args) => {
			const r = resolveFamilyCall(catalog.connector.families, name, args);
			if (r && r.error) return { error: { message: r.error } };
			if (!catalog.connector.tools.some((t) => t.name === name)) return { error: { message: 'not in the connector listing: ' + name } };
			const id = 'hf' + ++seq;
			relay.call(id, r ? r.tool : name, r ? r.args : args, 'edit', 'g_1');
			return relay.answer(id, 60000);
		};
		const flat = (r) => JSON.stringify(r?.error ?? r?.result ?? r ?? null);
		const hfNow = () =>
			page.evaluate(() => {
				const m = window.__tp.test.v1.aiAssistant?.speech?.handsFree;
				let state = 'off';
				m?.handsFree.subscribe((s) => (state = s.state))();
				return { state, live: m ? m.handsFreeTest.live() !== null : false, stored: JSON.parse(localStorage.getItem('aiHandsFree') || '{}') };
			});
		const listed = flat(await viaListing('show', { action: 'preference' }));
		h.check(/speak_replies/.test(listed) && !/hands.?free|headphones/i.test(listed), 'the preference rows have speak_replies and no hands-free or headphones row');
		for (const name of ['hands_free', 'headphones']) {
			const r = await viaListing('show', { action: 'preference', preference: { name, value: true } });
			const now = await hfNow();
			h.check(!r?.result?.changed && !r?.result?.needsConfirm && /unknown|no preference|not a |not one|no such|never|refus/i.test(flat(r)) && now.state === 'off' && !now.live && now.stored.headphones !== true, `show preference "${name}" is refused as unknown; nothing opened, nothing stored: ${flat(r).slice(0, 150)}`);
		}
		const first = await viaListing('show', { action: 'preference', preference: { name: 'speak_replies', value: true } });
		h.check(first?.result?.needsConfirm === true && (await page.evaluate(() => localStorage.getItem('aiSpeak'))) !== '1', 'premise: speak_replies asks the person first');
		const answered = (await page.evaluate(() => window.__tp.test.v1.personAsk.answerNewestAsk('This time')).catch(() => false)) ? 'hook' : 'none';
		const second = await viaListing('show', { action: 'preference', confirmId: first?.result?.confirmId, wait: 10 });
		const on = await page.evaluate(() => localStorage.getItem('aiSpeak'));
		const now = await hfNow();
		h.check(on === '1' && now.state === 'off' && !now.live, `the speak_replies row still works after the person's answer (${answered}) and does not start hands-free: ` + flat(second).slice(0, 140));
	}

	await h.finish(browser);
});
