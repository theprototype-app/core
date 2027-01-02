// 95 SM1 — THE MOMENT BUFFER'S PURE HALF: the rolling buffer of the last seconds of Play, the
// rules for when it may run at all, the trim and the resample that turns irregular captures into
// a file of the right length. Numbers in, numbers out (the frames are opaque payloads), so a unit
// suite pins it with a fake clock.
//
// What a frame is: one picture of the GAME VIEW (the canvas only — no editor UI, no chat, never
// anybody's voice or microphone), captured at a capped rate and size and kept COMPRESSED (a JPEG
// blob, about 30-60 KB at 640 px), so ten seconds cost a few MB rather than the ~140 MB the raw
// pixels would. The browser half (momentBuffer.js) does the capturing; this half decides which
// frames to keep and which to hand to the encoder.
import { capSize } from '../recording/videoExportCore.js';

/** how much Play the buffer keeps, seconds */
export const MOMENT_SECONDS = 10;
/** captures per second at most (a 60 Hz game is sampled, not copied) */
export const MOMENT_FPS = 15;
/** the long side of a kept frame, px (a phone keeps a smaller one) */
export const MOMENT_MAX_SIDE = 640;
export const MOMENT_PHONE_MAX_SIDE = 480;
/** the most the buffer may hold, bytes (the oldest frames go first past it) */
export const MOMENT_MAX_BYTES = 24 * 1024 * 1024;
/** the shortest and longest moment a person can trim to, seconds */
export const MOMENT_MIN_TRIM = 3;
export const MOMENT_MAX_TRIM = 10;
/** SM3: the frame-cost GUARD — past this mean main-thread cost per frame (ms, over FRAME_COST_WINDOW
 * frames) the buffer turns itself off for the visit. The TARGET is ≤ 1 ms on a desktop; a phone gets
 * the same line (its frame is ~16 ms too), a desktop a looser guard so a busy moment does not trip it. */
export const MOMENT_PHONE_GUARD_MS = 1;
export const MOMENT_DESKTOP_GUARD_MS = 2.5;
export const FRAME_COST_WINDOW = 120;
/** JPEG quality of a kept frame */
export const MOMENT_JPEG_QUALITY = 0.82;
/** a device reporting less memory than this (GB, navigator.deviceMemory) keeps no buffer */
export const MOMENT_MIN_DEVICE_GB = 4;

/**
 * @template T
 * @typedef {{t: number, bytes: number, data: T}} MomentFrame  `t` seconds on the caller's clock
 */

/**
 * The rolling buffer. `due(t)` says whether a capture is wanted now (the rate cap; a frame the app
 * did not render is the caller's business); `push` keeps a frame and evicts what fell out of the
 * window or over the byte cap, oldest first, through `onEvict` (so a blob URL or bitmap can be
 * released). Frames must arrive in time order; one older than the newest is dropped.
 * @template T
 * @param {{seconds?: number, fps?: number, maxBytes?: number, onEvict?: (f: MomentFrame<T>) => void}} [o]
 */
export function createMomentRing(o = {}) {
	const seconds = o.seconds ?? MOMENT_SECONDS;
	const fps = o.fps ?? MOMENT_FPS;
	const maxBytes = o.maxBytes ?? MOMENT_MAX_BYTES;
	const onEvict = o.onEvict;
	/** @type {MomentFrame<T>[]} */
	let frames = [];
	let bytes = 0;
	/** when the last capture was ASKED for (a capture in flight counts, or slow encodes double up) */
	let lastDue = -Infinity;
	// 8 % slack: a 60 Hz display sampled at 15 fps takes every 4th frame, not every 5th on jitter
	const gap = (1 / fps) * 0.92;

	/** @param {number} cutoff */
	function evictBefore(cutoff) {
		while (frames.length && (frames[0].t < cutoff || bytes > maxBytes)) {
			const f = /** @type {MomentFrame<T>} */ (frames.shift());
			bytes -= f.bytes;
			onEvict?.(f);
		}
	}
	return {
		seconds,
		fps,
		/** is a capture wanted at `t`? Marks it asked when it is. @param {number} t */
		due(t) {
			if (t - lastDue < gap) return false;
			lastDue = t;
			return true;
		},
		/** keep a frame @param {MomentFrame<T>} f @returns {boolean} kept */
		push(f) {
			const last = frames[frames.length - 1];
			if (!(Number.isFinite(f.t) && f.bytes >= 0) || (last && f.t < last.t)) {
				onEvict?.(f);
				return false;
			}
			frames.push(f);
			bytes += f.bytes;
			evictBefore(f.t - seconds);
			return true;
		},
		/** drop frames older than the window as of `t` (a quiet stretch still ages the buffer) @param {number} t */
		age(t) {
			evictBefore(t - seconds);
		},
		/** a copy of the kept frames, oldest first */
		frames() {
			return frames.slice();
		},
		/** seconds between the first and the last kept frame */
		span() {
			return frames.length > 1 ? frames[frames.length - 1].t - frames[0].t : 0;
		},
		bytes: () => bytes,
		count: () => frames.length,
		/** forget everything (Play ended, the setting went off) */
		clear() {
			const old = frames;
			frames = [];
			bytes = 0;
			lastDue = -Infinity;
			for (const f of old) onEvict?.(f);
		},
		/** hand the frames over and forget them WITHOUT evicting (the preview owns them now) */
		take() {
			const out = frames;
			frames = [];
			bytes = 0;
			lastDue = -Infinity;
			return out;
		}
	};
}

/**
 * Why the buffer may not run right now, or '' when it may. The ORDER is the answer a person
 * sees first, so the most permanent reason leads.
 * @param {{playing: boolean, vr: boolean, player: boolean, sceneAllows: boolean, setting: boolean,
 *   lowMemory: boolean, slow?: boolean, capture?: boolean, taking?: boolean}} s
 *   `player` = a published game's player (an embed, an export, the /play page); `capture` = the
 *   browser can copy the canvas at all; `slow` = the frame-cost guard tripped on this device; `taking` = a
 *   take the person started with Start is running (or is being asked for)
 * @returns {string}
 */
export function momentBlocker(s) {
	if (s.player && !s.sceneAllows) return 'player';
	// moment-capture-controls: a take the person STARTED needs no always-on buffer, and is theirs to run on a
	// slow or small device (it gets the short limits instead: takeLimits)
	if (!s.setting && !s.taking) return 'setting';
	if (s.capture === false) return 'browser';
	if (!s.taking) {
		if (s.lowMemory) return 'memory';
		if (s.slow) return 'slow';
	}
	if (s.vr) return 'vr';
	if (!s.playing) return 'idle';
	return '';
}

/** may this person start a take right now? (the same facts, the always-on setting aside) @param {Parameters<typeof momentBlocker>[0]} s */
export const canTakeMoment = (s) => momentBlocker({ ...s, setting: true, taking: true }) === '';

/** the sentence for a blocker: momentText.js (a leaf, so the settings row does not pull this module into the boot) */
export { momentBlockerText } from './momentText.js';

/** does this device report too little memory for the buffer? @param {any} nav a navigator-like */
export function isLowMemory(nav) {
	const gb = Number(nav?.deviceMemory);
	return Number.isFinite(gb) && gb > 0 && gb < MOMENT_MIN_DEVICE_GB;
}

/**
 * The size a kept frame is drawn at: the drawing buffer's aspect, the long side capped, even
 * dimensions (the video encoders want them).
 * @param {number} w @param {number} h @param {boolean | number} [phone] a phone (its 480 px), or the long side itself
 * @returns {{w: number, h: number}}
 */
export function momentFrameSize(w, h, phone = false) {
	const even = (/** @type {number} */ n) => Math.max(2, Math.round(n / 2) * 2);
	const size = { w: even(w > 0 ? w : 1280), h: even(h > 0 ? h : 720) };
	const side = typeof phone === 'number' ? phone : phone ? MOMENT_PHONE_MAX_SIDE : MOMENT_MAX_SIDE;
	const c = capSize(size, side);
	// capSize rounds each side on its own: keep both even (the video encoders want them)
	return { w: even(c.w), h: even(c.h) };
}

/**
 * A trim, clamped: inside [0, total], at most MOMENT_MAX_TRIM long and at least MOMENT_MIN_TRIM
 * (or all of it, when less than that was recorded). `end` wins a tie: dragging the end handle
 * pushes the start along, dragging the start pushes the end.
 * @param {number} total seconds recorded @param {number} start @param {number} end
 * @param {'start'|'end'} [moved] which handle moved (the other one gives way)
 * @param {number} [maxLen] the longest trim (a take's is its own limit; the last-seconds moment's 10 s)
 * @returns {{start: number, end: number}}
 */
export function clampTrim(total, start, end, moved = 'end', maxLen = MOMENT_MAX_TRIM) {
	const T = Math.max(0, Number(total) || 0);
	const min = Math.min(MOMENT_MIN_TRIM, T);
	const max = Math.min(maxLen > 0 ? maxLen : MOMENT_MAX_TRIM, T);
	let s = Math.min(T, Math.max(0, Number(start) || 0));
	let e = Math.min(T, Math.max(0, Number.isFinite(Number(end)) ? Number(end) : T));
	if (moved === 'start') {
		if (e - s < min) e = Math.min(T, s + min);
		if (e - s < min) s = e - min;
		if (e - s > max) e = s + max;
	} else {
		if (e - s < min) s = Math.max(0, e - min);
		if (e - s < min) e = s + min;
		if (e - s > max) s = e - max;
	}
	const r = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
	return { start: r(Math.max(0, s)), end: r(Math.min(T, e)) };
}

/** the default trim: the LAST `maxLen` seconds (the moment just happened; a take = all of it) @param {number} total @param {number} [maxLen] */
export function defaultTrim(total, maxLen = MOMENT_MAX_TRIM) {
	return clampTrim(total, total - maxLen, total, 'end', maxLen);
}

/**
 * The file's frames: output frame i shows the moment start + i / fps, i.e. the LATEST kept frame
 * at or before it (a capture the game was too slow to make repeats the one before), so the file
 * plays for exactly the trimmed length at the game's own speed whatever the capture rate did.
 * @param {number[]} times kept frames' times, seconds from the first kept frame, ascending
 * @param {number} start @param {number} end seconds, same clock @param {number} fps the file's rate
 * @returns {number[]} an index into `times` per output frame
 */
export function resampleFrames(times, start, end, fps) {
	if (!times.length || !(fps > 0) || !(end > start)) return [];
	const n = Math.max(1, Math.round((end - start) * fps));
	/** @type {number[]} */
	const out = [];
	let j = 0;
	for (let i = 0; i < n; i++) {
		const at = start + i / fps + 1e-6;
		while (j + 1 < times.length && times[j + 1] <= at) j++;
		out.push(j);
	}
	return out;
}

/** `Moment 2026-11-19 14-03-22.gif` @param {Date} when @param {string} ext */
export function momentFileName(when, ext) {
	const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
	return `Moment ${when.getFullYear()}-${p(when.getMonth() + 1)}-${p(when.getDate())} ${p(when.getHours())}-${p(when.getMinutes())}-${p(when.getSeconds())}.${ext}`;
}

/**
 * The frame-cost meter: a rolling mean and the worst of the last `n` per-frame costs (ms) the
 * buffer added to the main thread. SM3's budget reads it (≤ 1 ms on desktop).
 * @param {number} [n]
 */
export function createCostMeter(n = 120) {
	/** @type {number[]} */
	const ring = [];
	let total = 0;
	let samples = 0;
	return {
		/** @param {number} ms */
		add(ms) {
			if (!Number.isFinite(ms) || ms < 0) return;
			ring.push(ms);
			total += ms;
			samples++;
			if (ring.length > n) total -= /** @type {number} */ (ring.shift());
		},
		mean: () => (ring.length ? total / ring.length : 0),
		max: () => (ring.length ? Math.max(...ring) : 0),
		/** the p95 of the window */
		p95() {
			if (!ring.length) return 0;
			const s = ring.slice().sort((a, b) => a - b);
			return s[Math.min(s.length - 1, Math.floor(s.length * 0.95))];
		},
		samples: () => samples,
		reset() {
			ring.length = 0;
			total = 0;
			samples = 0;
		}
	};
}

/**
 * 102b-sound: the part of the moment's sound a file of `seconds` from `start` plays (t = 0 at the first
 * kept frame), silence-padded. Pure.
 * @param {{sampleRate: number, channels: Float32Array[]} | null | undefined} audio @param {number} start @param {number} seconds
 */
export function momentAudioSlice(audio, start, seconds) {
	if (!audio || !audio.channels.length || !(seconds > 0)) return null;
	const rate = audio.sampleRate;
	const from = Math.max(0, Math.round(start * rate));
	const n = Math.round(seconds * rate);
	const channels = audio.channels.map((ch) => {
		const out = new Float32Array(n);
		out.set(ch.subarray(from, Math.min(ch.length, from + n)));
		return out;
	});
	return { sampleRate: rate, channels };
}

// ---------------------------------------------------------------------------------------------------
// moment-capture-controls (owner, 6 Dec 2026): START / STOP takes, quality presets, the logo.

/**
 * A TAKE: the person presses Start, the view is recorded until Stop — or until one of these, whichever
 * comes first. 60 s because that is the longest clip the export dialog writes anywhere (recordingCore
 * MAX_DURATION) and what a chat or a social post takes. The byte cap is the MEMORY bound, counted in kept
 * JPEG bytes: a frame is 4 KB (a flat picture, measured: 3.3 MB for 60 s at Standard) to about 60 KB (a
 * busy one) at Standard, so 60 s is at most ~55 MB there; High keeps 2.25x the pixels at twice the rate,
 * up to ~240 MB for a busy minute — the 160 MB cap is what stops THAT take (at about 40 s) and nothing else.
 * A phone (or a device short of memory) gets 20 s — the phone export limit (videoExportCore
 * PHONE_MAX_SECONDS) — and 48 MB.
 */
export const TAKE_MAX_SECONDS = 60;
export const TAKE_MAX_BYTES = 160 * 1024 * 1024;
export const TAKE_PHONE_MAX_SECONDS = 20;
export const TAKE_PHONE_MAX_BYTES = 48 * 1024 * 1024;
/** a GIF longer than this is refused (it is hundreds of MB to write and nobody's chat plays it): MP4 instead */
export const MOMENT_GIF_MAX_SECONDS = 20;

/** @param {boolean} [small] a phone, or a device short of memory @returns {{seconds: number, bytes: number}} */
export function takeLimits(small = false) {
	return small
		? { seconds: TAKE_PHONE_MAX_SECONDS, bytes: TAKE_PHONE_MAX_BYTES }
		: { seconds: TAKE_MAX_SECONDS, bytes: TAKE_MAX_BYTES };
}

/**
 * Has a running take reached a limit? '' = no, 'time' | 'size' = it stops now.
 * @param {number} seconds since Start @param {number} bytes kept @param {{seconds: number, bytes: number}} limits
 * @returns {'' | 'time' | 'size'}
 */
export function takeFull(seconds, bytes, limits) {
	if (seconds >= limits.seconds - 1e-6) return 'time';
	if (bytes >= limits.bytes) return 'size';
	return '';
}

/** why a take ended, in words ('' for the person's own Stop) @param {string} why @param {number} seconds */
export function takeEndText(why, seconds) {
	const s = Math.round(seconds);
	if (why === 'time') return `Stopped at ${s} s: the longest clip.`;
	if (why === 'size') return `Stopped after ${s} s: the clip reached the memory limit.`;
	if (why === 'ended') return 'Play ended, so the recording stopped.';
	return '';
}

/** `0:07` @param {number} seconds */
export function takeClock(seconds) {
	const s = Math.max(0, Math.floor(seconds));
	return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

/**
 * QUALITY PRESETS (remembered per device: momentStores `momentQuality`). One row says what is CAPTURED
 * (long side, rate, JPEG quality, the last-seconds buffer's byte cap) and what each file is written at;
 * `video.bpp` / `video.floor` are the MP4's bitrate: bits per pixel per frame, and the least it gets
 * (momentVideoBitrate; `quality` is the matching recordingCore step for the still formats and estimates).
 * STANDARD IS WHAT 1.93 WROTE (0.1 bpp, 500 kbit/s at least). A file is never bigger or faster than its capture (momentOutputPlan).
 */
export const MOMENT_QUALITIES = /** @type {readonly ('small' | 'standard' | 'high')[]} */ (
	Object.freeze(['small', 'standard', 'high'])
);
export const MOMENT_QUALITY_PRESETS = Object.freeze({
	small: Object.freeze({
		label: 'Small',
		side: 480,
		fps: 10,
		jpeg: 0.72,
		rollBytes: 16 * 1024 * 1024,
		gif: Object.freeze({ side: 360, fps: 10 }),
		video: Object.freeze({ side: 480, fps: 10, quality: 'low', bpp: 0.07, floor: 250_000 })
	}),
	standard: Object.freeze({
		label: 'Standard',
		side: MOMENT_MAX_SIDE,
		fps: MOMENT_FPS,
		jpeg: MOMENT_JPEG_QUALITY,
		rollBytes: MOMENT_MAX_BYTES,
		gif: Object.freeze({ side: 640, fps: 15 }),
		video: Object.freeze({ side: 640, fps: 15, quality: 'medium', bpp: 0.1, floor: 500_000 })
	}),
	high: Object.freeze({
		label: 'High',
		side: 960,
		fps: 30,
		jpeg: 0.88,
		rollBytes: 64 * 1024 * 1024,
		gif: Object.freeze({ side: 720, fps: 20 }),
		video: Object.freeze({ side: 960, fps: 30, quality: 'high', bpp: 0.2, floor: 1_000_000 })
	})
});

/** @param {unknown} v @returns {'small' | 'standard' | 'high'} */
export function coerceMomentQuality(v) {
	return /** @type {any} */ (MOMENT_QUALITIES.includes(/** @type {any} */ (v)) ? v : 'standard');
}

/**
 * What the buffer captures at a preset. A phone keeps its small frame and its rate whatever the preset
 * says (480 px, 640 at High; at most 15 fps): the preset then only picks the file.
 * @param {unknown} quality @param {boolean} [phone]
 * @returns {{side: number, fps: number, jpeg: number, rollBytes: number}}
 */
export function momentCapturePlan(quality, phone = false) {
	const q = coerceMomentQuality(quality);
	const p = MOMENT_QUALITY_PRESETS[q];
	if (!phone) return { side: p.side, fps: p.fps, jpeg: p.jpeg, rollBytes: p.rollBytes };
	return {
		side: Math.min(p.side, q === 'high' ? 640 : MOMENT_PHONE_MAX_SIDE),
		fps: Math.min(p.fps, MOMENT_FPS),
		jpeg: p.jpeg,
		rollBytes: Math.min(p.rollBytes, MOMENT_MAX_BYTES)
	};
}

/**
 * An MP4's target bitrate at a preset, bits/s: bits per pixel per frame, never under the preset's floor
 * (a small quiet picture still gets enough to look right) nor over 25 Mbit/s.
 * @param {{w: number, h: number}} size @param {number} fps @param {unknown} quality
 */
export function momentVideoBitrate(size, fps, quality) {
	const v = MOMENT_QUALITY_PRESETS[coerceMomentQuality(quality)].video;
	return Math.round(Math.min(25_000_000, Math.max(v.floor, size.w * size.h * fps * v.bpp)));
}

/**
 * What a file is written at: the preset's size and rate for the format, never above what was captured
 * (`limited` = the preset asks for more than this capture has: it applies from the next capture).
 * @param {unknown} quality @param {string} format 'gif' | 'mp4'
 * @param {{w: number, h: number, fps: number}} captured
 * @returns {{size: {w: number, h: number}, fps: number, quality: 'low' | 'medium' | 'high', limited: boolean, bitrate: number}}
 *   `bitrate` = the MP4's target, bits/s (0 for a GIF)
 */
export function momentOutputPlan(quality, format, captured) {
	const q = coerceMomentQuality(quality);
	const p = MOMENT_QUALITY_PRESETS[q];
	const want = format === 'gif' ? p.gif : p.video;
	const long = Math.max(captured.w, captured.h);
	const size = momentFrameSize(captured.w, captured.h, Math.min(want.side, long));
	const fps = Math.min(want.fps, captured.fps > 0 ? captured.fps : want.fps);
	const bitrate = format === 'gif' ? 0 : momentVideoBitrate(size, fps, q);
	return {
		size,
		fps,
		quality: /** @type {any} */ (p.video.quality),
		limited: want.side > long + 1 || want.fps > fps,
		bitrate
	};
}

/**
 * THE LOGO in a moment's file, bottom-right like a game export's badge: 'small' = the mark alone (the
 * default), 'big' = the mark and the address people can type, 'off' = none (the person's own choice).
 */
export const MOMENT_LOGOS = Object.freeze(['small', 'big', 'off']);
/** the words of the Big label for a scene with no share link of its own: where the clip was made */
export const MOMENT_LOGO_LABEL = 'theprototype.app';
/** the longest name the Big label writes (code points; a longer one ends in an ellipsis) */
export const MOMENT_LOGO_LABEL_MAX = 32;

/** a name as one short line: no control, direction or zero-width characters @param {unknown} v @returns {string} */
function labelText(v) {
	if (typeof v !== 'string') return '';
	const points = [...v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim()];
	return points.length > MOMENT_LOGO_LABEL_MAX ? points.slice(0, MOMENT_LOGO_LABEL_MAX - 1).join('').trimEnd() + '\u2026' : points.join('');
}

/**
 * THE WORDS OF THE BIG LABEL: the scene's own share link name when it has one, else MOMENT_LOGO_LABEL. Pure, and it
 * asks nobody: `known` is what the app already holds when the file is made, in this order:
 *   `published`  what was last published from this scene (exportStores.publishedLink): its title, counted only with a link
 *   `exported`   an exported or embedded game's own title (exportBoot.exportConfig.title)
 *   `opened`     a game opened from its share page and not yet saved as one's own: the name that page shows
 * @param {{published?: {title?: unknown, playUrl?: unknown, pageUrl?: unknown} | null, exported?: unknown, opened?: unknown} | null} [known]
 * @returns {string}
 */
export function momentLogoLabel(known) {
	const p = known?.published;
	const linked = !!p && [p.playUrl, p.pageUrl].some((u) => typeof u === 'string' && u.trim() !== '');
	return (linked && labelText(p?.title)) || labelText(known?.exported) || labelText(known?.opened) || MOMENT_LOGO_LABEL;
}
/** the one advice line beside Remove logo */
export const MOMENT_LOGO_ADVICE = 'The logo shows people who see your clip where it was made.';

/** @param {unknown} v @returns {'small' | 'big' | 'off'} */
export function coerceMomentLogo(v) {
	return /** @type {any} */ (MOMENT_LOGOS.includes(/** @type {any} */ (v)) ? v : 'small');
}

/**
 * Where the logo goes in a w x h frame: a pill at the bottom-right, its height 9 % of the short side
 * (14 px at least, so the mark reads in a 360 px GIF), the mark inside it, the label after the mark.
 * Pure: `textWidth(fontPx)` measures the label (`label` = its words, for the estimate without one). `text.max` is
 * the room the words have inside the pill: a painter squeezes a longer line into it. null = no logo.
 * @param {number} w @param {number} h @param {unknown} mode @param {(fontPx: number) => number} [textWidth] @param {string} [label]
 * @returns {null | {pill: {x: number, y: number, w: number, h: number, r: number}, mark: {x: number, y: number, size: number},
 *   text: null | {x: number, y: number, font: number, max: number}}}
 */
export function momentLogoLayout(w, h, mode, textWidth, label = MOMENT_LOGO_LABEL) {
	const m = coerceMomentLogo(mode);
	if (m === 'off' || !(w > 0 && h > 0)) return null;
	const ph = Math.max(14, Math.round(Math.min(w, h) * 0.09));
	const margin = Math.max(4, Math.round(ph * 0.4));
	const pad = Math.round(ph * 0.22);
	const size = ph - 2 * pad;
	const font = Math.max(8, Math.round(ph * 0.46));
	const gap = Math.round(ph * 0.2);
	const tw =
		m === 'big'
			? Math.ceil(textWidth ? textWidth(font) : font * 0.6 * [...label].length)
			: 0;
	const pw = Math.min(
		w - 2 * margin,
		m === 'big' ? pad + size + gap + tw + Math.round(pad * 1.6) : ph
	);
	const x = w - margin - pw;
	const y = h - margin - ph;
	const markX = m === 'big' ? x + pad : x + (pw - size) / 2;
	return {
		pill: { x, y, w: pw, h: ph, r: ph / 2 },
		mark: { x: markX, y: y + pad, size },
		text: m === 'big' ? { x: x + pad + size + gap, y: y + ph / 2, font, max: Math.max(1, pw - (pad + size + gap) - Math.round(pad * 1.6)) } : null
	};
}
