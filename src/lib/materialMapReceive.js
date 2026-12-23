// The receive side of the texture maps (materialMaps.js is the edit side). Every page boots this file; the edit side
// comes with the editor's panels, so nothing here may import it.
import { get } from 'svelte/store';
import { objectsGroup } from '../stores/sceneStore';
import { materialAt } from './materialsHandler';
import { isMapSlotKey, isMapSlotImage } from './materialParamRules.js';
import { applyMapSlotTo, applyTexTransform, applyNormalStrength, applyRelief } from './materialMapTextures.js';

/** @param {string} uuid */
export function objectOf(uuid) {
	/** @type {any} */
	const group = get(objectsGroup);
	return group?.getObjectByProperty?.('uuid', uuid) ?? null;
}

/** @param {any} data an objectparams message that wireValidate has passed */
export function receiveMapSlot(data) {
	const object = objectOf(data.uuid);
	if (!object || !isMapSlotKey(data.key) || !isMapSlotImage(data.map)) return;
	applyMapSlotTo(materialAt(object, data.slot ?? 0), data.key, data.map, object);
}

/** @param {any} data */
export function receiveTexTransform(data) {
	applyTexTransform(materialAt(objectOf(data.uuid), data.slot ?? 0), data.transform);
}

/** @param {any} data */
export function receiveRelief(data) {
	applyRelief(materialAt(objectOf(data.uuid), data.slot ?? 0), data.relief);
}

/** @param {any} data */
export function receiveNormalStrength(data) {
	const object = objectOf(data.uuid);
	applyNormalStrength(materialAt(object, data.slot ?? 0), object, Number(data.value));
}
