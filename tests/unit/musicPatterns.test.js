// sound-nodes-a: the beat and pattern maths behind On Beat, Euclidean Rhythm, Scale Note, Arpeggio,
// Random in Key and Note Trigger's snap (src/lib/musicPatterns.js, a leaf).
import { describe, test, expect, vi } from 'vitest';
import {
	BEATS_PER_BAR,
	beatAtWall,
	wallAtBeat,
	runAnchor,
	onBeatGrid,
	lastGridBeat,
	nextGridBeat,
	euclid,
	euclidSpec,
	lastEuclidBeat,
	nextEuclidBeat,
	scaleNote,
	chordTone,
	arpCycle,
	arpNote,
	randomInKey,
	snapBeat
} from '../../src/lib/musicPatterns.js';

const x = (/** @type {boolean[]} */ p) => p.map((b) => (b ? 'x' : '.')).join('');

describe('the transport grid', () => {
	test('the bar length matches the music clock', async () => {
		const clock = await import('../../src/lib/musicClock.js');
		expect(BEATS_PER_BAR).toBe(clock.BEATS_PER_BAR);
	});

	test('beat and wall time invert each other, and stopped reads null', () => {
		const state = { bpm: 120, startedAt: 1_000_000, playing: true };
		expect(beatAtWall(state, 1_000_000 + 1500)).toBe(3); // 2 beats a second
		expect(wallAtBeat(state, 3)).toBe(1_001_500);
		expect(beatAtWall({ ...state, playing: false }, 1_001_500)).toBe(null);
	});

	test('a tempo change keeps the beat continuous and anchors the run there', async () => {
		vi.resetModules();
		let now = 5_000_000;
		vi.doMock('../../src/lib/sessionClock', async (orig) => ({ ...(await orig()), sessionNow: () => now }));
		const clock = await import('../../src/lib/musicClock.js');
		clock.playTransport(now);
		now += 2000; // 4 beats at 120
		const before = clock.beatAt(clock.transportState(), now);
		clock.setBpm(90);
		const after = clock.transportState();
		expect(clock.beatAt(after, now)).toBeCloseTo(before, 9);
		expect(after.anchoredAt).toBe(now);
		expect(runAnchor(after)).toBe(now);
		// beat 4 sits exactly at the anchor, so it still counts; beat 3 went by under 120 bpm and is history
		expect(wallAtBeat(after, 4)).toBeCloseTo(now, 6);
		expect(wallAtBeat(after, 3)).toBeLessThan(runAnchor(after));
		// the next beat comes at the NEW tempo: 60/90 s after the anchor
		expect(wallAtBeat(after, 5) - now).toBeCloseTo(60000 / 90, 6);
		// a restart anchors at startedAt again, so beat 0 of the new run counts
		now += 10_000;
		clock.playTransport(now);
		expect(runAnchor(clock.transportState())).toBe(now);
		vi.doUnmock('../../src/lib/sessionClock');
	});

	test('a transport that never changed tempo keeps its old document shape', async () => {
		const { normalizeTransport, isDefaultTransport } = await import('../../src/lib/musicClock.js');
		const plain = normalizeTransport({ bpm: 120 });
		expect('anchoredAt' in plain).toBe(false);
		expect(isDefaultTransport(normalizeTransport({ bpm: 120, anchoredAt: 7 }))).toBe(true);
	});
});

describe('On Beat grid', () => {
	test('every beat, every 2 bars, and an offset', () => {
		expect(onBeatGrid({})).toEqual({ period: 1, offset: 0 });
		expect(onBeatGrid({ every: 2, unit: 'bars' })).toEqual({ period: 8, offset: 0 });
		expect(onBeatGrid({ every: 1, unit: 'bars', offset: 6 })).toEqual({ period: 4, offset: 2 }); // wraps into the bar
		expect(onBeatGrid({ every: 1, offset: -0.5 }).offset).toBe(0.5);
	});

	test('the newest grid beat at or before now, and the next one', () => {
		const g = onBeatGrid({ every: 1, unit: 'bars', offset: 1 }); // beat 2 of every bar
		expect(lastGridBeat(0.5, g)).toBe(null);
		expect(lastGridBeat(1, g)).toBe(1);
		expect(lastGridBeat(4.99, g)).toBe(1);
		expect(lastGridBeat(5, g)).toBe(5);
		expect(nextGridBeat(0, g)).toBe(1);
		expect(nextGridBeat(1, g)).toBe(5);
		expect(nextGridBeat(4.2, g)).toBe(5);
	});

	test('float error at a grid point lands on that point', () => {
		const g = onBeatGrid({ every: 0.25 });
		expect(lastGridBeat(0.1 + 0.2 + 0.45 - 1e-12, g)).toBe(0.75);
	});
});

describe('Euclidean rhythm', () => {
	// Toussaint, "The Euclidean algorithm generates traditional musical rhythms" (2005)
	const TABLE = /** @type {[number, number, string][]} */ ([
		[1, 4, 'x...'],
		[2, 5, 'x.x..'],
		[3, 4, 'x.xx'],
		[3, 5, 'x.x.x'],
		[3, 7, 'x.x.x..'],
		[3, 8, 'x..x..x.'],
		[4, 7, 'x.x.x.x'],
		[4, 9, 'x.x.x.x..'],
		[4, 12, 'x..x..x..x..'],
		[5, 6, 'x.xxxx'],
		[5, 8, 'x.xx.xx.'],
		[5, 9, 'x.x.x.x.x'],
		[5, 12, 'x..x.x..x.x.'],
		[5, 16, 'x..x..x..x..x...'],
		[7, 8, 'x.xxxxxx'],
		[7, 12, 'x.xx.x.xx.x.'],
		[7, 16, 'x..x.x.x..x.x.x.'],
		[9, 16, 'x.xx.x.x.xx.x.x.'],
		[13, 24, 'x.xx.x.x.x.x.xx.x.x.x.x.']
	]);
	test.each(TABLE)('E(%i,%i) = %s', (k, n, want) => {
		expect(x(euclid(k, n))).toBe(want);
	});

	test('edges: none, all, and k over n', () => {
		expect(x(euclid(0, 4))).toBe('....');
		expect(x(euclid(4, 4))).toBe('xxxx');
		expect(x(euclid(9, 4))).toBe('xxxx');
	});

	test('rotation turns the pattern left, and wraps', () => {
		expect(x(euclid(3, 8, 1))).toBe('..x..x.x');
		expect(x(euclid(3, 8, 3))).toBe('x..x.x..');
		expect(x(euclid(3, 8, 8))).toBe('x..x..x.');
		expect(x(euclid(3, 8, -1))).toBe('.x..x..x');
	});

	test('onsets on the grid: last and next', () => {
		const spec = euclidSpec({ hits: 3, steps: 8, rate: '1/16' }); // onsets at steps 0, 3, 6 = beats 0, 0.75, 1.5
		expect(lastEuclidBeat(0.7, spec)).toBe(0);
		expect(lastEuclidBeat(0.75, spec)).toBe(0.75);
		expect(lastEuclidBeat(1.9, spec)).toBe(1.5);
		expect(lastEuclidBeat(2.1, spec)).toBe(2); // the next cycle starts at beat 2
		expect(nextEuclidBeat(0, spec)).toBe(0.75);
		expect(nextEuclidBeat(1.5, spec)).toBe(2);
		expect(lastEuclidBeat(5, euclidSpec({ hits: 0, steps: 8 }))).toBe(null);
	});
});

describe('scales and chords', () => {
	test('degrees in C major, across octaves and below the root', () => {
		expect([0, 1, 2, 3, 4, 5, 6, 7].map((d) => scaleNote(60, 'major', d))).toEqual([60, 62, 64, 65, 67, 69, 71, 72]);
		expect(scaleNote(60, 'major', -1)).toBe(59);
		expect(scaleNote(60, 'major', 14)).toBe(84);
		expect(scaleNote(60, 'major', 2, 1)).toBe(76);
	});

	test('other scales', () => {
		expect([0, 1, 2, 3, 4, 5].map((d) => scaleNote(57, 'minorpentatonic', d))).toEqual([57, 60, 62, 64, 67, 69]);
		expect(scaleNote(60, 'minor', 2)).toBe(63);
		expect(scaleNote(60, 'harmonicminor', 6)).toBe(71);
		expect(scaleNote(60, 'nosuchscale', 2)).toBe(64); // falls back to major
	});

	test('chord tones are stacked thirds in the scale', () => {
		// I in C major: C E G B; ii: D F A C; V7: G B D F
		expect(['root', 'third', 'fifth', 'seventh'].map((t) => chordTone(60, 'major', 0, t))).toEqual([60, 64, 67, 71]);
		expect(['root', 'third', 'fifth', 'seventh'].map((t) => chordTone(60, 'major', 1, t))).toEqual([62, 65, 69, 72]);
		expect(['root', 'third', 'fifth', 'seventh'].map((t) => chordTone(60, 'major', 4, t))).toEqual([67, 71, 74, 77]);
	});

	test('notes stay inside MIDI', () => {
		expect(scaleNote(120, 'major', 20)).toBe(127);
		expect(scaleNote(0, 'major', -5)).toBe(0);
	});
});

describe('arpeggio order', () => {
	test('up, down and up-down over one and two octaves', () => {
		expect(arpCycle({ root: 60, chord: 'major', order: 'up' })).toEqual([60, 64, 67]);
		expect(arpCycle({ root: 60, chord: 'major', order: 'down' })).toEqual([67, 64, 60]);
		expect(arpCycle({ root: 60, chord: 'major', order: 'updown' })).toEqual([60, 64, 67, 64]);
		expect(arpCycle({ root: 60, chord: 'min7', order: 'up', octaves: 2 })).toEqual([60, 63, 67, 70, 72, 75, 79, 82]);
	});

	test('the step walks the cycle and wraps', () => {
		const d = { root: 60, chord: 'major', order: 'updown' };
		expect([0, 1, 2, 3, 4, 5, 6, 7].map((s) => arpNote(d, s))).toEqual([60, 64, 67, 64, 60, 64, 67, 64]);
	});

	test('random order is a seeded shuffle of the chord, the same for the same seed', () => {
		const d = { root: 48, chord: 'dom7', order: 'random', octaves: 2, seed: 7 };
		const a = arpCycle(d, 3);
		expect(a.slice().sort((p, q) => p - q)).toEqual(arpCycle({ ...d, order: 'up' }));
		expect(arpCycle(d, 3)).toEqual(a);
		const cycles = [0, 1, 2, 3, 4].map((c) => arpCycle(d, c).join(','));
		expect(new Set(cycles).size).toBeGreaterThan(1); // it does reshuffle per cycle
	});
});

describe('Random in Key', () => {
	test('every note is in the scale and in range', () => {
		const d = { root: 57, scale: 'minorpentatonic', octaves: 2, seed: 3 };
		const allowed = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => scaleNote(57, 'minorpentatonic', k)));
		for (let step = 0; step < 200; step++) expect(allowed.has(randomInKey(d, step))).toBe(true);
	});

	test('two separately loaded instances give the same notes for the same seed', async () => {
		const d = { root: 60, scale: 'dorian', octaves: 2, seed: 42 };
		const first = Array.from({ length: 64 }, (_, s) => randomInKey(d, s));
		vi.resetModules();
		const other = await import('../../src/lib/musicPatterns.js?second');
		const second = Array.from({ length: 64 }, (_, s) => other.randomInKey(d, s));
		expect(second).toEqual(first);
		expect(new Set(first).size).toBeGreaterThan(4); // not a constant
		const otherSeed = Array.from({ length: 64 }, (_, s) => randomInKey({ ...d, seed: 43 }, s));
		expect(otherSeed).not.toEqual(first);
	});
});

describe('Note Trigger snap', () => {
	test('forward to the next grid point, unchanged on the grid or when off', () => {
		expect(snapBeat(2.1, 'beat')).toBe(3);
		expect(snapBeat(3, 'beat')).toBe(3);
		expect(snapBeat(2.1, '1/16')).toBe(2.25);
		expect(snapBeat(2.6, '1/8')).toBe(3);
		expect(snapBeat(5, 'bar')).toBe(8);
		expect(snapBeat(2.1, 'off')).toBe(2.1);
		expect(snapBeat(2.1, 'nonsense')).toBe(2.1);
		expect(snapBeat(2.9999999999, 'beat')).toBe(3);
	});
});
