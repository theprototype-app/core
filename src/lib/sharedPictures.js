// EQUAL PICTURES ARE SAVED ONCE (the pictures' half of sharedGeometry.js). Every top-level object is toJSON'd on
// its own, so twenty planks with one wood picture wrote that picture twenty times, and a material keeps a second
// copy for the Inspector (`userData.mapDataUrl`). Measured on a camp scene: 268 MB of picture text, 107 MB of it
// distinct. A LEAF (no imports): the writers call `sharePictures` on the way OUT and the one door (format/open.js)
// calls `inflateSharedPictures` on the way IN, so nothing between ever sees the shared form.
//
// Both halves are here, not in a lazy chunk like sharedGeometryWrite.js: a "Backup before" runs `sharePictures` while
// a load waits for it, and awaiting an import there held that load up by about a second on a busy page (a joined
// session waits for the backups of both sides).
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

/** What the uses of one file may add up to, in characters: 200 MB, four times what a whole stored scene may weigh
 * (sessionSize.js MAX_SESSION_BYTES). The restored scene still fits one text, so it can be compared and saved again. */
export const PICTURES_EXPAND_MAX = 4 * 50 * 1024 * 1024;

/** How many uses one file may name: each is a picture of its own to the renderer, however small its text */
export const PICTURE_USES_MAX = 2000;

/** @param {any} row a table row a use may point at */
export function isPicture(row) {
	return typeof row === 'string' && row.startsWith('data:image/');
}

/**
 * Put every shared picture back where it was used (in place) and drop the table. Safe on any payload: one without a
 * table is left alone, and a use that names a missing or wrong row keeps the stand-in. The uses share one string, so
 * nothing is copied. Throws when they add up to more than `max` characters, or are more than `maxUses`.
 * @param {any} payload @param {number} [max] @param {number} [maxUses] @returns {any} the same payload
 */
export function inflateSharedPictures(payload, max = PICTURES_EXPAND_MAX, maxUses = PICTURE_USES_MAX) {
	if (!payload || typeof payload !== 'object' || !('sharedPictures' in payload)) return payload;
	const table = Array.isArray(payload.sharedPictures) ? payload.sharedPictures : [];
	let total = 0;
	let uses = 0;
	/** @param {any} at @param {string} field the use's row number, taken off it @returns {string | null} */
	const take = (at, field) => {
		const i = at[field];
		delete at[field];
		if (!Number.isInteger(i) || i < 0 || !isPicture(table[i])) return null;
		total += table[i].length;
		uses++;
		if (total > max || uses > maxUses) {
			const mb = Math.round(max / 1048576) || 1;
			// `expandsPastMb`: the reason a person is told (sessionSize.js cannotOpenText)
			throw Object.assign(new Error('This scene file repeats its pictures past the limit (' + mb + ' MB, ' + maxUses + ' uses), so it was not opened.'), {
				expandsPastMb: mb,
				expandsWhat: 'pictures',
				...(uses > maxUses ? { expandsPastUses: maxUses } : {})
			});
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

/** a picture shorter than this costs about as much as the reference to it */
const MIN_CHARS = 512;

/**
 * The payload as it is stored: repeated pictures moved into `sharedPictures`. Returns the SAME object when nothing
 * repeats; otherwise a copy down to the rows that change (the live payload, and the live userData in it, are never
 * written). No more uses are shared than the reader takes back; the rest stay in full: the file is bigger, and it opens.
 *
 * A payload in memory never has a table (the door drops it), so one that has a list is a stored record on its way back
 * and is returned as it is. Any other value under the key is no table and is left out.
 * @param {any} payload @param {number} [max] @param {number} [maxUses] @returns {any}
 */
export function sharePictures(payload, max = PICTURES_EXPAND_MAX, maxUses = PICTURE_USES_MAX) {
	const objects = Array.isArray(payload?.objects) ? payload.objects : null;
	if (!objects || Array.isArray(payload.sharedPictures)) return payload;
	if ('sharedPictures' in payload) {
		payload = { ...payload };
		delete payload.sharedPictures;
	}
	/** @type {Map<string, number>} picture -> uses */
	const seen = new Map();
	const count = (/** @type {any} */ url) => {
		if (isPicture(url) && url.length >= MIN_CHARS) seen.set(url, (seen.get(url) ?? 0) + 1);
	};
	for (const el of objects) {
		for (const image of Array.isArray(el?.images) ? el.images : []) count(image?.url);
		for (const m of Array.isArray(el?.materials) ? el.materials : []) count(m?.userData?.mapDataUrl);
	}
	/** @type {string[]} */
	const table = [];
	/** @type {Map<string, {row: number, left: number}>} picture -> table row, and how many uses may still name it */
	const rows = new Map();
	let room = max;
	let roomUses = maxUses;
	// the ones that save the most first
	for (const [url, n] of [...seen].filter(([, n]) => n > 1).sort((a, b) => (b[1] - 1) * b[0].length - (a[1] - 1) * a[0].length)) {
		const left = Math.min(n, roomUses, Math.floor(room / url.length));
		if (left < 2) continue;
		rows.set(url, { row: table.push(url) - 1, left });
		room -= left * url.length;
		roomUses -= left;
	}
	if (!table.length) return payload;
	/** @param {any} url @returns {number | undefined} the row this use may name */
	const use = (url) => {
		const at = rows.get(url);
		if (!at || at.left < 1) return undefined;
		at.left--;
		return at.row;
	};
	const out = objects.map((/** @type {any} */ el) => {
		const inImages = Array.isArray(el?.images) && el.images.some((/** @type {any} */ i) => rows.has(i?.url));
		const inMaterials = Array.isArray(el?.materials) && el.materials.some((/** @type {any} */ m) => rows.has(m?.userData?.mapDataUrl));
		if (!inImages && !inMaterials) return el;
		const next = { ...el };
		if (inImages)
			next.images = el.images.map((/** @type {any} */ image) => {
				const row = use(image?.url);
				return row === undefined ? image : { ...image, url: STAND_IN, sharedPicture: row };
			});
		if (inMaterials)
			next.materials = el.materials.map((/** @type {any} */ m) => {
				const row = use(m?.userData?.mapDataUrl);
				return row === undefined ? m : { ...m, userData: { ...m.userData, mapDataUrl: STAND_IN }, sharedMapPicture: row };
			});
		return next;
	});
	return { ...payload, objects: out, sharedPictures: table };
}
