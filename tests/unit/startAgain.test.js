// src/lib/render/startAgain.js: the main view's renderer gets a second try on a new canvas, and only one
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { startAgain, AGAIN_MS, mainViewStands, mainViewFailed } from '../../src/lib/render/startAgain.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** what <svelte:boundary> does around <Canvas>: mount, and hand an error to the handler if there is one at that moment
 * @param {ReturnType<typeof startAgain>} s */
function page(s, composer = () => {}) {
	const seen = { canvases: /** @type {any[]} */ ([]), renderer: /** @type {any} */ (null), card: /** @type {any} */ (null) };
	const mount = () => {
		const lose = vi.fn();
		const canvas = /** @type {any} */ ({ lose, getContext: () => ({ getExtension: () => ({ loseContext: lose }) }) });
		seen.canvases.push(canvas);
		try {
			seen.renderer = null;
			const made = s.create(canvas);
			composer(); // components/Outline.svelte, a moment after the renderer
			mainViewStands();
			seen.renderer = made;
		} catch (e) {
			const handler = s.onerror;
			if (handler) handler(e, mount);
			else seen.card = e;
		}
	};
	mount();
	return seen;
}
/** @param {number} times it fails */
const failing = (times) => vi.fn((/** @type {any} */ canvas) => {
	if (times-- > 0) throw new TypeError("Cannot read properties of null (reading 'precision')");
	return { canvas };
});

describe('startAgain', () => {
	it('a start that works is made once', () => {
		const create = failing(0), p = page(startAgain(create));
		vi.advanceTimersByTime(10 * AGAIN_MS);
		expect([create.mock.calls.length, p.canvases.length, p.card]).toEqual([1, 1, null]);
	});
	it('one failure: a moment later it is there, on a new canvas, and the first gave its context back', () => {
		const create = failing(1), p = page(startAgain(create));
		expect([p.renderer, p.card]).toEqual([null, null]);
		vi.advanceTimersByTime(AGAIN_MS);
		expect(p.renderer.canvas).toBe(p.canvases[1]);
		expect(p.canvases[1]).not.toBe(p.canvases[0]);
		expect(p.canvases[0].lose).toHaveBeenCalledTimes(1);
		expect(p.canvases[1].lose).not.toHaveBeenCalled();
		expect(p.card).toBe(null);
	});
	it('a second failure is the card, with its own error, and nothing is tried a third time', () => {
		const create = failing(9), p = page(startAgain(create));
		vi.advanceTimersByTime(20 * AGAIN_MS);
		expect(create).toHaveBeenCalledTimes(2);
		expect(p.card).toBeInstanceOf(TypeError);
	});
	it('other errors are not its business, before and after the start, and a page that is left starts nothing', () => {
		const s = startAgain(failing(0));
		expect(s.onerror).toBe(undefined);
		s.create(/** @type {any} */ ({}));
		mainViewStands();
		expect(s.onerror).toBe(undefined);
		const create = failing(1), left = startAgain(create);
		page(left);
		left.stop();
		vi.advanceTimersByTime(20 * AGAIN_MS);
		expect(create).toHaveBeenCalledTimes(1);
	});
	/** @param {number} times the composer throws */
	const composerFailing = (times) => () => {
		if (times-- > 0) throw new TypeError("Cannot read properties of null (reading 'alpha')");
	};
	it('the context lost between the renderer and the composer: one more start on a new canvas, the first gave its context back', () => {
		const create = failing(0), s = startAgain(create), p = page(s, composerFailing(1));
		expect([p.renderer, p.card, mainViewFailed()]).toEqual([null, null, true]);
		vi.advanceTimersByTime(AGAIN_MS);
		expect(create).toHaveBeenCalledTimes(2);
		expect(p.renderer.canvas).toBe(p.canvases[1]);
		expect(p.canvases[0].lose).toHaveBeenCalledTimes(1);
		expect([p.card, mainViewFailed(), s.onerror]).toEqual([null, false, undefined]);
	});
	it('lost there twice, or once in each place: the card, no third start, and the view counts as failed', () => {
		const twice = failing(0), a = page(startAgain(twice), composerFailing(9));
		vi.advanceTimersByTime(20 * AGAIN_MS);
		expect(twice).toHaveBeenCalledTimes(2);
		expect(a.card).toBeInstanceOf(TypeError);
		expect(mainViewFailed()).toBe(true);
		const mixed = failing(1), b = page(startAgain(mixed), composerFailing(9));
		vi.advanceTimersByTime(20 * AGAIN_MS);
		expect(mixed).toHaveBeenCalledTimes(2);
		expect(b.card).toBeInstanceOf(TypeError);
	});
	it('a start that is still on its way has not failed, and a page that is left forgets it', () => {
		const s = startAgain(failing(0));
		s.create(/** @type {any} */ ({}));
		expect(mainViewFailed()).toBe(false);
		const bad = startAgain(failing(9));
		page(bad);
		expect(mainViewFailed()).toBe(true);
		bad.stop();
		expect(mainViewFailed()).toBe(false);
	});
});
