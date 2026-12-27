// "My files in a scene:" (this device's own setting). The open scene's files travel to the people in the
// session because the scene uses them. An Editor can make the scene use any file whose content hash they can
// name, so under
//   'any'  (the DEFAULT and the behaviour before) a file of ours the scene names is answered, whoever wrote
//          the reference;
//   'mine' (Only ones I added or shared) a file counts as the scene's only when this device vouches for it:
//          it was in the scene before the guests came, we shared it, or the person said Send when asked.
// Meant for hosting people you do not know (a class, a public session). Never set by a peer or by the AI.
import { writable, derived, get } from 'svelte/store';
import { safeStorage, onOtherTab } from './safeStorage';

/** @typedef {'any' | 'mine'} SceneRefs */
export const SCENE_REFS_KEY = 'session:sceneRefs';

/** @param {any} v @returns {SceneRefs} */
export const normalizeSceneRefs = (v) => (v === 'mine' ? 'mine' : 'any');

/** @returns {SceneRefs} */
function saved() {
	try {
		return normalizeSceneRefs(safeStorage.getItem(SCENE_REFS_KEY));
	} catch {
		return 'any';
	}
}

/** @type {import('svelte/store').Writable<SceneRefs>} */
export const sceneRefs = writable(typeof localStorage !== 'undefined' ? saved() : 'any');

/** The strict rule's code is loaded ahead (when the setting is on), so the first guest's arrival is read
 * from the scene at once and not behind a download. */
function loadAhead() {
	if (typeof window === 'undefined') return;
	void import('./sessionVolumes').catch(() => {});
	void import('./sessions').catch(() => {});
}
if (typeof localStorage !== 'undefined' && saved() === 'mine') setTimeout(loadAhead, 0);

/** @param {any} v */
export function setSceneRefs(v) {
	const next = normalizeSceneRefs(v);
	sceneRefs.set(next);
	if (next === 'mine') loadAhead();
	try {
		if (next === 'mine') safeStorage.setItem(SCENE_REFS_KEY, next);
		else safeStorage.removeItem(SCENE_REFS_KEY);
	} catch {}
}

onOtherTab([SCENE_REFS_KEY], () => {
	sceneRefs.set(saved());
	if (saved() === 'mine') loadAhead();
});

/** does a file of ours count as the scene's only when we vouch for it? */
export const sceneRefsStrict = () => get(sceneRefs) === 'mine';

/** What the Editor role covers for files, said where the role is given. @param {SceneRefs} v */
export const editorFilesText = (v) =>
	v === 'mine' ? 'Editors can use the files you added or shared. You are asked about any other.' : 'Editors can use any file the scene can reference.';

export const editorFilesNote = derived(sceneRefs, editorFilesText);

/** The files the scene file read last brought its own bytes for (their real content hashes): the writer of that
 * file held them, so naming them tells nobody anything about this device's files. @type {Set<string>} */
let fileCarried = new Set();
/** @param {Set<string>} hashes the reader's own set, filled while it reads */
export function noteFileCarried(hashes) {
	fileCarried = hashes;
}
export const carriedByFile = () => fileCarried;

/** the files each scene file opened from disk brought the bytes for, by its mark (`currentLevel.fromFile`)
 * @type {Map<number, Set<string>>} */
const openedFiles = new Map();
let openedSeq = 0;
/** A scene file opened from disk: its mark, holding the set its reader just filled. @returns {number} */
export function noteOpenedFile() {
	openedSeq += 1;
	openedFiles.set(openedSeq, fileCarried);
	if (openedFiles.size > 8) openedFiles.delete(/** @type {number} */ (openedFiles.keys().next().value));
	return openedSeq;
}
/** the files the scene file with this mark brought the bytes for (null: not a file opened from disk) @param {any} mark */
export const openedFileCarried = (mark) => (typeof mark === 'number' ? (openedFiles.get(mark) ?? null) : null);
