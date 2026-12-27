// WHEN THIS PAGE LAST SAW EACH OBJECT CHANGE, so two peers whose link was away can tell whose copy is newer.
//
// A link that drops for a few seconds loses what was sent meanwhile; when it is back each side asks the other
// for its scene and, as a heal, the answer REPLACES what the asker holds. With nothing to compare, both sides
// replaced: the peer that changed an object got the other's old copy back while its change went the other way.
// So each page keeps, per object id, the session time of the last change it sent or applied, and the time an
// object was removed. The ask of a heal carries the newest of both (`known`), and the answering side leaves out
// every object the asker knows a newer copy of, and removes what the asker removed later than its own last change.
//
// Each stamp also keeps WHO it came from: a change heard from a peer is that peer's news, so it is left out of an
// ask to that peer and never held against it (its own stamp of its own change is the earlier, truer one).
// Local and in memory only: nothing here is saved, and a page that reloads starts with none (its copy is the
// older one). Session time (`sessionNow`) so both sides compare the same two numbers; a tie goes to the lower id.
// Pure over its inputs (the clock is passed in), bounded, no stores.

import { namedUuids, gatedUuid } from './lockTrust';
import { sessionNow } from './sessionClock';

/** how many ids each table keeps (the oldest leave first). Far more than an ask sends: the answering side looks up
 * its OWN stamp of every object, and an id that left the table reads as never changed here, so an older copy on the
 * asking page would win. A few hundred KB at most. */
export const STAMPS_KEPT = 8192;
/** how many of each an ask carries, newest first (the wire shape allows as many) */
export const KNOWN_SENT = 512;

/** @typedef {{at: number, from: string, by?: Record<string, number>}} Stamp `from`: the peer it was heard from, '' when this page made the change;
 * `by`: who changed it before that and when last (at most BY_KEPT others), so a later change by somebody else does not hide whose work it holds */
/** @type {Map<string, Stamp>} id -> the last change seen here */
const edits = new Map();
/** @type {Map<string, Stamp>} id -> when it was removed */
const gone = new Map();
/** when this page last put another scene on screen (clearEditStamps), session time */
let clearedAt = -Infinity;
/** removals a heal's ask stands for (never a wire field), each with the time the asker removed it: one that cannot
 * run now is dropped, not kept for later, and one that runs is stamped with that time, not the time of the heal
 * @type {WeakMap<object, number>} */
const healRemovals = new WeakMap();
/** edits outside the lock gate that still change an object's saved state (a paint stroke): type -> its id field */
const STAMPED_TOO = /** @type {Record<string, string>} */ ({ meshpaint: 'uuid', uvpaint: 'uuid' });

/** how many earlier changers one stamp keeps */
const BY_KEPT = 4;
/** @param {Map<string, Stamp>} map @param {string} id @param {number} at @param {string} from */
function put(map, id, at, from) {
	const old = map.get(id);
	const before = old?.at;
	let by = old?.by;
	if (old && old.from !== from) {
		/** @type {Record<string, number>} */
		const was = { ...by, [old.from]: old.at };
		delete was[from];
		const names = Object.keys(was);
		if (names.length > BY_KEPT) delete was[names.reduce((x, y) => (was[x] <= was[y] ? x : y))];
		by = was;
	}
	map.delete(id); // newest last: the first key is the oldest
	map.set(id, { at: before !== undefined && before >= at ? before + 1 : at, from, ...(by ? { by } : {}) });
	if (map.size > STAMPS_KEPT) map.delete(/** @type {string} */ (map.keys().next().value));
}

/**
 * A message that went out or was applied: stamp what it changes.
 * @param {any} data a wire message (a `batch` counts each item)
 * @param {number} at session time
 * @param {{from?: string, holds?: (uuid: string) => boolean, live?: (uuid: string) => boolean, running?: boolean}} [opts]
 *   `from` + `holds` for an INBOUND message (who sent it, and does this page hold that id): a plain create of an
 *   object this page already holds changes nothing here, and neither does an edit or a removal of one it does not hold;
 *   `live` (default `holds`): is the id in the scene now, asked only about an id this page knows as removed;
 *   `running`: a simulation or Play is running, whose stream of moves is the world moving, not somebody's change
 */
export function noteEditMessage(data, at, opts = {}) {
	if (!data || typeof data.type !== 'string') return;
	const { from = '', holds, running = false } = opts;
	const live = opts.live ?? holds;
	if (data.type === 'batch') {
		// a peer's envelope stamps nothing by itself: each item comes back through the receive chain and is stamped
		// there, once it has passed the gates on its own
		if (from) return;
		if (Array.isArray(data.items)) for (const item of data.items) noteEditMessage(item, at, opts);
		return;
	}
	if (data.type === 'clearscene') return clearEditStamps(at);
	if (data.type === 'delete') {
		if (typeof data.uuid !== 'string' || !data.uuid) return;
		if (holds && !holds(data.uuid)) return;
		const removedAt = healRemovals.get(data);
		if (removedAt !== undefined) at = Math.min(at, removedAt);
		// a model replaced in place is removed and made again under the same id: the create that follows stamps it
		edits.delete(data.uuid);
		put(gone, data.uuid, at, from);
		return;
	}
	// an object put into a group, or taken out of one (`group`: the group, or 'up'): a change of that object, not a making
	if (data.type === 'group' && typeof data.group === 'string' && data.group) {
		const id = data.uuid;
		if (typeof id === 'string' && id && !gone.has(id) && (!holds || holds(id))) put(edits, id, at, from);
		return;
	}
	const made = namedUuids(data);
	if (made.length) {
		const replaces = data.override === true || data.replace === true;
		for (const id of made) {
			if (typeof id !== 'string' || !id) continue;
			if (holds && !replaces && !gone.has(id) && holds(id)) continue;
			gone.delete(id);
			put(edits, id, at, from);
		}
		return;
	}
	if (running && data.type === 'move') return;
	const field = Object.prototype.hasOwnProperty.call(STAMPED_TOO, data.type) ? STAMPED_TOO[data.type] : null;
	const v = field ? data[field] : null;
	const id = gatedUuid(data) ?? (typeof v === 'string' && v && v.length <= 128 && !/^(scene|post:.*)$/.test(v) ? v : null);
	if (!id) return;
	// only making it again brings a removed object back: what follows its removal about the same id (its flow going,
	// a lock let go) is not a change of it. A part that came back inside its parent is in the scene: then it is one.
	if (gone.has(id)) {
		if (!live || !live(id)) return;
		gone.delete(id);
	}
	if (holds && !edits.has(id) && !holds(id)) return; // a stamped id was held when it was stamped: no scene walk per move
	put(edits, id, at, from);
}

/** @param {string} id @returns {number | undefined} */
export const editedAt = (id) => edits.get(id)?.at;
/** when THIS page last changed or removed `id` itself (not what it heard from others), -Infinity when never @param {string} id @returns {number} */
export function ownChangeAt(id) {
	const own = (/** @type {Stamp | undefined} */ s) => (!s ? -Infinity : s.from === '' ? s.at : (s.by?.[''] ?? -Infinity));
	return Math.max(own(edits.get(id)), own(gone.get(id)));
}
/** @param {string} id @returns {number | undefined} */
export const goneAt = (id) => gone.get(id)?.at;

/** Mark a removal as one a heal's ask stands for. @template {object} T @param {T} message @param {number} at when the asker removed it @returns {T} */
export function markHealRemoval(message, at) {
	healRemovals.set(message, at);
	return message;
}
/** @param {unknown} message */
export const isHealRemoval = (message) => !!message && typeof message === 'object' && healRemovals.has(message);

/**
 * What a heal's ask says this page knows: the newest changes and removals, as [id, session time] rows.
 * Absent when there is nothing to say, so an ask with no news is the ask it always was.
 * @param {string} [peerId] the peer being asked: a change heard from it is its own news, and is left out (a removal
 *   heard from it is still said: a page that reloaded may hold the object again, from an older copy)
 * @param {(uuid: string) => boolean} [holds] a change of an object this page no longer holds is left out
 * @param {{ownSince?: number | null}} [opts] an agent's page asking its own host: only the changes and removals it made itself after
 *   `ownSince` (when it last heard the host before the drop; null: none), the ones it can give back (ownChangedSince)
 * @returns {{e?: [string, number][], g?: [string, number][]} | undefined}
 */
export function knownForAsk(peerId, holds, opts = {}) {
	const agent = 'ownSince' in opts;
	const since = opts.ownSince;
	const rows = (/** @type {Map<string, Stamp>} */ map, /** @type {boolean} */ held) => {
		/** @type {[string, number][]} */
		const out = [];
		// newest first, and stop at KNOWN_SENT: `holds` walks the scene, so never once per row of a big table
		const ids = [...map.keys()];
		for (let i = ids.length - 1; i >= 0 && out.length < KNOWN_SENT; i--) {
			const id = ids[i];
			const stamp = /** @type {Stamp} */ (map.get(id));
			if (held && peerId && stamp.from === peerId) continue;
			if (held && holds && !holds(id)) continue;
			if (agent && (since === null || since === undefined || stamp.from !== '' || stamp.at <= since)) continue;
			out.push([id, stamp.at]);
		}
		return out.reverse();
	};
	const e = rows(edits, true);
	const g = rows(gone, false);
	if (!e.length && !g.length) return undefined;
	return { ...(e.length ? { e } : {}), ...(g.length ? { g } : {}) };
}

/**
 * The answering side of a heal: which of our top-level objects the asker holds a newer copy of (not sent), and
 * what the asker removed after our last change of it (removed here: a whole object, or a part inside one).
 * @param {{e?: [string, number][], g?: [string, number][]} | null | undefined} known the ask's field (already shape-checked)
 * @param {{uuid: string, ids: string[]}[]} roots our top-level objects, each with every id in its tree
 * @param {boolean} askerWinsTie the asker's id is the lower one
 * @param {string} [asker] the asker's id: a stamp we heard from it is not held against it
 * @returns {{skip: Set<string>, remove: string[], removedAt: Map<string, number>}} `removedAt`: when the asker removed each
 */
export function healVerdict(known, roots, askerWinsTie, asker) {
	/** @type {Set<string>} */
	const skip = new Set();
	/** @type {string[]} */
	const remove = [];
	/** @type {Map<string, number>} */
	const theirGone = new Map(known?.g ?? []);
	if (!known) return { skip, remove, removedAt: theirGone };
	const theirs = new Map(known.e ?? []);
	if (!theirs.size && !theirGone.size) return { skip, remove, removedAt: theirGone };
	const newer = (/** @type {number} */ their, /** @type {number | undefined} */ mine) => mine === undefined || their > mine || (their === mine && askerWinsTie);
	const own = (/** @type {string} */ id) => {
		const stamp = edits.get(id);
		return stamp && !(asker && stamp.from === asker) ? stamp.at : undefined;
	};
	for (const root of roots) {
		/** @type {number | undefined} */ let mine;
		/** @type {number | undefined} */ let their;
		for (const id of root.ids) {
			const m = own(id);
			if (m !== undefined && (mine === undefined || m > mine)) mine = m;
			const t = theirs.get(id);
			if (t !== undefined && (their === undefined || t > their)) their = t;
		}
		const removedAt = theirGone.get(root.uuid);
		if (removedAt !== undefined && (their === undefined || removedAt > their) && newer(removedAt, mine)) {
			skip.add(root.uuid);
			remove.push(root.uuid);
			continue;
		}
		// a part the asker removed from inside the tree, later than the asker's last change of that part and than
		// our own of the part and of the tree's top (a tree we made again holds the part again)
		const top = own(root.uuid);
		for (const id of root.ids) {
			if (id === root.uuid) continue;
			const partGone = theirGone.get(id);
			if (partGone === undefined) continue;
			const remade = theirs.get(id);
			const part = own(id);
			const mineOfPart = part === undefined ? top : top === undefined ? part : Math.max(part, top);
			if ((remade === undefined || partGone > remade) && newer(partGone, mineOfPart)) remove.push(id);
		}
		if (their !== undefined && newer(their, mine)) skip.add(root.uuid);
	}
	return { skip, remove, removedAt: theirGone };
}

/**
 * An agent's page, asked by its own host over a link that came back for the objects the host left out of its reply
 * because this page's copy is newer (`want`, decided by the host per tree from this page's ask, healVerdict): those
 * this page holds, and only when it changed something ITSELF after it last heard the host (`since`, before the drop),
 * which is all its ask said. The host holds each of them too (it asks only for its own): no other part of an agent's
 * world goes this way. Every asked one goes, so a part moved to another tree meanwhile cannot leave a tree in neither reply.
 * @param {string[]} want top-level ids the host asked for (already shape-checked)
 * @param {{uuid: string, ids: string[]}[]} roots our top-level objects, each with every id in its tree
 * @param {number} since session time this page last heard the host before the drop
 * @returns {string[]}
 */
export function ownChangedSince(want, roots, since) {
	const asked = new Set(want);
	const mine = (/** @type {Map<string, Stamp>} */ map) => [...map.values()].some((s) => s.from === '' && s.at > since);
	if (!mine(edits) && !mine(gone)) return [];
	return roots.filter((root) => asked.has(root.uuid)).map((root) => root.uuid);
}

/** @param {string} id @param {string} from @returns {number} when `from` last changed it, as far as this page knows (-Infinity: never) */
function changedAt(id, from) {
	const s = edits.get(id);
	return (s && (s.from === from ? s.at : s.by?.[from])) ?? -Infinity;
}

/** @typedef {{uuid: string, children?: any[]}} TreeNode an object of the scene (three's own shape) */
/**
 * What a peer who joined at `since` may have missed of `from`'s work: in each top-level object the HIGHEST objects
 * `from` changed since, each standing for everything in it. So a moved part goes alone, and a model made since goes whole.
 * An object above such a one that a third person (not this page, not the asker) changed since goes in its place:
 * the asker may not hold that one either, and a part cannot land without the object it sits in.
 * @param {string} from @param {TreeNode[]} roots the top-level objects @param {number} since @param {string} [asker]
 * @returns {{uuid: string, ids: string[], at: number}[]} each with every id in it and when `from` last changed something in it
 */
export function changedByPeer(from, roots, since, asker = '') {
	/** @typedef {{uuid: string, ids: string[], at: number, kids: Info[]}} Info */
	/** @type {{uuid: string, ids: string[], at: number}[]} */
	const out = [];
	const info = (/** @type {TreeNode} */ node) => {
		/** @type {Info} */
		const me = { uuid: node.uuid, ids: [node.uuid], at: changedAt(node.uuid, from), kids: (node.children ?? []).map(info) };
		for (const kid of me.kids) {
			for (const id of kid.ids) me.ids.push(id);
			if (kid.at > me.at) me.at = kid.at;
		}
		return me;
	};
	const others = (/** @type {string} */ id) => {
		const s = edits.get(id);
		const fresh = (/** @type {string} */ who, /** @type {number} */ at) => who !== '' && who !== asker && at >= since;
		return !!s && (fresh(s.from, s.at) || Object.entries(s.by ?? {}).some(([who, at]) => fresh(who, at)));
	};
	const pick = (/** @type {Info} */ n) => {
		if (n.at < since) return;
		if (others(n.uuid)) out.push({ uuid: n.uuid, ids: n.ids, at: n.at });
		else n.kids.forEach(pick);
	};
	roots.map(info).forEach(pick);
	return out;
}

/** What `from` removed since (at most `max`): told to a peer that may have been given it again after the removal passed it by.
 * @param {string} from @param {number} since @param {number} [max] @returns {string[]} */
export function removedByPeer(from, since, max = 256) {
	const out = [];
	for (const [id, s] of gone) if (s.from === from && s.at >= since && out.push(id) >= max) break;
	return out;
}

/** how many people a guest is answered about */
export const MISSED_PEOPLE = 64;
/** how many parts (objects with everything in them) one guest is sent again in all: a guest does not count its host's
 * edits (peerRateGate.js), so this bounds the host's own work for one guest */
export const MISSED_PARTS = 20000;
/** ...and by a page that is not the host (any more): there each part counts as an edit of ours (600 in two minutes) */
export const MISSED_PARTS_GUEST = 400;
/** how many removals one guest is told in all: each one counts as an edit of the host there (600 in two minutes) */
export const MISSED_TOLD = 256;
/** how many asks one guest is answered: three for each of those people, and a few */
export const MISSED_ASKS_MAX = 200;
/** how many times one guest may ask for refused objects again */
export const MISSED_AGAIN_MAX = 16;
/** ...how far apart, and how many parts they may bring in all (sent a second time) */
export const MISSED_AGAIN_GAP_MS = 900;
export const MISSED_AGAIN_PARTS = 4000;
/** two pages stamp the same change of a third person a little apart: the guest's copy counts as the newer one only past this */
export const MISSED_SLACK_MS = 500;

/** @typedef {{since: number, sent: Map<string, Map<string, number>>, told: Set<string>, asks: number, parts: number, again: number, againAt: number, againParts: number}} MissedRow one guest we
 * answered: from when on it may have missed something, what was sent again since (peer -> object -> that peer's newest change in it
 * then), the removals it was told */
/** @param {number} since @returns {MissedRow} */
export const missedRow = (since) => ({ since, sent: new Map(), told: new Set(), asks: 0, parts: 0, again: 0, againAt: -Infinity, againParts: 0 });

/**
 * One ask of a guest about `from`'s work (sessionHandshake.js sendMissed): the removals are told, the objects sent to
 * REPLACE the guest's copies. An object goes again only when `from` changed more of it since it went. Left for a
 * (or the guest could not take it: `again`, which is not counted as an ask). Left for a
 * later ask (not counted as sent): one the guest holds a newer copy of (`known`: a change that has not reached this
 * page yet), one `ok` refuses (somebody holds it), one that would pass the limit, and all of them when nothing left.
 * @param {MissedRow} row @param {string} from @param {TreeNode[]} roots @param {number} since
 * @param {{asker?: string, known?: {e?: [string, number][]} | null, again?: Set<string>, ok?: (ids: string[]) => boolean, max?: number, send: (uuids: string[]) => boolean, tell: (uuid: string) => void}} o
 *   `send`: all of them in one go, true when they left; `tell` says one removal
 * @returns {number} how many objects were sent
 */
export function missedFor(row, from, roots, since, o) {
	if (!o.again && ++row.asks > MISSED_ASKS_MAX) return 0;
	for (const uuid of removedByPeer(from, since)) {
		if (row.told.has(uuid) || row.told.size >= MISSED_TOLD) continue;
		row.told.add(uuid);
		o.tell(uuid);
	}
	const sent = row.sent.get(from) ?? new Map();
	if (!row.sent.has(from) && row.sent.size >= MISSED_PEOPLE) return 0;
	const theirs = new Map(o.known?.e ?? []);
	const newest = (/** @type {string[]} */ ids, /** @type {(id: string) => number | undefined} */ at) => ids.reduce((m, id) => Math.max(m, at(id) ?? -Infinity), -Infinity);
	let parts = row.parts;
	let againParts = row.againParts;
	const go = changedByPeer(from, roots, since, o.asker).filter((n) => {
		if (n.at <= (sent.get(n.uuid) ?? -Infinity) && !(o.again && n.ids.some((id) => o.again?.has(id)))) return false;
		if (theirs.size && newest(n.ids, (id) => theirs.get(id)) > newest(n.ids, editedAt) + MISSED_SLACK_MS) return false;
		if (parts + n.ids.length > (o.max ?? MISSED_PARTS) || (o.ok && !o.ok(n.ids))) return false;
		if (o.again && (againParts += n.ids.length) > MISSED_AGAIN_PARTS) return false;
		parts += n.ids.length;
		return true;
	});
	if (!go.length || !o.send(go.map((n) => n.uuid))) return 0;
	row.parts = parts;
	if (o.again) row.againParts = Math.min(againParts, MISSED_AGAIN_PARTS);
	row.sent.set(from, sent);
	for (const n of go) sent.set(n.uuid, n.at);
	return go.length;
}

/** @returns {number} session time the scene on screen was put there (the last clear), -Infinity before any */
export const stampsClearedAt = () => clearedAt;

/** Another scene is on screen (a load, a clear, leaving the session): what was known is about the old one. */
export function clearEditStamps(at = sessionNow()) {
	edits.clear();
	gone.clear();
	clearedAt = at;
}
