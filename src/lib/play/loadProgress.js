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
//   * the bar is THREE pieces side by side (download | objects | picture); each fills as its own
//     line says, a finished piece stays full and a piece whose turn has not come stays EMPTY;
//     nothing to download (cached, a guest) = the download piece is full at once;
//   * no piece ever runs backwards and a count never falls (a total may grow: a guest learns of
//     more objects, a pack adds pieces);
//   * after START_ANYWAY_MS without the start a "Start anyway" offer;
//   * a load that ends inside QUIET_MS never shows a screen at all.

export const START_ANYWAY_MS = 20000;
export const QUIET_MS = 300;
/**
 * @typedef {'boot'|'download'|'objects'|'picture'|'done'} LoadStep
 * @typedef {number | 'moving'} LoadPart 0..1, or 'moving' = at work with no number to show
 * @typedef {{
 *   step: LoadStep,
 *   bytes?: number, bytesTotal?: number,
 *   done?: number, total?: number,
 *   failed?: string[]
 * }} LoadInput
 * @typedef {{
 *   step: LoadStep, line: string, parts: LoadPart[],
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

const NAMES_SHOWN = 3;

/** the names under "3 objects did not load": the first few, then "and 12 more". Pure.
 * @param {string[]} failed @returns {string[]} */
export function failedRows(failed) {
	const rows = failed.slice(0, NAMES_SHOWN).map((n) => n || 'Object');
	if (failed.length > NAMES_SHOWN) rows.push('and ' + (failed.length - NAMES_SHOWN) + ' more');
	return rows;
}

/** the screen reader's line: the step in words, without the running numbers. Pure.
 * @param {LoadView} view */
export function spokenLine(view) {
	if (view.step === 'download') return 'Downloading';
	if (view.step === 'objects') return 'Loading objects';
	return view.line || 'Loading';
}

/** @param {number} [startedAt] ms clock value of the load's start */
export function createLoadProgress(startedAt = 0) {
	/** the numbers each piece has reached: download, objects (the picture piece has no number) */
	let down = 0;
	let objs = 0;
	let bytes = 0;
	let size = 0;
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
			const at = ORDER.indexOf(step);
			const failed = input.failed ?? [];
			let line = 'Loading';
			let sized = false;
			if (step === 'download') {
				bytes = Math.max(bytes, input.bytes ?? 0);
				// the size once known stays known (the file is unpacked after its last byte: no new number then)
				size = Math.max(size, input.bytesTotal ?? 0);
				sized = size >= bytes && size > 0;
				line = 'Downloading ' + megabytes(bytes, sized ? size : 0);
				if (sized) down = Math.max(down, Math.min(1, bytes / size));
			} else if (step === 'objects') {
				total = Math.max(total, input.total ?? 0);
				done = Math.min(total, Math.max(done, input.done ?? 0));
				line = 'Loading objects ' + done + ' of ' + total;
				// a total that grew must not pull the piece back: it waits where it stood
				objs = Math.max(objs, total > 0 ? done / total : 0);
			} else if (step === 'picture') line = 'Getting the picture ready';
			else if (step === 'done') line = failed.length ? failedLine(failed) : '';
			/** @type {LoadPart[]} */
			const parts = [
				// past its turn = full (also when there was nothing to download); no size known and no
				// number reached yet = moving
				at > 1 ? 1 : sized || down > 0 ? down : 'moving',
				at > 2 ? 1 : at === 2 ? objs : 0,
				at > 3 ? 1 : at === 3 ? 'moving' : 0
			];
			return {
				step,
				line,
				parts,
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

/**
 * WHAT THE APP KNOWS -> the model's input. Pure.
 *   job       the scene load in progress (sceneLoader's job) or null
 *   missing   pieces that do not stand yet: placeholders still loading, and those that failed
 *   guestLeft / guestTotal   a guest's objects still to come from the host / as the host announced
 *   settled   nothing more holds the screen (see the gate: every piece, or all near the start)
 *   seen      a load was seen at all (before it: "Loading")
 *   pictureReady   sky there and the first whole frames drawn
 * @param {{job?: {phase: string, done: number, total: number, bytes?: number, bytesTotal?: number} | null,
 *   missing?: number, guestLeft?: number, guestTotal?: number, settled?: boolean, seen?: boolean,
 *   pictureReady?: boolean, failed?: string[]}} s
 * @returns {LoadInput}
 */
export function loadInput(s) {
	const missing = Math.max(0, s.missing ?? 0);
	if (s.settled && s.seen) return s.pictureReady ? { step: 'done', failed: s.failed ?? [] } : { step: 'picture' };
	const job = s.job;
	if (job?.phase === 'fetching') return { step: 'download', bytes: job.bytes ?? 0, bytesTotal: job.bytesTotal ?? 0 };
	if (job && (job.phase === 'objects' || job.phase === 'models') && job.total > 0)
		// an object whose model is still a placeholder box does not stand yet
		return { step: 'objects', done: Math.max(0, Math.min(job.done, job.total - missing)), total: job.total };
	const total = s.guestTotal ?? 0;
	if (!job && total > 0) return { step: 'objects', done: Math.max(0, total - Math.max(s.guestLeft ?? 0, missing)), total };
	// a backup, reading, preparing: no number yet, the line stays where it was
	return { step: 'boot' };
}
