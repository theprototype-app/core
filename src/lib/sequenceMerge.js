// 77 — TWO PEERS EDIT ONE CUT AT ONCE AND BOTH EDITS SURVIVE. Pure, imports nothing.
//
// A sequence used to replicate whole-document latest-wins (48 S2), so a split on one machine and
// a title added on another inside the same moment converged on ONE of them. This is the merge
// that keeps both: every TRACK and every ITEM carries the stamp of its last change (`at`, the
// hudDocs "per-element stamp" that was declared for exactly this), deletions leave TOMBSTONES
// (`gone: {id: stamp}`), the sequence's own fields (name, length, fps, flags, markers) carry
// `metaAt` and the track ORDER `orderAt`. `mergeSequences` is a join — commutative, associative
// and idempotent — so peers converge whatever order the messages land in, and a receiver that
// ends up with something the sender lacked sends the merged document back once (content-
// idempotent, so it terminates: the manifest precedent).
//
//   resetAt    a LOAD is authoritative: everything older than the loading peer's reset stamp
//              is dropped on merge (a scene load into a live room must replace, not union)
//   stampedAt  the changedAt at which a merge-aware peer last stamped. An OLDER peer (≤ 1.43)
//              re-sends the whole document with a fresh changedAt and every stamp untouched, so
//              `stampedAt < changedAt` means "relayed through an old peer" — and that document
//              takes the old whole-document rule (latest wins), adopted into the stamps
//              locally so a later merge does not undo the old peer's edit
//
// A track of a kind we do not know (a newer peer's) merges WHOLE by its own stamp: its items are
// not ours to reason about. Stamps never reach a save (`stripStamps`), so a file — and the
// scene signature that decides "has this scene changed" — is unchanged by them.

// boot-diet-195: the JOIN half (mergeSequences, sameContent, applyDelta) is sequenceMergeJoin.js, lazy with
// sequenceSync; this file is the stamping every local write needs (boot).
export const META_SKIP = new Set(['id', 'tracks', 'changedAt', 'at', 'metaAt', 'orderAt', 'gone', 'stampedAt', 'resetAt']);
export const TRACK_SKIP = new Set(['items', 'at']);
export const OPAQUE_KINDS = new Set(['camera', 'anim', 'audio', 'event', 'video', 'title', 'prop']);
/** tombstones kept per sequence (the newest win) */
const MAX_GONE = 400;

/** @param {any} v */
export const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** JSON of an object minus some keys, keys sorted (a stable content key) @param {any} o @param {Set<string>} skip */
export function key(o, skip) {
	/** @type {Record<string, any>} */
	const out = {};
	for (const k of Object.keys(o ?? {}).sort()) if (!skip.has(k)) out[k] = o[k];
	return JSON.stringify(out);
}
export const ITEM_SKIP = new Set(['at']);

/** Has this document been stamped by a merge-aware peer since its last change? @param {any} doc */
export function isStamped(doc) {
	return !!doc && n(doc.stampedAt) > 0 && n(doc.stampedAt) >= n(doc.changedAt);
}

/** @param {Record<string, number>} a @param {Record<string, number>} [b] */
export function joinGone(a, b) {
	/** @type {Record<string, number>} */
	const out = { ...(a ?? {}) };
	for (const [id, s] of Object.entries(b ?? {})) if (!(n(out[id]) >= n(s))) out[id] = n(s);
	const ids = Object.keys(out);
	if (ids.length > MAX_GONE) {
		ids.sort((x, y) => out[y] - out[x] || (x < y ? -1 : 1));
		for (const id of ids.slice(MAX_GONE)) delete out[id];
	}
	return out;
}

/**
 * Stamp what changed between `before` and `after` with `stamp` — the single write path calls
 * this for every LOCAL write. `reset` stamps everything (a load) and raises `resetAt`.
 * @param {any} before @param {any} after @param {number} stamp @param {{reset?: boolean}} [opts]
 */
export function stampChanges(before, after, stamp, opts = {}) {
	if (!after) return after;
	const fresh = !before || opts.reset;
	const doc = { ...after };
	const prevTracks = new Map((fresh ? [] : before.tracks ?? []).map((/** @type {any} */ t) => [t.id, t]));
	/** @type {Record<string, number>} */
	let gone = joinGone(fresh ? {} : before.gone, fresh ? {} : after.gone);
	doc.metaAt = fresh || key(before, META_SKIP) !== key(after, META_SKIP) ? stamp : n(before.metaAt);
	const order = (/** @type {any} */ d) => (d.tracks ?? []).map((/** @type {any} */ t) => t.id).join(',');
	doc.orderAt = fresh || order(before) !== order(after) ? stamp : n(before.orderAt);
	const seen = new Set();
	doc.tracks = (after.tracks ?? []).map((/** @type {any} */ tr) => {
		seen.add(tr.id);
		const old = prevTracks.get(tr.id);
		const track = { ...tr, at: !old || key(old, TRACK_SKIP) !== key(tr, TRACK_SKIP) ? stamp : n(old.at) };
		if (!OPAQUE_KINDS.has(tr.kind)) {
			// a newer peer's kind: its items are one value, stamped with the track
			if (old && JSON.stringify(old.items) !== JSON.stringify(tr.items)) track.at = stamp;
			return track;
		}
		const prevItems = new Map((old?.items ?? []).map((/** @type {any} */ it) => [it.id, it]));
		const kept = new Set();
		track.items = (tr.items ?? []).map((/** @type {any} */ it) => {
			kept.add(it.id);
			const was = prevItems.get(it.id);
			return { ...it, at: !was || key(was, ITEM_SKIP) !== key(it, ITEM_SKIP) ? stamp : n(was.at) };
		});
		for (const id of prevItems.keys()) if (!kept.has(id)) gone[id] = stamp;
		return track;
	});
	for (const id of prevTracks.keys()) if (!seen.has(id)) gone[id] = stamp;
	gone = joinGone(gone);
	if (Object.keys(gone).length) doc.gone = gone;
	else delete doc.gone;
	if (opts.reset) doc.resetAt = stamp;
	else if (before?.resetAt) doc.resetAt = Math.max(n(before.resetAt), n(after.resetAt));
	doc.stampedAt = Math.max(stamp, n(after.changedAt));
	return doc;
}

/** A copy without any merge stamp — what a save, the scene signature and a test compare. @param {any} doc */
export function stripStamps(doc) {
	if (!doc) return doc;
	/** @type {any} */
	const out = { ...doc };
	for (const k of ['metaAt', 'orderAt', 'gone', 'stampedAt', 'resetAt']) delete out[k];
	out.tracks = (doc.tracks ?? []).map((/** @type {any} */ tr) => {
		const { at: _a, ...rest } = tr;
		if (!Array.isArray(rest.items) || !OPAQUE_KINDS.has(tr.kind)) return rest;
		return { ...rest, items: rest.items.map((/** @type {any} */ it) => { const { at: _b, ...r } = it; return r; }) };
	});
	return out;
}

