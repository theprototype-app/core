import { get } from 'svelte/store';
import { ensureAudioContext, resumeAudio, bus } from '../audioEngine';
import { ttsConfig, ttsPresetFor, ttsReady, ttsMissing, serverVoiceFor, fetchSpeech, describeTtsError, loadBrowserVoices, browserSpeech, LANG_NAMES } from './tts.js';
import { createReplyCutter, detectLang, pickVoice, speakableText, splitSentences } from './speakableCore.js';
import { speakReplies, speaking, ttsHint, replySpeech } from './aiState.js';
import { dictation } from './sttCapture.js';

// Spoken replies (lane fw-voice-replies): the ONE playback queue. A reply is fed here as it streams
// (aiState.replySpeech: the own-model stream, an agent's `reply` / `ask`); each sentence that completes is one
// queue item = one utterance (browser voice) or one request (speech server), the next one prepared while the
// current one plays. stopSpeaking() cuts the sound at once: a mic press, Esc, a new message, Stop, the switch
// going off, the tab going to the background.
//
// The sound is LOCAL: the browser's own speech output, or an AudioBufferSource on the audio engine's `voice`
// bus (which ends at this device's speakers). Nothing here touches the microphone or the voice-chat stream
// peers receive, and nothing here can be started by an app: an assistant's own `reply` is what is spoken.

// LOADED LAZILY: this module rides the assistant's lazy chunk and is reached only through aiState `loadSpeech()`
// (a static import from boot code would put it, tts.js and speakableCore on a page's boot). The switch and the two
// stores the UI reads (`speakReplies`, `speaking`, `ttsHint`) therefore live in aiState.js.
/** the last sentences handed to an engine, newest last (tests and the debug hook read it) @type {{text: string, lang: string, engine: string, voice: string}[]} */
export const spokenLog = [];
const LOG_CAP = 40;

/**
 * @typedef {{text: string, lang: string}} SpeechItem
 * @typedef {object} SpeechEngine
 * @property {(item: SpeechItem, signal: AbortSignal) => any} prepare what `play` needs (a fetched sentence, a chosen
 *   voice); null/undefined = stay silent for this one; may be async, may throw
 * @property {(item: SpeechItem, prepared: any, signal: AbortSignal) => Promise<void>} play resolves when the sound ended
 * @property {() => void} [cancel] cut any sound now
 * @property {(error: unknown, item: SpeechItem) => void} [onError]
 */

/**
 * A speech queue over an engine: in order, one at a time, the next item prepared while the current one plays.
 * `stop()` empties it and cuts the sound; a failed item drops the rest (a broken server is not asked again for
 * every sentence of the reply).
 * @param {SpeechEngine} engine @param {(speaking: boolean) => void} [onState]
 */
export function createSpeechQueue(engine, onState = () => {}) {
	/** @type {{item: SpeechItem, ctl: AbortController, prepared?: Promise<any>}[]} */
	let items = [];
	let running = false;
	let gen = 0;
	/** @param {(typeof items)[number] | undefined} e */
	const ensure = (e) => {
		if (!e || e.prepared) return;
		e.prepared = Promise.resolve()
			.then(() => engine.prepare(e.item, e.ctl.signal))
			.catch((error) => ({ __failed: error }));
	};
	const idle = () => {
		running = false;
		onState(false);
	};
	async function run() {
		if (running) return;
		running = true;
		const mine = gen;
		onState(true);
		while (items.length) {
			const cur = items[0];
			ensure(cur);
			ensure(items[1]);
			const prepared = await cur.prepared;
			if (mine !== gen) return; // stopped while preparing: stop() already said idle
			if (prepared?.__failed) {
				items = [];
				engine.onError?.(prepared.__failed, cur.item);
				break;
			}
			if (prepared !== null && prepared !== undefined) {
				ensure(items[1]);
				try {
					await engine.play(cur.item, prepared, cur.ctl.signal);
				} catch (error) {
					if (mine !== gen) return;
					items = [];
					engine.onError?.(error, cur.item);
					break;
				}
				if (mine !== gen) return;
			}
			items.shift();
		}
		idle();
	}
	return {
		/** @param {SpeechItem} item */
		push(item) {
			items.push({ item, ctl: new AbortController() });
			if (running && items.length === 2) ensure(items[1]); // the next sentence, fetched while this one plays
			void run();
		},
		stop() {
			gen++;
			const dropped = items;
			items = [];
			for (const e of dropped) e.ctl.abort();
			engine.cancel?.();
			if (running) idle();
		},
		get size() {
			return items.length;
		},
		get running() {
			return running;
		}
	};
}

// ---------------------------------------------------------------- the two live engines

const note = (/** @type {SpeechItem} */ item, /** @type {string} */ engine, /** @type {string} */ voice) => {
	spokenLog.push({ text: item.text, lang: item.lang, engine, voice });
	handsFreeSpoken?.(item.text);
	if (spokenLog.length > LOG_CAP) spokenLog.splice(0, spokenLog.length - LOG_CAP);
};
const langName = (/** @type {string} */ lang) => LANG_NAMES[lang] ?? 'this language';

/**
 * voice-hf-core: HANDS-FREE is on (handsFree.js sets it, with a listener for each sentence as it starts to play).
 * While it is on, replies are spoken whatever the "Speak replies" switch says (the switch is not changed), and
 * ONLY through a speech server: page audio, which the browser's echo canceller knows. The Browser voice stays silent.
 * @type {((text: string) => void) | null}
 */
let handsFreeSpoken = null;
/** the boot seam's own feed, put back when hands-free ends */
const seamFeed = replySpeech.feed;
/** @param {((text: string) => void) | null} onSpoken */
export function setHandsFreeSpeech(onSpoken) {
	handsFreeSpoken = onSpoken;
	// aiState.replySpeech.feed asks the stored switch before it reaches this module. Hands-free speaks without the
	// switch, so while it is on the seam's feed is this module's (no byte added to a boot for it)
	replySpeech.feed = onSpoken ? (id, fullText, final = false) => feedReply(id, fullText, final) : seamFeed;
}

/** the utterance being spoken: Chrome collects an utterance nobody holds and its `end` never fires @type {any} */
let liveUtterance = null;
/** @type {AudioBufferSourceNode | null} */
let liveSource = null;

/** @type {SpeechEngine} */
const browserEngine = {
	async prepare(item) {
		const cfg = get(ttsConfig);
		const voices = await loadBrowserVoices();
		// a language outside the list is spoken only when the device's own language has a voice for it
		const lang = item.lang === 'other' ? '' : item.lang;
		const voice = lang ? pickVoice(voices, lang, cfg.voices[lang]?.voice) : null;
		if (!voice) {
			ttsHint.set(lang ? 'This device has no ' + langName(lang) + ' voice, so ' + langName(lang) + ' replies stay silent. Add one in the system settings, or choose a speech server.' : 'No voice is set for this reply’s language, so it stays silent.');
			return null;
		}
		return { voice };
	},
	play(item, prepared, signal) {
		const cfg = get(ttsConfig);
		const synth = window.speechSynthesis;
		return new Promise((resolve) => {
			if (signal.aborted) return resolve();
			const u = new window.SpeechSynthesisUtterance(item.text);
			u.voice = prepared.voice;
			u.lang = prepared.voice.lang;
			u.rate = cfg.speed;
			let done = false;
			const end = () => {
				if (done) return;
				done = true;
				clearTimeout(guard);
				if (liveUtterance === u) liveUtterance = null;
				resolve();
			};
			// a browser that never says `end` (it happens after a tab switch) must not hold the queue for ever
			const guard = setTimeout(end, 8000 + item.text.length * 150);
			u.onend = end;
			u.onerror = end;
			signal.addEventListener('abort', end, { once: true });
			liveUtterance = u;
			note(item, 'browser', prepared.voice.voiceURI || prepared.voice.name || '');
			ttsHint.set('');
			try {
				synth.resume?.(); // Chrome can sit paused after an earlier cancel
				synth.speak(u);
			} catch {
				end();
			}
		});
	},
	cancel() {
		liveUtterance = null;
		try {
			if (browserSpeech()) window.speechSynthesis.cancel();
		} catch {}
	}
};

/** @type {SpeechEngine} */
const serverEngine = {
	async prepare(item, signal) {
		const cfg = get(ttsConfig);
		const voice = serverVoiceFor(cfg, item.lang);
		if (!voice) {
			ttsHint.set('No ' + langName(item.lang) + ' voice is set for the speech server, so ' + langName(item.lang) + ' replies stay silent. Set one in Settings > AI > Voice.');
			return null;
		}
		const bytes = await fetchSpeech(item.text, voice, { config: cfg, signal });
		const ctx = ensureAudioContext();
		const buffer = await ctx.decodeAudioData(bytes);
		return { buffer, voice };
	},
	async play(item, prepared, signal) {
		const ctx = ensureAudioContext();
		resumeAudio();
		if (ctx.state !== 'running') {
			// the browser has not been allowed to make sound yet (no press or key in this tab so far)
			await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 600))]);
			if (/** @type {string} */ (ctx.state) !== 'running') {
				ttsHint.set('The browser has not allowed sound in this tab yet: press anywhere in the app once.');
				return;
			}
		}
		if (signal.aborted) return;
		await new Promise((resolve) => {
			const source = ctx.createBufferSource();
			source.buffer = prepared.buffer;
			source.connect(bus('voice'));
			let done = false;
			const end = () => {
				if (done) return;
				done = true;
				clearTimeout(guard);
				try {
					source.onended = null;
					source.stop();
					source.disconnect();
				} catch {}
				if (liveSource === source) liveSource = null;
				resolve(null);
			};
			const guard = setTimeout(end, prepared.buffer.duration * 1000 + 3000);
			source.onended = end;
			signal.addEventListener('abort', end, { once: true });
			liveSource = source;
			note(item, get(ttsConfig).preset, (prepared.voice.model ? prepared.voice.model + ' / ' : '') + prepared.voice.voice);
			ttsHint.set('');
			source.start();
		});
	},
	cancel() {
		const source = liveSource;
		liveSource = null;
		try {
			if (source) {
				source.onended = null;
				source.stop();
				source.disconnect();
			}
		} catch {}
	}
};

/** the engine the setting names, asked per item (the person may switch engines between two sentences) @type {SpeechEngine} */
const liveEngine = {
	prepare: (item, signal) => {
		const server = ttsPresetFor(get(ttsConfig).preset).server;
		return Promise.resolve((server ? serverEngine : browserEngine).prepare(item, signal)).then((p) => (p ? { ...p, server } : p));
	},
	play: (item, prepared, signal) => (prepared.server ? serverEngine : browserEngine).play(item, prepared, signal),
	cancel: () => {
		browserEngine.cancel?.();
		serverEngine.cancel?.();
	},
	onError: (error) => {
		if (error instanceof Error && error.name === 'AbortError') return;
		ttsHint.set('Spoken replies: ' + describeTtsError(error));
	}
};

const queue = createSpeechQueue(liveEngine, (on) => speaking.set(on));
/** the Test button's own sentence, outside the queue @type {AbortController | null} */
let testCtl = null;

/** Cut the sound now and drop everything waiting. */
export function stopSpeaking() {
	testCtl?.abort();
	testCtl = null;
	cutters.clear();
	queue.stop();
}

/** the language one sentence is spoken in; a sentence with no letters keeps the reply's language @param {string} text @param {string} [fallback] */
const langFor = (text, fallback = '') => detectLang(text) || fallback || 'en';

/**
 * Speak a text now (whatever the switch says): cleaned, cut into sentences, queued behind anything being spoken.
 * @param {string} text @param {{lang?: string}} [opts] @returns {number} the sentences queued
 */
export function speak(text, opts = {}) {
	const sentences = splitSentences(speakableText(text), true);
	let lang = opts.lang ?? '';
	for (const sentence of sentences) {
		lang = opts.lang ?? langFor(sentence, lang);
		queue.push({ text: sentence, lang });
	}
	return sentences.length;
}

/** one cutter per reply still streaming, by the reply's id @type {Map<string, {cut: ReturnType<typeof createReplyCutter>, lang: string}>} */
const cutters = new Map();

/** may a reply be spoken now: the switch is on, the engine is set up, the tab is in front */
function mayStart() {
	const cfg = get(ttsConfig);
	if (handsFreeSpoken ? !ttsPresetFor(cfg.preset).server : !get(speakReplies)) return false;
	if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
	if (!ttsReady(cfg)) {
		ttsHint.set('Spoken replies: ' + ttsMissing(cfg) + '. Set it up in Settings > AI > Voice.');
		return false;
	}
	return true;
}

/**
 * A reply as it streams: the FULL text so far, each time it grows, and once more with `final`. Each sentence
 * that became complete is queued. Nothing happens while the switch is off.
 * @param {string} id the reply's own id @param {string} fullText @param {boolean} [final]
 */
export function feedReply(id, fullText, final = false) {
	fullText = String(fullText ?? '');
	if (!id || !mayStart()) {
		if (id) cutters.delete(id);
		return;
	}
	let entry = cutters.get(id);
	if (!entry) {
		if (cutters.size >= 8) cutters.delete(cutters.keys().next().value ?? '');
		entry = { cut: createReplyCutter({ mode: get(ttsConfig).length }), lang: '' };
		cutters.set(id, entry);
	}
	for (const sentence of entry.cut.feed(fullText, final)) {
		entry.lang = langFor(sentence, entry.lang);
		queue.push({ text: sentence, lang: entry.lang });
	}
	if (final) cutters.delete(id);
}

const TEST_LINES = /** @type {Record<string, string>} */ ({ en: 'This is how replies will sound.', ru: 'Так будут звучать ответы.' });

/**
 * The Test button: one short sentence in `lang` through the chosen engine, right now. Resolves when it was
 * spoken; throws with a sentence for the person when it could not be (describeTtsError says a server's own error).
 * @param {string} lang 'en' | 'ru'
 */
export async function speakTest(lang) {
	stopSpeaking();
	const ctl = (testCtl = new AbortController());
	const item = { text: TEST_LINES[lang] ?? TEST_LINES.en, lang };
	const missing = ttsMissing();
	if (missing) throw new Error(missing);
	ttsHint.set('');
	const prepared = await liveEngine.prepare(item, ctl.signal);
	if (!prepared) throw new Error(get(ttsHint) || 'No voice for this language');
	speaking.set(true);
	try {
		await liveEngine.play(item, prepared, ctl.signal);
	} finally {
		if (testCtl === ctl) testCtl = null;
		if (!queue.running) speaking.set(false);
	}
	const hint = get(ttsHint);
	if (hint) throw new Error(hint);
}

// ---------------------------------------------------------------- what stops a reply

// aiState.replySpeech (the boot leaf) calls feedReply / stopSpeaking here once this module has loaded
// the mic: voice typing in the AI window, hold-to-talk in VR. Listening and speaking never overlap
dictation.subscribe((d) => d.state === 'recording' && stopSpeaking());
// (the switch going off is a stop too: aiState.speakReplies.set calls replySpeech.stop)
if (typeof window !== 'undefined') {
	// Esc stops the voice and is left to do whatever else it does
	window.addEventListener('keydown', (e) => e.key === 'Escape' && get(speaking) && stopSpeaking(), true);
	document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && stopSpeaking());
}
