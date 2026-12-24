// WORLD SOUNDS: where the surface tag is written: one undo step and one `objectparams` message a thing. The Inspector and the AI
// (propPaths/areas/surface.js) both come through here.
import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../../stores/sceneStore';
import { peers } from '../../stores/appStore';
import { recordEntry } from '../history';
import { canEditObject, warnViewerReadOnly } from '../objectPermissions';
import { SURFACE_TYPES, ownSoundOf, tagOf } from './surfaces.js';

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
/** @param {string} type @param {any} sound */
const tag = (type, sound) => (type || sound ? { ...(type ? { type } : {}), ...(sound ? { sound } : {}) } : null);
/** @param {any} raw */
const soundIn = (raw) => (ownSoundOf(raw) ? { hash: ownSoundOf(raw), ...(raw.sound.name ? { name: String(raw.sound.name).slice(0, 120) } : {}) } : null);

/**
 * @param {string} uuid @param {string} type one of SURFACE_TYPES; anything else ('auto', '') takes the type off
 * @returns {boolean} whether the thing now has what was asked for
 */
export const setSurface = (uuid, type) => write(uuid, (before) => tag(SURFACE_TYPES.includes(type) ? type : '', soundIn(before)));

/**
 * A sound of its own for steps and hits on this thing. @param {string} uuid @param {{hash: string, name?: string} | null} item a sound of the library, null = the kit again
 * @returns {boolean}
 */
export const setOwnSound = (uuid, item) => write(uuid, (before) => tag(tagOf(before), soundIn({ sound: item })));
