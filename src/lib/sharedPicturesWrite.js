// The WRITE half of sharedPictures.js (see it for the file shape). It rides the lazy chunk of sharedGeometryWrite.js:
// only the writers load it, so the boot carries the small read half only.

import { PICTURES_EXPAND_MAX, STAND_IN, isPicture } from './sharedPictures.js';

/** a picture shorter than this costs about as much as the reference to it */
const MIN_CHARS = 512;

/**
 * The payload as it is stored: repeated pictures moved into `sharedPictures`. Returns the SAME object when nothing
 * repeats; otherwise a copy down to the rows that change (the live payload, and the live userData in it, are never
 * written). What the reader would refuse is not shared: past `max` characters of uses the rest stay in full.
 * @param {any} payload @param {number} [max] @returns {any}
 */
export function sharePictures(payload, max = PICTURES_EXPAND_MAX) {
	const objects = Array.isArray(payload?.objects) ? payload.objects : null;
	if (!objects || 'sharedPictures' in payload) return payload;
	/** @type {Map<string, number>} picture -> uses */
	const uses = new Map();
	const count = (/** @type {any} */ url) => {
		if (isPicture(url) && url.length >= MIN_CHARS) uses.set(url, (uses.get(url) ?? 0) + 1);
	};
	for (const el of objects) {
		for (const image of Array.isArray(el?.images) ? el.images : []) count(image?.url);
		for (const m of Array.isArray(el?.materials) ? el.materials : []) count(m?.userData?.mapDataUrl);
	}
	/** @type {string[]} */
	const table = [];
	/** @type {Map<string, number>} picture -> table row */
	const rows = new Map();
	let room = max;
	for (const [url, n] of uses)
		if (n > 1 && n * url.length <= room) {
			rows.set(url, table.push(url) - 1);
			room -= n * url.length;
		}
	if (!table.length) return payload;
	const out = objects.map((/** @type {any} */ el) => {
		const inImages = Array.isArray(el?.images) && el.images.some((/** @type {any} */ i) => rows.has(i?.url));
		const inMaterials = Array.isArray(el?.materials) && el.materials.some((/** @type {any} */ m) => rows.has(m?.userData?.mapDataUrl));
		if (!inImages && !inMaterials) return el;
		const next = { ...el };
		if (inImages)
			next.images = el.images.map((/** @type {any} */ image) => {
				const row = rows.get(image?.url);
				return row === undefined ? image : { ...image, url: STAND_IN, sharedPicture: row };
			});
		if (inMaterials)
			next.materials = el.materials.map((/** @type {any} */ m) => {
				const row = rows.get(m?.userData?.mapDataUrl);
				return row === undefined ? m : { ...m, userData: { ...m.userData, mapDataUrl: STAND_IN }, sharedMapPicture: row };
			});
		return next;
	});
	return { ...payload, objects: out, sharedPictures: table };
}
