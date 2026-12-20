// WHEN THIS PAGE LAST SAW EACH OBJECT CHANGE, so two peers whose link was away can tell whose copy is newer.
//
// A link that drops for a few seconds loses what was sent meanwhile; when it is back each side asks the other
// for its scene and, as a heal, the answer REPLACES what the asker holds. With nothing to compare, both sides
// replaced: the peer that changed an object got the other's old copy back while its change went the other way.
// So each page keeps, per object id, the session time of the last change it sent or applied, and the time an
// object was removed. The ask of a heal carries the newest of both (`known`), and the answering side leaves out
// every object the asker knows a newer copy of, and removes what the asker removed later than its own last change.
//
// Local and in memory only: nothing here is saved, and a page that reloads starts with none (its copy is the
// older one). Session time (`sessionNow`) so both sides compare the same two numbers; a tie goes to the lower id.
// Pure over its inputs (the clock is passed in), bounded, no stores.

import { namedUuids, gatedUuid } from './lockTrust';

/** how many ids each table keeps (the oldest leave first) */
export const STAMPS_KEPT = 512;
/** how many of each an ask carries, newest first */
export const KNOWN_SENT = 100;

/** @type {Map<string, number>} id -> session time of the last change seen here */
const edits = new Map();
/** @type {Map<string, number>} id -> session time it was removed */
const gone = new Map();

/** @param {Map<string, number>} map @param {string} id @param {number} at */
function put(map, id, at) {
	const before = map.get(id);
	map.delete(id); // newest last: the first key is the oldest
	map.set(id, before !== undefined && before >= at ? before + 1 : at);
	if (map.size > STAMPS_KEPT) map.delete(/** @type {string} */ (map.keys().next().value));
}

/**
 * A message that went out or was applied: stamp what it changes.
 * @param {any} data a wire message (a `batch` counts each item)
 * @param {number} at session time
 * @param {(uuid: string) => boolean} [holds] for an INBOUND message: a plain create of an object this page already
 *   holds changes nothing here (it is not applied), so it is no news about that object
 */
export function noteEditMessage(data, at, holds) {
	if (!data || typeof data.type !== 'string') return;
	if (data.type === 'batch') {
		if (Array.isArray(data.items)) for (const item of data.items) noteEditMessage(item, at, holds);
		return;
	}
	if (data.type === 'delete') {
		if (typeof data.uuid !== 'string' || !data.uuid) return;
		// a model replaced in place is removed and made again under the same id: the create that follows stamps it
		edits.delete(data.uuid);
		put(gone, data.uuid, at);
		return;
	}
	const made = namedUuids(data);
	if (made.length) {
		const replaces = data.override === true || data.replace === true;
		for (const id of made) {
			if (typeof id !== 'string' || !id) continue;
			if (holds && !replaces && !gone.has(id) && holds(id)) continue;
			gone.delete(id);
			put(edits, id, at);
		}
		return;
	}
	const id = gatedUuid(data);
	if (!id) return;
	gone.delete(id);
	put(edits, id, at);
}

/** @param {string} id @returns {number | undefined} */
export const editedAt = (id) => edits.get(id);
/** @param {string} id @returns {number | undefined} */
export const goneAt = (id) => gone.get(id);

/** @param {Map<string, number>} map @returns {[string, number][]} */
const newest = (map) => [...map].slice(-KNOWN_SENT);

/**
 * What a heal's ask says this page knows: the newest changes and removals, as [id, session time] rows.
 * Absent when there is nothing to say, so an ask with no news is the ask it always was.
 * @returns {{e?: [string, number][], g?: [string, number][]} | undefined}
 */
export function knownForAsk() {
	if (!edits.size && !gone.size) return undefined;
	return { ...(edits.size ? { e: newest(edits) } : {}), ...(gone.size ? { g: newest(gone) } : {}) };
}

/**
 * The answering side of a heal: which of our top-level objects the asker holds a newer copy of (not sent), and
 * which the asker removed after our last change (removed here, not sent).
 * @param {{e?: [string, number][], g?: [string, number][]} | null | undefined} known the ask's field (already shape-checked)
 * @param {{uuid: string, ids: string[]}[]} roots our top-level objects, each with every id in its tree
 * @param {boolean} askerWinsTie the asker's id is the lower one
 * @returns {{skip: Set<string>, remove: string[]}}
 */
export function healVerdict(known, roots, askerWinsTie) {
	/** @type {Set<string>} */
	const skip = new Set();
	/** @type {string[]} */
	const remove = [];
	if (!known) return { skip, remove };
	const theirs = new Map(known.e ?? []);
	const theirGone = new Map(known.g ?? []);
	if (!theirs.size && !theirGone.size) return { skip, remove };
	const newer = (/** @type {number} */ their, /** @type {number | undefined} */ mine) => mine === undefined || their > mine || (their === mine && askerWinsTie);
	for (const root of roots) {
		/** @type {number | undefined} */ let mine;
		/** @type {number | undefined} */ let their;
		for (const id of root.ids) {
			const m = edits.get(id);
			if (m !== undefined && (mine === undefined || m > mine)) mine = m;
			const t = theirs.get(id);
			if (t !== undefined && (their === undefined || t > their)) their = t;
			// a part removed from inside the tree is a change of the tree
			const part = id === root.uuid ? undefined : theirGone.get(id);
			if (part !== undefined && (their === undefined || part > their)) their = part;
		}
		const removedAt = theirGone.get(root.uuid);
		if (removedAt !== undefined && (their === undefined || removedAt > their) && newer(removedAt, mine)) {
			skip.add(root.uuid);
			remove.push(root.uuid);
		} else if (their !== undefined && newer(their, mine)) skip.add(root.uuid);
	}
	return { skip, remove };
}

/** Another scene is on screen (a load, a clear, leaving the session): what was known is about the old one. */
export function clearEditStamps() {
	edits.clear();
	gone.clear();
}
