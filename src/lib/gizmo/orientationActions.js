// THE GIZMO ORIENTATION'S ACTIONS: what the Inspector row, the chip on the gizmo and Scene's click path
// call. Everything that needs the scene (look an object up, raycast it, say something) lives here, so
// gizmoOrientation.js stays a leaf that multiTransform can import (this module reaches scenePick, which
// reaches objectActions and multiTransform: never import it from those).
import { get } from 'svelte/store';
import { objectsGroup, selectedObjects } from '../../stores/sceneStore';
import { showToast, showInfoToast, dismissToastById } from '../../stores/appStore';
import { sceneHits } from '../scenePick';
import {
	gizmoOrientation,
	gizmoFacePicking,
	gizmoFrameTurning,
	gizmoFace,
	setGizmoOrientation,
	resetGizmoCustom,
	setGizmoCustomEuler,
	pickGizmoFace
} from './gizmoOrientation.js';

const PICK_TOAST_ID = 'gizmo-face-pick';

/** @param {string} uuid */
const lookup = (uuid) => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid) ?? null;

/** the active object: the one selected last */
function primary() {
	const uuids = get(selectedObjects);
	return uuids.length ? lookup(uuids[uuids.length - 1]) : null;
}

/**
 * Choose World / Local / Face / Custom. Face with nothing picked yet also arms the pick (the frame has to
 * come from somewhere), and any other choice ends a pick that was armed.
 * @param {'world'|'local'|'face'|'custom'} mode
 */
export function chooseOrientation(mode) {
	if (get(gizmoFacePicking)) cancelGizmoFacePick();
	setGizmoOrientation(mode, lookup, primary());
	// Face with nothing picked yet is the world axes until a face is clicked: arm the pick at once
	if (mode === 'face' && !get(gizmoFace)) startGizmoFacePick();
}

/** Arm the face pick: the next click on any object's face gives the gizmo that face's frame. */
export function startGizmoFacePick() {
	startGizmoOrientation(); // Escape leaves it: wired by the first arm (this module loads lazily, boot-diet-190)
	if (get(gizmoFrameTurning)) gizmoFrameTurning.set(false);
	gizmoFacePicking.set(true);
	// sticky while the mode is armed (the snap-origin pick's rule); its own close leaves the mode too
	showInfoToast(PICK_TOAST_ID, 'Click a face on any object: the gizmo takes its frame', [], () => gizmoFacePicking.set(false));
	return true;
}

/** Leave the pick without picking. */
export function cancelGizmoFacePick() {
	dismissToastById(PICK_TOAST_ID);
	if (!get(gizmoFacePicking)) return false;
	gizmoFacePicking.set(false);
	return true;
}

/**
 * Scene's one-click intercept while the pick is armed: the nearest face under the ray, on ANY object.
 * A miss ends the pick (the measure / snap-origin idiom) and says so.
 * @param {any} raycaster already aimed
 * @returns {boolean} whether a face was taken
 */
export function gizmoFaceClick(raycaster) {
	gizmoFacePicking.set(false);
	dismissToastById(PICK_TOAST_ID);
	const hit = sceneHits(raycaster).find((/** @type {any} */ h) => h.face && h.object?.isMesh && h.object.geometry?.attributes?.position);
	if (!hit) {
		showToast('Gizmo orientation: the click landed on no face (pick cancelled)');
		return false;
	}
	// name it by the scene object it belongs to (a mesh inside an imported model has no useful name)
	/** @type {any} */
	const group = get(objectsGroup);
	let top = hit.object;
	while (top.parent && top.parent !== group) top = top.parent;
	const ok = pickGizmoFace(hit, top?.name || hit.object.name || 'object');
	if (ok) showToast('Gizmo orientation: Face (' + (top?.name || 'object') + ')');
	return ok;
}

/** Custom: switch "a drag turns the gizmo only" on or off (it also chooses Custom). */
export function toggleFrameTurning() {
	if (get(gizmoFrameTurning)) {
		gizmoFrameTurning.set(false);
		return false;
	}
	if (!get(selectedObjects).length) {
		showToast('Select an object first: the gizmo you turn sits on it');
		return false;
	}
	if (get(gizmoFacePicking)) cancelGizmoFacePick();
	if (get(gizmoOrientation) !== 'custom') setGizmoOrientation('custom', lookup, primary());
	startGizmoOrientation(); // Escape leaves it (see startGizmoFacePick)
	gizmoFrameTurning.set(true);
	return true;
}

/** Custom back onto the world axes. */
export function resetCustomFrame() {
	resetGizmoCustom();
}

/** Custom from the Inspector's three angle fields (radians) @param {number[]} euler */
export function setCustomEuler(euler) {
	setGizmoCustomEuler(euler);
}

/** Escape while a pick or the turn mode is armed: leave it. @param {KeyboardEvent} event @returns {boolean} */
export function orientationEscape(event) {
	if (event.key !== 'Escape') return false;
	if (get(gizmoFacePicking)) {
		cancelGizmoFacePick();
		showToast('Face pick cancelled');
		return true;
	}
	if (get(gizmoFrameTurning)) {
		gizmoFrameTurning.set(false);
		return true;
	}
	return false;
}

let started = false;
/** Wire Escape (a direct CAPTURE listener: panel chrome swallows delegated keys). Once. */
export function startGizmoOrientation() {
	if (started || typeof window === 'undefined') return;
	started = true;
	window.addEventListener(
		'keydown',
		(event) => {
			if (!orientationEscape(event)) return;
			event.preventDefault();
			event.stopPropagation();
		},
		true
	);
	// a selection that empties ends the turn-only mode (there is no gizmo left to turn)
	selectedObjects.subscribe((uuids) => {
		if (!uuids?.length && get(gizmoFrameTurning)) gizmoFrameTurning.set(false);
	});
}
