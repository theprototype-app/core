// When a module may change the face of a model for everyone (api.setShapes, api.holdFace with keep).
import { get } from 'svelte/store';
import { objectsGroup, selectedObject, lockedObjects } from '../stores/sceneStore';
import { peers } from '../stores/appStore';
import { canEditObject } from './objectPermissions';
import { officialModuleIds } from './userModules';
import { simulating } from './physics';
import { editingObject } from './meshEdit';
import { faceEditObject } from './faceEditState';

/** why `moduleId` may not write into this object now, '' = it may @param {string} moduleId @param {string} uuid */
export function faceBlocker(moduleId, uuid) {
	if (!get(officialModuleIds).includes(moduleId)) return 'only an official module can change a model';
	/** @type {any} */
	const root = /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid);
	if (!root) return 'that object is not in the scene';
	if (/** @type {any} */ (get(selectedObject))?.uuid !== uuid) return 'select the model first';
	if (!canEditObject(root)) return 'this person can only view the scene';
	if (get(lockedObjects).some((l) => l[1] === uuid && l[0] !== /** @type {any} */ (get(peers))?.peer?.id)) return 'another person is editing that object';
	if (get(simulating)) return 'stop the simulation first';
	/** @type {any[]} */
	const open = [get(editingObject), get(faceEditObject)];
	if (open.some((o) => o && root.getObjectByProperty('uuid', o.uuid))) return 'finish the mesh edit first';
	return '';
}

