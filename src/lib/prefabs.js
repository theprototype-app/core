import { parseCheckedObject } from './loadGuard.js';
import * as THREE from 'three';
import { renderOffscreen } from './render/offscreen.js';
import { writable, get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../stores/sceneStore';
import { peers, showToast, inspectorClose } from '../stores/appStore';
import { parkPosesAtBase } from './flowRuntime';
import { recordObjectPresence, beginHistoryBatch, endHistoryBatch } from './history';
import { patch as audioPatch, addCablesRemapped } from './audioPatch';
import { selectObject } from './objectActions';
import { parkEditOverlays, stripEditOverlays } from './editOverlays';
import { draftsInSelection, isDraftUuid, liftLocalObjects, noteLocalObjectsExcluded } from './objectPermissions';
import { idbGet, idbPut, idbDelete } from './idb';
import { storedList } from './storedList.js';
import { stampElementKeys, linkNode, linkRoot, elementKey, prefabPivot } from './prefabSync';
import { graphOf } from '../stores/flowStore';
import { serializeNode, serializeEdge } from './nodesHandler';
import { objectToJSON } from './slotGroups.js'; // 105: one serializer for slot groups
import { hasAnimatedImport, animatedImportPayload, animatedImportKind, animatedImportEntry, applyObjectFile, recordAnimatedImport, sendAnimatedImport } from './animatedImports';

// Personal prefab library: save any object/group as a reusable asset
// (ObjectLoader snapshot + rendered thumbnail) in IndexedDB. The library is
// LOCAL by design — instantiated copies replicate like any other object.

/** @type {import('svelte/store').Writable<any[]>} [{id, name, createdAt, thumbnail, element,
 *   rev?, graphs?, folder?, tags?}] — 37 R4: `rev` counts element changes (absent = 0),
 *   `graphs` the objects' flow graphs keyed by element node key, `folder`/`tags` the
 *   Library's own organisation (prefabLibrary.js) */
export const prefabs = writable([]);

const KEY = 'prefabs-v1';
const library = storedList({ key: KEY, store: prefabs, channel: 'tp-prefabs' });

export async function loadPrefabs() {
	if (typeof indexedDB === 'undefined') return;
	try {
		await library.load(); // once; one that failed is tried again the next time
	} catch (error) {
		console.log('prefabs load failed', error);
	}
}

async function persist() {
	try {
		await library.save();
	} catch (error) {
		console.log('prefabs persist failed', error);
		showToast('Could not save the prefab library');
	}
}

// ---- 37 R4: revisions ---------------------------------------------------------------
// An instance remembers the REVISION it was placed from, because an override is "what this
// instance changed relative to what it got" — so an update needs the element the instance
// was made from, not just the one before the edit. The older elements live under their own
// idb key per prefab (one read per update, never in the in-memory list), newest REV_KEEP.

const REV_KEEP = 8;
/** @param {string} id */
const revKey = (id) => 'prefab-revs-v1:' + id;

/** Keep `entry`'s CURRENT bytes as its revision before they are replaced. @param {any} entry */
async function keepRevision(entry) {
	if (!entry?.id || !entry.element) return;
	try {
		/** @type {Record<string, any>} */
		const revs = (await idbGet(revKey(entry.id))) ?? {};
		revs[entry.rev ?? 0] = { element: entry.element, graphs: entry.graphs ?? null };
		const keep = Object.keys(revs)
			.map(Number)
			.sort((a, b) => b - a)
			.slice(0, REV_KEEP);
		/** @type {Record<string, any>} */
		const out = {};
		for (const r of keep) out[r] = revs[r];
		await idbPut(revKey(entry.id), out);
	} catch (error) {
		console.log('prefab revision keep failed', error);
	}
}

/**
 * The element (and graphs) a prefab had at `rev` — the current one, a kept older one, or
 * null when it is no longer known.
 * @param {string} id @param {number} rev
 * @returns {Promise<{element: any, graphs: any}|null>}
 */
export async function prefabRevision(id, rev) {
	const entry = prefabById(id);
	if (!entry) return null;
	if ((entry.rev ?? 0) === rev) return { element: entry.element, graphs: entry.graphs ?? null };
	try {
		const revs = await idbGet(revKey(id));
		return revs?.[rev] ?? null;
	} catch {
		return null;
	}
}

/**
 * The objects' flow graphs, keyed by the element node key they will travel under — the
 * same `{nodes, edges}` payload a `.tpnode` carries, so a prefab's logic is a node group
 * like any other (37 R4: "a prefab can carry its graph group").
 * @param {any} element a STAMPED element @param {Record<string, string>} liveToElement
 * @returns {Record<string, {nodes: any[], edges: any[]}>|null}
 */
function captureGraphs(element, liveToElement) {
	/** @type {Record<string, string>} */
	const keyOf = {};
	const walk = (/** @type {any} */ n) => {
		keyOf[n.uuid] = elementKey(n);
		for (const c of n.children ?? []) walk(c);
	};
	walk(element.object);
	/** @type {Record<string, {nodes: any[], edges: any[]}>} */
	const graphs = {};
	for (const [live, el] of Object.entries(liveToElement)) {
		const graph = graphOf(live);
		if (!graph || (!graph.nodes?.length && !graph.edges?.length) || !keyOf[el]) continue;
		graphs[keyOf[el]] = { nodes: graph.nodes.map(serializeNode), edges: graph.edges.map(serializeEdge) };
	}
	return Object.keys(graphs).length ? graphs : null;
}

/** Key a freshly built element for prefab `id` and capture its graphs.
 * @param {{element: any, liveToElement: Record<string, string>}} snap @param {string} id */
function finishElement(snap, id) {
	stampElementKeys(snap.element, id);
	return captureGraphs(snap.element, snap.liveToElement);
}

/** Small offscreen render of the snapshot @param {any} element */
function renderThumbnail(element) {
	try {
		const scene = new THREE.Scene();
		scene.add(new THREE.HemisphereLight(0xffffff, 0x444466, 2.5));
		const clone = parseCheckedObject(element, 'library', 'prefab');
		clone.position.set(0, 0, 0);
		scene.add(clone);
		const box = new THREE.Box3().setFromObject(clone);
		const size = Math.max(box.getSize(new THREE.Vector3()).length(), 0.5);
		const center = box.getCenter(new THREE.Vector3());
		const camera = new THREE.PerspectiveCamera(40, 1, size / 100, size * 10);
		camera.position.copy(center).add(new THREE.Vector3(size * 0.7, size * 0.55, size * 0.9));
		camera.lookAt(center);
		// 101 F3: the shared off-screen renderer (one WebGL context for every thumbnail)
		return renderOffscreen(128, 128, (renderer) => {
			renderer.render(scene, camera);
			return renderer.domElement.toDataURL('image/webp', 0.7);
		}, { release: scene });
	} catch (error) {
		console.log('prefab thumbnail failed', error);
		return null;
	}
}

const PREFAB_LIMIT = 5_000_000;

/**
 * 23-D2: the cables INTERNAL to a set of subtrees, with their ends rewritten through
 * `remap` (original uuid -> the uuid the element carries). Cables crossing the boundary
 * are dropped, deliberately: half a cable is not a thing, and re-attaching to whatever
 * object happens to share a uuid later would be worse.
 * @param {Record<string, string>} remap every uuid inside the selection -> its element uuid
 */
function cablesWithin(remap) {
	return get(audioPatch).cables
		.filter((cable) => remap[cable.from.uuid] && remap[cable.to.uuid])
		.map((cable) => ({ from: { uuid: remap[cable.from.uuid], port: cable.from.port }, to: { uuid: remap[cable.to.uuid], port: cable.to.port }, gain: cable.gain }));
}
/** stamp the captured cables onto the serialized element's root userData - the ELEMENT,
 * never the live object (its userData replicates) @param {any} element @param {any[]} cables */
function stampCables(element, cables) {
	if (!cables.length || !element?.object) return;
	element.object.userData = { ...(element.object.userData ?? {}), cables };
}

/**
 * 80a D2: a prefab is a file — a draft in the selection (or inside a selected group) stays out of
 * it, said once ("N drafts not included — share first?"); a selection of drafts only makes none.
 * @param {string[]} uuids @param {string} [name] @param {any} [opts]
 */
function buildPrefabElement(uuids, name, opts = {}) {
	const all = (uuids ?? []).filter(Boolean);
	const drafts = draftsInSelection(all);
	if (!drafts) return buildAtRest(all, name, opts);
	noteLocalObjectsExcluded(drafts);
	const list = all.filter((uuid) => !isDraftUuid(uuid));
	if (!list.length) return null;
	const lift = liftLocalObjects();
	try {
		return buildAtRest(list, name, opts);
	} finally {
		lift.restore();
	}
}

/** Built from the authored poses, as a scene save is: never from the frame a playing clip or motion happens to show.
 * @param {string[]} uuids @param {string} [name] @param {any} [opts] */
function buildAtRest(uuids, name, opts) {
	const compose = () => {
		for (const uuid of uuids) get(objectsGroup)?.getObjectByProperty('uuid', uuid)?.updateWorldMatrix(true, true);
	};
	const unpose = parkPosesAtBase();
	try {
		compose();
		return buildPrefabElementInner(uuids, name, opts);
	} finally {
		unpose();
		compose();
	}
}

/**
 * 21-H2: the serialized snapshot behind every prefab write — ONE object by uuid, or a
 * MULTI-selection baked into a holder group (U-2). Extracted so "Update from selection"
 * cannot drift from "Save as prefab": they are the same bytes by construction, and the
 * size refusal lives in exactly one place.
 * @param {string[]} uuids @param {string=} name
 * @param {{keepUuids?: boolean}} [opts]
 * @returns {{element: any, name: string, liveToElement: Record<string, string>}|null}
 */
function buildPrefabElementInner(uuids, name, opts = {}) {
	const group = get(objectsGroup);
	const list = (uuids ?? []).filter(Boolean);
	if (!list.length) return null;
	if (list.length === 1) {
		const object = group?.getObjectByProperty('uuid', list[0]);
		if (!object) return null;
		// a prefab is a serialize like any other: saving the object you are editing
		// baked the mesh-edit WIREFRAME into the library entry, and every instance
		// spread it to peers from then on (editOverlays.js)
		const unpark = parkEditOverlays(object);
		/** @type {any} */
		let element;
		try {
			// toJSON reads the matrix the last render composed — compose it now, or a move
			// made since the last frame never reaches the prefab
			object.updateMatrixWorld(true);
			element = objectToJSON(object);
		} finally {
			unpark();
		}
		if (JSON.stringify(element).length > PREFAB_LIMIT) {
			showToast('Object is too large for a prefab (>5 MB)');
			return null;
		}
		// toJSON keeps the uuids, so the remap is the identity over the subtree
		/** @type {Record<string, string>} */
		const identity = {};
		object.traverse((/** @type {any} */ node) => (identity[node.uuid] = node.uuid));
		stampCables(element, cablesWithin(identity));
		return { element, name: name || object.name || object.type, liveToElement: identity };
	}
	const holder = new THREE.Group();
	holder.name = name || 'Group';
	/** clone(true) mints fresh uuids, so the cable capture needs original -> clone
	 * @type {Record<string, string>} */
	const remap = {};
	// the holder sits at the selection's pivot and its children are placed relative to it: a holder
	// left at the origin kept the scene offset, so a dropped prefab's gizmo sat metres from its meshes
	const pivot = prefabPivot(list.map((uuid) => group?.getObjectByProperty('uuid', uuid)).filter(Boolean));
	for (const uuid of list) {
		const object = group?.getObjectByProperty('uuid', uuid);
		if (!object) continue;
		const clone = object.clone(true);
		/** @type {any[]} */
		const originals = [];
		object.traverse((/** @type {any} */ node) => originals.push(node));
		let i = 0;
		clone.traverse((/** @type {any} */ node) => {
			if (originals[i]) remap[originals[i].uuid] = node.uuid;
			i++;
		});
		stripEditOverlays(clone); // clone(true) copies the edit wireframe with it
		// R22 round 11: KEEP THE SOURCE UUIDS when the caller asks. three's clone() mints
		// fresh ones, which is right for a snapshot nobody has to correlate with anything —
		// but a .tpscene prefab has to hand its objects their own flow graphs, shader graphs
		// and clips back on instantiation, and those documents are keyed by uuid. Without
		// this the map is empty and the format silently loses exactly what it was chosen for.
		if (opts.keepUuids) {
			/** @type {string[]} */
			const from = [];
			object.traverse((/** @type {any} */ node) => from.push(node.uuid));
			let at = 0;
			clone.traverse((/** @type {any} */ node) => (node.uuid = from[at++] ?? node.uuid));
		}
		object.updateWorldMatrix(true, false);
		clone.matrix.copy(object.matrixWorld);
		clone.matrix.decompose(clone.position, clone.quaternion, clone.scale);
		clone.position.sub(pivot);
		holder.add(clone);
	}
	if (!holder.children.length) return null;
	holder.position.copy(pivot);
	holder.updateMatrixWorld(true);
	const element = objectToJSON(holder);
	stampCables(element, cablesWithin(remap));
	if (JSON.stringify(element).length > PREFAB_LIMIT) {
		showToast('Selection is too large for a prefab (>5 MB)');
		return null;
	}
	return { element, name: holder.name, liveToElement: remap };
}

/** Save an object (by uuid) into the prefab library @param {string} uuid @param {string=} name */
export async function savePrefab(uuid, name) {
	const snap = buildPrefabElement([uuid], name);
	if (!snap) return null;
	const id = crypto.randomUUID();
	const graphs = finishElement(snap, id);
	const rig = await rigOf(uuid, snap.name);
	const entry = {
		id,
		name: snap.name,
		createdAt: Date.now(),
		thumbnail: renderThumbnail(snap.element),
		element: snap.element,
		...(graphs ? { graphs } : {}),
		...(rig ? { rig } : {})
	};
	prefabs.update((list) => [...list, entry]);
	await persist();
	showToast('Prefab saved to your library');
	return entry;
}

/**
 * 108 C1 — A CHARACTER PREFAB KEEPS ITS RIG. The snapshot (`element`) of a rigged import is a still mesh: ObjectLoader
 * cannot carry an AnimationClip, and a placed snapshot used to be a plain object with no bytes, so no clip, pose or
 * states graph ever played on it. A prefab of ONE rigged character now also keeps the model's ORIGINAL FILE in the
 * Library by content hash (as an import does) and the save entry of its root without the bytes (clip refs, humanoid
 * config, states graph, constraints, the clip it plays); placing it parses that file as an ordinary animated import,
 * so every peer, a 1.84 one included, receives the ordinary `objectfile`. The snapshot stays beside it (thumbnail,
 * preview, drop-at-the-cursor) and is the fallback: no file = a still copy, said in a toast, never an error.
 * @param {string[]} uuids @param {string} name @returns {Promise<{hash: string, kind: string, data: any} | null>}
 */
export async function prefabRigFor(uuids, name) {
	return uuids?.length === 1 ? rigOf(uuids[0], name) : null;
}

/** the Library name of a character's model file @param {any} name @param {any} kind */
const rigFileName = (name, kind) =>
	String(name || 'Character').replace(/\.(glb|gltf|fbx|vrm)$/i, '') + (kind === 'fbx' ? '.fbx' : kind === 'vrm' ? '.vrm' : '.glb');

/** @param {string} uuid @param {string} name */
async function rigOf(uuid, name) {
	if (!uuid || !hasAnimatedImport(uuid)) return null;
	const root = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	const bytes = /** @type {any} */ (animatedImportPayload(uuid));
	const entry = root ? animatedImportEntry(root) : null;
	if (!root || !bytes || !entry) return null;
	const kind = animatedImportKind(uuid);
	try {
		const { addItemFromBytes } = await import('./explorer');
		const item = await addItemFromBytes(bytes, rigFileName(name || root.name, kind));
		if (!item?.hash) return null;
		const { uuid: _u, name: _n, pos: _p, rot: _r, scale: _s, parent: _pa, bytes: _b, ...data } = entry;
		return { hash: item.hash, kind, data };
	} catch (error) {
		console.log('prefab rig file failed', error);
		return null;
	}
}

/** 108 C1: the rigs still being put back on placed character prefabs @type {Set<Promise<any>>} */
const rigJobs = new Set();

/** 108 C1: wait for every placed character prefab to hold its rig (a tool answers after, inside its own undo step) */
export async function prefabRigsSettled() {
	await Promise.all([...rigJobs]);
}

/**
 * Put the rig back on a placed character prefab: the still copy `twin` (added locally only, never sent) is replaced at
 * its own uuid and pose by the parsed file, recorded as ONE animimport undo step and sent as `objectfile`.
 * @param {any} prefab @param {any} twin
 */
async function placeRig(prefab, twin) {
	/** @type {any} */
	const peer = get(peers);
	const still = (/** @type {string} */ why) => {
		if (!twin.parent) return null;
		recordObjectPresence('create', twin);
		if (peer) peer.send({ type: 'object', element: objectToJSON(twin) });
		showToast('"' + (prefab.name || 'Prefab') + '" was placed as a still copy: ' + why);
		return twin;
	};
	/** where the still copy was, once it is taken out @type {any} */
	let lifted = null;
	try {
		const { itemByHash, itemBlob } = await import('./explorer');
		const item = itemByHash(prefab.rig.hash);
		const blob = item ? await itemBlob(item.id) : null;
		if (!blob) return still('its rig file is no longer in your Library');
		const buffer = await blob.arrayBuffer();
		const parent = twin.parent;
		if (!parent) return null; // gone meanwhile (a scene switch)
		const { uuid, name } = twin;
		/** @type {Record<string, any>} the prefab link the instance keeps (37 R4) */
		const link = {};
		for (const [k, v] of Object.entries(twin.userData ?? {})) if (k.startsWith('prefab')) link[k] = v;
		const data = prefab.rig.data ?? {};
		const pose = { pos: twin.position.toArray(), rot: [twin.rotation.x, twin.rotation.y, twin.rotation.z], scale: twin.scale.toArray() };
		parent.remove(twin);
		lifted = parent;
		await applyObjectFile({ ...data, uuid, name, kind: prefab.rig.kind, buffer, ...pose, userData: { ...(data.userData ?? {}), ...link }, ...(parent !== get(objectsGroup) ? { parent: parent.uuid } : {}) });
		const root = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
		if (!root) {
			parent.add(twin);
			return still('its rig file could not be read');
		}
		pokeScene();
		recordAnimatedImport(root);
		if (peer) sendAnimatedImport(peer, root);
		selectObject(uuid, !get(inspectorClose));
		return root;
	} catch (error) {
		console.log('prefab rig failed', error);
		if (lifted && !get(objectsGroup)?.getObjectByProperty('uuid', twin.uuid)) lifted.add(twin);
		return still('its rig file could not be read');
	}
}

/** Save a MULTI-selection as ONE prefab: clone every member (baking world
 * transform so layout is preserved) into a temp group, snapshot that (U-2).
 * @param {string[]} uuids @param {string=} name */
export async function savePrefabSelection(uuids, name) {
	if (!uuids || uuids.length <= 1) return savePrefab(uuids?.[0], name);
	const snap = buildPrefabElement(uuids, name);
	if (!snap) return null;
	const id = crypto.randomUUID();
	const graphs = finishElement(snap, id);
	const entry = {
		id,
		name: snap.name,
		createdAt: Date.now(),
		thumbnail: renderThumbnail(snap.element),
		element: snap.element,
		...(graphs ? { graphs } : {})
	};
	prefabs.update((list) => [...list, entry]);
	await persist();
	showToast('Prefab saved to your library');
	return entry;
}

/**
 * 21-H2: re-save an EXISTING prefab from a selection — same id, same NAME, new bytes.
 * The id is the identity every card, drag payload and preview key uses, so an update
 * has to write through it rather than mint a second entry beside the first (which is
 * what calling savePrefabSelection again would do).
 * @param {string} id @param {string[]} uuids
 * @param {{toast?: boolean}} [opts] `toast: false` when the CALLER reports it — 21-I3's
 *   instant update reports with an Undo action, and two toasts for one act is noise.
 */
export async function updatePrefab(id, uuids, opts = {}) {
	const entry = get(prefabs).find((p) => p.id === id);
	if (!entry) return null;
	const snap = buildPrefabElement(uuids, entry.name);
	if (!snap) return null;
	const graphs = finishElement(snap, id);
	await keepRevision(entry); // 37 R4: the instances placed from it still need it
	const next = {
		...entry,
		element: snap.element,
		graphs,
		thumbnail: renderThumbnail(snap.element),
		updatedAt: Date.now(),
		rev: (entry.rev ?? 0) + 1
	};
	if (!graphs) delete next.graphs;
	// 108 C1: the rig follows the update (one rigged character), and leaves with it
	const rig = uuids?.length === 1 ? await rigOf(uuids[0], entry.name) : null;
	if (rig) next.rig = rig;
	else delete next.rig;
	prefabs.update((list) => list.map((p) => (p.id === id ? next : p)));
	await persist();
	if (opts.toast !== false) showToast(`Updated "${entry.name}" from the selection`);
	return next;
}

/**
 * 21-I3 — THE BYTES OF ONE PREFAB, captured so a caller can put them back.
 *
 * Locked answer 6: an instant "Update from selection" reports with an **Undo** that
 * belongs to the TOAST and must never enter the scene history stack, because Ctrl+Z is
 * expected to undo viewport changes and nothing else. So this is deliberately NOT a
 * history kind and there is no `recordEntry` anywhere near it — the caller holds the
 * snapshot in a closure for as long as its toast lives, and when the toast goes so does
 * the ability to undo. That is the honest lifetime for a library edit that is not part
 * of the scene.
 *
 * `element` is plain JSON and `thumbnail` a dataURL string, so the snapshot is a value:
 * nothing it points at can be mutated out from under it.
 * @param {string} id
 * @returns {{id: string, element: any, graphs: any, rig?: any, thumbnail: string|null, updatedAt: number|null}|null}
 */
export function prefabSnapshot(id) {
	const entry = prefabById(id);
	if (!entry?.element) return null;
	return {
		id,
		element: entry.element,
		graphs: entry.graphs ?? null,
		rig: entry.rig ?? null,
		thumbnail: entry.thumbnail ?? null,
		updatedAt: entry.updatedAt ?? null
	};
}

/**
 * Put a `prefabSnapshot` back — the Undo half. Keeps the entry's CURRENT name (a rename
 * between the update and the undo is a different edit, and reverting it too would be
 * undoing something nobody asked about).
 *
 * 37 R4: putting old bytes back is a NEW revision, never a step back in the count —
 * instances updated in between were placed from the revision being replaced, and their
 * overrides are measured against it.
 * @param {{id: string, element: any, graphs?: any, rig?: any, thumbnail: string|null, updatedAt: number|null}|null} snap
 */
export async function restorePrefabBytes(snap) {
	if (!snap?.id || !snap.element) return null;
	const entry = prefabById(snap.id);
	if (!entry) return null; // deleted in the meantime — nothing to restore into
	await keepRevision(entry);
	const next = {
		...entry,
		element: snap.element,
		graphs: snap.graphs ?? null,
		thumbnail: snap.thumbnail,
		updatedAt: snap.updatedAt,
		rev: (entry.rev ?? 0) + 1
	};
	if (!next.graphs) delete next.graphs;
	if (snap.rig) next.rig = snap.rig;
	else if (snap.rig === null) delete next.rig;
	if (next.updatedAt === null) delete next.updatedAt; // it had never been updated
	prefabs.update((list) => list.map((p) => (p.id === snap.id ? { ...next, name: p.name } : p)));
	await persist();
	return next;
}

/** @param {string} id */
export function prefabById(id) {
	return get(prefabs).find((p) => p.id === id) ?? null;
}

/**
 * 24-C1: a second prefab record with the same snapshot (a deep copy of the element
 * JSON, the thumbnail carried over, a file-format prefab keeps its bytes) under a fresh
 * id and the copy name. Prefabs are local records, so nothing replicates.
 * @param {string} id @returns {Promise<any | null>}
 */
export async function duplicatePrefab(id) {
	const source = prefabById(id);
	if (!source?.element) return null;
	const names = get(prefabs).map((p) => String(p.name || ''));
	const stem = String(source.name || 'Prefab').replace(/ copy( \d+)?$/i, '');
	let name = stem + ' copy';
	for (let n = 2; names.some((x) => x.toLowerCase() === name.toLowerCase()); n++) name = stem + ' copy ' + n;
	const entry = {
		...source,
		id: crypto.randomUUID(),
		name,
		createdAt: Date.now(),
		element: JSON.parse(JSON.stringify(source.element)),
		...(source.graphs ? { graphs: JSON.parse(JSON.stringify(source.graphs)) } : {})
	};
	delete entry.updatedAt;
	delete entry.rev; // a new prefab: its instances start at revision 0
	prefabs.update((list) => [...list, entry]);
	await persist();
	return entry;
}

/**
 * 21-H2: the stored prefab JSON as a LIVE THREE tree — **never added to the scene**.
 *
 * ONE seam, deliberately, because the preview and the GLTF export are not two features:
 * a prefab is not an Explorer item, so `ModelPreview` (which resolves an item id to a
 * blob) could not show one, and the exporter needs the very same parse. Fresh uuids on
 * every node, exactly as `instantiatePrefab` does — nothing is added here, but the
 * export TRAVERSES this tree and a uuid colliding with a live object is a trap waiting
 * for the first thing that looks one up.
 * @param {string} id @returns {any|null}
 */
export function prefabObject(id) {
	const entry = prefabById(id);
	if (!entry?.element) return null;
	/** @type {any} */
	let object;
	try {
		object = parseCheckedObject(entry.element, 'library', 'prefab');
	} catch (error) {
		console.log('prefab parse failed', error);
		return null;
	}
	stripEditOverlays(object); // heals a prefab an older build saved mid-session
	object.traverse((/** @type {any} */ node) => (node.uuid = crypto.randomUUID()));
	object.name = entry.name;
	return object;
}

/**
 * 21-H2: a prefab's FACTS for the Properties pane — what it holds, and when it was
 * saved. Parses through `prefabObject`, so the numbers describe the same tree the
 * preview draws and the export writes. `objects` counts the root as well (it is a real
 * node in the tree, and for a single-mesh prefab "1 object" is the honest answer).
 * @param {string} id
 */
export function prefabFacts(id) {
	const entry = prefabById(id);
	if (!entry) return null;
	const object = prefabObject(id);
	let objects = 0;
	let meshes = 0;
	let tris = 0;
	let verts = 0;
	object?.traverse((/** @type {any} */ node) => {
		objects++;
		if (node.isMesh && node.geometry) {
			meshes++;
			const count = node.geometry.attributes?.position?.count ?? 0;
			verts += count;
			tris += node.geometry.index ? node.geometry.index.count / 3 : count / 3;
		}
	});
	return {
		name: entry.name,
		createdAt: entry.createdAt ?? null,
		updatedAt: entry.updatedAt ?? null,
		objects,
		meshes,
		tris: Math.round(tris),
		verts
	};
}

/**
 * R22 round 11 — the element a caller wants for a chosen FORMAT.
 *
 * A byte-backed prefab keeps its snapshot BESIDE the file rather than instead of it: the
 * thumbnail, the 3D preview, the facts block, the VR sleeve and the drop-at-the-cursor
 * placement all read `element`, and every one of them would go blank for the new formats
 * otherwise. The bytes exist for the two things a snapshot cannot do — hand the file back
 * in its own format, and travel to the Library without being converted.
 * @param {string[]} uuids @param {string=} name @param {{keepUuids?: boolean}} [opts]
 */
export function prefabElementFor(uuids, name, opts) {
	return buildPrefabElement(uuids, name, opts);
}

/** 37 R4: key an element built through `prefabElementFor` for the record `id` it will be
 * stored under, and capture its objects' graphs — the saveAs path's half of finishElement.
 * @param {{element: any, liveToElement: Record<string, string>}} snap @param {string} id */
export function finishPrefabElement(snap, id) {
	return finishElement(snap, id);
}

/** The offscreen render, exposed so a byte-backed prefab gets the same picture.
 * @param {any} element */
export function prefabThumbnail(element) {
	return renderThumbnail(element);
}

/**
 * Store a prefab record built elsewhere (see $lib/saveAs). One write path, so the size
 * refusal, the persist and the toast cannot drift between the formats.
 * @param {{name: string, element: any, id?: string, graphs?: any, thumbnail?: string|null, format?: string, bytes?: any, rig?: any}} spec
 */
export async function addPrefabRecord(spec) {
	if (!spec?.element) return null;
	const id = spec.id ?? crypto.randomUUID();
	// a record built elsewhere may not be keyed yet (stamping twice is a no-op)
	stampElementKeys(spec.element, id);
	const entry = {
		id,
		name: spec.name || 'Prefab',
		createdAt: Date.now(),
		thumbnail: spec.thumbnail ?? renderThumbnail(spec.element),
		element: spec.element,
		...(spec.graphs ? { graphs: spec.graphs } : {}),
		...(spec.rig ? { rig: spec.rig } : {}), // 108 C1
		...(spec.format && spec.format !== 'snapshot' ? { format: spec.format, bytes: spec.bytes } : {})
	};
	prefabs.update((list) => [...list, entry]);
	await persist();
	return entry;
}

/** Add a prefab instance to the scene (fresh uuids), replicated + undoable.
 * @param {any} prefab @param {any=} position optional spawn point (group-local) */
export function instantiatePrefab(prefab, position) {
	const group = get(objectsGroup);
	if (!group) return null;
	let object;
	try {
		object = parseCheckedObject(prefab.element, 'library', 'prefab');
	} catch (error) {
		console.log('prefab parse failed', error);
		showToast('This prefab could not be loaded');
		return null;
	}
	stripEditOverlays(object); // heals a prefab an older build saved mid-session
	// 23-D2: the cables the element carries come back under the fresh uuids, and R22
	// round 11's document carry wants the same map - the re-uuid traverse is the hook for
	// both, so it falls out of one loop. MERGE NOTE: the map stays release/next's Map
	// (carryPrefabDocuments reads it that way); addCablesRemapped takes a plain record, so
	// it is handed one at the call site rather than changing either contract.
	/** @type {Map<string, string>} the saved uuid -> the fresh one, for the carries below */
	const uuidMap = new Map();
	// 37 R4: a library prefab's instance is LINKED to it — every node keyed so an update
	// can find it again. A snapshot that is not a library record (a VR sleeve slot) is not.
	const linked = !!prefab.id && !!prefabById(prefab.id);
	/** @type {Record<string, string>} element key -> fresh uuid (the graph carry) */
	const freshByKey = {};
	object.traverse((node) => {
		const fresh = crypto.randomUUID();
		uuidMap.set(node.uuid, fresh);
		freshByKey[elementKey(node)] = fresh;
		if (linked) linkNode(node, prefab.id);
		else if (node.userData?.prefabKey !== undefined) {
			node.userData = { ...node.userData };
			delete node.userData.prefabKey;
		}
		node.uuid = fresh;
	});
	if (linked) linkRoot(object, prefab.id, prefab.rev ?? 0);
	const cables = Array.isArray(object.userData?.cables) ? object.userData.cables : [];
	// the snapshot stays in the LIBRARY, not on the instance - and ObjectLoader hands the
	// parsed object the element's userData by REFERENCE, so the copy comes first or the
	// delete would strip the library entry itself (the second instantiate came back uncabled)
	if (object.userData?.cables) {
		object.userData = { ...object.userData };
		delete object.userData.cables;
	}
	object.name = prefab.name;
	if (position) object.position.copy(position);
	// 108 C1: a character prefab lands as the still copy HERE only, at once (the drop is at the cursor, VR gets its
	// object back); placeRig swaps in the parsed rig at the same uuid, records and sends it
	if (prefab.rig?.hash) {
		object.userData = { ...object.userData };
		for (const k of ['clipRefs', 'animGraph', 'clipsOff', 'character']) delete object.userData[k]; // the rig brings its own
		group.add(object);
		pokeScene();
		const job = placeRig(prefab, object).finally(() => rigJobs.delete(job));
		rigJobs.add(job);
		if (prefab.graphs) void carryPrefabGraphs(prefab.graphs, freshByKey);
		return object;
	}
	// the objects and their cables are ONE act, so one undo takes the whole rig back
	if (cables.length) beginHistoryBatch();
	try {
		group.add(object);
		pokeScene();
		recordObjectPresence('create', object);
		/** @type {any} */
		const peer = get(peers);
		if (peer) peer.send({ type: 'object', element: objectToJSON(object) });
		if (cables.length) addCablesRemapped(cables, Object.fromEntries(uuidMap));
	} finally {
		if (cables.length) endHistoryBatch('Prefab ' + (prefab.name || ''));
	}
	// 41 G2: a placed prefab is a CREATION — selected, the Inspector only follows if it is open
	selectObject(object.uuid, !get(inspectorClose));
	// R22 round 11: a .tpscene prefab carries what glTF and a bare snapshot cannot — the
	// objects' flow graphs, shader graphs and authored clips. The OBJECTS are already in
	// the scene (synchronously, so the drop lands at the cursor and VR still gets its
	// object back); the documents follow, because reading the zip is async and holding
	// the placement up for it would be the wrong trade.
	if (prefab.format === 'tpscene' && prefab.bytes) void carryPrefabDocuments(prefab, uuidMap);
	else if (prefab.graphs) void carryPrefabGraphs(prefab.graphs, freshByKey);
	return object;
}

/**
 * 37 R4: a snapshot prefab's own flow graphs, installed on the fresh objects. The object's
 * create entry owns the lifecycle (copyGraphFrom's own rule), so nothing records here.
 * @param {Record<string, any>} graphs @param {Record<string, string>} freshByKey
 */
async function carryPrefabGraphs(graphs, freshByKey) {
	try {
		const { copyGraphFrom } = await import('./flowGraphs');
		for (const [key, graph] of Object.entries(graphs)) if (freshByKey[key]) copyGraphFrom(graph, freshByKey[key]);
	} catch (error) {
		console.log('prefab graphs failed', error);
	}
}

/**
 * The second half of a .tpscene prefab. Dynamic import on purpose: sessions.js pulls the
 * zip library and the whole save machinery, and a prefab library has no business paying
 * for that until somebody instantiates one of these.
 * @param {any} prefab @param {Map<string, string>} uuidMap
 */
async function carryPrefabDocuments(prefab, uuidMap) {
	if (!uuidMap.size) return;
	try {
		const { readSessionZip } = await import('./sessions');
		const { copyGraphFrom } = await import('./flowGraphs');
		const { copyShaderGraphsOf } = await import('./shaderGraph');
		const { copyAnimationsFrom } = await import('./animationPreview');
		const payload = await readSessionZip(prefab.bytes);
		if (!payload) return;
		let carried = 0;
		for (const [from, to] of uuidMap) {
			if (payload.graphs?.[from]) (copyGraphFrom(payload.graphs[from], to), carried++);
			carried += copyShaderGraphsOf(payload.shaderGraphs, from, to); // 105-slot-shaders: + its slot documents
			if (payload.animations?.[from]) (copyAnimationsFrom(payload.animations[from], to), carried++);
		}
		if (carried) showToast('Restored ' + carried + ' saved document' + (carried === 1 ? '' : 's') + ' with the prefab');
	} catch (error) {
		console.log('prefab documents failed', error);
	}
}

/** @param {string} id */
export async function removePrefab(id) {
	prefabs.update((list) => list.filter((p) => p.id !== id));
	await persist();
	idbDelete(revKey(id)).catch(() => {});
}

/**
 * 37 R4: rewrite records in place (folders, tags) — ONE write path for the Library's own
 * organisation, so the persist cannot drift. `fn` returns the new record or undefined to
 * leave it alone. @param {(p: any) => any} fn
 */
export async function patchPrefabs(fn) {
	prefabs.update((list) => list.map((p) => fn(p) ?? p));
	await persist();
}

/** @param {string} id @param {string} name */
export async function renamePrefab(id, name) {
	if (!name) return;
	prefabs.update((list) => list.map((p) => (p.id === id ? { ...p, name } : p)));
	await persist();
}

/**
 * JSON string for sharing a prefab as a file. A character's `rig` names its model file; `rigFile` (base64) puts the file in
 * too, see `exportPrefabFile`. @param {any} prefab @param {string} [rigFile]
 */
export function exportPrefab(prefab, rigFile) {
	return JSON.stringify({
		name: prefab.name,
		element: prefab.element,
		...(prefab.graphs ? { graphs: prefab.graphs } : {}),
		...(prefab.rig ? { rig: { ...prefab.rig, ...(rigFile ? { file: rigFile } : {}) } } : {})
	});
}

/** The same with a character's model file inside, so it is a character on another device too @param {any} prefab */
export async function exportPrefabFile(prefab) {
	if (!prefab?.rig?.hash) return exportPrefab(prefab);
	const { itemByHash, itemBlob } = await import('./explorer');
	const item = itemByHash(prefab.rig.hash);
	const blob = item ? await itemBlob(item.id) : null;
	if (!blob) {
		showToast('"' + (prefab.name || 'Prefab') + '" is exported as a still copy: its rig file is no longer in your Library');
		return exportPrefab(prefab);
	}
	const { bytesToBase64 } = await import('./terrainPaintCore.js');
	return exportPrefab(prefab, bytesToBase64(new Uint8Array(await blob.arrayBuffer())));
}

/**
 * The rig row of a prefab file: its model goes into the Library, the row keeps the hash. Its settings may not say which
 * object, parent or bytes they are for: placing the prefab does. @param {any} rig @param {string} name
 */
async function readRig(rig, name) {
	if (!rig || typeof rig.hash !== 'string' || !['gltf', 'fbx', 'vrm'].includes(rig.kind)) return null;
	const { uuid: _u, name: _n, parent: _p, replace: _r, override: _o, buffer: _bu, bytes: _b, ...data } = rig.data && typeof rig.data === 'object' ? rig.data : {};
	let hash = rig.hash;
	if (rig.file) {
		const [{ addItemFromBytes }, { base64ToBytes }] = await Promise.all([import('./explorer'), import('./terrainPaintCore.js')]);
		const bytes = base64ToBytes(rig.file);
		const item = bytes?.length ? await addItemFromBytes(/** @type {ArrayBuffer} */ (bytes.buffer), rigFileName(name, rig.kind)) : null;
		if (!item?.hash) return null;
		hash = item.hash;
	}
	return { hash, kind: rig.kind, data };
}

/** Import a previously exported prefab @param {string} json */
export async function importPrefab(json) {
	try {
		const parsed = JSON.parse(json);
		if (!parsed?.element) throw new Error('not a prefab file');
		const id = crypto.randomUUID();
		stampElementKeys(parsed.element, id);
		const rig = await readRig(parsed.rig, parsed.name).catch((error) => (console.log('prefab rig file failed', error), null));
		const entry = {
			id,
			name: parsed.name || 'Imported prefab',
			createdAt: Date.now(),
			thumbnail: renderThumbnail(parsed.element),
			element: parsed.element,
			...(parsed.graphs && typeof parsed.graphs === 'object' ? { graphs: parsed.graphs } : {}),
			...(rig ? { rig } : {})
		};
		prefabs.update((list) => [...list, entry]);
		await persist();
		return entry;
	} catch (error) {
		console.log('prefab import failed', error);
		showToast('Not a valid prefab file');
		return null;
	}
}
