// PHOTOSENSITIVITY, the sky's part. A look that arrives from the room (sky, fog, exposure, lights, storm) can change
// the whole view at once. Small steps show as they come; a large jump asks the shared flash guard first
// (storm/flashGuard.js: two a second, one in two seconds when reduced). A jump that is refused waits, and the newest
// one waiting is the one shown, so every device ends on the same look. A LEAF: imports nothing.

/** A step no larger than this, measured from the last large jump, shows at once. Half of the 10 % that counts as a
 * flash, so going back and forth around one place stays under it. */
export const SMALL_STEP = 0.05;

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
/** @param {string} h */
const channels = (h) => (h.length < 5 ? [1, 2, 3].map((i) => parseInt(h[i] + h[i], 16)) : [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));

/**
 * How far two looks are apart, 0 (the same) to 1. Numbers by their share of the larger one (of 1 below that), hex
 * colours by their widest channel, lists and records by their widest member. Anything this cannot measure (another
 * shape, another word, a whole number too large to be a level) is 1: unknown counts as a jump.
 * @param {any} a @param {any} b @param {number} [depth] @returns {number}
 */
export function lookJump(a, b, depth = 0) {
	if (a === b) return 0;
	if (typeof a === 'number' && typeof b === 'number') {
		if (!Number.isFinite(a) || !Number.isFinite(b)) return 1;
		// a colour kept as a whole number hides a channel in a small share
		if (Math.max(Math.abs(a), Math.abs(b)) > 0xffff) return 1;
		return Math.min(1, Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1));
	}
	if (typeof a === 'string' && typeof b === 'string') {
		if (!HEX.test(a) || !HEX.test(b)) return 1;
		const [x, y] = [channels(a), channels(b)];
		return Math.max(...x.map((v, i) => Math.abs(v - y[i]))) / 255;
	}
	if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || depth >= 8) return 1;
	if (Array.isArray(a) !== Array.isArray(b)) return 1;
	const keys = Object.keys(a);
	if (keys.length !== Object.keys(b).length) return 1;
	let most = 0;
	for (const key of keys) {
		if (!Object.hasOwn(b, key)) return 1;
		most = Math.max(most, lookJump(a[key], b[key], depth + 1));
		if (most >= 1) return 1;
	}
	return most;
}

/**
 * @param {{allow: (nowMs: number, reduced: boolean) => boolean, step?: number}} opts `allow` is the flash guard's
 * @returns {{pass: (shown: any, next: any, nowMs: number, reduced: boolean) => boolean, reset: () => void}}
 */
export function createSwingGate({ allow, step = SMALL_STEP }) {
	/** the look at the last large jump: steps are measured from it, so a staircase of small ones is a jump too */
	let anchor;
	return {
		/** may `next` show now? A refusal changes nothing here: ask again later with the newest look */
		pass(shown, next, nowMs, reduced) {
			if (anchor === undefined) anchor = shown;
			if (lookJump(anchor, next) <= step) return true;
			if (!allow(nowMs, reduced)) return false;
			anchor = next;
			return true;
		},
		/** the look was changed on this device: measure from what shows */
		reset: () => (anchor = undefined)
	};
}
