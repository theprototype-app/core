import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, lockedObjects } from '../stores/sceneStore';
import { showToast } from '../stores/appStore';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen } from './history';
import {
	readTriangles,
	trisToPositions,
	trisToGroups,
	trisToUVs,
	commitMeshGeoTriple,
	faceEditObject
} from './faceEdit';
import { editingObject } from './meshEdit';
import { readStoredFaces, readStoredEdges } from './meshTopology';
import { deleteObjectsByUuid } from './objectActions';
import { booleanGeometry, openEdgeCount } from './meshBooleanCore';
// re-exported for the e2e debug hook (the suite measures results with the same rule)
export { openEdgeCount } from './meshBooleanCore';
import { canEditObject, warnViewerReadOnly } from './objectPermissions';

// B10 (36-mesh-ops): CSG BOOLEANS — union / subtract / intersect two meshes with
// three-bvh-csg, as a ONE-SHOT: the first object's geometry becomes the result
// and the second (the "cutter") is removed unless kept.
//
// Replication adds NOTHING to the wire. The result is an ordinary geometry
// snapshot on the target — `commitMeshGeoTriple`, the same `meshgeo` message
// (raw Float32 positions + uvs) every mesh edit already sends, so peers apply
// the result instead of re-running the CSG (the library is not guaranteed to be
// bit-identical across machines, and a geometry snapshot is). The cutter goes
// through the normal delete path. Both ride ONE history batch: Ctrl+Z gives
// back the original shape AND the cutter in one step.
//
// three-bvh-csg is LAZY-loaded: it is ~1.4 MB unpacked and only this action
// needs it, so it never touches the editor's first load.
//
// Limits, said in the toasts and the docs: the result wears the TARGET's first
// material slot (the cutter's materials are not merged in); the inputs should
// be CLOSED meshes — the library still answers for open ones, but the result
// then has holes, and the toast reports how many open edges came out.

/** @typedef {import('./meshBooleanCore').BooleanOp} BooleanOp */

/** @type {Promise<any> | null} */
let csgModule = null;
function loadCsg() {
	csgModule ??= import('three-bvh-csg');
	return csgModule;
}

const LABEL = { union: 'Union', subtract: 'Subtract', intersect: 'Intersect' };

/**
 * Boolean two scene meshes: `targetUuid` takes the result, `cutterUuid` is
 * removed (unless `keepCutter`). ONE undo step; replicated as a meshgeo
 * snapshot + a delete. Refuses (with a toast saying why) for non-meshes,
 * locked or read-only objects, an object in a mesh-edit session, an empty
 * result, and a result past the sync size cap.
 * @param {string} targetUuid @param {string} cutterUuid @param {BooleanOp} op
 * @param {{keepCutter?: boolean}} [options]
 * @returns {Promise<boolean>}
 */
export async function booleanObjects(targetUuid, cutterUuid, op, options = {}) {
	const r = await booleanObjectsResult(targetUuid, cutterUuid, op, options);
	if (r.ok) showToast(r.note);
	else if (r.error === VIEWER) warnViewerReadOnly();
	else if (r.error) showToast(r.error);
	return r.ok;
}

const VIEWER = 'You can look but not edit here (a viewer)';

/**
 * 107b-small (S1): booleanObjects with its answer in words instead of a toast (the agent's edit_shape boolean): the
 * same checks, the same commit, the same ONE undo step; inside a batch that is already open (an agent call) it adds
 * to that batch instead of flushing it.
 * @param {string} targetUuid @param {string} cutterUuid @param {BooleanOp} op @param {{keepCutter?: boolean}} [options]
 * @returns {Promise<{ok: true, note: string, triangles: number, openEdges: number, oneSlot: boolean} | {ok: false, error: string}>}
 */
export async function booleanObjectsResult(targetUuid, cutterUuid, op, options = {}) {
	const group = get(objectsGroup);
	const target = group?.getObjectByProperty('uuid', targetUuid);
	const cutter = group?.getObjectByProperty('uuid', cutterUuid);
	if (!target?.geometry?.attributes?.position || !cutter?.geometry?.attributes?.position) {
		return { ok: false, error: 'Boolean needs two MESH objects (ungroup a group first, or Convert to mesh)' };
	}
	if (targetUuid === cutterUuid) return { ok: false, error: 'Boolean needs two different objects' };
	const locks = get(lockedObjects);
	if (locks.some((lock) => lock[1] === targetUuid || lock[1] === cutterUuid)) {
		return { ok: false, error: 'One of those objects is locked by another peer' };
	}
	if (!canEditObject(target) || (!options.keepCutter && !canEditObject(cutter))) {
		return { ok: false, error: VIEWER };
	}
	const editing = [get(faceEditObject), get(editingObject)];
	if (editing.includes(targetUuid) || editing.includes(cutterUuid)) {
		return { ok: false, error: 'Finish the mesh edit first (Done), then run the boolean' };
	}
	let csg;
	try {
		csg = await loadCsg();
	} catch (error) {
		console.log('three-bvh-csg failed to load', error);
		return { ok: false, error: 'The boolean tool could not load — check the connection and try again' };
	}
	target.updateMatrixWorld(true);
	cutter.updateMatrixWorld(true);
	/** @type {THREE.BufferGeometry} */
	let result;
	try {
		result = booleanGeometry(csg, target.geometry, target.matrixWorld, cutter.geometry, cutter.matrixWorld, op);
	} catch (error) {
		console.log('boolean failed', error);
		return { ok: false, error: 'The boolean failed on these shapes — try closed meshes (no holes)' };
	}
	const inputTris = readTriangles(target.geometry);
	const tris = readTriangles(result);
	// DESIGN K-attr (BUG-C9): the result's colours (the target's, carried through the boolean), corner for corner
	const resultColors = result.getAttribute('color')?.array ?? null;
	result.dispose();
	if (!tris.length) {
		return {
			ok: false,
			error: op === 'intersect' ? 'Nothing left: the two objects do not overlap' : 'Nothing left: the second object swallows the first'
		};
	}
	const before = {
		positions: trisToPositions(inputTris),
		groups: trisToGroups(inputTris),
		uvs: trisToUVs(inputTris),
		faces: readStoredFaces(target.geometry),
		edges: readStoredEdges(target.geometry) // K9: the undo brings the marks back
	};
	// one slot: the result wears the target's first material (the documented limit)
	for (const t of tris) t.mi = 0;
	const after = { positions: trisToPositions(tris), groups: null, uvs: trisToUVs(tris), faces: null, edges: null, ...(resultColors ? { colors: Array.from(resultColors) } : {}) };
	const openIn = openEdgeCount(inputTris) + openEdgeCount(readTriangles(cutter.geometry));
	const openOut = openEdgeCount(tris);
	// 107b-small: inside an open batch (an agent call) the call's batch is the one step; beginHistoryBatch would flush it
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	let ok = false;
	// a single-slot result on a multi-slot material would draw nothing past slot 0 — keep slot 0 and say so (the
	// material array itself is left alone)
	const oneSlot = Array.isArray(target.material) && target.material.length > 1;
	// BUG-C12: the target's stored partition describes the OLD triangles; a result with the same triangle count would
	// have it carried onto unrelated ones, so the swap derives faces afresh (`before.faces` keeps the old for undo)
	const staleTopo = target.geometry.userData?.__topo;
	if (staleTopo) delete target.geometry.userData.__topo;
	// K9 / K-S: the edge marks are keyed by the OLD corners: dropped the same way (the undo side keeps them)
	const staleEdges = target.geometry.userData?.__edges;
	if (staleEdges) delete target.geometry.userData.__edges;
	try {
		ok = commitMeshGeoTriple(targetUuid, before, after);
		if (!ok && staleTopo) target.geometry.userData.__topo = staleTopo;
		if (!ok && staleEdges) target.geometry.userData.__edges = staleEdges;
		if (ok && oneSlot) showToast('The result uses the first material slot only');
		if (ok && !options.keepCutter) deleteObjectsByUuid([cutterUuid]);
	} finally {
		if (own) endHistoryBatch(LABEL[op] ?? 'Boolean');
	}
	if (!ok) return { ok: false, error: 'The result is too large to sync' };
	return {
		ok: true,
		note:
			LABEL[op] +
			' done — ' +
			tris.length +
			' triangles' +
			(openOut ? ` (${openOut} open edges${openIn ? ': the inputs were not closed meshes' : ''})` : ''),
		triangles: tris.length,
		openEdges: openOut,
		oneSlot
	};
}
