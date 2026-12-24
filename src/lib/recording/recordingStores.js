// 36-share (B13) — the recorder's state and its remembered options. A LEAF (svelte/store +
// safeStorage + the pure core), so App.svelte can gate the lazy dialog on it and the viewport
// menu can open it without pulling the recorder (and its THREE/Explorer imports) into the boot
// graph.
import { writable, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';
import { runFilmClock } from '../filmClock.js';
import { coerceRecordingPrefs } from './recordingPrefs.js'; // boot-diet-196: the boot half

/** the Recording dialog is open @type {import('svelte/store').Writable<boolean>} */
export const recordingOpen = writable(false);

/**
 * What the recorder is doing. `status`: idle | preparing | recording | finishing | done | error.
 * `progress` 0..1 of the requested length, `elapsed`/`duration` in seconds, `result` the finished
 * file (done), `error` a sentence for the person (error).
 * @typedef {{status: 'idle'|'preparing'|'recording'|'finishing'|'done'|'error', progress: number,
 *   elapsed: number, duration: number, frames: number, error: string, result: RecordingResult | null}} RecordingState
 * @typedef {{name: string, url: string, blob: Blob, bytes: number, durationMs: number, width: number,
 *   height: number, fps: number, mime: string, itemId: string | null, savedNote: string,
 *   format?: string, frames?: number, exact?: boolean, encoder?: string, sound?: string | null,
 *   written?: number, held?: number, vtt?: {name: string, url: string, cues: number, itemId: string | null, text: string} | null}} RecordingResult
 * (65 M4: `format` mp4|webm|gif|webp|png, `frames` written, `exact` = rendered frame by frame;
 * 102b-sound: `sound` = the audio codec when the file carries the scene's sound, null/absent = silent)
 */

/** @type {RecordingState} */
export const IDLE_RECORDING = Object.freeze({ status: 'idle', progress: 0, elapsed: 0, duration: 0, frames: 0, error: '', result: null });

/** @type {import('svelte/store').Writable<RecordingState>} */
export const recordingState = writable({ ...IDLE_RECORDING });

const PREFS_KEY = 'recording:prefs';

function readPrefs() {
	try {
		return coerceRecordingPrefs(JSON.parse(safeStorage.getItem(PREFS_KEY) || 'null'));
	} catch {
		return coerceRecordingPrefs(null);
	}
}

/** the dialog's options, persisted per device @type {import('svelte/store').Writable<import('./recordingCore.js').RecordingPrefs>} */
export const recordingPrefs = writable(readPrefs());

/** @param {Partial<import('./recordingCore.js').RecordingPrefs>} patch */
export function setRecordingPrefs(patch) {
	const next = coerceRecordingPrefs({ ...get(recordingPrefs), ...patch });
	recordingPrefs.set(next);
	safeStorage.setItem(PREFS_KEY, JSON.stringify(next));
}

/** open the dialog (Tools ▸ Recording…) */
export function openRecording() {
	recordingOpen.set(true);
}

/**
 * fix-film: a Film export of CHOSEN SHOTS — never persisted (it belongs to the one export it was
 * made for). `queue`: one entry per file, each a list of [t0, t1] ranges of `sequence` filmed back
 * to back (joined = one entry of every range; per shot = one entry per shot). `done` counts the
 * files finished. The dialog clears it when it closes.
 * @typedef {{sequence: string, queue: number[][][], joined: boolean, total: number, done: number, label: string}} ExportJob
 * @type {import('svelte/store').Writable<ExportJob | null>}
 */
export const exportJob = writable(null);
/** a video is being made frame by frame: every frame is waited for, so time is no reason to leave work out */
export const frameExact = writable(false);

// ---- boot-diet-191: the recorder's two per-frame stages, without the recorder ---------------------------------
// RecordingDriver.svelte runs these inside threlte's scheduler (pose: before the render, capture: after it). They
// were recorder.js's; the recorder (THREE, the encoders, the Explorer save) now loads with the first take and
// plugs its live session in through setLiveTake. Order per frame as before: the frame-exact export's hooks first,
// then the live session, else (capture) the moment buffer's tap. One null check each while nothing records.
/** what the driver component hands over: threlte's own pixel-ratio knob (Scene's governor rule —
 * renderer.setPixelRatio directly would be undone by threlte's resize effect) and (65) its invalidate
 * @typedef {{getDpr: () => number, setDpr: (v: number) => void, invalidate?: () => void}} RecordingDriver
 * @type {RecordingDriver | null} */
let driver = null;
/** 65 M4: the threlte hooks, for the frame-exact export @returns {RecordingDriver | null} */
export function recordingDriver() {
	return driver;
}
/** @param {RecordingDriver | null} d @returns {() => void} */
export function registerRecordingDriver(d) {
	driver = d;
	return () => {
		if (driver === d) driver = null;
	};
}
/** 65 M4: the frame-exact export (offlineRender.js) borrows both stages while it runs. One take at a time.
 * @type {{before: () => void, after: () => void, cancel: () => void, time?: () => number} | null} */
let frameHooks = null;
/** @param {{before: () => void, after: () => void, cancel: () => void, time?: () => number} | null} hooks */
export function setFrameHooks(hooks) {
	frameHooks = hooks;
	runFilmClock(hooks?.time);
}
export const frameHooksNow = () => frameHooks;
/** 110-tour: is a frame-exact export running? It asks for every frame, so a draw-rate cap stands aside @returns {boolean} */
export function exportOwnsFrames() {
	return frameHooks !== null;
}
/** the second of the FILE the export draws now, null while none runs (the storm keeps the file's time) @returns {number | null} */
export function exportTime() {
	const t = frameHooks?.time?.();
	return t === undefined ? null : Math.max(0, t);
}
/** 95 SM1: the moment buffer's tap, called from the capture stage while no recording runs @type {(() => void) | null} */
let momentTap = null;
/** @param {(() => void) | null} fn */
export function setMomentTap(fn) {
	momentTap = fn;
}
export const momentTapNow = () => momentTap;
/** recorder.js's live session stages, once it has loaded @type {{before: () => void, after: () => void} | null} */
let liveTake = null;
/** @param {{before: () => void, after: () => void} | null} take */
export function setLiveTake(take) {
	liveTake = take;
}
/** the driver's pose stage: after OrbitControls' update, before the render */
export function recordingBeforeRender() {
	if (frameHooks) return frameHooks.before();
	return liveTake?.before();
}
/** the driver's capture stage: right after the render, while the drawing buffer still holds it */
export function recordingAfterRender() {
	if (frameHooks) return frameHooks.after();
	if (liveTake) return liveTake.after();
	return momentTap?.();
}
