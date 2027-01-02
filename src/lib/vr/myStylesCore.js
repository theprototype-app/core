// A PERSON'S OWN MENU STYLES (files in their Explorer), the rules without the stores: which file counts, how the choice
// is written, when a changed style may be drawn, and what a new read of the chosen file does. Pure, a leaf.

/** the choice's value for a file: `my:<file id>`. The choice is tied to the FILE (its id), never to a name */
export const MY = 'my:';
/** this long without a press before a changed style is drawn: nothing moves under a finger */
export const QUIET_MS = 400;

/**
 * May this Explorer row be offered as the person's own style? Only a .json text file that is theirs alone: not shared by
 * them, not from a peer, not once from a peer, not carried by a scene or project. Pure.
 * @param {any} item an Explorer row @returns {boolean}
 */
export function isOwnStyleFile(item) {
	if (!item || typeof item.id !== 'string' || typeof item.name !== 'string') return false;
	if (!/\.json$/i.test(item.name)) return false;
	return !item.share && !item.sharedBy && !item.wasShared && !item.owner && !item.sceneShare && !item.project;
}

/** @param {string} id @returns {string} */
export const myChoice = (id) => MY + id;
/** the file id of a choice value, or '' @param {any} value @returns {string} */
export const myIdOf = (value) => (typeof value === 'string' && value.startsWith(MY) && value.length > MY.length ? value.slice(MY.length) : '');

/**
 * May a changed style be drawn now? Not while a press is held, and not before QUIET_MS after the last press ended.
 * @param {number} now @param {boolean} pressing @param {number} lastPressAt when the last press began or ended
 * @returns {boolean}
 */
export const mayRedraw = (now, pressing, lastPressAt) => !pressing && now - lastPressAt >= QUIET_MS;

/**
 * @typedef {{id: string, hash: string, style: any, problem: string}} Active the chosen file as it is drawn: `style` is the
 *   last GOOD read (null: none yet), `problem` says what is wrong with the newest save ('' = nothing)
 */

/**
 * What a new read of the chosen file does. A good read replaces the style; a faulty one keeps the last good style and
 * names the fault; a missing file ends the choice (null: the caller falls back to Round). Pure.
 * @param {Active | null} was @param {string} id the chosen file
 * @param {{hash: string, ok: boolean, style: any, notes: string[]} | null} read null = the file is gone or no longer the person's own
 * @returns {Active | null}
 */
export function afterRead(was, id, read) {
	if (!read) return null;
	const last = was && was.id === id ? was.style : null;
	if (read.ok) return { id, hash: read.hash, style: read.style, problem: '' };
	return { id, hash: read.hash, style: last, problem: read.notes[0] || 'this style cannot be read' };
}

/**
 * The selector's entries for the person's files, by name: "<name>, my file". A faulty file is listed too (so the person
 * sees why it does nothing) with its fault. Pure.
 * @param {{id: string, name: string, ok: boolean, title?: string, problem?: string}[]} files
 * @returns {{value: string, label: string, problem: string}[]}
 */
export function myOptions(files) {
	return files
		.map((f) => ({ value: myChoice(f.id), label: `${(f.ok && f.title) || f.name.replace(/\.json$/i, '')}, my file`, problem: f.ok ? '' : f.problem || 'cannot be read' }))
		.sort((a, b) => a.label.localeCompare(b.label));
}
