// A new object goes to the other peers in two steps (commandsHandler.sendObjects): its root at once, and what is
// inside it later: after a short wait, each mesh through the glTF exporter, which answers when it is done. A caller that
// tells someone "it is there" (an agent's build or import) waits for the second step here, or the next edit can reach
// the others before the meshes do: they then hold an empty object, for as long as the sender's page is kept busy.

/**
 * Counts the parts of one send that are still being made ready. `done` resolves true once the walk has ended
 * (`close`) and every part that was begun has ended, whether it was sent or failed; false when the send was given up.
 */
export function createSendTrack() {
	let open = 1;
	/** @type {(sent: boolean) => void} */
	let settle = () => {};
	/** @type {Promise<boolean>} */
	const done = new Promise((resolve) => (settle = resolve));
	const end = () => {
		if (--open === 0) settle(true);
	};
	return {
		done,
		/** a part is being made ready (an export began) */
		begin() {
			open++;
		},
		/** that part was handed over, or failed */
		end,
		/** the walk over the object has ended: nothing more begins */
		close: end,
		/** nothing will be sent (the link or the object is gone) */
		drop() {
			open = -Infinity;
			settle(false);
		}
	};
}

/** the longest an answer waits for its object to be handed to the other peers */
export const SENT_WAIT_MS = 30000;

/**
 * Wait for a send, but not for ever: a page whose exporter never answers must still answer its caller.
 * @param {Promise<boolean> | null | undefined} sent what sendObjects returned
 * @param {number} [ms]
 * @param {(fn: () => void, ms: number) => any} [timer]
 * @returns {Promise<'sent' | 'dropped' | 'late'>}
 */
export function sentWithin(sent, ms = SENT_WAIT_MS, timer = setTimeout) {
	if (!sent) return Promise.resolve('sent');
	return new Promise((resolve) => {
		const t = timer(() => resolve('late'), ms);
		const end = (/** @type {'sent' | 'dropped'} */ how) => {
			clearTimeout(t);
			resolve(how);
		};
		sent.then(
			(ok) => end(ok ? 'sent' : 'dropped'),
			() => end('dropped')
		);
	});
}

/** what the answer says when the wait ran out */
export const LATE_NOTE = 'It is in this scene, but it was still being sent to the other people when this answer was written: wait a moment before the next edit of it, or they may get that edit first.';
