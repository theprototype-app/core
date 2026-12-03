// 141.186: a session proposal, RECEIVER side. Every accepting device keeps its own backup before it applies.
//
// The proposer writes its "Backup before" stash before it replicates the load (141.2); the peers who accept used
// to answer at once and keep nothing, so the scene they had was gone the moment the proposer's /clear arrived.
// Now Accept writes this device's own backup FIRST and answers only once it is written, so it is in place before
// anything of the load can arrive. A backup that cannot be written (the scene is too large to save as a session)
// answers Decline instead: no backup, no replace, the same rule as the proposer's. A scene with nothing in it needs
// no backup, as on the proposer.
//
// The lasting card names the backup and can restore it (through the normal load, so in a room that is a proposal
// again and everyone is asked). If the proposer then stops (its own backup failed, sweep 3), it tells every peer
// that accepted; this device clears its accept state and the same card says so. A leaf: appStore only, the
// session functions come in as arguments (sessions.js is too heavy to import in a unit test).
import { showAskToast, showInfoToast, showToast, withdrawAskToast } from '../stores/appStore';

export const PROPOSAL_ACCEPTED_ID = 'proposal-accepted-backup';

// 141.186 follow-up (#768 rows 1-4):
// (1) a `stopped` answer counts only when it comes over the link of the peer whose proposal it names, and only for
//     the proposal this device has open (accepted, and its load not yet arrived); anything else is dropped silently.
//     The proposal is named by an additive `pid` the proposer puts on its `sessionproposal`; the answers and the stop
//     echo it. A build without it sends none, and a stop without one is never honoured.
// (2) the session name a peer sent is shown as plain text, cut at 80 characters, control and bidi characters removed.
// (3) a backup taken for a load that then stopped is a duplicate of a scene that never changed: the stop deletes it.
//     A backup for a load that applied stays (the proposer's scene clear closes the accept).
// (4) a peer that declines stops the load for everyone (the proposer drops it); the peers that accepted get the same
//     stop, and a peer whose accept arrives after the proposal closed is answered with it.

/** C0/C1 controls, the Arabic letter mark, LRM/RLM, line/paragraph separators, bidi embeddings/overrides/isolates, BOM */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g;
export const NAME_MAX = 80;

/** A session name a peer sent, as plain text: unsafe characters removed, cut at 80 characters (code points, so
 * no half surrogate pair), 'scene' when nothing is left. @param {unknown} raw @returns {string} */
export function cleanName(raw) {
	const s = (typeof raw === 'string' ? raw : raw == null ? '' : String(raw)).replace(UNSAFE, '');
	return [...s].slice(0, NAME_MAX).join('').trim() || 'scene';
}

/** A proposal id: additive on the wire, echoed by the answers and the stop. @returns {string} */
export function newPid() {
	return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/** Proposer side: the proposals that closed without loading (a decline), so a late accept is told. Capped. */
const CLOSED_MAX = 8;
/** @type {Map<string, string>} pid -> name */
const closed = new Map();
/** @param {string} pid @param {string} name */
export function closeProposal(pid, name) {
	closed.delete(pid);
	closed.set(pid, name);
	while (closed.size > CLOSED_MAX) closed.delete(/** @type {string} */ (closed.keys().next().value));
}
/** @param {unknown} pid @returns {string | undefined} the name of a closed proposal */
export function closedName(pid) {
	return typeof pid === 'string' ? closed.get(pid) : undefined;
}

/** The stop the proposer sends to the peers that accepted (no `to`: an older build drops it).
 * @param {{from: string, pid?: string, name: string, peers: string[]}} p */
export function stopMessage({ from, pid, name, peers }) {
	return { type: 'sessionanswer', stopped: true, pid, name, from, peers };
}

/** The "Backup before" stash name: the same as the proposer's (sessions.js backupBeforeLoad). @param {string} name */
export function backupName(name) {
	return 'Backup before "' + name + '"';
}

/** @param {string} name @param {string} backup */
export function acceptedText(name, backup) {
	return 'You accepted "' + name + '". Your scene is kept in Sessions as "' + backup + '".';
}

/** @param {string} name */
export function declinedText(name) {
	return 'Your scene was kept: its backup could not be saved, so you declined "' + name + '".';
}

/** The proposer stopped (its own backup failed): what every peer who accepted is told. @param {string} name */
export function peerStoppedText(name) {
	return '"' + name + '" was not loaded. Nobody\'s scene changed.';
}

/** @typedef {{from: string, pid: string | null, name: string, backupId: string | null}} Accepted */
/** @type {Accepted | null} this device's accept, until it is settled (stopped, or its load arrived) */
let accepted = null;

/** @returns {Accepted | null} */
export function acceptState() {
	return accepted;
}

/**
 * Accept pressed: back up, then answer.
 * @param {{from: string, pid?: unknown, name: string,
 *   save: () => Promise<{id: string, name: string} | null | undefined>,
 *   answer: (accept: boolean) => void,
 *   restore: (id: string) => unknown}} p
 *   save: the backup (undefined = nothing to back up, null = it could not be written)
 *   from: the LINK the proposal came over (never the payload's own `from`); name: already cleaned
 * @returns {Promise<boolean>} true = accepted
 */
export async function acceptProposal({ from, pid, name, save, answer, restore }) {
	let kept;
	try {
		kept = await save();
	} catch {
		kept = null;
	}
	if (kept === null) {
		accepted = null;
		answer(false);
		showToast(declinedText(name));
		return false;
	}
	accepted = { from, pid: typeof pid === 'string' ? pid : null, name, backupId: kept?.id ?? null };
	answer(true);
	if (kept) {
		const id = kept.id;
		showInfoToast(PROPOSAL_ACCEPTED_ID, acceptedText(name, kept.name), [{ label: 'Restore backup', action: () => void restore(id) }]);
	}
	return true;
}

/**
 * The proposer stopped before anything was sent (its own backup failed, or a peer declined). Honoured only when it
 * came over the link of the peer this device accepted from AND names the proposal that is open here; anything else
 * changes nothing and says nothing. The backup this accept took is deleted: the scene never changed, so it is a
 * duplicate. The notice uses the name this device was shown, never the stop's own.
 * @param {{pid?: unknown}} data @param {string} link the peer the stop came from
 * @param {(id: string) => unknown} [remove] deletes a saved session
 * @returns {boolean} true = this device's accept was cleared
 */
export function proposalStoppedByPeer(data, link, remove) {
	if (!accepted || accepted.from !== link || !accepted.pid || data?.pid !== accepted.pid) return false;
	const { name, backupId } = accepted;
	accepted = null;
	if (backupId && remove) {
		try {
			void Promise.resolve(remove(backupId)).catch(() => {});
		} catch {}
	}
	showInfoToast(PROPOSAL_ACCEPTED_ID, peerStoppedText(name), []);
	return true;
}

// #768-3: THE PROMPT ITSELF. It was a plain action toast, which the stack closes after 15 s (Toasts.svelte
// autoDismiss): on a slow device the Accept/Decline card left from under the person's finger and the proposal stayed
// open on the proposer with nobody able to answer it. It is now one sticky card per proposal, id'd by its pid so the
// stack keeps its node across a re-render. Only three things replace it: the person's answer, the proposer's own
// stop for that pid (the card then says the load stopped), or a newer proposal from the same proposer.
/** @type {Map<string, {id: string, pid: string | undefined, name: string}>} proposer link -> the prompt open here */
const asks = new Map();

/** @param {string} link @param {string | undefined} pid @returns {string} the prompt card's toast id */
export function askIdFor(link, pid) {
	return 'session-proposal:' + (pid ?? 'link:' + link);
}

/**
 * Show the Accept/Decline prompt for a proposal that came over `link`.
 * @param {{link: string, pid?: string, name: string, text: string, accept: () => void, decline: () => void}} p
 *   name: already cleaned (the stop notice uses it); text: the whole prompt
 */
export function askProposal({ link, pid, name, text, accept, decline }) {
	const prev = asks.get(link);
	if (prev) withdrawAskToast(prev.id);
	const id = askIdFor(link, pid);
	asks.set(link, { id, pid, name });
	const settle = () => {
		if (asks.get(link)?.id === id) asks.delete(link);
	};
	// decision-toasts-sweep-2 (claude:9): an ask (appStore.showAskToast: sticky, its buttons on the bell, gone on the
	// answer or the withdrawal) that an agent page may answer: kind session-load, as before (it replaces only that
	// page's own scene, with its backup). 1.90 mac-play-notices: mirrored into Play (a player sees it)
	showAskToast(
		id,
		text,
		[
			{ label: 'Accept', action: () => (settle(), accept()) },
			{ label: 'Decline', action: () => (settle(), decline()) }
		],
		settle,
		{ play: 'hand', offer: 'session-load' }
	);
}

/** The proposer stopped a proposal this device has not answered yet (another peer declined). Honoured only from the
 * proposer's link and for the pid on the card; the card is withdrawn and the stop notice says why.
 * @param {{pid?: unknown}} data @param {string} link @returns {boolean} true = the prompt was closed */
export function proposalAskStopped(data, link) {
	const open = asks.get(link);
	if (!open || !open.pid || data?.pid !== open.pid) return false;
	asks.delete(link);
	withdrawAskToast(open.id, peerStoppedText(open.name));
	return true;
}

/** The proposer cleared the scene (its load is arriving): the accept is settled and its backup stays until the
 * person deletes it. @param {string} link @returns {boolean} */
export function proposalLoadArrived(link) {
	if (!accepted || accepted.from !== link) return false;
	accepted = null;
	return true;
}
