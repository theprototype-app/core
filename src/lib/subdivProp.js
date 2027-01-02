// fw-mesh-features stage 1: SUBDIVISION AS AN OBJECT PROPERTY (DESIGN 4.1, AUDIT.md).
//
// `object.userData.subdiv = { levels: 1..3, uv: 'linear' | 'smooth' }` (absent = off). The geometry stays the CAGE
// (with `__topo` / `__edges`); every peer derives the surface locally from cage + property, so the wire carries the
// property only: `objectparams` with `parameter: 'subdiv'` (an older peer falls through its if-chain, ignores it
// and draws the cage). Saved with userData (a plain key, no `__`). Undoable as ONE 'subdiv' history step.
//
// This module is the EAGER half (boot): property, undo, wire, discovery, and the words the property row shows. The
// drawing half is `subdivView.js`, which rides the lazy mesh-operators chunk (meshOps/index.js re-exports it): a
// scene that never subdivides never loads it. Nothing here imports three.js or the kernel.
//
// AI: the cores `setSubdivision` / `applySubdivision` are exported for the agent's edit_shape (fw-mesh-tools); tier Free.

import { softNow } from './softbody/softProps.js'; // cloth and ropes draw a surface of their own too
import { get, writable } from 'svelte/store';
import { objectsGroup, pokeScene } from '../stores/sceneStore';
import { peers, showToast } from '../stores/appStore';
import { recordEntry } from './history';
import { registerHistoryKind } from './historyKinds';
import { safeStorage } from './safeStorage';

export const SUBDIV_MAX_LEVELS = 3;

/** @typedef {{ levels: number, uv: 'linear' | 'smooth' }} Subdiv */

/** the stored shape, or null for off / anything malformed @param {any} v @returns {Subdiv | null} */
export function normalizeSubdiv(v) {
	if (!v || typeof v !== 'object') return null;
	const levels = Math.floor(Number(v.levels));
	if (!(levels >= 1 && levels <= SUBDIV_MAX_LEVELS)) return null;
	return { levels, uv: v.uv === 'smooth' ? 'smooth' : 'linear' };
}

/** @param {any} object @returns {Subdiv | null} */
export function subdivOf(object) {
	return normalizeSubdiv(object?.userData?.subdiv);
}

/** a plain editable mesh (not skinned, instanced, points or lines) @param {any} object */
export function isSubdivisible(object) {
	return !!object?.isMesh && !object.isSkinnedMesh && !object.isInstancedMesh && !!object.geometry?.attributes?.position;
}

/**
 * What each subdivided object shows on THIS device: `shown` < `levels` when the per-device clamp lowered it (never
 * the stored level), with the words the property row prints. Written by subdivView.js.
 * @type {import('svelte/store').Writable<Record<string, { levels: number, shown: number, why: string, quads: number, mods?: { triangles: number, notes: string[] } }>>}
 */
export const subdivDisplay = writable({});

/**
 * Stage 2: the live preview lowered itself because frames were over budget (subdivView's preview governor). The
 * auto-quality notice reads it beside the governor's own toggles: one behaviour, one toast ("Lowered subdivision
 * preview to keep it smooth · Keep full quality"). LOCAL, never saved or sent.
 */
export const subdivLowered = writable({ subdiv: false });

/** Stage 2 (DESIGN 4.2 "a toggle shows cage only"): while editing a subdivided mesh, draw the cage instead of the
 * surface. A LOCAL preference of this device. */
export const subdivCageOnly = writable(safeStorage.getItem('subdivCageOnly') === 'true');
subdivCageOnly.subscribe((on) => {
	try {
		safeStorage.setItem('subdivCageOnly', on ? 'true' : 'false');
	} catch {}
});

/** @type {any} */
let view = null;
/** @type {Promise<any> | null} */
let viewLoad = null;

/** the drawing half (lazy chunk) @returns {Promise<any>} */
export function loadSubdivView() {
	if (view) return Promise.resolve(view);
	viewLoad ??= import('./meshOps/index.js').then(
		(m) => {
			view = m.subdivView;
			view.start({ objectsGroup, subdivOf, modifiersOf, isSubdivisible, subdivDisplay, subdivLowered, subdivCageOnly, setSubdivision, setModifiers, loadFaceEdit: () => import('./faceEdit') });
			return view;
		},
		(err) => {
			viewLoad = null;
			console.warn('[subdiv] could not load the surface view', err);
			throw err;
		}
	);
	return viewLoad;
}

/** the loaded view or null (export / outline readers: no view = nothing subdivided is drawn) */
export function subdivViewNow() {
	return view;
}

/** @param {any} object */
function viewChanged(object) {
	if (subdivOf(object) || modifiersOf(object)) void loadSubdivView().then((v) => v.sync(object));
	else view?.sync(object);
}

/**
 * Set (or clear with null / levels 0) an object's subdivision: applied, drawn, recorded as ONE undo step and sent as
 * ONE message (each unless switched off: undo and the receiver pass record/replicate false).
 * @param {string} uuid @param {{ levels?: number, uv?: string } | null} value
 * @param {{ record?: boolean, replicate?: boolean }} [opts]
 * @returns {boolean} changed
 */
export function setSubdivision(uuid, value, opts = {}) {
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!object || !isSubdivisible(object)) return false;
	const before = subdivOf(object);
	const after = normalizeSubdiv(value);
	if (JSON.stringify(before) === JSON.stringify(after)) return false;
	if (after) object.userData.subdiv = after;
	else delete object.userData.subdiv;
	viewChanged(object);
	if (opts.record !== false) recordEntry({ kind: 'subdiv', uuid, before, after });
	if (opts.replicate !== false) {
		/** @type {any} */
		const peer = get(peers);
		peer?.send({ type: 'objectparams', parameter: 'subdiv', uuid, subdiv: after });
	}
	pokeScene();
	return true;
}

/** Apply (subdivView.applySubdivision: the body rides the lazy view chunk) @param {string} uuid
 * @returns {Promise<{ ok: true, triangles: number } | { ok: false, error: string }>} */
export async function applySubdivision(uuid) {
	return (await loadSubdivView()).applySubdivision(uuid);
}

/** the geometry a FILE EXPORT writes for `object` (subdivView.subdivExportGeometry), or null for "as it is"; null when
 * the view is not loaded (nothing subdivided has been seen) @param {any} object @returns {any} */
export function subdivExportGeometry(object) {
	// a cloth or a rope goes out in the shape it is seen in (softbody/)
	const soft = object.userData?.cloth || object.userData?.rope ? softNow()?.softExportGeometry(object) : null;
	if (soft) return soft;
	return view ? view.subdivExportGeometry(object) : null;
}

/** the export view patches for every subdivided mesh under `roots` (subdivView.subdivExportPatches)
 * @param {any[]} roots @returns {Map<any, { geometry: any, userData: any }>} */
export function subdivExportPatches(roots) {
	const patches = view ? view.subdivExportPatches(roots) : new Map();
	return softNow()?.softExportPatches(roots, patches) ?? patches;
}

/** the words for an operator that works on the cage only (boolean, simplify) @param {any} object @returns {string | null} */
export function subdivRefusal(object) {
	if (modifiersOf(object)) return 'Apply the modifiers first: this object shows a modified surface over its own mesh.';
	return subdivOf(object) ? 'Apply subdivision first: this object shows a subdivided surface over its cage.' : null;
}

// ---- modifier-stack (1.96): Mirror / Bevel / Solidify as a stored stack ------------------------------------------
// `object.userData.modifiers = [{ type, ...params }]` (absent = none), evaluated in order on the cage by
// meshOps/modifiers.js (lazy, with the view); a subdivision, when set, is built over the result. Same contract as
// `subdiv`: the wire carries the stack only (`objectparams`, parameter 'modifiers'; an older peer ignores it and
// draws the cage), saved with userData, ONE 'modifiers' history step per change.
// AI: edit_mesh ops `modifier` / `apply_modifiers` call these cores; tier Free.

export const MODIFIERS_MAX = 8;

/** the stored stack (entries are normalized where they are evaluated), or null for none @param {any} object @returns {any[] | null} */
export function modifiersOf(object) {
	const m = object?.userData?.modifiers;
	return Array.isArray(m) && m.length ? m : null;
}

/**
 * Replace an object's modifier stack (null / [] = none): drawn, ONE undo step, ONE message.
 * @param {string} uuid @param {any[] | null} value @param {{ record?: boolean, replicate?: boolean }} [opts]
 * @returns {boolean} changed
 */
export function setModifiers(uuid, value, opts = {}) {
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!object || !isSubdivisible(object)) return false;
	const before = modifiersOf(object);
	const after = Array.isArray(value) && value.length ? value.slice(0, MODIFIERS_MAX) : null;
	if (JSON.stringify(before) === JSON.stringify(after)) return false;
	if (after) object.userData.modifiers = after;
	else delete object.userData.modifiers;
	viewChanged(object);
	if (opts.record !== false) recordEntry({ kind: 'modifiers', uuid, before, after });
	if (opts.replicate !== false) {
		/** @type {any} */
		const peer = get(peers);
		peer?.send({ type: 'objectparams', parameter: 'modifiers', uuid, modifiers: after });
	}
	pokeScene();
	return true;
}

/** peer receiver (commandsHandler) @param {any} data */
export function receiveModifiers(data) {
	setModifiers(data.uuid, data.modifiers ?? null, { record: false, replicate: false });
}

/** Apply entry `index` of the stack (null = every enabled entry) into the mesh: view.applyModifiers
 * @param {string} uuid @param {number | null} [index]
 * @returns {Promise<{ ok: true, triangles: number } | { ok: false, error: string }>} */
export async function applyModifiers(uuid, index = null) {
	return (await loadSubdivView()).applyModifiers(uuid, index);
}

registerHistoryKind('modifiers', (entry, state) => {
	if (!get(objectsGroup)?.getObjectByProperty('uuid', entry.uuid)) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	setModifiers(entry.uuid, state ?? null, { record: false });
	return true;
});

/** peer receiver (commandsHandler) @param {any} data */
export function receiveSubdiv(data) {
	setSubdivision(data.uuid, data.subdiv ?? null, { record: false, replicate: false });
}

registerHistoryKind('subdiv', (entry, state) => {
	if (!get(objectsGroup)?.getObjectByProperty('uuid', entry.uuid)) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	setSubdivision(entry.uuid, state ?? null, { record: false });
	return true;
});

// ---- discovery: a loaded file, a peer's object, an undone delete, a duplicate -------------------------------------
// The view, once loaded, rescans on its own; before that, an object that ARRIVES with a subdiv loads it.

/** @param {any} node */
function hasSubdivDeep(node) {
	let found = false;
	node?.traverse?.((/** @type {any} */ n) => {
		if (!found && (subdivOf(n) || modifiersOf(n)) && isSubdivisible(n)) found = true;
	});
	return found;
}

/** @type {any} */
let watched = null;
/** @param {any} event */
const onChildAdded = (event) => {
	if (!view && hasSubdivDeep(event.child)) void loadSubdivView().then((v) => v.reconcile());
	else view?.reconcileSoon();
};
if (typeof window !== 'undefined')
	objectsGroup.subscribe((group) => {
		if (watched === group) return;
		watched?.removeEventListener?.('childadded', onChildAdded);
		watched = group;
		group?.addEventListener?.('childadded', onChildAdded);
		if (group && hasSubdivDeep(group)) void loadSubdivView().then((v) => v.reconcile());
	});
