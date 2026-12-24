// EQUAL PICTURES ARE SAVED ONCE (the pictures' half of sharedGeometry.js). Every top-level object is toJSON'd on
// its own, so twenty planks with one wood picture wrote that picture twenty times, and a material keeps a second
// copy for the Inspector (`userData.mapDataUrl`). Measured on a camp scene: 268 MB of picture text, 107 MB of it
// distinct. A LEAF (no imports): the writers call `sharePictures` (sharedPicturesWrite.js, a lazy chunk) on the
// way OUT and the one door (format/open.js) calls `inflateSharedPictures` on the way IN, so nothing between
// ever sees the shared form.
//
// THE FILE: `sharedPictures: ["data:image/...", ...]` beside `objects`. A picture used twice or more is a row there
// and each use keeps a 1x1 stand-in an OLDER build can still read (it shows the plain colour):
//   images[k]    {uuid, url: STAND_IN, sharedPicture: <row>}
//   materials[k] {..., userData: {mapDataUrl: STAND_IN}, sharedMapPicture: <row>}
// Rows are matched by their whole text, so two different pictures can never be taken for one. A file without
// repeats is written byte for byte as before.

/** what an older build, and a use whose row is missing, shows: one white pixel */
export const STAND_IN =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4////fwAJ+wP9KobjigAAAABJRU5ErkJggg==';

/** What the uses of one file may add up to, in characters: 512 MB, about the longest text a browser can hold, so a file
 * with a table never names more picture than one without a table could have carried. */
export const PICTURES_EXPAND_MAX = 512 * 1024 * 1024;

/** @param {any} row a table row a use may point at */
export function isPicture(row) {
	return typeof row === 'string' && row.startsWith('data:image/');
}

/**
 * Put every shared picture back where it was used (in place) and drop the table. Safe on any payload: one without a
 * table is left alone, and a use that names a missing or wrong row keeps the stand-in. The uses share one string, so
 * nothing is copied. Throws when they add up to more than `max` characters.
 * @param {any} payload @param {number} [max] @returns {any} the same payload
 */
export function inflateSharedPictures(payload, max = PICTURES_EXPAND_MAX) {
	if (!payload || typeof payload !== 'object' || !('sharedPictures' in payload)) return payload;
	const table = Array.isArray(payload.sharedPictures) ? payload.sharedPictures : [];
	let total = 0;
	/** @param {any} at @param {string} field the use's row number, taken off it @returns {string | null} */
	const take = (at, field) => {
		const i = at[field];
		delete at[field];
		if (!Number.isInteger(i) || i < 0 || !isPicture(table[i])) return null;
		total += table[i].length;
		if (total > max) {
			const mb = Math.round(max / 1048576) || 1;
			// `expandsPastMb`: the reason a person is told (sessionSize.js cannotOpenText)
			throw Object.assign(new Error('This scene file expands to more than ' + mb + ' MB of pictures, so it was not opened.'), { expandsPastMb: mb, expandsWhat: 'pictures' });
		}
		return table[i];
	};
	for (const el of Array.isArray(payload.objects) ? payload.objects : []) {
		for (const image of Array.isArray(el?.images) ? el.images : [])
			if (image && typeof image === 'object' && 'sharedPicture' in image) image.url = take(image, 'sharedPicture') ?? STAND_IN;
		for (const m of Array.isArray(el?.materials) ? el.materials : [])
			if (m && typeof m === 'object' && 'sharedMapPicture' in m) {
				const url = take(m, 'sharedMapPicture');
				if (url && m.userData && typeof m.userData === 'object') m.userData.mapDataUrl = url;
			}
	}
	delete payload.sharedPictures;
	return payload;
}

/** The payload with its repeated pictures held once; the same object when none repeats, and when the part that does it
 * cannot load (offline): a bigger save is still a save. The live payload is not written. @param {any} payload */
export async function withSharedPictures(payload) {
	try {
		return (await import('./sharedGeometryWrite.js')).sharePictures(payload);
	} catch (error) {
		console.warn('Repeated pictures are stored in full:', error);
		return payload;
	}
}
