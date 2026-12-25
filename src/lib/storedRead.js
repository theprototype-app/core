// A READ THAT FAILED IS NOT AN EMPTY LIST. `idbGet(key).catch(() => null)` cannot tell "nothing stored yet" from "the
// storage did not answer", and the next save then writes the rest away. So a list that is read, changed and written back
// is read here: `ok` false = nobody knows what is stored, and NOTHING may be written over it. Try again later, and tell
// the person once (`sayNotRead`).
import { idbGet } from './idb';
import { showToast } from '../stores/appStore';

/** @typedef {{ok: true, value: any} | {ok: false, value: undefined}} StoredRead `value` undefined with `ok` = nothing stored */

/** @param {string} key @returns {Promise<StoredRead>} never rejects */
export async function readIdb(key) {
	try {
		return { ok: true, value: (await idbGet(key)) ?? undefined };
	} catch (error) {
		console.log('stored read failed', key, error);
		return { ok: false, value: undefined };
	}
}

/** Plain words after a failed read. The same line is never stacked (showToast). @param {string} what e.g. "your prefab folders" */
export function sayNotRead(what) {
	showToast('Could not read ' + what + '; nothing was changed. Try again in a moment');
}
