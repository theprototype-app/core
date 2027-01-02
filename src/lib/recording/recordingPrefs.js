// 36-share (B13) — the recorder's options and their clamps (imports nothing). boot-diet-196: split out of
// recordingCore.js (which re-exports all of it) so a page boots only this half: the Recording dialog's stored
// options are read at boot (recordingStores); the camera paths, sizes, bitrate and container load with the recorder.

/** output sizes. `viewport` = whatever the canvas is (even dimensions, long side ≤ 3840) */
export const RESOLUTIONS = Object.freeze([
	{ id: 'viewport', label: 'Viewport size', w: 0, h: 0 },
	{ id: 'vertical', label: 'Phone 9:16 (1080 × 1920)', w: 1080, h: 1920 },
	{ id: 'square', label: 'Square (1080 × 1080)', w: 1080, h: 1080 },
	{ id: '720p', label: 'HD (1280 × 720)', w: 1280, h: 720 },
	{ id: '1080p', label: 'Full HD (1920 × 1080)', w: 1920, h: 1080 },
	{ id: '4k', label: '4K UHD (3840 × 2160)', w: 3840, h: 2160 },
	// 65 M4: small sizes for GIF / WebP loops, where every pixel is bytes
	{ id: '480p', label: 'Small (854 × 480)', w: 854, h: 480 },
	{ id: 'square480', label: 'Small square (480 × 480)', w: 480, h: 480 }
]);
export const FPS_CHOICES = Object.freeze([12, 15, 24, 25, 30, 50, 60]);
/** 65 M4 (ships in 68 V9): what the file is */
export const EXPORT_FORMATS = Object.freeze(['mp4', 'webm', 'gif', 'webp', 'png']);
/** bits per pixel per frame — × w × h × fps = the encoder's target bitrate */
export const QUALITY_BPP = Object.freeze({ low: 0.05, medium: 0.1, high: 0.2 });
export const MIN_DURATION = 1;
export const MAX_DURATION = 60;

/** @typedef {{mode: 'turntable'|'flythrough'|'timeline', target: 'selection'|'scene', resolution: string, fps: number,
 *   duration: number, quality: 'low'|'medium'|'high', revolutions: number, direction: 'cw'|'ccw',
 *   frame: boolean, hideHelpers: boolean, format: string, sequence: string, transparent: boolean, sound: boolean, captions: boolean, captionsFile: boolean}} RecordingPrefs
 * (102b-sound: `sound` = put the scene's own sound in an MP4 / WebM — music and sound effects, never voices or a mic;
 *  77 C1: `captions` = burn the on-screen captions and the sequence's subtitles into the frames) */

/** @type {RecordingPrefs} */
export const DEFAULT_RECORDING_PREFS = Object.freeze({
	mode: 'turntable',
	target: 'selection',
	resolution: '720p',
	fps: 30,
	duration: 8,
	quality: 'medium',
	revolutions: 1,
	direction: 'ccw',
	frame: true,
	hideHelpers: true,
	// 65 M4
	format: 'mp4',
	sequence: '',
	transparent: false,
	// 102b-sound
	sound: true,
	// 77 C1
	captions: true,
	// 77 K6: a .vtt of the sequence's captions beside a timeline export, on the file's clock
	captionsFile: false
});

/** Typed, clamped prefs from whatever was stored (unknown keys dropped). @param {any} raw @returns {RecordingPrefs} */
export function coerceRecordingPrefs(raw) {
	const r = raw && typeof raw === 'object' ? raw : {};
	const d = DEFAULT_RECORDING_PREFS;
	/** @param {any} v @param {boolean} def */
	const bool = (v, def) => (typeof v === 'boolean' ? v : def);
	const num = Number(r.duration);
	const revs = Number(r.revolutions);
	return {
		mode: r.mode === 'flythrough' || r.mode === 'timeline' ? r.mode : 'turntable',
		target: r.target === 'scene' ? 'scene' : 'selection',
		resolution: RESOLUTIONS.some((x) => x.id === r.resolution) ? r.resolution : d.resolution,
		fps: FPS_CHOICES.includes(Number(r.fps)) ? Number(r.fps) : d.fps,
		duration: Number.isFinite(num) ? Math.min(MAX_DURATION, Math.max(MIN_DURATION, Math.round(num * 10) / 10)) : d.duration,
		quality: r.quality in QUALITY_BPP ? r.quality : d.quality,
		revolutions: Number.isFinite(revs) ? Math.min(4, Math.max(0.25, Math.round(revs * 4) / 4)) : d.revolutions,
		direction: r.direction === 'cw' ? 'cw' : 'ccw',
		frame: bool(r.frame, d.frame),
		hideHelpers: bool(r.hideHelpers, d.hideHelpers),
		format: EXPORT_FORMATS.includes(r.format) ? r.format : d.format,
		sequence: typeof r.sequence === 'string' ? r.sequence.slice(0, 200) : d.sequence,
		transparent: bool(r.transparent, d.transparent),
		sound: bool(r.sound, d.sound),
		// 77 C1: burn the on-screen captions (subtitles + the caption bus) into the frames
		captions: bool(r.captions, d.captions),
		captionsFile: bool(r.captionsFile, d.captionsFile)
	};
}
