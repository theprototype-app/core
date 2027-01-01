import { writable, get } from 'svelte/store';
import {
	createGovernor,
	overridesAt,
	stepLabelsAt,
	drawGapFor,
	FULL_QUALITY,
	MAX_LEVEL,
	GOVERNOR_STEPS,
	CONTACT_STEP_LABEL
} from './qualityGovernorCore';
import {
	registerFrameObserver,
	registerLongTaskObserver,
	sceneMetrics,
	isHeavy,
	qualityBaseline,
	setPhoneDevice,
	displayRefreshHz
} from './sceneBudget';
import { renderPaused } from './overloadGuard';
import { sceneBatchOpen } from '../stores/sceneStore';
import { loading as sceneLoading } from './sceneLoader';
import { safeStorage } from './safeStorage';
import { filming } from './filmClock.js';
import { xrThresholds, XR_START_LEVEL, XR_FRAMEBUFFER_SCALE, PHONE_START_LEVEL, isPhoneLike, phoneThresholds, createPhoneRate } from './qualityGovernorCore';
import { globalRenderer } from '../stores/sceneStore';
import { lodBias } from './lod';
import { lodBiasFor } from './lodCore';
import { closeHair } from './hair/closeHair.js';
import { shadowClaims, shadowsKeptInXR } from './shadowClaims';

// 26-D (roadmap 26 section 4, Stage 1) — ADAPTIVE QUALITY: THE WIRING.
//
// The RULE is `qualityGovernorCore.js` (pure, unit-tested); this file feeds it the frames
// sceneBudget's loop already measures, publishes what it decided, and holds the two
// things a person can say about it (pin it, give it back). Every consumer READS a store —
// lightParams (shadows), Outline (AO, the post stack, the composer size, the ingest draw
// gap), Scene (the pixel ratio, the presence send gap), particleRuntime (the particle cap)
// — so this module imports none of them and stays a leaf beside overloadGuard.
//
// NOTHING HERE PERSISTS OR REPLICATES except the one opt-out, `autoQuality`: a level is a
// fact about this device right now. In particular a reduced shadow setting is NEVER written
// to `shadowQuality` — that is the user's preference, saved to storage, and a governor that
// wrote it would leave a person with shadows off forever after one heavy scene.
//
// WHAT IT MUST NOT DO: fight 26-G. The freeze streak only counts while the scene is heavy,
// and turning shadows off halves the draw calls, which would make the scene read as light.
// So the first step records the size readings as they were (`qualityBaseline`) and 26-G
// judges against those until the governor is back at full quality. The perf-governor
// suite proves it: a heavy scene reduced to green calls still pauses on a frozen streak.
//
// VR: sceneBudget's loop is window rAF, which does not run inside an immersive session, so
// the governor sees no frames in a headset and never acts there. The VR thresholds are
// carried in the core for when it does — owed on a headset.

/** @typedef {import('./qualityGovernorCore').QualityOverrides} QualityOverrides */

/** What every consumer reads. LOCAL, never saved, never sent.
 * @type {import('svelte/store').Writable<QualityOverrides>} */
export const qualityOverrides = writable({ ...FULL_QUALITY });

/** The ingest draw gap in ms (0 = draw every frame). Its own store because it changes on a
 * different clock from a quality level: it lasts exactly as long as one received batch. */
export const ingestDrawGap = writable(0);

/**
 * For the chip and the suite.
 * `held` (40 F12): recovery is held at this level because coming back from it flapped.
 * @type {import('svelte/store').Writable<{level: number, max: number, pinned: boolean, labels: string[], reason: string, at: number, snoozedUntil: number, held: boolean}>}
 */
export const qualityState = writable({
	level: 0,
	max: MAX_LEVEL,
	pinned: false,
	labels: /** @type {string[]} */ ([]),
	reason: '',
	at: 0,
	snoozedUntil: 0,
	held: false
});

/** The opt-out. LOCAL preference, default ON. */
export const autoQuality = writable(safeStorage.getItem('autoQuality') !== 'false');

/** A decision is taken at most this often; the frames themselves are noted every frame. */
const DECIDE_EVERY_MS = 250;
/** "Use full quality" (the toast; the chip says "restore full quality") means it: no automatic step for this long afterwards. */
export const RELEASE_SNOOZE_MS = 60000;

const governor = createGovernor();
/** 31-perf P3: the live XR session, as far as quality is concerned.
 * @type {{active: boolean, session: any, hz: number, last: number, raised: boolean, before: number, minScale: number, nextScale: number}} */
const xr = { active: false, session: null, hz: 72, last: 0, raised: false, before: 0, minScale: 1, nextScale: 1 };
let lastDecideAt = 0;
let wasHidden = false;
let pinned = false;
let snoozedUntil = 0;
let drawGapEngaged = false;
/** the gap decided when it engaged (fix-late-joiners: it follows the frame's cost, once per drain) */
let drawGapMsEngaged = 0;
/** @type {string} */
let lastReason = '';
/** 36-fb-water F27: a scene load was running at the last frame (its end starts a settle) */
let wasLoading = false;
/** 33 G1: this device is a phone (decided once at load, see the bottom of the file) */
let phone = false;
/** 36 G1: the refresh rate the phone's thresholds were last set from (null until enough frames).
 * 1.92.1 (1): read from sceneBudget.displayRefreshHz, the one reading; no ring of its own */
/** @type {number | null} */
let phoneHz = null;
let phoneFramesSeen = 0;
/** a rate under 60 Hz is the scene being slow until proven to be the panel's (createPhoneRate) */
const phoneRate = createPhoneRate();

function now() {
	return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** @param {number} level @param {string} reason */
function publish(level, reason) {
	const at = Date.now();
	if (level > 0 && !get(qualityBaseline)) {
		// the FIRST step: remember what the scene cost at full quality (see the header)
		const m = get(sceneMetrics);
		qualityBaseline.set({
			objects: Number(m.objects) || 0,
			triangles: Number(m.triangles) || 0,
			calls: Number(m.calls) || 0
		});
	}
	if (level === 0) qualityBaseline.set(null);
	// 106 S2b: the contact pre-step rides beside the level (it is not one)
	const contactOff = governor.contactOff();
	qualityOverrides.set(contactOff ? { ...overridesAt(level), contactOff } : overridesAt(level));
	// 31-perf P2/P3: every step also pulls the LOD switch distances in (a struggling device
	// struggles with triangles too); lod.js reads the bias, never this module
	lodBias.set(lodBiasFor(level));
	if (xr.active && overridesAt(level).dprScale < xr.minScale) xr.minScale = overridesAt(level).dprScale;
	lastReason = reason;
	qualityState.set({
		level,
		max: MAX_LEVEL,
		pinned,
		labels: contactOff ? [CONTACT_STEP_LABEL, ...stepLabelsAt(level)] : stepLabelsAt(level),
		reason,
		at,
		snoozedUntil,
		held: level > 0 && governor.flapLock() >= level
	});
}

/** The profile and heaviness the core needs, read off the last sample. */
function context() {
	const metrics = get(sceneMetrics);
	// 31-perf P3: inside an XR session the sampler's window-rAF loop is asleep, so its last
	// reading is a DESKTOP one from before entry. The session itself is the evidence: VR, and
	// always worth governing — a missed headset frame is judder, not a slow chart, and the
	// light-scene exemption (26-G's ruling) exists for a desktop that is merely slow
	if (xr.active) return { metrics, profile: /** @type {'desktop'|'vr'} */ ('vr'), heavy: true };
	// 33 G1: a phone is fill-bound — a scene "light" by the desktop's call budget still misses
	// frames there, so it is always worth governing (the headset's rule, desktop thresholds)
	if (phone) return { metrics, profile: /** @type {'desktop'|'vr'} */ ('desktop'), heavy: true, calls: Number(metrics?.calls) };
	const profile = metrics?.profile === 'vr' ? 'vr' : 'desktop';
	return { metrics, profile: /** @type {'desktop'|'vr'} */ (profile), heavy: isHeavy(metrics, profile, get(qualityBaseline)) };
}

/** fw-mesh-features stage 2: other listeners to the SAME judged frames (hidden tab, paused render and scene
 * loads already left out), e.g. the subdivision preview's own lowering. (ms, t) => void */
export const frameTaps = new Set();

/**
 * Fed every frame by sceneBudget's loop.
 * @param {number} ms
 */
export function noteFrameForQuality(ms) {
	const t = now();
	// a hidden tab is throttled to ~1Hz on purpose and its first frame back spans the
	// whole absence; neither is the scene being slow (26-G's rule, same reasons)
	if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
		wasHidden = true;
		governor.forget();
		return;
	}
	if (wasHidden) {
		wasHidden = false;
		governor.forget();
		return;
	}
	// a film waits for each picture (recording/offlineRender.js): slow is no reason for a step in the middle of it
	if (filming()) {
		governor.forget();
		return;
	}
	// paused by 26-G: no frames are being drawn, so none of these describe drawing
	if (get(renderPaused)) {
		governor.forget();
		return;
	}
	// 33 L1: a SCENE LOAD's frames describe the load, not the scene — they are slow because
	// programs link and pieces arrive, and the governor answered them by dropping the pixel
	// ratio, whose `setSize` then reallocated every buffer: measured as the single longest task
	// of a phone Restore (432 ms of setSize at CPU x6). It judges the scene once it is loaded.
	if (sceneLoading()) {
		governor.forget();
		wasLoading = true;
		return;
	}
	// 36-fb-water F27: …and the first seconds AFTER it, while the arrived scene warms up
	if (wasLoading) {
		wasLoading = false;
		governor.settleFor(t);
		// 40 F12: a new scene is new evidence — the last scene's flap lock does not carry over
		governor.clearFlapLock();
		phoneRate.newScene();
		if (get(qualityState).held) qualityState.update((s) => ({ ...s, held: false }));
	}
	governor.noteFrame(ms, t);
	for (const tap of frameTaps) tap(ms, t);
	if (phone) notePhoneFrame();
	if (t - lastDecideAt < DECIDE_EVERY_MS) return;
	lastDecideAt = t;
	decideNow(t);
}

/** 36 G1: a phone judges itself against its own refresh rate, re-measured as it runs (an LTPO
 * panel moves between 60, 90 and 120 Hz). 1.92.1 (1): the rate is sceneBudget's one reading, so the
 * budget, status and ui state name the same number */
function notePhoneFrame() {
	if (xr.active || ++phoneFramesSeen % 30 !== 0) return;
	const hz = phoneRate.judge({ measured: displayRefreshHz(), frames: 30, level: governor.level(), empty: sceneEmpty(get(sceneMetrics)) });
	if (hz !== null && hz !== phoneHz) {
		phoneHz = hz;
		governor.setThresholds(phoneThresholds(hz));
	}
}

/** 1.92.1 (2): nothing in the scene (the sampler's own count of the objects group); unknown = not empty
 * @param {any} metrics */
function sceneEmpty(metrics) {
	return metrics?.objects === 0;
}

/** One decision, now. Exported for the suite, which drives time it cannot wait out.
 * @param {number} [t] */
export function decideNow(t = now()) {
	// 31 K3: a game's Quality preset (Low / Medium / High) holds the level while it is played
	if (gameForcedLevel !== null) return { level: governor.level(), moved: null, reason: 'game preset', p95: null };
	const ctx = context();
	const enabled = get(autoQuality);
	// "Restore full quality" snoozes CLIMBING for a minute; it never blocks a walk back down
	const snoozed = Date.now() < snoozedUntil;
	const d = enabled
		? governor.decide(t, { profile: ctx.profile, heavy: ctx.heavy && !snoozed, pinned, calls: /** @type {any} */ (ctx).calls, contact: contactLive, snoozed, empty: sceneEmpty(ctx.metrics), hair: phone && !xr.active ? closeHair.state(t) : '' })
		: { level: governor.level(), moved: null, reason: 'off', p95: null };
	// near hair stays fine while the picture can give way to it (hair/closeHair.js)
	if (phone && !xr.active) {
		if (d.moved && /** @type {any} */ (d).step === 'hair') closeHair.lowered(t);
		else closeHair.canLower(t, enabled && !snoozed && governor.canLowerForHair());
	}
	if (d.moved) publish(d.level, d.reason);
	// 1.92.1 (2): a lock let go without a move (an emptied scene) is no longer a hold
	else if (get(qualityState).held && governor.flapLock() < governor.level()) qualityState.update((s) => ({ ...s, held: false }));

	// THE INGEST RULE (26-E): while a received batch drains through slow frames, draw at
	// most four frames a second so the queue gets the main thread back
	// fix-late-joiners: an announced batch still arriving is a drain too (its objects come a message at a time,
	// so the parked queue alone stays under the threshold for a whole 500-object join)
	const left = Number(ctx.metrics?.loadingLeft) || 0;
	// late-joiner-big-scene-meshes-slow: …and so are kit pieces being refilled from pack files this page already
	// holds (packRefs.refillBacklog): the same main-thread work, whether the stubs came from a peer or a saved scene
	const refill = Number(ctx.metrics?.refillLeft) || 0;
	const draining = sceneBatchOpen() || left > 0 || refill > 0;
	const backlog = Math.max(Number(ctx.metrics?.ingestBacklog) || 0, left, refill);
	const gap = enabled ? drawGapFor({ engaged: drawGapEngaged, engagedGap: drawGapMsEngaged, draining, backlog, p95: d.p95 ?? governor.slowFrameMs(t), profile: ctx.profile }) : 0;
	drawGapEngaged = gap > 0;
	drawGapMsEngaged = gap;
	if (get(ingestDrawGap) !== gap) ingestDrawGap.set(gap);
	return d;
}

/** 106 S2b: is this device drawing contact shadows but for the governor's own pre-step (Outline.svelte says, each
 * time its post stack is planned; a plain variable, read at the next decision) */
let contactLive = false;
/** @param {boolean} on */
export function setContactLive(on) {
	contactLive = !!on;
}

/**
 * 36-fb-water F27: a renderer that just REBUILT itself for a new tier (the water's materials, a
 * fluid tank's mode or particle count) asks for a short settle — its own recompile hitch is not
 * the scene's cost. Without it the water's switch to the Quest tier at "post off" read as a new
 * overload and the phone cascaded 6 -> 7 -> 8 -> 9 (measured on Aquarium, phone profile).
 * @param {number} [ms]
 */
export function settleQuality(ms = 2500) {
	governor.settleFor(now(), ms);
}

/** Keep the current level: no walking back up until released. */
export function pinQuality() {
	pinned = true;
	publish(governor.level(), lastReason || 'pinned');
}

/** Full quality now, and no automatic step for a minute — "give it back" must stick long
 * enough to see what it looks like. */
export function releaseQuality() {
	pinned = false;
	snoozedUntil = Date.now() + RELEASE_SNOOZE_MS;
	governor.clearFlapLock();
	governor.setLevel(0, now());
	publish(0, 'released');
}

/** 40 F12 — "Keep full quality" (the auto-quality notice): full quality now and NO automatic
 * step for the rest of this page session. Not saved — Settings' auto switch stays on, so the
 * next visit is protected again; turning that switch off and on ends the hold too. */
export function keepFullQuality() {
	releaseQuality();
	snoozedUntil = Infinity;
	publish(0, 'kept full quality');
}

/** 107b R1 (107b-perf): undo a hold — the governor may walk again from the level it holds now (no level change). */
export function unpinQuality() {
	if (!pinned) return;
	pinned = false;
	publish(governor.level(), 'hold released');
}

/** 107b R1: undo "Keep full quality" — automatic steps may come back (the level is not changed here). */
export function endKeepFullQuality() {
	if (snoozedUntil !== Infinity) return;
	snoozedUntil = 0;
	publish(governor.level(), 'automatic again');
}

/** 107b R1: is "Keep full quality" holding for this page session? */
export function keepingFullQuality() {
	return snoozedUntil === Infinity;
}

/** 40 F12: the level recovery is held at because it flapped there (-1 = none). For the suite. */
export function qualityFlapLock() {
	return governor.flapLock();
}

/** @param {boolean} on */
export function setAutoQuality(on) {
	autoQuality.set(!!on);
}

// ONE path for the opt-out, whoever flips it (Settings binds the store, the suite calls
// setAutoQuality): remember it locally, and turning it off gives full quality back NOW
let autoQualitySeen = false;
autoQuality.subscribe((on) => {
	// the first call is the value just read from storage — nothing to write or undo
	if (!autoQualitySeen) {
		autoQualitySeen = true;
		return;
	}
	safeStorage.setItem('autoQuality', on ? 'true' : 'false');
	// 40 F12: either way the switch is a fresh start — no flap lock, no "keep full quality" hold
	governor.clearFlapLock();
	snoozedUntil = 0;
	if (!on) {
		pinned = false;
		governor.setLevel(0, now());
		publish(0, 'turned off');
		ingestDrawGap.set(0);
		drawGapEngaged = false;
		drawGapMsEngaged = 0;
	}
});

/* 31 K3 — a game's Quality setting. `null` = Auto (the governor decides, exactly as before);
 * a number PINS that level while the game is played: `applyGameQuality(level, preset)` is
 * called by the game shell's wiring whenever the setting or the in-game state changes. A
 * per-game choice outranks the device's auto switch (it is explicit), and releasing it puts
 * the governor back where the player found it. 31-perf's Quest-aware auto reads the same
 * store (feature-detect `gameQualityState`). */
/** @type {number | null} the level held right now (the game's pin, else the device preset's) */
let gameForcedLevel = null;
/** @type {number | null} */
let gamePin = null;
/** @type {number | null} 42 I12: the device Quality preset's pin (null = Auto) */
let presetPin = null;
let presetName = 'auto';
/** @type {import('svelte/store').Writable<{preset: string, level: number | null}>} */
export const gameQualityState = writable({ preset: 'auto', level: null });

/** the level each quality preset pins (null = the governor decides) — a game's Quality setting
 * and the device preset (42 I12) share the ladder @type {Record<string, number | null>} */
// low = through Resolution 50% (98-int inserted lookLite before post: 7 -> 8 keeps Low's meaning)
export const QUALITY_PRESET_LEVELS = { auto: null, high: 0, medium: 3, low: 8 };

/** @param {any} level @returns {number | null} */
function pinOf(level) {
	return level === null || level === undefined || !Number.isFinite(Number(level)) ? null : Math.max(0, Math.min(MAX_LEVEL, Math.floor(Number(level))));
}

/** Hold the pin in force: a game's (explicit, while it is played) outranks the device preset.
 * @param {string} reason the reason a held level is published with */
function applyPin(reason) {
	const next = gamePin !== null ? gamePin : presetPin;
	if (next === gameForcedLevel) return;
	const was = gameForcedLevel;
	gameForcedLevel = next;
	if (next !== null) {
		// integrate (31-perf x 31-game-shell): the pin outranks the headset's entry floor
		if (xr.active) governor.setFloor(0);
		governor.setLevel(next, now());
		publish(next, reason);
	} else if (was !== null) {
		// back to Auto inside a headset = the headset's auto: its entry floor again
		const base = xr.active && get(autoQuality) ? xrEntryLevel() : 0;
		if (xr.active && get(autoQuality)) governor.setFloor(xrEntryLevel());
		governor.setLevel(base, now());
		governor.forget();
		publish(base, reason);
	}
}

/**
 * @param {number | null} level the level to hold, or null for Auto
 * @param {string} [preset] the setting's name, for the chip's reason line
 */
export function applyGameQuality(level, preset = 'auto') {
	const next = pinOf(level);
	gameQualityState.set({ preset: String(preset), level: next });
	gamePin = next;
	applyPin(next !== null ? 'game quality: ' + preset : presetPin !== null ? 'quality preset: ' + presetName : 'game quality: auto');
}

/** 42 I12 — THE DEVICE QUALITY PRESET (Configure Scene ▸ Quality, Settings ▸ Scene ▸ Performance):
 * Auto (the governor decides, the default) or High / Medium / Low pinned on the same ladder a
 * game's Quality setting uses. LOCAL like every quality fact — saved on this device, never sent
 * and never in a scene file. A game's own Quality setting wins while it is played.
 * @type {import('svelte/store').Writable<'auto'|'high'|'medium'|'low'>} */
export const qualityPreset = writable(
	/** @type {any} */ (((v) => (v && v in QUALITY_PRESET_LEVELS ? v : 'auto'))(safeStorage.getItem('quality:preset')))
);

/** TEST-ONLY: feed a synthetic frame / long task at an explicit time, and reset. */
export const governorForTest = {
	/** @param {number} ms @param {number} t */
	frame(ms, t) {
		governor.noteFrame(ms, t);
	},
	/** @param {number} t */
	longTask(t) {
		governor.noteLongTask(t);
	},
	/** ms of settle left on the governor's own clock (≤ 0 = not settling) — 98-int: a look change settles */
	settleLeft() {
		return governor.settleUntil() - now();
	},
	/** the level at which the step `key` is in effect (98-int: lookLite / post) @param {string} key */
	levelOf(key) {
		return GOVERNOR_STEPS.findIndex((s) => s.key === key) + 1;
	},
	/** @param {number} level @param {number} [t] (40 F12: a synthetic clock, so real frames stay inert) */
	setLevel(level, t) {
		governor.setLevel(level, t ?? now());
		publish(governor.level(), 'test');
	},
	reset() {
		pinned = false;
		snoozedUntil = 0;
		drawGapEngaged = false;
		drawGapMsEngaged = 0;
		lastDecideAt = 0;
		governor.clearFlapLock();
		governor.setLevel(0, -1e9);
		governor.forget();
		ingestDrawGap.set(0);
		publish(0, 'reset');
	},
	level: () => governor.level(),
	/** 40 F12: the flap lock, and the pre-F12 rule (clear it after every decision) */
	flapLock: () => governor.flapLock(),
	clearFlapLock: () => governor.clearFlapLock()
};

registerFrameObserver(noteFrameForQuality);
registerLongTaskObserver(() => governor.noteLongTask(now()));

// ---- 31-perf P3: THE HEADSET -------------------------------------------------------------
//
// Until now the governor never ran in VR: its frames come from sceneBudget's window rAF, which
// an immersive session suspends, so a Quest sat at full quality however badly it judged. Now:
//   · FRAMES: the session's own requestAnimationFrame (a second callback beside three's, which
//     the WebXR spec allows) feeds every frame interval, and decides every 250 ms
//   · THRESHOLDS: from the headset's refresh rate (xrThresholds: 72 / 90 / 120 Hz), updated on
//     `frameratechange` — see the core for why the static VR pair could never recover
//   · START: auto mode enters a session at XR_START_LEVEL (shadows off — the Quest budget) and
//     gives the level it found back on exit; a lower level reached in the headset is kept
//     only if it is still needed (the ordinary recovery walks it back)
//   · RESOLUTION: never lowered in a headset (XR_FRAMEBUFFER_SCALE = 1): a lowered eye buffer
//     blurred every panel's text, and three already runs maximum foveation
// The opt-out holds: with auto quality off, none of this changes a level.
// A game's pinned Quality preset (31-game-shell, `gameForcedLevel`) WINS over the entry floor:
// a pinned session takes no floor, and pinning mid-session drops it (applyGameQuality).

/** @param {any} r */
function hookXR(r) {
	if (!r?.xr || r.__qualityXR) return;
	r.__qualityXR = true;
	r.xr.addEventListener?.('sessionstart', () => startXRQuality(r.xr.getSession?.()));
	r.xr.addEventListener?.('sessionend', () => endXRQuality(r));
}
globalRenderer.subscribe((r) => hookXR(r));
shadowClaims.subscribe(() => onShadowClaimsChange());

/** The level a headset enters at in auto mode: XR_START_LEVEL (shadows off), or full quality
 * while a scene's shadow is budgeted (46-media R1, shadowClaims.js). */
export function xrEntryLevel() {
	return shadowsKeptInXR() ? 0 : XR_START_LEVEL;
}

/** 46-media R1: a claim arriving or leaving MID-SESSION (the scene loaded in the headset, or a level
 * hop to a scene without one) moves the entry floor the same way a session start would. A level the
 * frames earned is never undone here — only the entry step the floor itself raised. */
function onShadowClaimsChange() {
	if (!xr.active || !get(autoQuality) || gameForcedLevel !== null) return;
	const entry = xrEntryLevel();
	governor.setFloor(entry);
	if (entry === 0 && xr.raised && governor.level() === XR_START_LEVEL) {
		governor.setLevel(0, now());
		xr.raised = false;
		publish(0, 'headset: shadows kept (budgeted scene)');
	} else if (entry > 0 && governor.level() < entry) {
		governor.setLevel(entry, now());
		xr.raised = true;
		publish(entry, 'headset: shadows off');
	}
}

/** A session began: judge by its rate, feed its frames, take the entry floor.
 * Exported for the suite (a headless page cannot present). @param {any} session @param {number} [hzOverride] */
export function startXRQuality(session, hzOverride) {
	if (xr.active && xr.session === session) return;
	xr.active = true;
	xr.session = session ?? null;
	xr.last = 0;
	xr.minScale = 1;
	xr.hz = Number(hzOverride ?? session?.frameRate) || 72;
	governor.setThresholds(xrThresholds(xr.hz));
	governor.forget();
	session?.addEventListener?.('frameratechange', () => {
		xr.hz = Number(session.frameRate) || xr.hz;
		governor.setThresholds(xrThresholds(xr.hz));
		governor.forget();
	});
	xr.raised = false;
	xr.before = governor.level();
	if (get(autoQuality) && gameForcedLevel === null) {
		// the floor HOLDS for the session: recovery must not switch shadows back on because
		// frames were fine without them — that is the flap the floor exists to prevent.
		// 46-media R1: a scene whose shadow is BUDGETED (shadowClaims) enters at full quality; the
		// ladder still takes shadows off when its frames cannot hold
		const entry = xrEntryLevel();
		governor.setFloor(entry);
		if (governor.level() < entry) {
			governor.setLevel(entry, now());
			xr.raised = true;
			publish(entry, 'headset: shadows off');
		}
	}
	const loop = (/** @type {number} */ t) => {
		if (!xr.active || xr.session !== session) return;
		session.requestAnimationFrame(loop);
		if (xr.last) noteXRFrame(t - xr.last, t);
		xr.last = t;
	};
	session?.requestAnimationFrame?.(loop);
}

/** One XR frame interval. Exported for the suite. @param {number} ms @param {number} [t] */
export function noteXRFrame(ms, t = now()) {
	if (!xr.active) return;
	// a scene load (a level hop in the headset) is not the scene being slow — see above
	if (sceneLoading()) {
		governor.forget();
		return;
	}
	governor.noteFrame(ms, t);
	if (t - lastDecideAt < DECIDE_EVERY_MS) return;
	lastDecideAt = t;
	decideNow(t);
}

/** The session ended: desktop thresholds, the entry floor handed back, and the eye buffer kept
 * at FULL scale for the next entry (crisp panel text). Exported for the suite. @param {any} [r] */
export function endXRQuality(r = get(globalRenderer)) {
	if (!xr.active) return;
	xr.active = false;
	xr.session = null;
	// 36 G1: a phone in a session (Cardboard) goes back to its own refresh-judged thresholds
	governor.setThresholds(phone ? phoneThresholds(phoneHz ?? 60) : null);
	governor.setFloor(0);
	governor.forget();
	// FULL resolution for the next entry, whatever this session needed (XR_FRAMEBUFFER_SCALE:
	// a lowered eye buffer blurred every panel's text); `minScale` stays as a reading only
	xr.nextScale = XR_FRAMEBUFFER_SCALE;
	try {
		// three refuses this while presenting; sessionend fires after it has stopped
		r?.xr?.setFramebufferScaleFactor?.(xr.nextScale);
	} catch {
		/* a renderer without XR */
	}
	if (xr.raised && get(autoQuality)) {
		governor.setLevel(xr.before, now());
		publish(xr.before, 'left the headset');
	}
	xr.raised = false;
}

/** For the suite and the stats plate. */
export function xrQualityDebug() {
	return { active: xr.active, hz: xr.hz, raised: xr.raised, minScale: xr.minScale, nextScale: xr.nextScale, floor: governor.floor(), thresholds: governor.thresholds(), level: governor.level() };
}

// ---- 33 G1: A PHONE ------------------------------------------------------------------------
// Decided once: a coarse pointer, no hover, a short screen side (isPhoneLike). Auto mode then
// starts at PHONE_START_LEVEL — shadows off, 72 % resolution, AO off — instead of drawing the
// first seconds of every scene at a phone's full pixel ratio and waiting to be told. With auto
// quality off nothing changes; a game's pinned Quality preset still wins (applyGameQuality).

/** @returns {boolean} */
function detectPhone() {
	try {
		if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
		return isPhoneLike({
			coarse: window.matchMedia('(pointer: coarse)').matches,
			hover: window.matchMedia('(hover: hover)').matches,
			minSide: Math.min(window.screen?.width ?? 0, window.screen?.height ?? 0)
		});
	} catch {
		return false;
	}
}
phone = detectPhone();
// 107: status judges this device the way the Statistics window does
setPhoneDevice(phone);
/** 68 V9: the export dialog's phone cap reads the same verdict the governor started from */
export function isPhoneDevice() {
	return phone;
}
// 36 G1: a phone is judged against a 60 Hz panel until its own frames say otherwise
if (phone) governor.setThresholds(phoneThresholds(60));
if (phone && get(autoQuality)) {
	governor.setLevel(PHONE_START_LEVEL, now());
	publish(PHONE_START_LEVEL, 'phone: a lighter start');
}

/** 33 G1: is this device judged as a phone (for the suite and the chip) */
export function phoneQuality() {
	return phone;
}

/** 36 G1: the refresh rate a phone is judged against (null = not yet measured / not a phone) */
export function phoneRefreshHz() {
	return phone ? phoneHz : null;
}

// 42 I12: the device preset takes hold LAST — after a phone's lighter start, which it overrides
// (a pinned level is never re-decided, so a start published after it would stick instead)
let presetSeen = false;
qualityPreset.subscribe((p) => {
	const name = p in QUALITY_PRESET_LEVELS ? p : 'auto';
	if (presetSeen) safeStorage.setItem('quality:preset', name);
	presetSeen = true;
	presetName = name;
	presetPin = QUALITY_PRESET_LEVELS[name] ?? null;
	applyPin(presetPin !== null ? 'quality preset: ' + name : 'quality preset: auto');
});
