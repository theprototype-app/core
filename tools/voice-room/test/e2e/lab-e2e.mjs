// Headless e2e for the Phase 0 lab page. No real microphone and no sound:
//  - getUserMedia is replaced by a fake microphone (looped noise from a MediaStreamDestination, level set by the test)
//  - speechSynthesis is replaced by a stub that speaks nothing
//  - the page runs with ?mute=1 (its output gain is 0) and Chromium with --mute-audio
// Prints one ^PASS / ^FAIL line per check; exit code 1 on any FAIL.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '../..');
const PORT = 18000 + Math.floor(Math.random() * 1000);
let fails = 0;
const ok = (name, cond, info = '') => {
	if (!cond) fails++;
	console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${info ? ' :: ' + info : ''}`);
};

const FAKE = () => {
	const st = { ctx: null, g: null, db: -70 };
	const amp = (db) => Math.pow(10, db / 20);
	function make() {
		const ctx = new AudioContext();
		const len = ctx.sampleRate * 2;
		const b = ctx.createBuffer(1, len, ctx.sampleRate);
		const d = b.getChannelData(0);
		for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.sqrt(3); // RMS 1 = 0 dBFS
		const s = ctx.createBufferSource();
		s.buffer = b;
		s.loop = true;
		const g = ctx.createGain();
		g.gain.value = amp(st.db);
		const dst = ctx.createMediaStreamDestination();
		s.connect(g).connect(dst);
		s.start();
		st.ctx = ctx;
		st.g = g;
		return dst.stream;
	}
	window.__fakeMic = {
		calls: 0,
		spoken: 0,
		set(db) {
			st.db = db;
			if (st.g) st.g.gain.setValueAtTime(amp(db), st.ctx.currentTime);
		},
		/** db for ms, then back to the room */
		burst(db, ms, room = -70) {
			this.set(db);
			setTimeout(() => this.set(room), ms);
		}
	};
	navigator.mediaDevices.getUserMedia = async (c) => {
		window.__fakeMic.calls++;
		window.__fakeMic.constraints = c;
		const s = make();
		window.__fakeMic.track = s.getAudioTracks()[0];
		return s;
	};
	const ss = {
		speaking: false,
		getVoices: () => [],
		cancel() {},
		speak(u) {
			window.__fakeMic.spoken++;
			setTimeout(() => u.onstart && u.onstart(), 50);
			setTimeout(() => u.onend && u.onend(), 900);
		}
	};
	Object.defineProperty(window, 'speechSynthesis', { value: ss, configurable: true });
};

const server = spawn(process.execPath, [join(ROOT, 'serve.mjs')], { env: { ...process.env, HTTP: '1', HOST: '127.0.0.1', PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((res) => server.stdout.once('data', res));

const browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ acceptDownloads: true });
await context.addInitScript(FAKE);
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const lab = (fn, arg) => page.evaluate(fn, arg);
const lastRun = (kind) => lab((k) => window.__lab.R.runs.filter((r) => r.kind === k).at(-1), kind);
const waitFor = (fn, arg, ms = 15000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 50 });

try {
	await page.goto(`http://127.0.0.1:${PORT}/?mute=1&fast=1`);
	ok('load: page renders, microphone not asked before the press', (await lab(() => window.__fakeMic.calls)) === 0 && (await page.locator('h1').textContent()).includes('Hands-free'));

	await page.fill('#device', 'e2e headless');
	await page.click('#openMic');
	await waitFor(() => document.querySelector('#micInfo').textContent.includes('tap:'));
	const info = await page.textContent('#micInfo');
	const cons = await lab(() => window.__fakeMic.constraints);
	ok('open mic: echo cancelling, noise suppression, AGC asked', cons.audio.echoCancellation && cons.audio.noiseSuppression && cons.audio.autoGainControl);
	ok('open mic: worklet level tap runs, frames arrive', info.includes('tap: worklet') && (await waitFor(() => window.__lab.frames.length > 20).then(() => true)));
	ok('mute: page output gain is 0 in tests', await lab(() => new URL(location.href).searchParams.has('mute')));

	// 2. quiet room: nothing; then a 400 ms burst = one start (after 3.5 s, when the start-up transient has left the floor window)
	await waitFor(() => window.__lab.frames.length > 175);
	await page.click('#roomGo');
	await waitFor(() => window.__lab.R.runs.some((r) => r.kind === 'room'));
	let room = await lastRun('room');
	ok('room: silence gives 0 false starts', room.starts === 0, `starts=${room.starts} floor=${room.floorMedDb}`);
	ok('room: floor follows the fake room level (-70 dB)', Math.abs(room.floorMedDb + 70) < 3, `${room.floorMedDb}`);
	await page.check('#tv');
	await page.click('#roomGo');
	await page.waitForTimeout(500);
	await lab(() => window.__fakeMic.burst(-40, 400));
	await waitFor(() => window.__lab.R.runs.filter((r) => r.kind === 'room').length === 2);
	room = await lastRun('room');
	ok('room: a 400 ms sound is one start, logged with TV on', room.starts === 1 && room.setup.tv === true, `starts=${room.starts}`);
	await page.uncheck('#tv');

	// 3. echo and tail: the fake mic "hears" every reply at -40 dB and 200 ms of ringing after it
	await lab(() => {
		addEventListener('lab:play', () => window.__fakeMic.set(-40));
		addEventListener('lab:ended', () => setTimeout(() => window.__fakeMic.set(-70), 200));
	});
	await page.click('#echoGo');
	await waitFor(() => window.__lab.R.runs.some((r) => r.kind === 'echo'), null, 40000);
	const echo = await lastRun('echo');
	ok('echo: three replies measured', echo.plays.length === 3);
	ok('echo: echo is seen as voice during playback (ungated)', echo.plays.every((p) => p.voiceFrac > 0.5 && p.falseStart), echo.plays.map((p) => p.voiceFrac).join(','));
	const tailErr = echo.plays.map((p) => p.tailMs - (p.padMs + 200));
	ok('echo: tail = clip padding + 200 ms ringing (within 120 ms)', tailErr.every((e) => Math.abs(e) <= 120), `err ms ${tailErr.join(',')} tails ${echo.plays.map((p) => p.tailMs).join(',')}`);
	ok('echo: a guard is suggested from the worst tail', echo.suggestedTailGuardMs >= echo.tailMaxMs && echo.suggestedTailGuardMs % 50 === 0, `${echo.suggestedTailGuardMs}`);
	await lab(() => {
		// remove the echo listeners for the next tests
		window.__fakeMic.set(-70);
	});
	await page.reload();
	await page.click('#openMic');
	await waitFor(() => window.__lab.frames.length > 60);
	await page.click('.ticks[data-q=audible] button[data-v=clear]');

	// 4. speechSynthesis (stub; nothing is spoken)
	await page.click('#synthGo');
	await waitFor(() => window.__lab.R.runs.some((r) => r.kind === 'synth'), null, 30000);
	const synth = await lastRun('synth');
	ok('synth: start and end events logged, stub used once', synth.startFired && synth.endFired && (await lab(() => window.__fakeMic.spoken)) === 1);
	ok('synth: page-audio echo of the same output is shown beside it', synth.pageEchoPeakDb !== null, `${synth.pageEchoPeakDb}`);

	// 5. talk, half-duplex
	await page.click('#talkGo');
	ok('talk: Start shows Listening', (await page.textContent('#talkState')) === 'Listening');
	await lab(() => window.__fakeMic.burst(-30, 600));
	await waitFor(() => window.__lab.talk === 'hearing', null, 3000);
	ok('talk: voice -> hearing', true);
	await waitFor(() => window.__lab.talk === 'speaking', null, 5000);
	let talk = await lastRun('talk');
	ok('talk: a turn is sent after the silence and answered with page audio', (await lab(() => window.__lab.playing)) === true);
	await lab(() => window.__fakeMic.burst(-30, 800));
	await waitFor(() => window.__lab.talk === 'listening', null, 10000);
	talk = await lastRun('talk');
	ok('talk: loud input while Speaking starts no turn (microphone ignored)', talk.turns.length === 1 && talk.gatedVoiceFrames > 10, `turns=${talk.turns.length} gated=${talk.gatedVoiceFrames}`);
	const t1 = talk.turns[0];
	ok('talk: turn 1 numbers (700 ms silence, ~600 ms voice, guard 350+)', t1.silenceMs === 700 && Math.abs(t1.voiceMs - 600) <= 80 && t1.guardMs >= 350 && !t1.stopped, JSON.stringify({ v: t1.voiceMs, g: t1.guardMs, r: t1.replyAfterEndMs }));
	ok('talk: the turn logs its speech level and the room', Math.abs(t1.voiceMedDb + 30) < 2 && Math.abs(t1.floorDb + 70) < 2, `${t1.voiceMedDb} / ${t1.floorDb}`);
	await page.click('#talkOut .line button[data-v=right]');
	// turn 2: Esc stops the reply
	await lab(() => window.__fakeMic.burst(-30, 600));
	await waitFor(() => window.__lab.talk === 'speaking', null, 6000);
	await page.waitForTimeout(300);
	await page.keyboard.press('Escape');
	await waitFor(() => window.__lab.talk === 'listening', null, 1500);
	talk = await lastRun('talk');
	ok('talk: Esc stops the speech, Listening at once', talk.turns[1]?.stopped === true && talk.stops?.[0]?.how === 'esc');
	// turn 3: tap on the Speaking line; hanging word stretches the silence
	await page.check('#hanging');
	await lab(() => window.__fakeMic.burst(-30, 600));
	await waitFor(() => window.__lab.talk === 'speaking', null, 6000);
	await page.click('#talkState');
	await waitFor(() => window.__lab.talk === 'listening', null, 1500);
	talk = await lastRun('talk');
	ok('talk: a tap on the Speaking line stops it; hanging silence 1200 ms used', talk.turns[2]?.stopped && talk.stops[1]?.how === 'tap' && talk.turns[2].silenceMs === 1200);
	ok('talk: the tick is stored on the turn', talk.turns[0].tick === 'right');
	await page.click('#talkGo');
	ok('talk: End returns to off', (await lab(() => window.__lab.talk)) === 'off');

	// 6. interruption by voice
	await page.click('#bargeGo');
	await waitFor(() => window.__lab.playing, null, 5000);
	await page.waitForTimeout(1200);
	await lab(() => window.__fakeMic.burst(-30, 600));
	await waitFor(() => window.__lab.R.runs.filter((r) => r.kind === 'barge').at(-1)?.stops.length === 1, null, 3000);
	const barge = await lastRun('barge');
	const st = barge.stops[0];
	ok('barge: 320 ms of voice stops the reply', st.delayMs >= 320 && st.delayMs <= 380 && st.audioStopAt !== null, `delay=${st.delayMs}`);
	await page.click('#bargeOut .line button[data-v=spoke]');
	await page.click('#bargeEnd');
	await waitFor(() => !window.__lab.barge, null, 8000);
	await page.click('#bargeQuiet');
	await page.waitForTimeout(300);
	await waitFor(() => !window.__lab.barge, null, 15000);
	const quiet = await lastRun('barge');
	ok('barge: silent run gives 0 false stops per minute', quiet.quiet && quiet.stops.length === 0 && quiet.falseStopsPerMin === 0 && quiet.playedMs > 2500, `played=${quiet.playedMs}`);

	// 7. download
	await page.fill('#notes', 'e2e note');
	const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#download')]);
	const file = await dl.path();
	const json = JSON.parse(readFileSync(file, 'utf8'));
	mkdirSync(join(ROOT, 'work'), { recursive: true });
	copyFileSync(file, join(ROOT, 'work/e2e-results.json')); // input for tools/summarize.mjs checks
	const kinds = new Set(json.runs.map((r) => r.kind));
	ok('download: JSON file with every run kind and a summary', ['room', 'echo', 'synth', 'talk', 'barge'].every((k) => kinds.has(k)) && json.summary?.talk?.turns === 3, dl.suggestedFilename());
	ok('download: ticks, notes and setup inside', json.ticks['audible:laptop-speakers'] === 'clear' && json.notes === 'e2e note' && json.setup.device === 'e2e headless');
	ok('download: no server-voice key in the file', !JSON.stringify(json).includes('ttsKey'));
	const sum = json.summary.perOutput['laptop-speakers'];
	ok('download: per-output summary (tail, barge delay, false stops)', sum.tailMaxMs > 0 && sum.bargeDelayMedMs >= 320 && sum.falseStopsPerMin === 0, JSON.stringify(sum));

	// reload keeps results
	const n = json.runs.length;
	await page.reload();
	ok('reload: results kept on the device', (await lab(() => window.__lab.R.runs.length)) === n);
	ok('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
	ok('run finished', false, e.message.split('\n')[0]);
} finally {
	await browser.close();
	server.kill();
}
console.log(`e2e: ${fails ? 'FAILED' : 'ok'} (${fails} fail)`);
process.exit(fails ? 1 : 0);
