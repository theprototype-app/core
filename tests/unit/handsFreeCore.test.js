import { describe, it, expect } from 'vitest';
import {
	HF,
	DIGITAL_SILENCE_DB,
	rmsDbfs,
	NoiseFloor,
	LevelDetector,
	Segmenter,
	words,
	endsHanging,
	isSilencePhrase,
	isEchoText,
	tailGuardMs,
	Downsampler,
	pcmToWav,
	createHandsFreeCore,
	chatTargetMissing,
	HF_NEEDS_CHAT
} from '../../src/lib/ai/handsFreeCore.js';

// voice-hf-core: the pure half of hands-free. The detector maths (floor, digital silence, the 100 / 320 ms rules),
// the text rules (hanging words, silence phrases, the echo check) and every edge of the state machine, on synthetic
// 20 ms frames. No audio is played or recorded.

const ROOM = -62;
const VOICE = -30;
const ZERO = -120;

describe('thresholds are the recorded ones', () => {
	it('12 dB / 100 / 320 / 700 / 1200 ms', () => {
		expect([HF.voiceDb, HF.startMs, HF.bargeMs, HF.silenceMs, HF.hangingSilenceMs]).toEqual([
			12, 100, 320, 700, 1200
		]);
		expect([HF.absMinDbfs, HF.tailGuardMs, HF.minTurnMs, HF.prerollMs, HF.floorWindowMs]).toEqual([
			-50, 350, 250, 300, 3000
		]);
	});
});

describe('level maths', () => {
	it('rmsDbfs: silence, full scale, a -20 dB sine', () => {
		expect(rmsDbfs(new Float32Array(320))).toBe(-120);
		expect(rmsDbfs(new Float32Array(320).fill(1))).toBeCloseTo(0, 5);
		const sine = Float32Array.from(
			{ length: 960 },
			(_, i) => 0.1 * Math.sin((2 * Math.PI * 440 * i) / 48000)
		);
		expect(rmsDbfs(sine)).toBeCloseTo(-23.01, 1);
		expect(rmsDbfs([])).toBe(-120);
	});
	it('the floor is the minimum of the window and forgets older frames', () => {
		const floor = new NoiseFloor({ frameMs: 20, floorWindowMs: 100 });
		expect([-60, -50, -55, -40, -40].map((db) => floor.push(db))).toEqual([
			-60, -60, -60, -60, -60
		]);
		expect(floor.push(-40)).toBe(-55); // the -60 left the 5-frame window
		expect([-40, -40, -40].map((db) => floor.push(db)).pop()).toBe(-40);
	});
	it('the floor adapts: a louder room stops being voice after the window', () => {
		const det = new LevelDetector();
		for (let i = 0; i < 150; i++) det.step(ROOM);
		expect(det.step(-45).voice).toBe(true);
		let last = true;
		for (let i = 0; i < 160; i++) last = det.step(-45).voice;
		expect(last).toBe(false);
	});
	it('voice needs both rules: 12 dB above the floor AND above -50 dBFS', () => {
		const det = new LevelDetector();
		for (let i = 0; i < 150; i++) det.step(-80);
		expect(det.step(-60).voice).toBe(false); // 20 dB above the floor, under the absolute minimum
		expect(det.step(-49).voice).toBe(true);
		const loud = new LevelDetector();
		for (let i = 0; i < 150; i++) loud.step(-45);
		expect(loud.step(-35).voice).toBe(false); // above -50, only 10 dB above the room
		expect(loud.step(-32).voice).toBe(true);
	});
});

describe('digital silence', () => {
	it('zero frames never reach the floor', () => {
		const det = new LevelDetector();
		for (let i = 0; i < 150; i++) det.step(ROOM);
		for (let i = 0; i < 200; i++)
			expect(det.step(ZERO)).toMatchObject({ voice: false, skipped: true });
		expect(det.step(DIGITAL_SILENCE_DB).skipped).toBe(true);
		expect(det.floor.value).toBe(ROOM);
		// room noise 8 dB up is still not voice (with the zeros in the floor it would be: -54... no, -45 > -50 and > -120 + 12)
		expect(det.step(-45 - 8 + 0).voice).toBe(false);
		expect(det.step(-45).voice).toBe(true);
	});
	it('the counterfactual: with zeros in the floor, room noise counts as voice', () => {
		const floor = new NoiseFloor();
		for (let i = 0; i < 150; i++) floor.push(-46);
		floor.push(ZERO);
		expect(-46 >= HF.absMinDbfs && -46 >= floor.value + HF.voiceDb).toBe(true);
	});
	it('nothing is voice until the floor has its whole window of REAL frames after the microphone opens', () => {
		const det = new LevelDetector();
		for (let i = 0; i < 50; i++) det.step(ZERO); // a track starts with zeros: they do not count
		for (let i = 0; i < 149; i++) det.step(ROOM);
		expect(det.ready).toBe(false);
		expect(det.step(VOICE).voice).toBe(false);
		expect(det.ready).toBe(true);
		expect(det.step(VOICE).voice).toBe(true);
	});
});

describe('segmenter', () => {
	const run = (/** @type {Segmenter} */ seg, /** @type {string} */ pattern, t0 = 0) => {
		/** @type {any[]} */
		const out = [];
		[...pattern].forEach((c, i) =>
			out.push(...seg.feed(c === 'v', t0 + i * 20).map((e) => ({ ...e, at: t0 + (i + 1) * 20 })))
		);
		return out;
	};
	it('100 ms of voice starts a turn, 80 ms does not', () => {
		expect(run(new Segmenter(), 'vvvv' + '.'.repeat(50))).toEqual([]);
		expect(run(new Segmenter(), '..vvvvv')).toEqual([
			{ type: 'start', onset: 40, voiceMs: 100, at: 140 }
		]);
	});
	it('the interruption rule is 320 ms', () => {
		const seg = new Segmenter();
		seg.startMs = HF.bargeMs;
		expect(run(seg, 'v'.repeat(15))).toEqual([]);
		expect(run(seg, 'v', 300)).toEqual([{ type: 'start', onset: 0, voiceMs: 320, at: 320 }]);
	});
	it('700 ms of silence ends it; a pause of 680 ms does not', () => {
		const seg = new Segmenter();
		const ev = run(seg, 'v'.repeat(20) + '.'.repeat(34) + 'v'.repeat(10) + '.'.repeat(35));
		expect(ev.map((e) => e.type)).toEqual(['start', 'end']);
		expect(ev[1]).toMatchObject({ onset: 0, voiceMs: 600, at: (20 + 34 + 10 + 35) * 20 });
	});
	it('under 250 ms of voice is a drop', () => {
		const ev = run(new Segmenter(), 'v'.repeat(8) + '.'.repeat(35));
		expect(ev.map((e) => e.type)).toEqual(['start', 'drop']);
	});
});

describe('text rules', () => {
	it('words: lower case, no punctuation, ё = е', () => {
		expect(words('Hello, World! Ещё раз…')).toEqual(['hello', 'world', 'еще', 'раз']);
	});
	it('hanging words, en + ru', () => {
		for (const text of [
			'Make it red and',
			'Move it to the',
			'um',
			'Поставь куб на',
			'Сделай так, чтобы',
			'Покрась его и…'
		])
			expect(endsHanging(text), text).toBe(true);
		for (const text of ['Make it red.', 'Поставь куб на стол', ''])
			expect(endsHanging(text), text).toBe(false);
	});
	it('silence phrases, en + ru', () => {
		for (const text of [
			'Thank you.',
			' thank you ',
			'Thanks for watching!',
			'Продолжение следует...',
			'Субтитры сделал DimaTorzok',
			'Спасибо за просмотр!'
		])
			expect(isSilencePhrase(text), text).toBe(true);
		for (const text of [
			'Thank you, now make it blue',
			'Продолжение сцены следует сделать красным',
			'Add a cube'
		])
			expect(isSilencePhrase(text), text).toBe(false);
	});
	it('echo check: own words dropped, a real answer that shares two words kept', () => {
		const spoken = ['I added a red cube to the scene.', 'Do you want a second one?'];
		expect(isEchoText('added a red cube to the scene', spoken)).toBe(true);
		expect(isEchoText('Do you want a second one', spoken)).toBe(true);
		expect(isEchoText('Yes, make the second cube blue and bigger please', spoken)).toBe(false); // 3 of 9
		expect(isEchoText('no thanks', spoken)).toBe(false);
		expect(isEchoText('', spoken)).toBe(false);
		expect(isEchoText('Я добавил красный куб', ['Я добавил красный куб на сцену.'])).toBe(true);
	});
	it('tail guard = output latency + 350 ms; no latency (Safari) = 350', () => {
		expect(tailGuardMs(0.04)).toBe(390);
		expect(tailGuardMs(undefined)).toBe(350);
		expect(tailGuardMs(NaN)).toBe(350);
		expect(tailGuardMs(0.12, 0)).toBe(120);
	});
});

describe('audio helpers', () => {
	it('48 kHz to 16 kHz: a third of the samples, across uneven blocks', () => {
		const down = new Downsampler(48000);
		const a = down.process(new Float32Array(100).fill(0.5));
		const b = down.process(new Float32Array(860).fill(0.5));
		expect(a.length + b.length).toBe(320);
		expect(b[10]).toBe(Math.trunc(0.5 * 0x7fff));
	});
	it('44.1 kHz keeps its rate over a second', () => {
		const down = new Downsampler(44100);
		let n = 0;
		for (let i = 0; i < 50; i++) n += down.process(new Float32Array(882)).length;
		expect(Math.abs(n - 16000)).toBeLessThanOrEqual(1);
	});
	it('clips, and keeps the sign', () => {
		const out = new Downsampler(16000).process(Float32Array.from([2, -2, 0.25, -0.25]));
		expect([...out]).toEqual([32767, -32768, 8191, -8192]);
	});
	it('WAV wrapping: header and samples', () => {
		const wav = pcmToWav([Int16Array.from([1, -2]), Int16Array.from([300])]);
		const view = new DataView(wav);
		const tag = (/** @type {number} */ at) => String.fromCharCode(...new Uint8Array(wav, at, 4));
		expect([tag(0), tag(8), tag(12), tag(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
		expect(wav.byteLength).toBe(44 + 6);
		expect([
			view.getUint32(4, true),
			view.getUint16(20, true),
			view.getUint16(22, true),
			view.getUint32(24, true),
			view.getUint32(28, true),
			view.getUint16(34, true),
			view.getUint32(40, true)
		]).toEqual([42, 1, 1, 16000, 32000, 16, 6]);
		expect([view.getInt16(44, true), view.getInt16(46, true), view.getInt16(48, true)]).toEqual([
			1, -2, 300
		]);
	});
});

// ---------------------------------------------------------------- the state machine

/** a core with recorded effects and a frame driver @param {{headphones?: boolean, canSend?: () => boolean, sendOk?: boolean, latency?: number}} [o] */
function rig(o = {}) {
	/** @type {any[]} */ const log = [];
	/** @type {{id: number, pcm: Int16Array[], voiceMs: number}[]} */ const asked = [];
	/** @type {string[]} */ const sent = [];
	/** @type {string[]} */ const unsent = [];
	let speechStops = 0;
	/** @type {ReturnType<typeof createHandsFreeCore>} */
	const core = createHandsFreeCore(
		{
			state: (s) => log.push(s),
			mic: (on) => log.push(on ? 'mic on' : 'mic off'),
			transcribe: (id, pcm, voiceMs) => asked.push({ id, pcm, voiceMs }),
			send: (text) => {
				if (o.sendOk === false) return false;
				sent.push(text);
				return true;
			},
			notSent: (text) => unsent.push(text),
			canSend: o.canSend,
			stopSpeech: () => {
				speechStops++;
				core.speaking(false);
			},
			end: (reason) => log.push('end ' + reason),
			headphonesOff: () => log.push('headphones off'),
			outputLatency: () => o.latency ?? 0
		},
		{ headphones: o.headphones }
	);
	const frames = (/** @type {number} */ ms, /** @type {number} */ db) => {
		for (let i = 0; i < ms / 20; i++)
			core.frame(db, new Int16Array(320).fill(db === VOICE ? 9 : 1));
	};
	return {
		core,
		log,
		asked,
		sent,
		unsent,
		get speechStops() {
			return speechStops;
		},
		quiet: (/** @type {number} */ ms) => frames(ms, ROOM),
		voice: (/** @type {number} */ ms) => frames(ms, VOICE),
		zeros: (/** @type {number} */ ms) => frames(ms, ZERO),
		/** start and let the floor settle */
		open() {
			core.start();
			frames(3000, ROOM);
		},
		/** one utterance, to the end of its silence @param {number} [ms] */
		say(ms = 800) {
			frames(ms, VOICE);
			frames(700, ROOM);
		}
	};
}

describe('state machine: half-duplex', () => {
	it('off -> listening -> hearing -> sending -> thinking -> speaking -> listening', () => {
		const r = rig();
		r.open();
		expect(r.log).toEqual(['mic on', 'listening']);
		r.voice(80);
		expect(r.core.state).toBe('listening');
		r.voice(20);
		expect(r.core.state).toBe('hearing');
		r.voice(700);
		r.quiet(680);
		expect(r.core.state).toBe('hearing');
		r.quiet(20);
		expect(r.core.state).toBe('sending');
		expect(r.asked).toHaveLength(1);
		expect(r.asked[0].voiceMs).toBe(800);
		r.core.transcribed(1, 'Add a red cube.');
		expect(r.sent).toEqual(['Add a red cube.']);
		expect(r.core.state).toBe('thinking');
		r.core.speaking(true);
		expect(r.core.state).toBe('speaking');
		expect(r.log.at(-2)).toBe('mic off');
		r.core.busy(false);
		r.core.speaking(false);
		expect(r.core.state).toBe('speaking'); // the tail guard
		r.zeros(340);
		expect(r.core.state).toBe('speaking');
		r.zeros(40);
		expect(r.core.state).toBe('listening');
		expect(r.log.slice(-2)).toEqual(['mic on', 'listening']);
	});
	it('what is transcribed: 300 ms of pre-roll, the voice, 200 ms of tail', () => {
		const r = rig();
		r.open();
		r.say(800);
		const n = r.asked[0].pcm.length;
		expect(n).toBe((300 + 800 + 200) / 20);
		expect(r.asked[0].pcm[14][0]).toBe(1); // pre-roll: room
		expect(r.asked[0].pcm[15][0]).toBe(9); // the first voice frame
	});
	it('while Speaking the microphone is ignored: loud input starts no turn and does not move the floor', () => {
		const r = rig();
		r.open();
		r.say();
		r.core.transcribed(1, 'Hello there');
		r.core.speaking(true);
		r.voice(2000);
		r.zeros(1000);
		expect(r.core.state).toBe('speaking');
		expect(r.asked).toHaveLength(1);
		expect(r.speechStops).toBe(0);
		expect(r.core.detector.floor.value).toBe(ROOM);
	});
	it('the tail guard adds the output latency', () => {
		const r = rig({ latency: 0.1 });
		r.open();
		r.core.busy(true);
		r.core.speaking(true);
		r.core.busy(false);
		r.core.speaking(false);
		r.zeros(440);
		expect(r.core.state).toBe('speaking');
		r.zeros(40);
		expect(r.core.state).toBe('listening');
	});
	it('sentences of one reply: the guard is dropped when the voice goes on', () => {
		const r = rig();
		r.open();
		r.core.speaking(true);
		r.core.speaking(false);
		r.zeros(200);
		r.core.speaking(true);
		r.zeros(1000);
		expect(r.core.state).toBe('speaking');
		expect(r.log.filter((x) => x === 'mic on')).toHaveLength(1);
	});
	it('a stop press cuts the voice and listens at once (no 350 ms)', () => {
		const r = rig({ latency: 0.04 });
		r.open();
		r.core.speaking(true);
		expect(r.core.stopPress()).toBe(true);
		expect(r.speechStops).toBe(1);
		r.zeros(40);
		expect(r.core.state).toBe('speaking');
		r.zeros(20);
		expect(r.core.state).toBe('listening');
		expect(r.core.stopPress()).toBe(false); // nothing is speaking: nothing new
	});
	it('a press after the queue already cut the voice (Esc) shortens the guard', () => {
		const r = rig();
		r.open();
		r.core.speaking(true);
		r.core.speaking(false);
		expect(r.core.stopPress()).toBe(true);
		r.zeros(20);
		expect(r.core.state).toBe('listening');
	});
	it('a reply with nothing to say: thinking -> listening when the run ends', () => {
		const r = rig();
		r.open();
		r.say();
		r.core.transcribed(1, 'Delete the cube');
		expect(r.core.state).toBe('thinking');
		r.core.busy(false);
		r.quiet(280);
		expect(r.core.state).toBe('thinking');
		r.quiet(40);
		expect(r.core.state).toBe('listening');
	});
	it('a voice that starts within the settle time still makes it Speaking', () => {
		const r = rig();
		r.open();
		r.say();
		r.core.transcribed(1, 'Delete the cube');
		r.core.busy(false);
		r.quiet(100);
		r.core.speaking(true);
		r.zeros(600);
		expect(r.core.state).toBe('speaking');
	});
});

describe('state machine: the send gate', () => {
	it('voice resumes before the text is back: the turn is extended and ONE message is sent', () => {
		const r = rig();
		r.open();
		r.say(600);
		expect(r.core.state).toBe('sending');
		r.voice(400); // the person goes on
		expect(r.core.state).toBe('hearing');
		r.core.transcribed(1, 'Add a cube');
		expect(r.sent).toEqual([]);
		r.quiet(700);
		expect(r.asked).toHaveLength(2);
		r.core.transcribed(2, 'and paint it red.');
		expect(r.sent).toEqual(['Add a cube and paint it red.']);
	});
	it('a hanging word waits 1200 ms', () => {
		const r = rig();
		r.open();
		r.say();
		r.core.transcribed(1, 'Move the cube to the');
		expect(r.sent).toEqual([]);
		r.quiet(480);
		expect(r.sent).toEqual([]);
		r.quiet(20);
		expect(r.sent).toEqual(['Move the cube to the']);
	});
	it('a hanging word, then more speech: joined', () => {
		const r = rig();
		r.open();
		r.say();
		r.core.transcribed(1, 'Поставь куб на');
		r.quiet(300);
		r.say(500);
		r.core.transcribed(2, 'стол.');
		expect(r.sent).toEqual(['Поставь куб на стол.']);
	});
	it('a voice run that may be starting holds the gate until it is decided', () => {
		const r = rig();
		r.open();
		r.say();
		r.voice(60);
		r.core.transcribed(1, 'Add a cube');
		expect(r.sent).toEqual([]);
		r.quiet(20); // it was a click
		expect(r.sent).toEqual(['Add a cube']);
	});
	it('the text waits while a message cannot go (the model is answering), then goes', () => {
		let free = false;
		const r = rig({ canSend: () => free });
		r.open();
		r.say();
		r.core.transcribed(1, 'And a sphere');
		r.quiet(400);
		expect(r.sent).toEqual([]);
		expect(r.core.state).toBe('sending');
		free = true;
		r.quiet(20);
		expect(r.sent).toEqual(['And a sphere']);
	});
	it('a sent message is never taken back: more speech is a new message', () => {
		const r = rig();
		r.open();
		r.say();
		r.core.transcribed(1, 'Add a cube');
		r.say();
		expect(r.core.state).toBe('sending');
		r.core.transcribed(2, 'Make it blue');
		expect(r.sent).toEqual(['Add a cube', 'Make it blue']);
	});
	it('a reply that starts to speak while the person is talking is cut', () => {
		const r = rig();
		r.open();
		r.say();
		r.core.transcribed(1, 'Add a cube');
		r.voice(300);
		r.core.speaking(true);
		expect(r.speechStops).toBe(1);
		expect(r.core.state).toBe('hearing');
	});
	it('197: a message that could not be sent is told to the host as "not sent" and listening goes on', () => {
		const r = rig({ sendOk: false });
		r.open();
		r.say();
		r.core.transcribed(1, 'Add a cube');
		expect(r.core.state).toBe('listening');
		expect(r.unsent).toEqual(['Add a cube']);
		expect(r.sent).toEqual([]);
	});
	it('197: not-sent turns are not noise: 3 in a row end the mode as "unsent", never as "noise"', () => {
		const r = rig({ sendOk: false });
		r.open();
		for (let i = 1; i <= 2; i++) {
			r.say();
			r.core.transcribed(i, 'Add a cube');
		}
		expect(r.core.state).toBe('listening');
		r.say();
		r.core.transcribed(3, 'Add a cube');
		expect(r.core.state).toBe('off');
		expect(r.log.slice(-2)).toEqual(['off', 'end unsent']);
		expect(r.unsent).toHaveLength(HF.maxUnsent);
		expect(r.log).not.toContain('end noise');
	});
	it('197: the two counts are apart: 4 noise drops + 2 not-sent turns end nothing; a 5th noise drop is "noise"', () => {
		const o = { sendOk: false };
		const r = rig(o);
		r.open();
		for (let i = 0; i < 4; i++) r.say(200); // too short: noise
		for (let i = 1; i <= 2; i++) {
			r.say();
			r.core.transcribed(i, 'Add a cube');
		}
		expect(r.core.state).toBe('listening'); // one count would be at 6 (>= 5) here
		expect(r.log.some((/** @type {string} */ l) => String(l).startsWith('end'))).toBe(false);
		r.say(200);
		expect(r.log.slice(-2)).toEqual(['off', 'end noise']);
	});
	it('197: a sent message resets the not-sent count; a new start does too', () => {
		const o = { sendOk: false };
		const r = rig(o);
		r.open();
		const turn = () => (r.say(), r.core.transcribed(r.asked[r.asked.length - 1].id, 'Add a cube'));
		turn();
		turn();
		o.sendOk = true;
		turn();
		r.core.busy(false);
		expect(r.sent).toEqual(['Add a cube']);
		o.sendOk = false;
		turn();
		turn();
		expect(r.core.state).toBe('listening');
		turn();
		expect(r.log.slice(-2)).toEqual(['off', 'end unsent']);
		// after the end a new start counts from nothing
		r.open();
		turn();
		turn();
		expect(r.core.state).toBe('listening');
	});
});

describe('197: a chat target', () => {
	it('the own assistant: ready or it says what is missing', () => {
		expect(chatTargetMissing({ agent: null, aiReady: true })).toBe('');
		expect(chatTargetMissing({ agent: null, aiReady: false })).toBe(HF_NEEDS_CHAT);
		expect(chatTargetMissing(null)).toBe(HF_NEEDS_CHAT);
		expect(chatTargetMissing(undefined)).toBe(HF_NEEDS_CHAT);
		expect(HF_NEEDS_CHAT).toMatch(/Settings > AI/);
	});
	it('a session agent is a target without any provider; one that left or is muted is not', () => {
		expect(chatTargetMissing({ agent: { name: 'Robo', present: true }, aiReady: false })).toBe('');
		expect(chatTargetMissing({ agent: { name: 'Robo', present: false }, aiReady: true })).toBe(
			'Hands-free needs an assistant to talk to: Robo has left this session.'
		);
		expect(
			chatTargetMissing({ agent: { name: 'Robo', present: true, muted: true }, aiReady: true })
		).toBe('Hands-free needs an assistant to talk to: Robo is muted by the host.');
		expect(chatTargetMissing({ agent: { present: false }, aiReady: true })).toMatch(
			/^Hands-free needs an assistant to talk to: The agent has left/
		);
	});
});

describe('state machine: dropped turns', () => {
	it('under 250 ms of voice: nothing is transcribed', () => {
		const r = rig();
		r.open();
		r.say(200);
		expect(r.asked).toEqual([]);
		expect(r.core.state).toBe('listening');
	});
	it('an empty text, a silence phrase on a short clip, own words: never sent', () => {
		const r = rig();
		r.open();
		r.say();
		r.core.transcribed(1, '  ');
		r.say(600);
		r.core.transcribed(2, 'Thank you.');
		r.core.spoken('I added a red cube to the scene.');
		r.say();
		r.core.transcribed(3, 'I added a red cube to the scene');
		expect(r.sent).toEqual([]);
		expect(r.core.state).toBe('listening');
	});
	it('a silence phrase after a second of voice is the person talking', () => {
		const r = rig();
		r.open();
		r.say(1200);
		r.core.transcribed(1, 'Thank you.');
		expect(r.sent).toEqual(['Thank you.']);
	});
	it('own words older than 10 s are not an echo', () => {
		const r = rig();
		r.open();
		r.core.spoken('Make it red');
		r.quiet(10200);
		r.say();
		r.core.transcribed(1, 'make it red');
		expect(r.sent).toEqual(['make it red']);
	});
	it('5 dropped turns in a row end the mode (noise); a sent message resets the count', () => {
		const r = rig();
		r.open();
		for (let i = 0; i < 4; i++) r.say(200);
		r.say();
		r.core.transcribed(1, 'Add a cube');
		r.core.busy(false);
		for (let i = 0; i < 4; i++) r.say(200);
		expect(r.core.state).not.toBe('off');
		r.say(200);
		expect(r.core.state).toBe('off');
		expect(r.log.slice(-2)).toEqual(['off', 'end noise']);
	});
	it('5 minutes with no utterance end the mode (idle)', () => {
		const r = rig();
		r.open();
		r.quiet(300000 - 3000 - 20);
		expect(r.core.state).toBe('listening');
		r.quiet(20);
		expect(r.log.slice(-2)).toEqual(['off', 'end idle']);
	});
	it('the 60 s cap ends a turn that never pauses', () => {
		const r = rig();
		r.open();
		r.voice(60000);
		expect(r.asked).toHaveLength(1);
		expect(r.core.state).toBe('sending');
	});
});

describe('state machine: headphones (voice interruption)', () => {
	const speakingRig = () => {
		const r = rig({ headphones: true });
		r.open();
		r.core.busy(true);
		r.core.speaking(true);
		return r;
	};
	it('the microphone stays on while Speaking; 300 ms of voice does nothing, 320 ms stops the speech', () => {
		const r = speakingRig();
		expect(r.log).not.toContain('mic off');
		r.quiet(200);
		r.voice(300);
		r.quiet(100);
		expect(r.speechStops).toBe(0);
		r.voice(300);
		expect(r.core.state).toBe('speaking');
		r.voice(20);
		expect(r.speechStops).toBe(1);
		expect(r.core.state).toBe('hearing');
		r.voice(400);
		r.quiet(700);
		expect(r.asked[0].pcm.length).toBe((300 + 720 + 200) / 20); // from 300 ms before the voice began
		r.core.transcribed(1, 'No, make it green');
		expect(r.sent).toEqual(['No, make it green']);
	});
	it('the voice ending by itself: listening at once, no tail guard', () => {
		const r = speakingRig();
		r.core.busy(false);
		r.core.speaking(false);
		expect(r.core.state).toBe('listening');
	});
	it('two self-heard interruptions in 60 s turn the switch off; the mode goes on half-duplex', () => {
		const r = speakingRig();
		r.core.spoken('Here is your red cube on the table.');
		r.say(600);
		r.core.transcribed(1, 'here is your red cube on the table');
		expect(r.core.headphones).toBe(true);
		r.core.speaking(true);
		r.core.spoken('Anything else you want me to add?');
		r.say(600);
		r.core.transcribed(2, 'anything else you want me to add');
		expect(r.core.headphones).toBe(false);
		expect(r.log).toContain('headphones off');
		expect(r.core.state).not.toBe('off');
		r.core.speaking(true);
		expect(r.log.at(-2)).toBe('mic off');
		r.voice(1000);
		expect(r.speechStops).toBe(2);
	});
	it('strikes more than 60 s apart do not count together; a dropped short interruption is a strike too', () => {
		const r = speakingRig();
		r.voice(320);
		r.quiet(700); // voiceMs 320 >= 250: transcribed
		r.core.transcribed(1, '');
		r.quiet(61000);
		r.core.speaking(true);
		r.say(600);
		r.core.transcribed(2, '');
		expect(r.core.headphones).toBe(true);
		r.core.speaking(true);
		r.say(600);
		r.core.transcribed(3, 'Thank you.');
		expect(r.core.headphones).toBe(false);
	});
	it('a dropped turn that was no interruption is not a strike', () => {
		const r = rig({ headphones: true });
		r.open();
		r.say();
		r.core.transcribed(1, '');
		r.say();
		r.core.transcribed(2, '');
		expect(r.core.headphones).toBe(true);
	});
	it('the switch flipped while Speaking takes effect at once', () => {
		const r = rig();
		r.open();
		r.core.speaking(true);
		r.core.setHeadphones(true);
		expect(r.log.at(-1)).toBe('mic on');
		r.quiet(100);
		r.voice(320);
		expect(r.core.state).toBe('hearing');
	});
});

describe('state machine: ends and holds', () => {
	it('stop() is silent and final; frames after it do nothing', () => {
		const r = rig();
		r.open();
		r.voice(400);
		r.core.stop();
		expect(r.core.state).toBe('off');
		r.say();
		r.core.transcribed(1, 'late');
		expect(r.asked).toEqual([]);
		expect(r.sent).toEqual([]);
		expect(r.log.filter((x) => String(x).startsWith('end'))).toEqual([]);
	});
	it('hold-to-talk wins while held: its speech is not also a hands-free turn', () => {
		const r = rig();
		r.open();
		r.voice(300);
		r.core.hold(true);
		expect(r.core.state).toBe('listening');
		r.voice(1000);
		r.quiet(700);
		expect(r.asked).toEqual([]);
		r.core.hold(false);
		r.quiet(400);
		r.say();
		expect(r.asked).toHaveLength(1);
	});
	it('a text for a turn of an ended mode is ignored after a restart', () => {
		const r = rig();
		r.open();
		r.say();
		r.core.stop();
		r.open();
		r.core.transcribed(1, 'Add a cube');
		expect(r.sent).toEqual([]);
	});
});
