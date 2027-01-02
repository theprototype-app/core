// list-scene-repeat (GAP 5): local agents re-read the whole scene after every step. Two answers make that cheap and
// visible, and neither refuses a read:
// (1) the plain list_scene answer carries `since`; list_scene {since} answers only what changed after that read
//     (added and changed rows whole, removed rows by uuid and name), or that nothing did;
// (2) an identical read whose answer is identical says so (`repeat`), with how many calls ago.
// A LEAF: plain data in, plain data out (tools.js hands it the summaries), so it is testable with no scene.
// Per caller (the app or connector name a call carries): a page talks to few AIs, so the maps stay small.

/** reads kept per caller for `since` (a token older than these answers the whole scene again) */
export const KEEP_READS = 3;
/** callers remembered (the oldest is forgotten first) */
const MAX_CALLERS = 8;

/** @typedef {{id: string, rows: Map<string, string>, names: Map<string, string>, world: string}} Read */
/** @typedef {{calls: number, reads: Read[], last: Map<string, {n: number, answer: string}>}} Caller */

/** @type {Map<string, Caller>} */
const callers = new Map();
let seq = 0;

/** test seam: forget every caller */
export function resetSceneSince() {
	callers.clear();
	seq = 0;
}

/** @param {string} who @returns {Caller} */
function callerState(who) {
	let c = callers.get(who);
	if (!c) {
		if (callers.size >= MAX_CALLERS) callers.delete(/** @type {string} */ (callers.keys().next().value));
		c = { calls: 0, reads: [], last: new Map() };
		callers.set(who, c);
	}
	return c;
}

/** the scene-wide part of a plain summary (everything but the rows) @param {any} out */
const worldOf = (out) => JSON.stringify({ behaviours: out.behaviours, joints: out.joints, layers: out.layers });

/** @param {any} full a plain summary with every row (no cap) @returns {Omit<Read, 'id'>} */
function snapOf(full) {
	const rows = new Map();
	const names = new Map();
	for (const row of full.objects ?? []) {
		rows.set(String(row.uuid), JSON.stringify(row));
		names.set(String(row.uuid), String(row.name ?? ''));
	}
	return { rows, names, world: worldOf(full) };
}

/** @param {Omit<Read, 'id'>} a @param {Omit<Read, 'id'>} b */
function sameSnap(a, b) {
	if (a.world !== b.world || a.rows.size !== b.rows.size) return false;
	for (const [uuid, row] of a.rows) if (b.rows.get(uuid) !== row) return false;
	return true;
}

/** keep a snapshot as the caller's newest read; an unchanged scene keeps its old id @param {Caller} c @param {Omit<Read, 'id'>} snap */
function keepSnap(c, snap) {
	const newest = c.reads[c.reads.length - 1];
	if (newest && sameSnap(newest, snap)) return newest.id;
	const read = { id: 'r' + ++seq, ...snap };
	c.reads.push(read);
	if (c.reads.length > KEEP_READS) c.reads.shift();
	return read.id;
}

/**
 * A plain list_scene answer: keep it for `since` and hand back the answer with its `since` token.
 * @param {string} who the caller
 * @param {any} out the plain summary as answered
 * @param {() => any} [fullRows] the same summary with every row, asked only when `out` was cut short
 */
export function keepRead(who, out, fullRows) {
	if (!out || typeof out !== 'object' || !Array.isArray(out.objects)) return out;
	const full = out.truncated && fullRows ? fullRows() : out;
	const id = keepSnap(callerState(who), snapOf(full));
	return { ...out, since: id };
}

/**
 * list_scene {since}: only what changed after that read.
 * @param {string} who @param {string} since @param {any} full the current plain summary with every row
 */
export function sinceAnswer(who, since, full) {
	const c = callerState(who);
	const old = c.reads.find((r) => r.id === since);
	const now = snapOf(full);
	const id = keepSnap(c, now);
	if (!old) {
		// never a refusal: a forgotten token (or another AI's) answers the whole scene, said once
		return { note: 'since "' + String(since).slice(0, 20) + '" is not one of your last ' + KEEP_READS + ' reads: this is the whole scene', ...full, since: id };
	}
	/** @type {any[]} */ const added = [];
	/** @type {any[]} */ const changed = [];
	for (const [uuid, row] of now.rows) {
		const before = old.rows.get(uuid);
		if (before === undefined) added.push(JSON.parse(row));
		else if (before !== row) changed.push(JSON.parse(row));
	}
	const removed = [...old.rows.keys()].filter((u) => !now.rows.has(u)).map((uuid) => ({ uuid, name: old.names.get(uuid) }));
	const worldChanged = old.world !== now.world;
	if (!added.length && !changed.length && !removed.length && !worldChanged) return { unchanged: 'nothing changed since that read', since: id, count: now.rows.size };
	/** @type {any} */
	const out = { since: id, count: now.rows.size };
	if (added.length) out.added = added;
	if (changed.length) out.changed = changed;
	if (removed.length) out.removed = removed;
	if (worldChanged) for (const k of /** @type {const} */ (['behaviours', 'joints', 'layers'])) if (full[k] !== undefined) out[k] = full[k];
	return out;
}

/** count one tool call of this caller (any tool), for "N calls ago" @param {string} who */
export function countCall(who) {
	const c = callerState(who);
	c.calls++;
	/** @type {any} */ (c).lastAt = Date.now();
}

/**
 * fw-mcp-enhance M6: who called tools on this page and how long ago, for status (a stalled agent shows as an old
 * last call). The KIND only (`connector`, `assistant`, `agent`): never an app's or a person's name.
 * @param {number} [now] @returns {{kind: string, calls: number, lastCallAgo: number}[]}
 */
export function callerAges(now = Date.now()) {
	/** @type {Map<string, {kind: string, calls: number, lastCallAgo: number}>} */
	const byKind = new Map();
	for (const [who, c] of callers) {
		const at = /** @type {any} */ (c).lastAt;
		if (!c.calls || !at) continue;
		const kind = /^(connector|assistant)\b/.exec(who)?.[1] ?? 'agent';
		const ago = Math.max(0, Math.round((now - at) / 1000));
		const row = byKind.get(kind);
		if (row) {
			row.calls += c.calls;
			row.lastCallAgo = Math.min(row.lastCallAgo, ago);
		} else byKind.set(kind, { kind, calls: c.calls, lastCallAgo: ago });
	}
	return [...byKind.values()];
}

/**
 * An identical read with an identical answer: say so, never refuse.
 * @param {string} who @param {string} name @param {any} args @param {any} result
 */
export function noteRepeat(who, name, args, result) {
	if (!result || typeof result !== 'object' || 'error' in result) return result;
	const c = callerState(who);
	let key;
	let answer;
	try {
		key = name + ' ' + JSON.stringify(args ?? {});
		answer = JSON.stringify(result);
	} catch {
		return result;
	}
	const before = c.last.get(key);
	c.last.set(key, { n: c.calls, answer });
	if (c.last.size > 16) c.last.delete(/** @type {string} */ (c.last.keys().next().value));
	if (!before || before.answer !== answer) return result;
	const ago = c.calls - before.n;
	return { ...result, repeat: 'same answer as your identical read ' + ago + (ago === 1 ? ' call' : ' calls') + ' ago: the scene reads the same' };
}
