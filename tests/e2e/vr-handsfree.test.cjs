// voice-hf-vr-phones (Phase C of hands-free): the VR AI panel's Hands-free button, the phones, the iPhone hide.
// The same mocks as ai-handsfree (a fake microphone fed through aiAssistant.speech.handsFree, mocked chat, speech
// and transcription servers); no real device, no sound. Rows:
//   1. VR panel: the first press asks IN THE PANEL (owner vr, the AI window shows nothing), a second press starts
//   2. a spoken turn goes out through the panel (askAi) and is the person's message; the state line reads Listening
//   3. Speaking: the line names the talk binding; the binding's press cuts the voice, listens, records nothing,
//      and its release sends nothing; a press on the Speaking line does the same
//   4. hold-to-talk while hands-free listens: dictation takes the microphone, sends on release, hands-free resumes
//   5. the AI window closing does not end the panel's session; the panel closing does (27-H: the track ends)
//   6. a session the AI window started is not ended by the VR panel closing
//   7. IWER (an emulated Quest session): hands-free runs inside a presenting session; leaving VR ends it
//   8. phones: folded (390x896) and unfolded (770x850) touch screens: the button fits, "Speaking. Tap here to stop"
//   9. iPhone: no Hands-free button, and startHandsFree refuses with the exact words
const h = require('./helpers.cjs');
const iwer = require('./iwer.cjs');

/**
 * The mocked assistant, speech and transcription servers live on ANOTHER origin, as a person's own server does. On a
 * deployed build /sw.js answers same-origin requests itself, and page.route() never sees a request a service worker
 * re-issues: the POST reached the real site (405) and no turn was ever sent (221-hf-live). Another origin it leaves alone.
 */
const MOCK = 'https://hands-free.example.test';
const CORS = { 'access-control-allow-origin': '*' };

const ev = (obj) => 'data: ' + JSON.stringify(obj) + '\n\n';
const answer = (text) =>
	ev({ choices: [{ delta: { content: text } }] }) +
	ev({ choices: [{ delta: {}, finish_reason: 'stop' }] }) +
	'data: [DONE]\n\n';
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
	for (let i = 0; i < n; i++)
		b.writeInt16LE(Math.round(Math.sin((i / 16000) * 2 * Math.PI * 440) * 2000), 44 + i * 2);
	return b;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = (page, pathText) =>
	page.evaluate((p) => {
		let node = window.__tp?.test.v1;
		for (const k of p.split('.')) node = node[k];
		let v;
		node.subscribe((x) => (v = x))();
		return JSON.parse(JSON.stringify(v ?? null));
	}, pathText);
const hfState = (page) => store(page, 'aiAssistant.speech.handsFree.handsFree');
const liveTrack = (page) =>
	page.evaluate(() => {
		const live = window.__tp.test.v1.aiAssistant.speech.handsFree.handsFreeTest.live();
		if (live) /** @type {any} */ (window).__lastTrack = live.track;
		return live ? { enabled: live.track.enabled, state: live.track.readyState } : null;
	});
const lastTrackState = (page) =>
	page.evaluate(() => /** @type {any} */ (window).__lastTrack?.readyState ?? 'none');
const trace = (page) =>
	page.evaluate(() =>
		window.__tp.test.v1.aiAssistant.speech.handsFree.handsFreeTest.trace.slice(-12).join(' | ')
	);
const say = (page, ms) => page.evaluate((d) => /** @type {any} */ (window).__mic.say(d), ms);
const users = (page) =>
	store(page, 'aiAssistant.aiMessages').then((l) => l.filter((m) => m.role === 'user'));
/** the texts the VR panel draws (troika Text keeps its string on `.text`) */
const vrTexts = (page) =>
	page.evaluate(() => {
		const s = window.__tp.test.v1;
		let scene;
		s.globalScene.subscribe((v) => (scene = v))();
		const out = [];
		scene
			?.getObjectByName('vr-ai-panel')
			?.traverse((o) => typeof o.text === 'string' && out.push(o.text));
		return out;
	});
const vrHas = (page, name) =>
	page.evaluate((n) => {
		const s = window.__tp.test.v1;
		let scene;
		s.globalScene.subscribe((v) => (scene = v))();
		return !!scene?.getObjectByName('vr-ai-panel')?.getObjectByName(n);
	}, name);
const vr = (page, fn, arg) =>
	page.evaluate(
		([f, a]) => new Function('s', 'a', 'return (' + f + ')(s, a)')(window.__tp.test.v1, a),
		[fn.toString(), arg]
	);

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
		window.__tp.test.v1.aiAssistant.speech.handsFree.handsFreeTest.setMicSource(
			() => w.__mic.stream
		);
		return ctx.state;
	});

const IOS_TEXT = 'Hands-free is not available on iPhone and iPad yet.';
const FIRST =
	'Hands-free keeps the microphone on. What it hears is sent to your voice typing service and then to the assistant as your message. People near you are heard too.';

h.run(async () => {
	const browser = await h.launch({
		args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream']
	});
	let aiText = 'Done.';
	let ttsSeconds = 0.4;
	let sttText = 'add a red cube';
	const sttCalls = [];
	const routes = async (p) => {
		await p.route('**/mock-ai/v1/chat/completions', (route) =>
			route.fulfill({ status: 200, headers: CORS, contentType: 'text/event-stream', body: answer(aiText) })
		);
		await p.route('**/mock-tts/v1/audio/speech', (route) =>
			route.fulfill({ status: 200, headers: CORS, contentType: 'audio/wav', body: wav(ttsSeconds) })
		);
		await p.route('**/mock-stt/v1/audio/transcriptions', (route) => {
			sttCalls.push(Date.now());
			return route.fulfill({
				status: 200,
				headers: CORS,
				contentType: 'application/json',
				body: JSON.stringify({ text: sttText })
			});
		});
	};
	/** providers, voice typing and a speech server; the AI window open or not */
	const setup = async (page, windowOpen) => {
		await routes(page);
		await page.evaluate(
			(o) => {
				const v = window.__tp.test.v1;
				v.aiProviders.addAiProvider({
					preset: 'custom',
					label: 'Mock',
					baseUrl: o.origin + '/mock-ai/v1',
					apiKey: 'k',
					model: 'mock'
				});
				v.aiProviders.setAiEnabled(true);
				v.aiStt.setSttConfig({
					preset: 'custom',
					baseUrl: o.origin + '/mock-stt/v1',
					model: 'whisper-1'
				});
				v.aiAssistantHidden.set(o.windowOpen ? '' : 'hidden');
			},
			{ origin: MOCK, windowOpen }
		);
		// the speech modules load lazily: the assistant chunk first (the AI window or the VR panel's first press)
		await h.eventually(
			() => page.evaluate(() => !!window.__tp.test.v1.aiAssistant?.speech?.handsFree),
			(x) => x === true,
			'premise: the assistant chunk is loaded',
			30000
		);
		await page.evaluate((o) => {
			const T = window.__tp.test.v1.aiAssistant.speech.tts;
			T.applyTtsPreset('custom');
			T.setTtsConfig({ baseUrl: o + '/mock-tts/v1', model: 'kokoro', length: 'full', speed: 1 });
			T.setTtsVoice('en', { voice: 'af_heart' });
		}, MOCK);
		h.check((await installFakeMic(page)) === 'running', 'premise: the fake microphone runs');
	};
	const settle = () => sleep(3600);
	const until = (page, pred, label, ms = 15000) =>
		h.eventually(() => hfState(page), pred, label, ms);
	const turn = async (page, words, ms = 900) => {
		// half-duplex: a voice played while the last reply is spoken is dropped by design, so speak only once the
		// mode listens again (and past the tail guard)
		await until(page, (s) => s.state === 'listening', 'premise: listening before "' + words + '"');
		await sleep(1000);
		sttText = words;
		const before = (await users(page)).length;
		await say(page, ms);
		await h.eventually(
			() => users(page),
			(l) => l.length === before + 1,
			'premise: "' + words + '" became a message',
			15000
		);
	};

	// ===================== VR panel (the panel's own path, as vr-ai-voice drives it) =====================
	{
		const A = await h.setupPage(browser, 'vr');
		const page = A.page;
		await setup(page, true);
		await vr(page, (s) => {
			s.isVRMode.set(true);
			s.vrAiPanelOpen.set(true);
		});
		await h.eventually(
			() => vrHas(page, 'vrai-handsfree'),
			(x) => x === true,
			'the VR AI panel has a Hands-free button (vrai-handsfree) in its header',
			15000
		);
		h.check(
			(await vrHas(page, 'vrai-speak')) && (await vrHas(page, 'vrai-close')),
			'beside the speaker and close buttons'
		);

		// 1. first press: the question, in the panel
		await vr(page, (s) => s.vrAiPanel.handleAiAction('handsfree'));
		await until(page, (s) => s.ask === true, 'first press: the first-start question is up');
		const asked = await hfState(page);
		h.check(
			asked.owner === 'vr' && asked.state === 'off' && (await liveTrack(page)) === null,
			"it is the panel's question (owner vr) and no microphone is open"
		);
		h.check(
			(await vrTexts(page)).some(
				(t) => t.startsWith(FIRST) && t.endsWith('Press Hands-free again to start.')
			),
			'the panel shows what an open microphone means and how to start'
		);
		h.check(
			(await page.locator('#ai-handsfree-ask').count()) === 0,
			"the AI window does not show the panel's question"
		);
		await vr(page, (s) => s.vrAiPanel.handleAiAction('handsfree'));
		await until(page, (s) => s.state === 'listening', 'second press: Listening');
		const t0 = await liveTrack(page);
		h.check(
			t0?.state === 'live' && t0.enabled && (await hfState(page)).owner === 'vr',
			"the microphone is live, the session is the panel's"
		);
		await h.eventually(
			() => vrTexts(page),
			(l) => l.includes('Listening'),
			'the panel\'s state line reads "Listening"',
			5000
		);
		h.check(
			await vrHas(page, 'vrai-hfline'),
			'the state line is a control of its own (vrai-hfline)'
		);

		// 2. a spoken turn goes out through the panel
		await settle();
		aiText = 'Done. The cube is in the scene.';
		await turn(page, 'add a red cube');
		const mine = await users(page);
		h.check(
			mine.at(-1)?.content === 'add a red cube',
			"what was said in VR is the person's message: " + JSON.stringify(mine.map((m) => m.content))
		);

		// 3. Speaking: the binding cuts the voice
		aiText = 'This is a long answer for the headset.';
		ttsSeconds = 6;
		await turn(page, 'tell me more');
		await until(page, (s) => s.state === 'speaking', 'premise: the long reply is being spoken');
		const label = await vr(page, (s) => s.vrAiPanel.talkBindingLabel());
		await h.eventually(
			() => vrTexts(page),
			(l) => l.includes('Speaking. Press ' + label + ' to stop'),
			'the line reads "Speaking. Press ' + label + ' to stop"',
			5000
		);
		const sentBefore = (await users(page)).length;
		const press = await vr(page, (s) => s.vrAiPanel.aiTalkHold(true));
		h.check(
			press === true,
			"the talk binding's press is the panel's (no push-to-talk to peers, no jump)"
		);
		await until(page, (s) => s.state === 'listening', 'the press cut the voice: Listening', 1500);
		h.check(
			(await store(page, 'sttCapture.dictation')).state === 'idle' &&
				(await store(page, 'aiAssistant.speech.state.speaking')) === false,
			'nothing is recorded by that press and the voice is quiet'
		);
		h.check(
			(await vr(page, (s) => s.vrAiPanel.aiTalkHold(false))) === true,
			"its release is the panel's too"
		);
		await sleep(1500);
		h.check(
			(await users(page)).length === sentBefore && (await hfState(page)).state === 'listening',
			'the release sent nothing; hands-free is still on'
		);
		await turn(page, 'and a blue one');
		await until(page, (s) => s.state === 'speaking', 'premise: speaking again');
		await vr(page, (s) => s.vrAiPanel.handleAiAction('hfline'));
		await until(
			page,
			(s) => s.state === 'listening',
			'a press on the Speaking line cuts the voice: Listening',
			1500
		);

		// 4. hold-to-talk while hands-free listens
		ttsSeconds = 0.4;
		aiText = 'Done.';
		await until(page, (s) => s.state === 'listening', 'premise: Listening');
		const before4 = (await users(page)).length;
		sttText = 'make it bigger';
		h.check(
			(await vr(page, (s) => s.vrAiPanel.aiTalkHold(true))) === true,
			'while Listening the binding is hold-to-talk as before'
		);
		await h.eventually(
			() => store(page, 'sttCapture.dictation'),
			(d) => d.state === 'recording',
			'dictation records (it has the microphone)',
			5000
		);
		await say(page, 700);
		await sleep(900);
		await vr(page, (s) => s.vrAiPanel.aiTalkHold(false));
		await h.eventually(
			() => users(page),
			(l) => l.length === before4 + 1 && l.at(-1).content === 'make it bigger',
			'the release sends what was held: ONE message',
			15000
		);
		await until(
			page,
			(s) => s.state === 'listening',
			'hands-free resumes after (Listening)',
			20000
		);

		// 5. the AI window closing does not end it; the panel closing does
		await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set('hidden'));
		await sleep(800);
		h.check(
			(await hfState(page)).state !== 'off' && (await liveTrack(page))?.state === 'live',
			"the AI window closing leaves the panel's session on"
		);
		await liveTrack(page);
		await vr(page, (s) => s.vrAiPanelOpen.set(false));
		await until(page, (s) => s.state === 'off', 'closing the VR panel ends hands-free', 3000);
		h.check(
			(await lastTrackState(page)) === 'ended' && (await hfState(page)).owner === '',
			'the microphone track ended in the same moment (27-H)'
		);

		// 6. a session the AI window started is the window's
		await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
		await page.waitForSelector('#ai-handsfree', { state: 'visible', timeout: 15000 });
		await page.click('#ai-handsfree');
		await until(
			page,
			(s) => s.state === 'listening' && s.owner === 'window',
			'the AI window starts its own session (owner window)'
		);
		await vr(page, (s) => s.vrAiPanelOpen.set(true));
		await sleep(400);
		await vr(page, (s) => s.vrAiPanelOpen.set(false));
		await sleep(800);
		h.check(
			(await hfState(page)).state === 'listening',
			"the VR panel closing leaves the window's session on"
		);
		await page.click('#ai-handsfree');
		await until(page, (s) => s.state === 'off', 'its own button ends it', 3000);
		console.log('trace (diagnostic): ' + (await trace(page)));
		await page.close().catch(() => {});
	}

	// ===================== 7. IWER: a presenting (emulated Quest) session =====================
	{
		const B = await h.setupPage(browser, 'iwer', { init: iwer.initScript() });
		const page = B.page;
		await page.evaluate(() =>
			localStorage.setItem('aiHandsFree', JSON.stringify({ headphones: false, seen: true }))
		);
		await setup(page, false);
		const st = await iwer.enter(page);
		h.check(st.presenting && st.isVRMode, 'premise: the IWER session presents');
		await vr(page, (s) => s.vrAiPanelOpen.set(true));
		await h.eventually(
			() => vrHas(page, 'vrai-handsfree'),
			(x) => x === true,
			'the panel is up in the session',
			15000
		);
		await vr(page, (s) => s.vrAiPanel.handleAiAction('handsfree'));
		await until(
			page,
			(s) => s.state === 'listening' && s.owner === 'vr',
			'one press starts it (the first-start text was seen on this device)'
		);
		await iwer.frames(page, 30);
		h.check(
			(await page.evaluate(() => document.visibilityState)) === 'visible' &&
				(await hfState(page)).state === 'listening',
			'inside the presenting session the page stays visible and it keeps listening'
		);
		await settle();
		aiText = 'Done.';
		await turn(page, 'add a lamp');
		h.check(
			(await users(page)).at(-1)?.content === 'add a lamp',
			"a spoken turn in the session is the person's message"
		);
		await liveTrack(page);
		await iwer.exit(page);
		await until(
			page,
			(s) => s.state === 'off',
			'leaving VR closes the panel, which ends hands-free',
			5000
		);
		h.check((await lastTrackState(page)) === 'ended', 'the microphone track ended');
		await page.close().catch(() => {});
	}

	// ===================== 8. phones: folded and unfolded =====================
	for (const [name, viewport] of [
		['folded', { width: 390, height: 896 }],
		['unfolded', { width: 770, height: 850 }]
	]) {
		const P = await h.setupPage(browser, name, {
			context: {
				viewport,
				deviceScaleFactor: 2.9,
				isMobile: true,
				hasTouch: true,
				userAgent:
					'Mozilla/5.0 (Linux; Android 15; PKH110) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36'
			}
		});
		const page = P.page;
		await page.evaluate(() =>
			localStorage.setItem('aiHandsFree', JSON.stringify({ headphones: false, seen: true }))
		);
		await setup(page, true);
		const btn = page.locator('#ai-handsfree');
		await btn.waitFor({ state: 'visible', timeout: 20000 });
		await btn.scrollIntoViewIfNeeded().catch(() => {});
		const box = await btn.boundingBox();
		h.check(
			!!box &&
				box.x >= 0 &&
				box.x + box.width <= viewport.width &&
				box.y + box.height <= viewport.height,
			name + ': the Hands-free button is on screen ' + JSON.stringify(box)
		);
		await btn.tap();
		await until(page, (s) => s.state === 'listening', name + ': a tap starts it: Listening');
		await settle();
		aiText = 'A long answer on the phone.';
		ttsSeconds = 6;
		await turn(page, 'add a tree');
		await until(page, (s) => s.state === 'speaking', name + ': premise: speaking');
		const lineText = (await page.locator('#ai-handsfree-stop').innerText()).trim();
		h.check(
			lineText === 'Speaking. Tap here to stop',
			name + ': the line reads "' + lineText + '"'
		);
		const lb = await page.locator('#ai-handsfree-stop').boundingBox();
		h.check(
			!!lb && lb.y >= 0 && lb.y + lb.height <= viewport.height && lb.height >= 44,
			name + ': the Speaking line is on screen and a 44 px touch target ' + JSON.stringify(lb)
		);
		await page.locator('#ai-handsfree-stop').tap();
		await until(
			page,
			(s) => s.state === 'listening',
			name + ': a tap on the line cuts the voice: Listening',
			1500
		);
		await page
			.screenshot({
				path: require('path').join(require('os').tmpdir(), `vr-handsfree-${name}.png`)
			})
			.catch(() => {});
		await liveTrack(page);
		await btn.tap();
		await until(page, (s) => s.state === 'off', name + ': a tap on the button ends it', 3000);
		h.check((await lastTrackState(page)) === 'ended', name + ': the track ended');
		ttsSeconds = 0.4;
		await page.close().catch(() => {});
	}

	// ===================== 9. iPhone: hidden =====================
	{
		const P = await h.setupPage(browser, 'iphone', {
			context: {
				viewport: { width: 393, height: 852 },
				deviceScaleFactor: 3,
				isMobile: true,
				hasTouch: true,
				userAgent:
					'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
			}
		});
		const page = P.page;
		await setup(page, true);
		await page.waitForSelector('#ai-mic', { state: 'visible', timeout: 20000 });
		h.check(
			(await page.locator('#ai-handsfree').count()) === 0,
			'iPhone: the AI window has no Hands-free button (voice typing stays)'
		);
		const r = await page.evaluate(() =>
			window.__tp.test.v1.aiAssistant.speech.handsFree.startHandsFree({ send: () => true })
		);
		const s = await hfState(page);
		h.check(
			r === false && s.state === 'off' && s.notice === IOS_TEXT && (await liveTrack(page)) === null,
			'iPhone: startHandsFree refuses: "' + s.notice + '", nothing opened'
		);
		await page.close().catch(() => {});
	}
	await h.finish(browser);
});
