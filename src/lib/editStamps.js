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

/** @typedef {{uuid: string, children?: any[]}} TreeNode an object of the scene (three's own shape) */
/** @typedef {{uuid: string, ids: string[], at: Map<string, number> | null, kids: Walked[]}} Walked an object with every id in it and,
 * per person, when that person last changed something in it (null: nobody did, as far as this page knows) */
/** @typedef {{walked: Walked[]}} TreeWalk the scene read once (walkTree), good for any number of people while nothing changes */

/**
 * Reads the whole scene ONCE: for each object every id in it and who changed something in it when. An ask about many
 * people (sessionHandshake.js sendMissed) reuses it for all of them.
 * @param {TreeNode[]} roots the top-level objects @returns {TreeWalk}
 */
export function walkTree(roots) {
	const info = (/** @type {TreeNode} */ node) => {
		/** @type {Walked} */
		const me = { uuid: node.uuid, ids: [node.uuid], at: null, kids: (node.children ?? []).map(info) };
		const s = edits.get(node.uuid);
		if (s) {
			me.at = new Map(Object.entries(s.by ?? {}));
			me.at.set(s.from, s.at);
		}
		for (const kid of me.kids) {
			for (const id of kid.ids) me.ids.push(id);
			if (!kid.at) continue;
			me.at ??= new Map();
			for (const [who, at] of kid.at) if (at > (me.at.get(who) ?? -Infinity)) me.at.set(who, at);
		}
		return me;
	};
	return { walked: roots.map(info) };
}

/**
 * What a peer who joined at `since` may have missed of `from`'s work: in each top-level object the HIGHEST objects
 * `from` changed since, each standing for everything in it. So a moved part goes alone, and a model made since goes whole.
 * An object above such a one that a third person (not this page, not the asker) changed since goes in its place:
 * the asker may not hold that one either, and a part cannot land without the object it sits in.
 * @param {string} from '' = this page itself @param {TreeNode[] | TreeWalk} roots the top-level objects, or the scene already read (walkTree)
 * @param {number} since @param {string} [asker]
 * @returns {{uuid: string, ids: string[], at: number}[]} each with every id in it and when `from` last changed something in it
 */
export function changedByPeer(from, roots, since, asker = '') {
	/** @type {{uuid: string, ids: string[], at: number}[]} */
	const out = [];
	const others = (/** @type {string} */ id) => {
		const s = edits.get(id);
		// (`from` '': this page's own work, asked of a page that answers in the host's place)
		const fresh = (/** @type {string} */ who, /** @type {number} */ at) => (who === from || (who !== '' && who !== asker)) && at >= since;
		return !!s && (fresh(s.from, s.at) || Object.entries(s.by ?? {}).some(([who, at]) => fresh(who, at)));
	};
	const pick = (/** @type {Walked} */ n) => {
		const at = n.at?.get(from) ?? -Infinity;
		if (at < since) return;
		if (others(n.uuid)) out.push({ uuid: n.uuid, ids: n.ids, at });
		else n.kids.forEach(pick);
	};
	(Array.isArray(roots) ? walkTree(roots) : roots).walked.forEach(pick);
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
/** asks of one guest are answered this far apart; one that comes earlier waits its turn (missedWait, missedNext) */
export const MISSED_ASK_GAP_MS = 250;
/** how many ids of `again` asks wait for their turn at most */
export const MISSED_AGAIN_WAIT = 512;
/** an ask that waited longer is left out: its answer would land outside the guest's answer window, and the guest asks again
 * (a full line, MISSED_PEOPLE asks a MISSED_ASK_GAP_MS apart, just fits) */
export const MISSED_WAIT_MAX_MS = 16000;
/** ...and the ids of `again` asks so long: the guest gives them up after that time too */
export const MISSED_AGAIN_WAIT_MS = 120000;
/** what came in this long before a host's answer may still have been landing, so it was not in the answer */
export const MISSED_LANDING_MS = 5000;
/** a page remembers so many guests its host told it about, each so long (no ask reaches further back) */
export const MISSED_TOLD_GUESTS = 64;
export const MISSED_TOLD_MS = 180000;
/** two pages stamp the same change of a third person a little apart: the guest's copy counts as the newer one only past this */
export const MISSED_SLACK_MS = 500;

/** @typedef {{since: number, sent: Map<string, Map<string, number>>, told: Set<string>, asks: number, parts: number, again: number, againAt: number, againParts: number, askAt: number, wait: Map<string, {known?: {e?: [string, number][]} | null, at: number}>, waitAgain: Set<string>, waitAgainAt: number, waitKnown?: {e?: [string, number][]} | null, timer?: any, due?: number, conn?: any, standIn?: boolean, ok?: () => boolean}} MissedRow one guest we
 * answered: from when on it may have missed something, what was sent again since (peer -> object -> that peer's newest change in it
 * then), the removals it was told */
/** @param {number} since @returns {MissedRow} */
export const missedRow = (since) => ({ since, sent: new Map(), told: new Set(), asks: 0, parts: 0, again: 0, againAt: -Infinity, againParts: 0, askAt: -Infinity, wait: new Map(), waitAgain: new Set(), waitAgainAt: 0 });

/**
 * Our host named a guest we are not linked to yet (its list of people): remembered with the time of the FIRST word
 * (the host sends its list again for every newcomer and every new name; a later time would cut off the start of
 * the gap), the newest word last. A word from long ago does not count: the time starts anew.
 * @param {Map<string, number>} told guest -> when (session time) @param {string} guest @param {number} now
 */
export function noteGuestTold(told, guest, now) {
	const first = told.get(guest);
	told.delete(guest);
	told.set(guest, first !== undefined && now - first <= MISSED_TOLD_MS ? Math.min(first, now) : now);
	if (told.size > MISSED_TOLD_GUESTS) told.delete(/** @type {string} */ (told.keys().next().value));
}

/**
 * THE HOST LEFT WHILE A GUEST WAS STILL JOINING, and the guest asks this page in its place (wire/handshake.js
 * missedStandIn). Answered only when our own host told us about that guest a short while ago: from a little before
 * that word on (the host said it before it built the guest's scene), once (the row then counts what the guest gets).
 * @param {Map<string, number>} told @param {string} guest @param {number} now session time @returns {MissedRow | null}
 */
export function missedStandInRow(told, guest, now) {
	const at = told.get(guest);
	if (at === undefined) return null;
	told.delete(guest);
	if (now - at > MISSED_TOLD_MS) return null;
	return { ...missedRow(at - MISSED_LANDING_MS), standIn: true };
}

/**
 * One ask of a guest about `from`'s work (sessionHandshake.js sendMissed): the removals are told, the objects sent to
 * REPLACE the guest's copies. An object goes again only when `from` changed more of it since it went. Left for a
 * (or the guest could not take it: `again`, which is not counted as an ask). Left for a
 * later ask (not counted as sent): one the guest holds a newer copy of (`known`: a change that has not reached this
 * page yet), one `ok` refuses (somebody holds it), one that would pass the limit, and all of them when nothing left.
 * @param {MissedRow} row @param {string} from @param {TreeNode[] | TreeWalk} roots (or the scene already read: walkTree) @param {number} since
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
		if (o.again && againParts + n.ids.length > MISSED_AGAIN_PARTS) return false;
		parts += n.ids.length;
		againParts += n.ids.length;
		return true;
	});
	if (!go.length || !o.send(go.map((n) => n.uuid))) return 0;
	row.parts = parts;
	if (o.again) row.againParts = againParts;
	row.sent.set(from, sent);
	for (const n of go) sent.set(n.uuid, n.at);
	return go.length;
}

/**
 * An ask of a guest takes its place in the line: one per person asked about (a newer ask about the same person takes
 * the older one's place, with its newer `known`), and the ids of `again` asks together, with the newest `known` of
 * those. Nothing is answered here.
 * @param {MissedRow} row @param {string} from @param {{e?: [string, number][]} | null | undefined} known
 * @param {string[] | undefined} again @param {number} now the clock of missedNext
 */
export function missedWait(row, from, known, again, now) {
	if (again?.length) {
		if (row.again >= MISSED_AGAIN_MAX) return;
		if (!row.waitAgain.size) row.waitAgainAt = now;
		for (const id of again) if (row.waitAgain.size < MISSED_AGAIN_WAIT) row.waitAgain.add(id);
		row.waitKnown = known;
	} else if (row.wait.has(from) || row.wait.size < MISSED_PEOPLE) row.wait.set(from, { known, at: now });
}

/**
 * AN ASK THAT WAITED IS CHECKED AGAIN. The check the ask passed when it came (`row.ok`, handed in with the ask) is
 * asked once more at every turn, before the scene is read: not true any more = the whole line is dropped, so a
 * later turn finds nothing of it. A row without a check stays as it is.
 * @param {MissedRow} row @returns {boolean} may this turn be answered
 */
export function missedStill(row) {
	if (!row.ok || row.ok()) return true;
	row.wait.clear();
	row.waitAgain.clear();
	row.waitKnown = undefined;
	return false;
}

/** Asks that waited too long leave the line. @param {MissedRow} row @param {number} now @returns {boolean} does anybody still wait */
export function missedWaiting(row, now) {
	if (row.again >= MISSED_AGAIN_MAX || now - row.waitAgainAt > MISSED_AGAIN_WAIT_MS) row.waitAgain.clear();
	for (const [from, ask] of row.wait) if (now - ask.at > MISSED_WAIT_MAX_MS) row.wait.delete(from);
	return row.wait.size > 0 || row.waitAgain.size > 0;
}

/**
 * Whose turn it is at `now` (any steady clock, ms): one ask each MISSED_ASK_GAP_MS, an `again` ask only each
 * MISSED_AGAIN_GAP_MS (it goes first when it is due). The ask returned has left the line and counts as answered now.
 * An ask that waited too long (MISSED_WAIT_MAX_MS) leaves the line unanswered.
 * @param {MissedRow} row @param {number} now
 * @returns {{from: string, known?: {e?: [string, number][]} | null, again?: string[]} | {wait: number} | null} null: nobody waits
 */
export function missedNext(row, now) {
	if (!missedWaiting(row, now)) return null;
	const turn = row.askAt + MISSED_ASK_GAP_MS;
	const againTurn = Math.max(turn, row.againAt + MISSED_AGAIN_GAP_MS);
	if (row.waitAgain.size && now >= againTurn) {
		const again = [...row.waitAgain];
		const known = row.waitKnown;
		row.waitAgain.clear();
		row.waitKnown = undefined;
		row.again++;
		row.askAt = row.againAt = now;
		return { from: '', known, again };
	}
	if (!row.wait.size) return { wait: againTurn - now };
	if (now < turn) return { wait: turn - now };
	const [from, ask] = /** @type {[string, {known?: any}]} */ (row.wait.entries().next().value);
	row.wait.delete(from);
	row.askAt = now;
	return { from, known: ask.known };
}

/** @returns {number} session time the scene on screen was put there (the last clear), -Infinity before any */
export const stampsClearedAt = () => clearedAt;

/** Another scene is on screen (a load, a clear, leaving the session): what was known is about the old one. */
export function clearEditStamps(at = sessionNow()) {
	edits.clear();
	gone.clear();
	clearedAt = at;
}
