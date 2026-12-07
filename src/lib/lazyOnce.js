// reference-consent-dispatch (1.92): a lazily loaded module, KEPT once loaded. A LEAF (imports nothing).
// peerHandler loads a relay module (confirmGate.js) only when its first message arrives, so a session that never uses it
// never loads it. Before this, EVERY later message went through import(...).then as well: a module already evaluated still
// costs task hops, and on a slow page (headless, ~850 ms frames) that measured 5.2-5.5 s per message, longer than the 3 s
// gateOwner waits for an owner's answer it already has. Now the first message loads it and every later one is handed to it
// in the same task. Order is kept: messages that arrive while it loads queue on the one load, in arrival order.
// A failed load is swallowed (as the old `.catch(() => {})` did) and the next message tries again.
// uv-peer-latency: a caller that must SEE failures (a remote's uvpaint is a wire error, #822) passes `fail`: it gets a failed
// load and a `use` that throws or rejects, on either path. Same hop cost there: a uvpaint after a commit waited 1.2-2.0 s in
// import(...).then on a busy peer (2048 map, Mac Chromium) though uvEditor was loaded long before.

/**
 * @template M
 * @param {() => Promise<M>} load the dynamic import
 * @returns {(use: (m: M) => unknown, fail?: (e: unknown) => void) => void}
 */
export function lazyOnce(load) {
	/** @type {M | null} */
	let mod = null;
	/** @type {Promise<M> | null} */
	let loading = null;
	return (use, fail) => {
		if (mod) {
			if (!fail) {
				use(mod);
				return;
			}
			try {
				const r = /** @type {any} */ (use(mod));
				if (r && typeof r.then === 'function') r.then(null, fail);
			} catch (e) {
				fail(e);
			}
			return;
		}
		loading ??= load().then(
			(m) => (mod = m),
			(e) => {
				loading = null;
				throw e;
			}
		);
		loading.then(use).catch(fail ?? (() => {}));
	};
}
