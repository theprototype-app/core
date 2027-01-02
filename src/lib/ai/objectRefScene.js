// objectRef.js bound to the live scene (AGEN-05): what the tools call where an object field did not answer.
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore.js';
import { sayTool } from '../agent/toolFamilies.js';
import { findRef, noObject } from './objectRef.js';

/** an object by uuid or exact name, or the one sentence @param {any} ref @returns {{node: any} | {error: string, ambiguous?: number}} */
export const sceneRef = (ref) => findRef(get(objectsGroup), ref, { list: sayTool('list_scene') });

/** the object, or null @param {any} ref */
export function objectByRef(ref) {
	const r = sceneRef(ref);
	return 'node' in r ? r.node : null;
}

/**
 * THE sentence for an object field the tool could not read as an object: nothing has that uuid or name (near names
 * listed), or two objects share the name. @param {any} ref @returns {string}
 */
export function refProblem(ref) {
	const r = sceneRef(ref);
	return 'error' in r ? r.error : noObject(get(objectsGroup), ref, { list: sayTool('list_scene') });
}
