// The undo registries. A LEAF (imports nothing): many modules register in their module body, and
// history.js may still be half loaded then (an import circle, or one of its own imports failed), so a
// registration must never wait for history.js. history.js reads what is registered here.

/** @type {Record<string, (entry: any, state: any) => boolean>} */
export const kindHandlers = {};

/** @param {string} kind @param {(entry: any, state: any) => boolean} apply */
export function registerHistoryKind(kind, apply) {
	kindHandlers[kind] = apply;
}

/**
 * @typedef {{merge: (top: any, next: any) => boolean, noop?: (entry: any) => boolean}} HistoryMerge
 * `merge` mutates `top` to span both and returns true, or returns false to keep them
 * apart; `noop` says when a merged entry changes nothing.
 */
/** @type {Record<string, HistoryMerge>} */
export const mergeHandlers = {};

/** @param {string} kind @param {HistoryMerge} handler */
export function registerHistoryMerge(kind, handler) {
	mergeHandlers[kind] = handler;
}

/** @typedef {(uuid: string, on: boolean, held?: boolean) => 'held' | 'selected' | boolean | void} PresenceSelection */
/** @type {{presenceSelection: PresenceSelection | null, restMover: ((uuid: string, write: () => void) => void) | null}} */
export const hooks = { presenceSelection: null, restMover: null };

/**
 * 141.18: the selection half of a presence restore. A delete deselects first (the snapshot must not carry the outline
 * layer), so an object deleted while SELECTED came back unselected and the picture moved (~9-10 %, its outline).
 * objectActions registers how to put a uuid into the selection (`on`) or take it out; registered, never imported
 * (objectActions imports history.js).
 * objectActions answers, for `on` false, whether the uuid WAS in the selection ('held' = with its lock); for `on` true,
 * `held` says whether to take the lock again.
 * @param {PresenceSelection | null} fn
 */
export function registerPresenceSelection(fn) {
	hooks.presenceSelection = fn;
}

/** how an entry marked `rest` is written: it moves the place a clip plays from (animationPreview.movingRest) @param {(uuid: string, write: () => void) => void} fn */
export function registerRestMover(fn) {
	hooks.restMover = fn;
}
