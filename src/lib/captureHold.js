// 1.92 int (#820 L3): a capture (a scene thumbnail, the AI screenshot) draws the SAVED shape, never a live edit's
// tween. editPlayer swaps a tween into the scene's onBeforeRender for every render; a capture holds this counter
// around its synchronous render + read, and editPlayer skips the swap while it is held. A leaf with no imports, so
// the boot chunks that take a thumbnail do not pull the player in.
let held = 0;

/** true while a capture renders */
export const captureHeld = () => held > 0;

/** hold until the returned release runs (once) @returns {() => void} */
export function holdCapture() {
	held++;
	let done = false;
	return () => {
		if (done) return;
		done = true;
		held = Math.max(0, held - 1);
	};
}

/** run fn (one synchronous render + read) as a capture @template T @param {() => T} fn @returns {T} */
export function asCapture(fn) {
	const release = holdCapture();
	try {
		return fn();
	} finally {
		release();
	}
}
