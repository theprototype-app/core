// WORLD SOUNDS: where the surface tag is written: one undo step and one `objectparams` message a thing. The Inspector and the AI
// (propPaths/areas/surface.js) both come through here.
import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../../stores/sceneStore';
import { peers } from '../../stores/appStore';
import { recordEntry } from '../history';
import { canEditObject, warnViewerReadOnly } from '../objectPermissions';
import { SURFACE_TYPES, tagOf } from './surfaces.js';

/**
 * @param {string} uuid @param {string} type one of SURFACE_TYPES; anything else ('auto', '') takes the tag off
 * @returns {boolean} whether the thing now has what was asked for
 */
export function setSurface(uuid, type) {
	const object = /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid);
	if (!object) return false;
	if (!canEditObject(object)) {
		warnViewerReadOnly();
		return false;
	}
	const before = object.userData.surface ?? null;
	const next = SURFACE_TYPES.includes(type) ? { type } : null;
	if (tagOf(before) === (next?.type ?? '') && !!before === !!next) return true;
	if (next) object.userData.surface = next;
	else delete object.userData.surface;
	recordEntry({ kind: 'props', uuid, before: { surface: before }, after: { surface: next } });
	/** @type {any} */ (get(peers))?.send({ type: 'objectparams', parameter: 'surface', uuid, surface: next });
	pokeScene();
	return true;
}
