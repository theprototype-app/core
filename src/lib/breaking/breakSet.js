// Breakable: where the settings are written (one undo step, one `objectparams` message). They are `userData.breakable`
// of a thing that stands on its own (not a part of a group); breakCore.js reads them.

import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../../stores/sceneStore';
import { peers } from '../../stores/appStore';
import { recordEntry } from '../history';
import { canEditObject, warnViewerReadOnly } from '../objectPermissions';
import { breakableOf } from './breakCore.js';
import { whyNot } from './breakPieces.js';

/**
 * Make a thing breakable, change how, or (null) make it solid again.
 * @param {string} uuid @param {any} patch over what it has; null = off
 * @returns {any | null} the settings it has now, or null
 */
export function setBreakable(uuid, patch) {
	const group = /** @type {any} */ (get(objectsGroup));
	const object = group?.getObjectByProperty('uuid', uuid);
	if (!object || object.parent !== group || (patch && whyNot(object))) return null;
	if (!canEditObject(object)) {
		warnViewerReadOnly();
		return null;
	}
	const before = object.userData.breakable ? JSON.parse(JSON.stringify(object.userData.breakable)) : null;
	const next = patch === null ? null : breakableOf({ ...before, ...patch });
	if (JSON.stringify(before) === JSON.stringify(next)) return next;
	if (next) object.userData.breakable = next;
	else delete object.userData.breakable;
	recordEntry({ kind: 'props', uuid, before: { breakable: before }, after: { breakable: next } });
	/** @type {any} */ (get(peers))?.send({ type: 'objectparams', parameter: 'breakable', uuid, breakable: next });
	pokeScene();
	return next;
}
