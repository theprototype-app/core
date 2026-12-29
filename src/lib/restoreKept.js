// A restore inside a linked session kept the session's models (autosave.js applyRestoreNow). An object has no change
// stamp, so a model the person changed alone (the link was down) cannot be told from one the session changed later:
// where the draft's differs from the one kept, the draft stays findable as the earlier copy and ONE message says the
// shared version was kept. Loaded only when a restore kept a model (through storageUsage.js): none of it is in a page's start.
import { get } from 'svelte/store';
import { objectsGroup } from '../stores/sceneStore';
import { showInfoToast } from '../stores/appStore';
import { animatedImportsSnapshot } from './animatedImports';
import { EARLIER_KEY } from './autosave';
import { idbPut } from './idb';
import { log } from './diagnostics';

/** what a model's draft entry and the model the session holds are compared by */
const SAME = ['name', 'pos', 'rot', 'scale', 'parent', 'bytes', 'animRef'];
const pick = (/** @type {any} */ entry) => JSON.stringify(SAME.map((key) => entry?.[key] ?? null));

/**
 * @param {any} snapshot the draft being restored @param {any[]} entries its models @param {string[]} kept the models
 * the session's copy was kept of @param {boolean} keep may the draft take the earlier copy's place?
 * @returns {Promise<boolean>} the draft is the earlier copy now
 */
export async function noteKeptShared(snapshot, entries, kept, keep) {
	const held = animatedImportsSnapshot(get(objectsGroup));
	const differ = (entries ?? []).filter((e) => kept.includes(e?.uuid) && pick(e) !== pick(held.find((h) => h.uuid === e.uuid)));
	if (!differ.length) return false;
	// The page's first write keeps the copy it replaces as the earlier one, and that copy is this draft: written here as
	// well, for the page that has written already (the session's objects arrived while the question stood) and so
	// keeps nothing more. A first write still to come puts the same draft there again.
	let saved = false;
	if (keep) {
		try {
			await idbPut(EARLIER_KEY, snapshot);
			saved = true;
		} catch (error) {
			log('warn', 'autosave', 'earlier copy not kept', String(error));
		}
	}
	const names = differ.slice(0, 5).map((e) => '"' + String(e.name).slice(0, 80) + '"').join(', ') + (differ.length > 5 ? ' and ' + (differ.length - 5) + ' more' : '');
	showInfoToast('restore-kept-shared', 'The shared version of ' + names + ' was kept.' + (saved ? ' Your own version is saved as the earlier copy.' : ''));
	return saved;
}
