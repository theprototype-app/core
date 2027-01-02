// 102b-sound (row 2) — THE FRAME-EXACT EXPORT'S SOUND, the pure half: where each sound of a take lands on
// the FILE's clock. Numbers in, numbers out, so a unit suite pins it.
//
// A frame-exact export (offlineRender.js) is not real time — a 4K frame can take a second to draw — so
// the sound cannot be listened to while it renders. It is rendered OFFLINE instead, to the same
// timeline the frames follow:
//   - the timeline's audio clips (a timeline take): file time f shows timeline time start + f (looping
//     or holding at the end, exactly as frameClock.timelineTime poses the frames), or, for Film's chosen
//     shots, the ranges back to back (frameClock.rangeTime)
//   - the scene's music track, when it is playing here: from the point of the loop you hear when the
//     export starts, looped for the length of the file
// Sounds that a flow or a module plays on its own clock are not in a frame-exact file (the world motion
// that runs on its own clock is not frame-exact either, the export's own rule); the live recorder and
// moments carry those.

import { needsMix, gainEnvelope, voiceSpans } from '../cut/mixCore.js';

/**
 * @typedef {{sound: string, gain: number, at: number, offset: number, dur: number, env?: number[][]}} PlacedSound
 *   `at` seconds into the file, `offset` seconds into the sound, `dur` seconds played; `env` (77 K4) =
 *   the level as [file seconds, gain] breakpoints when the item has fades, a volume curve or ducking
 *   (then `gain` is 1 and the envelope holds it)
 * @typedef {{at: number, len: number, tl: number}} Segment  file [at, at+len) shows timeline [tl, tl+len)
 */

/**
 * The stretches of the file and the timeline time each one shows.
 * @param {{duration?: number, start?: number, loop?: boolean}} seq @param {number} seconds the file's length
 * @param {number[][] | null} [ranges] Film's chosen shots, filmed back to back
 * @returns {Segment[]}
 */
export function timelineSegments(seq, seconds, ranges) {
	/** @type {Segment[]} */
	const out = [];
	if (!(seconds > 0)) return out;
	if (ranges && ranges.length) {
		let at = 0;
		for (const [a, b] of ranges) {
			const len = Math.min(Math.max(0, b - a), seconds - at);
			if (len > 0) out.push({ at, len, tl: a });
			at += Math.max(0, b - a);
			if (at >= seconds) break;
		}
		return out;
	}
	const dur = Math.max(0, Number(seq.duration) || 0);
	if (!(dur > 0)) return out;
	const start = Number(seq.start) || 0;
	if (!seq.loop) {
		const tl = Math.min(dur, Math.max(0, start));
		const len = Math.min(seconds, dur - tl);
		if (len > 0) out.push({ at: 0, len, tl });
		return out; // past the end the frames hold the last moment: no sound
	}
	let at = 0;
	let tl = ((start % dur) + dur) % dur;
	// a guard on the count: a very short loop over a long file is still a bounded list
	for (let n = 0; at < seconds - 1e-9 && n < 10000; n++) {
		const len = Math.min(dur - tl, seconds - at);
		out.push({ at, len, tl });
		at += len;
		tl = 0;
	}
	return out;
}

/**
 * Every audio clip of a timeline placed on the file's clock (unmuted audio tracks, items with a sound).
 * A clip plays from its start for its window, cut at the window's end — the live player's rule.
 * @param {{tracks?: any[], duration?: number, start?: number, loop?: boolean}} seq @param {number} seconds
 * @param {number[][] | null} [ranges] @returns {PlacedSound[]}
 */
export function planTimelineAudio(seq, seconds, ranges) {
	/** @type {PlacedSound[]} */
	const out = [];
	/** @type {{track: any, item: any, sound: string}[]} */
	const items = [];
	for (const track of seq?.tracks ?? []) {
		if (track?.muted) continue;
		if (track?.kind === 'audio') {
			for (const item of track.items ?? []) if (item?.sound && Number(item.dur) > 0) items.push({ track, item, sound: item.sound });
		} else if (track?.kind === 'video') {
			// 77 K4: a video clip's own sound (the live player's startClipAudio), stills and silenced clips aside
			for (const item of track.items ?? [])
				if (item?.src && item.media !== 'image' && Number(item.dur) > 0 && !(Number(item.gain) <= 0)) items.push({ track, item, sound: item.src });
		}
	}
	if (!items.length) return out;
	const spans = voiceSpans(seq);
	for (const seg of timelineSegments(seq, seconds, ranges)) {
		const end = seg.tl + seg.len;
		for (const { track, item, sound } of items) {
			const a = Math.max(item.t, seg.tl);
			const b = Math.min(item.t + item.dur, end);
			if (b - a <= 1e-6) continue;
			const at = seg.at + (a - seg.tl);
			// 77: `in` = where the source starts (a split's right half, a trimmed clip), as the live player plays it
			/** @type {PlacedSound} */
			const p = { sound, gain: Number.isFinite(Number(item.gain)) ? Number(item.gain) : 1, at, offset: a - item.t + (Number(item.in) || 0), dur: b - a };
			if (needsMix(track, item)) {
				p.gain = 1;
				p.env = gainEnvelope(seq, track, item, a, b, spans).map(([t, g]) => [at + (t - a), g]);
			}
			out.push(p);
		}
	}
	return out.sort((x, y) => x.at - y.at);
}

/**
 * The scene music under a take: one looping bed from the phase heard when the export starts.
 * @param {{hash?: string | null, playing?: boolean, startedAt?: number}} music the shared music state
 * @param {number} gain what this listener hears it at (shared volume x local volume x music bus), 0 = none
 * @param {number} nowMs the session clock now @param {number} bufferSeconds the track's length
 * @returns {{sound: string, gain: number, offset: number} | null}
 */
export function planMusicBed(music, gain, nowMs, bufferSeconds) {
	if (!music?.hash || !music.playing || !(gain > 0) || !(bufferSeconds > 0)) return null;
	const phase = (((nowMs - (music.startedAt || nowMs)) / 1000) % bufferSeconds + bufferSeconds) % bufferSeconds;
	return { sound: music.hash, gain, offset: phase };
}
