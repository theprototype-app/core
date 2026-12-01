import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../stores/sceneStore';
import { peers } from '../stores/appStore';
import { recordEntry, registerHistoryKind, registerHistoryMerge, sameJson } from './history';
import { GEOMETRY_PARAMS, geometrySpec, boundGeometryParams } from './geometryParams';
import { loadRoundedBox } from './roundedBoxGate.js';
import { healSlotGroups } from './slotGroups.js';

// Live geometry parameter editing (phase 78). Params live in
// object.userData.geometryParams = { gtype, params } — userData survives the
// GLTF sync round-trip (extras), so peers and late joiners keep an editable
// Geometry section. Edits rebuild locally, replicate via a `geometry` message
// (registry is code-identical on every peer) and record one undo entry.

/** Build a fresh geometry from registry params @param {string} gtype @param {any} params */
export function buildGeometry(gtype, params) {
	const spec = geometrySpec(gtype);
	if (!spec) return null;
	// 21-C1: a spec may BUILD itself. Without this, buildGeometry can only make a
	// geometry three has a constructor for, so a custom one (Terrain) could not be
	// parametric at all — its params had nothing to rebuild them with.
	if (spec.build) {
		try {
			return spec.build(params);
		} catch (error) {
			console.log('buildGeometry (custom) failed', gtype, error);
			return null;
		}
	}
	const args = spec.order.map((key) =>
		key === 'points' || key === 'path' ? undefined : params[key]
	);
	try {
		return new (/** @type {any} */ (THREE))[gtype + 'Geometry'](...args);
	} catch (error) {
		console.log('buildGeometry failed', gtype, error);
		return null;
	}
}

/** Defaults-plus-measurements for an UNSTAMPED terrain. A flat terrain grid is
 * indexed with (segments + 1)² vertices and spans `size` in X and Z, so both are
 * readable off the mesh; anything that does not match that shape (a sculpted or
 * re-imported mesh) keeps the registry defaults, and its rows are locked by the
 * meshgeo stamp anyway. @param {any} object */
function terrainParamsOf(object) {
	const spec = geometrySpec('Terrain');
	/** @type {any} */
	const params = {};
	for (const p of spec?.params ?? []) params[p.key] = p.def;
	const position = object?.geometry?.attributes?.position;
	if (position && object.geometry.index) {
		const side = Math.round(Math.sqrt(position.count)) - 1;
		if (side >= 2 && side <= 48 && (side + 1) * (side + 1) === position.count) {
			params.segments = side;
			object.geometry.computeBoundingBox();
			const box = object.geometry.boundingBox;
			const width = box ? box.max.x - box.min.x : 0;
			if (width > 0) params.size = width;
		}
	}
	return { gtype: 'Terrain', params };
}

/** 37 R3: a spec with a `clean` hook stores only what its builder reads (clamped, known keys)
 * @param {string} gtype @param {any} params */
export function cleanFor(gtype, params) {
	const clean = geometrySpec(gtype)?.clean;
	return clean ? clean(params) : boundGeometryParams(gtype, params);
}

/** Current editable params for a mesh (userData first, live geometry second)
 * @param {any} object */
export function geometryParamsOf(object) {
	if (object?.userData?.geometryParams?.gtype) return object.userData.geometryParams;
	// 21-C1: userData.terrain is a creation-time marker (the userData.colliderHint
	// precedent), and it must be read BEFORE the geometry.type fallback below —
	// otherwise a terrain resolves to whatever three type its baked geometry
	// reports and the Inspector offers the wrong primitive's rows. Params are
	// derived from the mesh so a terrain built before this existed (or by an older
	// peer, which stamped nothing) resolves to what it IS rather than to defaults.
	if (object?.userData?.terrain) return terrainParamsOf(object);
	const gtype = object?.geometry?.type?.replace('Geometry', '');
	const spec = gtype && geometrySpec(gtype);
	if (!spec || !object.geometry.parameters) return null;
	/** @type {any} */
	const params = {};
	for (const p of spec.params) {
		// 102b: an optional row the geometry does not carry stays out (a square box keeps its six params)
		if (p.optional && object.geometry.parameters[p.key] === undefined) continue;
		params[p.key] = object.geometry.parameters[p.key] ?? p.def;
	}
	return { gtype, params };
}

/** Stamp fresh creations so the params survive sync @param {any} object */
export function stampGeometryParams(object) {
	const current = geometryParamsOf(object);
	if (current) object.userData.geometryParams = current;
}

/** a registry type's default params @param {string} gtype */
export function defaultGeometryParams(gtype) {
	/** @type {any} */
	const params = {};
	for (const p of geometrySpec(gtype)?.params ?? []) if (!p.optional) params[p.key] = p.def;
	return params;
}

/**
 * Apply a param patch: rebuild, stamp, replicate, record.
 * 85 G1: `gtype` changes the primitive's TYPE in place (box → cylinder): the patch then lands
 * on the new type's defaults, and the object keeps its uuid, transform, material and flows.
 * The same `geometry` message and history kind carry it (both already hold the gtype).
 * @param {string} uuid @param {any} patch
 * @param {{replicate?: boolean, record?: boolean, gtype?: string}=} options
 */
export function applyGeometry(uuid, patch, options = {}) {
	const { replicate = true, record = true } = options;
	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', uuid);
	if (!object?.geometry) return false;
	const current = geometryParamsOf(object);
	if (!current) return false;
	const gtype = options.gtype && geometrySpec(options.gtype) ? options.gtype : current.gtype;
	const before = { gtype: current.gtype, params: { ...current.params } };
	const base = gtype === current.gtype ? current.params : defaultGeometryParams(gtype);
	const params = cleanFor(gtype, { ...base, ...patch });
	const fresh = buildGeometry(gtype, params);
	if (!fresh) return false;
	object.geometry.dispose();
	object.geometry = fresh;
	object.userData.geometryParams = { gtype, params };
	healSlotGroups(object); // 105: a rebuilt primitive with a slot list keeps every face drawn (slot 0)
	// a rebuild discards any recorded vertex edits — the flag resets. faceEdited
	// (which every meshgeo commit stamps, so every sculpt stroke too) goes with
	// it: it is the same lock, and leaving it set means the parametric rows stay
	// disabled after a rebuild that just threw those edits away.
	delete object.userData.vertexEdited;
	delete object.userData.faceEdited;
	pokeScene();
	if (record)
		recordEntry({ kind: 'geometry', uuid, before, after: { gtype, params } });
	if (replicate) replicateGeometry(uuid);
	return true;
}

/**
 * Send an object's current params to the peers (what `applyGeometry` does after a rebuild; a caller
 * that rebuilt with `replicate: false` — the extrude drag on a heavy record — sends here, less often).
 * @param {string} uuid
 */
export function replicateGeometry(uuid) {
	/** @type {any} */
	const peer = get(peers);
	if (!peer) return;
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	const current = object && geometryParamsOf(object);
	if (!current) return;
	peer.send({ type: 'geometry', uuid, gtype: current.gtype, params: current.params });
	// 64-extrude: a peer without vector shapes gets the mesh itself, once the change settles
	if (current.gtype === 'Vector' || current.gtype === 'Loft') // 108 M3: a loft too (peers without the `lf` cap)
		void import('./vector/vectorOldPeers.js').then((m) => m.scheduleOldPeerSolid(uuid));
}

/** Receive-side applier @param {any} data */
export function applyRemoteGeometry(data) {
	if (!data?.uuid || !data?.gtype) return;
	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', data.uuid);
	if (!object?.geometry) return;
	// 64-extrude: a vector shape BAKED to a mesh — the mesh is the one this peer already built from the same
	// record, so only the record goes (`vectorBake` is additive; before the `baked` branch, which builds boxes)
	if (data.vectorBake) {
		if (object.userData?.geometryParams?.gtype === data.gtype)
			delete object.userData.geometryParams;
		pokeScene();
		return;
	}
	// 102b: an undone Convert goes back to the BAKED mesh (`baked` is additive: an older peer builds the box)
	if (data.baked) {
		// (through the gate's small chunk: importing roundedBoxConvert here would put its preload list on boot)
		void loadRoundedBox().then((m) => {
			const baked = m.bakedRoundedBox(cleanFor('Box', { ...data.params }));
			object.geometry.dispose();
			object.geometry = baked;
			delete object.userData.geometryParams;
			pokeScene();
		});
		return;
	}
	// 85 G2/G4: a profile / outline rides `params` — the builder gets the cleaned set, never the raw wire
	const fresh = buildGeometry(data.gtype, cleanFor(data.gtype, { ...data.params }));
	if (!fresh) return;
	object.geometry.dispose();
	object.geometry = fresh;
	object.userData.geometryParams = { gtype: data.gtype, params: cleanFor(data.gtype, { ...data.params }) };
	healSlotGroups(object); // 105: as applyGeometry
	delete object.userData.vertexEdited;
	delete object.userData.faceEdited; // same lock, same reset as the local path
	pokeScene();
}

// undo/redo replays the full param set — `state` is the recorded
// {gtype, params} side (history passes entry.before/.after by value)
registerHistoryKind('geometry', (entry, state) => {
	// 85 G1: the recorded side's TYPE too — undoing a box → cylinder brings the box back
	return applyGeometry(entry.uuid, state.params, { record: false, replicate: true, gtype: state.gtype });
});

// 64-extrude: a scrub (the Inspector's Extrude slider, the viewport's extrude handle) records one
// entry per step inside ONE history gesture; folding them keeps the first `before` and the last
// `after`, so undo is one rebuild (not a replay of every step) and a scrub back to where it began
// leaves no step at all
registerHistoryMerge('geometry', {
	merge: (top, next) => {
		if (top.uuid !== next.uuid) return false;
		top.after = next.after;
		return true;
	},
	// a drag folds every frame: a top-level value that differs settles it without stringifying the record
	// (a 2 000-point path is a large JSON)
	noop: (entry) => {
		const a = entry.before?.params;
		const b = entry.after?.params;
		if (entry.before?.gtype !== entry.after?.gtype) return false;
		if (a && b)
			for (const k of Object.keys(b))
				if (a[k] !== b[k] && (typeof a[k] !== 'object' || typeof b[k] !== 'object')) return false;
		return sameJson(entry.before, entry.after);
	}
});

export { GEOMETRY_PARAMS };
