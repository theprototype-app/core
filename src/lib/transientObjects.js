// 21-B B7 — TRANSIENT OBJECTS: scene content that exists only while the world runs.
//
// A spawner makes real, replicated objects, and every one of them would otherwise be
// permanent: recorded in the undo stack, written into every .tpscene, carried by every
// autosave and inherited by every late joiner. Forty crates from one key press is then
// forty objects a user has to delete by hand, and a crash mid-run leaves them in the
// snapshot for good.
//
// `userData.transient` is the whole mechanism. It rides toJSON and GLTF extras exactly
// like `__uuid` and `__localOnly`, so nothing new has to carry it — but the flag alone is
// not enough, because "which paths does per-object state travel on" has FOUR answers in
// this codebase and they do not share a serializer: the wire, sessions/.tpscene, autosave
// and undo. This module is the one place that answers all four for this flag:
//
//   the wire       — the initiator broadcasts `duplicate` with `transient: true` and the
//                    applier stamps it (additive: an older peer ignores the field and
//                    keeps an ordinary copy, which is the honest degradation — it will
//                    simply outlive the run on that peer)
//   sessions       — `buildSessionPayload` filters them out of `objects`
//   autosave       — the GLTF export leaves them out of an EXPORT VIEW of the group
//                    (exportView.js; a hide would rely on GLTFExporter's onlyVisible
//                    default, and a local hide is a delete for every late joiner — the
//                    documented trap, backwards). fix-autosave-stamp-2: they used to be
//                    DETACHED from the live group across the async export, so a sync in
//                    that window missed them and a delete in it was undone by the re-add
//   undo           — the creator passes `history: false`; nothing here is recorded, and
//                    `removeTransientObjects` deliberately does NOT record either
//
// A LEAF on purpose (svelte/store + the two stores): sessions, autosave and physics all
// reach it, and any of those edges through objectActions/history would be a cycle.

import { get } from 'svelte/store';
import { objectsGroup, globalScene, pokeScene } from '../stores/sceneStore';
import { peers } from '../stores/appStore';

/** @param {any} object */
export function isTransient(object) {
	return !!object?.userData?.transient;
}

/** Stamp an object (and, for a group, only the root — the flag is about the whole
 * object's lifetime, and the tree travels with its root).
 * @param {any} object @param {string} [sourceUuid] 31: the template it copies */
export function markTransient(object, sourceUuid) {
	if (!object) return;
	object.userData.transient = true;
	// 31 (Stars Room S4): which object this is a COPY of. Derived on both sides of the
	// `duplicate` message (the receiver knows the source uuid too), so nothing new travels;
	// it lets a graph written for the template reach its copies (flowRuntime's selector walk).
	if (typeof sourceUuid === 'string' && sourceUuid) {
		object.userData.spawnedFrom = sourceUuid;
		copiesOf.set(object.uuid, sourceUuid);
	}
}

/** 31: copy uuid -> template uuid. A map, because the flow runtime asks per EVENT (a hit, a
 * hover) and a scene walk per question would be the cost; pruned when a copy is removed.
 * @type {Map<string, string>} */
const copiesOf = new Map();

/** 31: the template a transient copy was made from, or null @param {string} uuid @returns {string | null} */
export function spawnedFromOf(uuid) {
	return (typeof uuid === 'string' && copiesOf.get(uuid)) || null;
}

/** Is this node a transient object, or a part of one? @param {any} node */
export function inTransient(node) {
	for (let o = node; o; o = o.parent) if (isTransient(o)) return true;
	return false;
}

/** Every transient object currently in the scene, oldest-first in child order. The WHOLE tree: a template that stands
 * inside a group has its copies beside it, in that group.
 * @param {any=} group defaults to the live objectsGroup @returns {any[]} */
export function transientObjects(group) {
	/** @type {any[]} */
	const out = [];
	const visit = (/** @type {any} */ node) => {
		for (const child of node?.children ?? []) isTransient(child) ? out.push(child) : visit(child);
	};
	visit(group ?? get(objectsGroup));
	return out;
}

/** @param {any=} group */
export function transientUuids(group) {
	return transientObjects(group).map((object) => object.uuid);
}

/**
 * Remove every transient object from the scene and tell peers. NO history entry and no
 * `notifyExternalMove`: the objects were never recorded as created, so recording their
 * deletion would put half a lifecycle on the undo stack — one Ctrl+Z would then resurrect
 * forty crates that no longer have bodies.
 *
 * The `delete` message is the ordinary one, so a peer needs to know nothing about
 * transience to drop its copy — which is also what covers an older peer that ignored the
 * flag on the way in.
 * @returns {string[]} the uuids removed
 */
export function removeTransientObjects() {
	const doomed = transientObjects();
	if (!doomed.length) return [];
	const uuids = doomed.map((object) => object.uuid);
	uuids.forEach((uuid) => removeTransientObject(uuid, false));
	pokeScene();
	return uuids;
}

/**
 * Remove ONE transient object — the recycling half (a spawner at its cap drops its
 * oldest). Refuses anything not marked transient: this path records no history, so
 * pointing it at real scene content would delete something with no way back.
 * @param {string} uuid @param {boolean=} poke false while sweeping a batch
 */
export function removeTransientObject(uuid, poke = true) {
	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', uuid);
	if (!object || !isTransient(object)) return false;
	copiesOf.delete(uuid);
	/** @type {any} */
	const peer = get(peers);
	object.parent?.remove(object);
	freeGeometry(object);
	if (peer) peer.send({ type: 'delete', uuid, peerId: peer.peer.id });
	if (poke) pokeScene();
	return true;
}

/**
 * Give a removed copy's geometry back to the GPU: every copy has its own (duplicateObject clones it), and a scene
 * that deals its pieces again on each Reset otherwise keeps every old set. Geometry ONLY: the copy's textures are
 * the template's, and freeing the last material of a kind drops its shader program, so the next copy would stutter.
 * A geometry the scene still draws with elsewhere stays.
 * @param {any} object already out of the scene
 */
function freeGeometry(object) {
	const own = new Set();
	object.traverse((/** @type {any} */ o) => o.geometry && own.add(o.geometry));
	if (!own.size) return;
	/** @type {any} */ (get(globalScene) ?? get(objectsGroup))?.traverse((/** @type {any} */ o) => own.delete(o.geometry));
	for (const geometry of own) geometry.dispose?.();
}

/** test/debug view */
export function transientDebug() {
	return { alive: transientUuids() };
}

// SAVE AND LIST GUARDS: the scene as DRAWN against the scene as the stores hold it.
//
// Every reader (list_scene, the serializer, the object tools) walks `objectsGroup`. If that store
// ever holds a root the renderer does not draw (a root left behind by a remount) while the drawn
// root holds the objects, a list answers nothing and a save writes an empty file that reports
// success. These helpers are the one place that asks the drawn scene, so a save can refuse and a
// list can say so. Here because this leaf is already shared by the serializer and the tools.

/** the name Scene.svelte gives the replicated root, and its local parent */
const ROOT_NAME = 'sceneObjects';
const RIG_NAME = 'world-grab-rig';

/** @param {any} o @param {any} scene */
function drawnIn(o, scene) {
	for (let p = o; p; p = p.parent) if (p === scene) return true;
	return false;
}

/**
 * The replicated root that holds the scene. The store's own root unless a drawn root holds more
 * objects (or as many, when the store's root is not drawn at all). With no scene (a unit, a page
 * before its canvas) the store's root.
 * @returns {any}
 */
export function liveSceneRoot() {
	const held = /** @type {any} */ (get(objectsGroup));
	const scene = /** @type {any} */ (get(globalScene));
	if (!scene) return held;
	/** @type {any[]} */
	const roots = [];
	for (const child of scene.children ?? []) {
		if (child?.name === ROOT_NAME) roots.push(child);
		else if (child?.name === RIG_NAME) for (const inner of child.children ?? []) if (inner?.name === ROOT_NAME) roots.push(inner);
	}
	// the store's own root stays unless a drawn root holds MORE: a root that is not drawn but holds the objects is
	// never traded for an emptier one (that would turn a good save into an empty one)
	let best = held ?? null;
	const heldDrawn = !!held && drawnIn(held, scene);
	for (const root of roots) {
		if (root === best) continue;
		const more = !best || root.children.length > best.children.length;
		const sameButDrawn = best === held && !heldDrawn && root.children.length === best.children.length;
		if (more || sameButDrawn) best = root;
	}
	return best;
}

/**
 * Point the store at the drawn root when it holds another one. True when it moved.
 * @returns {boolean}
 */
export function rebindSceneRoot() {
	const live = liveSceneRoot();
	if (!live || live === get(objectsGroup)) return false;
	objectsGroup.set(live);
	return true;
}

/**
 * What a scene file of `group` leaves out, counted on its top level (a group travels with its root).
 * @param {any} group @returns {{live: number, drafts: number, transient: number}}
 */
export function sceneCounts(group) {
	let drafts = 0;
	let transient = 0;
	const children = group?.children ?? [];
	for (const child of children) {
		if (child?.userData?.__localOnly) drafts++;
		else if (isTransient(child)) transient++;
	}
	return { live: children.length, drafts, transient };
}

/**
 * Why a save of `inFile` objects must not report plain success, or null. Pure.
 * `empty` = the file would hold nothing while the scene shows objects the scene data does not hold;
 * `unexplained` = how many of the missing are neither drafts nor spawned copies.
 * @param {number} inFile @param {{live: number, drafts: number, transient: number}} counts
 * @returns {{empty: boolean, unexplained: number, text: string} | null}
 */
export function saveMismatch(inFile, counts) {
	const missing = counts.live - inFile;
	if (!(missing > 0)) return null;
	/** @type {string[]} */
	const why = [];
	if (counts.drafts) why.push(counts.drafts + (counts.drafts === 1 ? ' draft' : ' drafts') + ' (local objects, never in a file until shared)');
	if (counts.transient) why.push(counts.transient + ' spawned while the world runs');
	const unexplained = missing - counts.drafts - counts.transient;
	if (unexplained > 0) why.push(unexplained + ' the scene data does not hold');
	return {
		// drafts and spawned copies are left out by design (the rest of the scene still saves); only objects the
		// scene data does not hold at all make an empty file a refusal
		empty: inFile === 0 && unexplained > 0,
		unexplained: Math.max(0, unexplained),
		text: 'the file holds ' + inFile + ' of the ' + counts.live + ' objects on screen. Left out: ' + why.join(', ')
	};
}
