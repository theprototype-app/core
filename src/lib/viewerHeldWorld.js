// A HOSTING PAGE THAT CAME BACK EMPTY, WITH ONLY VIEW-ONLY PEERS LINKED. They still hold the session's scene and
// answer its ask with it, but a view-only peer may not make objects here, so the role gate drops every one of them
// and the page stays empty: its next save would write an empty scene. Taking a view-only peer's world in is not
// done (that is the gate's whole point); the person is told instead, once per peer for a while, so they restore
// their last version before saving. Pure over its inputs (the clock is passed in), bounded.

/** how long one peer's warning is not repeated */
export const VIEWER_WORLD_WARN_MS = 10 * 60_000;
const KEPT = 32;
/** @type {Map<string, number>} peer -> when this page last warned about it */
const warned = new Map();

export const VIEWER_WORLD_TEXT =
	'This page came back without the scene. A view-only person still has it, but view-only cannot send it back. If you did not clear it on purpose, restore your last version in Version history before you save.';

/**
 * A message the role gate refused: is it a view-only peer's copy of a scene this hosting page lost?
 * @param {{peerId: string, hosting: boolean, held: number, makes: number, now: number}} f
 *   `hosting`: this page hosts the session; `held`: objects on this page; `makes`: objects the refused message makes
 * @returns {boolean} true once per peer per VIEWER_WORLD_WARN_MS: show VIEWER_WORLD_TEXT
 */
export function viewerHeldWorld({ peerId, hosting, held, makes, now }) {
	if (!hosting || held > 0 || makes < 1 || !peerId) return false;
	const last = warned.get(peerId);
	if (last !== undefined && now - last < VIEWER_WORLD_WARN_MS) return false;
	warned.delete(peerId);
	warned.set(peerId, now);
	if (warned.size > KEPT) warned.delete(/** @type {string} */ (warned.keys().next().value));
	return true;
}

/** a new session or scene: nothing warned about yet */
export const clearViewerWorldWarnings = () => warned.clear();
