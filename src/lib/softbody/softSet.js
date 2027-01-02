// Cloth and ropes: where the settings are written (one undo step, one `objectparams` message). They are
// `userData.cloth` / `userData.rope` of a mesh; clothCore.js and ropeCore.js read them.

import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../../stores/sceneStore';
import { peers } from '../../stores/appStore';
import { recordEntry } from '../history';
import { canEditObject, warnViewerReadOnly } from '../objectPermissions';
import { clothOf } from './clothCore.js';
import { ropeOf } from './ropeCore.js';

/**
 * Make a mesh cloth or a rope, change its settings, or (null) make it a plain mesh again.
 * @param {string} uuid @param {'cloth' | 'rope'} kind @param {any} patch over what it has; null = off
 * @returns {Promise<any | null>} the settings it has now, or null
 */
export async function setSoft(uuid, kind, patch) {
	const object = /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid);
	if (!object?.isMesh || object.isSkinnedMesh) return null;
	if (!canEditObject(object)) {
		warnViewerReadOnly();
		return null;
	}
	const had = object.userData[kind];
	const before = had ? JSON.parse(JSON.stringify(had)) : null;
	const next = patch === null ? null : (kind === 'cloth' ? clothOf : ropeOf)({ ...before, ...patch });
	if (JSON.stringify(before) === JSON.stringify(next)) return next;
	if (next) object.userData[kind] = next;
	else delete object.userData[kind];
	recordEntry({ kind: 'props', uuid, before: { [kind]: before }, after: { [kind]: next } });
	/** @type {any} */ (get(peers))?.send({ type: 'objectparams', parameter: kind, uuid, [kind]: next });
	pokeScene();
	return next;
}
