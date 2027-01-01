// @ts-nocheck
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PICTURE_MS, awaitPicture, expectPicture } from '../../src/lib/xrFirstPicture.js';

const session = (visibilityState = 'visible') => {
	const frames = [];
	return { visibilityState, end: vi.fn(() => Promise.resolve()), addEventListener() {}, requestAnimationFrame: (cb) => frames.push(cb), frame: () => frames.splice(0).forEach((cb) => cb()) };
};
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
describe('a session has to show a picture', () => {
	it('none: ended once', () => {
		const s = session();
		expectPicture(s);
		vi.advanceTimersByTime(PICTURE_MS - 500);
		expect(s.end).not.toHaveBeenCalled();
		vi.advanceTimersByTime(PICTURE_MS * 3);
		expect(s.end).toHaveBeenCalledTimes(1);
	});
	it('frames without anything drawn are no picture, drawing between two frames is', () => {
		const dead = session(), live = session();
		let drawn = 5;
		expectPicture(dead);
		awaitPicture(dead, () => 5);
		dead.frame(); dead.frame(); dead.frame();
		expectPicture(live);
		awaitPicture(live, () => drawn);
		live.frame(); drawn++; live.frame();
		vi.advanceTimersByTime(PICTURE_MS * 2);
		expect(dead.end).toHaveBeenCalledTimes(1);
		expect(live.end).not.toHaveBeenCalled();
	});
	it('a hidden session gets four times as long', () => {
		const s = session('hidden');
		expectPicture(s);
		vi.advanceTimersByTime(PICTURE_MS * 3);
		expect(s.end).not.toHaveBeenCalled();
		vi.advanceTimersByTime(PICTURE_MS * 2);
		expect(s.end).toHaveBeenCalledTimes(1);
	});
});
