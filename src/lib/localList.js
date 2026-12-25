// A LIST KEPT UNDER ONE localStorage KEY, written by every tab of the app (the IndexedDB one is storedList.js; the
// merge rule is the same, mergeStoredList.js). Use it as the svelte store of that list:
//
//   export const customThemes = localList({ key: 'customThemes' });      // rows with an `id`
//   customThemes.update((l) => [...l, theme]);                           // merged into what is stored now, written
//
// - Every set / update reads the stored list first and merges: another tab's rows stay, its removals stay removed.
// - A row this set left out is a REMOVAL: its id is kept under `<key>:gone` for `keepGoneMs`, so a tab with an older
//   list cannot bring it back. Putting the same id in again on purpose (Undo) works.
// - The order is the stored one, new rows last: a set that only reorders changes nothing (keep a number in the row).
// - A read that failed: the list stays in memory and nothing is written, until a read works again (tried again by itself).
// - Another tab's change arrives by the storage event; `sync()` looks right now, before a decision that must not
//   use an old list. `onRemote` runs after another tab changed this list.
// - `join(mine, disk)`: see mergeStoredList. With it, a change whose write failed (full storage) is also sent to the
//   open tabs directly. `clean(list)` drops rows nobody needs (too old, not readable); that is no removal.
// `from(stored)`: rows out of an older stored shape. Read only: the list is stored as rows with the next change.
// Add both keys to NEVER_EXPORT / the settings tables where the list's own key is named.
import { writable } from 'svelte/store';
import { safeStorage, readStored, storageIsolated } from './safeStorage.js';
import { mergeStoredList, mergeGone } from './mergeStoredList.js';

/** @typedef {import('./mergeStoredList.js').Row} Row */
/** @typedef {import('./mergeStoredList.js').Gone} Gone */

const DAY_MS = 24 * 60 * 60_000;
const RETRY_MS = 2000;
const RETRY_MAX_MS = 60_000;

/** @param {string | null} text @returns {any} */
const parse = (text) => {
	try {
		return JSON.parse(text ?? 'null');
	} catch {
		return null;
	}
};

/**
 * @template {{id: string}} T
 * @param {{key: string, join?: (mine: T, disk: T) => T, clean?: (list: T[]) => T[], keepGoneMs?: number, onRemote?: () => void, from?: (stored: any) => any}} opts
 * @returns {import('svelte/store').Writable<T[]> & {sync: () => void}}
 */
export function localList({ key, join, clean = (l) => l, keepGoneMs = 30 * DAY_MS, onRemote, from = (v) => v }) {
	const goneKey = key + ':gone';
	/** the stored list as this tab last read or wrote it @type {T[]} */
	let base = [];
	/** @type {T[]} */
	let mine = [];
	/** @type {Gone} */
	let gone = {};
	/** the stored texts `base` came from; null = not read yet @type {[string | null, string | null] | null} */
	let seen = null;
	/** this tab holds something storage does not have */
	let unsaved = false;
	/** @type {ReturnType<typeof setTimeout> | null} */
	let retry = null;
	let retryMs = RETRY_MS;
	/** @type {BroadcastChannel | null} */
	let tabs = null;

	const rows = (/** @type {any} */ v) => /** @type {T[]} */ (Array.isArray(v) ? v.filter((r) => typeof r?.id === 'string' && r.id) : []);
	const goneOf = (/** @type {any} */ v) => /** @type {Gone} */ (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
	const merge = (/** @type {T[]} */ from, /** @type {T[]} */ disk) => clean(/** @type {T[]} */ (mergeStoredList(from, mine, disk, { join: /** @type {any} */ (join), gone })));

	/** read, merge, and write when this tab knows more than storage. @returns {boolean} was storage read? */
	function settle() {
		const list = readStored(key);
		const removed = readStored(goneKey);
		if (!list.ok || !removed.ok) {
			later();
			return false;
		}
		if (seen && !unsaved && seen[0] === list.value && seen[1] === removed.value) return true;
		const disk = rows(from(parse(list.value)));
		const diskGone = goneOf(parse(removed.value));
		gone = mergeGone(gone, diskGone, keepGoneMs);
		mine = merge(base, disk);
		base = disk;
		seen = [list.value, removed.value];
		const goneNews = Object.keys(gone).some((id) => gone[id] !== diskGone[id]);
		const listNews = mine.length !== disk.length || mine.some((r, i) => r !== disk[i]);
		unsaved = false;
		if (goneNews || listNews) write(goneNews, listNews);
		return true;
	}

	/** @param {boolean} goneNews @param {boolean} listNews */
	function write(goneNews, listNews) {
		const text = JSON.stringify(mine);
		const goneText = JSON.stringify(gone);
		const okGone = !goneNews || safeStorage.setItem(goneKey, goneText);
		const okList = !listNews || safeStorage.setItem(key, text);
		if (okGone && okList) {
			base = mine;
			seen = [listNews ? text : (seen?.[0] ?? null), goneNews ? goneText : (seen?.[1] ?? null)];
			retryMs = RETRY_MS;
			return;
		}
		later();
		if (join) tabs?.postMessage({ list: mine, gone });
	}

	/** storage refused: look again later (any change or sync looks sooner) */
	function later() {
		unsaved = true;
		if (retry) return;
		retry = setTimeout(() => {
			retry = null;
			hear();
		}, retryMs);
		/** @type {any} */ (retry).unref?.();
		retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
	}

	const same = (/** @type {T[]} */ a, /** @type {T[]} */ b) => a === b || JSON.stringify(a) === JSON.stringify(b);
	/** take in what other tabs did */
	function hear() {
		const before = mine;
		settle();
		if (same(before, mine)) return;
		inner.set(mine);
		onRemote?.();
	}

	settle();
	const inner = writable(mine);

	/** @param {T[]} next */
	function set(next) {
		const now = Date.now();
		const kept = new Set(next.map((r) => r.id));
		const had = new Set(mine.map((r) => r.id));
		for (const id of had) if (!kept.has(id)) gone[id] = now;
		for (const id of kept) if (!had.has(id) && gone[id] > 0) gone[id] = -Math.max(now, gone[id] + 1);
		mine = next;
		unsaved = true;
		if (!settle()) mine = clean(mine);
		inner.set(mine);
	}

	if (!storageIsolated && typeof window !== 'undefined') {
		window.addEventListener('storage', (e) => {
			if (e.key === key || e.key === goneKey || e.key === null) hear();
		});
		if (join && typeof BroadcastChannel !== 'undefined')
			try {
				tabs = new BroadcastChannel('tp-list:' + key);
				/** @type {any} */ (tabs).unref?.();
				tabs.onmessage = (e) => {
					// what the other tab could not write: joined with this list, never taken over it
					const before = mine;
					gone = mergeGone(gone, goneOf(e.data?.gone), keepGoneMs);
					const theirs = rows(e.data?.list);
					const ids = new Set(theirs.map((r) => r.id));
					mine = merge(mine, [...theirs, ...mine.filter((r) => !ids.has(r.id))]);
					if (same(before, mine)) return;
					unsaved = true;
					settle();
					inner.set(mine);
					onRemote?.();
				};
			} catch {
				/* no channel here: the storage event still tells the tabs */
			}
	}

	return { subscribe: inner.subscribe, set, update: (fn) => (hear(), set(fn(mine))), sync: hear };
}
