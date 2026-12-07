import { sayCall } from '../agent/toolFamilies.js'; // result-hints-profile
// 110-tour: a guided tour as a sequence — the pure part (no stores), unit-tested. It rides the timeline chunk
// (timelineRun.js, timelineShow.js), so it adds no build file.
//   create_sequence {tour: [{camera, caption?, hold?, glide?}]} turns the stops into ordinary tracks:
//     "Tour"           camera shots: each stop HELD for `hold` s, then a smooth glide to the next stop for `glide` s
//     "Tour captions"  one text beat per stop (a caption with no sound: a title everyone watching sees)
//     "Tour stops"     one event per stop, named stop-1, stop-2, ... (show_timeline {stop: n} jumps there)
//   Nothing new is stored: the stops are read back from the "stop-n" events (tourStops).

export const TOUR_MAX_STOPS = 12;
export const TOUR_HOLD = 3;
export const TOUR_GLIDE = 2;

/**
 * @param {any} tour the stops
 * @returns {{problem: string} | {problem: null, tracks: any[], stops: {n: number, t: number, camera: string, caption: string}[], duration: number}}
 */
export function tourTracks(tour) {
	if (!Array.isArray(tour) || !tour.length) return { problem: 'tour: a list of stops, each {camera, caption?, hold?, glide?}' };
	if (tour.length > TOUR_MAX_STOPS) return { problem: 'tour: at most ' + TOUR_MAX_STOPS + ' stops' };
	const shots = [];
	const beats = [];
	const marks = [];
	const stops = [];
	let t = 0;
	for (let i = 0; i < tour.length; i++) {
		const s = tour[i];
		const where = 'tour[' + i + ']';
		if (!s || typeof s !== 'object') return { problem: where + ': a stop is {camera, caption?, hold?, glide?}' };
		const camera = typeof s.camera === 'string' ? s.camera.trim() : '';
		if (!camera) return { problem: where + '.camera: a camera object (uuid or name); ' + sayCall('create_objects', ' {type: "camera", position, lookAt}') + ' makes one' };
		const hold = s.hold === undefined ? TOUR_HOLD : Number(s.hold);
		if (!Number.isFinite(hold) || hold < 0.5 || hold > 60) return { problem: where + '.hold: seconds at the stop, 0.5 to 60 (default ' + TOUR_HOLD + ')' };
		const last = i === tour.length - 1;
		const glide = last ? 0 : s.glide === undefined ? TOUR_GLIDE : Number(s.glide);
		if (!Number.isFinite(glide) || glide < 0 || glide > 30) return { problem: where + '.glide: seconds to the next stop, 0 to 30 (default ' + TOUR_GLIDE + ')' };
		const caption = s.caption === undefined || s.caption === null ? '' : String(s.caption).replace(/\s+/g, ' ').trim().slice(0, 200);
		shots.push({ t: r3(t), dur: r3(hold), camera });
		if (caption) beats.push({ t: r3(t), dur: r3(hold), caption });
		marks.push({ t: r3(t), name: 'stop-' + (i + 1) });
		stops.push({ n: i + 1, t: r3(t), camera, caption });
		if (!last && glide > 0) shots.push({ t: r3(t + hold), dur: r3(glide), camera, to: String(tour[i + 1]?.camera ?? '').trim(), ease: 'smooth' });
		t += hold + glide;
	}
	/** @type {{kind: string, name: string, items: any[]}[]} */
	const tracks = [{ kind: 'camera', name: 'Tour', items: shots }];
	if (beats.length) tracks.push({ kind: 'audio', name: 'Tour captions', items: beats });
	tracks.push({ kind: 'event', name: 'Tour stops', items: marks });
	return { problem: null, tracks, stops, duration: r3(t) };
}

/**
 * The tour stops of a sequence document, from its "stop-n" events (and the caption beat at the same moment).
 * @param {any} seq @returns {{n: number, t: number, caption?: string}[]}
 */
export function tourStops(seq) {
	const tracks = Array.isArray(seq?.tracks) ? seq.tracks : [];
	/** @type {{n: number, t: number, caption?: string}[]} */
	const out = [];
	for (const tr of tracks) {
		if (tr.kind !== 'event' || tr.muted) continue;
		for (const it of tr.items ?? []) {
			const m = /^stop-(\d+)$/.exec(String(it.name ?? ''));
			if (m) out.push({ n: Number(m[1]), t: Number(it.t) || 0 });
		}
	}
	out.sort((a, b) => a.n - b.n);
	for (const s of out) {
		for (const tr of tracks) {
			if (tr.kind !== 'audio') continue;
			const beat = (tr.items ?? []).find((/** @type {any} */ it) => it.caption && !it.sound && Math.abs(Number(it.t) - s.t) < 1e-3);
			if (beat) {
				s.caption = beat.caption;
				break;
			}
		}
	}
	return out;
}

/** @param {number} x */
function r3(x) {
	return Math.round(x * 1000) / 1000;
}
