// 95 SM1 — THE MOMENT BUFFER: while you play, the last 10 s of the GAME VIEW, kept so a moment can
// be shared after it happened (Share a moment, SM2).
//
// What it records: the 3D view's drawing buffer and nothing else — no editor UI, no HUD DOM, no
// chat, and never anybody's voice or microphone. 102b-sound: and the SCENE'S OWN SOUND (its music and
// sound effects, never voices or a mic: recording/sceneAudio.js taps the non-voice buses only), kept as
// a PCM ring beside the frames on the same clock, from the first sound the scene makes. It records only in
// Play, never in VR, never on a device short of memory, never when this device's setting is off, and
// for a published game's player only when the game's author allows it (SM3). Leaving Play forgets
// everything. Nothing is sent anywhere: the frames live in this tab until the person makes a file.
//
// How a frame is kept: the recorder's capture stage (RecordingDriver → recorder.js) calls the tap
// right after a render, while the drawing buffer still holds the frame. At most MOMENT_FPS times a
// second the tap asks `createImageBitmap` for a SCALED copy (a GPU-side snapshot; the call returns at
// once) and posts it to a worker that writes a JPEG; the ring keeps the blobs. Main-thread cost per
// frame is metered (SM3: ≤ 1 ms on desktop) and a device that runs over its guard turns the buffer
// off for the visit. A browser without OffscreenCanvas falls back to a 2D canvas + toBlob.
//
// Loaded LAZILY on the first Play (MomentHost.svelte), so none of it is in the boot graph.
import { get } from 'svelte/store';
import { frameCanvas, frameCount, frameRenderer } from '../render/view.js'; // 100 C1: the Cinematic view's canvas when it draws
import { wayWatch, CANNOT_FILM } from '../render/filmCheck.js';
import { filmReaderFor } from '../render/gpuFilm.js';
import { globalRenderer, isLocked, isVRMode } from '../../stores/sceneStore';
import { embedMode } from '../playMode';
import { scenePlay } from '../scenePhysics';
import { isPhoneDevice } from '../qualityGovernor';
import { onInput } from '../inputRuntime';
import { setMomentTap } from '../recording/recordingStores.js'; // boot-diet-191: the leaf, not the recorder
import { registerDebugHook } from '../debugHookRegistry.js';
import { showToast } from '../../stores/appStore';
import { momentBlockerText } from './momentText.js';
import { momentRecording, momentStatus, momentOpen, openMoment, momentQuality, setMomentTakeHandler, MOMENT_KEY, MOMENT_PAD_BUTTON } from './momentStores.js';
import {
	createMomentRing,
	createCostMeter,
	momentBlocker,
	momentFrameSize,
	isLowMemory,
	canTakeMoment,
	momentCapturePlan,
	takeLimits,
	takeFull,
	MOMENT_SECONDS,
	MOMENT_PHONE_GUARD_MS,
	MOMENT_DESKTOP_GUARD_MS,
	FRAME_COST_WINDOW
} from './momentCore.js';

/** captures being encoded at most (a slow encoder skips captures rather than queueing them) */
const MAX_IN_FLIGHT = 4;

/** 102b-sound: the sound ring (sceneAudio.js, loaded once the scene makes a sound) @type {any} */
let audioRing = null;
let audioLoading = false;

/** how many seconds the sound ring was made for (a take's is its limit, the last-seconds buffer's 10 s) */
let audioSeconds = 0;

/** keep the sound ring in step with the frame ring: listening while armed, kept while frozen */
function syncAudio() {
	if (armed) {
		const want = taking ? limits.seconds + 1 : MOMENT_SECONDS;
		if (audioRing && audioSeconds !== want) {
			// the other kind of capture began (its frames started from nothing too): a ring of the right length
			audioRing.stop();
			audioRing = null;
		}
		if (audioRing) {
			if (!audioRing.listening()) void audioRing.start();
		} else if (!audioLoading) {
			audioLoading = true;
			import('../recording/sceneAudio.js')
				.then((m) => {
					// nothing to tap until the scene has made a sound: try again on the next tick
					if (!m.sceneAudioContext()) return;
					audioSeconds = taking ? limits.seconds + 1 : MOMENT_SECONDS;
					audioRing = m.createSceneAudioRing({ seconds: audioSeconds });
					if (armed) void audioRing.start();
				})
				.catch(() => {})
				.finally(() => (audioLoading = false));
		}
	} else audioRing?.stop();
}

const phone = isPhoneDevice();
/** what is captured: the quality preset's side, rate and JPEG quality (read when a capture begins) */
let plan = momentCapturePlan(get(momentQuality), phone);
/** the preset changed while frames of the old one were out with the preview: they are not put back */
let planStale = false;
/** the LAST-SECONDS ring of the current plan */
const rollRing = () => /** @type {ReturnType<typeof createMomentRing<Blob>>} */ (createMomentRing({ seconds: MOMENT_SECONDS, fps: plan.fps, maxBytes: plan.rollBytes }));
let ring = rollRing();

// ---- moment-capture-controls: a TAKE (Start ... Stop) ---------------------------------------------
/** a take runs: the ring keeps EVERYTHING since Start (takeFull stops it, nothing is evicted) */
let taking = false;
/** when Start was pressed, seconds on the tap's clock */
let takeStart = 0;
/** a phone or a device short of memory gets the short limits */
let limits = takeLimits(phone || (typeof navigator !== 'undefined' && isLowMemory(navigator)));
/** the frames in the ring are a finished take waiting for the preview */
let heldTake = false;
/** why the last take ended ('' = the person pressed Stop) and how long it ran */
let takeEnd = { why: '', seconds: 0 };
let stopping = false;
/** every rendered frame's main-thread cost (0-ish on frames that capture nothing) */
const meter = createCostMeter(FRAME_COST_WINDOW);
/** the cost of the frames that DID capture */
const captureMeter = createCostMeter(FRAME_COST_WINDOW);

let started = false;
/** the tap is armed (eligible and not frozen) */
let armed = false;
/** the frame-cost guard tripped: off for this visit */
let slow = false;
let lastRenderFrame = -1;
let inFlight = 0;
let nextId = 1;
/** @type {Worker | null} */
let worker = null;
/** @type {Map<number, number>} capture id -> its time */
const pendingTimes = new Map();
/** @type {'worker' | 'canvas' | 'none'} */
let path = 'none';
/** 2D fallback canvas @type {HTMLCanvasElement | null} */
let small = null;
/** @type {{w: number, h: number}} */
let size = { w: 0, h: 0 };
/** how many captures failed (the e2e and the debug read) */
let failures = 0;
/** frames dropped because the encoder was busy */
let skipped = 0;
let lastError = '';

function capturePath() {
	if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function' && 'convertToBlob' in OffscreenCanvas.prototype && typeof Worker === 'function') return 'worker';
	if (typeof document !== 'undefined' && typeof HTMLCanvasElement !== 'undefined' && 'toBlob' in HTMLCanvasElement.prototype) return 'canvas';
	return 'none';
}

/** the facts momentBlocker reads */
function facts() {
	return {
		playing: get(isLocked) === true,
		vr: !!get(isVRMode),
		player: !!get(embedMode),
		sceneAllows: get(scenePlay)?.moments === true,
		setting: !!get(momentRecording),
		lowMemory: typeof navigator !== 'undefined' && isLowMemory(navigator),
		slow,
		capture: path !== 'none',
		taking
	};
}

/** why the buffer may not run now ('' = it may) */
const blocker = () => momentBlocker(facts());

function ensureWorker() {
	if (worker || path !== 'worker') return;
	try {
		worker = new Worker(new URL('./momentEncode.worker.js', import.meta.url), { type: 'module' });
		worker.onmessage = (e) => {
			const { id, blob, error } = e.data || {};
			const t = pendingTimes.get(id);
			pendingTimes.delete(id);
			inFlight = Math.max(0, inFlight - 1);
			if (error || !blob || t === undefined) {
				failures++;
				lastError = String(error || 'no frame');
				return;
			}
			// a frame that finished after the buffer stood down is dropped, not kept
			if (armed) ring.push({ t, bytes: blob.size, data: blob });
		};
		worker.onerror = () => {
			// the worker could not start (a CSP, an old engine): fall back to the 2D canvas
			worker?.terminate();
			worker = null;
			path = 'canvas';
			inFlight = 0;
			pendingTimes.clear();
		};
	} catch {
		path = 'canvas';
	}
}

/** the capture stage tap: right after a render, before the drawing buffer is cleared */
function tap() {
	if (!armed) return;
	const t0 = performance.now();
	const renderer = /** @type {any} */ (get(globalRenderer));
	const dom = frameCanvas(renderer);
	if (!dom) return;
	const frameNo = frameCount(renderer);
	if (frameNo === lastRenderFrame) return; // nothing new was drawn
	lastRenderFrame = frameNo;
	let captured = false;
	const t = t0 / 1000;
	if (ring.due(t)) {
		if (inFlight >= MAX_IN_FLIGHT) skipped++;
		else {
			captured = true;
			capture(dom, t, frameRenderer(renderer));
		}
	}
	// a look at the canvas (filmCheck.js) is no running cost of a picture: it never counts in the guard
	const cost = Math.max(0, performance.now() - t0 - lookMs);
	lookMs = 0;
	meter.add(cost);
	if (captured) captureMeter.add(cost);
	if (taking) {
		const full = takeFull(t - takeStart, ring.bytes(), limits);
		if (full) stopTake(full);
	} else guard(); // the person asked for a take: the idle-cost guard is about the always-on buffer
}

/** the gpu way's reader and the renderer it reads @type {{reader?: ReturnType<typeof filmReaderFor>, readerOf?: any}} */
const gpu = {};
/** which way the view's canvas can be filmed (filmCheck.js): looked at when the buffer starts on a canvas.
 * In the background of Play the look is the quick one: the game is never stopped for it */
const watch = wayWatch({ quick: true, reader: (renderer) => filmReaderFor(gpu, renderer) });
/** what the look of this picture took, ms (kept out of the cost meter) */
let lookMs = 0;
/** the renderer whose gpu reading failed while it was not known to be needed: the fast copy there @type {any} */
let gpuOff = null;
/** times of pictures that could not be read in any way (the preview judges the KEPT pictures by them) */
/** @type {number[]} */
const lost = [];

/** @param {number} t */
function lose(t) {
	lost.push(t);
	if (lost.length > 4096) lost.shift();
}

/** @param {HTMLCanvasElement} dom @param {number} t @param {any} renderer */
function capture(dom, t, renderer) {
	const want = momentFrameSize(dom.width, dom.height, plan.side);
	if (want.w !== size.w || want.h !== size.h) {
		size = want;
		ring.clear(); // a resize mid-take: frames of two sizes cannot share one file
	}
	const { w: sw, h: sh } = size;
	const way = watch.at(dom, renderer, t * 1000);
	lookMs = watch.looked();
	if (lookMs > 0) {
		debug.looks++;
		debug.lookMs += lookMs;
		debug.lookWorst = Math.max(debug.lookWorst, lookMs);
	}
	if (way === 'pending') return void skipped++; // a look is being answered: a picture or two
	if (way === 'none') return lose(t);
	// only a canvas known to copy right is copied the fast way; while nothing can be told (one colour
	// both ways, e.g. a long black start) the gpu way is taken where there is one: right in every browser
	if (way === 'fast' || (way !== 'slow' && gpuOff === renderer)) return encode(dom, t, sw, sh);
	const sure = way === 'slow';
	const fallBack = () => (sure ? lose(t) : void (gpuOff = renderer));
	try {
		const reader = filmReaderFor(gpu, renderer);
		if (!reader) return sure ? lose(t) : (fallBack(), encode(dom, t, sw, sh));
		const failed = reader.stats().failed;
		const read = reader.read({ sx: 0, sy: 0, sw: dom.width, sh: dom.height }, sw, sh);
		if (!read) {
			if (reader.stats().failed === failed) return void skipped++; // a full ring only skips
			return sure ? lose(t) : (fallBack(), encode(dom, t, sw, sh));
		}
		read.then(
			(px) => void (size.w === sw && size.h === sh && encode(new ImageData(px, sw, sh), t, sw, sh)),
			fallBack
		);
	} catch {
		lose(t);
	}
}

/**
 * One picture into the ring, packed off the frame.
 * @param {HTMLCanvasElement | ImageData} src the view's canvas (copied now) or a picture already read
 * @param {number} t @param {number} sw @param {number} sh
 */
function encode(src, t, sw, sh) {
	try {
		if (path === 'worker') {
			ensureWorker();
			if (path === 'worker' && worker) {
				const id = nextId++;
				const w = worker;
				inFlight++;
				pendingTimes.set(id, t);
				createImageBitmap(src, { resizeWidth: sw, resizeHeight: sh, resizeQuality: 'low' }).then(
					(bitmap) => {
						if (worker !== w) {
							bitmap.close();
							inFlight = Math.max(0, inFlight - 1);
							pendingTimes.delete(id);
							return;
						}
						w.postMessage({ id, bitmap, w: sw, h: sh, quality: plan.jpeg }, [bitmap]);
					},
					(e) => {
						inFlight = Math.max(0, inFlight - 1);
						pendingTimes.delete(id);
						failures++;
						lastError = String(e?.message || e);
					}
				);
				return;
			}
		}
		// the 2D fallback: copy (scaled) now, encode asynchronously
		if (!small) small = document.createElement('canvas');
		if (small.width !== sw || small.height !== sh) {
			small.width = sw;
			small.height = sh;
		}
		const ctx = small.getContext('2d', { alpha: false });
		if (!ctx) throw new Error('no 2D context');
		if (src instanceof ImageData) ctx.putImageData(src, 0, 0);
		else ctx.drawImage(src, 0, 0, sw, sh);
		inFlight++;
		small.toBlob(
			(blob) => {
				inFlight = Math.max(0, inFlight - 1);
				if (!blob) {
					failures++;
					return;
				}
				if (armed) ring.push({ t, bytes: blob.size, data: blob });
			},
			'image/jpeg',
			plan.jpeg
		);
	} catch (e) {
		failures++;
		lastError = String(/** @type {any} */ (e)?.message || e);
	}
}

/** SM3: the frame-cost guard — a device whose mean cost runs over its line stops recording */
function guard() {
	if (meter.samples() < FRAME_COST_WINDOW) return;
	const line = phone ? MOMENT_PHONE_GUARD_MS : MOMENT_DESKTOP_GUARD_MS;
	if (meter.mean() > line) {
		slow = true;
		console.info(`[moment] the last-10-s buffer turned off: ${meter.mean().toFixed(2)} ms a frame (over ${line} ms)`);
		update();
	}
}

/** a ring for what begins now: the current preset's plan */
function resetRing() {
	ring.clear();
	lost.length = 0;
	plan = momentCapturePlan(get(momentQuality), phone);
	planStale = false;
	ring = rollRing();
}

/**
 * START a take: from now until Stop (or a limit) every captured frame is kept. The last-seconds frames
 * are dropped first — a take is what happens after the press. False when it may not start.
 */
function startTake() {
	if (taking || heldTake || get(momentOpen) || !canTakeMoment(facts())) return false;
	ring.clear();
	audioRing?.clear();
	plan = momentCapturePlan(get(momentQuality), phone);
	planStale = false;
	// the ring's own window and byte cap never bite: takeFull stops the take at its limits instead
	ring = createMomentRing({ seconds: limits.seconds + 5, fps: plan.fps, maxBytes: Infinity });
	taking = true;
	takeStart = performance.now() / 1000;
	takeEnd = { why: '', seconds: 0 };
	update();
	return true;
}

/**
 * STOP the take and open its preview ('' = the person's Stop, 'time' | 'size' = a limit, 'ended' = Play
 * ended or the view went to a headset). A take with no frame in it just ends.
 * @param {string} [why]
 */
function stopTake(why = '') {
	if (!taking || stopping) return false;
	stopping = true;
	takeEnd = { why, seconds: Math.max(0, performance.now() / 1000 - takeStart) };
	if (ring.count() > 0) {
		heldTake = true;
		momentOpen.set(true); // freezes the buffer: the frames wait for the preview
	}
	taking = false;
	stopping = false;
	if (!heldTake) resetRing();
	update();
	return true;
}

/** Start when idle, Stop when a take runs (the Play bar's button, Shift+F8) */
const toggleTake = () => (taking ? stopTake('') : startTake());

/** arm or disarm the tap from the current facts */
function update() {
	if (stopping) return;
	const reason = blocker();
	// Play ended (or the headset took the view) under a running take: it stops and is kept for the preview
	if (taking && reason !== '') return void stopTake('ended');
	const frozen = get(momentOpen);
	const want = reason === '' && !frozen;
	if (want && !armed) {
		armed = true;
		lastRenderFrame = -1;
		meter.reset();
		setMomentTap(tap);
	} else if (!want && armed) {
		armed = false;
		setMomentTap(null);
		// standing down for any reason but the preview (which took the frames) forgets them
		if (!frozen) {
			ring.clear();
			audioRing?.clear();
		}
	}
	syncAudio();
	if (reason !== '' && !frozen) {
		ring.clear();
		audioRing?.clear();
		// out of Play: the encoder goes too (a new one starts with the next Play)
		if (reason === 'idle' && worker) {
			worker.terminate();
			worker = null;
			inFlight = 0;
			pendingTimes.clear();
		}
	}
	publish(reason);
}

/** @param {string} [reason] */
function publish(reason = blocker()) {
	const on = armed && !taking;
	const seconds = taking ? 0 : Math.round(Math.min(MOMENT_SECONDS, ring.span() + (ring.count() ? 1 / plan.fps : 0)) * 10) / 10;
	const canTake = !heldTake && !get(momentOpen) && canTakeMoment(facts());
	const takeSeconds = taking ? Math.floor(performance.now() / 1000 - takeStart) : 0;
	const now = get(momentStatus);
	if (now.on !== on || now.reason !== reason || now.seconds !== seconds || !now.loaded || now.canTake !== canTake || now.taking !== taking || now.takeSeconds !== takeSeconds || now.takeMax !== limits.seconds)
		momentStatus.set({ on, reason, seconds, loaded: true, canTake, taking, takeSeconds, takeMax: limits.seconds });
}

/** F8 in Play (the editor's shortcut table stands down in Play, so the key is heard here) */
function onKey(/** @type {KeyboardEvent} */ e) {
	if (e.code !== MOMENT_KEY || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
	if (get(isLocked) !== true || get(momentOpen)) return;
	// Shift+F8 = Start / Stop a take; F8 = the last seconds
	if (e.shiftKey ? toggleTake() : openLast()) {
		e.preventDefault();
		e.stopPropagation();
	}
}

/** the last seconds, asked for by the key or the pad: the preview, or the words when the buffer switched
 * itself off on this device (never nothing) @returns {boolean} was the press answered */
function openLast() {
	if (openMoment()) return true;
	if (!slow || taking) return false;
	showToast(momentBlockerText('slow') + ' The record button still starts and stops a clip.', undefined, { play: true });
	debug.saidSlow++;
	return true;
}
/** suite facts */
const debug = { saidSlow: 0, looks: 0, lookMs: 0, lookWorst: 0 };

/** Start following Play (idempotent). */
export function startMomentBuffer() {
	if (started || typeof window === 'undefined') return;
	started = true;
	path = capturePath();
	for (const s of [isLocked, isVRMode, embedMode, scenePlay, momentRecording, momentOpen]) s.subscribe(() => update());
	let firstQuality = true;
	momentQuality.subscribe(() => {
		if (firstQuality) return void (firstQuality = false);
		// a new preset: what is kept was captured at the old one. A running take keeps its own; frames out
		// with the preview are not put back (returnMoment)
		if (taking || heldTake) return;
		if (get(momentOpen)) planStale = true;
		else resetRing();
	});
	setMomentTakeHandler(toggleTake);
	window.addEventListener('keydown', onKey, true);
	onInput((kind, code) => {
		if (kind === 'down' && code === MOMENT_PAD_BUTTON && get(isLocked) === true && !get(momentOpen)) openLast();
	});
	// age the window in a quiet stretch and keep the status line current
	setInterval(() => {
		if (taking) {
			// a view that stopped drawing still reaches the time limit
			const full = takeFull(performance.now() / 1000 - takeStart, ring.bytes(), limits);
			if (full) stopTake(full);
		} else if (armed) ring.age(performance.now() / 1000);
		syncAudio();
		publish();
	}, 500);
	registerDebugHook('momentBuffer', momentDebugApi);
}

/**
 * SM2: hand the kept frames to the preview (the buffer is frozen while it is open, so the moment
 * does not roll away under the trim). Oldest first; `t` in seconds. 102b-sound: `audio` = the scene's
 * sound from the first frame to just past the last (planar PCM, t = 0 at `frames[0].t`), null when the
 * scene made no sound in that span.
 * moment-capture-controls: `take` = these are a Start / Stop take (not the last seconds): `why` it ended,
 * `maxSeconds` its limit; a take is NOT given back on close (returnMoment drops it).
 * `cannot` = the words when this browser could not film the view (then no frames).
 * @returns {{cannot: string, frames: {t: number, bytes: number, data: Blob}[], size: {w: number, h: number}, fps: number,
 *   audio: {sampleRate: number, channels: Float32Array[]} | null, take: boolean, why: string, seconds: number, maxSeconds: number}}
 */
export function takeMoment() {
	const kept = ring.take();
	const fps = plan.fps;
	// the KEPT pictures are judged: as many lost as read (or none read) = no clip, the words instead
	const from = heldTake ? takeStart : performance.now() / 1000 - MOMENT_SECONDS;
	const gone = lost.filter((t) => t >= from).length;
	const cannot = gone > 0 && gone >= kept.length ? CANNOT_FILM : '';
	const frames = cannot ? [] : kept;
	const out = { cannot, frames, size: { ...size }, fps, audio: momentAudio(frames, fps), take: heldTake, why: heldTake ? takeEnd.why : '', seconds: heldTake ? takeEnd.seconds : 0, maxSeconds: heldTake ? limits.seconds : MOMENT_SECONDS };
	if (heldTake) {
		heldTake = false;
		resetRing(); // the last-seconds buffer starts again when the preview closes
	}
	return out;
}

/** the sound under a run of frames, or null @param {{t: number}[]} frames @param {number} fps */
function momentAudio(frames, fps) {
	if (!audioRing || !frames.length) return null;
	const t0 = frames[0].t;
	const t1 = frames[frames.length - 1].t + 1 / fps;
	if (!audioRing.covers(t0, t1)) return null;
	const s = audioRing.slice(t0, t1);
	// Play makes the audio context even in a scene that plays nothing: a moment of silence gets no track,
	// so a silent scene's file is the picture-only file it always was
	return s.filled && audibleSound(s.channels) ? { sampleRate: s.sampleRate, channels: s.channels } : null;
}

/** below about -80 dBFS everywhere = silence @param {Float32Array[]} channels */
function audibleSound(channels) {
	for (const ch of channels) for (let i = 0; i < ch.length; i++) if (ch[i] > 1e-4 || ch[i] < -1e-4) return true;
	return false;
}

/**
 * The preview closed without using up the moment: give the frames back, so pressing again a moment
 * later still reaches back 10 s. Only while the buffer is still allowed to hold them.
 * @param {{t: number, bytes: number, data: Blob}[]} frames @param {boolean} [take] a Start / Stop take: never put back
 */
export function returnMoment(frames, take = false) {
	if (take || planStale) {
		if (planStale) resetRing();
		return publish();
	}
	if (blocker() !== '' || !frames?.length) return;
	const kept = ring.take();
	for (const f of frames) ring.push(f);
	for (const f of kept) ring.push(f);
	ring.age(performance.now() / 1000);
	publish();
}

/** the debug hook (e2e + the SM3 measurements) */
export const momentDebugApi = {
	state: () => ({
		armed,
		reason: blocker(),
		taking,
		heldTake,
		canTake: canTakeMoment(facts()),
		takeSeconds: taking ? performance.now() / 1000 - takeStart : takeEnd.seconds,
		takeEnd: { ...takeEnd },
		limits: { ...limits },
		plan: { ...plan },
		tap: armed,
		worker: !!worker,
		path,
		slow,
		phone,
		frames: ring.count(),
		bytes: ring.bytes(),
		span: ring.span(),
		size: { ...size },
		inFlight,
		failures,
		skipped,
		lastError,
		cost: { mean: meter.mean(), p95: meter.p95(), max: meter.max(), samples: meter.samples() },
		captureCost: { mean: captureMeter.mean(), p95: captureMeter.p95(), max: captureMeter.max(), samples: captureMeter.samples() },
		audio: audioRing ? audioRing.debug() : null,
		// the looks at the canvas (kept out of `cost`) and how often the key was answered with the words
		looks: { n: debug.looks, ms: debug.lookMs, worst: debug.lookWorst },
		saidSlow: debug.saidSlow
	}),
	/** force a capture path for a measurement ('worker' | 'canvas') @param {'worker'|'canvas'} p */
	setPath(p) {
		path = p;
		ring.clear();
		meter.reset();
		captureMeter.reset();
	},
	/** trip the guard as a slow device would (a suite) */
	tripGuard() {
		slow = true;
		update();
	},
	/** clear the guard latch (a measurement run) */
	resetGuard() {
		slow = false;
		meter.reset();
		captureMeter.reset();
		update();
	},
	startTake,
	stopTake,
	/** drop a running take without a preview (a measurement run) */
	cancelTake() {
		if (!taking) return;
		taking = false;
		resetRing();
		update();
	},
	/** shorter limits for a test @param {{seconds?: number, bytes?: number}} l */
	setTakeLimits(l) {
		limits = { ...limits, ...l };
	},
	takeMoment,
	returnMoment
};
