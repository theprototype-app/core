// A LIST KEPT UNDER ONE KEY, written by every tab of the app. Writing it from one tab's memory drops what another tab
// added since, and after a read that failed it drops everything. So a write is a merge by id in one transaction
// (idb.idbUpdate): what THIS tab added, changed or removed since it last saw the stored list is applied to what is stored
// now, and a tab that wrote tells the others. The Explorer library and the project manifest have their own merges.
// The same for a list kept in localStorage: localList.js. Both use the one rule in mergeStoredList.js.
import { get } from 'svelte/store';
import { idbGet, idbPut, idbUpdate } from './idb';
import { mergeStoredList } from './mergeStoredList.js';

export { mergeStoredList };
/** @typedef {import('./mergeStoredList.js').Row} Row */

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
