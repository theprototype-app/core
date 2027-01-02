// 37 R1 — ONE REPLICATED BATCH FOR ONE MULTI-OBJECT EDIT.
//
// A multi-selection edit already recorded ONE undo entry (17-D1's fanOn), but it left as N
// separate messages, so a receiver could render the set half-applied between two of them
// and a dropped/reordered tail left peers disagreeing about a set the author changed in
// one gesture. While a batch is open, `PeerConnection.broadcast` hands every ROOM-SCOPED
// payload to `holdForWireBatch` instead of the wire; closing the outermost batch sends
// them as ONE `{type: 'batch', items}` envelope, which every receiver applies item by item
// through the same dispatcher (each item passes the shape table and every gate exactly as
// if it had arrived alone).
//
// THREE RULES THAT KEEP IT BYTE-SAFE:
//  * A batch of ONE is sent as the bare message — a single-object edit is byte-identical
//    to the pre-batch wire.
//  * ORDER IS KEPT. A payload that is not batchable (a pose stream, chat, a request)
//    arriving while a batch is open FLUSHES what is held first and then goes out itself,
//    so nothing overtakes an edit made before it.
//  * EVERY PEER TAKES AN ENVELOPE (protocol 2): it is never unpacked on the way out.
//
// A ZERO-IMPORT LEAF (the wireValidate shape) so it is unit-testable without a peer.

/** the most items one envelope carries; a bigger edit is sent as several envelopes */
export const WIRE_BATCH_MAX = 500;

/** What an envelope may carry: a message whose `type` is a string, and not another envelope. Every gate an item then
 * passes compares that type as a string, and a table lookup would read a list of one name as the name.
 * @param {any} item */
export function isBatchItem(item) {
	return !!item && typeof item === 'object' && typeof item.type === 'string' && item.type !== 'batch';
}

let depth = 0;
/** @type {any[]} */
let held = [];
/** @type {((payload: any) => void) | null} */
let sink = null;

/** Open a batch (nests: only the OUTERMOST close sends). */
export function beginWireBatch() {
	depth++;
}

/** Close a batch; the outermost close sends everything held, then runs what waited for it. */
export function endWireBatch() {
	if (depth > 0) depth--;
	if (depth !== 0) return;
	flushWireBatch();
	const run = after;
	after = [];
	for (const fn of run) {
		try {
			fn();
		} catch (error) {
			console.error('afterWireBatch', error);
		}
	}
}

// wire-info-batch: AFTER THE OUTERMOST CLOSE. A message that is not batchable (the mesh-wide "created a
// box" chat note) sent once per item inside a batch flushed the envelope per item: a 200-object AI build
// left as ~250 envelopes, not a few. Such a message can wait here and leave ONCE, right after the
// envelope it describes (so it never overtakes the edit it reports). Order among the waiting is kept.
/** @type {(() => void)[]} */
let after = [];

/** Run `fn` after the outermost batch closes and its envelope has left; now, when no batch is open. @param {() => void} fn */
export function afterWireBatch(fn) {
	if (depth === 0) fn();
	else after.push(fn);
}

/**
 * The ONE chat note for the objects a batch created: "created a box" for one (byte-identical to the old
 * per-object note), "created 200 objects: 150 box, 50 sphere" for many (the four busiest kinds, then the rest
 * as "N more"). @param {string[]} kinds one entry per created object @returns {string}
 */
export function createdNote(kinds) {
	if (!kinds.length) return '';
	if (kinds.length === 1) return 'created a ' + kinds[0];
	/** @type {Map<string, number>} */
	const by = new Map();
	for (const k of kinds) by.set(k, (by.get(k) ?? 0) + 1);
	const rows = [...by].sort((a, b) => b[1] - a[1]);
	const shown = rows.slice(0, 4);
	const rest = rows.slice(4).reduce((n, r) => n + r[1], 0);
	return 'created ' + kinds.length + ' objects: ' + shown.map(([k, n]) => n + ' ' + k).join(', ') + (rest ? ', ' + rest + ' more' : '');
}

/** How many items are held right now (195-reds-fix: the build's pacer sends them before they pile up). */
export function wireBatchHeld() {
	return held.length;
}

/** Is a batch open right now? */
export function wireBatchOpen() {
	return depth > 0;
}

/**
 * Run `fn` inside a batch and always close it (a throwing applier must not leave every
 * later edit held forever). Returns what `fn` returns.
 * @template T @param {() => T} fn @returns {T}
 */
export function withWireBatch(fn) {
	beginWireBatch();
	try {
		return fn();
	} finally {
		endWireBatch();
	}
}

/**
 * The async twin, for writers that await between members (textures). Anything the app
 * sends from elsewhere while it waits is still ordered by the flush-first rule.
 * @template T @param {() => Promise<T>} fn @returns {Promise<T>}
 */
export async function withWireBatchAsync(fn) {
	beginWireBatch();
	try {
		return await fn();
	} finally {
		endWireBatch();
	}
}

/**
 * Called by `broadcast` with every outgoing payload. Returns true when the payload was
 * HELD (the caller must not send it now). `batchable` says whether this payload may ride
 * an envelope; `send` is how the envelope (or a lone held item) leaves.
 * @param {any} payload @param {boolean} batchable @param {(payload: any) => void} send
 * @returns {boolean}
 */
export function holdForWireBatch(payload, batchable, send) {
	if (depth === 0 || !payload || payload.type === 'batch') return false;
	if (!batchable) {
		// keep the order: what was edited before this message goes out before it
		flushWireBatch();
		return false;
	}
	sink = send;
	held.push(payload);
	return true;
}

/** Send whatever is held: one bare message, or envelopes of up to WIRE_BATCH_MAX. */
export function flushWireBatch() {
	const items = held;
	const send = sink;
	held = [];
	if (!items.length || !send) return;
	if (items.length === 1) {
		send(items[0]);
		return;
	}
	for (let i = 0; i < items.length; i += WIRE_BATCH_MAX) {
		const chunk = items.slice(i, i + WIRE_BATCH_MAX);
		send(chunk.length === 1 ? chunk[0] : { type: 'batch', items: chunk });
	}
}

/** test seam: drop any open batch without sending */
export function resetWireBatch() {
	depth = 0;
	held = [];
	after = [];
	sink = null;
}
