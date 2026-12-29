// THE LOADING SCREEN'S NUMBERS (a LEAF: no imports, pure, unit-tested).
//
// One model for the play link's full screen, the editor's slim line and a guest's line. It is fed
// what the app really knows and answers with the ONE line to show and where the bar stands:
//
//   "Downloading 12 of 43 MB"      the scene file (size unknown: "Downloading 12 MB", a moving bar)
//   "Loading objects 34 of 120"    objects standing in the world
//   "Getting the picture ready"    everything near the start stands; shaders and the first frames
//   "3 objects did not load"       the end when some never came (their names beside it)
//
// RULES it keeps, whatever the inputs do:
//   * real numbers only: nothing is shown that was not counted (no made-up percentage);
//   * the bar never runs backwards and a count never falls (a total may grow: a guest learns of
//     more objects, a pack adds pieces);
//   * after START_ANYWAY_MS without the start a "Start anyway" offer;
//   * a load that ends inside QUIET_MS never shows a screen at all.

export const START_ANYWAY_MS = 20000;
export const QUIET_MS = 300;
/** bar shares: the download, the objects, the picture */
const DOWNLOAD_END = 0.5;
const OBJECTS_END = 0.95;

/**
 * @typedef {'boot'|'download'|'objects'|'picture'|'done'} LoadStep
 * @typedef {{
 *   step: LoadStep,
 *   bytes?: number, bytesTotal?: number,
 *   done?: number, total?: number,
 *   failed?: string[]
 * }} LoadInput
 * @typedef {{
 *   step: LoadStep, line: string, fraction: number, moving: boolean,
 *   startAnyway: boolean, failed: string[], done: number, total: number
 * }} LoadView
 */

/** "12 of 43 MB": whole MB from 10 MB up, one decimal under it (a 1.2 MB scene must not read "1 of 1").
 * @param {number} bytes @param {number} [total] 0 = unknown */
export function megabytes(bytes, total = 0) {
	const fine = (total > 0 ? total : bytes) < 10 * 1048576;
	const f = (/** @type {number} */ b) => (fine ? (Math.floor((b / 1048576) * 10) / 10).toFixed(1) : String(Math.floor(b / 1048576)));
	return total > 0 ? f(Math.min(bytes, total)) + ' of ' + f(total) + ' MB' : f(bytes) + ' MB';
}

/** @param {string[]} failed */
export function failedLine(failed) {
	return failed.length === 1 ? '1 object did not load' : failed.length + ' objects did not load';
}

/** @param {number} [startedAt] ms clock value of the load's start */
export function createLoadProgress(startedAt = 0) {
	let fraction = 0;
	let bytes = 0;
	let done = 0;
	let total = 0;
	/** @type {LoadStep} */
	let step = 'boot';
	const ORDER = ['boot', 'download', 'objects', 'picture', 'done'];
	return {
		/** @param {LoadInput} input @param {number} now @returns {LoadView} */
		update(input, now) {
			// a step never goes back either (a late pack piece does not return the screen to "Downloading")
			if (ORDER.indexOf(input.step) > ORDER.indexOf(step)) step = input.step;
			const failed = input.failed ?? [];
			let line = 'Loading';
			let moving = false;
			let at = fraction;
			if (step === 'download') {
				bytes = Math.max(bytes, input.bytes ?? 0);
				const size = Math.max(input.bytesTotal ?? 0, 0);
				line = 'Downloading ' + megabytes(bytes, size >= bytes ? size : 0);
				if (size >= bytes && size > 0) at = (bytes / size) * DOWNLOAD_END;
				else moving = true;
			} else if (step === 'objects') {
				total = Math.max(total, input.total ?? 0);
				done = Math.min(total, Math.max(done, input.done ?? 0));
				line = 'Loading objects ' + done + ' of ' + total;
				at = DOWNLOAD_END + (total > 0 ? done / total : 0) * (OBJECTS_END - DOWNLOAD_END);
			} else if (step === 'picture') {
				line = 'Getting the picture ready';
				at = OBJECTS_END;
			} else if (step === 'done') {
				line = failed.length ? failedLine(failed) : '';
				at = 1;
			} else moving = true;
			fraction = Math.max(fraction, Math.min(1, at));
			return {
				step,
				line,
				fraction,
				moving,
				startAnyway: step !== 'done' && now - startedAt >= START_ANYWAY_MS,
				failed,
				done,
				total
			};
		}
	};
}

/**
 * Does a load that took `ms` deserve a screen? (a cached second visit: no flash)
 * @param {number} ms
 */
export function worthShowing(ms) {
	return ms >= QUIET_MS;
}

/**
 * WHAT MUST STAND BEFORE THE START: the ground, the player and everything near. A piece still
 * loading holds the start when its box (min xyz, max xyz) comes within `radius` of the start
 * point; the ground is simply a piece whose box the player stands on or in (distance 0). Far
 * pieces may arrive after the start.
 * @param {number[] | null | undefined} box [minX, minY, minZ, maxX, maxY, maxZ]
 * @param {number[]} start [x, y, z]
 * @param {number} [radius]
 */
export function holdsStart(box, start, radius = NEAR_RADIUS) {
	if (!box || box.length < 6) return true; // size unknown: it could be the ground
	let d2 = 0;
	for (let i = 0; i < 3; i++) {
		const v = start[i] ?? 0;
		const lo = Math.min(box[i], box[i + 3]);
		const hi = Math.max(box[i], box[i + 3]);
		const d = v < lo ? lo - v : v > hi ? v - hi : 0;
		d2 += d * d;
	}
	return d2 <= radius * radius;
}
export const NEAR_RADIUS = 40;
