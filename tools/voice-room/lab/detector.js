// Pure detector maths for the hands-free Phase 0 lab (no DOM, no Web Audio).
// Mirrors BRIEF section 4.1 / 4.4: 20 ms frames, RMS level in dBFS, adaptive noise floor
// (minimum over 3 s), voice = level above floor + 12 dB and above -50 dBFS, start after
// 100 ms, interruption after 320 ms, end of turn after 700 ms of silence (1200 ms when the
// text ends in a hanging word), tail guard = outputLatency + 350 ms.

export const DEFAULTS = Object.freeze({
	frameMs: 20,
	floorWindowMs: 3000,
	voiceDb: 12,
	absMinDbfs: -50,
	startMs: 100,
	bargeMs: 320,
	silenceMs: 700,
	hangingSilenceMs: 1200,
	tailGuardMs: 350,
	minTurnMs: 250,
	prerollMs: 300,
	tailWindowMs: 3000
});

export const SILENT_DB = -120;
/** At or below this a frame is digital silence (zeros), never a room level. */
export const DIGITAL_SILENCE_DB = -110;

/** RMS of a block of float samples, in dBFS (full scale sine = -3 dBFS). */
export function rmsDbfs(samples) {
	const n = samples.length;
	if (!n) return SILENT_DB;
	let sum = 0;
	for (let i = 0; i < n; i++) sum += samples[i] * samples[i];
	const rms = Math.sqrt(sum / n);
	if (rms <= 0) return SILENT_DB;
	return Math.max(SILENT_DB, 20 * Math.log10(rms));
}

/** Splits a long signal into frame levels (dBFS), frameMs each. */
export function frameLevels(samples, sampleRate, frameMs = DEFAULTS.frameMs) {
	const len = Math.round((sampleRate * frameMs) / 1000);
	const out = [];
	for (let i = 0; i + len <= samples.length; i += len) out.push(rmsDbfs(samples.subarray(i, i + len)));
	return out;
}

/** Minimum level over the last windowMs (monotonic deque: O(1) amortised per frame). */
export class NoiseFloor {
	constructor({ frameMs = DEFAULTS.frameMs, floorWindowMs = DEFAULTS.floorWindowMs } = {}) {
		this.size = Math.max(1, Math.round(floorWindowMs / frameMs));
		this.q = []; // [index, db], increasing db
		this.i = 0;
	}
	push(db) {
		const q = this.q;
		while (q.length && q[q.length - 1][1] >= db) q.pop();
		q.push([this.i, db]);
		while (q[0][0] <= this.i - this.size) q.shift();
		this.i++;
		return q[0][1];
	}
	get value() {
		return this.q.length ? this.q[0][1] : SILENT_DB;
	}
	reset() {
		this.q = [];
		this.i = 0;
	}
}

/** Is this frame voice, given the floor (as it was before this frame joined it)? */
export function isVoice(db, floor, p = DEFAULTS) {
	return db >= p.absMinDbfs && db >= floor + p.voiceDb;
}

/**
 * Frame classifier: keeps the floor and says voice / not voice per frame.
 * The floor is read BEFORE the frame is pushed, so a loud frame is judged against the room, not itself.
 */
export class LevelDetector {
	constructor(params = {}) {
		this.p = { ...DEFAULTS, ...params };
		this.floor = new NoiseFloor(this.p);
		this.frames = 0;
	}
	step(db) {
		// Digital silence (a track that has not started, or a disabled clone: all zeros) is not the room.
		// Feeding it would pull the floor to -120 dB for the next 3 s and make any room noise "voice".
		if (db <= DIGITAL_SILENCE_DB) return { db, floor: this.frames ? this.floor.value : SILENT_DB, voice: false, skipped: true };
		const floor = this.frames ? this.floor.value : db;
		const voice = this.frames > 0 && isVoice(db, floor, this.p);
		this.floor.push(db);
		this.frames++;
		return { db, floor, voice };
	}
}

/**
 * Turn segmenter on per-frame voice flags. Times are ms (any clock; the lab uses the
 * AudioContext clock). Events:
 *   {type:'start', t, onset}         voice ran startMs (onset = first voice frame)
 *   {type:'end', t, onset, voiceMs}  silence ran silenceMs after a started turn
 *   {type:'drop', t, onset, voiceMs} as end, but under minTurnMs of voice
 * Voice shorter than startMs that stops again is ignored (a click, a cough).
 */
export class Segmenter {
	constructor(params = {}) {
		this.p = { ...DEFAULTS, ...params };
		this.reset();
	}
	reset() {
		this.runStart = null; // first frame of the current voice run
		this.inTurn = false;
		this.turnOnset = null;
		this.voiceMs = 0;
		this.lastVoiceEnd = null;
		this.silenceMs = this.p.silenceMs;
	}
	/** Change the end-of-turn silence for the turn in progress (hanging word: 1200). */
	setSilence(ms) {
		this.silenceMs = ms;
	}
	feed(voice, t) {
		const f = this.p.frameMs;
		const ev = [];
		if (voice) {
			if (this.runStart === null) this.runStart = t;
			if (this.inTurn) {
				this.voiceMs += f;
				this.lastVoiceEnd = t + f;
			} else if (t + f - this.runStart >= this.p.startMs) {
				this.inTurn = true;
				this.turnOnset = this.runStart;
				this.voiceMs = t + f - this.runStart;
				this.lastVoiceEnd = t + f;
				ev.push({ type: 'start', t: t + f, onset: this.turnOnset });
			}
		} else {
			this.runStart = null;
			if (this.inTurn && t + f - this.lastVoiceEnd >= this.silenceMs) {
				const type = this.voiceMs < this.p.minTurnMs ? 'drop' : 'end';
				ev.push({ type, t: t + f, onset: this.turnOnset, voiceMs: this.voiceMs });
				this.inTurn = false;
				this.turnOnset = null;
				this.voiceMs = 0;
				this.silenceMs = this.p.silenceMs;
			}
		}
		return ev;
	}
}

/** Hanging words (ru + en): a turn ending in one of these waits hangingSilenceMs. */
export const HANGING_WORDS = new Set([
	'and', 'to', 'the', 'a', 'an', 'of', 'with', 'or', 'but', 'so', 'then', 'um', 'uh', 'er', 'like',
	'и', 'а', 'на', 'в', 'во', 'с', 'к', 'по', 'чтобы', 'или', 'но', 'потом', 'э', 'эм', 'ну'
]);

export function words(text) {
	return String(text || '')
		.toLowerCase()
		.replace(/ё/g, 'е')
		.split(/[^\p{L}\p{N}']+/u)
		.filter(Boolean);
}

export function endsHanging(text) {
	const w = words(text);
	return w.length > 0 && HANGING_WORDS.has(w[w.length - 1]);
}

export function silenceFor(text, p = DEFAULTS) {
	return endsHanging(text) ? p.hangingSilenceMs : p.silenceMs;
}

/** Echo check on text: 60 % or more of the words were spoken by the app. */
export function isEchoText(text, spokenTexts, ratio = 0.6) {
	const w = words(text);
	if (!w.length) return false;
	const spoken = new Set(spokenTexts.flatMap(words));
	const hit = w.filter((x) => spoken.has(x)).length;
	return hit / w.length >= ratio;
}

/** Tail guard: outputLatency (s, 0 when absent) + fixed ms. */
export function tailGuardMs(outputLatencySec, fixedMs = DEFAULTS.tailGuardMs) {
	const lat = Number.isFinite(outputLatencySec) && outputLatencySec > 0 ? outputLatencySec : 0;
	return Math.round(lat * 1000) + fixedMs;
}

/** Offset (s) of the last sample above thresholdDbfs: where the speech in a clip really ends. */
export function soundEndSec(samples, sampleRate, thresholdDbfs = -50) {
	const thr = Math.pow(10, thresholdDbfs / 20);
	for (let i = samples.length - 1; i >= 0; i--) if (Math.abs(samples[i]) >= thr) return (i + 1) / sampleRate;
	return 0;
}

/**
 * Echo and tail of one playback, from the frame log.
 * frames: [{t (ms), db, floor}] on the same clock as playStart/playEnd (ms).
 * baseFloor: the floor just before playback (the room).
 * Returns:
 *   echoPeakDb   loudest frame during playback above baseFloor
 *   echoMedDb    median frame during playback above baseFloor
 *   voiceFrac    share of playback frames that would count as voice (detector not gated)
 *   tailMs       last frame after playEnd still above baseFloor + voiceDb, measured from playEnd
 *                (0 = quiet at once; capped by tailWindowMs)
 *   falseStart   would a 100 ms start have fired during playback (an ungated mic hears itself)
 *   falseBarge   would a 320 ms interruption have fired during playback
 */
export function playbackStats(frames, playStart, playEnd, baseFloor, params = {}) {
	const p = { ...DEFAULTS, ...params };
	const during = frames.filter((f) => f.t >= playStart && f.t < playEnd);
	const after = frames.filter((f) => f.t >= playEnd && f.t < playEnd + p.tailWindowMs);
	const rel = during.map((f) => f.db - baseFloor).sort((a, b) => a - b);
	const v = (db) => isVoice(db, baseFloor, p);
	let run = 0;
	let maxRun = 0;
	for (const f of during) {
		run = v(f.db) ? run + p.frameMs : 0;
		if (run > maxRun) maxRun = run;
	}
	let tail = 0;
	for (const f of after) if (v(f.db)) tail = f.t + p.frameMs - playEnd;
	return {
		frames: during.length,
		echoPeakDb: rel.length ? round1(rel[rel.length - 1]) : null,
		echoMedDb: rel.length ? round1(rel[Math.floor(rel.length / 2)]) : null,
		voiceFrac: during.length ? round3(during.filter((f) => v(f.db)).length / during.length) : null,
		maxVoiceRunMs: maxRun,
		tailMs: Math.round(tail),
		falseStart: maxRun >= p.startMs,
		falseBarge: maxRun >= p.bargeMs
	};
}

/** Small summary helpers for the results file. */
export function median(xs) {
	const a = xs.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
	if (!a.length) return null;
	const m = Math.floor(a.length / 2);
	return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export function maxOf(xs) {
	const a = xs.filter((x) => Number.isFinite(x));
	return a.length ? Math.max(...a) : null;
}

/** Suggested tail guard from measured tails: the worst tail plus 100 ms margin, rounded up to 50 ms. */
export function suggestTailGuard(tailsMs, outputLatencyMs = 0) {
	const worst = maxOf(tailsMs);
	if (worst === null) return null;
	const fixed = Math.max(0, worst - outputLatencyMs) + 100;
	return Math.ceil(fixed / 50) * 50;
}

/** 16-bit mono WAV wrapper (same layout as stt.js silentWav()). */
export function encodeWav(samples, sampleRate) {
	const n = samples.length;
	const buf = new ArrayBuffer(44 + n * 2);
	const dv = new DataView(buf);
	const str = (o, s) => {
		for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i));
	};
	str(0, 'RIFF');
	dv.setUint32(4, 36 + n * 2, true);
	str(8, 'WAVE');
	str(12, 'fmt ');
	dv.setUint32(16, 16, true);
	dv.setUint16(20, 1, true);
	dv.setUint16(22, 1, true);
	dv.setUint32(24, sampleRate, true);
	dv.setUint32(28, sampleRate * 2, true);
	dv.setUint16(32, 2, true);
	dv.setUint16(34, 16, true);
	str(36, 'data');
	dv.setUint32(40, n * 2, true);
	for (let i = 0; i < n; i++) {
		const s = Math.max(-1, Math.min(1, samples[i]));
		dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
	}
	return buf;
}

function round1(x) {
	return Math.round(x * 10) / 10;
}
function round3(x) {
	return Math.round(x * 1000) / 1000;
}
