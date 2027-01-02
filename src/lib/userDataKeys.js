// fix-autosave-stamp: which `__` userData keys may leave this machine. A LEAF: imports nothing.
//
// A leading `__` has meant "the app's own, not the author's" since the first one (`__uuid`, autosave's
// export stamp). Some of those keys are REAL STATE that a save, the wire and an export carry on purpose;
// the rest are runtime scratch written onto a live object for a moment (a hover scale, a fade's base
// value, the old export stamp), and any serialiser that ran in that moment wrote the scratch into a file
// or onto the wire. The serialisers drop every `__` key that is NOT on this list.
//
// THE LIST is every `__` key a real feature stores and means to keep, found by grepping src/ (and the
// modules + scenes repos, which store none):
//   object    __localOnly       a viewer's local (draft) object; rides toJSON/GLTF ON PURPOSE (objectPermissions)
//             __waterVisual     the water runtime's own surface/trigger/overlay meshes: the marker is how
//             __fluidVisual     saves, picking and physics skip them; kept so a copy that slipped into
//             __textPathVisual  a tree is still recognised as a visual and never treated as content
//             __helper          joint lines and the agent avatar: same reason
//   geometry  __topo            the stored face partition (meshTopology); MUST survive saves and GLTF
//             __parts           named parts (meshParts, 110): names + a bitmask per triangle; MUST survive saves,
//                               GLTF and the wire like __topo (1.92 int: the scrubber had stripped them)
//             __edges           K9 edge marks (meshTopology, fw-mesh-kernel): crease / seam / sharp per marked edge;
//                               saves + GLTF; peers get them only through meshgeo's `edges` field (like __parts)
//             __bakeCh          the baked lightmap's UV channel. Its owner strips it before every
//                               serialiser itself (bakeApply's toJSON guard + park hook); kept here so
//                               this list never fights that module about its own key
//   material  __jiggleClone     a jiggle material clone (sceneSchema inventory lists it)
// DROPPED (runtime scratch, never meant to be saved): `__uuid` (autosave's export stamp, which now rides
// the exporter's node hook instead of the live object, so a live `__uuid` can only be a stale copy from
// an older build or peer), `__plugScale` (a VR patch plug's hover scale), `__fadeCast` / `__fadeBase`
// (near-avatar fading), and any `__` key a module invents. A module that needs a key to persist names it
// without the leading `__`.
//
// The INBOUND side is unchanged: sceneSchema still accepts `__uuid`, so a file or a peer from an older
// build loads exactly as before.

/** @type {ReadonlySet<string>} */
export const KEPT_DUNDER_KEYS = new Set([
	'__localOnly',
	'__waterVisual',
	'__fluidVisual',
	'__textPathVisual',
	'__helper',
	'__topo',
	'__parts',
	'__edges',
	'__bakeCh',
	'__jiggleClone'
]);

/** @param {string} key */
/** kept in saves and exports but NOT sent inside object JSON to peers (1.92 int): named parts reach peers only through
 * #787's reviewed meshgeo partNames / partBits path, so no new wire path opens without a security read */
export const WIRE_DROPPED_KEYS = new Set(['__parts', '__edges']);

/** @param {string} key */
export function isDroppedKey(key) {
	return key.startsWith('__') && !KEPT_DUNDER_KEYS.has(key);
}

/**
 * The userData a serialiser may write: the SAME object when nothing is dropped (the common case costs a
 * key scan), else a shallow copy without the dropped keys. Never mutates its argument — toJSON hands the
 * LIVE userData out by reference.
 * @param {any} userData @param {boolean} [wire] also drop WIRE_DROPPED_KEYS (an outbound peer message) @returns {any}
 */
export function scrubUserData(userData, wire = false) {
	if (!userData || typeof userData !== 'object' || Array.isArray(userData)) return userData;
	let out = null;
	for (const key of Object.keys(userData)) {
		if (!isDroppedKey(key) && !(wire && WIRE_DROPPED_KEYS.has(key))) continue;
		out ??= { ...userData };
		delete out[key];
	}
	return out ?? userData;
}

/** @param {any} holder a JSON node with an optional `userData` (written in place; the holder is the serialiser's own) @param {boolean} [wire] */
function scrubHolder(holder, wire = false) {
	if (!holder || typeof holder !== 'object' || !holder.userData) return;
	const clean = scrubUserData(holder.userData, wire);
	if (clean === holder.userData) return;
	if (Object.keys(clean).length) holder.userData = clean;
	else delete holder.userData; // toJSON omits an empty userData, so the scrubbed shape matches
}

/**
 * Drop the scratch keys from an `Object3D.toJSON()` result IN PLACE and return it: every node of the
 * object tree, every geometry and every material. The containers are the serialiser's own fresh
 * objects; the userData inside them is live and is replaced, never edited.
 * @template T
 * @param {T} json @param {boolean} [wire] an outbound peer message (drops WIRE_DROPPED_KEYS too) @returns {T}
 */
export function scrubObjectJSON(json, wire = false) {
	const j = /** @type {any} */ (json);
	if (!j || typeof j !== 'object') return json;
	/** @type {any[]} */
	const stack = j.object ? [j.object] : [];
	while (stack.length) {
		const node = stack.pop();
		scrubHolder(node, wire);
		if (Array.isArray(node?.children)) for (const c of node.children) stack.push(c);
	}
	for (const list of [j.geometries, j.materials]) if (Array.isArray(list)) for (const entry of list) scrubHolder(entry, wire);
	if (runtimeClip.size && Array.isArray(j.materials)) for (const entry of j.materials) scrubClip(entry);
	return json;
}

// section-cut: a material a section cut clips holds the cut's planes (and clipShadows on) only while the
// runtime runs (sectionCuts.js); no save, wire message or copy keeps them. uuid -> the author's clipShadows.
/** @type {Map<string, boolean>} */
const runtimeClip = new Map();

/** sectionCuts.js: a material starts (clipShadows given) or stops (undefined) being clipped at runtime.
 * @param {string} uuid @param {boolean | undefined} clipShadows */
export function noteRuntimeClip(uuid, clipShadows) {
	if (typeof uuid !== 'string') return;
	if (clipShadows === undefined) runtimeClip.delete(uuid);
	else runtimeClip.set(uuid, clipShadows);
}

/** @param {any} entry a material JSON */
function scrubClip(entry) {
	if (!entry || typeof entry.uuid !== 'string' || !runtimeClip.has(entry.uuid)) return;
	delete entry.clippingPlanes;
	entry.clipShadows = runtimeClip.get(entry.uuid);
}

/**
 * The wire half: an outbound message whose `element` is an object JSON (`object` and anything else that
 * carries one), or a `batch` of them, scrubbed. Returns the payload itself; only the element's userData
 * holders are replaced.
 * @param {any} payload @returns {any}
 */
export function scrubOutbound(payload) {
	if (!payload || typeof payload !== 'object') return payload;
	if (payload.type === 'batch' && Array.isArray(payload.items)) {
		for (const item of payload.items) scrubOutbound(item);
		return payload;
	}
	if (payload.element && typeof payload.element === 'object' && payload.element.object) scrubObjectJSON(payload.element, true);
	return payload;
}

/** @param {any} extras a GLTF `extras` (the exporter's own JSON copy, so edited in place) @returns {any} */
function scrubExtras(extras) {
	if (!extras || typeof extras !== 'object' || Array.isArray(extras)) return extras;
	for (const key of Object.keys(extras)) if (isDroppedKey(key)) delete extras[key];
	return Object.keys(extras).length ? extras : undefined;
}

/** @param {any} def @param {string} [key] */
function scrubDef(def, key = 'extras') {
	if (!def || !(key in def)) return;
	const clean = scrubExtras(def[key]);
	if (clean === undefined) delete def[key];
}

/**
 * The GLTF half: register a plugin on a GLTFExporter that drops the scratch keys from the `extras` the
 * exporter copied out of node, mesh-primitive (geometry) and material userData. Returns the exporter.
 * Register it BEFORE a plugin that adds its own extras (withUuidExtras), which then lands after it.
 * @template T
 * @param {T} exporter @returns {T}
 */
export function withoutScratchUserData(exporter) {
	/** @type {any} */ (exporter).register(() => ({
		/** @param {any} _object @param {any} nodeDef */
		writeNode(_object, nodeDef) {
			scrubDef(nodeDef);
		},
		/** @param {any} _mesh @param {any} meshDef */
		writeMesh(_mesh, meshDef) {
			scrubDef(meshDef);
			if (Array.isArray(meshDef?.primitives)) for (const p of meshDef.primitives) scrubDef(p);
		},
		/** @param {any} _material @param {any} materialDef */
		async writeMaterialAsync(_material, materialDef) {
			scrubDef(materialDef);
		}
	}));
	return exporter;
}

/**
 * autosave's uuid carry: every exported node below `root` gets `extras.__uuid = object.uuid`, written by
 * the exporter's own node hook into the exporter's own JSON. The SAME bytes the old stamp produced (the
 * object's userData, then `__uuid`), so the restore and every older build read them unchanged — but the
 * live object is never written, so nothing that serialises the scene during the (async) export can see
 * it. A stale `__uuid` already in the extras is overwritten in place, as the stamp did.
 * @template T
 * @param {T} exporter @param {any} root the exported root (not stamped: the restore never read it)
 * @returns {T}
 */
export function withUuidExtras(exporter, root) {
	/** @type {any} */ (exporter).register(() => ({
		/** @param {any} object @param {any} nodeDef */
		writeNode(object, nodeDef) {
			if (object === root || !nodeDef) return;
			nodeDef.extras = { ...(nodeDef.extras ?? {}), __uuid: object.uuid };
		}
	}));
	return exporter;
}

/**
 * The id a saved `__uuid` stamp restores, or null when the stamp is not a usable id (not a string,
 * empty, or too long): the object then keeps the fresh id its loader gave it.
 * @param {unknown} saved @returns {string | null}
 */
export function savedUuid(saved) {
	return typeof saved === 'string' && saved.length > 0 && saved.length <= 64 ? saved : null;
}
