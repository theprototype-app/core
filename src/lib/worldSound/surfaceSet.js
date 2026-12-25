// WORLD SOUNDS: where the surface tag is written: one undo step and one `objectparams` message a thing. The Inspector and the AI
// (propPaths/areas/surface.js) both come through here.
import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../../stores/sceneStore';
import { peers } from '../../stores/appStore';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen, recordEntry } from '../history';
import { canEditObject, warnViewerReadOnly } from '../objectPermissions';
import { cleanTag } from './surfaces.js';

/** @param {string} uuid @param {(before: any) => any} change the next tag from the one there, null = none @returns {boolean} */
function write(uuid, change) {
	const object = /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid);
	if (!object) return false;
	if (!canEditObject(object)) {
		warnViewerReadOnly();
		return false;
	}
	const before = object.userData.surface ?? null;
	const next = change(before);
	if (JSON.stringify(before) === JSON.stringify(next)) return true;
	if (next) object.userData.surface = next;
	else delete object.userData.surface;
	recordEntry({ kind: 'props', uuid, before: { surface: before }, after: { surface: next } });
	/** @type {any} */ (get(peers))?.send({ type: 'objectparams', parameter: 'surface', uuid, surface: next });
	pokeScene();
	return true;
}
/**
 * Change parts of what things sound like: only the parts named; null (or the usual value) takes a part off. Several things are one undo step.
 * @param {string | string[]} uuids @param {{type?: string | null, version?: string | null, steps?: {hash: string, name?: string} | null, hits?: {hash: string, name?: string} | null,
 *   volume?: number | null, pitch?: number | null, soft?: number | null, walks?: boolean | null}} patch
 * @returns {boolean} whether every thing now has what was asked for
 */
export function setSurface(uuids, patch) {
	const list = Array.isArray(uuids) ? uuids : [uuids];
	const all = () => list.map((uuid) => write(uuid, (before) => cleanTag({ ...before, ...patch }))).every(Boolean);
	if (list.length < 2 || historyBatchOpen()) return all();
	beginHistoryBatch();
	try {
		return all();
	} finally {
		endHistoryBatch(`Surface (${list.length})`);
	}
}
