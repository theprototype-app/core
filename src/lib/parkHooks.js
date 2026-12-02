// 68 — a registry of extra PARKS for flowRuntime.parkAnimatedAtBase (golden rule 10).
//
// Imports nothing, so any runtime can register without reaching into flowRuntime's
// import family (history ← flowRuntime cycles). A hook temporarily puts its objects back
// at their authored base and returns the function that re-applies what it lifted; every
// serializer that already parks therefore saves base poses for the new runtime too. The
// first user is the sequencer's property tracks (propPlayback.js).

/** @type {Set<() => (() => void) | null | void>} */
const hooks = new Set();

/** @param {() => (() => void) | null | void} fn @returns {() => void} unregister */
export function registerParkHook(fn) {
	hooks.add(fn);
	return () => hooks.delete(fn);
}

/**
 * fix-autosave-stamp-2: NESTED PARKS. Wrap a park so only the OUTERMOST holder parks and only the
 * LAST one out restores. Autosave and the file exports hold a park across an async GLTF export; a
 * synchronous serialiser (a session save, an undo snapshot) that parked and restored inside that
 * window re-applied the live state while the export was still reading — a layer-hidden object went
 * back to hidden and the export dropped it. A second ASYNC holder is covered the same way: the first
 * export finishing no longer restores under the second one. A nested holder sees the parked state the
 * outer one made (what was parked when it began); what changes meanwhile is parked by the next save.
 * @param {() => (() => void) | null | void} park @returns {() => () => void} the shared park
 */
export function outermostPark(park) {
	let depth = 0;
	/** @type {(() => void) | null | void} */
	let undo = null;
	return () => {
		if (depth === 0) undo = park(); // a throw leaves nothing held
		depth++;
		let done = false;
		return () => {
			if (done) return;
			done = true;
			depth--;
			if (depth > 0) return;
			const u = undo;
			undo = null;
			if (typeof u === 'function') u();
		};
	};
}

/** Park every registered runtime; the returned function restores them (idempotent). */
export const runParkHooks = outermostPark(() => {
	/** @type {(() => void)[]} */
	const undo = [];
	for (const fn of hooks) {
		try {
			const u = fn();
			if (typeof u === 'function') undo.push(u);
		} catch (error) {
			console.warn('park hook:', error);
		}
	}
	return () => {
		for (const u of undo.reverse()) u();
	};
});
