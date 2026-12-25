// A LIST KEPT UNDER ONE KEY, written by every tab of the app. Writing it from one tab's memory drops what another tab
// added since, and after a read that failed it drops everything. So a write is a merge by id in one transaction
// (idb.idbUpdate): what THIS tab added, changed or removed since it last saw the stored list is applied to what is stored
// now, and a tab that wrote tells the others. The Explorer library and the project manifest have their own merges.
import { get } from 'svelte/store';
import { idbGet, idbPut, idbUpdate } from './idb';

/** @typedef {{id: string, [key: string]: any}} Row */

/**
 * `base` = the stored list as this tab last knew it, `mine` = this tab's list now, `disk` = what is stored now. A row
 * this tab did not touch is taken from the disk (changed or gone there: so it is here), a row it did touch wins.
 * "Touched" is by identity: a store update makes a new row object. PURE.
 * @param {Row[]} base @param {Row[]} mine @param {Row[]} disk @returns {Row[]}
 */
export function mergeStoredList(base, mine, disk) {
	const was = new Map(base.map((r) => [r.id, r]));
	const now = new Map(mine.map((r) => [r.id, r]));
	const stored = new Set(disk.map((r) => r.id));
	const out = [];
	for (const row of disk) {
		const here = now.get(row.id);
		if (here) out.push(here === was.get(row.id) ? row : here);
		else if (!was.has(row.id)) out.push(row); // another tab's: only a row this tab had can be removed by it
	}
	for (const row of mine) if (!stored.has(row.id) && row !== was.get(row.id)) out.push(row);
	return out;
}

/**
 * `from(stored)`: rows out of a stored shape whose rows have no `id` of their own.
 * @param {{key: string, store: import('svelte/store').Writable<any[]>, channel: string, from?: (stored: any) => any}} opts
 * @returns {{load: () => Promise<void>, save: () => Promise<void>}} both reject when the storage refuses
 */
export function storedList({ key, store, channel, from = (v) => v }) {
	/** @type {Row[]} */
	let base = [];
	let loaded = false;
	/** @type {Promise<any>} one at a time, so `base` always names the last one */
	let queue = Promise.resolve();
	/** @type {BroadcastChannel | null} */
	let tabs = null;

	const rows = (/** @type {any} */ stored) => {
		const v = from(stored);
		return Array.isArray(v) ? v.filter((r) => r?.id) : [];
	};
	/** take the stored list, keeping what this tab changed since `seen` @param {Row[]} seen @param {Row[]} list */
	const adopt = (seen, list) => {
		const mine = get(store);
		const next = mine === seen ? list : mergeStoredList(seen, mine, list);
		base = list;
		store.set(next);
	};
	const listen = () => {
		if (tabs || typeof BroadcastChannel === 'undefined') return;
		try {
			tabs = new BroadcastChannel(channel);
			tabs.onmessage = () => void run(read).catch(() => {});
		} catch {}
	};
	const run = (/** @type {() => Promise<any>} */ fn) => {
		const job = queue.then(fn);
		queue = job.catch(() => {});
		return job;
	};
	const read = async () => {
		const list = rows(await idbGet(key));
		adopt(base, list);
		loaded = true;
		listen();
	};
	const write = async () => {
		/** @type {Row[]} */
		let seen = [];
		/** @type {Row[]} */
		let merged = [];
		const merge = (/** @type {any} */ stored) => {
			seen = get(store);
			return (merged = mergeStoredList(base, seen, rows(stored)));
		};
		try {
			await idbUpdate(key, (stored) => {
				// a list too large for one value is stored in parts, which only idbGet / idbPut read and write
				if (stored !== undefined && stored !== null && !Array.isArray(stored)) throw new Error('stored in parts');
				return merge(stored);
			});
		} catch {
			// a read that fails here throws: nothing is written over a list nobody could read
			await idbPut(key, merge(await idbGet(key)));
		}
		adopt(seen, merged);
		loaded = true; // the write read the whole stored list
		listen();
		tabs?.postMessage('changed');
	};
	return { load: () => run(async () => void (loaded || (await read()))), save: () => run(write) };
}
