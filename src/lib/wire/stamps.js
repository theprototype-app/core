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
	// read as the records read it (`Number(v)`): a text or a list of one number counts as that number
	const n = typeof v === 'number' ? v : Number(v);
	if (n > now + STAMP_AHEAD_MS) holder[key] = now;
}

/** A stamp per name (`varsAt`, a sequence's `gone`). @param {any} map @param {number} now */
function readStampMap(map, now) {
	if (!map || typeof map !== 'object' || Array.isArray(map)) return;
	for (const key of Object.keys(map)) readStamp(map, key, now);
}
/** A map or a list of records, each with its stamp. @param {any} rows @param {string} key @param {number} now */
function readStampRows(rows, key, now) {
	if (!rows || typeof rows !== 'object') return;
	for (const row of Object.values(rows)) readStamp(row, key, now);
}
/** The project document keeps a stamp on itself and on its rows (`at`, `changedAt`), at whatever depth a newer
 * build nests them: walked to a bound, so no document is walked for ever.
 * @param {any} doc @param {number} now */
function readStampTree(doc, now) {
	let left = 20_000;
	/** @type {[any, number][]} */
	const todo = [[doc, 0]];
	while (todo.length && left-- > 0) {
		const [node, depth] = /** @type {[any, number]} */ (todo.pop());
		if (!node || typeof node !== 'object') continue;
		if (!Array.isArray(node)) {
			readStamp(node, 'at', now);
			readStamp(node, 'changedAt', now);
			// what was removed is kept as a stamp per key
			if (node.removed && typeof node.removed === 'object') {
				readStampMap(node.removed.items, now);
				readStampMap(node.removed.folders, now);
			}
		}
		if (depth >= 8) continue;
		for (const child of Object.values(node)) if (child && typeof child === 'object') todo.push([child, depth + 1]);
	}
}
/** A sequence's merge stamps: the document's own, each track's and item's `at`, the removals. @param {any} doc @param {number} now */
function readSequenceStamps(doc, now) {
	if (!doc || typeof doc !== 'object') return;
	for (const key of ['stampedAt', 'resetAt', 'metaAt', 'orderAt']) readStamp(doc, key, now);
	readStampMap(doc.gone, now);
	if (!Array.isArray(doc.tracks)) return;
	for (const track of doc.tracks) {
		readStamp(track, 'at', now);
		if (Array.isArray(track?.items)) for (const item of track.items) readStamp(item, 'at', now);
	}
}
/** The stamps that ride inside a message, next to (or instead of) the one in LATEST_WINS.
 * @type {Record<string, (data: any, now: number) => void>} */
const INNER_STAMPS = {
	manifest: (d, now) => readStampTree(d.manifest, now),
	game: (d, now) => readStampMap(d.varsAt, now),
	tpchat: (d, now) => readStamp(d.doc, 'changedAt', now),
	tpchatdel: (d, now) => readStamp(d, 'changedAt', now),
	tpchats: (d, now) => {
		readStampRows(Array.isArray(d.chats) ? d.chats : null, 'changedAt', now);
		readStamp(d.refs, 'changedAt', now);
	},
	tprefs: (d, now) => readStamp(d.refs, 'changedAt', now),
	seed: (d, now) => readStamp(d.seed, '1', now),
	seq: (d, now) => readSequenceStamps(d.doc, now),
	seqs: (d, now) => {
		if (d.seqs && typeof d.seqs === 'object') for (const doc of Object.values(d.seqs)) readSequenceStamps(doc, now);
	},
	animdata: (d, now) => readStamp(d.anim, 'changedAt', now),
	animplay: (d, now) => readStamp(d, 'changedAt', now),
	animations: (d, now) => {
		readStampRows(d.sets, 'changedAt', now);
		readStampRows(d.animations, 'changedAt', now);
		readStampRows(d.playback, 'changedAt', now);
	},
	annotation: (d, now) => {
		readStamp(d, 'at', now);
		readStamp(d.annotation, 'changedAt', now);
	},
	annotations: (d, now) => readStampRows(d.annotations, 'changedAt', now),
	hudvalue: (d, now) => readStamp(d, 'at', now),
	hudvalues: (d, now) => readStampRows(d.values, 'at', now)
};

/** Bound the latest-wins stamps of one inbound message, in place, before any applier compares them.
 * @param {any} data */
export function boundStamps(data) {
	const field = LATEST_WINS[/** @type {keyof typeof LATEST_WINS} */ (data.type)];
	const map = LATEST_WINS_MAPS[/** @type {keyof typeof LATEST_WINS_MAPS} */ (data.type)];
	const inner = Object.hasOwn(INNER_STAMPS, data.type) ? INNER_STAMPS[data.type] : null;
	if (!field && !map && !inner) return;
	const now = sessionNow();
	if (field === 'doc') readStamp(data.doc, 'changedAt', now);
	else if (field) readStamp(data, field, now);
	else if (map && data[map] && typeof data[map] === 'object') for (const doc of Object.values(data[map])) readStamp(doc, 'changedAt', now);
	if (inner) inner(data, now);
}
