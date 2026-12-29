// A restore inside a linked session kept the session's models (autosave.js applyRestoreNow). An object has no change
// stamp, so a model the person changed alone (the link was down) cannot be told from one the session changed later:
// where the draft's differs from the one kept, the draft stays findable as the earlier copy and ONE message says the
// shared version was kept. Loaded only when a restore kept a model (through storageUsage.js): none of it is in a page's start.
import { get } from 'svelte/store';
import { objectsGroup } from '../stores/sceneStore';
import { showInfoToast } from '../stores/appStore';
import { animatedImportPayload, animatedImportsSnapshot, MAX_SAVED_BYTES } from './animatedImports';
import { EARLIER_KEY, earlierSeenTs, keepsEarlier, metaOf } from './autosave';
import { idbGet, idbPut } from './idb';
import { log } from './diagnostics';

/** A model's draft entry or the one the session holds, as one text to compare: the WHOLE entry except what plays now
 * (`anim`), and except the file of a model over the saved size (`big`): a save writes that one as its smaller copy
 * while the session holds the whole file, so its bytes differ on every restore.
 * @param {any} entry @param {boolean} big */
const pick = (entry, big) =>
	JSON.stringify(
		Object.keys(entry ?? {})
			.filter((key) => key !== 'anim' && !(big && key === 'bytes'))
			.sort()
			.map((key) => [key, entry[key]])
	);

/**
 * @param {any} snapshot the draft being restored @param {any[]} entries its models @param {string[]} kept the models
 * the session's copy was kept of
 * @returns {Promise<{ts: number, objects: number, own: boolean} | null>} the draft is the earlier copy now, marked as
 * holding an own version (autosave.js `keepsEarlier` then leaves it there): what the page knows of that copy
 */
export async function noteKeptShared(snapshot, entries, kept) {
	const group = get(objectsGroup);
	const differ = (entries ?? []).filter((e) => {
		if (!kept.includes(e?.uuid)) return false;
		const root = group?.getObjectByProperty('uuid', e.uuid);
		const big = (animatedImportPayload(e.uuid)?.byteLength ?? 0) > MAX_SAVED_BYTES;
		// the one model as a save writes it; a big one without its file, so no smaller copy is started for the look
		const held = root ? animatedImportsSnapshot({ traverse: (/** @type {(o: any) => void} */ fn) => fn(root) }, big ? { refsOnly: true } : {})[0] : null;
		return pick(e, big) !== pick(held, big);
	});
	if (!differ.length) return null;
	// The page's first write keeps the copy it replaces as the earlier one, and that copy is this draft: written here as
	// well, for the page that has written already (the session's objects arrived while the question stood) and so
	// keeps nothing more. Not over an earlier copy that is itself held (a larger one nobody was shown, another own
	// version): then nothing is written and the message does not say saved.
	let own = null;
	try {
		const earlier = metaOf(await idbGet(EARLIER_KEY));
		if (earlier?.ts === Number(snapshot.ts) || !keepsEarlier(earlier, snapshot, Date.now(), earlierSeenTs())) {
			const marked = { ...snapshot, own: true };
			await idbPut(EARLIER_KEY, marked);
			own = /** @type {any} */ (metaOf(marked));
		}
	} catch (error) {
		log('warn', 'autosave', 'earlier copy not kept', String(error));
	}
	const names = differ.slice(0, 5).map((e) => '"' + String(e.name).slice(0, 80) + '"').join(', ') + (differ.length > 5 ? ' and ' + (differ.length - 5) + ' more' : '');
	showInfoToast('restore-kept-shared', 'The shared version of ' + names + ' was kept.' + (own ? ' Your own version is saved as the earlier copy; restore it outside this session to use it.' : ''));
	return own;
}
