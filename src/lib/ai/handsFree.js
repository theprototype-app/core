import { writable, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';
import { ensureAudioContext, resumeAudio } from '../audioEngine';
import { borrowMicTrack } from '../voiceChat';
import { showToast } from '../../stores/appStore';
import { speaking, speakReplies } from './aiState.js';
import { sttConfig, sttReady, transcribe, describeSttError } from './stt.js';
import { ttsConfig, ttsPresetFor, ttsReady } from './tts.js';
import { dictation } from './sttCapture.js';
import { setHandsFreeSpeech, stopSpeaking, speak } from './ttsPlayback.js';
import { setSpokenAskHost, answerBySpeech } from './askVisible.js';
import workletSource from './handsFree.worklet.js?raw';
import { appleTouchDevice } from '../deviceClass.js';
import { aiReady } from './providers';
import {
	HF,
	HF_NEEDS_CHAT,
	chatTargetMissing,
	createHandsFreeCore,
	rmsDbfs,
	Downsampler,
	pcmToWav
} from './handsFreeCore.js';

// Hands-free (lane voice-hf-core, Step 2 of spoken replies): talk to the assistant without pressing anything. This
// module owns the microphone side: a clone of the microphone into one audio worklet, the frames into the pure
// core (handsFreeCore.js: detector, turns, send gate, the half-duplex gate), utterances to voice typing's
// transcribe(), and the message out through the AI window's own send.
//
// RULES IT KEEPS
// - Half-duplex by default: while the app speaks, the hands-free clone is disabled and its frames are dropped.
//   Voice interruption runs only with the "I am wearing headphones" switch (stored, this device).
// - Page audio only: it starts only with a speech SERVER (the Web Audio path of ttsPlayback, which the browser's
//   echo canceller knows); the Browser voice engine (speechSynthesis) is refused.
// - Its OWN microphone handle: a clone of the voice-chat track when voice chat holds the microphone, else its own
//   capture with echo cancelling asked for by name. `enabled` is only ever set on that clone: voice chat and
//   push-to-talk are untouched, and nothing here is sent to peers.
// - The mode is never stored and never started by an app: only startHandsFree(), from the person's press. Every
//   end releases the microphone in the same tick (the 27-H rule).
// - The thresholds are in handsFreeCore HF: from recordings, retune with the room test (tools/voice-room).
//
// LOADED LAZILY with the assistant (speech.handsFree in assistant.js); nothing here is on a page's boot.

/** @typedef {import('./handsFreeCore.js').HandsFreeState} HandsFreeState */

const KEY = 'aiHandsFree';
/** @returns {{headphones: boolean, seen: boolean}} */
function loadPrefs() {
	try {
		const raw = JSON.parse(safeStorage.getItem(KEY) || '{}');
		return { headphones: raw?.headphones === true, seen: raw?.seen === true };
	} catch {
		return { headphones: false, seen: false };
	}
}
/** @param {Partial<{headphones: boolean, seen: boolean}>} patch */
function savePrefs(patch) {
	const next = { ...loadPrefs(), ...patch };
	safeStorage.setItem(KEY, JSON.stringify(next));
	return next;
}

export const HANDS_FREE_TEXT = {
	firstStart:
		'Hands-free keeps the microphone on. What it hears is sent to your voice typing service and then to the assistant as your message. People near you are heard too.',
	needsStt: 'Hands-free needs voice typing. Set it up in Settings > AI > Voice.',
	needsServer:
		'Hands-free needs a speech server for the voice. Choose OpenAI or your own server in Settings > AI > Voice.',
	/** 197: nowhere to send a spoken message (no provider, the assistant is off, and no agent chosen) */
	needsChat: HF_NEEDS_CHAT,
	/** 197: a heard message the assistant did not take; the reason follows */
	notSent: 'Not sent. ',
	notSentRetry: 'The assistant did not take the message: say it again.',
	ios: 'Hands-free is not available on iPhone and iPad yet.',
	guard: 'Voice interruption turned off: the assistant was hearing itself. It needs headphones.',
	ended: /** @type {Record<string, string>} */ ({
		idle: 'Hands-free turned off: nothing was said for 5 minutes.',
		hidden: 'Hands-free turned off: the tab was hidden.',
		noise: 'Hands-free turned off: too much background noise.',
		unsent: 'Hands-free turned off: your messages could not be sent.',
		mic: 'Hands-free turned off: the microphone was lost.'
	})
};

/**
 * What the buttons and the state line read. `state` is the core's; `ask` = the first-start text is showing;
 * `notice` = why it did not start or why the app turned it off (stays until the next action); `owner` = which
 * window started it and sends its turns: 'window' (the AI window) or 'vr' (the VR AI panel), '' while off.
 * @type {import('svelte/store').Writable<{state: HandsFreeState, ask: boolean, notice: string, headphones: boolean, owner: string}>}
 */
export const handsFree = writable({
	state: 'off',
	ask: false,
	notice: '',
	headphones: loadPrefs().headphones,
	owner: ''
});
/** @param {Partial<{state: HandsFreeState, ask: boolean, notice: string, headphones: boolean, owner: string}>} patch */
const patch = (patch) => handsFree.update((s) => ({ ...s, ...patch }));

/** what the mode holds while it is on @type {{core: ReturnType<typeof createHandsFreeCore>, track: MediaStreamTrack, release: () => void} | null} */
let live = null;
/** counts starts and stops: a late answer (the microphone, a transcript) of an older session is dropped */
let session = 0;
/**
 * the AI window's side of a turn
 * (`target` = where a message would go now: the chosen session agent, or the app's own assistant)
 * @typedef {{send: (text: string) => boolean, canSend?: () => boolean, busy?: () => boolean, target?: () => import('./handsFreeCore.js').ChatTarget}} HandsFreeHost
 */
/** @type {HandsFreeHost | null} */
let host = null;
/** the worklet module is added once per context @type {WeakSet<AudioContext>} */
const workletReady = new WeakSet();
/** tests: a stream to use as the microphone, in place of the device @type {(() => MediaStream | Promise<MediaStream>) | null} */
let micSource = null;
/** the last few things that happened (the e2e suite reads it when a turn misbehaves) @type {string[]} */
const traceLog = [];
/** @param {string} what @param {any} [detail] */
function trace(what, detail) {
	traceLog.push(
		Math.round(live?.core.now ?? 0) + ' ' + what + (detail === undefined ? '' : ' ' + detail)
	);
	if (traceLog.length > 60) traceLog.shift();
}

/** 197: why a spoken message has nowhere to go ('' = it has) @param {Pick<HandsFreeHost, 'target'> | null} [h] */
function targetMissing(h = host) {
	return chatTargetMissing(h?.target ? h.target() : { agent: null, aiReady: aiReady() });
}

/**
 * Why hands-free cannot start now ('' = it can): voice typing, a speech server, and (197) someone to talk to.
 * Without a chat target every turn would be heard, transcribed and then not sent.
 * @param {Pick<HandsFreeHost, 'target'> | null} [h] the AI window's side (the live one when left out)
 */
export function handsFreeMissing(h = host) {
	if (appleTouchDevice()) return HANDS_FREE_TEXT.ios; // voice-hf-vr-phones: not offered there until the room test hears the reply
	if (!sttReady(get(sttConfig))) return HANDS_FREE_TEXT.needsStt;
	const cfg = get(ttsConfig);
	if (!ttsPresetFor(cfg.preset).server || !ttsReady(cfg)) return HANDS_FREE_TEXT.needsServer;
	return targetMissing(h);
}

/** the line (and toast) for a heard message that was not sent: "Not sent. <why>" */
function notSentNotice() {
	return HANDS_FREE_TEXT.notSent + (targetMissing() || HANDS_FREE_TEXT.notSentRetry);
}

/** @returns {Promise<MediaStreamTrack>} */
async function openMic() {
	if (micSource) {
		const track = (await micSource()).getAudioTracks()[0];
		if (!track) throw new Error('Microphone unavailable');
		return track.clone();
	}
	// voice chat holds the microphone: a clone of its (already processed) track, never the track itself
	const borrowed = borrowMicTrack();
	if (borrowed) return borrowed;
	if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot record audio');
	const stream = await navigator.mediaDevices.getUserMedia({
		audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
	});
	return stream.getAudioTracks()[0];
}

/**
 * Start hands-free. Only ever called from the person's press on the Hands-free button (and its Start).
 * `host` is the AI window's own send path: a spoken turn is the same message typing would send.
 * Resolves true when it is listening; false with `notice` set when it could not start, or with `ask` set when
 * the first-start text must be agreed to first (call again with `agreed`).
 * `owner`: 'window' (default) or 'vr' (the VR AI panel, lane voice-hf-vr-phones): the other window's
 * out-of-sight rules leave a session it did not start alone.
 * @param {HandsFreeHost & {agreed?: boolean, owner?: string}} opts
 */
export async function startHandsFree(opts) {
	if (live) return true;
	const missing = handsFreeMissing(opts);
	if (missing) {
		patch({ ask: false, notice: missing });
		return false;
	}
	if (!loadPrefs().seen && opts.agreed !== true) {
		patch({ ask: true, notice: '', owner: opts.owner ?? 'window' });
		return false;
	}
	savePrefs({ seen: true });
	patch({ ask: false, notice: '', owner: opts.owner ?? 'window' });
	const mine = ++session;
	/** @type {MediaStreamTrack | null} */
	let track = null;
	try {
		if (typeof AudioWorkletNode === 'undefined')
			throw new Error('This browser cannot record audio');
		const ctx = ensureAudioContext();
		if (!ctx.audioWorklet) throw new Error('This browser cannot record audio');
		resumeAudio();
		track = await openMic();
		if (!workletReady.has(ctx)) {
			// The worklet's SOURCE rides this chunk (?raw) and is loaded from a Blob URL. Not `new URL(..., import.meta.url)`:
			// the build inlines a file this small as a data: URL, and the app's Content-Security-Policy allows blob: scripts
			// but not data: ones (csp.config.js), so in a real build the module would be refused. Also +0 build files.
			const url = URL.createObjectURL(new Blob([workletSource], { type: 'text/javascript' }));
			try {
				await ctx.audioWorklet.addModule(url);
			} finally {
				URL.revokeObjectURL(url);
			}
			workletReady.add(ctx);
		}
		if (mine !== session) throw new Error('cancelled');
		begin(ctx, track, opts);
		return true;
	} catch (error) {
		try {
			track?.stop();
		} catch {}
		if (mine !== session) return false;
		const denied =
			error instanceof Error && /NotAllowed|Permission/i.test(error.name + error.message);
		patch({
			state: 'off',
			owner: '',
			notice:
				'Hands-free: ' +
				(denied
					? 'Microphone permission denied'
					: error instanceof Error && error.message
						? error.message
						: 'Microphone unavailable')
		});
		return false;
	}
}

/** @param {AudioContext} ctx @param {MediaStreamTrack} track @param {HandsFreeHost} hostFns */
function begin(ctx, track, hostFns) {
	const mine = session;
	host = {
		send: hostFns.send,
		canSend: hostFns.canSend,
		busy: hostFns.busy,
		target: hostFns.target
	};
	const source = ctx.createMediaStreamSource(new MediaStream([track]));
	const node = new AudioWorkletNode(ctx, 'tp-hands-free', {
		numberOfInputs: 1,
		numberOfOutputs: 1,
		outputChannelCount: [1],
		channelCount: 1,
		channelCountMode: 'explicit'
	});
	// a node the destination does not pull is not processed: a silent gain keeps it in the graph (the tap writes no output)
	const mute = ctx.createGain();
	mute.gain.value = 0;
	source.connect(node);
	node.connect(mute).connect(ctx.destination);
	/** @type {Downsampler | null} */
	let down = null;

	const core = createHandsFreeCore(
		{
			state: (state) => {
				trace('state', state);
				if (mine === session) patch({ state });
			},
			mic: (enabled) => {
				track.enabled = enabled;
			},
			transcribe: (id, pcm, voiceMs) => {
				trace('transcribe', id + ' ' + voiceMs + 'ms');
				// the utterance began at least this long ago (voice + the kept silence, rounded up): a question that went up after that is not answered by it
				const heardFrom = Date.now() - voiceMs - 2000;
				transcribe(new Blob([pcmToWav(pcm)], { type: 'audio/wav' })).then(
					(text) =>
						mine === session &&
						(trace('text', id + ' ' + JSON.stringify(text)),
						// ask-visible: a whole-utterance yes / no for the one open AI question answers it, and is not a message
						core.transcribed(id, answerBySpeech(text, heardFrom) ? '' : text)),
					(error) => mine === session && stopHandsFree('Hands-free: ' + describeSttError(error))
				);
			},
			send: (text) => {
				trace('send', JSON.stringify(text));
				let ok = false;
				try {
					ok = host?.send(text) === true;
				} catch {}
				// the host says when a reply is being worked on; when it never does, do not sit in Thinking for ever
				if (ok) setTimeout(() => mine === session && core.busy(host?.busy?.() === true), 2000);
				// a message went out: an older "Not sent" line is no longer true
				if (ok && get(handsFree).notice.startsWith(HANDS_FREE_TEXT.notSent)) patch({ notice: '' });
				return ok;
			},
			notSent: () => {
				if (mine !== session) return;
				const notice = notSentNotice();
				patch({ notice });
				showToast(notice);
			},
			canSend: () => host?.canSend?.() !== false,
			stopSpeech: () => stopSpeaking(),
			end: (reason) => {
				if (mine !== session) return;
				// the reason is read before the stop forgets the host
				const why = reason === 'unsent' ? targetMissing() : '';
				stopHandsFree(HANDS_FREE_TEXT.ended[reason] + (why ? ' ' + why : ''), true);
			},
			headphonesOff: () => {
				savePrefs({ headphones: false });
				patch({ headphones: false, notice: HANDS_FREE_TEXT.guard });
				showToast(HANDS_FREE_TEXT.guard);
			},
			outputLatency: () => /** @type {any} */ (ctx).outputLatency,
			trace
		},
		{ headphones: loadPrefs().headphones }
	);

	node.port.onmessage = (e) => {
		const d = e.data;
		if (!d?.samples || mine !== session) return;
		down ??= new Downsampler(d.rate);
		core.frame(rmsDbfs(d.samples), down.process(d.samples));
	};
	const onEnded = () => mine === session && stopHandsFree(HANDS_FREE_TEXT.ended.mic, true);
	track.addEventListener('ended', onEnded);
	const unsubs = [
		speaking.subscribe((on) => core.speaking(on)),
		// hold-to-talk and voice typing take the microphone while they record or transcribe: they win, hands-free resumes after
		dictation.subscribe((d) => core.hold(d.state !== 'idle')),
		// the person switched to the Browser voice (or took voice typing away) while it was on
		ttsConfig.subscribe(() =>
			queueMicrotask(
				() => mine === session && live && handsFreeMissing() && stopHandsFree(handsFreeMissing())
			)
		),
		sttConfig.subscribe(() =>
			queueMicrotask(
				() => mine === session && live && handsFreeMissing() && stopHandsFree(handsFreeMissing())
			)
		)
	];
	live = {
		core,
		track,
		release() {
			for (const un of unsubs) un();
			track.removeEventListener('ended', onEnded);
			node.port.onmessage = null;
			try {
				source.disconnect();
				node.disconnect();
				mute.disconnect();
			} catch {}
			try {
				track.stop();
			} catch {}
		}
	};
	setHandsFreeSpeech((text) => core.spoken(text));
	setSpokenAskHost({ speak: (text) => speak(text) });
	core.start();
	if (get(speaking)) core.speaking(true);
}

/**
 * End hands-free and release the microphone now. `notice` says why when the app did it (kept on the store);
 * `toast` shows it as a toast too.
 * @param {string} [notice] @param {boolean} [toast]
 */
export function stopHandsFree(notice = '', toast = false) {
	session++;
	const was = live;
	live = null;
	host = null;
	if (was) {
		setHandsFreeSpeech(null);
		setSpokenAskHost(null);
		was.core.stop();
		was.release();
		if (!get(speakReplies)) stopSpeaking(); // a reply spoken only because hands-free was on does not go on without it
		trace('stop', notice);
	}
	patch({ state: 'off', ask: false, owner: '', notice: was || notice ? notice : get(handsFree).notice });
	if (was && notice && toast) showToast(notice);
}

/** the "I am wearing headphones" switch (stored, this device): on = talking interrupts the assistant @param {boolean} on */
export function setHeadphones(on) {
	on = on === true;
	savePrefs({ headphones: on });
	patch({ headphones: on, notice: '' });
	live?.core.setHeadphones(on);
}

/** a press that stops the voice (the Speaking line, Stop, the mic button, the VR talk binding): listen at once. False = nothing was speaking */
export function stopPress() {
	return live?.core.stopPress() ?? false;
}

/** the AI window says whether a reply is being worked on (the model runs, the agent's request is open) @param {boolean} on */
export function setBusy(on) {
	live?.core.busy(on === true);
}

/** forget the first-start answer and the switch (Settings > Reset) */
export function resetHandsFree() {
	stopHandsFree();
	safeStorage.removeItem(KEY);
	patch({ headphones: false, notice: '' });
}

if (typeof window !== 'undefined') {
	// Esc stops the voice in ttsPlayback (registered before this one); here the same press also skips the tail wait
	window.addEventListener('keydown', (e) => e.key === 'Escape' && stopPress(), true);
	document.addEventListener(
		'visibilitychange',
		() =>
			document.visibilityState === 'hidden' &&
			live &&
			stopHandsFree(HANDS_FREE_TEXT.ended.hidden, true)
	);
	window.addEventListener('pagehide', () => stopHandsFree());
}

/** tests and the room-test tool only */
export const handsFreeTest = {
	HF,
	trace: traceLog,
	/** use this stream as the microphone (null = the device again) @param {(() => MediaStream | Promise<MediaStream>) | null} fn */
	setMicSource(fn) {
		micSource = fn;
	},
	/** the live session's track and core (null while off) */
	live: () => live
};
