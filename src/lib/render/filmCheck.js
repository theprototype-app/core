/**
 * Which way a film reads the view: some browsers copy the Cinematic view's canvas as one flat colour
 * (drawImage / createImageBitmap of a WebGPU canvas), with no error. A film made that way would be an
 * empty file. So the FIRST picture of the first film on a canvas is looked at:
 *
 *   1. a 32 x 32 copy the fast way. It has more than one colour: the fast way works, nothing more happens.
 *   2. it is one colour: the same drawing is read the fast way in full, read on the gpu (gpuFilm.js) AND
 *      packed by the canvas itself (toBlob / toDataURL, which read right). Fast flat and packed not = the
 *      film is read on the gpu from then on; when that is empty too, the film stops with words.
 *      A truly black (or one-colour) scene reads equal both ways: nothing is decided. Such pictures are
 *      filmed on the gpu, which is right in every browser, until a look tells more.
 *
 * A canvas with no gpu behind its renderer (the normal view) never has the fault: 'fast' at once, no look.
 *
 * The buffer that runs in the background of Play (momentBuffer.js) never stops the game for a look: its
 * looks are `quick`. A flat small copy is compared with the same drawing read small on the gpu, at once:
 * a picture there = the gpu way. No full copy, nothing packed. Only where the gpu reading itself fails
 * is the full look taken, since nothing else can tell an empty film from a dark scene.
 *
 * Call it in the task of the drawing (the capture stage), like the film's own copy. No browser names.
 */

import { createFilmReader, gpuOf } from './gpuFilm.js';

/** the words a person gets instead of an empty film */
export const CANNOT_FILM = 'This browser cannot film the Cinematic view. Switch to the normal view and record again.';

const SMALL = 32;
/** channel steps two readings of one picture may differ by (packing is lossless: they are equal) */
const NEAR = 8;
/** this many clearly different pixels = another picture (never one stray pixel) */
const MANY = 4;

/**
 * Is the picture one colour? @param {ArrayLike<number>} px RGBA bytes
 * @returns {boolean}
 */
export function flatPicture(px) {
	for (let i = 4; i < px.length; i += 4) {
		for (let c = 0; c < 4; c++) if (Math.abs(px[i + c] - px[c]) > 2) return false;
	}
	return true;
}

/**
 * The verdict: was the fast reading empty while the view was not?
 * @param {ArrayLike<number>} fast RGBA bytes read the fast way
 * @param {ArrayLike<number>} packed RGBA bytes of the same drawing, packed by the canvas (same size)
 * @param {boolean} [alpha] the film keeps transparency (else both are seen over black, as the film is)
 * @returns {boolean}
 */
export function emptyRead(fast, packed, alpha = false) {
	if (!fast.length || fast.length !== packed.length) return false;
	if (!flatPicture(fast)) return false;
	let many = 0;
	for (let i = 0; i < packed.length; i += 4) {
		const fa = fast[i + 3];
		const pa = packed[i + 3];
		let off = alpha && Math.abs(fa - pa) > NEAR;
		for (let c = 0; c < 3 && !off; c++) {
			const f = alpha ? fast[i + c] : (fast[i + c] * fa) / 255;
			const p = alpha ? packed[i + c] : (packed[i + c] * pa) / 255;
			off = Math.abs(f - p) > NEAR;
		}
		if (off && ++many >= MANY) return true;
	}
	return false;
}

/** @param {any} src @param {number} w @param {number} h @returns {Uint8ClampedArray | null} */
function pixelsOf(src, w, h) {
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	const ctx = c.getContext('2d', { willReadFrequently: true });
	if (!ctx) return null;
	ctx.drawImage(src, 0, 0, w, h);
	return ctx.getImageData(0, 0, w, h).data;
}

/** the canvas packs its own drawing (taken at the call) @param {HTMLCanvasElement} dom @returns {Promise<Blob | null>} */
function packed(dom) {
	return new Promise((resolve) => {
		const byUrl = () => {
			try {
				resolve(fetch(dom.toDataURL('image/png')).then((r) => r.blob()));
			} catch {
				resolve(null);
			}
		};
		try {
			if (typeof dom.toBlob === 'function') dom.toBlob((b) => resolve(b), 'image/png');
			else byUrl();
		} catch {
			byUrl();
		}
	});
}

/** the gpu reading of the look: longest side, enough to see what the packed picture shows */
const GPU_SIDE = 1024;
/** flat both ways = undecided (a fade from black, shaders still coming): look again this often; after this
 * many full looks mostly the small copy is looked at (a picture in it = the fast way works), and in full
 * only every so many looks */
const LOOK_EVERY = 1000;
const LOOKS = 6;
const FULL_EVERY = 10;

/** what is known per canvas: the fast way works, or the gpu way is needed @type {WeakMap<object, 'fast' | 'slow'>} */
const ways = new WeakMap();
/** canvases whose quick look could not be read on the gpu: the full look there @type {WeakSet<object>} */
const noQuick = new WeakSet();

/** @typedef {'fast' | 'slow' | 'none' | 'undecided'} Way */

/**
 * Which way can this canvas be filmed? Looked at in the task of a drawing:
 *   'fast'       the browser's copy holds a real picture (as today; remembered for the canvas)
 *   'slow'       the copy is empty while the view is not, and the gpu reading (gpuFilm.js) holds the
 *                picture (remembered for the canvas)
 *   'none'       the copy is empty and the gpu reading is too, or there is none: the words
 *   'undecided'  flat both ways: nothing can be told from this drawing (film it on the gpu: right everywhere)
 * A string = known at once (the usual case: nothing was packed). Else a promise.
 * @param {any} dom the view's canvas @param {any} renderer its renderer
 * @param {{alpha?: boolean, light?: boolean, quick?: boolean, reader?: (renderer: any) => ReturnType<typeof createFilmReader>}} [opts]
 *   light: only the small copy is looked at; quick: the background's look (see above), read with `reader`
 * @returns {Way | Promise<Way>}
 */
export function lookWay(dom, renderer, opts = {}) {
	try {
		if (!dom?.width || !dom?.height || typeof document === 'undefined') return 'undecided';
		const known = ways.get(dom);
		if (known) return known;
		const keep = (/** @type {'fast' | 'slow'} */ way) => (ways.set(dom, way), way);
		// a canvas that is not drawn by a gpu device (the normal view) never reads empty: nothing is looked at
		if (!gpuOf(renderer)) return keep('fast');
		const small = pixelsOf(dom, SMALL, SMALL);
		if (!small) return 'undecided';
		if (!flatPicture(small)) return keep('fast');
		if (opts.light) return 'undecided';
		if (opts.quick && !noQuick.has(dom)) {
			const own = opts.reader?.(renderer) ?? null;
			const failed = own?.stats().failed ?? 0;
			const at = own?.read({ sx: 0, sy: 0, sw: dom.width, sh: dom.height }, SMALL, SMALL) ?? null;
			if (at) {
				return at.then(
					// a picture on the gpu while the copy is one colour: the copy is the empty one
					(g) => (emptyRead(small, g) ? keep('slow') : 'undecided'),
					() => (noQuick.add(dom), /** @type {Way} */ ('undecided'))
				);
			}
			// a full ring only waits for the next look; no gpu reading at all = the full look, here and from now on
			if (own && own.stats().failed === failed) return 'undecided';
			noQuick.add(dom);
		}
		const w = dom.width;
		const h = dom.height;
		const fast = pixelsOf(dom, w, h);
		if (!fast) return 'undecided';
		if (!flatPicture(fast)) return keep('fast');
		// one colour: the same drawing read on the gpu and packed by the canvas itself
		const reader = createFilmReader(renderer);
		const k = Math.min(1, GPU_SIDE / Math.max(w, h));
		const read = reader?.read({ sx: 0, sy: 0, sw: w, sh: h }, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))) ?? null;
		const gpu = read ? read.catch(() => null) : Promise.resolve(null);
		return Promise.all([packed(dom), gpu])
			.then(async ([b, g]) => {
				reader?.dispose();
				if (!b) return 'undecided';
				const bitmap = await createImageBitmap(b);
				const slow = pixelsOf(bitmap, w, h);
				bitmap.close?.();
				if (!slow || !emptyRead(fast, slow, opts.alpha === true)) return 'undecided';
				if (!g) return 'none';
				if (!flatPicture(g)) return keep('slow');
				// one colour on the gpu too: right only when the view IS that one colour
				const same = flatPicture(slow) && [0, 1, 2].every((c) => Math.abs(g[c] - (slow[c] * slow[3]) / 255) <= NEAR);
				return same ? keep('slow') : 'none';
			})
			.catch(() => /** @type {Way} */ ('undecided'));
	} catch {
		return 'undecided';
	}
}

/**
 * One film's (or the moment buffer's) view of the way: ask at every picture that is filmed. Known ways
 * cost a map look-up. 'pending' = a look is being answered. Undecided looks are repeated about once a
 * second: a few full ones, then mostly the small copy; a switch to another canvas starts again.
 * @param {{alpha?: boolean, quick?: boolean, reader?: (renderer: any) => ReturnType<typeof createFilmReader>}} [opts]
 */
export function wayWatch(opts = {}) {
	/** what the last at() spent looking, ms (0 = the way was known, or it was too early for a look) */
	let spent = 0;
	/** @type {any} */
	let seen = null;
	/** @type {'' | 'none'} */
	let held = '';
	/** @type {Promise<Way> | null} */
	let pending = null;
	let tries = 0;
	let next = 0;
	return {
		/**
		 * @param {any} dom @param {any} renderer @param {number} [now]
		 * @returns {Way | 'pending'}
		 */
		at(dom, renderer, now = performance.now()) {
			spent = 0;
			if (dom !== seen) {
				seen = dom;
				held = '';
				pending = null;
				tries = 0;
				next = 0;
			}
			const known = ways.get(dom) || held;
			if (known) return known;
			if (pending) return 'pending';
			if (now < next) return 'undecided';
			next = now + LOOK_EVERY;
			const full = tries < LOOKS || tries % FULL_EVERY === 0;
			tries++;
			const t0 = performance.now();
			const r = lookWay(dom, renderer, full || opts.quick ? opts : { ...opts, light: true });
			spent = performance.now() - t0;
			if (typeof r === 'string') {
				if (r === 'none') held = r;
				return r;
			}
			const mine = (pending = r.then((way) => {
				if (pending === mine) {
					pending = null;
					if (way === 'none') held = way;
				}
				return way;
			}));
			return 'pending';
		},
		/** the look that is being answered, if any @returns {Promise<Way> | null} */
		answer: () => pending,
		/** the time the last at() spent on a look, ms: a look is no running cost of a picture */
		looked: () => spent
	};
}
