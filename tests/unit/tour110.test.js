// Roadmap 110 (110-tour): a guided tour as a sequence (tourCore.js), built through the Timeline's own buildSequence,
// text beats without a sound, and titles on the caption bus.
import { describe, it, expect } from 'vitest';
import { tourTracks, tourStops, TOUR_MAX_STOPS } from '../../src/lib/ai/tourCore.js';
import { buildSequence, attempt } from '../../src/lib/ai/timelineCore.js';
import { pushCaption } from '../../src/lib/playerAccessCore.js';

const OBJECTS = {
	a: { uuid: 'cam-a', name: 'Gate view', camera: true },
	b: { uuid: 'cam-b', name: 'Fountain view', camera: true },
	c: { uuid: 'cam-c', name: 'Tree view', camera: true },
	chest: { uuid: 'chest', name: 'Chest' }
};
/** @type {any} */
const ctx = {
	object: (/** @type {string} */ ref) => Object.values(OBJECTS).find((o) => o.uuid === ref || o.name === ref) ?? null,
	sound: () => null,
	value: () => 0
};

describe('tourTracks', () => {
	const plan = /** @type {any} */ (tourTracks([{ camera: 'Gate view', caption: 'The gate' }, { camera: 'cam-b', caption: 'The fountain', hold: 4, glide: 3 }, { camera: 'Tree view' }]));
	it('held shots, glides between stops, one beat per captioned stop, stop-n events', () => {
		expect(plan.problem).toBe(null);
		const [shots, beats, marks] = plan.tracks;
		expect(shots.items).toEqual([
			{ t: 0, dur: 3, camera: 'Gate view' },
			{ t: 3, dur: 2, camera: 'Gate view', to: 'cam-b', ease: 'smooth' },
			{ t: 5, dur: 4, camera: 'cam-b' },
			{ t: 9, dur: 3, camera: 'cam-b', to: 'Tree view', ease: 'smooth' },
			{ t: 12, dur: 3, camera: 'Tree view' }
		]);
		expect(beats.items).toEqual([{ t: 0, dur: 3, caption: 'The gate' }, { t: 5, dur: 4, caption: 'The fountain' }]);
		expect(marks.items.map((/** @type {any} */ m) => m.name)).toEqual(['stop-1', 'stop-2', 'stop-3']);
		expect(plan.duration).toBe(15);
	});
	it('refuses in words', () => {
		expect(/** @type {any} */ (tourTracks([])).problem).toMatch(/list of stops/);
		expect(/** @type {any} */ (tourTracks([{ caption: 'x' }])).problem).toMatch(/tour\[0\]\.camera/);
		expect(/** @type {any} */ (tourTracks([{ camera: 'a', hold: 0 }])).problem).toMatch(/hold/);
		expect(/** @type {any} */ (tourTracks([{ camera: 'a', glide: -1 }, { camera: 'b' }])).problem).toMatch(/glide/);
		expect(/** @type {any} */ (tourTracks(Array.from({ length: TOUR_MAX_STOPS + 1 }, () => ({ camera: 'a' })))).problem).toMatch(/at most/);
	});
	it('builds through the Timeline: captions need no sound, and the stops read back', () => {
		const { doc } = buildSequence({ name: 'Courtyard tour', tracks: plan.tracks }, {}, ctx);
		expect(doc.duration).toBeGreaterThanOrEqual(15);
		const cam = doc.tracks.find((/** @type {any} */ t) => t.kind === 'camera');
		expect(cam.items[1]).toMatchObject({ camera: 'cam-a', to: 'cam-b', ease: 'smooth' });
		const audio = doc.tracks.find((/** @type {any} */ t) => t.kind === 'audio');
		expect(audio.items[0]).toMatchObject({ sound: '', caption: 'The gate' });
		expect(tourStops(doc)).toEqual([{ n: 1, t: 0, caption: 'The gate' }, { n: 2, t: 5, caption: 'The fountain' }, { n: 3, t: 12 }]);
	});
	it('a shot on something that is not a camera is refused by the Timeline', () => {
		const bad = /** @type {any} */ (tourTracks([{ camera: 'Chest' }]));
		const r = attempt(() => buildSequence({ tracks: bad.tracks }, {}, ctx));
		expect(/** @type {any} */ (r).error).toMatch(/not a camera/);
	});
});

describe('text beats on the caption bus', () => {
	it('a title line keeps its flag; an ordinary caption has none', () => {
		const list = pushCaption(pushCaption([], { text: 'The gate', title: true }, 0, 1), { text: '[coin]' }, 0, 2);
		expect(list[0].title).toBe(true);
		expect('title' in list[1]).toBe(false);
	});
});
