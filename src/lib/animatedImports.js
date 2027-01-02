import { embeddedOnlyManager, checkFbx, refusal } from './loadGuard.js';
import { stillArriving } from './lockDeleted';
import { canEditObject, clearInboundDraftFlags } from './objectPermissions';
import * as THREE from 'three';
import { writable, get } from 'svelte/store';
import { createGltfLoader } from './gltfLoader';
import { parseGltfSceneSafe } from './ktx2Twins';
import { lockedObjects, objectsGroup, pokeScene, selectedObject, TControls } from '../stores/sceneStore';
import { peers, showToast } from '../stores/appStore';
import { recordEntry } from './history';
import { registerHistoryKind } from './historyKinds';
import { runtimeNow, runtimeClock, stampOnClock } from './moduleSDK';
import { normalizeBehavior } from './behaviorCore';
import { normalizeLayerFields, layersOf, poseLayers, stopLayers } from './tpanim/clipLayers.js';
import { markLatticesDirty } from './lattice/latticeMark.js'; // 111 deform
import { markConstraintsDirty } from './rig/constraintHub.js'; // 102 M7
import { setReparsedRootTest, setModelPartTest, partRootLanded } from './partKeys.js'; // 199: authored sets on a re-parsed model's inner nodes
import { registerParkHook, registerPosePark } from './parkHooks.js'; // gaps-play-4: a playing parts clip is parked at rest for every send/save
import { inTransient } from './transientObjects'; // a leaf
import { sendToPeer } from './wire/send.js';
import { lightsArrive, lightsReplace, switchVisible } from './render/lightSet.js';

// Animated imports (GLTF/GLB and, since 17-D2, FBX). Rigs cannot survive the
// per-node GLTF sync (bones are children and the exporter round-trip is lossy),
// so animated imports keep their ORIGINAL file bytes and replicate as one
// `objectfile` message — receivers and late joiners parse the exact same file.
// Mixers tick on the synced clock, so every peer shows the same pose.
//
// 17-D2: the message gained a `kind` ('gltf' | 'fbx') so the receiver picks the
// right parser. It is OPTIONAL on the wire and absent means 'gltf', which is
// exactly what every pre-D2 peer sent — so old sessions/.tpscene files and a
// peer on the previous build keep working unchanged.

/** 57 M3: `at` (when the clip began, a synced stamp) and `from`/`fromSpeed`/`fade` (a crossfade) are optional
 * @type {import('svelte/store').Writable<Record<string, {clips: string[], clip: string, playing: boolean, speed: number, at?: number, from?: string, fromSpeed?: number, fade?: number, resume?: string}>>} */
export const animatedObjects = writable({});

/** @type {Map<string, ArrayBuffer>} rootUuid -> original file bytes */
const fileBytes = new Map();
setReparsedRootTest((uuid) => fileBytes.has(uuid)); // 199 (partKeys.js): these roots' inner uuids are each parse's own
setModelPartTest((o) => fileParts.has(o) && fileParts.get(o) !== o && fileBytes.has(fileParts.get(o).uuid));
/** @type {Map<string, 'gltf'|'fbx'|'vrm'>} rootUuid -> which parser those bytes need */
const fileKinds = new Map();
/** @type {Map<string, {mixer: any, actions: Record<string, any>, durations: Record<string, number>, rest?: Map<any, {p: number[], q: number[], s: number[]}>, assets?: Record<string, string>, clipSpeed?: Record<string, number>, clipOnce?: Record<string, boolean>, layers?: {name: string, weight: number, additive: boolean, speed: number}[], assetKeys?: Record<string, string>, embeddedOff?: boolean, embedded?: string[], stashed?: Record<string, any>, parts?: boolean, nodeCount?: number, born?: number, shaped?: any[], heldRow?: any, held?: any[], local?: Map<string, Record<string, number>>}>} */
const mixers = new Map();

// ---- 57 M2: a rig's REST POSE, and clips computed on this peer ---------------------------
// Retargeting needs each rig's rest pose; the live tree stops being one the moment a clip plays,
// so the rest is captured at registration (a fresh parse) as plain rows — every bone and its
// ancestors below the root, parent-first. RUNTIME clips are clips this peer COMPUTED for a model
// (a retargeted humanoid clip, 57 M1's assigned .tpanim): added to its mixer, never to its bytes,
// so the model replicates and saves exactly as before and each peer rebuilds them from the config.
/** @typedef {{name: string, parent: number, t: number[], q: number[], s: number[], bone: boolean}} RestRow */
/** @type {Map<string, RestRow[]>} rootUuid -> rest rows */
const restRows = new Map();
/** @type {Map<string, Set<string>>} rootUuid -> names of the clips added at run time */
const runtimeClips = new Map();
/** @type {Set<(uuid: string) => void>} */
const registeredListeners = new Set();

/** Called with the root uuid after every registration (a late source for a pending retarget).
 * @param {(uuid: string) => void} fn @returns {() => void} unsubscribe */
export function onAnimatedRegistered(fn) {
	registeredListeners.add(fn);
	return () => registeredListeners.delete(fn);
}

/** @param {any} root @returns {RestRow[]} */
function captureRestRows(root) {
	/** @type {any[]} */
	const keep = [];
	const seen = new Set();
	root.traverse((/** @type {any} */ o) => {
		if (!o.isBone) return;
		/** @type {any[]} */
		const chain = [];
		for (let n = o; n && n !== root; n = n.parent) chain.unshift(n);
		for (const n of chain) {
			if (seen.has(n)) continue;
			seen.add(n);
			keep.push(n);
		}
	});
	const at = new Map(keep.map((n, i) => [n, i]));
	return keep.map((n) => ({
		name: n.name,
		parent: at.has(n.parent) ? /** @type {number} */ (at.get(n.parent)) : -1,
		t: n.position.toArray(),
		q: n.quaternion.toArray(),
		s: n.scale.toArray(),
		bone: !!n.isBone
	}));
}

/** the rig's rest pose as captured at registration (empty for a model without bones) @param {string} uuid */
export function restRowsOf(uuid) {
	return restRows.get(uuid) ?? [];
}

/** the clip object a model plays under `name` (embedded or run time) @param {string} uuid @param {string} name */
export function clipOf(uuid, name) {
	return mixers.get(uuid)?.actions[name]?.getClip?.() ?? null;
}

/** names of the clips this peer added at run time @param {string} uuid */
export function runtimeClipNames(uuid) {
	return [...(runtimeClips.get(uuid) ?? [])];
}

/**
 * Replace the run-time clips of a model (LOCAL: every peer computes the same set from the
 * replicated config). The transport keeps playing what it played when that clip still exists.
 * @param {string} uuid @param {any[]} clips THREE.AnimationClip[]
 */
export function setRuntimeClips(uuid, clips) {
	const record = mixers.get(uuid);
	if (!record) return false;
	const old = runtimeClips.get(uuid) ?? new Set();
	for (const name of old) {
		const action = record.actions[name];
		if (action) {
			action.stop();
			record.mixer.uncacheAction(action.getClip());
		}
		delete record.actions[name];
		delete record.durations[name];
	}
	/** @type {Set<string>} */
	const names = new Set();
	for (const clip of clips) {
		if (!clip?.name || (record.actions[clip.name] && !old.has(clip.name))) continue; // an embedded clip keeps its name
		record.actions[clip.name] = record.mixer.clipAction(clip);
		record.durations[clip.name] = clip.duration;
		names.add(clip.name);
	}
	runtimeClips.set(uuid, names);
	const entry = get(animatedObjects)[uuid];
	if (entry) {
		const list = Object.keys(record.actions);
		// 108 C1: a clip ASSET the transport names whose bytes have not bound yet (a restore rebuilds the applied
		// clips first) keeps the transport — it used to fall to list[0], and a posed character came back playing that
		// 206: so does a playing clip this device never had: two quick uses, and the second one's state came before its clip
		const root = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
		const waiting = !!entry.clip && !record.actions[entry.clip] && ((entry.playing && !old.has(entry.clip)) || clipRefsOf(root).some((r) => r.name === entry.clip));
		const clip = entry.clip && (record.actions[entry.clip] || waiting) ? entry.clip : list[0];
		animatedObjects.update((map) => ({ ...map, [uuid]: { ...entry, clips: list, clip } }));
		// a late clip the transport already names (a joiner's state arrived before the retarget)
		if (entry.playing && clip && record.actions[clip] && !record.actions[clip].isScheduled()) {
			Object.values(record.actions).forEach((a) => a.stop());
			record.actions[clip].play();
		}
	}
	return true;
}

// ---- 33 P2: animated FUNCTIONAL items (a door, a chest, a lever, a fan) ---------------
// An import whose root carries a `behavior` (stamped from the pack item's row, or from the
// GLB's own scene extras) is driven by packBehavior.js, never by the transport below: the
// transport is a looping clip on the synced clock, which is exactly what a door must NOT do.
// The spec travels WITH the bytes (objectfile / save entry / undo entry) because it lives
// in the pack row, not in the file. packBehavior reaches in through the two hooks.
/** @type {Map<string, import('./behaviorCore').BehaviorSpec>} rootUuid -> spec */
const behaviors = new Map();
/** @type {{state: ((uuid: string) => any) | null, apply: ((uuid: string, state: any) => void) | null, preview: ((uuid: string, clip?: string) => void) | null, registered: ((uuid: string) => void) | null}} */
const behaviorHooks = { state: null, apply: null, preview: null, registered: null };

/** packBehavior plugs in here (it imports this module, so the edge cannot run the other way)
 * @param {Partial<typeof behaviorHooks>} hooks */
export function setBehaviorHooks(hooks) {
	Object.assign(behaviorHooks, hooks);
}

/** @param {string} uuid @returns {import('./behaviorCore').BehaviorSpec | null} */
export function behaviorOf(uuid) {
	return behaviors.get(uuid) ?? null;
}

/** every root driven by a behavior @returns {string[]} */
export function behaviorUuids() {
	return [...behaviors.keys()];
}

/** the live registry, for the per-frame tick (iterate, never mutate — no copy per frame)
 * @returns {ReadonlyMap<string, import('./behaviorCore').BehaviorSpec>} */
export function behaviorRegistry() {
	return behaviors;
}

/** the live mixer record (packBehavior poses through it) @param {string} uuid */
export function animatedRecordOf(uuid) {
	return mixers.get(uuid) ?? null;
}

/** the spec + live state a message/save carries for this root (both absent = none) @param {string} uuid */
function behaviorFields(uuid) {
	const spec = behaviors.get(uuid);
	if (!spec) return {};
	const state = behaviorHooks.state?.(uuid) ?? null;
	return { behavior: spec, ...(state ? { behaviorState: state } : {}) };
}

/**
 * 33 (for 33-lod-editor): the root's LOD group (`userData.lod`, plain JSON validated by
 * lodGroupCore on the reading side) travels beside the bytes for the same reason the
 * behavior spec does — the peer RE-PARSES the file, so anything stamped on the root after
 * the parse is otherwise lost on peers, after a reload and across an undo. Absent = none,
 * so every message without one is byte-identical.
 * @param {any} root @returns {{lod?: any, clipRefs?: any[], clipsOff?: boolean, animGraph?: any}}
 */
function rootDataFields(root) {
	/** @type {Record<string, any>} */
	const out = {};
	// 57 M2 / M7: the humanoid config (map fixes + applied clips) and the provenance record ride
	// the bytes for the same reason (absent = none, byte-identical messages for everything else)
	for (const key of ['lod', 'character', 'provenance', 'vrmExpressions']) {
		const v = root?.userData?.[key];
		if (!v || typeof v !== 'object') continue;
		try {
			out[key] = JSON.parse(JSON.stringify(v));
		} catch {
			/* not plain data: leave it out */
		}
	}
	// 57 M1: the clip ASSETS assigned to this model ride beside the bytes for the same reason
	const refs = clipRefsOf(root);
	if (refs.length) out.clipRefs = refs;
	// 57 M8: the model's EMBEDDED clips are switched off (Extract clips ▸ use the files instead)
	if (root?.userData?.clipsOff) out.clipsOff = true;
	// 57 M11: its Animation states graph (plain JSON, normalized on every apply)
	if (root?.userData?.animGraph && typeof root.userData.animGraph === 'object') out.animGraph = JSON.parse(JSON.stringify(root.userData.animGraph));
	return out;
}

/** 57: put the riding fields back on a freshly parsed (or healed) root @param {any} root @param {any} data */
function applyRootData(root, data) {
	if (data.character && typeof data.character === 'object') root.userData.character = data.character;
	if (Array.isArray(data.provenance)) root.userData.provenance = data.provenance;
	if (data.vrmExpressions && typeof data.vrmExpressions === 'object') root.userData.vrmExpressions = faceRow(data.vrmExpressions);
}

// ---- 57 M1: CLIP ASSETS (`.tpanim`) ---------------------------------------------------
// A clip is its own small file (fork F1): assigning one to a model writes a REFERENCE
// `userData.clipRefs = [{hash, name}]` on the root — the model's bytes never change, the clip's
// bytes travel once by content hash (assetShare), and every peer binds it to its own parse of the
// model. The refs ride the objectfile message / save entry / undo entry (rootDataFields) and a
// change is ONE `objectparams 'clipRefs'` message + ONE `clipRefs` undo entry. Binding lives
// in tpanim/clipAssets.js, loaded only when a model has refs (nothing enters the boot graph).

const MAX_CLIP_REFS = 64;

/**
 * The clip refs on a root, normalized (hash + name strings, deduped by hash, capped).
 * @param {any} root @returns {{hash: string, name: string, speed?: number, loop?: boolean, mode?: 'inplace'|'moving', mask?: string[], additive?: boolean, layer?: boolean, weight?: number}[]}
 */
export function clipRefsOf(root) {
	return normalizeClipRefs(root?.userData?.clipRefs);
}

/** @param {any} raw @returns {{hash: string, name: string, speed?: number, loop?: boolean, mode?: 'inplace'|'moving'}[]} */
export function normalizeClipRefs(raw) {
	if (!Array.isArray(raw)) return [];
	/** @type {any[]} */
	const out = [];
	const seen = new Set();
	for (const r of raw) {
		if (!r || typeof r.hash !== 'string' || !/^[0-9a-f]{16,128}$/i.test(r.hash) || seen.has(r.hash)) continue;
		seen.add(r.hash);
		/** @type {any} */
		const ref = { hash: r.hash, name: String(r.name ?? 'Clip').slice(0, 80) || 'Clip' };
		// 57 M8: per-clip playback settings, absent = defaults (so a plain ref stays two keys)
		if (Number.isFinite(r.speed) && r.speed > 0 && r.speed !== 1) ref.speed = Math.min(8, Math.max(0.05, r.speed));
		if (typeof r.loop === 'boolean') ref.loop = r.loop;
		// 57 M3: In place / Moving per clip on this model (absent = what the file says)
		if (r.mode === 'inplace' || r.mode === 'moving') ref.mode = r.mode;
		// 96 R5: per-bone mask / additive / layer / weight (absent = a plain ref, byte for byte)
		normalizeLayerFields(r, ref);
		out.push(ref);
		if (out.length >= MAX_CLIP_REFS) break;
	}
	return out;
}

/** 57 M8: the clips the model's own file carries, and whether they are switched off @param {string} uuid */
export function embeddedClipsOf(uuid) {
	const record = mixers.get(uuid);
	return { names: record?.embedded ?? [], off: !!record?.embeddedOff };
}

/** the bound AnimationClip for a clip name (Extract clips reads the embedded ones) @param {string} uuid @param {string} name */
export function threeClipOf(uuid, name) {
	return mixers.get(uuid)?.actions[name]?.getClip() ?? null;
}

/** what a bound clip-asset action was bound from (hash|mode), or null @param {string} uuid @param {string} name */
export function clipAssetKey(uuid, name) {
	return mixers.get(uuid)?.assetKeys?.[name] ?? null;
}

/** the rest pose this model was parsed with, per node (for humanoid binding and Extract clips)
 * @param {string} uuid @returns {(o: any) => {p: number[], q: number[], s: number[]} | null} */
export function restPoseOf(uuid) {
	const rest = mixers.get(uuid)?.rest;
	return (o) => rest?.get(o) ?? null;
}

/** @param {any} root @param {Map<any, {p: number[], q: number[], s: number[]}>} [rest] add to (nodes it holds keep theirs) */
function captureRest(root, rest = new Map()) {
	root.traverse((/** @type {any} */ o) => {
		if (o !== root && !rest.has(o)) rest.set(o, { p: o.position.toArray(), q: o.quaternion.toArray(), s: o.scale.toArray() });
	});
	return rest;
}

/**
 * Add (or replace) a bound clip-asset action on a model's mixer. Called by clipAssets once the
 * bytes are here and bound; a transport already naming this clip starts it.
 * @param {string} uuid @param {any} clip a THREE.AnimationClip bound to this model @param {string} hash
 * @param {string} [key] what the bind depended on (hash + per-ref mode), so a re-attach skips it
 */
export function addClipAction(uuid, clip, hash, key = hash) {
	const record = mixers.get(uuid);
	if (!record) return false;
	const old = record.actions[clip.name];
	if (old) {
		old.stop();
		// an EMBEDDED clip of the same name is stashed, not dropped (Extract ▸ use the files keeps
		// the names, so a graph naming "Walk" plays the file) — it comes back when the file goes
		if (!record.assets?.[clip.name]) record.stashed = { ...(record.stashed ?? {}), [clip.name]: old };
		else record.mixer.uncacheAction(old.getClip());
	}
	record.actions[clip.name] = record.mixer.clipAction(clip);
	record.durations[clip.name] = clip.duration;
	record.assets = { ...(record.assets ?? {}), [clip.name]: hash };
	record.assetKeys = { ...(record.assetKeys ?? {}), [clip.name]: key };
	const entry = get(animatedObjects)[uuid];
	if (entry) {
		const clips = [...entry.clips.filter((c) => c !== clip.name), clip.name];
		/** @type {any} */
		const next = { ...entry, clips, clip: entry.clip ?? clip.name };
		if (entry.resume === clip.name) {
			next.clip = clip.name;
			next.playing = true;
			delete next.resume;
		}
		animatedObjects.update((map) => ({ ...map, [uuid]: next }));
		if (next.playing && next.clip === clip.name) {
			Object.values(record.actions).forEach((action) => action.stop());
			record.actions[clip.name].setEffectiveWeight(1).play();
		}
	}
	return true;
}

/**
 * Drop the clip-asset actions whose name is not in `keep` (a ref was removed or renamed).
 * @param {string} uuid @param {Set<string>} keep
 */
export function pruneClipActions(uuid, keep) {
	const record = mixers.get(uuid);
	if (!record?.assets) return;
	const gone = Object.keys(record.assets).filter((name) => !keep.has(name));
	if (!gone.length) return;
	for (const name of gone) {
		const action = record.actions[name];
		if (action) {
			action.stop();
			record.mixer.uncacheAction(action.getClip());
		}
		delete record.actions[name];
		delete record.durations[name];
		delete record.assets[name];
		if (record.assetKeys) delete record.assetKeys[name];
		const stashed = record.stashed?.[name];
		if (stashed) {
			record.actions[name] = stashed;
			record.durations[name] = stashed.getClip().duration;
			delete record.stashed?.[name];
		}
	}
	const entry = get(animatedObjects)[uuid];
	if (entry) {
		// a restored embedded clip stays listed (unless the embedded clips are off)
		const back = (/** @type {string} */ c) => !!record.actions[c] && !record.embeddedOff;
		const clips = entry.clips.filter((c) => !gone.includes(c) || back(c));
		const clip = gone.includes(entry.clip) && !back(entry.clip) ? clips[0] : entry.clip;
		// a playing clip that goes stops — and comes back playing if its ref returns (undo, then redo)
		const stopped = gone.includes(entry.clip) && entry.playing ? { resume: entry.clip } : {};
		animatedObjects.update((map) => ({ ...map, [uuid]: { ...entry, clips, clip, playing: gone.includes(entry.clip) ? false : entry.playing, ...stopped } }));
	}
}

/** load the binder and (re)bind this model's clip refs — lazy, so a scene without clip assets never fetches it
 * @param {string} uuid */
function attachClipRefs(uuid) {
	const root = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	const hasRefs = clipRefsOf(root).length > 0;
	if (!hasRefs && !mixers.get(uuid)?.assets) return;
	void import('./tpanim/clipAssets.js').then((m) => m.attachClipAssets(uuid));
}

/**
 * Set a model's clip refs: applied here, bound, and (unless `replicate` is false) broadcast as ONE
 * message and recorded as ONE undo entry. 57 M8: `clipsOff` switches the model's EMBEDDED clips
 * off (or back on) in the same step — absent = unchanged.
 * @param {string} uuid @param {any[]} refs @param {{replicate?: boolean, record?: boolean, clipsOff?: boolean}} [opts]
 */
export function setClipRefs(uuid, refs, opts = {}) {
	const root = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!root && opts.replicate === false) return parkEarly(uuid, { refs, ...(typeof opts.clipsOff === 'boolean' ? { clipsOff: opts.clipsOff } : {}) });
	if (!root || !ensureClipModel(root)) return false;
	const before = clipRefsOf(root);
	const after = normalizeClipRefs(refs);
	const offBefore = !!root.userData.clipsOff;
	const offAfter = typeof opts.clipsOff === 'boolean' ? opts.clipsOff : offBefore;
	if (JSON.stringify(before) === JSON.stringify(after) && offBefore === offAfter) return false;
	if (after.length) root.userData.clipRefs = after;
	else delete root.userData.clipRefs;
	if (offAfter !== offBefore) setEmbeddedOff(uuid, offAfter);
	attachClipRefs(uuid);
	pokeClipModels(); // a settings-only change (mode / loop / speed) moves no clip list
	if (opts.record !== false)
		recordEntry({ kind: 'clipRefs', uuid, before: { refs: before, clipsOff: offBefore }, after: { refs: after, clipsOff: offAfter } });
	if (opts.replicate !== false) {
		/** @type {any} */
		const peer = get(peers);
		if (peer) peer.send({ type: 'objectparams', parameter: 'clipRefs', uuid, clipRefs: after, ...(offAfter || offBefore ? { clipsOff: offAfter } : {}) });
	}
	return true;
}

/** 57 M8: switch a model's embedded clips off/on (the bytes are untouched; the list hides them) @param {string} uuid @param {boolean} off */
function setEmbeddedOff(uuid, off) {
	const root = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	const record = mixers.get(uuid);
	if (!root || !record) return;
	if (off) root.userData.clipsOff = true;
	else delete root.userData.clipsOff;
	record.embeddedOff = off;
	const entry = get(animatedObjects)[uuid];
	if (!entry) return;
	const assets = Object.keys(record.assets ?? {});
	const clips = off ? entry.clips.filter((c) => assets.includes(c)) : [...(record.embedded ?? []), ...entry.clips.filter((c) => !(record.embedded ?? []).includes(c))];
	const hidden = off && !assets.includes(entry.clip);
	if (hidden) record.actions[entry.clip]?.stop();
	animatedObjects.update((map) => ({ ...map, [uuid]: { ...entry, clips, clip: hidden ? clips[0] : entry.clip, playing: hidden ? false : entry.playing } }));
}

registerHistoryKind('clipRefs', (entry, state) => {
	if (!get(objectsGroup)?.getObjectByProperty('uuid', entry.uuid)) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	// a pre-M8 entry is the refs array alone
	if (Array.isArray(state)) setClipRefs(entry.uuid, state, { record: false });
	else setClipRefs(entry.uuid, state?.refs ?? [], { record: false, clipsOff: !!state?.clipsOff });
	return true;
});

/** GLTFLoader with draco + meshopt decoders wired — 34 R7: the app's one (gltfLoader.js) */
export { createGltfLoader };

/**
 * Parse animated-import bytes with the parser that file format needs.
 * Returns the SAME shape for both formats: FBXLoader hands back a Group that
 * carries its own `.animations`, GLTFLoader a `{scene, animations}` pair.
 * @param {ArrayBuffer} bytes @param {'gltf'|'fbx'|'vrm'} [kind]
 * @returns {Promise<{root: any, animations: any[]}>}
 */
async function parseAnimatedBytes(bytes, kind) {
	// 57 M4: a VRM parses through three-vrm (a lazy chunk, loaded only for a scene that has one)
	if (kind === 'vrm') {
		const { parseVrmBytes } = await import('./vrm/vrmRuntime.js');
		const { root, animations, gltf } = await parseVrmBytes(bytes);
		stampGltfPrimitives(gltf);
		return { root, animations };
	}
	if (kind === 'fbx') {
		// 94 SP1: a lazy chunk, loaded only for a scene that carries an FBX (the VRM rule above)
		const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
		if (!checkFbx(bytes, 'peer', 'objectfile')) throw refusal('model');
		const root = new FBXLoader(embeddedOnlyManager('peer', 'objectfile')).parse(bytes, '');
		return { root, animations: root.animations ?? [] };
	}
	// 46: KTX2-aware, scene-safe (a KTX2 texture becomes an ordinary one + its twin)
	/** @type {any} */
	const gltf = await parseGltfSceneSafe(bytes);
	stampGltfPrimitives(gltf);
	return { root: gltf.scene, animations: gltf.animations ?? [] };
}

/** 57 M9: a fresh parse of an import's bytes (a download re-exports the PRISTINE tree, never the
 * posed live one) @param {ArrayBuffer} bytes @param {'gltf'|'fbx'|'vrm'} [kind] */
export function parseImportBytes(bytes, kind) {
	return parseAnimatedBytes(bytes, kind);
}

/**
 * 57 M6: which glTF mesh + primitive each skinned mesh came from (a weight edit writes back into
 * THAT primitive of the file). Local to the parse; never replicated.
 * @param {any} gltf
 */
export function stampGltfPrimitives(gltf) {
	const assoc = gltf?.parser?.associations;
	if (!assoc) return;
	gltf.scene.traverse((/** @type {any} */ o) => {
		const a = assoc.get(o);
		if (o.isMesh && a && a.meshes !== undefined && a.primitives !== undefined)
			o.userData.gltfPrimitive = [a.meshes, a.primitives];
	});
}

/** @param {string} uuid */
export function hasAnimatedImport(uuid) {
	return fileBytes.has(uuid);
}

// ---- 57 M12: PARTS MODELS ---------------------------------------------------------------
// A model with no rig and no clips (an img2threejs import, a kit piece with a rotor and a door)
// can still be animated: its NAMED NODES are its parts. On the first clip ref it gets a mixer of
// its own (no bytes — it replicates and saves through the ordinary object path, which carries
// `userData.clipRefs` / `animGraph`), and node-name `.tpanim` clips bind to it like any skeleton
// clip. A sweep registers the parts models that arrive by a load or a peer's object sync.

/** does this object have a mixer for clips (an animated import, or a parts model)? @param {string} uuid */
export function hasClipModel(uuid) {
	return mixers.has(uuid);
}

/**
 * Make sure an object can take clips: an animated import already can; anything else becomes a
 * PARTS model (a mixer over its own nodes). A functional item (a pack door) cannot.
 * @param {any} root @returns {boolean}
 */
export function ensureClipModel(root) {
	if (!root?.uuid) return false;
	const held = mixers.get(root.uuid);
	// a parts model whose object was REPLACED by an object sync (same uuid, new instance) re-registers
	if (held?.parts && held.mixer.getRoot() !== root) dropPartsRecord(root.uuid, held, true);
	else if (held) return !behaviors.has(root.uuid);
	const mixer = new THREE.AnimationMixer(root);
	mixers.set(root.uuid, { mixer, actions: {}, durations: {}, rest: captureRest(root), embedded: [], embeddedOff: false, parts: true, nodeCount: nodeCountOf(root), born: performance.now() });
	// a re-registered (replaced) model keeps its transport: its clips rebind and carry on playing
	animatedObjects.update((map) => ({ ...map, [root.uuid]: map[root.uuid] ? { ...map[root.uuid], clips: [] } : { clips: [], clip: '', playing: false, speed: 1 } }));
	return true;
}

/** @param {any} root */
function nodeCountOf(root) {
	let n = 0;
	root.traverse(() => n++);
	return n;
}

/** a parts model registered in the last few seconds may still be assembling (see growParts) @param {string} uuid */
export function partsModelSettling(uuid) {
	const record = mixers.get(uuid);
	return !!record?.parts && performance.now() - (record.born ?? 0) < PARTS_SETTLE_MS;
}
const PARTS_SETTLE_MS = 4000;

/**
 * A parts model's NODES can land after its refs: an object sync builds a peer's copy one object
 * at a time (the root, then each part parented to it). When the node count changes, the nodes it
 * gained get a rest pose and the clips not bound yet try again.
 * @param {any} root @param {any} record
 */
function growParts(root, record) {
	let n = 0;
	let fresh = false;
	root.traverse((/** @type {any} */ o) => {
		n++;
		if (o !== root && !record.rest.has(o)) fresh = true;
	});
	if (!fresh && n === record.nodeCount) return;
	// gaps-play-4: a PART swapped 1:1 by an object sync (the same count, a new instance: a peer re-sent the part) left
	// the clip actions bound to the old, detached node, so the part froze where the sync caught it. Re-register the
	// model as for a replaced root: its transport carries on and the clips bind to the new nodes.
	if (fresh && [...record.rest.keys()].some((/** @type {any} */ o) => !isUnder(o, root))) {
		dropPartsRecord(root.uuid, record, true);
		if (ensureClipModel(root)) {
			attachClipRefs(root.uuid);
			loadGraphRuntime(root);
		}
		return;
	}
	record.nodeCount = n;
	captureRest(root, record.rest);
	if (clipRefsOf(root).some((r) => !record.assets?.[r.name])) attachClipRefs(root.uuid);
}

/** @param {any} o @param {any} root */
function isUnder(o, root) {
	for (let p = o; p; p = p.parent) if (p === root) return true;
	return false;
}

// gaps-play-4: EVERY SERIALIZER PARKS (flowRuntime's parkAnimatedAtBase runs the hooks): a parts clip that is playing
// (or driven) puts the nodes its mixer animates back on their rest pose, and the live pose returns after. Without it a
// send or save taken mid-swing carried the swung part as the part's own pose (a door re-sent while opening came back
// half open for every peer). Only the nodes the clips bind: a part no clip moves keeps what the person set.
registerPosePark(() => {
	/** @type {[any, number[], number[], number[]][]} */
	const live = [];
	const restore = () => {
		for (const [o, p, q, sc] of live) {
			o.position.fromArray(p);
			o.quaternion.fromArray(q);
			o.scale.fromArray(sc);
			o.updateMatrix?.();
		}
	};
	const states = get(animatedObjects);
	// a throw half way gives back what it already moved (the serializer then reads the live pose, as before)
	try {
		for (const [uuid, record] of mixers) {
			if (!record.parts || !record.rest || (!states[uuid]?.playing && !drivers.has(uuid))) continue;
			/** @type {Set<any>} */
			const nodes = new Set();
			for (const pm of record.mixer?._bindings ?? []) if (pm?.binding?.node) nodes.add(pm.binding.node);
			for (const o of nodes) {
				const r = record.rest.get(o);
				if (!r || !o.position) continue;
				live.push([o, o.position.toArray(), o.quaternion.toArray(), o.scale.toArray()]);
				o.position.fromArray(r.p);
				o.quaternion.fromArray(r.q);
				o.scale.fromArray(r.s);
				o.updateMatrix?.();
			}
		}
	} catch (error) {
		restore();
		throw error;
	}
	return live.length ? Object.assign(restore, { nodes: live.map(([o]) => o) }) : null;
});

// A peer's clipRefs / animGraph / transport message can land while its OBJECT is still in this
// peer's ingest queue (an agent imports a model and animates it at once): parked here by uuid and
// applied when the object arrives, refs first, so the transport finds its clip. Unclaimed ones expire.
const EARLY_TTL_MS = 30000;
/** @type {Map<string, {t: number, refs?: any[], clipsOff?: boolean, graph?: any, state?: any, face?: Record<string, number>}>} */
const early = new Map();

/** @param {string} uuid @param {{refs?: any[], clipsOff?: boolean, graph?: any, state?: any, face?: Record<string, number>}} part @returns {false} */
function parkEarly(uuid, part) {
	early.set(uuid, { ...(early.get(uuid) ?? {}), ...part, t: performance.now() });
	return false;
}

/** the same for one held face shape: 64 names a model, 256 models, and the 30 s run from the first @param {string} uuid @param {string} name @param {number} w @returns {false} */
function parkFace(uuid, name, w) {
	const held = early.get(uuid);
	if (!held && early.size >= 256) return false;
	const face = held?.face ?? {};
	if (!Object.hasOwn(face, name) && Object.keys(face).length >= 64) return false;
	early.set(uuid, { ...(held ?? {}), face: { ...face, [name]: w }, t: held?.t ?? performance.now() });
	return false;
}

/** @param {any} group */
function drainEarly(group) {
	const now = performance.now();
	for (const [uuid, held] of [...early]) {
		if (now - held.t > EARLY_TTL_MS) {
			early.delete(uuid);
			continue;
		}
		if (!group.getObjectByProperty('uuid', uuid)) continue;
		early.delete(uuid);
		if (held.refs) setClipRefs(uuid, held.refs, { replicate: false, record: false, ...(typeof held.clipsOff === 'boolean' ? { clipsOff: held.clipsOff } : {}) });
		if ('graph' in held) void setAnimGraph(uuid, held.graph, { replicate: false, record: false });
		if (held.state) setAnimationState(uuid, held.state, false);
		for (const [name, w] of Object.entries(held.face ?? {})) setVrmExpression(uuid, name, w, false);
	}
}

let lastSweep = 0;
/** register parts models that arrived carrying refs or a graph; forget the ones that left @param {number} time */
function sweepPartsModels(time) {
	if (Math.abs(time - lastSweep) < 0.5) return;
	lastSweep = time;
	const group = get(objectsGroup);
	if (!group) return;
	if (early.size) drainEarly(group);
	const visit = (/** @type {any} */ child) => {
		const ud = child.userData;
		const held = mixers.get(child.uuid);
		if (held?.parts && held.mixer.getRoot() !== child) dropPartsRecord(child.uuid, held, true);
		else if (held) {
			if (held.parts) growParts(child, held);
			return;
		}
		if (!ud?.clipRefs && !ud?.animGraph) return;
		if (ensureClipModel(child)) {
			attachClipRefs(child.uuid);
			loadGraphRuntime(child);
		}
	};
	for (const child of group.children) {
		if (child.userData?.attachTo && !socketFollowers.has(child.uuid)) syncSocketFollower(child);
		visit(child);
		// 199: a parts model standing INSIDE a group (grouped after it was animated, or imported into one) is one
		// too: only the top level was swept, so after a load its clips were never bound again
		if (child.children.length) child.traverse((/** @type {any} */ o) => {
			if (o !== child && o.userData?.attachTo && !socketFollowers.has(o.uuid)) syncSocketFollower(o);
		});
		if (child.children.length) child.traverse((/** @type {any} */ o) => o !== child && (o.userData?.clipRefs || o.userData?.animGraph || mixers.has(o.uuid)) && visit(o));
	}
	for (const [uuid, record] of mixers) if (record.parts && !group.getObjectByProperty('uuid', uuid)) dropPartsRecord(uuid, record);
}

/** forget a parts model's mixer (its object left, or — `replaced` — a sync swapped the instance)
 * @param {string} uuid @param {any} record @param {boolean} [replaced] keep its transport entry */
function dropPartsRecord(uuid, record, replaced = false) {
	record.mixer.stopAllAction();
	mixers.delete(uuid);
	drivers.delete(uuid);
	if (replaced) return;
	animatedObjects.update((map) => {
		const next = { ...map };
		delete next[uuid];
		return next;
	});
}

/** This model's clip transport, for a caller that must not import the store
 * (17-E: the Play Animation node reaches this module through a primed dynamic
 * import, so it reads state through accessors). @param {string} uuid */
export function animationState(uuid) {
	return get(animatedObjects)[uuid] ?? null;
}

/** a clip asset that is not bound yet starts playing when it is (addClipAction's `resume`)
 * @param {string} uuid @param {string} name */
export function resumeClipWhenBound(uuid, name) {
	animatedObjects.update((map) => (map[uuid] ? { ...map, [uuid]: { ...map[uuid], resume: name } } : map));
}

/** which parser this import's bytes need @param {string} uuid */
export function animatedImportKind(uuid) {
	return fileKinds.get(uuid) ?? 'gltf';
}

/** The clips a model shipped with, for a UI list: [{name, duration}]. The
 * durations only ever lived inside this module's mixer record. @param {string} uuid */
export function clipInfo(uuid) {
	const record = mixers.get(uuid);
	if (!record) return [];
	return Object.keys(record.actions).filter((name) => !record.embeddedOff || record.assets?.[name]).map((name) => ({
		name,
		duration: record.durations[name] ?? 0,
		...(record.clipSpeed?.[name] ? { speed: record.clipSpeed[name] } : {}),
		// 57 M1: a clip that came from a `.tpanim` asset names its hash
		...(record.assets?.[name] ? { asset: record.assets[name] } : {})
	}));
}

// ---- 57 M4: VRM roots ---------------------------------------------------------------------
/** the VRM runtime once a VRM was parsed (null = never loaded) @type {any} */
let vrmMod = null;

/** @param {any} root */
async function adoptVrmRoot(root) {
	try {
		const m = await import('./vrm/vrmRuntime.js');
		vrmMod = m;
		const map = m.adoptVrm(root);
		if (map) (await import('./humanoid/humanoidRig.js')).setFileHumanoid(root.uuid, map);
	} catch (error) {
		console.log('vrm adopt failed', error);
	}
}

/** is this root a VRM (its runtime adopted it)? @param {string} uuid */
export function isVrmImport(uuid) {
	return !!vrmMod?.isVrm(uuid);
}

/** a VRM's runtime facts for the suites (null = the runtime never loaded) @param {string} uuid */
export function vrmDebug(uuid) {
	return vrmMod
		? {
				vrm: vrmMod.isVrm(uuid),
				joints: vrmMod.springJointCount(uuid),
				expressions: vrmMod.expressionNames(uuid),
				value: (/** @type {string} */ n) => vrmMod.expressionValue(uuid, n)
			}
		: null;
}

/** @param {string} uuid @returns {any} */
const objectByUuid = (uuid) => get(objectsGroup)?.getObjectByProperty('uuid', uuid);

/** The meshes under `root` that hold shape keys @param {any} root @returns {any[]} */
function shapedMeshes(root) {
	/** @type {any[]} */
	const out = [];
	root?.traverse?.((/** @type {any} */ o) => o.morphTargetInfluences?.length && o.morphTargetDictionary && out.push(o));
	return out;
}

/** where a mesh keeps the weight of the shape `name` (-1 = nowhere): the table comes from a file or a peer @param {any} mesh @param {string} name */
function shapeAt(mesh, name) {
	const at = Object.hasOwn(mesh.morphTargetDictionary, name) ? mesh.morphTargetDictionary[name] : -1;
	return Number.isInteger(at) && at >= 0 && at < mesh.morphTargetInfluences.length ? at : -1;
}

/** a held face row from a file, a save or a peer: at most 256 names, weights 0..1 @param {any} raw @returns {Record<string, number>} */
export function faceRow(raw) {
	/** @type {Record<string, number>} */
	const out = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
	for (const [name, w] of Object.entries(raw).slice(0, 256)) if (name.length <= 64 && name !== '__proto__' && typeof w === 'number' && Number.isFinite(w)) out[name] = Math.max(0, Math.min(1, w));
	return out;
}

/**
 * Hold a shape key at `w` on a model that is not a VRM. The mixer keeps its own copy of a weight a clip
 * drives (what it puts back when the clip stops), so that copy follows, and its next write goes through.
 * @param {any} root @param {string} name @param {number} w @returns {boolean} the model has that shape
 */
function holdShape(root, name, w) {
	let hit = false;
	const mixer = mixers.get(root.uuid)?.mixer;
	for (const mesh of shapedMeshes(root)) {
		const at = shapeAt(mesh, name);
		if (at < 0) continue;
		hit = true;
		mesh.morphTargetInfluences[at] = w;
		for (const pm of mixer?._bindings ?? []) {
			if (pm?.binding?.node !== mesh || pm.binding.parsedPath?.propertyName !== 'morphTargetInfluences') continue;
			if (pm.valueSize > 1) pm.buffer[3 * pm.valueSize + at] = w;
			else if (pm.binding.propertyIndex === at) pm.buffer[3] = w;
		}
		if (mixer) forceMixerWriteOn(mixer, mesh);
	}
	return hit;
}

/** A clip that plays blends OVER the held face: each shape shows the larger of the two. The list is made once per held row (every change is a new row). @param {any} record a mixer record with `shaped` */
function keepHeldShapes(record) {
	const row = record.mixer.getRoot()?.userData?.vrmExpressions;
	if (!record.held || record.heldRow !== row) {
		record.heldRow = row;
		record.held = [];
		for (const [name, w] of Object.entries(faceRow(row))) for (const mesh of record.shaped) if (w > 0 && shapeAt(mesh, name) >= 0) record.held.push([mesh, shapeAt(mesh, name), w]);
	}
	for (const [mesh, at, w] of record.held) if (mesh.morphTargetInfluences[at] < w) mesh.morphTargetInfluences[at] = w;
	if (!facesParked) for (const row of record.local?.values() ?? []) for (const name in row) for (const mesh of record.shaped) if (mesh.morphTargetInfluences[shapeAt(mesh, name)] < row[name]) mesh.morphTargetInfluences[shapeAt(mesh, name)] = row[name];
}

/**
 * A face a module shows on THIS screen only (api.holdFace): over the held one, never in a row, a file or a message. `null` takes the
 * owner's away and gives the shapes back. Models with a file only, not a VRM.
 * @param {string} uuid @param {string} owner @param {Record<string, number> | null} weights @returns {boolean}
 */
export function localFace(uuid, owner, weights) {
	const record = mixers.get(uuid);
	const root = objectByUuid(uuid);
	if (!root || !record?.shaped?.length || !fileBytes.has(uuid)) return false;
	record.local ??= new Map();
	const held = heldFace(uuid);
	for (const name of Object.keys({ ...record.local.get(owner), ...weights })) holdShape(root, name, held[name] ?? 0);
	if (weights) record.local.set(owner, Object.assign(Object.create(null), weights));
	else record.local.delete(owner);
	keepHeldShapes(record);
	pokeScene();
	return true;
}

/** a save, an export or a send reads the scene: the faces shown on this screen only are off, also for the frames meanwhile */
let facesParked = false;
registerParkHook(() => {
	facesParked = true;
	mixers.forEach((record, uuid) => {
		const root = record.local?.size && objectByUuid(uuid);
		if (!root) return;
		const held = heldFace(uuid);
		for (const row of record.local?.values() ?? []) for (const name in row) holdShape(root, name, held[name] ?? 0);
	});
	return () => {
		facesParked = false;
		mixers.forEach((record) => record.local?.size && keepHeldShapes(record));
	};
});

/** the faces a module showed, gone with it @param {string} owner */
export const dropLocalFaces = (owner) => mixers.forEach((record, uuid) => record.local?.has(owner) && localFace(uuid, owner, null));

/** the expressions a VRM offers, or the shape keys of any other model @param {string} uuid @returns {string[]} */
export function vrmExpressionNames(uuid) {
	if (vrmMod?.isVrm(uuid)) return vrmMod.expressionNames(uuid);
	return [...new Set(shapedMeshes(objectByUuid(uuid)).flatMap((o) => Object.keys(o.morphTargetDictionary)))].filter((name) => name.length <= 64); // a longer name could not be held
}

/**
 * Hold a face (0..1): a VRM's expression, or a shape key of any other model. The weights live on the root (`userData.vrmExpressions`, riding
 * the bytes for joiners / saves); `replicate` sends them (an Inspector edit). The Set Expression
 * node passes false: its trigger stamp already reached every peer, which each run it themselves.
 * @param {string} uuid @param {string} name @param {number} weight @param {boolean} [replicate]
 */
export function setVrmExpression(uuid, name, weight, replicate = true) {
	name = String(name).slice(0, 64); // what a peer takes and a held row keeps
	const root = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	const w = Math.max(0, Math.min(1, Number(weight) || 0));
	// its file is still on the way (a big model takes seconds): held until it lands
	if (!root && !replicate) return parkFace(uuid, name, w);
	if (!root || !(vrmMod?.isVrm(uuid) ? vrmMod.setExpression(uuid, name, weight) : holdShape(root, name, w))) return false;
	root.userData.vrmExpressions = { ...faceRow(root.userData.vrmExpressions), [name]: w };
	pokeScene();
	if (replicate) {
		/** @type {any} */
		const peer = get(peers);
		peer?.send({ type: 'objectparams', parameter: 'expression', uuid, name, weight: w });
	}
	return true;
}

/** the held face of a model, a copy @param {string} uuid @returns {Record<string, number>} */
export const heldFace = (uuid) => faceRow(objectByUuid(uuid)?.userData?.vrmExpressions);

/** One undo step for a face somebody set; `before` = heldFace() from before the change. @param {string} uuid @param {Record<string, number>} before */
export function recordFace(uuid, before) {
	const after = heldFace(uuid);
	if (Object.keys({ ...before, ...after }).some((k) => (before[k] ?? 0) !== (after[k] ?? 0))) recordEntry({ kind: 'face', uuid, before, after });
}

registerHistoryKind('face', (entry, state) => {
	if (!objectByUuid(entry.uuid)) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	// a viewer now, or held by another person meanwhile: their screens would refuse it, so it does not happen here either
	if (!canEditObject(objectByUuid(entry.uuid)) || get(lockedObjects).some((l) => l[1] === entry.uuid && l[0] !== /** @type {any} */ (get(peers))?.peer?.id)) {
		showToast('Cannot undo/redo: that object cannot be edited right now');
		return false;
	}
	for (const name of Object.keys({ ...entry.before, ...entry.after })) setVrmExpression(entry.uuid, name, state?.[name] ?? 0);
	return true;
});

/** @param {string} uuid */
export function animatedImportPayload(uuid) {
	return fileBytes.get(uuid) ?? null;
}


// 96 R1: `userData.builtBones` is the row create_bones leaves on a rig it built (rig/bonesCore.js, which stays
// off the boot graph: only the number is repeated here, and bonesCore.test.js holds the two together). A row a
// NEWER app wrote is kept exactly as it is (nothing here rewrites it) and said once per tab.
const BUILT_BONES_KNOWN = 1;
let saidNewerBones = false;
/** @param {any} root */
function noteBuiltBones(root) {
	const v = Number(root?.userData?.builtBones?.v);
	if (!(v > BUILT_BONES_KNOWN) || saidNewerBones) return;
	saidNewerBones = true;
	showToast('A skeleton in this scene was made with a newer version of theprototype.app. It is kept as it is, and may move differently here. Reload to update.');
}

/**
 * Track an imported animated root: keep bytes, build the mixer. 33 P2: NOTHING AUTOPLAYS
 * any more — placing an animated GLB used to start (and loop) its FIRST clip at once, which
 * is how a door swung forever the moment it landed. The clip is selected, not playing; the
 * Animation panel's play button (or a Play Animation node) starts it. A root carrying a
 * `behavior` is handed to packBehavior instead (see the block above).
 * @param {any} root @param {any[]} animations @param {ArrayBuffer} bytes
 * @param {'gltf'|'fbx'|'vrm'} [kind] which parser those bytes need (default gltf; 57 M4 vrm)
 */
export function registerAnimatedImport(root, animations, bytes, kind = 'gltf') {
	noteBuiltBones(root);
	if (fileParts.get(root) !== root) root.traverse((/** @type {any} */ o) => fileParts.set(o, root));
	fileBytes.set(root.uuid, bytes);
	partRootLanded(); // 199: its inner nodes have this parse's uuids: authored sets saved for them are found again
	fileKinds.set(root.uuid, kind);
	restRows.set(root.uuid, captureRestRows(root));
	runtimeClips.delete(root.uuid);
	const mixer = new THREE.AnimationMixer(root);
	/** @type {Record<string, any>} */
	const actions = {};
	/** @type {Record<string, number>} */
	const durations = {};
	animations.forEach((clip) => {
		actions[clip.name] = mixer.clipAction(clip);
		durations[clip.name] = clip.duration;
	});
	const embeddedOff = !!root.userData.clipsOff;
	if (kind !== 'vrm') for (const [name, w] of Object.entries(faceRow(root.userData.vrmExpressions))) holdShape(root, name, w);
	mixers.set(root.uuid, { mixer, actions, durations, rest: captureRest(root), embedded: animations.map((c) => c.name), embeddedOff, shaped: kind === 'vrm' ? [] : shapedMeshes(root) });
	root.userData.animatedClips = animations.map((c) => c.name);
	const spec = normalizeBehavior(root.userData.behavior);
	if (spec && !actions[spec.clip]) {
		// a behavior naming a clip the file does not have drives nothing — say so once
		console.log('behavior clip "' + spec.clip + '" not in', root.name, Object.keys(actions));
	}
	if (spec && actions[spec.clip]) {
		root.userData.behavior = spec;
		behaviors.set(root.uuid, spec);
	} else delete root.userData.behavior;
	const first = spec && actions[spec.clip] ? spec.clip : embeddedOff ? undefined : animations[0]?.name;
	animatedObjects.update((map) => ({
		...map,
		[root.uuid]: { clips: embeddedOff ? [] : animations.map((c) => c.name), clip: first, playing: false, speed: 1 }
	}));
	if (behaviors.has(root.uuid)) behaviorHooks.registered?.(root.uuid);
	// 57 M4: a VRM's runtime (spring bones, expressions) and its own humanoid map come first
	const vrmReady = kind === 'vrm' ? adoptVrmRoot(root) : Promise.resolve();
	// 57 M2: a humanoid config (clips applied from another rig) is rebuilt on THIS peer; the code
	// for it loads only for a model that has one
	if (root.userData?.character?.clips?.length)
		void vrmReady
			.then(() => import('./humanoid/humanoidRig.js'))
			.then((m) => m.rebuildHumanoidClips(root.uuid));
	attachClipRefs(root.uuid); // 57 M1
	loadGraphRuntime(root); // 57 M11
	for (const fn of registeredListeners) {
		try {
			fn(root.uuid);
		} catch (error) {
			console.log('animated registration listener failed', error);
		}
	}
}

/** the clips in the model's own file, as its mixer holds them (one a clip file of the same name took over is stashed) @param {any} record @returns {any[]} */
const ownClipsOf = (record) => (record.embedded ?? []).map((/** @type {string} */ name) => (record.assets?.[name] ? record.stashed?.[name] : record.actions[name])?.getClip()).filter(Boolean);

/**
 * A duplicate of a rigged model is one too: the same file, a mixer of its own, and the clip the first one plays. Every
 * peer makes the copy itself, from its own model. Call it with the copy in the scene and its uuids set.
 * @param {Map<any, any>} twins node -> its copy, for the whole copied tree
 */
export function copyAnimatedImports(twins) {
	for (const [from, to] of twins) {
		const bytes = fileBytes.get(from.uuid);
		const record = mixers.get(from.uuid);
		if (!bytes || !record || record.mixer.getRoot() !== from) continue;
		const state = get(animatedObjects)[from.uuid];
		/** @type {Map<any, any>} */
		const rest = new Map();
		for (const [node, row] of record.rest ?? []) if (twins.has(node)) rest.set(twins.get(node), row);
		// a clip or a door starts from the rest pose, not from the frame the copy was made in
		if (state?.playing || behaviors.has(from.uuid))
			for (const [node, r] of rest) {
				node.position.fromArray(r.p);
				node.quaternion.fromArray(r.q);
				node.scale.fromArray(r.s);
			}
		// a track names its node, or holds the uuid of one without a name
		const byUuid = new Map([...twins].map(([a, b]) => [a.uuid, b.uuid]));
		const clips = ownClipsOf(record).map((clip) => {
			const dot = (/** @type {any} */ t) => t.name.indexOf('.');
			if (!clip.tracks.some((/** @type {any} */ t) => byUuid.has(t.name.slice(0, dot(t))))) return clip;
			const own = clip.clone();
			for (const t of own.tracks) t.name = (byUuid.get(t.name.slice(0, dot(t))) ?? t.name.slice(0, dot(t))) + t.name.slice(dot(t));
			return own;
		});
		const rows = restRows.get(from.uuid);
		const kind = animatedImportKind(from.uuid);
		registerAnimatedImport(to, clips, bytes, kind);
		const reading = /** @type {any} */ (arriving.get(from.uuid));
		if (reading) (reading.copies ??= []).push(to.uuid);
		if (rows) restRows.set(to.uuid, rows);
		/** @type {any} */ (mixers.get(to.uuid)).rest = rest;
		if (state) setAnimationState(to.uuid, { clip: state.clip, playing: state.playing, speed: state.speed, ...(Number.isFinite(state.at) ? { at: state.at } : {}) }, false);
		// springs, expressions and the bone map of a VRM come only from its file
		if (kind === 'vrm' && !to.userData.transient) void applyObjectFile({ ...fileFields(to), replace: true });
	}
}

/**
 * 37 R3: a PROCEDURAL functional item — a parametric door or casement window whose moving
 * parts are BUILT from its params (arch/archParts.js), not parsed from a file. It joins the 33
 * behaviour runtime exactly like a pack door (packBehavior poses it, the `behavior` message
 * carries its state, the frame collider is cut round its opening) but it has NO bytes, so it is
 * never sent, saved or undone as an animated import: every peer rebuilds the parts from the
 * replicated params. Registering again (a param edit rebuilt the parts) replaces the mixer.
 * @param {any} root @param {any[]} animations @param {any} rawSpec
 * @returns {boolean} registered
 */
export function registerProceduralBehavior(root, animations, rawSpec) {
	if (fileBytes.has(root.uuid)) return false; // a real import keeps its own registration
	const old = mixers.get(root.uuid);
	if (old) {
		old.mixer.stopAllAction();
		old.mixer.uncacheRoot(old.mixer.getRoot());
	}
	const spec = normalizeBehavior(rawSpec);
	const mixer = new THREE.AnimationMixer(root);
	/** @type {Record<string, any>} */
	const actions = {};
	/** @type {Record<string, number>} */
	const durations = {};
	for (const clip of animations) {
		actions[clip.name] = mixer.clipAction(clip);
		durations[clip.name] = clip.duration;
	}
	if (!spec || !actions[spec.clip]) {
		dropProceduralBehavior(root.uuid);
		return false;
	}
	mixers.set(root.uuid, { mixer, actions, durations });
	behaviors.set(root.uuid, spec);
	animatedObjects.update((map) => ({
		...map,
		[root.uuid]: { clips: animations.map((c) => c.name), clip: spec.clip, playing: false, speed: 1 }
	}));
	behaviorHooks.registered?.(root.uuid);
	return true;
}

/** forget a procedural item (deleted, or no longer moves); a file-backed import is left alone @param {string} uuid */
export function dropProceduralBehavior(uuid) {
	if (fileBytes.has(uuid)) return;
	const record = mixers.get(uuid);
	if (record) record.mixer.stopAllAction();
	dropAnimatedImport(uuid);
}

/**
 * 96 R5: the uuid of the animated model `object` is a PART of (a bone, a named node — never the
 * model's own root), or null. A flow effect on such a part runs in the pose stage, after the mixer.
 * @param {any} object @returns {string | null}
 */
export function animatedPartRoot(object) {
	if (!mixers.size) return null;
	for (let o = object?.parent; o; o = o.parent) if (mixers.has(o.uuid)) return o.uuid;
	return null;
}

/**
 * 96 union-2 (R5.6): make the mixer WRITE a staged part this frame. The pose stage puts a staged part back on its base
 * before the mixers (flowRuntime preparePoseStage), but three's PropertyMixer.apply sets a channel only when its mixed
 * value differs from the last frame's accumulator, so a frame whose clock repeats left the part on its base and the
 * script added its offset to that (one frame of base + offset). Poisoning both accumulators of the part's bindings makes
 * the next apply() write; the next frame's comparison is ordinary again. Three internals (0.186), pinned by unit
 * poseStageWrite. @param {any} mixer @param {any} part
 */
export function forceMixerWriteOn(mixer, part) {
	for (const pm of mixer?._bindings ?? []) {
		if (pm?.binding?.node !== part || !pm.buffer || !(pm.valueSize > 0)) continue;
		pm.buffer[pm.valueSize] = NaN;
		pm.buffer[2 * pm.valueSize] = NaN;
	}
}
/** forceMixerWriteOn for a part of an animated model (its own model's mixer) @param {any} part */
export function forceMixerWrite(part) {
	const uuid = animatedPartRoot(part);
	if (uuid) forceMixerWriteOn(mixers.get(uuid)?.mixer, part);
}

/** when the transport's clip began, on runtimeClock (placed once per stamp, see stampOnClock) @param {any} record @param {number} at @param {number} clock */
function beganAt(record, at, clock) {
	if (record.beganStamp !== at) {
		record.beganStamp = at;
		record.began = stampOnClock(at, clock);
	}
	return record.began;
}

/** Per-frame from the scene loop: pose = pure function of the synced clock */
export function tickAnimatedMixers() {
	const states = get(animatedObjects);
	const time = runtimeNow();
	// how long ago something was reads this one: `time` starts again at 00:00 UTC
	const clock = runtimeClock();
	// 57 M12: parts models arriving by a load or a peer's sync (throttled)
	sweepPartsModels(time);
	// 57 M11: the Animation states graphs feed their pose drivers first (lazy; absent = none)
	if (graphTick) graphTick(clock);
	mixers.forEach((record, uuid) => {
		if (behaviors.has(uuid)) return; // 33 P2: packBehavior poses these
		if (!record.mixer.getRoot().parent) return; // deleted: an undo step may still hold it
		// 57 M3: a Blend by Speed node (or a state machine) drives this model's weights LOCALLY
		const driver = drivers.get(uuid);
		if (driver && (driver.hold || (clock - driver.stamp < DRIVER_STALE_S && clock >= driver.stamp - 1))) return applyDriver(record, driver, time, clock);
		if (driver) releaseDriver(uuid, record);
		const state = states[uuid];
		if (!state || !state.playing || !state.clip) return;
		const { mixer, durations, actions } = record;
		const duration = durations[state.clip] || 1;
		const speed = state.speed * (record.clipSpeed?.[state.clip] ?? 1);
		// 57 M8: a clip ref set to play ONCE holds its last frame (timed from the stamp it began at)
		const at = beganAt(record, Number(state.at), clock);
		const once = record.clipOnce?.[state.clip] && Number.isFinite(at);
		const t = once ? Math.min(Math.max((clock - at) * speed, 0), duration - 1e-4) : (time * speed) % duration;
		// 57 M3: a CROSSFADE — from `at` for `fade` seconds both clips play and their weights cross,
		// on every peer from the same stamp (no message per frame, no snap)
		const fromName = state.from ?? '';
		const fade = Number(state.fade) || 0;
		const from = fromName ? actions[fromName] : null;
		if (from && fade > 0 && clock - at < fade) {
			const k = Math.min(1, Math.max(0, (clock - at) / fade));
			const w = k * k * (3 - 2 * k);
			const to = actions[state.clip];
			if (!from.isScheduled()) from.play();
			if (to && !to.isScheduled()) to.play();
			const fromSpeed = (state.fromSpeed ?? state.speed) * (record.clipSpeed?.[fromName] ?? 1);
			from.setEffectiveWeight(1 - w);
			from.time = (time * fromSpeed) % (durations[fromName] || 1);
			if (to) {
				to.setEffectiveWeight(w);
				to.time = t;
			}
			if (record.layers?.length) poseLayers(record, time, new Set([fromName, state.clip])); // 96 R5
			mixer.update(0);
			return;
		}
		if (from?.isScheduled()) {
			from.stop();
			actions[state.clip]?.setEffectiveWeight(1);
		}
		// 96 R5: layers play over the clip, each on its own phase of the clock — so the base takes its
		// time explicitly and the mixer evaluates once (setTime would push every action to `t`)
		if (record.layers?.length && poseLayers(record, time, new Set([state.clip]))) {
			const base = actions[state.clip];
			if (base) {
				if (!base.isScheduled()) base.play();
				base.time = t;
			}
			mixer.update(0);
			return;
		}
		mixer.setTime(t);
	});
	// a held face stays under the clips
	mixers.forEach((record) => record.shaped?.length && keepHeldShapes(record));
	// 57 M4: spring bones + expressions, after the mixers posed the bones
	vrmMod?.tickVrms();
	// 57 M12: objects attached to a socket follow it, after the sockets were posed this frame
	if (socketFollowers.size) followSockets();
}

// ---- 57 M12: ATTACH TO A SOCKET ------------------------------------------------------------
// `userData.attachTo = {uuid, socket, offset: [px,py,pz, qx,qy,qz,qw]}` on an object makes it
// follow a named node of a model (a sword in a hand, a lamp on a rotor arm). A CONSTRAINT, not a
// re-parent: the object stays a top-level object (its own saves, sync and undo are untouched) and
// every peer places it each frame from the socket it poses itself — no message per frame.

/** uuid of the follower -> its attach spec @type {Map<string, {uuid: string, socket: string, offset: number[]}>} */
const socketFollowers = new Map();
const _sm = new THREE.Matrix4();
const _so = new THREE.Matrix4();
const _sp = new THREE.Vector3();
const _sq = new THREE.Quaternion();
const _ss = new THREE.Vector3();

/** (re)read one object's attach spec @param {any} object */
export function syncSocketFollower(object) {
	const a = object?.userData?.attachTo;
	if (a && typeof a.uuid === 'string' && typeof a.socket === 'string') socketFollowers.set(object.uuid, { uuid: a.uuid, socket: a.socket, offset: Array.isArray(a.offset) && a.offset.length === 7 ? a.offset : [0, 0, 0, 0, 0, 0, 1] });
	else socketFollowers.delete(object?.uuid);
}

/** the node a socket names; '' = the model itself, whatever it is called by then @param {any} model @param {string} socket */
const socketNode = (model, socket) => (socket === '' ? model : (model?.getObjectByName(socket) ?? model?.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(socket))));

/**
 * Attach an object to a model's socket (a named node), or detach it (`socket` null). `snap` puts
 * it ON the socket; otherwise it keeps where it stands relative to the socket. Applied here and —
 * unless `replicate` / `record` is false — ONE `objectparams 'attachTo'` message and ONE
 * `attachTo` undo entry. A detach leaves the object where it was last placed.
 * @param {string} itemUuid @param {string | null} modelUuid @param {string | null} socket
 * @param {{snap?: boolean, replicate?: boolean, record?: boolean, spec?: any}} [opts] `spec` = an exact stored spec (undo / a peer)
 * @returns {boolean}
 */
export function attachToSocket(itemUuid, modelUuid, socket, opts = {}) {
	const group = get(objectsGroup);
	const item = group?.getObjectByProperty('uuid', itemUuid);
	if (!item) return false;
	const before = item.userData?.attachTo ?? null;
	/** @type {any} */
	let after = null;
	if (opts.spec !== undefined) after = opts.spec;
	else if (modelUuid && typeof socket === 'string') {
		const model = group.getObjectByProperty('uuid', modelUuid);
		const node = socketNode(model, socket);
		if (!model || !node || model === item || item.getObjectByProperty('uuid', model.uuid)) return false;
		let offset = [0, 0, 0, 0, 0, 0, 1];
		if (!opts.snap) {
			node.updateWorldMatrix(true, false);
			item.updateWorldMatrix(true, false);
			const rel = new THREE.Matrix4().copy(node.matrixWorld).invert().multiply(item.matrixWorld);
			const p = new THREE.Vector3();
			const q = new THREE.Quaternion();
			rel.decompose(p, q, new THREE.Vector3());
			offset = [...p.toArray(), ...q.toArray()];
		}
		after = { uuid: model.uuid, socket: node === model ? '' : node.name, offset };
	}
	if (JSON.stringify(before) === JSON.stringify(after)) return false;
	if (after) item.userData.attachTo = after;
	else delete item.userData.attachTo;
	syncSocketFollower(item);
	if (!after) {
		// detached: tell everyone where it was left (the follow was local on every peer)
		/** @type {any} */
		const peer = get(peers);
		if (peer && opts.replicate !== false) peer.send({ type: 'move', uuid: item.uuid, pos: item.position.toArray(), rot: item.rotation.toArray(), scale: item.scale.toArray() });
	}
	if (opts.record !== false) recordEntry({ kind: 'attachTo', uuid: item.uuid, before, after });
	if (opts.replicate !== false) {
		/** @type {any} */
		const peer = get(peers);
		if (peer) peer.send({ type: 'objectparams', parameter: 'attachTo', uuid: item.uuid, attachTo: after });
	}
	return true;
}

registerHistoryKind('attachTo', (entry, state) => {
	if (!get(objectsGroup)?.getObjectByProperty('uuid', entry.uuid)) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	attachToSocket(entry.uuid, null, null, { spec: state ?? null, record: false });
	return true;
});

/** the sockets (named nodes) a model offers, for a picker @param {string} uuid @returns {string[]} */
export function socketsOf(uuid) {
	const model = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	/** @type {string[]} */
	const out = [];
	model?.traverse((/** @type {any} */ o) => {
		if (o !== model && o.name && !o.isMesh && !o.isSkinnedMesh) out.push(o.name);
	});
	return out;
}

function followSockets() {
	const group = get(objectsGroup);
	if (!group) return;
	for (const [uuid, a] of socketFollowers) {
		const obj = group.getObjectByProperty('uuid', uuid);
		const model = group.getObjectByProperty('uuid', a.uuid);
		const socket = socketNode(model, a.socket);
		if (!obj || !socket || obj.userData?.attachTo?.uuid !== a.uuid) {
			if (!obj) socketFollowers.delete(uuid);
			else syncSocketFollower(obj); // it names another model by now, or none
			continue;
		}
		socket.updateWorldMatrix(true, false);
		_so.compose(_sp.set(a.offset[0], a.offset[1], a.offset[2]), _sq.set(a.offset[3], a.offset[4], a.offset[5], a.offset[6]), _ss.set(1, 1, 1));
		_sm.multiplyMatrices(socket.matrixWorld, _so);
		// into the follower's parent frame (normally the scene root)
		if (obj.parent) {
			obj.parent.updateWorldMatrix(true, false);
			_sm.premultiply(_so.copy(obj.parent.matrixWorld).invert());
		}
		_sm.decompose(_sp, _sq, _ss);
		obj.position.copy(_sp);
		obj.quaternion.copy(_sq);
	}
}

// ---- 57 M3: LOCAL POSE DRIVERS (Blend by Speed, the Animation states graph) ---------------
// A driver sets per-clip WEIGHTS and rates every frame from inputs every peer already has (a
// speed derived from the replicated transform, synced parameters), so it needs no message: each
// peer blends its own copy. It overrides the transport while it is fresh, and lets go when its
// node stops feeding it (deleted, or the graph stopped).

const DRIVER_STALE_S = 0.5;
/** 57 M3: a driver weight below this sits out of the blend (see applyDriver) */
const DRIVER_MIN_WEIGHT = 0.01;

// ---- 57 M11: the ANIMATION STATES graph on a model -----------------------------------------
// `userData.animGraph` (tpanim/animGraph.js's shape) is config: it rides the objectfile message,
// saves and undo (rootDataFields), a change is ONE `objectparams 'animGraph'` message + ONE
// `animGraph` undo entry, and every peer evaluates it itself (tpanim/animGraphRuntime.js, loaded
// only when a model has one) into the model's pose driver.

/** @type {((time: number) => void) | null} */
let graphTick = null;
/** the graph runtime plugs its per-frame step in here @param {((time: number) => void) | null} fn */
export function setAnimGraphTick(fn) {
	graphTick = fn;
}

/** userData changed under the clip panels: a shallow copy re-runs every subscriber */
function pokeClipModels() {
	animatedObjects.update((map) => ({ ...map }));
}

/** @param {any} root */
function loadGraphRuntime(root) {
	if (!root?.userData?.animGraph && !graphTick) return;
	void import('./tpanim/animGraphRuntime.js').then((m) => m.syncAnimGraph(root.uuid));
}

/**
 * Set (or clear, with null) a model's Animation states graph — ONE message, ONE undo step.
 * @param {string} uuid @param {any} graph @param {{replicate?: boolean, record?: boolean, ready?: boolean}} [opts]
 *   ready: `graph` is a normalized one, or null: written at once, nothing is waited for
 */
export async function setAnimGraph(uuid, graph, opts = {}) {
	const root = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!root && opts.replicate === false) return parkEarly(uuid, { graph: graph ?? null });
	if (!root || !ensureClipModel(root)) return false;
	const after = graph && !opts.ready ? (await import('./tpanim/animGraph.js')).normalizeAnimGraph(graph) : (graph ?? null);
	const before = root.userData.animGraph ?? null;
	if (JSON.stringify(before) === JSON.stringify(after)) return false;
	if (after) root.userData.animGraph = after;
	else delete root.userData.animGraph;
	loadGraphRuntime(root);
	pokeClipModels();
	if (opts.record !== false) recordEntry({ kind: 'animGraph', uuid, before, after });
	if (opts.replicate !== false) {
		/** @type {any} */
		const peer = get(peers);
		if (peer) peer.send({ type: 'objectparams', parameter: 'animGraph', uuid, animGraph: after });
	}
	return true;
}

registerHistoryKind('animGraph', (entry, state) => {
	if (!get(objectsGroup)?.getObjectByProperty('uuid', entry.uuid)) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	// ready = at once: the next part of the same step may swap the model, which carries the graph over
	void setAnimGraph(entry.uuid, state, { record: false, ready: true });
	return true;
});
/** @type {Map<string, {weights: Record<string, number>, rates: Record<string, number>, phase: Record<string, number>, stamp: number, last: number, hold?: boolean, times?: Record<string, number> | null}>} */
const drivers = new Map();

/**
 * Feed a model's blend for this frame: `weights` per clip name (normalized here), `rates` = clip
 * seconds per second for each (1 = its own speed). LOCAL, never sent. 57 M8: `times` pins clips
 * at absolute clip times (the Animation window's scrub preview) and `hold` keeps the driver until
 * `clearPoseDriver`, with no per-frame feeding.
 * @param {string} uuid @param {Record<string, number>} weights @param {Record<string, number>} [rates]
 * @param {{times?: Record<string, number>, hold?: boolean}} [opts]
 */
export function setPoseDriver(uuid, weights, rates = {}, opts = {}) {
	if (!mixers.has(uuid) || behaviors.has(uuid)) return false;
	const now = runtimeClock();
	const d = drivers.get(uuid) ?? { weights: {}, rates: {}, phase: {}, stamp: now, last: now };
	d.weights = weights;
	d.rates = rates;
	d.stamp = now;
	d.hold = !!opts.hold;
	d.times = opts.times ?? null;
	drivers.set(uuid, d);
	return true;
}

/** stop driving a model (it returns to its transport) @param {string} uuid */
export function clearPoseDriver(uuid) {
	const record = mixers.get(uuid);
	if (record) releaseDriver(uuid, record);
	else drivers.delete(uuid);
}

/** is a driver feeding this model now? @param {string} uuid */
export function poseDriverOf(uuid) {
	const d = drivers.get(uuid);
	return d && runtimeClock() - d.stamp < DRIVER_STALE_S ? { weights: { ...d.weights } } : null;
}

/** @param {any} record @param {any} d @param {number} time @param {number} clock */
function applyDriver(record, d, time, clock) {
	const dt = Math.min(Math.max(clock - d.last, 0), 0.1);
	d.last = clock;
	// a sliver of weight (a blend's tail: run at 0.0004 beside walk) costs a whole skeleton's
	// evaluation and shows nothing — below 1 % a clip sits out and the rest renormalize
	let floor = DRIVER_MIN_WEIGHT;
	let top = 0;
	for (const name of Object.keys(d.weights)) if (record.actions[name]) top = Math.max(top, d.weights[name]);
	if (top < floor) floor = top; // every weight that small: the strongest still plays (never the rest pose)
	const live = (/** @type {string} */ name) => d.weights[name] > 0 && d.weights[name] >= floor;
	let sum = 0;
	for (const name of Object.keys(d.weights)) if (record.actions[name] && live(name)) sum += d.weights[name];
	/** 96 R5: the clips the blend plays (a layer it does not weigh still plays over it) @type {Set<string>} */
	const blended = new Set();
	const layerNames = new Set((record.layers ?? []).map((/** @type {any} */ l) => l.name));
	for (const [name, action] of Object.entries(record.actions)) {
		const w = sum > 0 && live(name) ? d.weights[name] / sum : 0;
		const a = /** @type {any} */ (action);
		if (w <= 0) {
			if (a.isScheduled() && !layerNames.has(name)) a.stop();
			continue;
		}
		blended.add(name);
		if (!a.isScheduled()) a.play();
		const duration = record.durations[name] || 1;
		const rate = (d.rates[name] ?? 1) * (record.clipSpeed?.[name] ?? 1);
		const pinned = d.times?.[name];
		if (Number.isFinite(pinned)) d.phase[name] = Math.min(Math.max(/** @type {number} */ (pinned), 0), duration - 1e-4);
		else d.phase[name] = ((d.phase[name] ?? (time * rate) % duration) + dt * rate) % duration;
		a.setEffectiveWeight(w);
		a.time = d.phase[name];
	}
	if (record.layers?.length) poseLayers(record, time, blended);
	record.mixer.update(0);
}

/** @param {string} uuid @param {any} record */
function releaseDriver(uuid, record) {
	drivers.delete(uuid);
	for (const action of Object.values(record.actions)) {
		/** @type {any} */ (action).stop();
		/** @type {any} */ (action).setEffectiveWeight(1);
	}
	const state = get(animatedObjects)[uuid];
	if (state?.playing && state.clip) record.actions[state.clip]?.play();
}

/**
 * 57 M8: per-clip playback factors from the refs (speed multiplier, play-once) — kept on the record
 * so the tick reads plain numbers. 96 R5: and the LAYERS. @param {string} uuid @param {{name: string, speed?: number, loop?: boolean, layer?: boolean, weight?: number, additive?: boolean}[]} refs
 */
export function setClipPlayback(uuid, refs) {
	const record = mixers.get(uuid);
	if (!record) return;
	/** @type {Record<string, number>} */
	const speed = {};
	/** @type {Record<string, boolean>} */
	const once = {};
	for (const r of refs) {
		if (r.speed && r.speed !== 1) speed[r.name] = r.speed;
		if (r.loop === false) once[r.name] = true;
	}
	record.clipSpeed = speed;
	record.clipOnce = once;
	// 96 R5: the layers, in ref order (a layer that went stops; poseLayers schedules the rest)
	const layers = layersOf(refs);
	for (const old of record.layers ?? []) if (!layers.some((l) => l.name === old.name)) record.actions[old.name]?.stop();
	record.layers = layers;
}

/**
 * Apply clip/playing/speed (local UI and remote objectparams both land here).
 * @param {string} uuid @param {{clip?: string, playing?: boolean, speed?: number, at?: number, fade?: number, from?: string, fromSpeed?: number}} next @param {boolean} replicate
 */
export function setAnimationState(uuid, next, replicate = true) {
	const entry = get(animatedObjects)[uuid];
	const record = mixers.get(uuid);
	if ((!entry || !record) && !replicate && !get(objectsGroup)?.getObjectByProperty('uuid', uuid)) {
		parkEarly(uuid, { state: { ...(early.get(uuid)?.state ?? {}), ...next } });
		return;
	}
	if (!entry || !record) return;
	// 33 P2: a functional item has no transport. Pressing play on one in the Animation panel
	// or the Inspector is a LOCAL PREVIEW — never sent, never saved, back to rest at the end
	// (the user's rule: previewing a door in Edit must not leave it open in the file)
	if (behaviors.has(uuid)) {
		if (replicate && (next.playing || next.clip))
			behaviorHooks.preview?.(uuid, next.clip ?? entry.clip);
		return;
	}
	/** @type {any} */
	const state = { ...entry, ...next };
	// a transport change overrides a clip waiting to resume (pruneClipActions)
	delete state.resume;
	const changed = !!next.clip && next.clip !== entry.clip;
	// 57 M3: the moment the clip began (`at`, a synced stamp — the trigger's, when a node played it)
	// times a play-once clip and a crossfade. A remote state carries its own; a local change takes
	// the caller's, else now. `fade` > 0 on a clip change while one plays = a crossfade from it.
	if (replicate || next.at === undefined) {
		if (changed || (next.playing && !entry.playing)) state.at = Number.isFinite(next.at) ? next.at : runtimeNow();
		if (changed && Number(next.fade) > 0 && entry.playing && entry.clip && record.actions[entry.clip]) {
			state.from = entry.clip;
			state.fromSpeed = entry.speed;
			state.fade = Math.min(5, Number(next.fade));
		} else if (changed) {
			delete state.from;
			delete state.fromSpeed;
			delete state.fade;
		}
	}
	animatedObjects.update((map) => ({ ...map, [uuid]: state }));
	if (changed) {
		Object.entries(record.actions).forEach(([name, action]) => {
			if (name !== state.from) action.stop();
		});
		// 57 M3: stop() keeps an action's weight, so one left mid-crossfade would play half-strength
		record.actions[state.clip]?.setEffectiveWeight(1).play();
	}
	// 33 P2: nothing autoplays at registration any more, so the FIRST play is what schedules
	// the action — without this a press (or a restored `playing: true`) changed the state and
	// moved nothing
	if (state.playing && state.clip && !record.actions[state.clip]?.isScheduled()) {
		Object.values(record.actions).forEach((action) => action.stop());
		// 57 M3: stop() keeps an action's weight, so one left mid-crossfade would play half-strength
		record.actions[state.clip]?.setEffectiveWeight(1).play();
	}
	if (!state.playing && next.playing === false) {
		stopLayers(record); // 96 R5: a stopped transport stops its layers too
		record.mixer.setTime(0);
	}
	if (replicate) {
		/** @type {any} */
		const peer = get(peers);
		if (peer)
			peer.send({
				type: 'objectparams',
				parameter: 'animation',
				uuid: uuid,
				clip: state.clip,
				playing: state.playing,
				speed: state.speed,
				// 57 M3: additive — absent for a peer that sends no stamp (it then plays on the clock)
				...(Number.isFinite(state.at) ? { at: state.at } : {}),
				...(state.from ? { from: state.from, fromSpeed: state.fromSpeed, fade: state.fade } : {})
			});
	}
}

/** files being read, by object: a delete, a clear or a newer file takes the older one's place @type {Map<string, object>} */
const arriving = new Map();
stillArriving.add((uuid) => arriving.has(uuid));
/** The object was deleted: a file still being read for it does not land. @param {string} uuid */
export function forgetArriving(uuid) {
	arriving.delete(uuid);
}

// ---- objects a person put INSIDE a model (a hat on a bone, a box dropped on it in the object list) ----
// They are no part of its file, so a new file for it (a rig edit) has to hand them on.

/** the nodes a model's own file made -> that model's root @type {WeakMap<any, any>} */
const fileParts = new WeakMap();

/** what the app draws by itself inside an object is made again, never handed on @param {any} o */
const madeByApp = (o) => !!o.userData?.localOnly || Object.keys(o.userData ?? {}).some((key) => key.startsWith('__') && key !== '__localOnly');

/** what is set on a model beside its file, each value on its own @param {any} root @returns {Record<string, any>} */
function setOn(root) {
	const { buffer, kind, uuid, userData, parent, visible, ...rest } = /** @type {any} */ (fileFields(root));
	return { ...rest, visible: root.visible, ...Object.fromEntries(Object.entries(userData ?? {}).map(([key, value]) => ['userData.' + key, value])) };
}

/**
 * A model stands and is edited while its new file is read: what changed since the file was sent is newer than the file.
 * @param {any} data @param {Record<string, any>} was @param {Record<string, any>} is
 */
function withLaterEdits(data, was, is) {
	const out = { ...data, userData: { ...data.userData } };
	for (const key of new Set([...Object.keys(was), ...Object.keys(is)])) {
		if (JSON.stringify(was[key]) === JSON.stringify(is[key])) continue;
		const row = key.startsWith('userData.') ? key.slice(9) : '';
		if (row) out.userData[row] = is[key];
		else out[key] = is[key];
		if (row && is[key] === undefined) delete out.userData[row];
	}
	return out;
}

/** the nearest model an object stands in without being a part of its file @param {any} o @returns {any} */
function hostOf(o) {
	for (let p = o?.parent; p; p = p.parent) if (fileBytes.has(p.uuid)) return fileParts.get(o) === p ? null : p;
	return null;
}

/**
 * An object that stands INSIDE a model (an older version put it there) follows that part instead, as one dropped there
 * now does: the model is saved and sent as its file, so what stands in it would be in no save.
 * @param {string} uuid @returns {boolean}
 */
export function hangOnModel(uuid) {
	const group = get(objectsGroup);
	const o = group?.getObjectByProperty('uuid', uuid);
	const model = hostOf(o);
	if (!model) return false;
	let part = o.parent;
	while (part !== model && !part.name) part = part.parent;
	group.attach(o);
	return attachToSocket(uuid, model.uuid, part === model ? '' : part.name, { replicate: false, record: false });
}

/** a name as any of the writers may have changed it: cleaned, with a number put behind it @param {any} name */
const plainName = (name) => THREE.PropertyBinding.sanitizeNodeName(String(name ?? '')).replace(/(_\d+)+$/, '');

/**
 * A crash copy, and a model saved inside a group, also hold the model as a still copy, with the objects an older version
 * let stand inside it. The file takes that copy's place: what is no part of the file is handed on.
 * @param {any} twin the still copy, out of the scene @param {any} root @param {Set<string>} models saved as files of their own
 * @returns {string[]} the objects handed on
 */
function guestsOfTwin(twin, root, models) {
	const parts = filePartsOf(root);
	const own = new Set(parts.map((o) => plainName(o.name)));
	/** @type {{o: any, on: string}[]} */
	const found = [];
	const walk = (/** @type {any} */ node, /** @type {string} */ on) => {
		for (const o of node.children) {
			if (models.has(o.uuid)) continue;
			let shape = false;
			o.traverse((/** @type {any} */ n) => (shape ||= (n.isMesh && !n.isSkinnedMesh) || n.isLight));
			if (shape && o.name && !own.has(plainName(o.name)) && !madeByApp(o)) found.push({ o, on });
			else walk(o, plainName(o.name) || on);
		}
	};
	walk(twin, '');
	for (const { o, on } of found) {
		((on && parts.find((n) => n !== root && plainName(n.name) === on)) || root).add(o);
		hangOnModel(o.uuid);
	}
	return found.map(({ o }) => o.uuid);
}

/** the file's own nodes, in the file's order @param {any} root @returns {any[]} */
function filePartsOf(root) {
	/** @type {any[]} */
	const out = [];
	const walk = (/** @type {any} */ o) => {
		out.push(o);
		for (const child of o.children) if (fileParts.get(child) === root) walk(child);
	};
	walk(root);
	return out;
}

/**
 * The objects on a model that is about to leave the scene. @param {any} old
 * @returns {(root: any) => void} puts each on the same part of the new model; that part gone = on the model, where it stood
 */
function takeGuests(old) {
	const parts = filePartsOf(old);
	old.updateWorldMatrix(true, true);
	const inverse = old.matrixWorld.clone().invert();
	const guests = parts.flatMap((node, at) =>
		node.children
			.filter((/** @type {any} */ o) => fileParts.get(o) !== old && !madeByApp(o))
			.map((/** @type {any} */ o) => ({ o, at, name: node.name, stood: inverse.clone().multiply(o.matrixWorld) }))
	);
	return (root) => {
		const now = filePartsOf(root);
		for (const { o, at, name, stood } of guests) {
			const seat = at === 0 ? root : now.length === parts.length ? now[at] : name && now.find((n) => n.name === name);
			if (!seat) stood.decompose(o.position, o.quaternion, o.scale);
			(seat || root).add(o);
		}
	};
}

/** Receive side of the raw-bytes sync (a local restore may pass `live`, see
 * animatedImportsRestore). `opts.inbound`: the message came from a peer, so nothing in it makes the
 * object a draft here (clearInboundDraftFlags) @param {any} data @param {{inbound?: boolean}} [opts]
 * @returns {Promise<any>} the model that landed; nothing when none did */
export async function applyObjectFile(data, opts = {}) {
	const group = get(objectsGroup);
	if (!group) return;
	// the objects group is the container, never the object a file replaces (it would be found by id here)
	if (data.uuid === group.uuid) return;
	let held = group.getObjectByProperty('uuid', data.uuid);
	// 57 M6: a rig fix REPLACES the bytes — the new file is parsed and takes the held tree's place (its
	// transform, config and clip state ride the message like any arrival). The old model stands until then:
	// a file that cannot be read loses nothing, and the next undo step finds the object.
	const old = data.replace ? held : null;
	const asSent = old ? setOn(old) : null;
	const stoodIn = old?.parent;
	if (old) held = undefined;
	if (held) {
		// R22 round 32 — AN ARRIVAL HEAL, and deliberately NOT a re-parse. A rig's
		// geometry is not scene-editable (it travels as its original file bytes precisely
		// because nothing in the app can rewrite it), so the only thing that can have
		// diverged is what an editor CAN touch: where it stands, what it is called, and
		// which clip it is playing. Re-parsing would rebuild the mixer and restart the
		// animation on every walk-in for no gain.
		if (!data.override) return;
		if (data.name) held.name = data.name;
		// the message says all there is: a row it does not carry was taken off while this peer was away
		const rows = (opts.inbound ? withoutDraftFlag(data.userData) : data.userData) ?? {};
		const face = heldFace(data.uuid);
		const retargeted = !!(held.userData.character || data.character);
		for (const key of Object.keys(held.userData)) if (!(key in rows) && !SET_BY_NAME.has(key) && !CARRIED_ELSEWHERE.has(key) && !key.startsWith('__')) delete held.userData[key];
		applyUserDataFields(held, rows, SET_BY_NAME);
		markLatticesDirty(); // 111 deform
		markConstraintsDirty();
		if (data.lod && typeof data.lod === 'object') held.userData.lod = data.lod;
		else delete held.userData.lod;
		switchVisible(held, data.visible !== false);
		applyRootData(held, data);
		const nextFace = faceRow(data.vrmExpressions);
		for (const name of Object.keys({ ...face, ...nextFace })) if ((face[name] ?? 0) !== (nextFace[name] ?? 0)) setVrmExpression(data.uuid, name, nextFace[name] ?? 0, false);
		if (Object.keys(nextFace).length) held.userData.vrmExpressions = nextFace;
		else delete held.userData.vrmExpressions;
		if (retargeted)
			void import('./humanoid/humanoidRig.js').then((m) => m.rebuildHumanoidClips(data.uuid));
		// these compare with what the model has now, bind and start what is new, and drop what went
		if (data.clipRefs || held.userData.clipRefs || !!data.clipsOff !== !!held.userData.clipsOff)
			setClipRefs(data.uuid, data.clipRefs ?? [], { replicate: false, record: false, clipsOff: !!data.clipsOff });
		if (data.animGraph || held.userData.animGraph) void setAnimGraph(data.uuid, data.animGraph ?? null, { replicate: false, record: false });
		if (data.pos) held.position.fromArray(data.pos);
		if (data.rot) held.rotation.set(data.rot[0], data.rot[1], data.rot[2]);
		if (data.scale) held.scale.fromArray(data.scale);
		pokeScene();
		if (data.behaviorState && behaviors.has(data.uuid))
			behaviorHooks.apply?.(data.uuid, data.behaviorState);
		else if (data.anim) setAnimationState(data.uuid, data.anim, false);
		return;
	}
	try {
		const bytes =
			data.buffer instanceof ArrayBuffer ? data.buffer : (data.buffer?.buffer ?? data.buffer);
		// absent kind = 'gltf' (every pre-17-D2 sender)
		/** @type {{copies?: string[]}} */
		const ticket = {};
		arriving.set(data.uuid, ticket);
		const { root, animations } = await (data.parsed ?? parseAnimatedBytes(bytes, data.kind)).catch((/** @type {any} */ error) => {
			if (arriving.get(data.uuid) === ticket) arriving.delete(data.uuid);
			throw error;
		});
		// deleted, cleared or replaced by a newer file while this one was read: it must not land late
		if (arriving.get(data.uuid) !== ticket) return;
		arriving.delete(data.uuid);
		// 36 F20: a scene load restoring this rig was superseded while it parsed
		if (data.live && !data.live()) return;
		if (old && !old.parent) return; // deleted here while its new file was read
		if (old && asSent) data = withLaterEdits(data, asSent, setOn(old));
		root.uuid = data.uuid;
		root.name = data.name ?? 'Animated import';
		// 33 P2: the spec rides the message (it lives in the pack row, not the file); absent =
		// whatever the file's own extras say, or nothing
		// 59 T1: the object's own rows first, so the fields below (and the file's parse) keep theirs
		applyUserDataFields(root, data.userData);
		if (opts.inbound) clearInboundDraftFlags(root); // the rows and the file's own extras
		const spec = normalizeBehavior(data.behavior);
		if (spec) root.userData.behavior = spec;
		if (data.lod && typeof data.lod === 'object') root.userData.lod = data.lod;
		applyRootData(root, data);
		// 57 M1: the clip assets this model plays (bound once registered)
		const refs = normalizeClipRefs(data.clipRefs);
		if (refs.length) root.userData.clipRefs = refs;
		if (data.clipsOff === true) root.userData.clipsOff = true;
		if (data.animGraph && typeof data.animGraph === 'object') root.userData.animGraph = data.animGraph; // 57 M11
		// 33-scenes: the pack file these bytes are, so this copy SAVES as a reference too
		const ref = animRefOf({ userData: { animRef: data.animRef } });
		if (ref) root.userData.animRef = ref;
		if (data.pos) root.position.fromArray(data.pos);
		if (data.rot) root.rotation.set(data.rot[0], data.rot[1], data.rot[2]);
		if (data.scale) root.scale.fromArray(data.scale);
		if (data.visible === false) root.visible = false;
		// 59 T1: `parent` (additive) — the pose above is LOCAL to it; a parent we do not hold
		// (yet) falls back to the scene root, which is where every pre-59 objectfile landed
		const parent = typeof data.parent === 'string' ? group.getObjectByProperty('uuid', data.parent) : null;
		const at = old?.parent;
		const seat = old ? takeGuests(old) : null; // the objects put inside it go over
		if (old) lightsReplace(old, root);
		else if (opts.inbound) lightsArrive(root); // (a model too large for a step's JSON comes back with an undo this way)
		if (old) {
			at.remove(old);
			dropAnimatedImport(data.uuid);
		}
		(at && at !== stoodIn ? at : (parent ?? at ?? group)).add(root);
		// the selection and the gizmo hold the object itself: they go over to the new one
		if (old && get(selectedObject) === old) selectedObject.set(root);
		const gizmo = /** @type {any} */ (get(TControls));
		if (old && gizmo?.object === old) gizmo.attach(root);
		markLatticesDirty(); // 111 deform: its lattice rides the root's userData
		pokeScene();
		registerAnimatedImport(
			root,
			animations,
			bytes,
			data.kind === 'fbx' ? 'fbx' : data.kind === 'vrm' ? 'vrm' : 'gltf'
		);
		seat?.(root);
		// copied while this file was read: the copy was made from the old one, so it gets the new file too
		for (const uuid of ticket.copies ?? []) {
			const copy = group.getObjectByProperty('uuid', uuid);
			if (copy) void applyObjectFile({ ...fileFields(copy), ...rootDataFields(root), buffer: bytes, replace: true });
		}
		if (behaviors.has(data.uuid)) {
			if (data.behaviorState) behaviorHooks.apply?.(data.uuid, data.behaviorState);
		} else if (data.anim) setAnimationState(data.uuid, data.anim, false);
		return root;
	} catch (error) {
		console.log('objectfile parse failed', error);
		showToast('Could not load an animated model from a peer');
	}
}

/** what an `objectfile` message says about a model: its file and everything set on the object @param {any} root */
function fileFields(root) {
	const state = get(animatedObjects)[root.uuid];
	return {
		uuid: root.uuid,
		name: root.name,
		kind: animatedImportKind(root.uuid),
		buffer: fileBytes.get(root.uuid),
		pos: root.position.toArray(),
		rot: [root.rotation.x, root.rotation.y, root.rotation.z],
		scale: root.scale.toArray(),
		...hiddenField(root), // additive, absent for a visible model, as `object` messages have it
		// `at`: when the clip began, so one that plays once and is over stays over for a joiner
		anim: state ? { clip: state.clip, playing: state.playing, speed: state.speed, ...(state.playing && Number.isFinite(state.at) ? { at: state.at } : {}) } : null,
		// 33 P2: additive — absent for every import without a behavior / a LOD group
		...behaviorFields(root.uuid),
		...rootDataFields(root),
		// 33-scenes: additive — absent for every import that is not a pack piece
		...(animRefOf(root) ? { animRef: animRefOf(root) } : {}),
		// 59 T1: additive — the parent of a model standing inside a group (a replaced one keeps
		// its parent); absent at the scene root, which is every import before 59
		...parentFields(root),
		// 59 T1: additive — the object's own rows (physics, colliders …); absent when none
		...userDataFields(root)
	};
}

/**
 * Broadcast one animated root to a connection (or everyone)
 * @param {any} conn @param {any} root
 * @param {{override?: boolean, replace?: boolean}} [opts] R22 round 32 — an ARRIVAL HEAL (see sendObject);
 *   absent for every other caller, and then the message is byte-identical to before. 57 M6
 *   `replace`: new bytes for a model the receiver already holds (a rig fix).
 */
export function sendAnimatedImport(conn, root, opts = {}) {
	sendToPeer(conn, {
		type: 'objectfile',
		...(opts.override ? { override: true } : {}),
		...(opts.replace ? { replace: true } : {}),
		...fileFields(root)
	});
}

/** userData keys the bytes or another field already carry (derived on parse, or sent on their own) */
const CARRIED_ELSEWHERE = new Set(['animatedClips', 'behavior', 'lod', 'animRef']);

/**
 * 59 T1: the rest of the root's userData — physics, colliders, pick, origin … everything a person set
 * on the OBJECT. The peer re-parses the file, so a row stamped on the root after the parse never
 * reached it (a late joiner's animated import came without its physics; a replaced one lost them).
 * Plain JSON only; absent when there is none, so every message without one is byte-identical.
 * @param {any} root @returns {{userData?: any}}
 */
function userDataFields(root) {
	const rows = root?.userData;
	if (!rows || typeof rows !== 'object') return {};
	/** @type {any} */
	const out = {};
	for (const key of Object.keys(rows)) if (!CARRIED_ELSEWHERE.has(key) && !key.startsWith('__')) out[key] = rows[key];
	if (!Object.keys(out).length) return {};
	try {
		return { userData: JSON.parse(JSON.stringify(out)) };
	} catch {
		return {};
	}
}

/** a peer's rows never say whether an object is a draft here @param {any} rows */
function withoutDraftFlag(rows) {
	if (!rows || typeof rows !== 'object' || Array.isArray(rows) || !('__localOnly' in rows)) return rows;
	const { __localOnly, ...rest } = rows;
	return rest;
}

/** rows with a setter of their own (it binds the clips, starts the graph, moves the face): written past it, it sees no change and does nothing */
const SET_BY_NAME = new Set(['clipRefs', 'clipsOff', 'animGraph', 'vrmExpressions']);

/** what an objectfile / save entry's `userData` puts back on the parsed root @param {any} root @param {any} rows @param {Set<string>} [skip] */
function applyUserDataFields(root, rows, skip) {
	if (!rows || typeof rows !== 'object' || Array.isArray(rows)) return;
	for (const key of Object.keys(rows)) if (!CARRIED_ELSEWHERE.has(key) && !skip?.has(key)) root.userData[key] = rows[key];
}

/** a hidden model says so; read it while the scene is parked (a layer or an isolation hides on this screen only) @param {any} root */
const hiddenField = (root) => (root?.visible === false ? { visible: false } : {});

/** the `parent` an objectfile names: absent at the scene root @param {any} root */
function parentFields(root) {
	const parent = root?.parent;
	const group = get(objectsGroup);
	return parent && group && parent !== group && parent.uuid ? { parent: parent.uuid } : {};
}

// ---- saving: rigs travel as their ORIGINAL BYTES here too --------------------
// A save used to serialize an animated import like any other object — toJSON for
// a session, the GLTF exporter for an autosave. Neither can carry an
// AnimationClip (clips live beside the scene, not on the object) and the
// exporter mangles rigs anyway, so the model came back as a static, dead mesh:
// "save then load kills object animations". Saves now carry the same file bytes
// the `objectfile` wire message does, base64 so they ride JSON (idb, session.json
// and .tpscene all serialize the payload as JSON).

/** what a save aims for per model: one over it is saved with smaller textures (A7), never left out */
export const MAX_SAVED_BYTES = 12 * 1024 * 1024;

/** a big model's file -> the copy a save writes; null = nothing smaller, the file itself is written @type {WeakMap<any, ArrayBuffer | null>} */
const savedCopies = new WeakMap();
/** the copies being made: file -> job, which never rejects @type {Map<any, Promise<void>>} */
const savedCopyJobs = new Map();
/** how often making one failed @type {WeakMap<any, number>} */
const savedCopyFails = new WeakMap();

/** @param {string} uuid @param {string} name @param {any} bytes */
async function makeSavedCopy(uuid, name, bytes) {
	try {
		const [{ slimModelBytes }, { optimizeImagesInWorker }] = await Promise.all([import('./rigSlim.js'), import('./gltfOptimize.js')]);
		const slim = await slimModelBytes(bytes, MAX_SAVED_BYTES, (pictures, side) => optimizeImagesInWorker(pictures, { maxTextureSize: side, ktx2: false }));
		savedCopies.set(bytes, slim ? /** @type {ArrayBuffer} */ (slim.bytes.slice().buffer) : null);
		if (!fileBytes.has(uuid)) return; // removed meanwhile
		const mb = (/** @type {number} */ n) => Math.round(n / 1048576) + ' MB';
		const what = '"' + (name || 'Model') + '" is ' + mb(bytes.byteLength);
		showToast(
			slim
				? what + ', so saves of this scene keep it with smaller textures' + (slim.side ? ' (up to ' + slim.side + ' px, ' : ' (') + mb(slim.bytes.byteLength) + '). The model you see now did not change. Keep its original file if you need full detail.'
				: what + ' and smaller textures would not help, so it is saved whole. Saves of this scene are large.'
		);
	} catch (error) {
		// a passing fault (the worker, a chunk that did not load) gets a second try at the next save
		console.warn('[save] no smaller copy of', name, error);
		const fails = (savedCopyFails.get(bytes) ?? 0) + 1;
		savedCopyFails.set(bytes, fails);
		if (fails > 1) savedCopies.set(bytes, null);
	} finally {
		savedCopyJobs.delete(bytes);
	}
}

/**
 * A7: the bytes a save writes for a model: over MAX_SAVED_BYTES the smaller copy once there is one, else the whole file.
 * A capture never waits: the first one that meets a big model starts its copy and writes the file whole, so no save
 * holds a scene open while it is edited or left, and no model is ever missing.
 * @param {any} root @param {any} bytes
 */
function bytesToSave(root, bytes) {
	if (!(bytes.byteLength > MAX_SAVED_BYTES)) return bytes;
	const copy = savedCopies.get(bytes);
	if (copy === undefined && !savedCopyJobs.has(bytes)) savedCopyJobs.set(bytes, makeSavedCopy(root.uuid, root.name, bytes));
	return copy ?? bytes;
}

/** settles when every copy being made is done; null when none is @returns {Promise<any> | null} */
export function smallerCopiesPending() {
	return savedCopyJobs.size ? Promise.all(savedCopyJobs.values()) : null;
}

/** @param {ArrayBuffer} buffer */
function bytesToBase64(buffer) {
	const bytes = new Uint8Array(buffer);
	let binary = '';
	// 32k at a time: String.fromCharCode(...wholeArray) overflows the call stack
	// on real models — the same trap that silently ate big binarypack payloads
	const CHUNK = 0x8000;
	for (let i = 0; i < bytes.length; i += CHUNK)
		binary += String.fromCharCode.apply(null, /** @type {any} */ (bytes.subarray(i, i + CHUNK)));
	return btoa(binary);
}

/** @param {string} base64 */
function base64ToBytes(base64) {
	const binary = atob(base64);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes.buffer;
}

/** uuids in `group` whose bytes a save carries — the caller must NOT serialize
 * these the normal way. @param {any} group */
export function animatedImportUuids(group) {
	return (group?.children ?? [])
		.filter((/** @type {any} */ child) => fileBytes.has(child.uuid))
		.map((/** @type {any} */ child) => child.uuid);
}

/**
 * Snapshot every animated import for a save file.
 * @param {any} group @param {{refsOnly?: boolean, fullModels?: boolean}} [opts] refsOnly: what the entries refer to, without file bytes;
 *   fullModels: every file as it is, never its smaller copy (an undo that stays in memory)
 * @returns {any[]} entries for the payload's `animated` array
 */
export function animatedImportsSnapshot(group, opts = {}) {
	/** @type {any[]} */
	const out = [];
	const states = get(animatedObjects);
	// 59 T1: every animated import in the tree, not only the top level — one standing inside a
	// group (a model replaced in place keeps its parent) was otherwise saved only as the static
	// twin its parent's serialization carries. The entry names that parent, and the restore
	// removes the twin by uuid before it re-parses, as it always did for the top level.
	/** @type {any[]} */
	const roots = [];
	group?.traverse?.((/** @type {any} */ o) => {
		if (o !== group && fileBytes.has(o.uuid) && !inTransient(o)) roots.push(o); // a spawner's copy is not saved
	});
	for (const child of roots) {
		const bytes = fileBytes.get(child.uuid);
		if (!bytes) continue;
		const ref = animRefOf(child);
		const state = states[child.uuid];
		out.push({
			uuid: child.uuid,
			name: child.name,
			kind: animatedImportKind(child.uuid),
			pos: child.position.toArray(),
			rot: [child.rotation.x, child.rotation.y, child.rotation.z],
			scale: child.scale.toArray(),
			...hiddenField(child),
			anim: state ? { clip: state.clip, playing: state.playing, speed: state.speed } : null,
			// 33 P2: the SPEC is saved (it is not in the bytes); the open/shut state is runtime
			// and never is — a scene saved with its door open reopens shut
			...(behaviors.has(child.uuid) ? { behavior: behaviors.get(child.uuid) } : {}),
			...rootDataFields(child),
			...parentFields(child),
			...userDataFields(child),
			// 33-scenes: a pack piece names its file (fetched back on restore, once per url);
			// anything else carries its bytes, as always
			...(ref ? { animRef: ref } : opts.refsOnly ? {} : { bytes: bytesToBase64(opts.fullModels ? bytes : bytesToSave(child, bytes)) })
		});
	}
	return out;
}

/**
 * 108 C1: ONE rigged root as a save entry WITHOUT its bytes (the prefab keeps the file in the Library by hash, as an
 * import does): its config, clip refs, states graph, own rows and transport, exactly what a save entry carries.
 * @param {any} root @returns {any | null}
 */
export function animatedImportEntry(root) {
	if (!root?.uuid || !fileBytes.has(root.uuid)) return null;
	return animatedImportsSnapshot({ traverse: (/** @type {(o: any) => void} */ fn) => fn(root) }, { refsOnly: true })[0] ?? null;
}

// ---- 33-scenes: ANIMATED PACK REFERENCES ----------------------------------------------
// A door from the interactive kit is an animated import (its mixer binds the parsed tree,
// so it cannot be packRefs' hollow stub), and a save used to carry its whole GLB — 0.5 to
// 1.4 MB of base64 per door, in every .tpscene and every autosave. Its bytes ARE the pack's
// file, byte for byte (an animated import always saves its ORIGINAL bytes, whatever was
// edited on the live tree), so the entry names the file instead: `animRef = {pack, item,
// path}`, path relative to PACKS_BASE exactly like a kit stub's. The restore fetches it
// (once per url, shared by every copy) and parses it as before. The wire is unchanged —
// a peer still receives the bytes — and an entry with bytes restores as it always did.
// Offline with the pack uncached, the piece cannot come back; that is said once per file,
// the kit stubs' rule.

/** the reference an animated pack piece saves as, or null @param {any} root */
function animRefOf(root) {
	const ref = root?.userData?.animRef;
	return ref && typeof ref.path === 'string' && ref.path
		? { pack: String(ref.pack ?? ''), item: String(ref.item ?? ''), path: ref.path }
		: null;
}

/** url -> the file's bytes (a failure is forgotten so a retry can win) @type {Map<string, Promise<ArrayBuffer>>} */
const refFiles = new Map();
/** paths already reported as unreachable (one toast per file, not per copy) */
const refFailures = new Set();

/** The pack file an `animRef` names, fetched once per url. @param {{pack: string, item: string, path: string}} ref */
async function fetchAnimRef(ref) {
	const { packRefUrl } = await import('./packRefs');
	const url = packRefUrl(ref);
	let job = refFiles.get(url);
	if (!job) {
		// 60 Q6: a pack file like any other — through the pack cache (the local asset cache)
		job = import('./packCache').then((m) =>
			m.fetchPackBuffer(url).catch((/** @type {any} */ e) => {
				throw new Error(String(e?.message ?? e) + ' ' + url);
			})
		);
		refFiles.set(url, job);
		job.catch(() => refFiles.delete(url));
	}
	return job;
}

/**
 * Restore saved animated imports: re-parse the original bytes, rebuild the mixer
 * and push each one to peers. Any static twin a save format wrote anyway (the
 * autosave GLTF cannot exclude it) is removed first, since applyObjectFile
 * declines a uuid that already exists.
 * 21-F4: `replicate` false restores locally with nothing sent — level travel runs the
 * restore on EVERY peer at once, so pushing would broadcast the same raw bytes N ways.
 * 36 F20: `live` — false once the scene load running this restore was superseded; the
 * loop stops and a rig still parsing is not added (it would land in the newer scene).
 * `kept` (a restore inside a linked session): a WHOLE model the session already holds stays and is listed here;
 * a still shape standing in for it, or a model whose file is still being read, is replaced as always.
 * @param {any[]} entries @param {boolean} [replicate] @param {() => boolean} [live] @param {string[]} [kept]
 */
export async function animatedImportsRestore(entries, replicate = true, live = () => true, kept) {
	if (!entries?.length) return 0;
	const group = get(objectsGroup);
	/** @type {any} */
	const peer = get(peers);
	let restored = 0;
	for (const entry of entries ?? []) {
		if (!live()) break;
		if (!entry?.bytes && !entry?.animRef?.path) continue;
		const stale = group?.getObjectByProperty('uuid', entry.uuid);
		if (stale && kept && fileBytes.has(entry.uuid) && !arriving.has(entry.uuid)) {
			kept.push(entry.uuid);
			continue;
		}
		if (stale) stale.parent?.remove(stale);
		try {
			/** @type {ArrayBuffer} */
			let buffer;
			if (entry.bytes) buffer = base64ToBytes(entry.bytes);
			else {
				try {
					buffer = await fetchAnimRef(entry.animRef);
				} catch (error) {
					if (!refFailures.has(entry.animRef.path)) {
						refFailures.add(entry.animRef.path);
						showToast(
							'Could not load "' +
								(entry.animRef.item || entry.name || 'a pack piece') +
								'": its pack is unreachable.'
						);
					}
					throw error;
				}
			}
			await applyObjectFile({
				uuid: entry.uuid,
				name: entry.name,
				kind: entry.kind,
				buffer,
				animRef: entry.animRef,
				pos: entry.pos,
				rot: entry.rot,
				scale: entry.scale,
				visible: entry.visible,
				anim: entry.anim,
				behavior: entry.behavior,
				lod: entry.lod,
				parent: entry.parent,
				userData: entry.userData,
				character: entry.character,
				provenance: entry.provenance,
				vrmExpressions: entry.vrmExpressions,
				clipRefs: entry.clipRefs,
				clipsOff: entry.clipsOff,
				animGraph: entry.animGraph,
				live
			});
			if (!live()) break;
			const root = get(objectsGroup)?.getObjectByProperty('uuid', entry.uuid);
			if (root && replicate && peer) sendAnimatedImport(peer, root); // peers reparse the same file
			if (root) restored++;
			const guests = root && stale ? guestsOfTwin(stale, root, new Set(entries.map((e) => e?.uuid))) : [];
			if (guests.length && replicate && peer) {
				const { sendCreated } = await import('./geometries.svelte');
				for (const uuid of guests) sendCreated(uuid);
			}
		} catch (error) {
			console.log('animated import restore failed', error);
		}
	}
	if (restored) pokeScene();
	return restored;
}

/** Cleanup when the object is removed @param {string} uuid */
export function dropAnimatedImport(uuid) {
	vrmMod?.dropVrm(uuid);
	behaviors.delete(uuid);
	restRows.delete(uuid);
	runtimeClips.delete(uuid);
	fileBytes.delete(uuid);
	fileKinds.delete(uuid);
	mixers.delete(uuid);
	animatedObjects.update((map) => {
		const next = { ...map };
		delete next[uuid];
		return next;
	});
}

/** Scene was wiped — forget every registry entry */
export function dropAllAnimatedImports() {
	arriving.clear();
	vrmMod?.dropAllVrms();
	behaviors.clear();
	restRows.clear();
	runtimeClips.clear();
	fileBytes.clear();
	fileKinds.clear();
	mixers.clear();
	early.clear();
	animatedObjects.set({});
}

// undo/redo: presence kind backed by the raw bytes (the ObjectLoader snapshot
// path in history.js cannot round-trip rigs)
registerHistoryKind('animimport', (entry, state) => {
	const group = get(objectsGroup);
	/** @type {any} */
	const peer = get(peers);
	if (!group) return false;
	const existing = group.getObjectByProperty('uuid', entry.uuid);
	if (state.present) {
		if (existing) return true;
		// the model itself comes back, as it was when it went: at once, so the next step finds it
		(group.getObjectByProperty('uuid', entry.parent) ?? group).add(entry.live);
		reviveImports(entry.live);
		pokeScene();
		if (peer) sendAnimatedImport(peer, entry.live); // peer.send broadcasts
		return true;
	}
	if (!existing) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	keepImports(existing);
	entry.live = existing;
	entry.parent = existing.parent?.uuid;
	existing.parent?.remove(existing);
	pokeScene();
	if (peer) peer.send({ type: 'delete', uuid: entry.uuid, peerId: peer.peer.id });
	return true;
});

/** Record the creation of an animated import @param {any} root */
export function recordAnimatedImport(root) {
	recordEntry({
		kind: 'animimport',
		uuid: root.uuid,
		buffer: fileBytes.get(root.uuid), // what the history counts for this step (meshBudget.js)
		before: { present: false },
		after: { present: true }
	});
}

/** a model an undo step holds -> its file, clips and transport @type {WeakMap<any, {bytes: ArrayBuffer, kind: 'gltf'|'fbx'|'vrm', clips: any[], rest: any, rows: any, state: any}>} */
const keptImports = new WeakMap();

/** the uuids of the models with a file in this tree @param {any} root @returns {any[]} */
export function importsUnder(root) {
	/** @type {any[]} */
	const out = [];
	root?.traverse?.((/** @type {any} */ o) => fileBytes.has(o.uuid) && out.push(o));
	return out;
}

/** An undo step takes hold of this tree: what its models need to come back whole is kept with them. @param {any} root */
export function keepImports(root) {
	const models = importsUnder(root);
	const ids = new Set(models.map((o) => o.uuid));
	let applied = false; // a clip applied from one of them that has no file of its own yet
	if (ids.size) get(objectsGroup)?.traverse?.((/** @type {any} */ o) => (applied ||= !!o.userData?.character?.clips?.some?.((/** @type {any} */ c) => !c?.file && ids.has(c?.src?.uuid))));
	if (applied) void import('./humanoid/humanoidRig.js').then((m) => m.keepAppliedClips(models));
	for (const o of models) {
		const record = mixers.get(o.uuid);
		if (!record || record.mixer.getRoot() !== o) continue;
		keptImports.set(o, { bytes: /** @type {any} */ (fileBytes.get(o.uuid)), kind: animatedImportKind(o.uuid), clips: ownClipsOf(record), rest: record.rest, rows: restRows.get(o.uuid), state: get(animatedObjects)[o.uuid] });
	}
}

/** The tree is back in the scene: a model whose mixer went, or drives another tree by now, gets its own again. @param {any} root */
export function reviveImports(root) {
	root.traverse((/** @type {any} */ o) => {
		const kept = keptImports.get(o);
		if (!kept || mixers.get(o.uuid)?.mixer.getRoot() === o) return;
		registerAnimatedImport(o, kept.clips, kept.bytes, kept.kind);
		if (kept.rows) restRows.set(o.uuid, kept.rows);
		/** @type {any} */ (mixers.get(o.uuid)).rest = kept.rest;
		if (kept.state) setAnimationState(o.uuid, { clip: kept.state.clip, playing: kept.state.playing, speed: kept.state.speed }, false);
	});
}

// ---- 57 M6: a rig fix REPLACES the model's bytes ----------------------------------------
// A rig edit (a bone moved / added / deleted / renamed, new weights) rewrites the file, so the
// file is what changes: here and on every peer the old tree is dropped and the new bytes parsed
// at the same uuid, transform, config and clip state. Sent ONCE per operation (a brush stroke is
// one operation) and undoable — the history entry holds both files.

/** what else names a bone and follows it (its constraints); rigFixes.js sets it, and every step that has one was made
 * there @type {{follow: null | ((uuid: string, step: any) => any)}} */
export const boneHooks = { follow: null };

/** the rig edits of a model still running: the next one starts when they are done @type {Map<string, Promise<any>>} */
const rigEdits = new Map();

/**
 * One at a time per model: two undo steps in a row must each find the model the one before left.
 * @param {string} uuid @param {ArrayBuffer} bytes the new file
 * @param {{history?: boolean, label?: string, bones?: any, made?: any}} [opts] `made`: the record of how it was made (null = none); `bones`: a bone renamed or deleted (followBone in
 *   rig/constraintEdit.js), applied to the new tree before it is sent; it and its way back ride the undo entry
 */
export function replaceAnimatedBytes(uuid, bytes, opts = {}) {
	const job = (rigEdits.get(uuid) ?? Promise.resolve()).then(() => replaceBytesNow(uuid, bytes, opts));
	/** @type {Promise<void>} */
	const done = job.then(
		() => {},
		() => {}
	).then(() => {
		if (rigEdits.get(uuid) === done) rigEdits.delete(uuid);
	});
	rigEdits.set(uuid, done);
	return job;
}

/** @param {string} uuid @param {ArrayBuffer} bytes @param {{history?: boolean, label?: string, bones?: any, made?: any}} opts @returns {Promise<boolean>} */
async function replaceBytesNow(uuid, bytes, opts) {
	if (!fileBytes.has(uuid)) return false;
	// the new file is read FIRST: one that cannot be read leaves the model as it is
	const { parkAnimatedAtBase } = await import('./flowRuntime'); // dynamic: flowRuntime imports this module
	const parsed = await parseAnimatedBytes(bytes, animatedImportKind(uuid)).catch((error) => {
		console.log('rig edit parse failed', error);
		return null;
	});
	if (!parsed) {
		showToast('Could not read the edited model, so it was left as it was');
		return false;
	}
	const group = get(objectsGroup);
	const old = group?.getObjectByProperty('uuid', uuid);
	const before = fileBytes.get(uuid);
	if (!old || !before) return false;
	const madeBefore = old.userData.provenance ?? null;
	if (opts.made) old.userData.provenance = opts.made;
	else if (opts.made === null) delete old.userData.provenance;
	const kind = animatedImportKind(uuid);
	const state = get(animatedObjects)[uuid];
	const unpark = parkAnimatedAtBase();
	const hidden = hiddenField(old);
	unpark();
	const data = {
		uuid,
		name: old.name,
		kind,
		parsed: Promise.resolve(parsed),
		...hidden,
		buffer: bytes,
		pos: old.position.toArray(),
		rot: [old.rotation.x, old.rotation.y, old.rotation.z],
		scale: old.scale.toArray(),
		anim: state ? { clip: state.clip, playing: state.playing, speed: state.speed } : null,
		...behaviorFields(uuid),
		...rootDataFields(old),
		// its group and its own rows (physics, colliders, constraints), as sendAnimatedImport names them
		...parentFields(old),
		...userDataFields(old)
	};
	// a draft stays a draft: the rows above leave the flag out (they are what peers get), and without it this would be sent
	if (old.userData.__localOnly) data.userData = { ...data.userData, __localOnly: true };
	const root = await applyObjectFile({ ...data, replace: true });
	if (!root) {
		if (madeBefore) old.userData.provenance = madeBefore;
		else delete old.userData.provenance;
		return false;
	}
	const back = opts.bones ? boneHooks.follow?.(uuid, opts.bones) : null;
	/** @type {any} */
	const peer = get(peers);
	if (peer) {
		const unparkSent = parkAnimatedAtBase();
		sendAnimatedImport(peer, root, { replace: true });
		unparkSent();
	}
	if (opts.history !== false)
		recordEntry({
			kind: 'rigbytes',
			uuid,
			label: opts.label ?? 'Rig edit',
			before: { bytes: before, made: madeBefore, ...(back ? { bones: back } : {}) },
			after: { bytes, made: root.userData.provenance ?? null, ...(back ? { bones: opts.bones } : {}) }
		});
	return true;
}

registerHistoryKind('rigbytes', (entry, state) => {
	if (!get(objectsGroup)?.getObjectByProperty('uuid', entry.uuid)) {
		showToast('Cannot undo/redo: the object no longer exists');
		return false;
	}
	void replaceAnimatedBytes(entry.uuid, state.bytes, { history: false, bones: state.bones, made: state.made });
	return true;
});
