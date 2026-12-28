// the film safety net's verdict (src/lib/render/filmCheck.js)
import { describe, it, expect } from 'vitest';
import { flatPicture, emptyRead, lookWay, wayWatch, CANNOT_FILM } from '../../src/lib/render/filmCheck.js';

/** @param {number} n pixels @param {number[]} rgba */
const filled = (n, rgba) => {
	const px = new Uint8ClampedArray(n * 4);
	for (let i = 0; i < n; i++) px.set(rgba, i * 4);
	return px;
};
/** a picture with something in it */
const scene = (n = 400) => {
	const px = filled(n, [20, 30, 40, 255]);
	for (let i = 100; i < 180; i++) px.set([220, 180, 90, 255], i * 4);
	return px;
};

describe('film safety net', () => {
	it('the words are the ruled ones', () => {
		expect(CANNOT_FILM).toBe('This browser cannot film the Cinematic view. Switch to the normal view and record again.');
	});

	it('knows one colour from a picture', () => {
		expect(flatPicture(filled(400, [0, 0, 0, 0]))).toBe(true);
		expect(flatPicture(filled(400, [9, 9, 9, 255]))).toBe(true);
		expect(flatPicture(scene())).toBe(false);
		const dot = filled(400, [0, 0, 0, 255]);
		dot.set([0, 0, 40, 255], 4 * 7);
		expect(flatPicture(dot)).toBe(false);
	});

	it('an empty fast reading of a real view is caught, transparent or black', () => {
		expect(emptyRead(filled(400, [0, 0, 0, 0]), scene())).toBe(true);
		expect(emptyRead(filled(400, [0, 0, 0, 255]), scene())).toBe(true);
		expect(emptyRead(filled(400, [255, 255, 255, 255]), scene())).toBe(true);
	});

	it('a truly black scene does not trip it', () => {
		expect(emptyRead(filled(400, [0, 0, 0, 255]), filled(400, [0, 0, 0, 255]))).toBe(false);
		// read transparent, packed opaque black: the film is seen over black, so it is the same film
		expect(emptyRead(filled(400, [0, 0, 0, 0]), filled(400, [0, 0, 0, 255]))).toBe(false);
		// but a film that keeps transparency would lose the black
		expect(emptyRead(filled(400, [0, 0, 0, 0]), filled(400, [0, 0, 0, 255]), true)).toBe(true);
	});

	it('a scene of one other colour does not trip it, nor a stray pixel or two', () => {
		expect(emptyRead(filled(400, [40, 90, 200, 255]), filled(400, [41, 90, 199, 255]))).toBe(false);
		const stray = filled(400, [0, 0, 0, 255]);
		stray.set([255, 255, 255, 255], 0);
		stray.set([255, 255, 255, 255], 40);
		expect(emptyRead(filled(400, [0, 0, 0, 255]), stray)).toBe(false);
	});

	it('a fast reading with a picture in it is never called empty', () => {
		expect(emptyRead(scene(), filled(400, [0, 0, 0, 255]))).toBe(false);
		expect(emptyRead(scene(), scene())).toBe(false);
	});

	it('odd input says nothing', () => {
		expect(emptyRead(new Uint8ClampedArray(0), new Uint8ClampedArray(0))).toBe(false);
		expect(emptyRead(filled(4, [0, 0, 0, 0]), scene())).toBe(false);
		expect(lookWay(null, null)).toBe('undecided');
		expect(lookWay({ width: 0, height: 0 }, null)).toBe('undecided');
	});
});

describe('the way a canvas is filmed', () => {
	/** a page whose copies of the view hold `flat` or a picture; counts the looks */
	function page(/** @type {{flat: boolean}} */ state) {
		const made = { n: 0 };
		/** @type {any} */ (globalThis).document = {
			createElement: () => {
				made.n++;
				return {
					width: 0,
					height: 0,
					getContext() {
						const c = this;
						return {
							drawImage() {},
							getImageData: () => {
								const data = new Uint8ClampedArray(c.width * c.height * 4);
								if (!state.flat) data[4] = 200;
								return { data };
							}
						};
					}
				};
			}
		};
		return made;
	}
	const view = () => ({ width: 8, height: 8, toBlob: (/** @type {any} */ cb) => cb(null) });
	/** a renderer with a gpu device behind it (the Cinematic view's) */
	const GPU = { backend: { device: { createCommandEncoder() {} }, context: { getCurrentTexture() {} } } };

	it('a canvas with no gpu behind it (the normal view) is fast at once: nothing is looked at', () => {
		const made = page({ flat: true });
		const dom = view();
		expect(lookWay(dom, null)).toBe('fast');
		expect(lookWay(view(), { domElement: {} })).toBe('fast');
		expect(wayWatch().at(dom, null, 0)).toBe('fast');
		expect(made.n).toBe(0);
		delete (/** @type {any} */ (globalThis).document);
	});

	it('a copy with a picture in it = the fast way, remembered for the canvas', () => {
		const state = { flat: false };
		const made = page(state);
		const dom = view();
		const watch = wayWatch();
		expect(watch.at(dom, GPU, 0)).toBe('fast');
		const looks = made.n;
		state.flat = true;
		expect(watch.at(dom, GPU, 1)).toBe('fast');
		expect(wayWatch().at(dom, GPU, 2)).toBe('fast');
		expect(made.n).toBe(looks);
		delete (/** @type {any} */ (globalThis).document);
	});

	it('flat both ways is undecided: six full looks, a second apart, then small ones', async () => {
		const state = { flat: true };
		const made = page(state);
		const dom = view();
		const watch = wayWatch();
		expect(watch.at(dom, GPU, 0)).toBe('pending');
		expect(await watch.answer()).toBe('undecided');
		const perLook = made.n;
		expect(watch.at(dom, GPU, 500)).toBe('undecided'); // too early: no look
		expect(made.n).toBe(perLook);
		for (let i = 1; i < 6; i++) {
			expect(watch.at(dom, GPU, i * 1000)).toBe('pending');
			expect(await watch.answer()).toBe('undecided');
		}
		expect(made.n).toBe(perLook * 6);
		// after that only the small copy is looked at, once a second: one small canvas, nothing packed
		expect(watch.at(dom, GPU, 60000)).toBe('undecided');
		expect(made.n).toBe(perLook * 6 + 1);
		expect(watch.at(dom, GPU, 60500)).toBe('undecided');
		expect(made.n).toBe(perLook * 6 + 1);
		// and in full again at every tenth look (under the fault only a full look can tell)
		for (let i = 7; i < 10; i++) expect(watch.at(dom, GPU, 60000 + i * 1000)).toBe('undecided');
		expect(made.n).toBe(perLook * 6 + 4);
		expect(watch.at(dom, GPU, 75000)).toBe('pending');
		expect(await watch.answer()).toBe('undecided');
		expect(made.n).toBe(perLook * 7 + 4);
		// a picture arrives: the fast way from then on
		state.flat = false;
		expect(watch.at(dom, GPU, 80000)).toBe('fast');
		expect(wayWatch().at(dom, GPU, 80001)).toBe('fast');
		delete (/** @type {any} */ (globalThis).document);
	});

	it('another canvas starts again', async () => {
		const state = { flat: true };
		page(state);
		const watch = wayWatch();
		const a = view();
		expect(watch.at(a, GPU, 0)).toBe('pending');
		const b = view();
		expect(watch.at(b, GPU, 1)).toBe('pending');
		expect(await watch.answer()).toBe('undecided');
		delete (/** @type {any} */ (globalThis).document);
	});
});
