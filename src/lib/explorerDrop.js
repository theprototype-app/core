// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalCamera, selectedObject } from '../stores/sceneStore';
import { peers, showToast, toastStore, stackOnDrop, openSceneSection } from '../stores/appStore';
import { explorerItems, itemBlob, importFiles, MAX_ITEM_BYTES } from './explorer';
import { prefabs, instantiatePrefab } from './prefabs';
import { importFile, addImported } from './fileHandler.svelte';
import { packRefFromUrl, peekPackTemplate, loadPackTemplate } from './packRefs';
import { fetchPackBuffer, isPackCached } from './packCache';
import { holdPendingGhost } from './placeGhost';
import { wouldAskFor } from './importGate';
import { beginHistoryBatch, endHistoryBatch } from './history';
import { selectedObjects, objectsGroup } from '../stores/sceneStore';
import { setObjectTexture, materialAt } from './materialsHandler';
import { topLevelObjectOf } from './objectActions';
import { sceneHits, hitWorldNormal } from './scenePick';
import { snapTargets } from './snapping';
import { ndcFromClient } from './canvasRect';
import { placeImagePlane } from './explorerImagePlane';

// Explorer -> scene drops (96): place objects/prefabs at the pointed spot,
// texture the mesh under the cursor with a dropped image. Everything goes
// through the EXISTING replicated paths (instantiatePrefab, importFile,
// setObjectTexture) — the library itself stays local.

const raycaster = new THREE.Raycaster();

// 23-C2: module drop handlers live in moduleSDK; primed dynamic import, the same cycle
// guard the other module-facing paths use
/** @type {any} */
let sdkRef = null;
import('./moduleSDK').then((m) => (sdkRef = m));

/**
 * Raycast the drop coordinates: `{point, object, normal}` — object is null over
 * empty ground; point is null when aiming at the sky. `normal` is the world
 * normal of the surface hit (19-B P1, for align-to-normal placement): the hit's
 * face normal on a mesh, `[0, 1, 0]` on the ground plane, null when aiming at
 * the sky or when the hit carries no face data.
 * @param {number} clientX @param {number} clientY
 * `hit` is the EXACT mesh under the drop (23-C2, for module drop handlers), null when nothing.
 * `slot` (105 T1) is the material slot of the face hit.
 * @returns {{point: number[] | null, object: any, normal: number[] | null, hit?: any, slot?: number}}
 */
export function dropTarget(clientX, clientY) {
	/** @type {any} */
	const camera = get(globalCamera);
	if (!camera) return { point: null, object: null, normal: null, hit: null };
	// W9: against the CANVAS, not the window — with the bottom dock open the two differ
	// by the dock's height, and a drop would land that far below the cursor. Correct in
	// both modes: an un-inset canvas measures exactly the window.
	const point = ndcFromClient(clientX, clientY);
	raycaster.setFromCamera(new THREE.Vector2(point.x, point.y), camera);
	const hits = sceneHits(raycaster);
	if (hits[0])
		return {
			point: hits[0].point.toArray(),
			object: topLevelObjectOf(hits[0].object),
			normal: hitWorldNormal(hits[0])?.toArray() ?? null,
			hit: hits[0].object,
			// 105 T1: the material slot of the face under the pointer (a multi-slot mesh's group index)
			slot: hits[0].face?.materialIndex ?? 0
		};
	const planePoint = new THREE.Vector3();
	const onGround = raycaster.ray.intersectPlane(
		new THREE.Plane(new THREE.Vector3(0, 1, 0), 0),
		planePoint
	);
	if (!onGround) return { point: null, object: null, normal: null, hit: null };
	return { point: planePoint.toArray(), object: null, normal: [0, 1, 0], hit: null };
}

/**
 * 52-browser: the first scene surface along a WORLD ray (the VR laser) — `{point, normal, object}` in
 * world space, or null when the ray meets nothing. No ground-plane fallback here: the caller knows
 * the frame its ground lives in (the world rig may have moved or shrunk the objectsGroup).
 * @param {any} ray a THREE.Raycaster @returns {{point: number[], normal: number[] | null, object: any} | null}
 */
export function rayHit(ray) {
	const hit = sceneHits(ray)[0];
	if (!hit) return null;
	return { point: hit.point.toArray(), normal: hitWorldNormal(hit)?.toArray() ?? null, object: topLevelObjectOf(hit.object) };
}

const _down = new THREE.Raycaster();
/**
 * 39 P6: the surface straight BELOW a world point (the camera's focus point is usually in the
 * air): `{point, normal}` of the first hit going down, else the ground plane, else null.
 * @param {number[]} at @returns {{point: number[], normal: number[]} | null}
 */
export function surfaceBelow(at) {
	_down.set(new THREE.Vector3(at[0], at[1] + 0.01, at[2]), new THREE.Vector3(0, -1, 0));
	const hit = sceneHits(_down)[0];
	if (hit) return { point: hit.point.toArray(), normal: hitWorldNormal(hit)?.toArray() ?? [0, 1, 0] };
	if (at[1] >= 0) return { point: [at[0], 0, at[2]], normal: [0, 1, 0] };
	return null;
}

const _dropUp = new THREE.Vector3(0, 1, 0);
const _dropNormal = new THREE.Vector3();
const _dropQuat = new THREE.Quaternion();

/**
 * @param {any} object @param {number[]} point
 * @param {number[]|null} [normal] 19-B P4: the surface normal under the drop.
 *   With `snapTargets.alignNormal` on, the object's +Y is turned onto it BEFORE
 *   the move broadcast (which already carries rot, so nothing new goes on the
 *   wire). A +Y normal — the ground plane, i.e. every flat drop — is skipped, so
 *   the default path stays byte-identical.
 */
function placeAt(object, point, normal = null) {
	object.position.set(point[0], point[1], point[2]);
	if (normal && get(snapTargets).alignNormal) {
		_dropNormal.fromArray(normal);
		if (_dropNormal.lengthSq() > 1e-12) {
			_dropNormal.normalize();
			if (_dropNormal.distanceTo(_dropUp) > 1e-6) {
				_dropQuat.setFromUnitVectors(_dropUp, _dropNormal);
				object.quaternion.premultiply(_dropQuat);
				object.updateMatrixWorld(true);
			}
		}
	}
	/** @type {any} */
	const peer = get(peers);
	if (peer)
		peer.send({
			type: 'move',
			uuid: object.uuid,
			pos: object.position.toArray(),
			rot: object.rotation.toArray(),
			scale: object.scale.toArray()
		});
}

/**
 * 105 T1: a library IMAGE as a File, the way an upload hands one over — or null with the reason said.
 * The Explorer's own import cap (25 MB) holds here too, so a peer's shared file is no bigger than a
 * file picked from disk could be.
 * @param {string} id @returns {Promise<File | null>}
 */
export async function explorerImageFile(id) {
	const item = get(explorerItems).find((entry) => entry.id === id);
	if (!item || item.kind !== 'image') {
		showToast('That Explorer item is not an image');
		return null;
	}
	if ((item.size ?? 0) > MAX_ITEM_BYTES) {
		showToast('That image is over ' + Math.round(MAX_ITEM_BYTES / 1048576) + ' MB');
		return null;
	}
	const blob = await itemBlob(item.id);
	if (!blob) {
		showToast('That file is not on this device yet');
		return null;
	}
	return new File([blob], item.name, { type: blob.type || 'image/png' });
}

/**
 * Apply an Explorer image item as the texture of an object (Inspector drop
 * target + viewport mesh drop share this). Replicates via setObjectTexture.
 * @param {string} uuid @param {any} payload
 * @param {number} [slot] UV2: which material slot to texture (omitted = 0, the
 *   only slot a single-material object has — so both existing callers are
 *   unchanged)
 * @returns {Promise<boolean>}
 */
export async function applyExplorerImage(uuid, payload, slot = 0) {
	const item = get(explorerItems).find((entry) => entry.id === payload?.id);
	if (!item || item.kind !== 'image') return false;
	const file = await explorerImageFile(item.id);
	if (!file) return false;
	await setObjectTexture(uuid, file, slot, { source: item.hash });
	return true;
}

/**
 * 72 LK1: an Explorer image as one map slot (normal, roughness, ...) of many objects.
 * @param {string[]} uuids @param {any} payload @param {string} key
 * @returns {Promise<boolean>}
 */
export async function applyExplorerImageToMapSlot(uuids, payload, key, slot = 0) {
	const item = get(explorerItems).find((entry) => entry.id === payload?.id);
	if (!item || item.kind !== 'image') return false;
	const file = await explorerImageFile(item.id);
	if (!file) return false;
	const { setObjectsMapSlot } = await import('./materialMaps');
	return (await setObjectsMapSlot(uuids, key, file, slot)) > 0; // 105-slots: `slot`
}

/**
 * 105 T1: does this slot's colour map hold pixels that are in no library file — painted, or picked from
 * disk? (A texture made from an Explorer image keeps that image's hash on `mapSource`; a paint stroke or a
 * file upload drops it.) Replacing those is the one replace worth asking about.
 * @param {any} material
 */
export function holdsUnsavedPixels(material) {
	return !!material?.userData?.mapDataUrl && !material.userData.mapSource;
}

/**
 * 105 T1: the mesh and slot a viewport image drop textures: the exact mesh under the pointer and the
 * material slot of the face hit, or the top-level object's slot 0 when the hit carries no colour map.
 * @param {{object: any, hit?: any, slot?: number}} target @returns {{uuid: string, slot: number} | null}
 */
export function imageDropSlot(target) {
	const hit = target.hit;
	const slot = Array.isArray(hit?.material) ? (target.slot ?? 0) : 0;
	const material = hit ? materialAt(hit, slot) : null;
	if (material && 'map' in material) return { uuid: hit.uuid, slot };
	const top = target.object;
	const topMaterial = top ? materialAt(top, 0) : null;
	return topMaterial && 'map' in topMaterial ? { uuid: top.uuid, slot: 0 } : null;
}

/**
 * Hold a dismissible "Loading …" toast while a slow CDN pack fetch runs (with
 * NOTHING on screen otherwise). Uses the raw store so it can be removed by
 * reference — `showToast` has no handle and would also push a notification;
 * the 15s object-toast timeout in Toasts.svelte is the failsafe. Shared by the
 * viewport DROP path and the Explorer's double-click / Enter place (15-B3).
 * @param {string} name @returns {() => void} dismiss
 */
export function holdLoadingToast(name) {
	/** @type {any} */
	const loadingToast = { text: `Loading "${name}"…`, actions: [] };
	toastStore.update((list) => [...list, loadingToast]);
	return () => toastStore.update((list) => list.filter((t) => t !== loadingToast));
}

/**
 * 21-H3: how far apart N cards land when ONE drag carries a whole selection.
 * A constant rather than a measured bounding box: the objects a drop creates do not
 * exist yet (a prefab is instantiated here, a model is parsed asynchronously by
 * `importFile`), so there is nothing to measure at the moment the layout is decided.
 */
const SPREAD_STEP = 1.5;

/**
 * The i-th slot of a small SQUARE grid centred on the drop point, in world XZ.
 * Deterministic and order-stable, so the same drag always lays out the same way.
 * @param {number[]} point @param {number} i @param {number} count
 * @returns {number[]}
 */
function spreadPoint(point, i, count) {
	const cols = Math.max(1, Math.ceil(Math.sqrt(count)));
	const rows = Math.max(1, Math.ceil(count / cols));
	const col = i % cols;
	const row = Math.floor(i / cols);
	return [
		point[0] + (col - (cols - 1) / 2) * SPREAD_STEP,
		point[1],
		point[2] + (row - (rows - 1) / 2) * SPREAD_STEP
	];
}

/** 108 clip-keys: the one selected object (a clip dropped on empty space lands on it), else null */
function soleSelection() {
	const picked = get(selectedObjects) ?? [];
	if (picked.length !== 1) return null;
	return get(objectsGroup)?.getObjectByProperty('uuid', picked[0]) ?? null;
}

/**
 * 57 M1: animation clip FILES dropped on the viewport (.tpanim / .vrma / .bvh from the desktop): into
 * the Explorer (converted to .tpanim on the way), then onto the model under the cursor, the first
 * one playing — the same as dragging the new cards onto it.
 * @param {File[]} files @param {number} clientX @param {number} clientY
 */
export async function dropClipFiles(files, clientX, clientY) {
	const target = dropTarget(clientX, clientY);
	const items = (await importFiles(files, null)).filter((/** @type {any} */ it) => it?.kind === 'anim');
	if (!items.length) return;
	if (!target.object && !soleSelection()) return showToast('Clips added to the Explorer. ' + (await import('./tpanim/clipAssets.js')).CLIP_NEEDS_TARGET);
	let first = true;
	for (const item of items) {
		await placeExplorerPayload({ id: item.id, kind: 'anim', name: item.name }, first ? target : { ...target, noPlay: true });
		first = false;
	}
}

/**
 * Handle a viewport drop of an Explorer card.
 *
 * 21-H3: the payload may carry an `items` ARRAY — the whole Explorer selection behind
 * the card that was actually dragged. A SINGLE drag keeps exactly its old top-level
 * shape, so this is the only consumer that had to learn anything. The raycast happens
 * ONCE and every item is placed relative to that one point: raycasting per item would
 * ask the scene where to put an object while the previous ones were still arriving.
 * @param {{id?: string, kind: string, name: string, prefabId?: string | null, url?: string | null, behavior?: any, items?: any[]}} payload
 * @param {number} clientX @param {number} clientY
 */
export async function dropExplorerItem(payload, clientX, clientY) {
	// 81 X2: `client` = where the pointer let go (an SVG dropped on empty space is placed by the vector tool's own frame)
	const target = { ...dropTarget(clientX, clientY), client: [clientX, clientY] };
	const many = Array.isArray(payload?.items) && payload.items.length > 1 ? payload.items : null;
	if (!many) return placeExplorerPayload(payload, target);
	const stack = get(stackOnDrop);
	for (let i = 0; i < many.length; i++) {
		const point =
			stack || !target.point ? target.point : spreadPoint(target.point, i, many.length);
		await placeExplorerPayload(many[i], { ...target, point });
	}
}

/**
 * Place ONE payload at an already-resolved drop target (21-H3 split this out of
 * `dropExplorerItem` unchanged so the multi path could reuse the single one verbatim).
 * @param {any} payload
 * @param {{point: number[] | null, object: any, normal: number[] | null, hit?: any, slot?: number, noPlay?: boolean, client?: number[]}} target
 */
async function placeExplorerPayload(payload, target) {
	if (payload.prefabId) {
		const prefab = get(prefabs).find((entry) => entry.id === payload.prefabId);
		if (!prefab) return;
		const object = instantiatePrefab(prefab);
		if (object && target.point) placeAt(object, target.point, target.normal);
		return;
	}
	// N6: a default-pack item carries a `url` (not a stored library item) — fetch
	// its glb and place it at the drop point. The placed object replicates normally.
	if (payload.url) {
		const name = String(payload.name || 'model').replace(/\.\w+$/, '');
		const dismiss = holdLoadingToast(name);
		try {
			// 39 P5: through the pack cache (a downloaded item reads no network, and a fresh one is kept)
			let buffer;
			try {
				buffer = await fetchPackBuffer(payload.url);
			} catch {
				dismiss();
				return showToast('Could not fetch the pack item');
			}
			// 30c: the placed piece carries its pack reference, so a save and the wire write it
			// as a small stub instead of the whole model (packRefs.js)
			const { placementGroupFor } = await import('./lodGroup');
			importFile(new File([buffer], name + '.glb'), name, undefined, target.point ?? undefined, undefined, {
				packRef: packRefFromUrl(payload.url, { item: name }),
				lod: placementGroupFor(payload.url, payload.lods),
				behavior: payload.behavior ?? null // 33 P2
			});
			dismiss();
		} catch {
			dismiss();
			showToast('Could not load the pack item (network / CORS)');
		}
		return;
	}
	const item = get(explorerItems).find((entry) => entry.id === payload.id);
	if (!item) return;
	if (item.kind === 'object') {
		const blob = await itemBlob(item.id);
		if (!blob) return;
		importFile(
			new File([blob], item.name),
			item.name.replace(/\.\w+$/, ''),
			undefined,
			target.point ?? undefined
		);
	} else if (item.kind === 'splat') {
		// 102: a Gaussian splat lands with its box's bottom centre on the drop point
		const { placeSplatItem } = await import('./splat/splatImport.js');
		await placeSplatItem(item, target.point);
	} else if (item.kind === 'anim') {
		// 57 M1: a clip dropped ON a rigged model is assigned to it and plays (one ref change,
		// one undo step, the bytes pushed once); anywhere else it says where it goes
		// 57 M12: no rig under the drop — the object itself takes it (its named nodes are its parts).
		// 108 clip-keys: on EMPTY space it lands on the ONE selected model; either way it opens in the Animation
		// window with that clip chosen (openClipOn finds the rig a node belongs to)
		// A rig under the drop (or a model already playing clips) takes it; else the ONE selected model — "empty space"
		// is usually the floor, which must not become a parts model by accident; else whatever is under the drop.
		const { hasAnimatedImport, hasClipModel } = await import('./animatedImports');
		const under = target.hit ?? target.object ?? null;
		let rig = under;
		while (rig && !hasAnimatedImport(rig.uuid)) rig = rig.parent;
		const top = under ? topLevelObjectOf(under) : null;
		const hit = rig ?? (top && hasClipModel(top.uuid) ? top : null) ?? soleSelection() ?? under;
		const { openClipOn, CLIP_NEEDS_TARGET } = await import('./tpanim/clipAssets.js');
		if (!hit || !(await openClipOn(hit.uuid, { hash: item.hash, name: item.name }, { play: !target.noPlay }))) showToast(CLIP_NEEDS_TARGET);
	} else if (item.kind === 'image') {
		if (!target.object) {
			// 81 round 2: empty space makes a flat picture with the image's true aspect
			const file = await explorerImageFile(item.id);
			if (file) await placeImagePlane(file, item.name.replace(/\.\w+$/, ''), target.point, item.hash ?? null);
			return;
		}
		// 105 T1: the slot under the pointer of the mesh under the pointer (a group's child, a multi-slot face)
		const at = imageDropSlot(target);
		if (!at) {
			showToast('That object has no material that takes a texture');
			return;
		}
		await applyExplorerImage(at.uuid, { id: item.id }, at.slot);
	} else if (item.kind === 'svg') {
		// 81 X2: ON an object the drawing becomes a picture (drawn through an <img>, svg/svgItem.js) and
		// textures the slot under the pointer; on empty space it becomes editable vector shapes there.
		// Both read the file through the sanitiser again, here.
		const svg = await import('./svg/svgItem.js');
		if (target.object) {
			const at = imageDropSlot(target);
			if (!at) {
				showToast('That object has no material that takes a texture');
				return;
			}
			const file = await svg.svgTextureFile(item.id, item.name);
			if (!file) {
				showToast('Could not draw ' + item.name);
				return;
			}
			await setObjectTexture(at.uuid, file, at.slot, { source: item.hash });
			return;
		}
		const clean = await svg.safeSvgOfItem(item.id);
		if (!clean) {
			showToast(item.name + ' could not be read as an SVG');
			return;
		}
		const { placeSvg } = await import('./vector/vectorSvgActions.js');
		const made = placeSvg(clean.text, { clientX: target.client?.[0] ?? null, clientY: target.client?.[1] ?? null });
		if (made.length) showToast(`Placed ${made.length} shape${made.length === 1 ? '' : 's'} from ${item.name}`);
	} else {
		// 23-C2: a module object may TAKE an audio/text item (a sampler pad takes a sample) -
		// the handler gets the exact mesh under the drop; the first to return true owns it
		const handlers = sdkRef?.moduleDropHandlers ?? [];
		const hit = target.hit ?? target.object;
		const brief = { id: item.id, name: item.name, kind: item.kind, hash: item.hash };
		for (const fn of handlers) {
			try {
				if (hit && fn(hit, brief, target)) return;
			} catch (e) {
				console.log('module drop handler failed', e);
			}
		}
		// fix-batch-2 (1.45.1): an HDRI used to get the audio/text line. It lights the scene as
		// its sky from Configure Scene ▸ Environment (a direct "Use as sky" on drop is roadmap 81)
		if (item.kind === 'hdri') {
			showToast('An HDRI lights the whole scene as its sky. Pick it in Configure Scene ▸ Environment', [
				{ label: 'Open Environment', action: () => openSceneSection('Environment') }
			]);
			return;
		}
		showToast('Audio/text items are used where they plug in (sound nodes, scripts)');
	}
}

// ---- 39 P1/P2: SPAWN AT THE GHOST -------------------------------------------------------
//
// A drag-to-place release (placeDrag.js) hands over each item with the exact pose its ghost
// showed. Two ways an item becomes an object, both through paths that already replicate:
//   · a STATIC PACK ITEM spawns as a pack STUB (30c's reference) — an empty group carrying
//     `packRef` + its box, added through `addImported` (ONE `create` undo step, the ordinary
//     add broadcast, which writes a stub as the tiny stub element). It is in the scene the moment
//     the pointer lifts, drawn in the Placeholder Style while its file loads, selectable and
//     movable like any placeholder, and every peer refills it from the pack (the children take
//     uuids derived from the root's, so peers agree). A prefetched file fills it on the next frame.
//   · everything else (an ANIMATED pack item — it travels as bytes, never a reference — a
//     library model, a prefab, a pack item that would trip the import budget) goes through its
//     own import path at the same pose, with a local pending box held at the spot until it lands.
// Several items dropped at once spawn their stubs and prefabs in ONE history batch.

/** @param {any} payload @param {any} dims */
function stubbable(payload, dims) {
	if (!payload?.url || payload.behavior || dims?.animated) return false;
	if (dims?.tris != null && wouldAskFor(dims.tris)) return false;
	return true;
}

/**
 * The one spawn a drag-to-place release makes.
 * @param {{payload: any, dims: any}[]} items @param {{position: number[], quaternion: number[]}[]} placements
 * @param {{frame?: any}} [opts] `frame` (52-browser): the world matrix of the placements' frame — the
 *   objectsGroup's, which the VR world rig may have moved or shrunk — so the pending boxes draw there
 * @returns {Promise<string[]>} the uuids placed (stubs at once; imports once they land)
 */
export async function placeFromGhost(items, placements, opts = {}) {
	const frame = opts.frame ?? null;
	const { placementGroupFor } = await import('./lodGroup');
	/** @type {string[]} */
	const placed = [];
	/** @type {{item: any, at: any}[]} */
	const later = [];
	// an item of unknown animation status whose file is not parsed yet: settle it first, so a
	// door is never referenced (its template parse is what knows). A prefetched one is instant.
	for (let i = 0; i < items.length; i++) {
		const { payload, dims } = items[i];
		if (payload?.url && !payload.behavior && !dims?.known && !peekPackTemplate(payload.url)) {
			const release = holdPendingGhost(dims?.box ?? [-0.5, 0, -0.5, 0.5, 1, 0.5], placements[i].position, placements[i].quaternion, frame);
			try {
				await loadPackTemplate(payload.url);
			} catch (e) {
				if (/** @type {any} */ (e)?.animated) items[i] = { payload, dims: { ...(dims ?? {}), animated: true } };
			}
			release();
		}
	}
	const many = items.length > 1;
	if (many) beginHistoryBatch();
	try {
		items.forEach(({ payload, dims }, i) => {
			const at = placements[i];
			if (!at) return;
			if (payload.prefabId) {
				const prefab = get(prefabs).find((entry) => entry.id === payload.prefabId);
				const object = prefab ? instantiatePrefab(prefab, at.position) : null;
				if (object) {
					object.quaternion.fromArray(at.quaternion);
					placeAt(object, at.position);
					placed.push(object.uuid);
				}
				return;
			}
			if (stubbable(payload, dims)) {
				const name = String(payload.name || 'model').replace(/\.\w+$/, '');
				const ref = packRefFromUrl(payload.url, { pack: payload.packName, item: name });
				if (!ref) return later.push({ item: { payload, dims }, at });
				const stub = new THREE.Group();
				stub.quaternion.fromArray(at.quaternion);
				const lod = placementGroupFor(payload.url, payload.lods);
				stub.userData = {
					packRef: { ...ref, ...(dims?.known ? { box: dims.box } : {}) },
					packStub: true,
					...(lod ? { lod } : {})
				};
				addImported(stub, name, at.position);
				placed.push(stub.uuid);
				// 39 P5: placing an item downloads it — a file still parsed in memory after its
				// cache was deleted is fetched (and kept) again in the background
				if (!isPackCached(payload.url)) void fetchPackBuffer(payload.url).catch(() => {});
				return;
			}
			later.push({ item: { payload, dims }, at });
		});
	} finally {
		if (many) endHistoryBatch(`Place ${items.length} objects`);
	}
	if (placed.length > 1) selectedObjects.set([...placed]);
	for (const { item, at } of later) {
		const uuid = await importAtGhost(item.payload, item.dims, at, frame);
		if (uuid) placed.push(uuid);
	}
	return placed;
}

/**
 * The import path at a ghost's pose (a pending box holds the spot meanwhile).
 * @param {any} payload @param {any} dims @param {{position: number[], quaternion: number[]}} at @param {any} [frame]
 * @returns {Promise<string | null>}
 */
async function importAtGhost(payload, dims, at, frame = null) {
	const release = holdPendingGhost(dims?.box ?? [-0.5, 0, -0.5, 0.5, 1, 0.5], at.position, at.quaternion, frame);
	try {
		if (payload.url) {
			const name = String(payload.name || 'model').replace(/\.\w+$/, '');
			let buffer;
			try {
				buffer = await fetchPackBuffer(payload.url);
			} catch {
				showToast('Could not fetch the pack item');
				return null;
			}
			const { placementGroupFor } = await import('./lodGroup');
			return await importFile(new File([buffer], name + '.glb'), name, 'glb', at.position, undefined, {
				packRef: packRefFromUrl(payload.url, { pack: payload.packName, item: name }),
				lod: placementGroupFor(payload.url, payload.lods),
				behavior: payload.behavior ?? null,
				quaternion: at.quaternion
			});
		}
		const item = get(explorerItems).find((entry) => entry.id === payload.id);
		if (!item || item.kind !== 'object') return null;
		const blob = await itemBlob(item.id);
		if (!blob) return null;
		return await importFile(new File([blob], item.name), item.name.replace(/\.\w+$/, ''), undefined, at.position, undefined, { quaternion: at.quaternion });
	} finally {
		release();
	}
}
