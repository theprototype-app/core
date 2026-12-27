// Where a thing's "Visitors can click this" is written (playVisitors.js says what it holds): one undo step and one
// `objectparams` message a thing. The game's own rule is part of the play block: setScenePhysics({play: {visitors}}).
import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../stores/sceneStore';
import { peers } from '../stores/appStore';
import { recordEntry } from './history';
import { canEditObject, warnViewerReadOnly } from './objectPermissions';
import { cleanVisitorClick, storedVisitorBlock, unreadableVisitorClick, VISITOR_RULE_V } from './playVisitors.js';

/**
 * Mark a thing, change its own values, or take the mark off.
 * @param {string} uuid
 * @param {{reach?: number | null, wait?: number | null, count?: string, once?: boolean} | null} patch over what it has
 *   (null in it = as the game says); null = no mark
 * A mark this version cannot read is not written over (its own limits would be lost): take it off first.
 * @returns {boolean} whether the thing now has what was asked for
 */
export function setVisitorClick(uuid, patch) {
	const object = /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid);
	if (!object) return false;
	if (!canEditObject(object)) {
		warnViewerReadOnly();
		return false;
	}
	const before = storedVisitorBlock(object.userData.visitorClick);
	if (patch && unreadableVisitorClick(before)) return false;
	const asked = Object.entries({ ...cleanVisitorClick(before), ...patch, v: VISITOR_RULE_V }).filter(([, value]) => value != null);
	const next = patch === null ? null : cleanVisitorClick(Object.fromEntries(asked));
	if (patch && !next) return false; // a value out of its range
	if (JSON.stringify(before) === JSON.stringify(next)) return true;
	if (next) object.userData.visitorClick = next;
	else delete object.userData.visitorClick;
	recordEntry({ kind: 'props', uuid, before: { visitorClick: before }, after: { visitorClick: next } });
	/** @type {any} */ (get(peers))?.send({ type: 'objectparams', parameter: 'visitorClick', uuid, visitorClick: next });
	pokeScene();
	return true;
}
