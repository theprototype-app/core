import { parseCheckedMaterials, isLocalImageUrl, mapPreviewUrl } from './loadGuard.js';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../stores/sceneStore';
// D2: shared materials. A leaf (stores + THREE), so importing it here closes no cycle.
import { fanTargets } from './materialSharing';
import { peers, showToast } from '../stores/appStore';
import { heicToJpegFile } from './heic.js';
import { localTextureMaxSide, capTextureImage, TEXTURE_CAP_SMALL } from './textureCap.js';
import { checkMaterialParam, isMapSlotKey, isMapSlotImage } from './materialParamRules.js'; // 55: one check for every material parameter
import {
	recordEntry,
	registerHistoryKind,
	beginHistoryBatch,
	endHistoryBatch,
	historyBatchOpen,
	historyApplying,
	SNAPSHOT_LIMIT
} from '$lib/history';
import {
	TEXTURE_PARAMS,
	copyTextureParams,
	adoptTexTransform,
	carryMapSlots,
	applyMapSlotTo,
	applyTexTransform,
	applyNormalStrength
} from './materialMapTextures.js'; // 72 LK1
import { objectToJSON, settleSlotGroups } from './slotGroups.js'; // 105: one serializer for slot groups
// 105-slots: what a slot draws (off, a seated shader) vs what it IS — every read here goes through the own material
import { ownMaterialsOf, syncSlotDraw, slotIdOf, listOwnOf, wholeShaderBase } from './slotDraw.js';
// 105-slots LINK: a look edit on a linked slot runs on every holder of the link (slotLinks.js)
import { linkedEdit, linkedOthers, linkHistory } from './slotDraw.js'; // the boot gate of slotLinks.js
// the fan's history calls (slotLinks.js may not import history: see slotDraw.linkHistory)
Object.assign(linkHistory, {
	begin: beginHistoryBatch,
	end: endHistoryBatch,
	open: historyBatchOpen,
	applying: historyApplying
});

// Custom materials and image textures for scene objects, replicated to peers
// through the existing objectparams message. Textures travel as dataURLs
// after client-side downscaling (max 1024px), so messages stay small and late
// joiners get them for free via the GLTF full-object sync.

const MATERIAL_TYPES = [
	'MeshBasicMaterial',
	'MeshStandardMaterial',
	'MeshPhysicalMaterial',
	'MeshPhongMaterial',
	'MeshLambertMaterial',
	'MeshToonMaterial',
	'MeshMatcapMaterial',
	'MeshNormalMaterial',
	'MeshDepthMaterial',
	'ShadowMaterial'
];

// numeric params carried across a type switch when BOTH sides have them
const SHARED_MATERIAL_PARAMS = [
	'opacity',
	'roughness',
	'metalness',
	'shininess',
	'clearcoat',
	'clearcoatRoughness',
	'transmission',
	'ior',
	'emissiveIntensity'
];

/** @param {string} uuid */
function objectOf(uuid) {
	return get(objectsGroup)?.getObjectByProperty('uuid', uuid);
}

/**
 * A mesh's materials as an array, whatever it wears. An imported .obj/.mtl or a
 * merged mesh carries a material ARRAY (one per `geometry.groups` slot); most
 * objects carry a single material, which is slot 0.
 * @param {any} object @returns {any[]}
 */
export function materialsOf(object) {
	// 105-slots: the slots' OWN materials, whatever the draw layer seats in their place (slotDraw.js)
	return ownMaterialsOf(object);
}

/**
 * The material at a SLOT. Slot 0 of a single-material object is that material,
 * so every existing caller (and every older peer's slot-less message) keeps
 * today's behaviour. Out-of-range slots resolve to nothing rather than slot 0 —
 * silently texturing the wrong slot is worse than doing nothing.
 * @param {any} object @param {number} [slot] @returns {any}
 */
export function materialAt(object, slot = 0) {
	const materials = materialsOf(object);
	if (!materials.length) return null;
	if (!slot) return materials[0];
	return materials[slot] ?? null;
}

/**
 * bake-slot-shader: the material a map write lands on. Under a whole-object shader that is the object's OWN
 * material (the one a Detach puts back and a save writes), never the compiled material the next recompile
 * discards; so the undo record reads its old map from the same place.
 * @param {any} object @param {number} [slot] @returns {any}
 */
export function mapMaterialAt(object, slot = 0) {
	return !slot && wholeShaderBase.has(object?.material) ? wholeShaderBase.get(object.material) : materialAt(object, slot);
}

/**
 * Send a material message — and, for a SHARED material (D2), the same message again for
 * every other object wearing it.
 *
 * THE FAN LIVES HERE because this is the one choke point every material message in the
 * app passes through (colour, params, maps, the slot array, the type switch), so sharing
 * costs the wire NOTHING: a receiver applies the per-object messages it already
 * understands, an older peer needs no code, and there is no material-addressed message
 * type to add, gate and explain. `fanTargets` is empty for an unshared object, which is
 * every object until somebody turns the setting on.
 * @param {any} data
 */
function broadcast(data) {
	/** @type {any} */
	const peer = get(peers);
	if (!peer) return;
	peer.send(data);
	if (!data?.uuid) return;
	for (const other of fanTargets(data.uuid)) peer.send({ ...data, uuid: other });
}

/** 72 LK1: the same send for materialMaps.js (a shared material reaches every object wearing it) */
export const broadcastMaterial = broadcast;

// Undo entries replay through the same replicated actions below
// (recordEntry no-ops while history is being applied).
registerHistoryKind('material', (entry, state) => {
	const object = objectOf(entry.uuid);
	if (!object) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	if (entry.param === 'type') {
		// 141.17: a one-material type switch keeps BOTH whole materials, so undo gives back every value of the old
		// one (a number the new type lacks used to come back at its default). An entry without them replays by type.
		if (state.materials) restoreTypeSwitch(object, typeSwitchPayload(state));
		else switchMaterialType(entry.uuid, state.value, true);
	} else if (entry.param === 'map') {
		// 40-image: an undone/redone texture is no longer known to BE a library image, so it
		// carries no source — a later image save must not paint over the step it reverted to
		applyMap(object, state.value, entry.slot ?? 0);
		broadcast({
			type: 'objectparams',
			parameter: 'map',
			uuid: entry.uuid,
			map: state.value,
			...(entry.slot ? { slot: entry.slot } : {})
		});
	} else if (entry.param === 'materials') {
		applyMaterials(object, state.value, true);
	} else if (entry.param === 'materialParam') {
		setMaterialParam(entry.uuid, entry.key, state.value, true, entry.slot ?? 0);
	} else if (entry.param === 'color') {
		if (object.material?.color) object.material.color.set(state.value);
		broadcast({ type: 'color', uuid: entry.uuid, color: state.value });
	}
	pokeScene();
	return true;
});

// ---- material SLOTS (UV4) --------------------------------------------------
// A mesh's slot list is `object.material` as an ARRAY paired with
// `geometry.groups`; three renders slot N by walking the groups, so a geometry with
// no groups and an array material draws NOTHING. Nothing replicated the array
// itself before: textures/params were slot-addressable, but a slot coming into
// EXISTENCE was purely local, which is why assigning faces to slots could not be
// shared. This is the one message that syncs both halves at once.

/** Serialize a material array for the wire. THREE's own toJSON per material, so
 * textures ride as data-URLs exactly as they do in the object message.
 * @param {any[]} materials @returns {any} */
function serializeMaterials(materials) {
	// The meta caches are KEYED BY UUID (Texture/Source.toJSON write `meta.textures[uuid]`),
	// while ObjectLoader's parseTextures/parseImages walk an ARRAY by `.length`. Handing it the
	// keyed objects themselves (they used to be `[]`s written by key) parsed ZERO textures, so
	// every map on this path - a slot commit, its undo, and (37 R5) undoing a material preset
	// over a textured object - silently came back untextured. Flatten to arrays here.
	/** @type {any} */
	const meta = { textures: {}, images: {} };
	const list = materials.map((material) => material.toJSON(meta));
	return {
		materials: list,
		textures: Object.values(meta.textures),
		images: Object.values(meta.images)
	};
}

/**
 * Apply a serialized material array (+ optional geometry groups) to an object.
 * Rebuilds real THREE materials through ObjectLoader's material parser so textures
 * come back too, then re-applies the groups — WITHOUT them an array material is
 * invisible.
 * @param {any} object @param {any} payload @param {boolean} [replicate]
 * @param {string} [from] where the payload came from: a peer id, or 'device' for this device's own
 */
export function applyMaterials(object, payload, replicate = false, from = 'device') {
	if (!object || !payload?.materials?.length) return;
	// checked in place before three's loaders see it (loadGuard.js: sceneSchema + loadGuardCore)
	const materials = parseCheckedMaterials(payload, from, 'materials');
	if (!materials) return;
	const next = payload.materials
		.map((/** @type {any} */ entry) => materials[entry.uuid])
		.filter(Boolean);
	if (!next.length) return;
	// carry the thumbnail dataURL the UI reads (material.toJSON does not keep it)
	next.forEach((/** @type {any} */ material, /** @type {number} */ i) => {
		const url = payload.mapDataUrls?.[i];
		if (url) material.userData.mapDataUrl = url;
		// 40-image: and which library image it came from (absent on an older peer's payload)
		const source = payload.mapSources?.[i];
		if (source) material.userData.mapSource = source;
	});
	object.material = next.length === 1 ? next[0] : next;
	if (payload.groups && object.geometry) {
		object.geometry.clearGroups();
		for (const group of payload.groups)
			object.geometry.addGroup(group.start, group.count, group.materialIndex);
	}
	settleSlotGroups(object); // 105: a primitive's custom groups must survive every later toJSON
	syncSlotDraw(object); // 105-slots: an off slot draws the plain default (the flag rides the material)
	object.material.needsUpdate ??= true;
	pokeScene();
	if (replicate)
		broadcast({ type: 'objectparams', parameter: 'materials', uuid: object.uuid, payload });
}

/** Does this object wear a real material ARRAY (more than one slot)?
 * @param {any} object */
export function isMultiMaterial(object) {
	return Array.isArray(object?.material) && object.material.length > 1;
}

/**
 * Serialize a mesh so its material ARRAY and `geometry.groups` actually survive.
 *
 * A material array cannot cross a GLTF round trip at all: the exporter splits groups
 * into one primitive per material and the loader reassembles them as a GROUP of
 * single-material child meshes. `toJSON`/ObjectLoader does round-trip arrays, groups
 * and data-URL textures — with one catch. A PARAMETRIC geometry serializes as its
 * parameters (`{type:'BoxGeometry', ...}`) and the loader RE-RUNS the generator,
 * regenerating the default groups and silently discarding custom ones, which would
 * undo every face-to-slot assignment on a primitive. slotGroups.objectToJSON writes
 * such a geometry as plain attributes + groups (105: and only when the generator
 * would not rebuild the same groups).
 *
 * Shared by the peer object sync and the autosave snapshot — both had the same hole.
 * @param {any} element
 */
export function serializeMeshWithGroups(element) {
	// 105: the rule lives in slotGroups.js (one serializer for every save, undo and sync path)
	const clone = element.clone(false); // shares geometry + material; no children
	clone.uuid = element.uuid; // clone() re-uuids; everything is keyed by this
	return objectToJSON(clone);
}

/** every texture key a slot's look can carry (the base colour map + the five map slots) */
const SLOT_TEXTURE_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'];

/**
 * 107: a slot material's copy with its OWN textures. Material.clone() shares the map OBJECTS, and tiling lives on the
 * texture, so tiling one slot moved the other (the owner's per-slot tiling bug). A Texture clone shares the image (no
 * decode; three uploads one GPU texture per source) and copies repeat / offset / rotation, so the copy starts tiled
 * exactly as its source and the two are independent from then on.
 * @param {any} material
 */
export function cloneSlotMaterial(material) {
	const fresh = material.clone();
	for (const key of SLOT_TEXTURE_KEYS) if (fresh[key]?.isTexture) fresh[key] = fresh[key].clone();
	return fresh;
}

/** The wire payload for an object's CURRENT slots + groups. @param {any} object */
export function materialsPayload(object) {
	const materials = listOwnOf(object); // 105-slot-shaders: never a whole-object shader's compiled clone
	const serialized = serializeMaterials(materials);
	return {
		...serialized,
		// toJSON drops userData.mapDataUrl, and the Inspector/UV sidebar read it
		mapDataUrls: materials.map((m) => m.userData?.mapDataUrl ?? null),
		mapSources: materials.map((m) => m.userData?.mapSource ?? null),
		groups: (object.geometry?.groups ?? []).map((/** @type {any} */ g) => ({
			start: g.start,
			count: g.count,
			materialIndex: g.materialIndex || 0
		}))
	};
}

/**
 * Replace an object's material slots (and its geometry groups), replicated and
 * undoable as ONE step.
 * @param {string} uuid @param {any[]} materials @param {any[]} [groups]
 * @returns {boolean}
 */
export function setObjectMaterials(uuid, materials, groups) {
	if (!materials?.length) return false;
	return commitMaterialList(uuid, () => ({ materials, groups }));
}

/**
 * 105-slots: THE one slot-list commit. `build` gets a copy of the own materials and of the groups and returns the
 * next list (it may write into the materials it was handed: the undo snapshot is taken first). One `materials`
 * message (list + groups together, so a peer on the previous release applies it too), one undo step.
 * @param {string} uuid
 * @param {(materials: any[], groups: {start: number, count: number, materialIndex: number}[]) => ({materials: any[], groups?: any[]} | null | undefined)} build
 * @returns {boolean}
 */
export function commitMaterialList(uuid, build) {
	const object = objectOf(uuid);
	if (!object) return false;
	const own = listOwnOf(object);
	// A COPY: Material.toJSON hands out the live `userData` object by reference, so a build that writes a slot's
	// userData (off, a removal's survivor) would rewrite the undo snapshot too (measured: undoing "on" stayed on)
	const before = structuredClone(materialsPayload(object));
	const next = build(
		[...own],
		(object.geometry?.groups ?? []).map((/** @type {any} */ g) => ({
			start: g.start,
			count: g.count,
			materialIndex: g.materialIndex || 0
		}))
	);
	if (!next?.materials?.length) return false;
	object.material = next.materials.length === 1 ? next.materials[0] : next.materials;
	if (next.groups && object.geometry) {
		object.geometry.clearGroups();
		for (const group of next.groups)
			object.geometry.addGroup(group.start, group.count, group.materialIndex);
	}
	settleSlotGroups(object); // 105: as applyMaterials
	syncSlotDraw(object);
	for (const m of materialsOf(object)) m.needsUpdate = true;
	pokeScene();
	const after = structuredClone(materialsPayload(object)); // a later edit must not reach the redo snapshot
	recordEntry({
		kind: 'material',
		uuid,
		param: 'materials',
		before: { value: before },
		after: { value: after }
	});
	broadcast({ type: 'objectparams', parameter: 'materials', uuid, payload: after });
	return true;
}

/**
 * Append a slot, cloned from the last one so it inherits the look rather than
 * appearing as an untextured default. Existing geometry groups are preserved, so
 * nothing changes visually until faces are assigned to the new slot.
 * @param {string} uuid @param {number} [from] the slot to copy (default the last) @returns {number} the new slot index, or -1
 */
export function addMaterialSlot(uuid, from) {
	const object = objectOf(uuid);
	if (!object) return -1;
	const current = listOwnOf(object);
	if (!current.length) return -1;
	// 107: `from` = the slot the new one takes its look from (set_material faces: the slot those faces wore), else the last
	const at = typeof from === 'number' && Number.isInteger(from) && from >= 0 && from < current.length ? from : current.length - 1;
	const source = current[at];
	const fresh = cloneSlotMaterial(source);
	fresh.name = 'slot' + current.length;
	// 105-slots: the clone copied the last slot's id and off flag; a new slot is a new slot (its uuid is its id)
	delete fresh.userData.slot;
	const materials = [...current, fresh];
	const count = object.geometry?.index?.count ?? object.geometry?.attributes?.position?.count ?? 0;
	// Growing from a SINGLE material: normalise the groups to one covering group on
	// slot 0. three ignores groups entirely for a single material, and the
	// primitives ship them anyway — a plain BoxGeometry has six, materialIndex 0..5 —
	// so keeping them would suddenly point four faces at slots that do not exist and
	// those faces would render nothing. Before the add every face showed the one
	// material; after it, every face must still show slot 0.
	// With an array already present the groups are real and are left alone.
	const groups = current.length > 1 ? undefined : [{ start: 0, count, materialIndex: 0 }];
	return setObjectMaterials(uuid, materials, groups) ? materials.length - 1 : -1;
}

/**
 * Record one material history step (also used by the Properties color picker).
 * @param {string} uuid @param {string} param @param {string | null} key
 * @param {any} before @param {any} after
 * @param {number} [slot] which material slot it applied to (omitted = 0, so
 *   existing entries and older autosaves replay exactly as before)
 */
export function recordMaterialChange(uuid, param, key, before, after, slot = 0) {
	if (before === after) return;
	recordEntry({
		kind: 'material',
		uuid,
		param,
		...(key ? { key } : {}),
		...(slot ? { slot } : {}),
		before: { value: before },
		after: { value: after }
	});
	autoKeyMaterial(uuid);
}

// 17-E: with REC armed, a material edit KEYS the channel it changed, the same as
// posing the object with the gizmo does.
//
// It hooks in HERE, at the one funnel every material edit already passes through on
// its way to the undo stack, rather than control by control. The Inspector's rows
// go through `fanOn`, which keys them; the object COLOUR picker writes the material
// inline instead (it owns a debounced gesture, so a drag is ONE undo entry rather
// than one per pointer move) — which made picking a colour the single edit that
// never keyed, with the channel only turning up later when clicking the object
// happened to run a capture. Anything added later that records a material change
// now gets this for free.
//
// PRIMED DYNAMIC import: a static edge to animationPreview would close a cycle back
// through history -> flowRuntime (the moduleSDK pattern).
/** @type {any} */
let animRef = null;
import('./animationPreview').then((module) => (animRef = module)).catch(() => {});

/**
 * @param {string} uuid
 *
 * Deferred by a microtask, because the two callers write in OPPOSITE orders:
 * `setMaterialParam` records the history entry BEFORE mutating the material, while
 * the colour picker mutates first and records at the end of its gesture. Reading
 * the material synchronously here would therefore see the OLD value half the time —
 * measured: a roughness edit keyed nothing while a colour edit keyed correctly.
 * A microtask runs after the caller's current block either way, so what auto-key
 * reads is always the value that was actually applied.
 */
function autoKeyMaterial(uuid) {
	if (!animRef?.captureAutoKey || !uuid) return;
	queueMicrotask(() => {
		try {
			animRef.captureAutoKey(uuid, animRef.playheadOf?.(uuid) ?? 0);
		} catch (error) {
			console.log('auto-key after a material change failed', error);
		}
	});
}

export { copyTextureParams };

/** uv-peer-latency: who hears that a slot's map changed (the paint surface module keeps its decoded canvas in step).
 * A Set of callbacks, not an import, so this module stays free of the lazy UV editor.
 * @type {Set<(object: any, slot: number, dataURL: string|null, texture: any) => void>} */
const mapListeners = new Set();
/** @param {(object: any, slot: number, dataURL: string|null, texture: any) => void} fn @returns {() => boolean} */
export function onMapApplied(fn) {
	mapListeners.add(fn);
	return () => mapListeners.delete(fn);
}
/** @param {any} object @param {number} slot @param {string|null} dataURL @param {any} texture */
function tellMapListeners(object, slot, dataURL, texture) {
	for (const fn of mapListeners) {
		try {
			fn(object, slot, dataURL, texture);
		} catch (error) {
			console.log(error);
		}
	}
}

/**
 * Apply (or remove, with null) a texture dataURL to one material SLOT of an
 * object. The dataURL is kept in material.userData so the UI can show a
 * thumbnail. UV2: `slot` addresses a material ARRAY (an imported .obj/.mtl, a
 * merged mesh); omitted means slot 0, which for a single-material object is
 * exactly the old behaviour — so older peers' slot-less messages still land.
 *
 * 40-image: `source` is the content HASH of the Explorer image the texture was made from,
 * kept on `userData.mapSource` so saving that image in the Image editor can find every
 * material showing it. Any write WITHOUT one (a paint stroke, an undo, a file picked from
 * disk, an older peer) drops the link: the texture is no longer known to be that image,
 * and a later save must not paint over it.
 * @param {any} object @param {string | null} dataURL @param {number} [slot] @param {string | null} [source]
 */
export function applyMap(object, dataURL, slot = 0, source = null) {
	const material = mapMaterialAt(object, slot);
	if (!material || !('map' in material)) return;
	// only an embedded image: this address is handed to an image loader, an <img> and a canvas, here
	// and (re-broadcast) on every peer, so anything else would make each of them request it
	if (dataURL != null && !isLocalImageUrl(dataURL)) return;
	if (source && dataURL != null) material.userData.mapSource = String(source);
	else delete material.userData.mapSource;
	if (dataURL == null) {
		material.map?.dispose();
		material.map = null;
		delete material.userData.mapDataUrl;
		material.needsUpdate = true;
		pokeScene();
		tellMapListeners(object, slot, null, null);
		return;
	}
	// set synchronously so the UI thumbnail appears immediately
	material.userData.mapDataUrl = dataURL;
	// capture the OUTGOING sampler state now: the load callback runs after we would
	// have disposed it, and the new texture must inherit flipY/wrap/repeat or an
	// imported texture is re-mapped by the replacement (see TEXTURE_PARAMS)
	const previous = material.map;
	const inherit = previous && {
		...Object.fromEntries(TEXTURE_PARAMS.map((k) => [k, previous[k]])),
		repeat: previous.repeat?.clone?.(),
		offset: previous.offset?.clone?.(),
		center: previous.center?.clone?.()
	};
	new THREE.TextureLoader().load(dataURL, (texture) => {
		capTextureImage(texture); // a 2048 texture from a desktop peer is redrawn at this device's cap
		texture.colorSpace = THREE.SRGBColorSpace;
		if (inherit) copyTextureParams(inherit, texture);
		adoptTexTransform(material, texture); // 72 LK1: the material's tiling reaches a map set after it
		material.map?.dispose();
		material.map = texture;
		material.needsUpdate = true;
		fillCopiesMadeWhileLoading(material, dataURL, texture);
		pokeScene();
		// only while it is still the slot's map: a newer applyMap may have landed first
		if (material.userData.mapDataUrl === dataURL) tellMapListeners(object, slot, dataURL, texture);
	});
}

/**
 * A copy made while a map was still loading (a duplicate right after the texture was set: on a peer the duplicate
 * message can land before the image has decoded) cloned the material with the map's data URL and no map, and drew
 * white. When the map lands every such copy gets its own texture of it.
 * @param {any} material the one the load was for @param {string} dataURL @param {any} texture
 */
function fillCopiesMadeWhileLoading(material, dataURL, texture) {
	get(objectsGroup)?.traverse?.((/** @type {any} */ node) => {
		for (const m of materialsOf(node)) {
			if (!m || m === material || m.map || m.userData?.mapDataUrl !== dataURL) continue;
			m.map = texture.clone();
			m.needsUpdate = true;
		}
	});
}

/** Downscale an image file to maxSize px and encode as a compact dataURL
 * (exported since 17-D2 — the OBJ/.mtl import path reuses it for its textures)
 * @param {File | Blob} file @param {number} maxSize @param {number} [quality] */
export async function downscaleImage(file, maxSize, quality = 0.8) {
	const bitmap = await createImageBitmap(file);
	const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(bitmap.width * scale));
	canvas.height = Math.max(1, Math.round(bitmap.height * scale));
	canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
	const webp = canvas.toDataURL('image/webp', quality);
	// browsers without webp encoding fall back to png silently
	return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.85);
}

/**
 * 40-image (F13, the user's image-large report): the texture is DOWNSCALED to 1024 px
 * whatever comes in, so refusing a big file at 8 MB refused photos the path was already
 * built to shrink. The only limit left is a decode-safety one — a file this size is not
 * an image a phone can decode at all.
 */
export const MAX_TEXTURE_SOURCE_BYTES = 64 * 1024 * 1024;
/** the longest side a texture is stored at on a phone, tablet or Quest (the dataURL rides the wire and every save);
 *  desktop stores up to 2048 (textureCap.js, localTextureMaxSide) */
export const TEXTURE_MAX_SIDE = TEXTURE_CAP_SMALL;
export { localTextureMaxSide };

/**
 * A picked image as the inline URL a texture stores: size check, HEIC decode, downscale. Null = refused,
 * with the reason already toasted. 72 LK1: maps that hold numbers ask for a higher quality.
 * 64-2d: `lossless` = PNG at up to 2048 px with no smoothing (encodeLossless) — sprites.
 * @param {File | Blob} file @param {number} [quality] @param {boolean} [lossless] @returns {Promise<string | null>}
 */
export async function decodeTextureFile(file, quality = 0.8, lossless = false) {
	if (file.size > MAX_TEXTURE_SOURCE_BYTES) {
		showToast(
			'That image is too big to read (' +
				Math.round(file.size / 1048576) +
				' MB). Save it smaller first'
		);
		return null;
	}
	// 46-media H1: a HEIC photo picked straight into a texture slot is decoded first (heic.js) —
	// createImageBitmap cannot read one outside Safari, and the wire carries the JPEG's pixels
	const decoded = await heicToJpegFile(file, { onError: showToast });
	if (!decoded) return null;
	try {
		// 64-2d: the lossless encoder is a lazy leaf (only a sprite texture needs it)
		return lossless ? await (await import('./sprite2d/losslessImage.js')).encodeLossless(decoded) : await downscaleImage(decoded, localTextureMaxSide(), quality);
	} catch (error) {
		console.log(error);
		showToast('Could not read the image file');
		return null;
	}
}

/**
 * Set one image file as the texture of MANY objects (17-D1) and replicate.
 * The file is decoded and downscaled ONCE and the resulting dataURL applied per
 * uuid — same per-object history entry and `objectparams` message as the
 * single-object path, so nothing new goes on the wire. Decoding once is also the
 * robust order: re-reading the same File per object is both wasteful and
 * unreliable (the third `createImageBitmap` of one picked file can reject).
 * UV2: `slot` picks the material slot, so a multi-material mesh is no longer
 * refused — it used to toast "not supported yet" and skip.
 * 40-image: `opts.source` = the content hash of the Explorer image `file` holds (see applyMap).
 * 64-2d: `opts.lossless` = PNG, no smoothing (decodeTextureFile); absent = on when any target is a
 * sprite, so the map picker and an Explorer drop keep pixel art crisp with no path of their own.
 * @param {string[]} uuids @param {File | Blob} file @param {number} [slot] @param {{source?: string | null, lossless?: boolean}} [opts]
 * @returns {Promise<number>} how many were textured
 */
export async function setObjectsTexture(uuids, file, slot = 0, opts = {}) {
	const source = opts.source ? String(opts.source) : null;
	const lossless = opts.lossless ?? uuids.some((uuid) => !!objectOf(uuid)?.userData?.sprite);
	const dataURL = await decodeTextureFile(file, 0.8, lossless);
	if (!dataURL) return 0;
	let applied = 0;
	let missingSlot = 0;
	// 105-slots LINK: a linked slot's other holders take the same image, as ONE undo step with these
	/** @type {[string, number][]} */
	const linked = [];
	const seen = new Set(uuids.map((u) => u + ':' + slot));
	for (const uuid of uuids)
		for (const h of linkedOthers(objectOf(uuid), slot)) {
			const key = h.object.uuid + ':' + h.index;
			if (!seen.has(key)) (seen.add(key), linked.push([h.object.uuid, h.index]));
		}
	const batch = linked.length > 0 && !historyBatchOpen();
	if (batch) beginHistoryBatch();
	try {
		for (const [uuid, at, mine] of [
			...uuids.map((u) => [u, slot, true]),
			...linked.map(([u, s]) => [u, s, false])
		]) {
			const object = objectOf(/** @type {string} */ (uuid));
			const material = mapMaterialAt(object, /** @type {number} */ (at));
			if (!material) {
				if (mine && object?.material) missingSlot++;
				continue;
			}
			recordMaterialChange(
				/** @type {string} */ (uuid),
				'map',
				null,
				material.userData?.mapDataUrl ?? null,
				dataURL,
				/** @type {number} */ (at)
			);
			applyMap(object, dataURL, /** @type {number} */ (at), source);
			broadcast({
				type: 'objectparams',
				parameter: 'map',
				uuid: uuid,
				map: dataURL,
				...(at ? { slot: at } : {}),
				// additive: an older peer ignores it, and a message without it drops the link
				...(source ? { source } : {})
			});
			if (mine) applied++;
		}
	} finally {
		if (batch) endHistoryBatch('Texture (shared material)');
	}
	if (missingSlot) showToast('That object has no material slot ' + slot);
	return applied;
}

/** Set an image file as the object's texture and replicate
 * @param {string} uuid @param {File | Blob} file @param {number} [slot] @param {{source?: string | null, lossless?: boolean}} [opts] */
export async function setObjectTexture(uuid, file, slot = 0, opts = {}) {
	await setObjectsTexture([uuid], file, slot, opts);
}

/**
 * 40-image: every material slot in the scene whose texture was made from the library image
 * with this content hash — what a save in the Image editor re-textures.
 * @param {string} hash @returns {{uuid: string, slot: number}[]}
 */
export function texturesFromSource(hash) {
	const want = String(hash ?? '');
	/** @type {{uuid: string, slot: number}[]} */
	const out = [];
	if (!want) return out;
	get(objectsGroup)?.traverse?.((/** @type {any} */ node) => {
		materialsOf(node).forEach((/** @type {any} */ m, /** @type {number} */ slot) => {
			if (m?.userData?.mapSource === want && m.userData.mapDataUrl)
				out.push({ uuid: node.uuid, slot });
		});
	});
	return out;
}

/**
 * 40-image: name the library image a texture already IS, without re-encoding it (the Image
 * editor imported a texture that had no source). The texture is unchanged, so no history
 * entry; the message carries the same pixels plus the link so every peer agrees.
 * @param {string} uuid @param {number} slot @param {string} hash
 */
export function linkTextureSource(uuid, slot, hash) {
	const object = objectOf(uuid);
	const material = materialAt(object, slot);
	const url = mapPreviewUrl(material);
	if (!material || !url || !hash) return false;
	material.userData.mapSource = String(hash);
	broadcast({
		type: 'objectparams',
		parameter: 'map',
		uuid,
		map: url,
		...(slot ? { slot } : {}),
		source: String(hash)
	});
	return true;
}

/** @param {string} uuid @param {number} [slot] */
export function removeObjectTexture(uuid, slot = 0) {
	linkedEdit(
		objectOf(uuid),
		slot,
		() => removeObjectTextureOne(uuid, slot),
		(other, otherSlot) => removeObjectTextureOne(other, otherSlot),
		'Remove texture'
	);
}

/** @param {string} uuid @param {number} slot */
function removeObjectTextureOne(uuid, slot) {
	const object = objectOf(uuid);
	if (!object) return;
	const material = mapMaterialAt(object, slot);
	if (!material) return;
	const previous = material.userData?.mapDataUrl ?? null;
	if (previous) recordMaterialChange(uuid, 'map', null, previous, null, slot);
	applyMap(object, null, slot);
	broadcast({
		type: 'objectparams',
		parameter: 'map',
		uuid: uuid,
		map: null,
		...(slot ? { slot } : {})
	});
}

/**
 * A fresh material of `type` carrying over what the old one had that the new type can show: color, emissive, the
 * maps (and their data-URLs / library source), transparency, wireframe and the shared numeric params.
 * @param {any} old @param {string} type @param {any} object
 */
function rebuildAsType(old, type, object) {
	/** @type {any} */
	const fresh = new /** @type {any} */ (THREE)[type]();
	if (old && !Array.isArray(old)) {
		if (old.color && fresh.color) fresh.color.copy(old.color);
		if (old.emissive && fresh.emissive) fresh.emissive.copy(old.emissive);
		if ('map' in fresh && old.map) {
			fresh.map = old.map;
			fresh.userData.mapDataUrl = old.userData?.mapDataUrl;
			if (old.userData?.mapSource) fresh.userData.mapSource = old.userData.mapSource;
		}
		carryMapSlots(old, fresh, object); // 72 LK1: normal, roughness, metalness, emissive, AO + tiling
		fresh.transparent = old.transparent;
		if ('wireframe' in fresh && old.wireframe !== undefined) fresh.wireframe = old.wireframe;
		// carry shared numeric params only where the TARGET type has them
		for (const key of SHARED_MATERIAL_PARAMS) {
			if (key in fresh && key in old && typeof old[key] === 'number') fresh[key] = old[key];
		}
	}
	return fresh;
}

/**
 * 105-slots: a replaced slot material keeps the slot — its name, and its id written explicitly (the new instance has
 * a new uuid) with the off flag beside it.
 * @param {any} old @param {any} fresh
 */
export function keepSlotIdentity(old, fresh) {
	fresh.name = old.name ?? '';
	fresh.userData.slot = { ...(old.userData?.slot ?? {}), id: slotIdOf(old) };
	return fresh;
}

/**
 * Switch the material type, carrying over color/map/opacity so peers do not
 * lose them (the old behavior recreated a default material on the receivers).
 * 105-slots: `slot` on a multi-slot object rebuilds that entry only (id, name and maps kept) as ONE `materials`
 * commit, which a peer on the previous release applies too. Absent / 0 on a single-material object = as before.
 * @param {string} uuid @param {string} type @param {boolean} replicate @param {number} [slot]
 */
export function switchMaterialType(uuid, type, replicate = true, slot = 0) {
	if (!replicate) return switchMaterialTypeOne(uuid, type, false, slot);
	linkedEdit(
		objectOf(uuid),
		slot,
		() => switchMaterialTypeOne(uuid, type, true, slot),
		(other, otherSlot) => switchMaterialTypeOne(other, type, true, otherSlot),
		'Material type'
	);
}

/** @param {string} uuid @param {string} type @param {boolean} replicate @param {number} slot */
function switchMaterialTypeOne(uuid, type, replicate, slot) {
	const object = objectOf(uuid);
	if (!object || !MATERIAL_TYPES.includes(type)) return;
	if (isMultiMaterial(object)) {
		const old = materialAt(object, slot);
		if (!old) return;
		if (old.type === type) return;
		const build = (/** @type {any[]} */ materials) => {
			const fresh = keepSlotIdentity(old, rebuildAsType(old, type, object));
			fresh.userData.tpEdited = true; // 59 T1
			materials[slot] = fresh;
			return { materials };
		};
		if (replicate) commitMaterialList(uuid, build);
		else {
			// a `material` message with a slot (no build sends one; the list message is the carrier): apply here only
			const materials = materialsOf(object).slice();
			build(materials);
			object.material = materials;
			syncSlotDraw(object);
			pokeScene();
		}
		return;
	}
	if (slot) return; // a slot that does not exist on a single-material object
	const old = object.material;
	// 141.17: the WHOLE old material for undo, not just its type (copied, or its maps held, by typeSwitchEntry)
	const before =
		replicate && old && !Array.isArray(old) && old.type !== type ? captureTypeSide(object) : null;
	const fresh = rebuildAsType(old, type, object);
	// 105-slots: a one-material object's slot data (its link) survives the new instance
	if (old && !Array.isArray(old) && old.userData?.slot)
		fresh.userData.slot = { ...old.userData.slot };
	object.material = fresh;
	fresh.needsUpdate = true;
	// 59 T1: a material changed in the app survives a Replace model (modelReplace's override rule)
	fresh.userData.tpEdited = true;
	// D2: this is the ONE material op that REPLACES the instance rather than writing into
	// it, so it is the one that would silently break a share — every other edit reaches
	// the sharers for free by being a write to the material they hold. Hand them the new
	// one too, or the next reconcile would put the OLD material back on this object.
	for (const other of fanTargets(uuid)) {
		const node = objectOf(other);
		if (node && !Array.isArray(node.material)) node.material = fresh;
	}
	// 26-B: one poke for the whole op, never `objectsGroup.update` per call site
	pokeScene();
	if (before) {
		recordEntry({
			kind: 'material',
			uuid,
			param: 'type',
			...typeSwitchEntry(before, captureTypeSide(object), type)
		});
		autoKeyMaterial(uuid);
	}
	if (replicate)
		broadcast({ type: 'objectparams', parameter: 'material', uuid: uuid, material: type });
}

/**
 * 141.17 follow-up: one side of a type switch's undo entry, taken at that moment. Everything but the image data is
 * copied at once (toJSON hands out the live userData); the image data (`images[].url`, and `mapDataUrls`, which
 * repeats it for the UI) stays as the strings serialization just made, next to the TextureSource of each map whose
 * pixels cannot change (what is already loaded), for typeSwitchEntry to copy or hold.
 * @param {any} object
 */
function captureTypeSide(object) {
	const { images, mapDataUrls, ...rest } = materialsPayload(object);
	/** @type {Map<string, any>} */
	const sources = new Map();
	for (const material of listOwnOf(object))
		for (const value of Object.values(material))
			if (value?.isTexture && value.source?.uuid && fixedPixels(value.source.data))
				sources.set(value.source.uuid, value.source);
	// the material JSON repeats the picture a third time (userData.mapDataUrl): taken out before the copy, kept as is
	const userDataUrls = rest.materials.map((/** @type {any} */ m) => m.userData?.mapDataUrl ?? null);
	const copy = structuredClone({
		...rest,
		materials: rest.materials.map((/** @type {any} */ m) => {
			if (!m.userData?.mapDataUrl) return m;
			const { mapDataUrl, ...userData } = m.userData;
			return { ...m, userData };
		})
	});
	return { rest: copy, images, mapDataUrls, userDataUrls, sources };
}

/**
 * put each material's userData.mapDataUrl back into a payload copy @param {any} payload @param {(string | null)[]} urls
 */
function withUserDataUrls(payload, urls) {
	urls.forEach((url, i) => {
		if (url && payload.materials[i])
			payload.materials[i].userData = { ...payload.materials[i].userData, mapDataUrl: url };
	});
	return payload;
}

/**
 * Can these pixels never change in place? A decoded image or bitmap cannot; a canvas can (102 M6 paints a map on one)
 * and so can a DataTexture's array, so those are held as the url the switch serialized, never as a live source.
 * @param {any} data
 */
function fixedPixels(data) {
	return (
		(typeof HTMLImageElement !== 'undefined' && data instanceof HTMLImageElement) ||
		(typeof ImageBitmap !== 'undefined' && data instanceof ImageBitmap)
	);
}

/**
 * 141.17 follow-up: the before / after states of a type switch's undo entry. The image data is what makes a textured
 * entry big: two materials each carrying it three times (images, mapDataUrls, the material's userData), ~6x the picture. While the whole entry stays under the history
 * snapshot cap (SNAPSHOT_LIMIT, 5 MB) it is kept as a plain payload. Over the cap the entry leaves the image data
 * out and HOLDS each map by reference instead (its TextureSource and its mapDataUrl strings, all already loaded), so
 * the step costs no copy of the picture and is never dropped (a map whose pixels can change is held as the url the
 * switch serialized: right, at the cost of that string). Undo / redo serializes a held source again
 * (typeSwitchPayload); the `materials` message it sends has the same shape either way.
 * @param {ReturnType<typeof captureTypeSide>} before @param {ReturnType<typeof captureTypeSide>} after @param {string} type
 */
function typeSwitchEntry(before, after, type) {
	const chars = (/** @type {ReturnType<typeof captureTypeSide>} */ c) =>
		JSON.stringify(c.rest).length +
		JSON.stringify(c.images).length +
		JSON.stringify(c.mapDataUrls).length +
		JSON.stringify(c.userDataUrls).length;
	const bytes = chars(before) + chars(after);
	/** @param {ReturnType<typeof captureTypeSide>} c */
	const side = (c) => {
		if (bytes <= SNAPSHOT_LIMIT)
			return {
				materials: withUserDataUrls(
					{ ...c.rest, images: c.images, mapDataUrls: c.mapDataUrls },
					c.userDataUrls
				)
			};
		/** @type {Map<string, any>} a Map: held, so it stays out of any JSON measure of the entry */
		const held = new Map([
			['mapDataUrls', c.mapDataUrls],
			['userDataUrls', c.userDataUrls]
		]);
		for (const image of c.images) held.set(image.uuid, c.sources.get(image.uuid) ?? image.url);
		return {
			materials: {
				...c.rest,
				images: c.images.map((/** @type {any} */ image) => ({ uuid: image.uuid }))
			},
			held
		};
	};
	return {
		before: { value: before.rest.materials[0]?.type, ...side(before) },
		after: { value: type, ...side(after) },
		bytes
	};
}

/**
 * 141.17 follow-up: the `materials` payload of a type switch's undo state: the copy, or the copy with its held maps
 * serialized again (the same {materials, textures, images, mapDataUrls, mapSources, groups} a switch sends).
 * @param {any} state
 */
export function typeSwitchPayload(state) {
	if (!state.held) return state.materials;
	const payload = structuredClone(state.materials);
	payload.images = payload.images.map((/** @type {any} */ image) => {
		const held = state.held.get(image.uuid);
		return { uuid: image.uuid, url: held?.isTextureSource ? held.toJSON().url : held };
	});
	payload.mapDataUrls = state.held.get('mapDataUrls');
	return withUserDataUrls(payload, state.held.get('userDataUrls'));
}

/**
 * 141.17: undo / redo of a one-material type switch puts the recorded material back whole (every value, its maps, its
 * userData), as a `materials` message peers already apply. Like the switch itself it REPLACES the instance, so the
 * objects sharing it get the same new one (D2, see switchMaterialTypeOne).
 * @param {any} object @param {any} payload
 */
function restoreTypeSwitch(object, payload) {
	applyMaterials(object, payload, true);
	const material = object.material;
	if (!material || Array.isArray(material)) return;
	material.needsUpdate = true;
	for (const other of fanTargets(object.uuid)) {
		const node = objectOf(other);
		if (node && !Array.isArray(node.material)) node.material = material;
	}
}

/**
 * Set an object's base material color and replicate + record (the missing
 * counterpart to setMaterialParam — color previously lived inline in the
 * Properties picker and vrControls; both can call this now).
 * 105-slots: on a multi-slot object the colour of `slot` travels as `materialParam` key `color` (never the `color`
 * message: its receiver assumes one material).
 * @param {string} uuid @param {string} hex @param {boolean} replicate @param {number} [slot]
 */
export function setObjectColor(uuid, hex, replicate = true, slot = 0) {
	const object = objectOf(uuid);
	if (isMultiMaterial(object)) {
		setMaterialParam(uuid, 'color', hex, replicate, slot);
		return;
	}
	if (slot) return; // a slot that does not exist on a single-material object
	if (replicate)
		return linkedEdit(
			object,
			0,
			() => setObjectColorOne(uuid, hex, true),
			(other, otherSlot) => setMaterialParam(other, 'color', hex, true, otherSlot),
			'Colour'
		);
	if (!slot) setObjectColorOne(uuid, hex, false);
}

/** the one-material colour write @param {string} uuid @param {string} hex @param {boolean} replicate */
function setObjectColorOne(uuid, hex, replicate) {
	const object = objectOf(uuid);
	const material = object?.material;
	if (!material || Array.isArray(material) || !material.color) return;
	const before = '#' + material.color.getHexString();
	material.color.set(hex);
	material.needsUpdate = true;
	material.userData.tpEdited = true; // 59 T1 (see switchMaterialType)
	pokeScene();
	if (replicate) {
		recordMaterialChange(uuid, 'color', null, before, hex);
		broadcast({ type: 'color', uuid: uuid, color: hex });
	}
}

/**
 * Set a single material parameter (roughness, metalness, shininess, wireframe, ...)
 * 105-slots: `slot` picks the material of a slot list (absent on the wire when 0, so a single-material message is
 * byte-unchanged).
 * @param {string} uuid @param {string} key @param {any} value @param {boolean} replicate @param {number} [slot]
 */
export function setMaterialParam(uuid, key, value, replicate = true, slot = 0) {
	if (!replicate) return setMaterialParamOne(uuid, key, value, false, slot);
	return linkedEdit(
		objectOf(uuid),
		slot,
		() => setMaterialParamOne(uuid, key, value, true, slot),
		(other, otherSlot) => setMaterialParamOne(other, key, value, true, otherSlot),
		'Material: ' + key
	);
}

/** @param {string} uuid @param {string} key @param {any} value @param {boolean} replicate @param {number} slot */
function setMaterialParamOne(uuid, key, value, replicate, slot) {
	const object = objectOf(uuid);
	const material = materialAt(object, slot);
	if (!material || !(key in material)) return false;
	// 55: one check for every way in (a local edit, undo, a replicated message): a key this app knows,
	// with a value of the right kind — never a texture slot handed a string
	const checked = checkMaterialParam(material, key, value, {
		texture: !replicate || value?.isTexture === true
	});
	if (!checked.ok) {
		console.warn('material parameter refused: ' + checked.error);
		return false;
	}
	value = checked.value;
	// a texture never travels in this message (applyMap's path carries images)
	if (replicate && value?.isTexture) replicate = false;
	// Color-typed params (emissive, ...) travel as a hex string and are applied
	// through .set() on both sides, so they replicate + undo like any other.
	const current = material[key];
	const isColor = !!(current && current.isColor);
	const before = isColor ? '#' + current.getHexString() : current;
	if (replicate) recordMaterialChange(uuid, 'materialParam', key, before, value, slot);
	if (isColor) material[key].set(value);
	else material[key] = value;
	material.needsUpdate = true;
	material.userData.tpEdited = true; // 59 T1 (see switchMaterialType)
	pokeScene();
	if (replicate) {
		broadcast({
			type: 'objectparams',
			parameter: 'materialParam',
			uuid: uuid,
			key: key,
			value: value,
			...(slot ? { slot } : {})
		});
	}
	return true;
}

// ---- map slots, the receive side (materialMaps.js writes them) ----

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
export function receiveNormalStrength(data) {
	const object = objectOf(data.uuid);
	applyNormalStrength(materialAt(object, data.slot ?? 0), object, Number(data.value));
}
