// The latest-wins stamps of an inbound message, read once at the receive boundary (wire/receive.js) before any
// applier compares them. A leaf: the session clock and nothing else.
import { sessionNow } from '$lib/sessionClock';

/** How far past our session clock a latest-wins stamp may be before it is read as now. */
const STAMP_AHEAD_MS = 10_000;
/** The latest-wins records and the field their stamp rides in (`doc` = the document's own `changedAt`). */
const LATEST_WINS = Object.freeze({
	environment: 'changedAt', music: 'changedAt', soundedits: 'changedAt', scenepanels: 'changedAt', scenephysics: 'changedAt',
	scenepost: 'changedAt', scenebake: 'changedAt', transport: 'changedAt', patch: 'changedAt', game: 'changedAt',
	huddelete: 'changedAt', shadergraphdelete: 'changedAt', seqdelete: 'changedAt', roomanchor: 'at',
	hud: 'doc', shadergraph: 'doc', seq: 'doc'
});
/** The full-state replies: a map of documents, each with its own `changedAt`. */
const LATEST_WINS_MAPS = Object.freeze({ huds: 'huds', shadergraphs: 'graphs', seqs: 'seqs' });

/** A stamp past the window (Infinity included) is read as now: one far-ahead stamp would otherwise outrank every
 * later edit of that record for every peer. Anything else is left to the record's own compare.
 * @param {any} holder @param {string} key @param {number} now */
function readStamp(holder, key, now) {
	if (!holder || typeof holder !== 'object') return;
	const v = holder[key];
	const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
	if (n > now + STAMP_AHEAD_MS) holder[key] = now;
}

/** Bound the latest-wins stamps of one inbound message, in place, before any applier compares them.
 * @param {any} data */
export function boundStamps(data) {
	const field = LATEST_WINS[/** @type {keyof typeof LATEST_WINS} */ (data.type)];
	const map = LATEST_WINS_MAPS[/** @type {keyof typeof LATEST_WINS_MAPS} */ (data.type)];
	if (!field && !map) return;
	const now = sessionNow();
	if (field === 'doc') readStamp(data.doc, 'changedAt', now);
	else if (field) readStamp(data, field, now);
	else if (data[map] && typeof data[map] === 'object') for (const doc of Object.values(data[map])) readStamp(doc, 'changedAt', now);
}
