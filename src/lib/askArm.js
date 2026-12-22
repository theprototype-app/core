// A question a connected app can time (its call makes the toast appear) must not be answerable by a click the
// person had already started somewhere else. The asking side marks its buttons here; the toast row
// (Toasts.svelte) keeps a marked button disabled until its wait is over and takes only a real press. The
// history bell's copies and the functions themselves are unchanged. A leaf: no imports.

/** how long an armed question's toast buttons wait on screen before they answer */
export const ASK_ARM_MS = 700;

/**
 * Mark an ask's buttons as armed-after-a-wait.
 * @template {{label: string, action: () => void}} T @param {T[]} actions @returns {(T & {armAt: number})[]}
 */
export function armActions(actions) {
	const armAt = performance.now() + ASK_ARM_MS;
	return actions.map((a) => ({ ...a, armAt }));
}

/** may this press run the entry? An armed entry needs its wait over and a real event. @param {any} entry @param {any} event */
export function pressAllowed(entry, event) {
	if (!entry || typeof entry.armAt !== 'number') return true;
	return !!event && event.isTrusted === true && performance.now() >= entry.armAt;
}
