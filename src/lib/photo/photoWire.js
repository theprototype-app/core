// Roadmap 98 P2 — PHOTO MODE'S HAND-OFF WIRE CHECKS, split out of photoCore.js (int 1.92 boot diet): wireValidate.js
// reads them on every page's boot, while the rest of photoCore (where a still is made, the budget, the parity table)
// is Photo mode's own and loads with it. photoCore.js re-exports these. Imports NOTHING.

/** a hand-off answer's PNG may not exceed this (peerjs carries 12 MB messages; leave headroom) */
export const MAX_RESULT_BYTES = 10 * 1024 * 1024;

/** @param {any} v @param {number} n */
const isNums = (v, n) => Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));

/**
 * `photoreq` — {id, pos[3], quat[4], fov, near, far, width, height, samples, seconds, denoise}
 * @param {any} d @returns {boolean}
 */
export function validPhotoRequest(d) {
	return (
		!!d &&
		typeof d.id === 'string' &&
		d.id.length > 0 &&
		d.id.length <= 64 &&
		isNums(d.pos, 3) &&
		isNums(d.quat, 4) &&
		typeof d.fov === 'number' &&
		d.fov > 1 &&
		d.fov < 179 &&
		[d.width, d.height, d.samples, d.seconds].every((x) => x === undefined || (typeof x === 'number' && Number.isFinite(x)))
	);
}

/**
 * `photores` — {id, png?: bytes, error?: string, samples?, ms?, progress?}; a progress ping carries neither png nor error
 * @param {any} d @returns {boolean}
 */
export function validPhotoResult(d) {
	if (!d || typeof d.id !== 'string' || d.id.length > 64) return false;
	if (d.error !== undefined && (typeof d.error !== 'string' || d.error.length > 300)) return false;
	if (d.png !== undefined) {
		const n = d.png?.byteLength;
		if (typeof n !== 'number' || n <= 0 || n > MAX_RESULT_BYTES) return false;
	}
	for (const k of ['samples', 'ms', 'progress']) if (d[k] !== undefined && !(typeof d[k] === 'number' && Number.isFinite(d[k]))) return false;
	return true;
}
