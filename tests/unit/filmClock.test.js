// @ts-nocheck: plain fixtures
// The clock of a film (filmClock.js): stands still between its pictures, goes on by one picture's length, and is the live clock otherwise.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { runFilmClock, filming, filmMs, filmWall, filmSeconds } from '../../src/lib/filmClock.js';
import { exportTime, setFrameHooks } from '../../src/lib/recording/recordingStores.js';

afterEach(() => {
	setFrameHooks(null);
	vi.useRealTimers();
});

describe('the clock of a film', () => {
	it('is the clock it is given while no film is made', () => {
		expect(filming()).toBe(0);
		expect([filmMs(5), filmSeconds(7)]).toEqual([5, 7]);
	});
	it('goes on from now, by the pictures and not by the time they take', () => {
		vi.useFakeTimers({ now: 1_800_000_000_000 });
		const [ms, wall] = [performance.now(), Date.now()];
		let second = -1;
		runFilmClock(() => second);
		expect(filmMs() - ms).toBeCloseTo(0, 6);
		vi.advanceTimersByTime(5000);
		expect(filmMs() - ms).toBeCloseTo(0, 6);
		second = 0.5;
		expect(filmMs() - ms).toBeCloseTo(1500, 6);
		expect(filmWall() - wall).toBeCloseTo(1500, 3);
		expect(filmSeconds(0)).toBeCloseTo((filmWall() % 86400000) / 1000, 6);
		expect(filmSeconds(0, false)).toBeCloseTo(filmMs() / 1000, 6);
		runFilmClock(null);
		expect(filmMs() - ms).toBeCloseTo(5000, 6);
	});
	it('the second before the first picture is none of the file', () => {
		setFrameHooks({ before() {}, after() {}, cancel() {}, time: () => -0.4 });
		expect(filming()).toBeGreaterThan(0);
		expect(exportTime()).toBe(0);
		setFrameHooks(null);
		expect([filming(), exportTime()]).toEqual([0, null]);
	});
});
