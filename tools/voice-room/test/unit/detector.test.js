import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	DEFAULTS,
	rmsDbfs,
	frameLevels,
	NoiseFloor,
	isVoice,
	LevelDetector,
	Segmenter,
	endsHanging,
	silenceFor,
	isEchoText,
	tailGuardMs,
	soundEndSec,
	playbackStats,
	suggestTailGuard,
	median,
	encodeWav
} from '../../lab/detector.js';

const fx = (n) => JSON.parse(readFileSync(new URL(`../fixtures/${n}.json`, import.meta.url)));

/** Runs detector + segmenter over frame levels; returns events and per-frame results. */
function run(levels, params = {}) {
	const d = new LevelDetector(params);
	const s = new Segmenter(params);
	const ev = [];
	const frames = levels.map((db, i) => {
		const r = d.step(db);
		ev.push(...s.feed(r.voice, i * DEFAULTS.frameMs));
		return { t: i * DEFAULTS.frameMs, ...r };
	});
	return { ev, frames };
}

/** Synthetic level track: [[db, ms], ...] -> frame levels. */
const track = (...parts) => parts.flatMap(([db, ms]) => Array(Math.round(ms / 20)).fill(db));

describe('levels', () => {
	it('rmsDbfs: full-scale square is 0 dBFS, half is -6, silence is the floor', () => {
		expect(rmsDbfs(new Float32Array(320).fill(1))).toBeCloseTo(0, 5);
		expect(rmsDbfs(new Float32Array(320).fill(0.5))).toBeCloseTo(-6.02, 1);
		expect(rmsDbfs(new Float32Array(320))).toBe(-120);
		expect(rmsDbfs(new Float32Array(0))).toBe(-120);
	});
	it('rmsDbfs: a full-scale sine is about -3 dBFS', () => {
		const s = new Float32Array(16000).map((_, i) => Math.sin((2 * Math.PI * 440 * i) / 16000));
		expect(rmsDbfs(s)).toBeCloseTo(-3.01, 1);
	});
	it('frameLevels: 20 ms frames at 16 kHz, partial tail dropped', () => {
		expect(frameLevels(new Float32Array(16000 + 100), 16000)).toHaveLength(50);
	});
});

describe('noise floor (minimum over 3 s)', () => {
	it('follows the minimum and forgets it after the window', () => {
		const f = new NoiseFloor();
		for (let i = 0; i < 10; i++) f.push(-70);
		for (let i = 0; i < 149; i++) expect(f.push(-40)).toBe(-70); // the last -70 frame is still among the last 150
		expect(f.push(-40)).toBe(-40); // 3 s of -40 only
	});
	it('drops at once to a quieter frame', () => {
		const f = new NoiseFloor();
		f.push(-40);
		expect(f.push(-80)).toBe(-80);
	});
});

describe('voice rule: floor + 12 dB and above -50 dBFS', () => {
	it('needs both', () => {
		expect(isVoice(-45, -60)).toBe(true);
		expect(isVoice(-49, -60)).toBe(false); // 11 dB over the floor
		expect(isVoice(-52, -80)).toBe(false); // under -50 dBFS
		expect(isVoice(-30, -45)).toBe(true);
		expect(isVoice(-36, -45)).toBe(false); // loud room, only 9 dB over
	});
	it('the floor adapts: a steady loud room (TV) stops counting as voice after the window', () => {
		const { frames } = run(track([-70, 1000], [-40, 4000]));
		const at = (ms) => frames[ms / 20];
		expect(at(1200).voice).toBe(true); // TV just came on
		expect(at(4200).voice).toBe(false); // 3 s later it is the room
		expect(at(4200).floor).toBe(-40);
	});
});

describe('digital silence', () => {
	it('zeros (track not started, disabled clone) do not feed the floor', () => {
		const { frames, ev } = run(track([-120, 1000], [-70, 500], [-120, 2000], [-68, 500]));
		expect(frames[60].floor).toBe(-70);
		expect(frames.at(-1).floor).toBe(-70); // the 2 s of zeros left the floor alone
		expect(frames.some((f) => f.voice)).toBe(false);
		expect(ev).toEqual([]);
	});
	it('without the rule the room would turn into voice after zeros', () => {
		const f = new NoiseFloor();
		f.push(-120);
		expect(isVoice(-45, f.push(-120))).toBe(true); // a -45 dB fan would be "voice": the trap the skip avoids
	});
});

describe('segmenter: start 100 ms, end 700 ms, drop under 250 ms', () => {
	it('a 1 s utterance: start 100 ms after onset, end 700 ms after the voice stops', () => {
		const { ev } = run(track([-70, 1000], [-30, 1000], [-70, 1500]));
		expect(ev).toEqual([
			{ type: 'start', t: 1100, onset: 1000 },
			{ type: 'end', t: 2700, onset: 1000, voiceMs: 1000 }
		]);
	});
	it('voice for 80 ms starts nothing (a click)', () => {
		const { ev } = run(track([-70, 1000], [-30, 80], [-70, 1500]));
		expect(ev).toEqual([]);
	});
	it('voice for 200 ms is a dropped turn (under 250 ms)', () => {
		const { ev } = run(track([-70, 1000], [-30, 200], [-70, 1500]));
		expect(ev.map((e) => e.type)).toEqual(['start', 'drop']);
		expect(ev[1].voiceMs).toBe(200);
	});
	it('a 600 ms pause inside keeps one turn; an 800 ms pause splits it', () => {
		const one = run(track([-70, 1000], [-30, 800], [-70, 600], [-30, 800], [-70, 1500])).ev;
		expect(one.map((e) => e.type)).toEqual(['start', 'end']);
		expect(one[1].voiceMs).toBe(1600);
		const two = run(track([-70, 1000], [-30, 800], [-70, 800], [-30, 800], [-70, 1500])).ev;
		expect(two.map((e) => e.type)).toEqual(['start', 'end', 'start', 'end']);
	});
	it('a hanging word stretches the silence to 1200 ms for that turn only', () => {
		const d = new LevelDetector();
		const s = new Segmenter();
		const levels = track([-70, 1000], [-30, 800], [-70, 1000], [-30, 800], [-70, 1500], [-30, 400], [-70, 1000]);
		const ev = [];
		levels.forEach((db, i) => {
			const t = i * 20;
			if (t === 1900) s.setSilence(silenceFor('Add a red cube and')); // the text came back during the pause
			ev.push(...s.feed(d.step(db).voice, t));
		});
		expect(ev.map((e) => e.type)).toEqual(['start', 'end', 'start', 'end']);
		expect(ev[1]).toMatchObject({ t: 3600 + 1200, voiceMs: 1600 }); // the 1000 ms pause did not cut; end after 1200 ms
		expect(ev[3].t).toBe(5500 + 700); // the next turn is back at 700 ms
	});
	it('interruption rule: 320 ms of voice', () => {
		const s = new Segmenter({ startMs: DEFAULTS.bargeMs });
		const d = new LevelDetector();
		const ev = [];
		track([-70, 1000], [-30, 300], [-70, 200], [-30, 400]).forEach((db, i) => ev.push(...s.feed(d.step(db).voice, i * 20)));
		expect(ev).toEqual([{ type: 'start', t: 1820, onset: 1500 }]); // 300 ms was not enough; the next run fires at 320 ms
	});
});

describe('fixtures from real clips (fw-handsfree)', () => {
	it('quiet session: one turn, onset inside the marked voice, end 700 ms after it', () => {
		const f = fx('quiet-session');
		const { ev } = run(f.levels);
		expect(ev.map((e) => e.type)).toEqual(['start', 'end']);
		const [a, b] = f.voiceMs;
		expect(ev[0].onset).toBeGreaterThanOrEqual(a);
		expect(ev[0].onset).toBeLessThan(a + 100);
		expect(ev[1].t).toBeGreaterThanOrEqual(b + 700 - 40);
		expect(ev[1].t).toBeLessThanOrEqual(b + 700 + 60);
	});
	it('a quiet recording (peaks near -44 dBFS) is missed at -50 dBFS, found with 20 dB of gain (AGC on)', () => {
		const f = fx('human-en-eot');
		expect(run(f.levels).ev).toEqual([]);
		const { ev } = run(f.levels.map((x) => x + 20));
		expect(ev.filter((e) => e.type === 'end')).toHaveLength(1);
	});
	it('raw microphone with echo (no canceller, no gate): the app voice starts a turn by itself', () => {
		const f = fx('echo-session');
		const { ev } = run(f.levels);
		expect(ev[0].type).toBe('start');
		expect(ev[0].onset).toBeLessThan(f.voiceMs[0]); // before the person spoke
	});
});

describe('words, hanging words, echo check', () => {
	it('hanging words, ru + en, punctuation ignored', () => {
		expect(endsHanging('Add a red cube and')).toBe(true);
		expect(endsHanging('Add a red cube, um...')).toBe(true);
		expect(endsHanging('Поставь его на')).toBe(true);
		expect(endsHanging('Добавь куб, чтобы')).toBe(true);
		expect(endsHanging('Add a red cube.')).toBe(false);
		expect(endsHanging('')).toBe(false);
		expect(silenceFor('и')).toBe(1200);
		expect(silenceFor('Stop.')).toBe(700);
	});
	it('echo check: own words dropped, a real answer that shares two words kept', () => {
		const spoken = ['Done. I added a red cube.'];
		expect(isEchoText('I added a red cube', spoken)).toBe(true);
		expect(isEchoText('Done, added the red cube.', spoken)).toBe(true); // 4 of 5
		expect(isEchoText('Make the cube blue and bigger please', spoken)).toBe(false);
		expect(isEchoText('', spoken)).toBe(false);
		expect(isEchoText('Готово. Я добавил красный куб.', ['Готово. Я добавил красный куб.'])).toBe(true);
	});
});

describe('tail', () => {
	it('tail guard = outputLatency + 350 ms; 0 when absent (Safari)', () => {
		expect(tailGuardMs(0.04)).toBe(390);
		expect(tailGuardMs(undefined)).toBe(350);
		expect(tailGuardMs(NaN)).toBe(350);
		expect(tailGuardMs(0.2, 500)).toBe(700);
	});
	it('soundEndSec finds the last audible sample', () => {
		const s = new Float32Array(16000);
		s.fill(0.1, 0, 8000);
		s.fill(0.0001, 8000, 12000); // -80 dBFS: inaudible
		expect(soundEndSec(s, 16000)).toBeCloseTo(0.5, 4);
		expect(soundEndSec(new Float32Array(10), 16000)).toBe(0);
	});
	it('playbackStats: echo, voice share, tail after the end', () => {
		// room -70; playback 1000-3000 ms heard at -45 (canceller left 25 dB); after it, 240 ms of ringing at -50
		const lv = track([-70, 1000], [-45, 2000], [-50, 240], [-70, 2000]);
		const frames = lv.map((db, i) => ({ t: i * 20, db }));
		const st = playbackStats(frames, 1000, 3000, -70);
		expect(st).toMatchObject({ frames: 100, echoPeakDb: 25, echoMedDb: 25, voiceFrac: 1, tailMs: 240, falseStart: true, falseBarge: true });
	});
	it('playbackStats: a good canceller leaves nothing', () => {
		const lv = track([-70, 1000], [-66, 2000], [-70, 2000]);
		const st = playbackStats(lv.map((db, i) => ({ t: i * 20, db })), 1000, 3000, -70);
		expect(st).toMatchObject({ voiceFrac: 0, tailMs: 0, falseStart: false, falseBarge: false, maxVoiceRunMs: 0 });
	});
	it('suggestTailGuard: worst tail - latency + 100 ms, rounded up to 50', () => {
		expect(suggestTailGuard([120, 240, 80])).toBe(350);
		expect(suggestTailGuard([400], 150)).toBe(350);
		expect(suggestTailGuard([])).toBe(null);
		expect(median([3, 1, 2, null])).toBe(2);
		expect(median([1, 2, 3, 4])).toBe(2.5);
	});
});

describe('WAV wrapping', () => {
	it('44-byte header, 16-bit mono, clipped samples', () => {
		const buf = encodeWav(new Float32Array([0, 1, -1, 2]), 16000);
		const dv = new DataView(buf);
		expect(buf.byteLength).toBe(44 + 8);
		expect(String.fromCharCode(...new Uint8Array(buf, 0, 4))).toBe('RIFF');
		expect(String.fromCharCode(...new Uint8Array(buf, 8, 4))).toBe('WAVE');
		expect(dv.getUint32(24, true)).toBe(16000);
		expect(dv.getUint16(34, true)).toBe(16);
		expect(dv.getInt16(46, true)).toBe(32767);
		expect(dv.getInt16(48, true)).toBe(-32768);
		expect(dv.getInt16(50, true)).toBe(32767);
	});
});
