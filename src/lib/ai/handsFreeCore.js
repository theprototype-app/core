// Hands-free voice for the assistant (Step 2 of spoken replies), the PURE part: the level detector, the turn
// segmenter, the text rules and the state machine. No DOM, no Web Audio, no stores: handsFree.js feeds it 20 ms
// frames and events and carries out what it asks for. Every timer here counts FRAMES of the microphone worklet
// (one clock, the audio clock), so a busy main thread delays a decision but never changes it.
//
//   off -> listening -> hearing -> sending -> thinking -> speaking -> listening
//
// HALF-DUPLEX by default: while the app speaks the microphone is ignored (the clone is disabled and its frames are
// not fed). Only with "I am wearing headphones" does voice during the speech interrupt it.

/**
 * The thresholds. FROM RECORDINGS, RETUNE WITH THE ROOM TEST: these are the file-run values of 6 Dec 2026 (the
 * detector over 189 finished utterances and 16 simulated sessions, tools/voice-room/PHASE0-RESULTS.md part 1). No
 * real room, loudspeaker or headset was measured; the room-test page in tools/voice-room is how to retune them.
 */
const HF_VALUES = {
	/** one detector frame */
	frameMs: 20,
	/** the room floor is the quietest frame of this window */
	floorWindowMs: 3000,
	/** voice = this far above the room floor ... (from recordings, retune with the room test) */
	voiceDb: 12,
	/** ... and above this level. Holds only with the browser's automatic gain on (quiet studio clips fall under it) */
	absMinDbfs: -50,
	/** voice this long starts a turn (from recordings, retune with the room test) */
	startMs: 100,
	/** voice this long while the app speaks interrupts it, headphones only (from recordings, retune with the room test) */
	bargeMs: 320,
	/** silence this long ends a turn (from recordings, retune with the room test) */
	silenceMs: 700,
	/** ... and this long when the text ends in a hanging word (from recordings, retune with the room test) */
	hangingSilenceMs: 1200,
	/** after the last sentence: output latency + this, then the microphone counts again. Files cannot measure it: retune with the room test */
	tailGuardMs: 350,
	/** less voice than this is a click or a cough, not a turn */
	minTurnMs: 250,
	/** audio kept from before the voice began (the first syllable) */
	prerollMs: 300,
	/** silence kept after the last voice in what is transcribed */
	keepTailMs: 200,
	/** a turn ends itself after this long */
	maxTurnMs: 60000,
	/** a clip with less voice than this whose text is a known silence phrase is dropped */
	phraseMaxMs: 1000,
	/** own words: a text made of this share of words the app just spoke is an echo ... */
	echoRatio: 0.6,
	/** ... "just" = this long before the turn began */
	echoWindowMs: 10000,
	/** this many self-heard interruptions ... */
	strikes: 2,
	/** ... in this window turn the headphones switch off */
	strikeWindowMs: 60000,
	/** hands-free ends after this long with no utterance */
	idleMs: 300000,
	/** ... and after this many dropped turns in a row (noise) */
	maxDrops: 5,
	/** ... and after this many messages in a row that were heard but could not be sent (197: counted apart from noise) */
	maxUnsent: 3,
	/** after a reply's run ends, wait this long for its voice before saying Listening */
	settleMs: 300
};
export const HF = Object.freeze(HF_VALUES);

export const SILENT_DB = -120;
/**
 * At or below this a frame is DIGITAL silence (zeros), never a room level. A microphone track starts with zero
 * frames and a disabled clone delivers only zeros; fed to the floor they pull it to -120 dB, and for the next 3 s
 * any room noise above -50 dBFS counts as voice (found by the room lab, PHASE0-RESULTS part 1 C).
 */
export const DIGITAL_SILENCE_DB = -110;

/** RMS of a block of float samples in dBFS (a full-scale sine is -3 dBFS) @param {ArrayLike<number>} samples */
export function rmsDbfs(samples) {
	const n = samples.length;
	if (!n) return SILENT_DB;
	let sum = 0;
	for (let i = 0; i < n; i++) sum += samples[i] * samples[i];
	const rms = Math.sqrt(sum / n);
	return rms > 0 ? Math.max(SILENT_DB, 20 * Math.log10(rms)) : SILENT_DB;
}

/** the minimum level over the last window (a monotonic queue: constant work per frame) */
export class NoiseFloor {
	/** @param {{frameMs?: number, floorWindowMs?: number}} [p] */
	constructor({ frameMs = HF.frameMs, floorWindowMs = HF.floorWindowMs } = {}) {
		this.size = Math.max(1, Math.round(floorWindowMs / frameMs));
		/** @type {[number, number][]} [index, db], db rising */
		this.q = [];
		this.i = 0;
	}
	/** @param {number} db */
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
}

/**
 * Voice or not, per frame. The floor is read BEFORE the frame joins it (a loud frame is judged against the room,
 * not itself). Digital-silence frames are skipped: they neither move the floor nor count towards `ready`. Until
 * the floor has seen its whole window of real frames after the microphone opened, nothing is voice (`ready`).
 */
export class LevelDetector {
	/** @param {Partial<typeof HF>} [params] */
	constructor(params = {}) {
		this.p = { ...HF, ...params };
		this.floor = new NoiseFloor(this.p);
		this.frames = 0;
	}
	get ready() {
		return this.frames >= this.floor.size;
	}
	/** @param {number} db @returns {{db: number, floor: number, voice: boolean, skipped?: boolean}} */
	step(db) {
		if (db <= DIGITAL_SILENCE_DB)
			return { db, floor: this.floor.value, voice: false, skipped: true };
		const floor = this.frames ? this.floor.value : db;
		const voice = this.ready && db >= this.p.absMinDbfs && db >= floor + this.p.voiceDb;
		this.floor.push(db);
		this.frames++;
		return { db, floor, voice };
	}
}

/**
 * Turns from per-frame voice flags. `t` is the frame's start in ms. Events:
 *   {type:'start', onset}        voice ran `startMs` (onset = its first frame)
 *   {type:'end', onset, voiceMs} silence ran `silenceMs` after a started turn
 *   {type:'drop', ...}           the same, with under `minTurnMs` of voice
 * Voice shorter than `startMs` that stops again is nothing (a click).
 */
export class Segmenter {
	/** @param {Partial<typeof HF>} [params] */
	constructor(params = {}) {
		this.p = { ...HF, ...params };
		/** the start rule in force: `startMs`, or `bargeMs` while the app speaks */
		this.startMs = this.p.startMs;
		/** the first frame of the voice run in progress @type {number | null} */
		this.runStart = null;
		this.inTurn = false;
		/** @type {number | null} */
		this.onset = null;
		this.voiceMs = 0;
		this.lastVoiceEnd = 0;
	}
	reset() {
		this.runStart = null;
		this.inTurn = false;
		this.onset = null;
		this.voiceMs = 0;
		this.lastVoiceEnd = 0;
	}
	/** @param {boolean} voice @param {number} t @returns {{type: 'start'|'end'|'drop', onset: number, voiceMs: number}[]} */
	feed(voice, t) {
		const f = this.p.frameMs;
		/** @type {{type: 'start'|'end'|'drop', onset: number, voiceMs: number}[]} */
		const ev = [];
		if (voice) {
			if (this.runStart === null) this.runStart = t;
			if (this.inTurn) {
				this.voiceMs += f;
				this.lastVoiceEnd = t + f;
			} else if (t + f - this.runStart >= this.startMs) {
				this.inTurn = true;
				this.onset = this.runStart;
				this.voiceMs = t + f - this.runStart;
				this.lastVoiceEnd = t + f;
				ev.push({ type: 'start', onset: this.onset, voiceMs: this.voiceMs });
			}
		} else {
			this.runStart = null;
			if (this.inTurn && t + f - this.lastVoiceEnd >= this.p.silenceMs) ev.push(this.finish());
		}
		return ev;
	}
	/** end the turn now (the 60 s cap) @returns {{type: 'end'|'drop', onset: number, voiceMs: number}} */
	finish() {
		const ev = {
			type: /** @type {'end'|'drop'} */ (this.voiceMs < this.p.minTurnMs ? 'drop' : 'end'),
			onset: this.onset ?? 0,
			voiceMs: this.voiceMs
		};
		const last = this.lastVoiceEnd;
		this.reset();
		this.lastVoiceEnd = last;
		return ev;
	}
}

// ---------------------------------------------------------------- text rules

/** a turn whose text ends in one of these waits `hangingSilenceMs`: the person is probably not done (en + ru) */
export const HANGING_WORDS = new Set([
	...[
		'and',
		'to',
		'the',
		'a',
		'an',
		'of',
		'with',
		'or',
		'but',
		'so',
		'then',
		'um',
		'uh',
		'er',
		'like'
	],
	...['и', 'а', 'на', 'в', 'во', 'с', 'к', 'по', 'чтобы', 'или', 'но', 'потом', 'э', 'эм', 'ну']
]);

/** lower-case words of a text, punctuation gone @param {string} text @returns {string[]} */
export function words(text) {
	return String(text || '')
		.toLowerCase()
		.replace(/ё/g, 'е')
		.split(/[^\p{L}\p{N}']+/u)
		.filter(Boolean);
}

/** @param {string} text */
export function endsHanging(text) {
	const w = words(text);
	return w.length > 0 && HANGING_WORDS.has(w[w.length - 1]);
}

/**
 * What Whisper-family models write for a clip with no speech in it (their training subtitles): a short clip whose
 * whole text is one of these is noise, not a message. Compared as words, so case and punctuation do not matter.
 */
export const SILENCE_PHRASES = [
	...[
		'thank you',
		'thanks',
		'thank you very much',
		'thanks for watching',
		'thank you for watching',
		'bye',
		'you',
		'okay',
		'subtitles by the amara org community',
		'please subscribe'
	],
	...[
		'продолжение следует',
		'спасибо',
		'спасибо за просмотр',
		'субтитры сделал dimatorzok',
		'субтитры создавал dimatorzok',
		'редактор субтитров а семкин корректор а егорова',
		'пока'
	]
].map((s) => words(s).join(' '));

/** @param {string} text */
export function isSilencePhrase(text) {
	return SILENCE_PHRASES.includes(words(text).join(' '));
}

/** Is this text mostly the app's own words: `ratio` or more of its words were in what it spoke @param {string} text @param {string[]} spokenTexts @param {number} [ratio] */
export function isEchoText(text, spokenTexts, ratio = HF.echoRatio) {
	const w = words(text);
	if (!w.length) return false;
	const spoken = new Set(spokenTexts.flatMap(words));
	return w.filter((x) => spoken.has(x)).length / w.length >= ratio;
}

/** the wait after the last sentence: the output latency (seconds; missing in Safari = 0) + the fixed part @param {number | undefined} outputLatencySec @param {number} [fixedMs] */
export function tailGuardMs(outputLatencySec, fixedMs = HF.tailGuardMs) {
	const lat =
		typeof outputLatencySec === 'number' &&
		Number.isFinite(outputLatencySec) &&
		outputLatencySec > 0
			? outputLatencySec
			: 0;
	return Math.round(lat * 1000) + fixedMs;
}

// ---------------------------------------------------------------- audio helpers

/** Float frames at the context's rate to 16 kHz 16-bit mono (a box average per output sample; speech-to-text needs no more) */
export class Downsampler {
	/** @param {number} inRate @param {number} [outRate] */
	constructor(inRate, outRate = 16000) {
		this.step = Math.max(1, inRate / outRate);
		this.pos = 0;
		this.sum = 0;
		this.n = 0;
	}
	/** @param {ArrayLike<number>} input @returns {Int16Array} */
	process(input) {
		const out = new Int16Array(Math.ceil((this.pos + input.length) / this.step) + 1);
		let o = 0;
		for (let i = 0; i < input.length; i++) {
			this.sum += input[i];
			this.n++;
			this.pos++;
			if (this.pos >= this.step) {
				this.pos -= this.step;
				const s = Math.max(-1, Math.min(1, this.sum / this.n));
				out[o++] = s < 0 ? s * 0x8000 : s * 0x7fff;
				this.sum = 0;
				this.n = 0;
			}
		}
		return out.subarray(0, o);
	}
}

/** 16-bit mono PCM chunks as a WAV file (the layout of stt.js silentWav) @param {Int16Array[]} chunks @param {number} [sampleRate] @returns {ArrayBuffer} */
export function pcmToWav(chunks, sampleRate = 16000) {
	const n = chunks.reduce((sum, c) => sum + c.length, 0);
	const buffer = new ArrayBuffer(44 + n * 2);
	const view = new DataView(buffer);
	const text = (/** @type {number} */ at, /** @type {string} */ s) =>
		[...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
	text(0, 'RIFF');
	view.setUint32(4, 36 + n * 2, true);
	text(8, 'WAVE');
	text(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * 2, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	text(36, 'data');
	view.setUint32(40, n * 2, true);
	let at = 44;
	for (const c of chunks) for (let i = 0; i < c.length; i++, at += 2) view.setInt16(at, c[i], true);
	return buffer;
}

// ---------------------------------------------------------------- the state machine

/**
 * @typedef {'off'|'listening'|'hearing'|'sending'|'thinking'|'speaking'} HandsFreeState
 * @typedef {'idle'|'noise'|'unsent'} HandsFreeEnd why the core ended the mode itself
 * @typedef {object} HandsFreeFx what the core asks its host to do
 * @property {(state: HandsFreeState) => void} state the state changed
 * @property {(enabled: boolean) => void} mic enable or disable the microphone clone (never the voice-chat track)
 * @property {(id: number, pcm: Int16Array[], voiceMs: number) => void} transcribe put an utterance into words; answer with `transcribed(id, text)`
 * @property {(text: string) => boolean} send the message, as typing it would; false = it could not be sent
 * @property {(text: string) => void} [notSent] a heard message that `send` refused (197): the host says so; not noise
 * @property {() => boolean} [canSend] false = a message cannot go right now (the model is still answering): the text waits
 * @property {() => void} stopSpeech cut the voice now
 * @property {(reason: HandsFreeEnd) => void} end the mode ends (the host releases the microphone)
 * @property {() => void} headphonesOff the self-hearing guard turned voice interruption off
 * @property {() => number | undefined} [outputLatency] seconds
 * @property {(what: string, detail?: any) => void} [trace]
 */

/**
 * The hands-free state machine. Feed it `frame()` for every 20 ms of microphone (zeros included: they are its
 * clock), and the events `speaking`, `busy`, `transcribed`, `spoken`, `stopPress`, `hold`.
 * @param {HandsFreeFx} fx @param {{headphones?: boolean, params?: Partial<typeof HF>}} [opts]
 */
export function createHandsFreeCore(fx, opts = {}) {
	const p = { ...HF, ...opts.params };
	const det = new LevelDetector(p);
	const seg = new Segmenter(p);
	const ringSize = Math.ceil((p.prerollMs + p.bargeMs) / p.frameMs) + 2;
	/** the last frames' PCM, for the pre-roll @type {(Int16Array | null)[]} */
	let ring = [];
	/** @type {HandsFreeState} */
	let state = 'off';
	let now = 0;
	let headphones = opts.headphones === true;
	/** the utterance being heard @type {{chunks: (Int16Array | null)[], onset: number, barge: boolean} | null} */
	let capture = null;
	/** the pieces of the message being made, in order (text null = still being transcribed) @type {{id: number, text: string | null, voiceMs: number, barge: boolean, onset: number}[]} */
	let parts = [];
	let nextId = 1;
	let appSpeaking = false;
	let busy = false;
	/** the tail guard runs until this time (-1 = none) */
	let guardUntil = -1;
	let pressed = false;
	let held = false;
	/** after a busy run ended in `thinking`: say Listening at this time unless the voice starts (-1 = none) */
	let settleAt = -1;
	let lastActive = 0;
	let drops = 0;
	/** messages in a row that `send` refused (197): their own count, never mixed into `drops` */
	let unsent = 0;
	/** @type {number[]} */
	let strikes = [];
	/** what the app spoke lately @type {{t: number, text: string}[]} */
	let spokenLog = [];

	const trace = (/** @type {string} */ what, /** @type {any} */ detail) => fx.trace?.(what, detail);
	/** @param {HandsFreeState} next */
	function go(next) {
		if (state === next) return;
		state = next;
		seg.startMs = next === 'speaking' ? p.bargeMs : p.startMs;
		fx.state(next);
	}
	/** is the microphone ignored right now */
	const gated = () => held || (state === 'speaking' && (!headphones || guardUntil >= 0));
	/** where an open, quiet microphone rests */
	const rest = () => (parts.length ? 'sending' : busy ? 'thinking' : 'listening');

	function strike() {
		strikes = strikes.filter((t) => now - t < p.strikeWindowMs);
		strikes.push(now);
		trace('strike', strikes.length);
		if (strikes.length < p.strikes || !headphones) return;
		strikes = [];
		headphones = false;
		fx.headphonesOff();
		if (state === 'speaking') enterSpeaking();
	}
	/** @param {boolean} barge @param {string} why */
	function dropped(barge, why) {
		trace('drop', why);
		if (barge) strike();
		if (state === 'off') return;
		if (++drops >= p.maxDrops) end('noise');
	}
	/** @param {HandsFreeEnd} reason */
	function end(reason) {
		if (state === 'off') return;
		reset();
		fx.state('off');
		fx.end(reason);
	}
	function reset() {
		state = 'off';
		capture = null;
		parts = [];
		guardUntil = -1;
		settleAt = -1;
		seg.reset();
	}
	function enterSpeaking() {
		guardUntil = -1;
		pressed = false;
		settleAt = -1;
		if (!headphones) {
			capture = null;
			ring = [];
			seg.reset();
			fx.mic(false);
		}
		go('speaking');
	}
	function leaveSpeaking() {
		guardUntil = -1;
		lastActive = now;
		fx.mic(true);
		seg.reset();
		go(rest());
	}

	function tryGate() {
		if (state !== 'sending') return;
		if (parts.some((part) => part.text === null)) return;
		if (!parts.length) return go(rest());
		if (seg.runStart !== null) return; // a voice may be starting: the next frames decide
		const text = parts.map((part) => part.text).join(' ');
		if (now - seg.lastVoiceEnd < (endsHanging(text) ? p.hangingSilenceMs : p.silenceMs)) return;
		if (fx.canSend && !fx.canSend()) return;
		parts = [];
		lastActive = now;
		if (fx.send(text)) {
			drops = 0;
			unsent = 0;
			busy = true; // until the host says otherwise: a reply is expected
			settleAt = -1;
			go('thinking');
		} else {
			// 197: the words were heard and understood, so this is not noise. The host shows "not sent" each time;
			// a few in a row end the mode with that reason (it was 5 silent drops and "too much background noise").
			trace('not sent', unsent + 1);
			fx.notSent?.(text);
			if (++unsent >= p.maxUnsent) end('unsent');
			else go(rest());
		}
	}

	/** @param {{type: string, onset: number, voiceMs: number}} ev */
	function onSegment(ev) {
		if (ev.type === 'start') {
			lastActive = now;
			const back = Math.min(ring.length, Math.round((now - ev.onset + p.prerollMs) / p.frameMs));
			capture = {
				chunks: ring.slice(ring.length - back),
				onset: ev.onset,
				barge: state === 'speaking'
			};
			if (state === 'speaking') {
				go('hearing'); // before the stop: the voice ending is then not "the reply is over"
				fx.stopSpeech();
			} else go('hearing');
			return;
		}
		const cap = capture;
		capture = null;
		if (!cap) return;
		if (ev.type === 'drop') {
			go(rest());
			dropped(cap.barge, 'short');
			return;
		}
		const cut = Math.max(0, Math.round((now - seg.lastVoiceEnd - p.keepTailMs) / p.frameMs));
		const pcm = /** @type {Int16Array[]} */ (
			cap.chunks.slice(0, cap.chunks.length - cut).filter(Boolean)
		);
		const id = nextId++;
		parts.push({ id, text: null, voiceMs: ev.voiceMs, barge: cap.barge, onset: cap.onset });
		go('sending');
		fx.transcribe(id, pcm, ev.voiceMs);
	}

	return {
		get state() {
			return state;
		},
		get headphones() {
			return headphones;
		},
		get now() {
			return now;
		},
		/** the level detector (the room-test tool and the tests read it) */
		detector: det,
		start() {
			if (state !== 'off') return;
			now = 0;
			lastActive = 0;
			drops = 0;
			unsent = 0;
			strikes = [];
			spokenLog = [];
			ring = [];
			busy = false;
			appSpeaking = false;
			fx.mic(true);
			go('listening');
		},
		/** the person or the host ended the mode (no `end` effect: the host knows) */
		stop() {
			if (state === 'off') return;
			reset();
			fx.state('off');
		},
		/** @param {boolean} on */
		setHeadphones(on) {
			if (headphones === on) return;
			headphones = on;
			strikes = [];
			if (state !== 'speaking') return;
			if (on) {
				fx.mic(true);
				seg.reset();
			} else enterSpeaking();
		},
		/**
		 * 20 ms of microphone: its level and its 16 kHz PCM (null when there is none to keep).
		 * @param {number} db @param {Int16Array | null} [pcm]
		 */
		frame(db, pcm = null) {
			if (state === 'off') return;
			const t = now;
			now += p.frameMs;
			if (guardUntil >= 0 && t >= guardUntil) leaveSpeaking();
			if (settleAt >= 0 && t >= settleAt) {
				settleAt = -1;
				if (state === 'thinking' && !busy && !appSpeaking) go('listening');
			}
			if (gated()) return;
			const r = det.step(db);
			ring.push(pcm);
			if (ring.length > ringSize) ring.shift();
			if (capture) capture.chunks.push(pcm);
			for (const ev of seg.feed(r.voice, t)) onSegment(ev);
			if (capture && now - capture.onset >= p.maxTurnMs) onSegment(seg.finish());
			tryGate();
			if (state === 'listening' && now - lastActive >= p.idleMs) end('idle');
		},
		/**
		 * The words of utterance `id` ('' = nothing was heard).
		 * @param {number} id @param {string} text
		 */
		transcribed(id, text) {
			const part = parts.find((x) => x.id === id);
			if (!part || state === 'off') return;
			text = String(text ?? '').trim();
			const since = part.onset - p.echoWindowMs;
			const why = !words(text).length
				? 'empty'
				: part.voiceMs < p.phraseMaxMs && isSilencePhrase(text)
					? 'silence phrase'
					: isEchoText(
								text,
								spokenLog.filter((s) => s.t >= since).map((s) => s.text),
								p.echoRatio
						  )
						? 'echo'
						: '';
			if (why) {
				parts = parts.filter((x) => x !== part);
				dropped(part.barge, why);
				if (/** @type {HandsFreeState} */ (state) === 'off') return;
			} else part.text = text;
			tryGate();
		},
		/** the speech queue started or went quiet @param {boolean} on */
		speaking(on) {
			if (appSpeaking === on || state === 'off') return void (appSpeaking = on);
			appSpeaking = on;
			if (on) {
				// the person is talking, or their words are on the way: that message would cut this voice anyway
				if (state === 'hearing' || state === 'sending') return fx.stopSpeech();
				enterSpeaking();
			} else if (state === 'speaking') {
				lastActive = now;
				if (headphones) return leaveSpeaking();
				const lat = tailGuardMs(fx.outputLatency?.(), 0);
				guardUntil = now + (pressed ? lat : lat + p.tailGuardMs);
			}
		},
		/** is a reply being worked on (the model runs, the agent's request is open) @param {boolean} on */
		busy(on) {
			busy = on;
			if (state === 'off') return;
			if (!on && state === 'thinking') settleAt = now + p.settleMs;
			if (on && state === 'listening') go('thinking');
		},
		/** a sentence the app starts to speak (for the echo check) @param {string} text */
		spoken(text) {
			spokenLog.push({ t: now, text });
			if (spokenLog.length > 40) spokenLog.shift();
		},
		/** Esc, a press on the Speaking line, Stop, the mic button: cut the voice and listen at once */
		stopPress() {
			if (state !== 'speaking') return false;
			// the press came after the voice was already cut (Esc reaches the queue first): only the latency is left to wait
			if (guardUntil >= 0)
				guardUntil = Math.min(guardUntil, now + tailGuardMs(fx.outputLatency?.(), 0));
			else {
				pressed = true;
				fx.stopSpeech();
			}
			return true;
		},
		/** hold-to-talk took the microphone (true) or gave it back: it wins while held @param {boolean} on */
		hold(on) {
			if (held === on) return;
			held = on;
			if (!on || state === 'off') return;
			capture = null;
			ring = [];
			seg.reset();
			if (state === 'hearing') go(rest());
		}
	};
}

/**
 * 197: where a spoken message would go. `agent` = the session agent this AI window is set to (null = the app's own
 * assistant); `aiReady` = the app's own assistant is on and has a provider with a model.
 * @typedef {{agent: null | {name?: string, present: boolean, muted?: boolean}, aiReady: boolean}} ChatTarget
 */
export const HF_NEEDS_CHAT =
	'Hands-free needs an assistant to talk to. Turn on the assistant and add a provider in Settings > AI, or choose a connected agent.';
/**
 * Why a spoken message has nowhere to go ('' = it has a target). Hands-free does not start without one, and a
 * turn that was not sent says the same words.
 * @param {ChatTarget | null | undefined} target
 */
export function chatTargetMissing(target) {
	const agent = target?.agent;
	if (agent) {
		const name = agent.name || 'The agent';
		if (!agent.present)
			return `Hands-free needs an assistant to talk to: ${name} has left this session.`;
		if (agent.muted)
			return `Hands-free needs an assistant to talk to: ${name} is muted by the host.`;
		return '';
	}
	return target?.aiReady === true ? '' : HF_NEEDS_CHAT;
}
