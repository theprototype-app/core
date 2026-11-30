// mac-walls-load-hold — ONE CALL IN FLIGHT AT A TIME (a leaf: imports nothing, unit-tested).
//
// rapier3d-compat's init() is not re-entrant: two calls that overlap instantiate the wasm twice, and a world built
// between them dies on the second ("unreachable"; "memory access out of bounds" from rapier's finalizers). On #719 a
// guest's Play asked for rapier twice in one tick (sim-on-play and the walker's query world), and the Tavern guest's
// walker fell to the plane. physics.warmup() runs through this, so every caller shares the warmup in flight.

/**
 * Overlapping calls share the one in flight; once it settles (resolved or rejected) the next call runs again, so a
 * load that failed can be retried.
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {() => Promise<T>}
 */
export function singleFlight(fn) {
	/** @type {Promise<T> | null} */
	let inFlight = null;
	return () =>
		(inFlight ??= Promise.resolve()
			.then(fn)
			.finally(() => {
				inFlight = null;
			}));
}
