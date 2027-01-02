// NET-16: ASK A PEER AND WAIT FOR ITS ANSWER, written once.
//
// A request goes out with an id, the answer echoes the id, and the asker resolves the one promise waiting on it.
// No answer in time resolves the caller's own "no" (never a throw, never a hang). The caller owns the wire: it
// passes a `send` that returns whether the message left (this leaf never touches a connection), and it settles an
// id when the answer arrives in its dispatcher.
//
// A LEAF that imports NOTHING; timers are injectable so the table is a vitest unit.

/**
 * @template R
 * @typedef {{
 *   ask: (send: () => boolean, id: string, ms: number, onTimeout: R, notSent?: R) => Promise<R>,
 *   wait: (id: string, ms: number, onTimeout: R) => Promise<R>,
 *   extend: (id: string, ms: number, onTimeout: R) => boolean,
 *   settle: (id: string, answer: R) => boolean,
 *   has: (id: string) => boolean,
 *   size: () => number
 * }} AskTable
 */

/**
 * One pending table: id -> who waits + its timer.
 * @template R
 * @param {{setTimeout?: typeof setTimeout, clearTimeout?: typeof clearTimeout}} [timers]
 * @returns {AskTable<R>}
 */
export function createAsks(timers = {}) {
	// looked up at each call, never captured at creation: a module-level table is made before a test installs fake timers
	/** @type {(fn: () => void, ms: number) => ReturnType<typeof setTimeout>} */
	const set = (fn, ms) => (timers.setTimeout ?? globalThis.setTimeout)(fn, ms);
	/** @param {ReturnType<typeof setTimeout>} t */
	const clear = (t) => (timers.clearTimeout ?? globalThis.clearTimeout)(t);
	/** @type {Map<string, {done: (r: R) => void, timer: ReturnType<typeof setTimeout>}>} */
	const pending = new Map();

	/** @param {string} id @param {R} answer */
	function settle(id, answer) {
		const p = pending.get(id);
		if (!p) return false;
		clear(p.timer);
		pending.delete(id);
		p.done(answer);
		return true;
	}

	/** wait for the answer to a request already sent @param {string} id @param {number} ms @param {R} onTimeout */
	function wait(id, ms, onTimeout) {
		return /** @type {Promise<R>} */ (
			new Promise((resolve) => {
				const old = pending.get(id);
				if (old) clear(old.timer);
				pending.set(id, { done: resolve, timer: set(() => settle(id, onTimeout), ms) });
			})
		);
	}

	return {
		/** send, then wait; a send that did not leave resolves `notSent` (default: `onTimeout`) at once */
		ask(send, id, ms, onTimeout, notSent) {
			let sent = false;
			try {
				sent = send() === true;
			} catch {
				sent = false;
			}
			if (!sent) return Promise.resolve(notSent === undefined ? onTimeout : notSent);
			return wait(id, ms, onTimeout);
		},
		wait,
		/** give a waiting request more time (a person's card is up), with what it resolves if that passes too */
		extend(id, ms, onTimeout) {
			const p = pending.get(id);
			if (!p) return false;
			clear(p.timer);
			p.timer = set(() => settle(id, onTimeout), ms);
			return true;
		},
		settle,
		has: (id) => pending.has(id),
		size: () => pending.size
	};
}
