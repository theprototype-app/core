// 95 SM1-SM3 — the moment buffer's state, as a LEAF (svelte/store + safeStorage), so the Play bar
// button, the settings row and the host component can read it without pulling the buffer (and its
// capture worker) into the boot graph. The buffer itself (momentBuffer.js) loads on the first Play.
import { writable, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';

/**
 * moment-capture-controls: the key of "Recording the last 10 s". A NEW key on purpose: 1.93 wrote
 * 'moment:record' = '1' on every load (nobody chose it), so that key cannot say what a person wants.
 */
export const MOMENT_SETTING_KEY = 'moment:lastSeconds';
const OLD_SETTING_KEY = 'moment:record';

function readSetting() {
	try {
		safeStorage.removeItem(OLD_SETTING_KEY);
		return safeStorage.getItem(MOMENT_SETTING_KEY) === '1';
	} catch {
		return false;
	}
}

/**
 * SM3: "Recording the last 10 s" — this device keeps a rolling 10 s of the game view while you
 * play (LOCAL, never replicated). Off = nothing is captured at all until the person starts a take.
 * DEFAULT OFF since moment-capture-controls (owner, 6 Dec 2026: "it seems to drain resources"). Measured
 * on a 4090 slot (ABAB, 10 s windows): no frame-rate cost at full speed (60 -> 60 fps; 0.04 ms of main
 * thread a frame, 15 view copies a second and their JPEG encodes on a worker, a few % of one core). With
 * the CPU throttled 4-6x the cost is small and uneven: one run lost 2 fps of 58 and 4 of 37 with the
 * buffer on, another was inside its own noise. Small, but paid by every Play session for something most
 * never use, and Start / Stop needs no buffer: so the default is ZERO cost until Start, and this switch
 * turns the last seconds back on for whoever wants F8.
 * @type {import('svelte/store').Writable<boolean>}
 */
export const momentRecording = writable(readSetting());
{
	let seen = false;
	momentRecording.subscribe((on) => {
		// only a CHANGE is written: a device that never chose keeps following the default
		if (!seen) return void (seen = true);
		try {
			safeStorage.setItem(MOMENT_SETTING_KEY, on ? '1' : '0');
		} catch {
			/* the setting still works for this visit */
		}
	});
}

/**
 * What the buffer is doing, published by momentBuffer.js (~2 Hz). `on` = the LAST-SECONDS buffer is
 * capturing now; `reason` = momentBlocker's word when it is not ('' when on); `seconds` = how much is kept.
 * moment-capture-controls: `canTake` = Start may be pressed now, `taking` = a take runs, `takeSeconds` /
 * `takeMax` = its clock and its limit (whole seconds).
 * @typedef {{on: boolean, reason: string, seconds: number, loaded: boolean, canTake?: boolean, taking?: boolean,
 *   takeSeconds?: number, takeMax?: number}} MomentStatus
 * @type {import('svelte/store').Writable<MomentStatus>}
 */
export const momentStatus = writable({
	on: false,
	reason: 'idle',
	seconds: 0,
	loaded: false,
	canTake: false,
	taking: false,
	takeSeconds: 0,
	takeMax: 0
});

/**
 * A LOCAL choice out of a short list, remembered on this device (never replicated, never in a file).
 * @template {string} T
 * @param {string} key @param {readonly T[]} values @param {T} fallback
 * @returns {import('svelte/store').Writable<T>}
 */
function localChoice(key, values, fallback) {
	/** @type {T} */
	let first = fallback;
	try {
		const v = /** @type {any} */ (safeStorage.getItem(key));
		if (values.includes(v)) first = v;
	} catch {
		/* the default */
	}
	const store = writable(first);
	let seen = false;
	store.subscribe((v) => {
		// only a CHANGE is written: a device that never chose keeps following the default
		if (!seen) return void (seen = true);
		if (!values.includes(v)) return store.set(fallback);
		try {
			safeStorage.setItem(key, v);
		} catch {
			/* the choice still holds for this visit */
		}
	});
	return store;
}

/**
 * moment-capture-controls: the GIF / MP4 quality preset (Small | Standard | High; momentCore
 * MOMENT_QUALITY_PRESETS says what each is) and the logo in the file (small = the mark, the default;
 * big = the mark and the address; off = none). Both LOCAL, remembered per device. The lists are spelled
 * here too so this leaf imports nothing (a unit row keeps them equal to momentCore's).
 */
export const MOMENT_QUALITY_KEY = 'moment:quality';
export const MOMENT_LOGO_KEY = 'moment:logo';
export const momentQuality = localChoice(
	MOMENT_QUALITY_KEY,
	/** @type {const} */ (['small', 'standard', 'high']),
	'standard'
);
export const momentLogo = localChoice(
	MOMENT_LOGO_KEY,
	/** @type {const} */ (['small', 'big', 'off']),
	'small'
);

/** the buffer's Start / Stop (momentBuffer.js sets it once it has loaded) @type {null | (() => boolean)} */
let takeHandler = null;
/** @param {null | (() => boolean)} fn */
export function setMomentTakeHandler(fn) {
	takeHandler = fn;
}
/**
 * START a take, or STOP the one that runs (the Play bar's record button, Shift+F8). A PERSON's press
 * only: no AI tool calls this (AI: no — recording what is on a person's screen is theirs to start).
 * @returns {boolean} something happened
 */
export function toggleMomentTake() {
	return takeHandler ? takeHandler() : false;
}

/** the Share a moment preview is open (it freezes the buffer while it is) */
export const momentOpen = writable(false);

/** 95 SM4: the first-use hint was seen on this device */
const HINT_KEY = 'moment:hintSeen';
export function momentHintSeen() {
	try {
		return safeStorage.getItem(HINT_KEY) === '1';
	} catch {
		return true;
	}
}
export function markMomentHintSeen() {
	try {
		safeStorage.setItem(HINT_KEY, '1');
	} catch {
		/* shown again next visit — harmless */
	}
}

/** open the preview of the LAST SECONDS (the Play bar button, F8, a pad's Select/View button) — only while that buffer records */
export function openMoment() {
	const s = get(momentStatus);
	if ((!s.on || s.taking) && !get(momentOpen)) return false;
	momentOpen.set(true);
	markMomentHintSeen();
	return true;
}

/** the key and the pad button that open it (one place: the shortcut list, the tooltip, the docs) */
export const MOMENT_KEY = 'F8';
export const MOMENT_PAD_BUTTON = 'GamepadSelect';
