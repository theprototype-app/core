// @ts-nocheck — fixtures are loose by design (the suite pins numbers, not types)
// 77 K4 + K6 — the cut's audio mix (fades, volume curves, ducking) and the export's file checks.
import { describe, it, expect } from 'vitest';
import {
	normalizeVol, duckLevel, needsMix, voiceSpans, duckGain, fadeGain, volGain, itemGainAt, gainEnvelope,
	shiftVol, splitVol, fileCues, cueFrames, expectedFrames, DUCK_ATTACK, DUCK_RELEASE, DUCK_DEFAULT, ENV_MAX
} from '../../src/lib/cut/mixCore.js';
import { planTimelineAudio, timelineSegments } from '../../src/lib/recording/exportAudioCore.js';
import { splitItem, trimItem } from '../../src/lib/cutCore.js';
import { normalizeSequence } from '../../src/lib/sequenceCore.js';
import { cuesOfSequence, formatVtt, parseSubtitles } from '../../src/lib/subtitleFormat.js';

const lin = (t, v) => ({ id: 'k' + t, t, v, i: 'linear' });

function film() {
	return {
		id: 's', duration: 12, loop: false, start: 0,
		tracks: [
			{ id: 'm', kind: 'audio', duck: 0.25, items: [{ id: 'mu', t: 0, dur: 12, sound: 'music', gain: 1 }] },
			{ id: 'v', kind: 'audio', voice: true, items: [{ id: 'l1', t: 4, dur: 2, sound: 'line', gain: 1 }] },
			{ id: 'c', kind: 'video', items: [{ id: 'cl', t: 2, dur: 4, src: 'clip', media: 'video', gain: 0.5, in: 3, trans: { kind: 'fade', dur: 1 }, fadeOut: 1 }] }
		]
	};
}

describe('77 K4 volume curve', () => {
	it('normalizes: sorted, values clamped to 0..2, none = undefined', () => {
		expect(normalizeVol(undefined)).toBeUndefined();
		expect(normalizeVol([])).toBeUndefined();
		const k = normalizeVol([lin(2, 5), lin(0, -1)]);
		expect(k.map((x) => [x.t, x.v])).toEqual([[0, 0], [2, 2]]);
	});
	it('samples linearly between keys, 1 with no curve', () => {
		const item = { t: 10, dur: 4, vol: [lin(0, 0), lin(2, 1)] };
		expect(volGain(item, 1)).toBeCloseTo(0.5, 6);
		expect(volGain(item, 3)).toBeCloseTo(1, 6);
		expect(volGain({}, 1)).toBe(1);
	});
	it('a split keeps the level at the cut on both halves; the right half starts at its own 0', () => {
		const [l, r] = splitVol([lin(0, 0), lin(4, 1)], 1);
		expect(l.map((k) => [k.t, k.v])).toEqual([[0, 0], [1, 0.25]]);
		expect(r[0].t).toBe(0);
		expect(r[0].v).toBeCloseTo(0.25, 6);
		expect(r[r.length - 1].t).toBeCloseTo(3, 6);
	});
	it('cutCore split and left trim carry the curve', () => {
		const item = { id: 'a', t: 2, dur: 4, sound: 'x', gain: 1, vol: [lin(0, 0), lin(4, 1)] };
		const [left, right] = splitItem('audio', item, 4, 'b');
		expect(volGain(left, 1)).toBeCloseTo(0.25, 6);
		expect(volGain(right, 0)).toBeCloseTo(0.5, 6);
		expect(volGain(right, 2)).toBeCloseTo(1, 6);
		const patch = trimItem('audio', item, 'left', 3);
		expect(patch.t).toBe(3);
		expect(volGain({ ...item, ...patch }, 0)).toBeCloseTo(0.25, 6);
		// no curve, no field (an older document stays byte-identical)
		expect('vol' in trimItem('audio', { ...item, vol: undefined }, 'left', 3)).toBe(false);
		expect(splitItem('audio', { id: 'a', t: 2, dur: 4, sound: 'x' }, 4, 'b').every((h) => !('vol' in h))).toBe(true);
	});
});

describe('77 K4 fades and ducking', () => {
	it('fades in over trans.dur and out over fadeOut', () => {
		const it_ = { t: 0, dur: 4, trans: { kind: 'crossfade', dur: 1 }, fadeOut: 2 };
		expect(fadeGain(it_, 0)).toBe(0);
		expect(fadeGain(it_, 0.5)).toBeCloseTo(0.5, 6);
		expect(fadeGain(it_, 1.5)).toBe(1);
		expect(fadeGain(it_, 3)).toBeCloseTo(0.5, 6);
		expect(fadeGain(it_, 4)).toBe(0);
	});
	it('duck level: absent/false none, true = default, numbers clamped', () => {
		expect(duckLevel({})).toBeNull();
		expect(duckLevel({ duck: false })).toBeNull();
		expect(duckLevel({ duck: true })).toBe(DUCK_DEFAULT);
		expect(duckLevel({ duck: 3 })).toBe(1);
		expect(duckLevel({ duck: 0.1 })).toBe(0.1);
	});
	it('voice spans: unmuted voice tracks only, near lines merge (no pumping), clip sound counts', () => {
		const seq = {
			tracks: [
				{ kind: 'audio', voice: true, items: [{ t: 1, dur: 1, sound: 'a' }, { t: 2.5, dur: 1, sound: 'b' }, { t: 8, dur: 1, sound: 'c' }, { t: 20, dur: 1, sound: '' }] },
				{ kind: 'audio', voice: true, muted: true, items: [{ t: 30, dur: 1, sound: 'm' }] },
				{ kind: 'video', voice: true, items: [{ t: 12, dur: 2, src: 'v', media: 'video', gain: 1 }, { t: 15, dur: 1, src: 'i', media: 'image' }] },
				{ kind: 'audio', items: [{ t: 40, dur: 1, sound: 'n' }] }
			]
		};
		expect(voiceSpans(seq)).toEqual([[1, 3.5], [8, 9], [12, 14]]);
	});
	it('ducks down before a line, holds, comes back up after', () => {
		const spans = [[4, 6]];
		expect(duckGain(spans, 0.25, 0)).toBe(1);
		expect(duckGain(spans, 0.25, 4 - DUCK_ATTACK / 2)).toBeCloseTo(0.625, 6);
		expect(duckGain(spans, 0.25, 5)).toBe(0.25);
		expect(duckGain(spans, 0.25, 6 + DUCK_RELEASE / 2)).toBeCloseTo(0.625, 6);
		expect(duckGain(spans, 0.25, 6 + DUCK_RELEASE)).toBe(1);
		expect(duckGain(spans, null, 5)).toBe(1);
	});
	it('item level = gain x fades x curve x duck; the voice track itself never ducks', () => {
		const seq = film();
		const [music, voice, clip] = seq.tracks;
		expect(itemGainAt(seq, music, music.items[0], 5)).toBe(0.25);
		expect(itemGainAt(seq, music, music.items[0], 1)).toBe(1);
		expect(itemGainAt(seq, { ...voice, duck: 0.1 }, voice.items[0], 5)).toBe(1);
		expect(itemGainAt(seq, clip, clip.items[0], 2.5)).toBeCloseTo(0.25, 6); // 0.5 gain x 0.5 fade-in
		expect(itemGainAt(seq, clip, clip.items[0], 7)).toBe(0); // outside the item
	});
	it('needsMix only for items that change level', () => {
		expect(needsMix({}, { gain: 1 })).toBe(false);
		expect(needsMix({ duck: 0.3 }, {})).toBe(true);
		expect(needsMix({}, { fadeOut: 1 })).toBe(true);
		expect(needsMix({}, { vol: [lin(0, 1)] })).toBe(true);
	});
	it('the envelope lands on every edge and stays bounded', () => {
		const seq = film();
		const env = gainEnvelope(seq, seq.tracks[0], seq.tracks[0].items[0], 0, 12);
		const at = (t) => env.find((p) => Math.abs(p[0] - t) < 1e-9);
		expect(at(4)[1]).toBe(0.25);
		expect(at(4 - DUCK_ATTACK)[1]).toBe(1);
		expect(at(6 + DUCK_RELEASE)[1]).toBe(1);
		expect(env[0][0]).toBe(0);
		expect(env[env.length - 1][0]).toBe(12);
		for (let n = 1; n < env.length; n++) expect(env[n][0]).toBeGreaterThan(env[n - 1][0]);
		const long = gainEnvelope({ tracks: [] }, {}, { t: 0, dur: 3600, fadeOut: 1 }, 0, 3600);
		expect(long.length).toBeLessThanOrEqual(ENV_MAX + 4);
	});
	it('the fields ride through normalizeSequence (absent stays absent)', () => {
		const doc = normalizeSequence(film());
		expect(doc.tracks[0].duck).toBe(0.25);
		expect(doc.tracks[1].voice).toBe(true);
		const plain = normalizeSequence({ id: 'p', tracks: [{ id: 't', kind: 'audio', items: [{ id: 'i', t: 0, dur: 1, sound: 's' }] }] });
		expect('duck' in plain.tracks[0]).toBe(false);
		expect('vol' in plain.tracks[0].items[0]).toBe(false);
	});
});

describe('77 K4 the export plays the same mix', () => {
	it('places the clip sound from its `in`, with the envelope on the file clock', () => {
		const placed = planTimelineAudio(film(), 12);
		const clip = placed.find((p) => p.sound === 'clip');
		expect(clip).toMatchObject({ at: 2, offset: 3, dur: 4, gain: 1 });
		expect(clip.env[0]).toEqual([2, 0]);
		const music = placed.find((p) => p.sound === 'music');
		expect(music.env.some((p) => Math.abs(p[0] - 4) < 1e-9 && p[1] === 0.25)).toBe(true);
		expect(music.env.find((p) => Math.abs(p[0] - 5) < 1e-9)[1]).toBe(0.25); // the duck's hold
		// the plain voice line keeps the flat gain and no envelope (as before K4)
		expect(placed.find((p) => p.sound === 'line')).toEqual({ sound: 'line', gain: 1, at: 4, offset: 0, dur: 2 });
	});
	it('a still and a silenced clip add no sound; a muted video track none', () => {
		const seq = { duration: 4, tracks: [
			{ kind: 'video', items: [{ t: 0, dur: 2, src: 'img', media: 'image' }, { t: 2, dur: 2, src: 'q', media: 'video', gain: 0 }] },
			{ kind: 'video', muted: true, items: [{ t: 0, dur: 2, src: 'm', media: 'video', gain: 1 }] }
		] };
		expect(planTimelineAudio(seq, 4)).toEqual([]);
	});
	it('a split right half plays from where the left stopped (`in`)', () => {
		const seq = { duration: 6, tracks: [{ kind: 'audio', items: [{ t: 3, dur: 3, sound: 'a', in: 3 }] }] };
		expect(planTimelineAudio(seq, 6)[0]).toMatchObject({ at: 3, offset: 3, dur: 3 });
	});
});

describe('77 K6 the file', () => {
	const seq = { duration: 10, loop: false, start: 0, tracks: [{ kind: 'caption', items: [
		{ t: 1, dur: 2, text: 'One', speaker: 'Ana' }, { t: 5, dur: 1.5, text: 'Two' }, { t: 9.5, dur: 2, text: 'Late' }
	] }] };
	it('cues on the file clock: whole take = same times, cut at the file end', () => {
		const cues = fileCues(cuesOfSequence(seq), timelineSegments(seq, 10));
		expect(cues).toEqual([
			{ t: 1, dur: 2, text: 'One', speaker: 'Ana' }, { t: 5, dur: 1.5, text: 'Two' }, { t: 9.5, dur: 0.5, text: 'Late' }
		]);
	});
	it("Film's chosen ranges: cues move with their shot, cut at its edges", () => {
		const cues = fileCues(cuesOfSequence(seq), timelineSegments(seq, 3, [[2, 3], [5, 7]]));
		expect(cues).toEqual([{ t: 0, dur: 1, text: 'One', speaker: 'Ana' }, { t: 1, dur: 1.5, text: 'Two' }]);
	});
	it('the sidecar .vtt round-trips to the same cues', () => {
		const cues = fileCues(cuesOfSequence(seq), timelineSegments(seq, 10));
		const back = parseSubtitles(formatVtt(cues)).cues;
		expect(back.map((c) => [c.t, c.dur, c.text])).toEqual(cues.map((c) => [c.t, c.dur, c.text]));
	});
	it('caption sync: the frames a cue shows (±0 at 30 and 24 fps), null between two frames', () => {
		expect(cueFrames({ t: 1, dur: 2 }, 30)).toEqual({ first: 30, last: 89 });
		expect(cueFrames({ t: 1, dur: 2 }, 24)).toEqual({ first: 24, last: 71 });
		expect(cueFrames({ t: 1.01, dur: 0.01 }, 30)).toBeNull();
	});
	it('frame count = round(seconds x fps)', () => {
		expect(expectedFrames(30, 30)).toBe(900);
		expect(expectedFrames(10.01, 24)).toBe(240);
		expect(expectedFrames(0, 30)).toBe(1);
	});
});
