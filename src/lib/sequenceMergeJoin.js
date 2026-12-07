// boot-diet-195 — the JOIN half of sequenceMerge: two peers' versions of a sequence merged (mergeSequences),
// the content compare (sameContent) and undo as a delta (applyDelta). Only sequenceSync uses them (a peer's
// document, the Timeline's gestures, the 'seq' undo), and sequenceSync loads lazily with the scene's first
// sequence (sequenceBoot); the STAMPING half (isStamped, stampChanges, stripStamps) stays in sequenceMerge,
// which every local write (sequences.setSequence) and the save path use.
import { META_SKIP, TRACK_SKIP, OPAQUE_KINDS, ITEM_SKIP, n, key, isStamped, joinGone, stripStamps } from './sequenceMerge';

/** the newer of two versions by stamp; a tie picks by content, so both peers pick the same one
 * @param {any} a @param {any} b @param {Set<string>} skip */
function newer(a, b, skip) {
	if (!a) return b;
	if (!b) return a;
	if (n(a.at) !== n(b.at)) return n(a.at) > n(b.at) ? a : b;
	return key(a, skip) >= key(b, skip) ? a : b;
}

/**
 * Join two versions of one sequence. Null-safe either side.
 * @param {any} mine @param {any} incoming
 * @returns {any}
 */
export function mergeSequences(mine, incoming) {
	if (!mine) return incoming;
	if (!incoming) return mine;
	// either side relayed by an older peer: the old rule, latest wins (ties to the incoming)
	if (!isStamped(mine) || !isStamped(incoming))
		return n(mine.changedAt) > n(incoming.changedAt) ? mine : incoming;
	const reset = Math.max(n(mine.resetAt), n(incoming.resetAt));
	const gone = joinGone(mine.gone, incoming.gone);
	const alive = (/** @type {any} */ x) => !!x && n(x.at) >= reset && !(n(gone[x.id]) >= n(x.at));
	// the sequence's own fields from the newer meta stamp
	const metaA = { ...mine, at: mine.metaAt };
	const metaB = { ...incoming, at: incoming.metaAt };
	const meta = newer(metaA, metaB, META_SKIP);
	/** @type {any} */
	const doc = {};
	for (const [k, v] of Object.entries(meta)) if (!META_SKIP.has(k)) doc[k] = v;
	doc.id = mine.id || incoming.id;
	if (!('markers' in meta)) delete doc.markers;
	const ta = new Map((mine.tracks ?? []).map((/** @type {any} */ t) => [t.id, t]));
	const tb = new Map((incoming.tracks ?? []).map((/** @type {any} */ t) => [t.id, t]));
	/** @type {Map<string, any>} */
	const tracks = new Map();
	for (const id of new Set([...ta.keys(), ...tb.keys()])) {
		const a = ta.get(id);
		const b = tb.get(id);
		const head = newer(a, b, TRACK_SKIP);
		// a track lives while its newest version beats its tombstone (an inner edit does not
		// resurrect a deleted track: deletion wins over a concurrent edit inside it)
		if (!alive({ id, at: Math.max(n(a?.at), n(b?.at)) })) continue;
		if (!OPAQUE_KINDS.has(head.kind)) {
			tracks.set(id, head);
			continue;
		}
		const ia = new Map((a?.items ?? []).map((/** @type {any} */ it) => [it.id, it]));
		const ib = new Map((b?.items ?? []).map((/** @type {any} */ it) => [it.id, it]));
		const items = [];
		for (const iid of new Set([...ia.keys(), ...ib.keys()])) {
			const it = newer(ia.get(iid), ib.get(iid), ITEM_SKIP);
			if (alive(it)) items.push(it);
		}
		items.sort((x, y) => x.t - y.t || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
		const track = { ...head, items };
		track.at = Math.max(n(a?.at), n(b?.at));
		tracks.set(id, track);
	}
	// order: the newer order stamp's list, then any track it does not name, by id
	const orderSrc = newer({ ...mine, at: mine.orderAt }, { ...incoming, at: incoming.orderAt }, META_SKIP);
	const ordered = [];
	for (const t of orderSrc.tracks ?? []) if (tracks.has(t.id)) ordered.push(tracks.get(t.id));
	const named = new Set(ordered.map((t) => t.id));
	for (const id of [...tracks.keys()].sort()) if (!named.has(id)) ordered.push(tracks.get(id));
	doc.tracks = ordered;
	doc.changedAt = Math.max(n(mine.changedAt), n(incoming.changedAt));
	doc.metaAt = Math.max(n(mine.metaAt), n(incoming.metaAt));
	doc.orderAt = Math.max(n(mine.orderAt), n(incoming.orderAt));
	if (Object.keys(gone).length) doc.gone = gone;
	if (reset) doc.resetAt = reset;
	doc.stampedAt = doc.changedAt;
	return doc;
}

/** Same CONTENT (stamps that only restate the same thing are ignored)? @param {any} a @param {any} b */
export function sameContent(a, b) {
	return deepEqual(stripStamps(a), stripStamps(b));
}

/** JSON-shaped equality that ignores key ORDER (a merge and a peer may list the same keys in
 * another order) and stops at the first difference. @param {any} a @param {any} b @returns {boolean} */
function deepEqual(a, b) {
	if (a === b) return true;
	if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
	if (Array.isArray(a) !== Array.isArray(b)) return false;
	if (Array.isArray(a)) {
		if (a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
		return true;
	}
	let na = 0;
	for (const k in a) {
		if (a[k] === undefined) continue;
		na++;
		if (!deepEqual(a[k], b[k])) return false;
	}
	let nb = 0;
	for (const k in b) if (b[k] !== undefined) nb++;
	return na === nb;
}

/**
 * UNDO AS A DELTA: re-apply the change `from → to` onto the CURRENT document, touching only
 * what that step changed (its items, tracks, order, the sequence's own fields). Whole-document
 * undo used to put back the document as it was before the step — including every item a PEER
 * changed since, so one person's Ctrl+Z silently reverted another person's edit.
 * @param {any} cur @param {any} from @param {any} to
 */
export function applyDelta(cur, from, to) {
	if (!cur || !from || !to) return to;
	/** @type {any} */
	const doc = { ...cur, tracks: (cur.tracks ?? []).map((/** @type {any} */ t) => ({ ...t, items: [...(t.items ?? [])] })) };
	if (key(from, META_SKIP) !== key(to, META_SKIP)) {
		for (const k of Object.keys(doc)) if (!META_SKIP.has(k) && !(k in to)) delete doc[k];
		for (const [k, v] of Object.entries(to)) if (!META_SKIP.has(k)) doc[k] = v;
	}
	const fT = new Map((from.tracks ?? []).map((/** @type {any} */ t) => [t.id, t]));
	const tT = new Map((to.tracks ?? []).map((/** @type {any} */ t) => [t.id, t]));
	const byId = () => new Map(doc.tracks.map((/** @type {any} */ t, /** @type {number} */ i) => [t.id, i]));
	for (const [id, t] of tT) {
		const f = fT.get(id);
		const at = byId().get(id);
		if (!f) {
			if (at === undefined) doc.tracks.push({ ...t, items: [...(t.items ?? [])] });
			continue;
		}
		if (at === undefined) continue; // a peer deleted it since: its delete stands
		const track = doc.tracks[/** @type {number} */ (at)];
		if (key(f, TRACK_SKIP) !== key(t, TRACK_SKIP)) {
			for (const k of Object.keys(track)) if (!TRACK_SKIP.has(k) && !(k in t)) delete track[k];
			for (const [k, v] of Object.entries(t)) if (!TRACK_SKIP.has(k)) track[k] = v;
		}
		if (!OPAQUE_KINDS.has(t.kind)) {
			if (JSON.stringify(f.items) !== JSON.stringify(t.items)) track.items = [...(t.items ?? [])];
			continue;
		}
		const fi = new Map((f.items ?? []).map((/** @type {any} */ it) => [it.id, it]));
		const ti = new Map((t.items ?? []).map((/** @type {any} */ it) => [it.id, it]));
		for (const iid of new Set([...fi.keys(), ...ti.keys()])) {
			const a = fi.get(iid);
			const b = ti.get(iid);
			if (a && b && key(a, ITEM_SKIP) === key(b, ITEM_SKIP)) continue;
			const i = track.items.findIndex((/** @type {any} */ it) => it.id === iid);
			if (!b) {
				if (i >= 0) track.items.splice(i, 1);
			} else if (i >= 0) track.items[i] = b;
			else track.items.push(b);
		}
	}
	for (const id of fT.keys()) if (!tT.has(id)) doc.tracks = doc.tracks.filter((/** @type {any} */ t) => t.id !== id);
	const order = (/** @type {any} */ d) => (d.tracks ?? []).map((/** @type {any} */ t) => t.id).join(',');
	if (order(from) !== order(to)) {
		const rank = new Map((to.tracks ?? []).map((/** @type {any} */ t, /** @type {number} */ i) => [t.id, i]));
		doc.tracks.sort((/** @type {any} */ a, /** @type {any} */ b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9));
	}
	return doc;
}
