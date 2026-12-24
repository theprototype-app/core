// 102b-papercuts: the WRITE half of sharedGeometry.js (see it for the file shape). A lazy chunk: only the
// .tpscene writer (exportSessionZip, already async) loads it, so the boot carries the small read half only.

import { SHARED_EXPAND_MAX_BYTES } from './sharedGeometry.js';

/** @param {any} g a toJSON geometry entry -> the key two equal shapes share (no uuid, no name) */
function shapeKey(g) {
	return JSON.stringify([g.type, g.data, g.userData ?? null]);
}

/** a buffer geometry entry worth sharing @param {any} g */
function isBuffer(g) {
	return g && typeof g === 'object' && g.type === 'BufferGeometry' && g.data && typeof g.data === 'object' && g.data.attributes?.position;
}

/** the size of a position attribute, for the older build's stand-in box @param {any} data */
function sizeOf(data) {
	const a = data?.attributes?.position?.array;
	const lo = [Infinity, Infinity, Infinity];
	const hi = [-Infinity, -Infinity, -Infinity];
	if (Array.isArray(a))
		for (let i = 0; i + 2 < a.length; i += 3)
			for (let k = 0; k < 3; k++) {
				const v = a[i + k];
				if (v < lo[k]) lo[k] = v;
				if (v > hi[k]) hi[k] = v;
			}
	const d = (/** @type {number} */ k) => (hi[k] > lo[k] ? Math.round((hi[k] - lo[k]) * 1e4) / 1e4 : 0.01);
	return { width: d(0), height: d(1), depth: d(2) };
}

/**
 * The payload as it goes into the file: repeated geometries moved into `sharedGeometries`. Returns the SAME
 * object when nothing repeats; otherwise a shallow copy (the live payload is never changed).
 *
 * The reader refuses a file whose repeats expand past `maxBytes`, so no more repeats are shared than it takes
 * back, counted the way it counts (JSON length of the entry, once per use). The rest are written in full: the
 * file is bigger, and it opens.
 * @param {any} payload @param {number} [maxBytes] @returns {any}
 */
export function shareGeometries(payload, maxBytes = SHARED_EXPAND_MAX_BYTES) {
	const objects = Array.isArray(payload?.objects) ? payload.objects : null;
	if (!objects || Array.isArray(payload.sharedGeometries)) return payload;
	/** @type {Map<string, {n: number, entry: any}>} */
	const seen = new Map();
	for (const el of objects)
		for (const g of Array.isArray(el?.geometries) ? el.geometries : [])
			if (isBuffer(g)) {
				const key = shapeKey(g);
				const row = seen.get(key);
				if (row) row.n++;
				else seen.set(key, { n: 1, entry: { type: g.type, data: g.data, ...(g.userData !== undefined ? { userData: g.userData } : {}) } });
			}
	/** @type {Map<string, {i: number, left: number}>} key -> table index, and how many uses may still name it */
	const index = new Map();
	let room = maxBytes;
	// the most repeated first: sharing them saves the most
	for (const [key, { n, entry }] of [...seen].filter(([, row]) => row.n > 1).sort((a, b) => b[1].n - a[1].n)) {
		const size = JSON.stringify(entry).length;
		const left = Math.min(n, Math.floor(room / size));
		if (left < 2) continue;
		index.set(key, { i: -1, left });
		room -= left * size;
	}
	/** @type {any[]} */
	const table = [];
	if (!index.size) return payload;
	const out = objects.map((/** @type {any} */ el) => {
		if (!Array.isArray(el?.geometries) || !el.geometries.some(isBuffer)) return el;
		let changed = false;
		const geometries = el.geometries.map((/** @type {any} */ g) => {
			if (!isBuffer(g)) return g;
			const key = shapeKey(g);
			const row = index.get(key);
			if (!row || row.left < 1) return g;
			row.left--;
			if (row.i < 0) row.i = table.push(/** @type {any} */ (seen.get(key)).entry) - 1;
			changed = true;
			return { uuid: g.uuid, type: 'BoxGeometry', ...('name' in g ? { name: g.name } : {}), ...sizeOf(g.data), sharedGeometry: row.i };
		});
		return changed ? { ...el, geometries } : el;
	});
	return { ...payload, objects: out, sharedGeometries: table };
}


export { inflateSharedGeometries } from './sharedGeometry.js';
export { sharePictures } from './sharedPicturesWrite.js';
