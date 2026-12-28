/**
 * The film safety net: some browsers copy the Cinematic view's canvas as one flat colour
 * (drawImage / createImageBitmap of a WebGPU canvas), with no error. A film made that way would be an
 * empty file. So the FIRST picture of every film is looked at once:
 *
 *   1. a 32 x 32 copy the fast way. It has more than one colour: the fast way works, nothing more happens.
 *   2. it is one colour: the same drawing is read the fast way in full AND packed by the canvas itself
 *      (toBlob / toDataURL, which read right). Only when the fast one is flat and the packed one is not,
 *      the film cannot be made here. A truly black (or one-colour) scene reads equal both ways and passes.
 *
 * Call it in the task of the drawing (the capture stage), like the film's own copy. No browser names.
 */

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

/**
 * Look at a film's first picture. Null = the fast way reads a real picture (the usual case, nothing
 * was packed). Else a promise: true = the film would be empty though the view is not.
 * @param {any} dom the view's canvas, in the task of its drawing
 * @param {{alpha?: boolean}} [opts]
 * @returns {Promise<boolean> | null}
 */
export function firstPicture(dom, opts = {}) {
	try {
		if (!dom?.width || !dom?.height || typeof document === 'undefined') return null;
		const small = pixelsOf(dom, SMALL, SMALL);
		if (!small || !flatPicture(small)) return null;
		const w = dom.width;
		const h = dom.height;
		const fast = pixelsOf(dom, w, h);
		if (!fast || !flatPicture(fast)) return null;
		const blob = packed(dom);
		return blob
			.then(async (b) => {
				if (!b) return false;
				const bitmap = await createImageBitmap(b);
				const slow = pixelsOf(bitmap, w, h);
				bitmap.close?.();
				return !!slow && emptyRead(fast, slow, opts.alpha === true);
			})
			.catch(() => false);
	} catch {
		return null;
	}
}
