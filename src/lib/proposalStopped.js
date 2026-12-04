// 141.2 (sweep 3): the LASTING notice for a session proposal whose load stopped on the proposer.
//
// Every peer accepted, then the proposer's own "Backup before" could not be written (the scene is too large to
// save as a session), so applyAcceptedProposal stops: the proposer's scene stays, and because the proposer is
// the one who replicates the load, nobody else loads anything either. A timed toast was easy to miss for a scene
// that now has no backup at all, so this one stays until the person closes it (an info card, with its ✕) and
// carries the existing .tpscene download: a scene too large for a session can still be written as a file,
// up to the engine's string limit, and past that the card says so instead of failing silently.
// Nothing here goes on the wire (whether the room is told is card 141.186).
import { showInfoToast } from '../stores/appStore';

export const PROPOSAL_STOPPED_ID = 'proposal-backup-stopped';

/** @param {string} name the session that was not loaded */
export function proposalStoppedText(name) {
	return 'This scene was not replaced because its backup could not be saved, so "' + name + '" was not loaded for the room. Nobody\'s scene changed.';
}

export const DOWNLOAD_TOO_LARGE = 'It is also too large to write as a file, so it cannot be downloaded. Remove some objects, then press Download scene again.';

/**
 * Show (or replace) the lasting notice. `download` is the existing scene download (fileHandler's .tpscene save);
 * a RangeError from it = the scene does not stringify at all, which the card then says in words.
 * @param {string} name @param {() => Promise<unknown>} download
 */
export function showProposalStopped(name, download) {
	const base = proposalStoppedText(name);
	/** @param {string} text */
	const show = (text) =>
		showInfoToast(PROPOSAL_STOPPED_ID, text, [{ label: 'Download scene', keepOpen: true, action: () => void run() }]);
	const run = async () => {
		try {
			await download();
			show(base);
		} catch (e) {
			show(base + ' ' + (e instanceof RangeError ? DOWNLOAD_TOO_LARGE : 'The download failed: ' + (/** @type {any} */ (e)?.message ?? e)));
		}
	};
	show(base);
}
