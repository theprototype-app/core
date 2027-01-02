// 34 PF (profiler-xr) — THE SOURCE HALF: this device's frames, streamed to the peers that asked.
//
// Any peer can be watched; the case it exists for is a HEADSET watched from a DESKTOP in the
// same room (the Quest has no devtools and no room for a profiler panel in front of your eyes).
//
//   - a peer sends `watch {mode}`: it gets `hello` (who we are: T1 meta, the recording state),
//     the last LIVE_BACKFILL_MS of the light ring (its graph starts full), then a `frames`
//     batch every LIVE_BATCH_MS for as long as it watches;
//   - `detailed` mode: if nothing is recording here, a DETAILED recording starts (it costs frame
//     time, which is why it is on request; it stops itself after 10 s and is saved HERE too),
//     its CPU phases ride the batches (`c`) and every capture it takes is sent as `capture`;
//   - `detail` = one capture now (into the running detailed recording, else a one-shot probe
//     capture that records nothing — a light recording keeps running untouched).
//
// The hot path is the recorder's live tap: one call per frame writing numbers into typed columns
// here; batches are built 2x a second. Sends are DIRECT down each watcher's own connection; a
// watcher that left the room is skipped (not dropped — it may come back), one whose connection
// closed is dropped. Starting or stopping a recording tells the whole mesh once (`state`) so a
// desktop can offer "Watch" without polling.
//
// WHAT THE WATCHED PERSON SEES AND DECIDES: while anyone watches, a notice with Stop (a card on a
// desktop or phone, the pill plus Profile ▸ Stop watching in a headset). A detailed watch starts
// only after this person's own yes on a card (this session, per watcher); until then the watcher
// gets the light stream and a short hello (version + a device class word, no browser, graphics or
// module names). No = `declined`; one ask per watcher per ASK_GAP_MS. Stop = `stopped`, the yes is
// forgotten and that watcher is turned away for STOP_HOLD_MS. Every new op is additive: an older
// watcher ignores what it does not know.
import { get } from 'svelte/store';
import { peers, userdata, showInfoToast, dismissToastById } from '../../stores/appStore';
import { perfWatch, registerPerfWatchActions } from '../perfWatchStore.js';
import { deviceClassOf } from '../errorReportCore.js';
import { sameRoomOrUnknown } from '../peerScenes';
import { registerPerfContext } from './perfMarks.js';
import { setLiveTap, onPerfEvent, onPerfCapture, currentMeta, ringClock, ringNow, lightWindow, recordingInfo, perfState, startRecording, captureOnce } from './recorder.js';
import { LIVE_BATCH_MS, LIVE_BACKFILL_MS, MAX_BATCH_FRAMES, MAX_BATCH_EVENTS, CPU_COLS, packFrames, trimCapture } from './liveWire.js';
import { sendToPeer } from '../wire/send.js';

/** frames held between two batches (a hidden tab's backlog past this is dropped and counted) */
const CAP = 2048;

/** @type {Map<string, {mode: 'light' | 'detailed', since: number}>} peerId -> what it gets */
const watchers = new Map();

/** one ask per watcher per this long */
export const ASK_GAP_MS = 60000;
/** a watcher this person stopped is turned away this long */
export const STOP_HOLD_MS = 60000;
/** watchers this person allowed a detailed view (this session) @type {Set<string>} */
const granted = new Set();
/** @type {Map<string, {at: number, pending: boolean}>} the last detailed ask per watcher */
const asks = new Map();
/** @type {Map<string, number>} peerId -> turned away until */
const stoppedUntil = new Map();

/** @param {string} peerId */
function nameOf(peerId) {
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((r) => Array.isArray(r) && r[0] === peerId);
	return String((row && row[1]) || 'Someone').slice(0, 40);
}

/** desktop / phone / headset: all a watcher learns before a yes */
function deviceWord() {
	if (typeof navigator === 'undefined') return 'desktop';
	const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
	const minSide = typeof screen !== 'undefined' ? Math.min(screen.width, screen.height) : 0;
	const c = deviceClassOf({ ua: navigator.userAgent, coarse, minSide });
	return c === 'tablet' ? 'phone' : c;
}

/** the hello's meta: the whole T1 meta after a yes, else the short one (still a valid T1 meta) @param {string} peerId @param {number} epoch0 */
function helloMeta(peerId, epoch0) {
	const full = currentMeta('light', epoch0);
	if (granted.has(peerId)) return full;
	const device = full.xr ? 'headset' : deviceWord();
	return { build: '', version: full.version, modules: {}, device, gpu: null, xr: full.xr, refreshRate: null, framebufferScale: null, scene: null, game: null, startedAt: full.startedAt, mode: full.mode };
}

/** the notices follow the watcher list */
function publishNotice() {
	const list = [...watchers].map(([peerId, w]) => ({ peerId, name: nameOf(peerId), mode: w.mode }));
	const askList = [...asks].filter(([, a]) => a.pending).map(([peerId]) => ({ peerId, name: nameOf(peerId) }));
	perfWatch.set({ watchers: list, asks: askList });
	if (!list.length) {
		dismissToastById('perf-watch');
		return;
	}
	const names = list.map((w) => w.name);
	const who = names.length > 2 ? names.slice(0, 2).join(', ') + ' and ' + (names.length - 2) + ' more' : names.join(' and ');
	const detailed = list.some((w) => w.mode === 'detailed');
	showInfoToast(
		'perf-watch',
		who + (list.length === 1 ? ' is' : ' are') + " watching this device's performance" + (detailed ? ' in detail' : '') + '.',
		[{ label: 'Stop', action: stopAll }],
		undefined,
		true
	);
}

/** a watcher asked for detail: the card, at most once per ASK_GAP_MS @param {string} peerId */
function ask(peerId) {
	const now = Date.now();
	const a = asks.get(peerId);
	if (a?.pending) return;
	if (a && now - a.at < ASK_GAP_MS) {
		sendTo(peerId, { type: 'perflive', op: 'declined' });
		return;
	}
	asks.set(peerId, { at: now, pending: true });
	sendTo(peerId, { type: 'perflive', op: 'asked' });
	showInfoToast(
		'perf-ask:' + peerId,
		nameOf(peerId) + " asks for a detailed recording of this device's performance. It shares this device's browser and graphics card names and slows it a little while it runs.",
		[
			{ label: 'Allow', action: () => answer(peerId, true) },
			{ label: 'Decline', action: () => answer(peerId, false) }
		],
		undefined,
		true
	);
	publishNotice();
}

/** this person's answer @param {string} peerId @param {boolean} yes */
function answer(peerId, yes) {
	const a = asks.get(peerId);
	if (!a?.pending) return;
	a.pending = false;
	dismissToastById('perf-ask:' + peerId);
	const w = watchers.get(peerId);
	if (yes && w) {
		granted.add(peerId);
		w.mode = 'detailed';
		const { epoch0 } = ringClock();
		sendTo(peerId, { type: 'perflive', op: 'hello', base: epoch0, meta: helloMeta(peerId, epoch0), rec: recState(), detail: true });
		if (!recordingInfo()) startRecording({ mode: 'detailed', name: 'Detailed (requested by a peer)' });
	} else sendTo(peerId, { type: 'perflive', op: 'declined' });
	publishNotice();
}

/** this person pressed Stop @param {string} peerId */
function stopWatcher(peerId) {
	sendTo(peerId, { type: 'perflive', op: 'stopped' });
	granted.delete(peerId);
	stoppedUntil.set(peerId, Date.now() + STOP_HOLD_MS);
	unwatch(peerId);
}

function stopAll() {
	for (const peerId of [...watchers.keys()]) stopWatcher(peerId);
	publishNotice();
}

/** a pending card goes when its watcher does @param {string} peerId */
function dropAsk(peerId) {
	const a = asks.get(peerId);
	if (a?.pending) {
		a.pending = false;
		dismissToastById('perf-ask:' + peerId);
	}
}

// ---- the tap's columns (preallocated; the tap allocates nothing)
const colT = new Float64Array(CAP);
const colMs = new Float32Array(CAP);
const colCalls = new Float64Array(CAP);
const colTris = new Float64Array(CAP);
const colQ = new Float32Array(CAP);
const colCpu = new Float32Array(CAP * CPU_COLS);
const colHasCpu = new Uint8Array(CAP);
let held = 0;
let dropped = 0;
/** @type {import('./tpprof.js').TpEvent[]} */
let pendingEvents = [];
let seq = 0;
/** @type {any} */
let timer = null;
/** @type {(() => void)[]} */
let offs = [];

const stats = { batches: 0, frames: 0, bytes: 0, captures: 0 };

/** @type {import('./recorder.js').LiveTap} */
function tap(t, ms, calls, tris, quality, cpu) {
	if (held >= CAP) {
		dropped++;
		return;
	}
	const i = held++;
	colT[i] = t;
	colMs[i] = ms;
	colCalls[i] = calls;
	colTris[i] = tris;
	colQ[i] = quality;
	if (cpu) {
		colHasCpu[i] = 1;
		for (let p = 0; p < CPU_COLS; p++) colCpu[i * CPU_COLS + p] = cpu[p] || 0;
	} else colHasCpu[i] = 0;
}

/** @param {string} peerId @param {any} payload @returns {boolean} false = that connection is gone */
function sendTo(peerId, payload) {
	/** @type {any} */
	const peer = get(peers);
	const conn = peer?.connections?.[peerId];
	if (!conn) return false;
	if (!conn.open) return true; // opening, or a blip: keep the watcher, skip this batch
	try {
		sendToPeer(conn, payload);
		return true;
	} catch {
		return false;
	}
}

function recState() {
	const r = recordingInfo();
	return r ? { id: r.id, mode: r.mode, startedAt: r.startedAt, frames: r.frames } : null;
}

/** one batch to every watcher */
function flush() {
	const n = Math.min(held, MAX_BATCH_FRAMES);
	const skipped = held - n;
	/** @type {{t: number, ms: number, calls: number, tris: number, quality: number, cpu: number[] | null}[]} */
	const frames = new Array(n);
	let anyCpu = false;
	for (let k = 0; k < n; k++) {
		const i = skipped + k;
		/** @type {number[] | null} */
		let cpu = null;
		if (colHasCpu[i]) {
			anyCpu = true;
			cpu = Array.from(colCpu.subarray(i * CPU_COLS, i * CPU_COLS + CPU_COLS));
		}
		frames[k] = { t: colT[i], ms: colMs[i], calls: colCalls[i], tris: colTris[i], quality: colQ[i], cpu };
	}
	const lost = dropped + skipped;
	held = 0;
	dropped = 0;
	const events = pendingEvents.length > MAX_BATCH_EVENTS ? pendingEvents.slice(-MAX_BATCH_EVENTS) : pendingEvents;
	pendingEvents = [];
	if (!n && !events.length) return;
	const base = ringClock().epoch0;
	const rec = recState();
	seq++;
	const light = packFrames(frames, false);
	const full = anyCpu ? packFrames(frames, true) : light;
	for (const [peerId, w] of watchers) {
		if (!sameRoomOrUnknown(peerId)) continue;
		const b = w.mode === 'detailed' ? full : light;
		/** @type {any} */
		const msg = { type: 'perflive', op: 'frames', seq, base, ...b, rec };
		if (events.length) msg.ev = events;
		if (lost) msg.drop = lost;
		if (!sendTo(peerId, msg)) {
			watchers.delete(peerId);
			dropAsk(peerId);
			publishNotice();
			continue;
		}
		stats.batches++;
		stats.frames += n;
	}
	if (!watchers.size) stop();
}

function start() {
	if (timer) return;
	held = 0;
	dropped = 0;
	pendingEvents = [];
	setLiveTap(tap);
	offs.push(onPerfEvent((ev) => pendingEvents.push(ev)));
	offs.push(
		onPerfCapture((cap) => {
			const msg = { type: 'perflive', op: 'capture', base: ringClock().epoch0, t: Math.round(ringNow() * 10) / 10, cap: trimCapture(cap) };
			for (const [peerId, w] of watchers) {
				if (w.mode !== 'detailed' || !sameRoomOrUnknown(peerId)) continue;
				if (sendTo(peerId, msg)) stats.captures++;
			}
		})
	);
	timer = setInterval(flush, LIVE_BATCH_MS);
}

function stop() {
	clearInterval(timer);
	timer = null;
	setLiveTap(null);
	for (const off of offs) off();
	offs = [];
	held = 0;
}

/** @param {string} peerId @param {'light' | 'detailed'} mode */
function watch(peerId, mode) {
	if (!sameRoomOrUnknown(peerId)) return; // the stream is for the room you are in
	if ((stoppedUntil.get(peerId) ?? 0) > Date.now()) {
		sendTo(peerId, { type: 'perflive', op: 'declined' });
		return;
	}
	const fresh = !watchers.has(peerId);
	const detailed = mode === 'detailed' && granted.has(peerId);
	const before = watchers.get(peerId)?.mode;
	const next = detailed || before === 'detailed' ? 'detailed' : 'light';
	watchers.set(peerId, { mode: next, since: Date.now() });
	start();
	if (fresh || before !== next) publishNotice();
	if (fresh) {
		const { epoch0 } = ringClock();
		sendTo(peerId, { type: 'perflive', op: 'hello', base: epoch0, meta: helloMeta(peerId, epoch0), rec: recState(), ...(next === 'detailed' ? { detail: true } : {}) });
		// the backfill: the light ring's last seconds, in RING time (t + base = wall time)
		const win = lightWindow(LIVE_BACKFILL_MS);
		const shift = win.meta.startedAt - epoch0;
		const frames = win.frames.slice(-MAX_BATCH_FRAMES).map((f) => ({ ...f, t: f.t + shift }));
		if (frames.length) {
			const ev = win.events.slice(-MAX_BATCH_EVENTS).map((e) => ({ ...e, t: Math.round((e.t + shift) * 10) / 10 }));
			sendTo(peerId, { type: 'perflive', op: 'frames', seq: 0, base: epoch0, backfill: true, ...packFrames(frames), ev, rec: recState() });
		}
	}
	// detailed: only after this person's yes (the card), then a detailed recording here (unless one of any kind runs)
	if (mode === 'detailed' && !granted.has(peerId)) ask(peerId);
	else if (detailed && !recordingInfo()) startRecording({ mode: 'detailed', name: 'Detailed (requested by a peer)' });
}

/** @param {string} peerId */
function unwatch(peerId) {
	const had = watchers.delete(peerId);
	dropAsk(peerId);
	if (had) publishNotice();
	if (!watchers.size) stop();
}

/** a peer asked for one capture now @param {string} peerId @param {number} frames */
async function detail(peerId, frames) {
	if (!watchers.has(peerId) || !sameRoomOrUnknown(peerId)) return;
	const w = /** @type {{mode: 'light' | 'detailed', since: number}} */ (watchers.get(peerId));
	const wasLight = w.mode === 'light';
	// a light watcher asking for a capture gets this one (the capture observer only feeds
	// detailed watchers, so send it directly)
	const cap = await captureOnce(Math.max(1, Math.min(10, frames || 3)));
	if (!cap) {
		sendTo(peerId, { type: 'perflive', op: 'nocapture' });
		return;
	}
	if (wasLight) sendTo(peerId, { type: 'perflive', op: 'capture', base: ringClock().epoch0, t: Math.round(ringNow() * 10) / 10, cap: trimCapture(cap) });
}

/** the source half of the router: requests addressed to us as a source @param {string} peerId @param {any} data */
export function sourceMessage(peerId, data) {
	if (data.op === 'watch') watch(peerId, data.mode === 'detailed' ? 'detailed' : 'light');
	else if (data.op === 'unwatch') unwatch(peerId);
	else if (data.op === 'detail') void detail(peerId, Number(data.frames) || 3);
}

/** @param {string} peerId */
export function sourcePeerGone(peerId) {
	unwatch(peerId);
}

let booted = false;
/** Boot: answer watch requests, tell the mesh when a recording starts/stops, feed the REC pill. */
export function startLiveSource() {
	if (booted) return;
	booted = true;
	registerPerfWatchActions({ stopAll, answer });
	registerPerfContext('perfLive', () => {
		const pending = [...asks.values()].filter((a) => a.pending).length;
		return watchers.size || pending ? { watchers: watchers.size, asks: pending } : null;
	});
	let lastRec = /** @type {string | null} */ (null);
	let lastQuiet = false;
	perfState.subscribe((s) => {
		const id = s.recording?.id ?? null;
		if (id === lastRec) return;
		lastRec = id;
		// 107b-int-3 (claude:9 #687 row 4): an app's recording by tool (perf_recording) stays in the tab: neither its
		// start nor its stop is announced (a watcher the person let in still gets its own stream, as before)
		const quiet = id ? !!recordingInfo()?.quiet : lastQuiet;
		lastQuiet = id ? quiet : false;
		if (quiet) return;
		/** @type {any} */
		const peer = get(peers);
		try {
			peer?.broadcast?.({ type: 'perflive', op: 'state', rec: recState() });
		} catch {
			/* not connected yet */
		}
	});
}

/** suites: who is watching, and what went out */
export function liveSourceDebug() {
	return {
		watchers: [...watchers].map(([id, w]) => ({ id, mode: w.mode })),
		running: !!timer,
		granted: [...granted],
		asks: [...asks].filter(([, a]) => a.pending).map(([id]) => id),
		...stats
	};
}
