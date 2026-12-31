import { describe, it, expect } from 'vitest';
import { firstWait, pictureWatch, rebuildWait, REBUILD_MAX_MS, NO_PICTURE, BAD_PICTURES, FIRST_PICTURE_MS, LOOK_MAX_MS, REMAKE_MS, GIVE_UP_MS } from '../../src/lib/cinematic/cinematicCore.js';

describe('the wait for the first picture (firstWait)', () => {
	it('a first draw that blocks the page for longer than the wait, then a good picture: still waiting = on', () => {
		const over = firstWait(FIRST_PICTURE_MS, 0);
		expect(over({ now: 20000, checking: true })).toBe(false);
		expect(over({ now: 20100 })).toBe(false); // one look took off LOOK_MAX_MS, not 20 s
	});
	it('the time is over while the card checks a picture: it ends only after the answer', () => {
		const over = firstWait(LOOK_MAX_MS, 0);
		expect(over({ now: 1000, checking: true })).toBe(false);
		expect(over({ now: 9000, checking: true })).toBe(false);
		expect(over({ now: 9001 })).toBe(true);
	});
	it('no picture at all: it ends at its time; a view that cannot draw is not counted', () => {
		const over = firstWait(1000, 0);
		let t = 0;
		for (; t < 5000; ) expect(over({ now: (t += 100), held: true })).toBe(false);
		for (let i = 0; i < 9; i++) expect(over({ now: (t += 100) })).toBe(false);
		expect(over({ now: (t += 100) })).toBe(true);
	});
});

describe('refused pictures (pictureWatch)', () => {
	/** @param {number} now @param {{ busy?: boolean, shown?: boolean }} [more] */
	const bad = (now, more) => ({ now, ok: false, shown: true, ...more });
	it('a pause (hidden tab), then one error: nothing', () => {
		const w = pictureWatch();
		w.answer({ now: 0, ok: true, shown: true });
		expect(w.answer(bad(600000))).toBe('');
		expect(w.answer({ now: 600016, ok: true, shown: true })).toBe('');
		expect(w.answer(bad(700000))).toBe(''); // the good one between them ended the row
	});
	it('refused in a row: made again once, then off', () => {
		const w = pictureWatch();
		expect(w.answer(bad(1000))).toBe('');
		expect(w.answer(bad(1000 + REMAKE_MS))).toBe('');
		expect(w.answer(bad(1001 + REMAKE_MS))).toBe('remake');
		w.made(4000);
		expect(w.answer(bad(4000 + GIVE_UP_MS))).toBe('');
		expect(w.answer(bad(4001 + GIVE_UP_MS))).toBe('off');
	});
	it('a slow remake: not off while it is made, its time starts when it is finished', () => {
		const w = pictureWatch();
		w.answer(bad(0));
		expect(w.answer(bad(REMAKE_MS + 1))).toBe('remake');
		expect(w.making()).toBe(true);
		expect(w.answer(bad(60000))).toBe('');
		w.made(60010);
		expect(w.making()).toBe(false);
		expect(w.answer(bad(60020))).toBe('');
		expect(w.answer({ now: 60030, ok: true, shown: true })).toBe('');
	});
	it('a start that is not shown is not put off here, and no remake is asked while one is being made', () => {
		const w = pictureWatch();
		w.answer(bad(0));
		expect(w.answer(bad(9000, { busy: true }))).toBe('');
		expect(w.answer(bad(9001, { shown: false }))).toBe('remake');
		w.made(9100);
		expect(w.answer(bad(99999, { shown: false }))).toBe('');
	});
});

describe('a rebuild that never ends (rebuildWait)', () => {
	/**
	 * looks every 100 ms, each with the card's answer for one picture; the time it went off and why
	 * @param {{ shown: boolean, ok?: (t: number) => boolean, held?: (t: number) => boolean, busy?: boolean }} o
	 */
	const run = (o) => {
		const w = pictureWatch();
		const from = REMAKE_MS + 1;
		if (!o.busy) {
			w.answer({ now: 0, ok: false, shown: o.shown });
			expect(w.answer({ now: from, ok: false, shown: o.shown })).toBe('remake');
		}
		const over = rebuildWait(from);
		const first = firstWait(FIRST_PICTURE_MS, from);
		for (let t = 100; t <= 200000; t += 100) {
			const now = from + t;
			const held = !!o.held?.(t);
			if (!held) expect(w.answer({ now, ok: !!o.ok?.(t), shown: o.shown, busy: true })).toBe('');
			if (!o.busy) expect(first({ now, held: held || w.making() })).toBe(false); // the start's own wait stands still
			const why = over({ now, held, shown: o.shown, refused: w.refused() });
			if (why) return { ms: t, why };
		}
		return null;
	};
	it('while starting: off after 60 s with the words for no picture', () => {
		expect(run({ shown: false })).toEqual({ ms: REBUILD_MAX_MS, why: NO_PICTURE });
	});
	it('shown, pictures refused: off after 60 s, for a remake and for any other rebuild', () => {
		expect(run({ shown: true })).toEqual({ ms: REBUILD_MAX_MS, why: BAD_PICTURES });
		expect(run({ shown: true, busy: true })).toEqual({ ms: REBUILD_MAX_MS, why: BAD_PICTURES });
	});
	it('shown, good pictures meanwhile: stays on; refused again later: 60 s from there', () => {
		expect(run({ shown: true, ok: () => true })).toBe(null);
		expect(run({ shown: true, ok: (t) => t <= 50000 })).toEqual({ ms: 50000 + REBUILD_MAX_MS, why: BAD_PICTURES });
	});
	it('a hidden tab does not count, a blocked page counts as one look', () => {
		expect(run({ shown: true, held: (t) => t > 10000 && t <= 110000 })).toEqual({ ms: 100000 + REBUILD_MAX_MS, why: BAD_PICTURES });
		const over = rebuildWait(0);
		expect(over({ now: 90000, shown: true, refused: true })).toBe('');
	});
});
