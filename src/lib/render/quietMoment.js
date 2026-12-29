// A QUIET MOMENT (2.10.1): the automatic checkpoint and its picture wait until the person's hands are still, so the short stop
// a picture costs never falls into a drag, an orbit or a line being typed. Loaded with the first automatic checkpoint (cover.js).

/** hands are still when nothing was pressed, turned or typed for this long */
export const QUIET_MS = 400;
/** the longest an automatic checkpoint waits for it; then it is taken anyway (small) */
export const QUIET_WAIT_MS = 4000;

/**
 * Who moved when. Plain numbers in, plain answers out (unit-tested without a page).
 * @param {number} now
 */
export function quietTracker(now = 0) {
	let lastAt = now;
	/** @type {Set<number>} pointers held down */
	const held = new Set();
	return {
		/** a key, a wheel step, a move while something is held @param {number} at */
		moved(at) {
			lastAt = Math.max(lastAt, at);
		},
		/** @param {number} id @param {number} at */
		down(id, at) {
			held.add(id);
			lastAt = Math.max(lastAt, at);
		},
		/** @param {number} id @param {number} at */
		up(id, at) {
			held.delete(id);
			lastAt = Math.max(lastAt, at);
		},
		/** a pointer that left without an up (window blur) */
		reset() {
			held.clear();
		},
		/** @param {number} at @param {number} [ms] */
		quiet(at, ms = QUIET_MS) {
			return held.size === 0 && at - lastAt >= ms;
		},
		/** how long until it can be quiet at the earliest (0 = now; while something is held: one look later) @param {number} at @param {number} [ms] */
		due(at, ms = QUIET_MS) {
			if (held.size) return ms;
			return Math.max(0, ms - (at - lastAt));
		}
	};
}

/** @type {ReturnType<typeof quietTracker> | null} */
let tracker = null;

/** the page's own tracker, listening from the first question on */
function pageTracker() {
	if (tracker) return tracker;
	const t = (tracker = quietTracker(performance.now()));
	if (typeof window === 'undefined') return t;
	const o = { capture: true, passive: true };
	window.addEventListener('pointerdown', (e) => t.down(e.pointerId, performance.now()), o);
	for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, (e) => t.up(/** @type {PointerEvent} */ (e).pointerId, performance.now()), o);
	// a move with nothing held is a hover: no work for the view
	// a drag that began before this watch did is held too (its pointerdown was never seen)
	window.addEventListener('pointermove', (e) => void (e.buttons && t.down(e.pointerId, performance.now())), o);
	for (const type of ['wheel', 'keydown', 'touchmove']) window.addEventListener(type, () => t.moved(performance.now()), o);
	window.addEventListener('blur', () => t.reset());
	return t;
}

/** counted for the suites */
/** start watching the person's hands now: a button already down when the first automatic checkpoint asks must be known
 * (checkpoints.js calls it when the editor starts) */
export function watchQuiet() {
	pageTracker();
}

export const quietDebug = { asked: 0, waitedMs: 0, found: 0, gaveUp: 0 };

/**
 * Resolves in a quiet moment: true when one came, false when `wait` ran out first (the caller goes on anyway).
 * @param {{ ms?: number, wait?: number }} [o] @returns {Promise<boolean>}
 */
export async function whenQuiet({ ms = QUIET_MS, wait = QUIET_WAIT_MS } = {}) {
	const t = pageTracker();
	const t0 = performance.now();
	quietDebug.asked++;
	for (;;) {
		const now = performance.now();
		if (t.quiet(now, ms)) {
			quietDebug.found++;
			quietDebug.waitedMs = Math.round(now - t0);
			return true;
		}
		const left = wait - (now - t0);
		if (left <= 0) {
			quietDebug.gaveUp++;
			quietDebug.waitedMs = Math.round(now - t0);
			return false;
		}
		await new Promise((r) => setTimeout(r, Math.min(left, Math.max(20, t.due(now, ms)))));
	}
}
