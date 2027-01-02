// PHOTOSENSITIVITY. Everything in the app that flashes a large part of the view asks here first: the storm's sky
// flash, a Lightning node, the Screen Flash node. WCAG 2.3.1 draws the line at three flashes in one second; this
// allows two, for everyone, with no way to lift it. Reduced = at least two seconds apart (and the storm then swells
// instead of flashing, stormCore.skyLevel). A LEAF: imports nothing.

export const FLASHES_PER_SECOND = 2;
export const REDUCED_GAP_MS = 2000;

/** One shared window over every source. @returns {{allow: (nowMs: number, reduced: boolean) => boolean, reset: () => void}} */
export function createFlashGuard() {
	/** @type {number[]} */
	let taken = [];
	return {
		allow(nowMs, reduced) {
			// a clock that stepped back keeps its old marks (they lie ahead of now and still count)
			taken = taken.filter((t) => nowMs - t < REDUCED_GAP_MS);
			if (taken.filter((t) => reduced || nowMs - t < 1000).length >= (reduced ? 1 : FLASHES_PER_SECOND)) return false;
			taken.push(nowMs);
			return true;
		},
		reset: () => (taken = [])
	};
}

export const flashGuard = createFlashGuard();

/** Saturated red flashes are the riskiest: keep red under 0.8 of the colour by washing it out. #rgb, #rrggbb and
 * #rrggbbaa are read (alpha dropped); anything else is white. @param {any} hex */
export function safeFlashColor(hex) {
	const h = String(hex ?? '').toLowerCase();
	if (!/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(h)) return '#ffffff';
	const [r, g, b] = h.length < 5 ? [1, 2, 3].map((i) => parseInt(h[i] + h[i], 16)) : [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
	const lift = r / (r + g + b) < 0.8 ? 0 : Math.ceil(r * 0.15); // black divides to NaN and lifts by 0
	return '#' + [r, Math.max(g, lift), Math.max(b, lift)].map((v) => v.toString(16).padStart(2, '0')).join('');
}
