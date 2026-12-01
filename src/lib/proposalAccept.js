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
import { showInfoToast, showToast } from '../stores/appStore';

export const PROPOSAL_ACCEPTED_ID = 'proposal-accepted-backup';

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

/** @type {{from: string, name: string, backupId: string | null} | null} this device's accept, until it is settled */
let accepted = null;

/** @returns {{from: string, name: string, backupId: string | null} | null} */
export function acceptState() {
	return accepted;
}

/**
 * Accept pressed: back up, then answer.
 * @param {{from: string, name: string,
 *   save: () => Promise<{id: string, name: string} | null | undefined>,
 *   answer: (accept: boolean) => void,
 *   restore: (id: string) => unknown}} p
 *   save: the backup (undefined = nothing to back up, null = it could not be written)
 * @returns {Promise<boolean>} true = accepted
 */
export async function acceptProposal({ from, name, save, answer, restore }) {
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
	accepted = { from, name, backupId: kept?.id ?? null };
	answer(true);
	if (kept) {
		const id = kept.id;
		showInfoToast(PROPOSAL_ACCEPTED_ID, acceptedText(name, kept.name), [{ label: 'Restore backup', action: () => void restore(id) }]);
	}
	return true;
}

/**
 * The proposer stopped before anything was sent. Only the accept it answers is cleared and told; a stale or
 * foreign stop changes nothing.
 * @param {{from: string, name?: string}} data @returns {boolean} true = this device's accept was cleared
 */
export function proposalStoppedByPeer(data) {
	if (!accepted || accepted.from !== data.from) return false;
	const name = data.name ?? accepted.name;
	accepted = null;
	showInfoToast(PROPOSAL_ACCEPTED_ID, peerStoppedText(name), []);
	return true;
}
