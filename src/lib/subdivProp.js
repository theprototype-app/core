// fw-mesh-features stage 1: SUBDIVISION AS AN OBJECT PROPERTY (DESIGN 4.1, AUDIT.md).
//
// `object.userData.subdiv = { levels: 1..3, uv: 'linear' | 'smooth' }` (absent = off). The geometry stays the CAGE
// (with `__topo` / `__edges`); every peer derives the surface locally from cage + property, so the wire carries the
// property only: `objectParameters` with `parameter: 'subdiv'` (an older peer falls through its if-chain, ignores it
// and draws the cage). Saved with userData (a plain key, no `__`). Undoable as ONE 'subdiv' history step.
//
// This module is the EAGER half (boot): property, undo, wire, discovery, and the words the property row shows. The
// drawing half is `subdivView.js`, which rides the lazy mesh-operators chunk (meshOps/index.js re-exports it): a
// scene that never subdivides never loads it. Nothing here imports three.js or the kernel.
//
// AI: the cores `setSubdivision` / `applySubdivision` are exported for the agent's edit_shape (fw-mesh-tools); tier Free.

import { get, writable } from 'svelte/store';
import { objectsGroup, pokeScene } from '../stores/sceneStore';
import { peers, showToast } from '../stores/appStore';
import { registerHistoryKind, recordEntry, beginHistoryBatch, endHistoryBatch, historyBatchOpen } from './history';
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
 * @type {import('svelte/store').Writable<Record<string, { levels: number, shown: number, why: string, quads: number }>>}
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
			view.start({ objectsGroup, subdivOf, isSubdivisible, subdivDisplay, subdivLowered, subdivCageOnly });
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
	if (subdivOf(object)) void loadSubdivView().then((v) => v.sync(object));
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
		peer?.send({ type: 'objectParameters', parameter: 'subdiv', uuid, subdiv: after });
	}
	pokeScene();
	return true;
}

/**
 * Apply: today's destructive Catmull-Clark (subdivide_smooth, the kernel's one implementation) at the stored level,
 * then the property off: ONE undo step (a batch unless the caller already holds one).
 * @param {string} uuid
 * @returns {Promise<{ ok: true, triangles: number } | { ok: false, error: string }>}
 */
export async function applySubdivision(uuid) {
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	const sd = subdivOf(object);
	if (!object || !sd) return { ok: false, error: 'this object has no subdivision to apply' };
	const fe = await import('./faceEdit');
	const geo = object.geometry;
	const triCount = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
	const all = Array.from({ length: triCount }, (_, i) => i);
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	try {
		const r = fe.faceOpOnObject(uuid, 'subdivide_smooth', all, { levels: sd.levels });
		if (!r.ok) return r;
		setSubdivision(uuid, null);
		return { ok: true, triangles: r.triangles };
	} finally {
		if (own) endHistoryBatch('Apply subdivision');
	}
}

/**
 * The geometry a FILE EXPORT (GLTF, STL, OBJ, 3MF, USDZ) writes for `object`: the subdivided surface at the STORED
 * level (never this device's clamp), or null for "write the object as it is". A scene SAVE (.tp / .tpscene) keeps the
 * cage + property instead: only exports for other tools bake. Null when the view is not loaded (nothing subdivided
 * has been seen) or the build fails (the cage is written, as it is drawn).
 * @param {any} object @returns {any}
 */
export function subdivExportGeometry(object) {
	const sd = subdivOf(object);
	if (!sd || !view || !isSubdivisible(object)) return null;
	const shown = get(subdivDisplay)[object.uuid]?.shown;
	if (shown === sd.levels) {
		const g = view.surfaceGeometry(object);
		if (g) return g;
	}
	try {
		return view.buildSurfaceGeometry(object.geometry, sd.levels, sd.uv, Array.isArray(object.material)).geometry;
	} catch (err) {
		console.warn('[subdiv] export: the surface could not be built; the cage is written', err);
		return null;
	}
}

/** the export view patches (exportView.js) for every subdivided mesh under `roots`: the surface, userData without
 * `subdiv` (a file read back is a plain mesh) @param {any[]} roots @returns {Map<any, { geometry: any, userData: any }>} */
export function subdivExportPatches(roots) {
	/** @type {Map<any, { geometry: any, userData: any }>} */
	const patch = new Map();
	if (!view) return patch;
	for (const root of roots)
		root?.traverse?.((/** @type {any} */ n) => {
			const g = subdivExportGeometry(n);
			if (!g) return;
			const { subdiv: _drop, ...userData } = n.userData;
			patch.set(n, { geometry: g, userData });
		});
	return patch;
}

/** the words for an operator that works on the cage only (boolean, simplify) @param {any} object @returns {string | null} */
export function subdivRefusal(object) {
	return subdivOf(object) ? 'Apply subdivision first: this object shows a subdivided surface over its cage.' : null;
}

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
		if (!found && subdivOf(n) && isSubdivisible(n)) found = true;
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
