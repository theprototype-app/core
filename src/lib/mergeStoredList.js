// THE ONE RULE for a list that every tab of the app writes: a merge by id. Pure, imports nothing.
// Used by storedList.js (IndexedDB) and localList.js (localStorage).

/** @typedef {{id: string, [key: string]: any}} Row */
/** when each id was removed (a time), or put back on purpose (minus a time); the later one counts
 * @typedef {Record<string, number>} Gone */

/**
 * `base` = the stored list as this tab last knew it, `mine` = this tab's list now, `disk` = what is stored now. A row
 * this tab did not touch is taken from the disk (changed or gone there: so it is here), a row it did touch wins.
 * "Touched" is by identity: a store update makes a new row object. PURE.
 *
 * `join(mine, disk)` decides a row both sides hold, touched or not: for facts that only go one way (done stays
 * done). It must give the same answer whichever side is asked, and give back `disk` itself when that says it all.
 * `gone`: ids removed for good; no side brings one back.
 * @param {Row[]} base @param {Row[]} mine @param {Row[]} disk
 * @param {{join?: (mine: any, disk: any) => any, gone?: Gone}} [opt] @returns {Row[]}
 */
export function mergeStoredList(base, mine, disk, { join, gone = {} } = {}) {
	const was = new Map(base.map((r) => [r.id, r]));
	const now = new Map(mine.map((r) => [r.id, r]));
	const stored = new Set(disk.map((r) => r.id));
	const out = [];
	for (const row of disk) {
		const here = now.get(row.id);
		if (here) out.push(join ? join(here, row) : here === was.get(row.id) ? row : here);
		else if (!was.has(row.id)) out.push(row); // another tab's: only a row this tab had can be removed by it
	}
	for (const row of mine) if (!stored.has(row.id) && row !== was.get(row.id)) out.push(row);
	return out.filter((r) => !(gone[r.id] > 0));
}

/** both tabs' removals, the later word for each id; removals older than `keepMs` are dropped
 * @param {Gone} a @param {Gone} b @param {number} keepMs @param {number} [now] @returns {Gone} */
export function mergeGone(a, b, keepMs, now = Date.now()) {
	/** @type {Gone} */
	const out = {};
	for (const from of [a, b])
		for (const [id, at] of Object.entries(from))
			if (Number.isFinite(at) && now - Math.abs(at) < keepMs && !(Math.abs(out[id] ?? 0) > Math.abs(at) || (out[id] > 0 && out[id] === -at))) out[id] = at;
	return out;
}
