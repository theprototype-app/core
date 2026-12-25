// A READ THAT FAILED IS NOT AN EMPTY LIST. `idbGet(key).catch(() => null)` cannot tell "nothing stored yet" from "the
// storage did not answer", and the next save then writes the rest away. So a list that is read, changed and written back
// is read here: `ok` false = nobody knows what is stored, and NOTHING may be written over it. Try again later, and tell
// the person once (`sayNotRead`).
import { idbGet, idbPut, idbUpdate } from './idb';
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

/**
 * Change one stored record from what is stored NOW, so what another tab wrote since is seen. `list` names the array every
 * such record has: a record too large for one value is stored in parts and has none, and only idbGet / idbPut read those.
 * `fn` may run twice; it returns the record to store, or undefined to leave it.
 * @param {string} key @param {string} list @param {(stored: any) => any} fn
 * @returns {Promise<'ok' | 'unread' | 'unsaved'>} never rejects. 'unread' = nothing was written, 'unsaved' = storage refused
 */
export async function updateIdb(key, list, fn) {
	try {
		await idbUpdate(key, (stored) => {
			if (stored && !Array.isArray(stored[list])) throw new Error('stored in parts');
			return fn(stored ?? undefined);
		});
		return 'ok';
	} catch {}
	const { ok, value } = await readIdb(key);
	if (!ok) return 'unread';
	try {
		const next = fn(value);
		if (next !== undefined) await idbPut(key, next);
		return 'ok';
	} catch (error) {
		console.log('stored write failed', key, error);
		return 'unsaved';
	}
}

/** Plain words after a write the storage refused. @param {string} what e.g. "the copy" @param {string} [then] what happens next */
export function sayNotSaved(what, then = 'Free some space in Settings and try again') {
	showToast('Could not save ' + what + ". The browser's storage may be full. " + then);
}
