import { parseCheckedObject, embeddedOnlyManager } from './loadGuard.js';
// @ts-ignore - no bundled three type declarations (project-wide)
import { groupUuidsOf, regroup } from './groupRestore.js';
import { rejoinOutcome } from './rejoin'; // fix-agenttest 6
import { get, writable } from 'svelte/store';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { objectsGroup, globalCamera, globalScene, orbitControls, pokeScene, beginSceneBatch, endSceneBatch } from '../stores/sceneStore';
import { adoptLoadedDrafts } from './objectPermissions'; // 80a migration
import { flowGraphs, restoreGraphs, SCENE_GRAPH } from '../stores/flowStore';
import { captureGraphs, captureSceneFields, holdsAnyWork, sceneView } from './sceneCapture.js';
import { writeSceneFields } from './format/sceneFields.js';
import { mergeNodeLibrary, preloadCodeNodesFor, convertToLibrary, nodeLibrary } from './nodes/library/libraryState.js'; // LIB-01
import { restoreSessionSeed } from './sessionSeedSync.js';
import { parkAnimatedAtBase, parkedPoseObjects } from './flowRuntime';
import { scriptBonesPosed } from './sandbox/scripts.js';
import { shaderGraphs, shaderGraphsRestore } from './shaderGraph';
import { stripEditOverlays } from './editOverlays';
import { withTwins, attachTwinsFromGltf } from './ktx2Twins';
import { restoreGltfNames } from './gltfNames';
// B7: a spawner's copies must never reach a snapshot — a crash mid-run would otherwise
// restore them as permanent scene content
import { inTransient, isTransient, transientObjects, rebindSceneRoot } from './transientObjects';
import { packStubPatches, fillPackRef, isPristinePackRef, stubElementOf, warmPrograms, warmObjects } from './packRefs';
import { beginLoad, endLoad, progress, slice, updateLoad, onCancel, isLive, LoadCancelled, throttledPoke, holdFrames, releaseFrames, nextFrames, within, WARM_WAIT_MS, warmComposer, loading as sceneLoading, loadSettled, sceneLoad } from './sceneLoader';
// 36 L2: the saved view is applied at the START of a restore (startView.js)
import { beginStartView, settleStartView, sceneHoldsCamera } from './startView';
import { startSimOnLoad } from './sim/simOnLoad.js';
import { animatedImportsRestore, animatedImportsSnapshot, hasAnimatedImport, smallerCopiesPending } from './animatedImports';
import { animations, animationsRestore } from './animationPreview';
import { scenePost, scenePostRestore, scenePostSnapshot } from './scenePost';
import { sessionNow } from './sessionClock';
import { bakeRecord, sceneBakeRestore } from './sceneBake'; // 98 P1
import { environment, environmentRestore } from './environment';
import { scenePhysicsState_, scenePhysicsRestore } from './scenePhysics';
import { embedRestore } from './embedHook.js';
import { soundEdits, soundEditsRestore } from './soundEdits';
import { scenePanels, scenePanelsRestore } from './scenePanels.js'; // 67 S2
import { transport, transportRestore } from './musicClock';
import { patch, patchRestore } from './audioPatch';
import { hudDocs, hudDocsRestore } from './hudDocs';
import { sequences, sequencesRestore } from './sequences'; // 48 S2
import { sceneJoints, jointsRestore } from './joints'; // 102b: joints survive a reload
import { chats, chatRefs, chatsRestore } from './chat/tpchatStore.js'; // 56 C10
import { gameState, gameStateRestore } from './gameState';
import { peers, showToast, showInfoToast, dismissToastById } from '../stores/appStore';
import { isMultiMaterial, serializeMeshWithGroups } from './materialsHandler';
import { lightsSnapshot, restoreLights, withoutPunctualLights } from './lightSnapshot';
import { idbGet, idbPut, idbDelete } from './idb';
import { privateSceneNow } from './privateHold.js'; // a leaf
import { SESSION_FORMAT, SESSION_FORMAT_MINOR, payloadMinor, upgradeSnapshotFields, snapshotColliderHint } from './format/upgrades.js';
import { APP_VERSION } from './version.js';
// 27-B: recovery paths report through the diagnostics ring instead of console.log,
// so a user can hand over what happened (hardening audit H4). A zero-import leaf.
import { log, registerDiagnosticsSection } from './diagnostics';
// #20 P5: selection + edit session + panel layout, restored only on an EXPLICIT restore
import { applyEditResume } from './editResume';
import { disposeTree, keepSet } from './disposeTree';
import { safeStorage, storageIsolated } from './safeStorage';
import { registerMetricSource } from './sceneBudget';
import { objectToJSON } from './slotGroups.js'; // 105: one serializer for slot groups
import { withUuidExtras, withoutScratchUserData, savedUuid } from './userDataKeys.js'; // fix-autosave-stamp
import { heldPoseNodes, parkForSave } from './parkHooks.js';
import { ownCopies, withOwnMeshes } from './gltfTruth.js'; // a leaf
import { exportView, withPoses, freezeHeld, withLooks, putMatrices } from './exportView.js'; // fix-autosave-stamp-2
import { markLatticesDirty } from './lattice/latticeMark.js'; // 111 deform

// Crash safety: snapshots of the scene (GLTF json), the node graph and the
// camera go to IndexedDB — debounced 30s after any change plus a 3-minute
// interval. On boot, an existing snapshot offers a restore toast.

const DEBOUNCE_MS = 30_000;
const INTERVAL_MS = 180_000;
const MAX_SNAPSHOT_BYTES = 50 * 1024 * 1024;
/**
 * 27-H (hardening audit M5) — THE CADENCE ADAPTS TO WHAT A SAVE COSTS.
 *
 * A snapshot is one GLTF export of the whole scene on the main thread, so its cost
 * grows with the scene while the interval stayed flat at 30s: on a big scene that is a
 * hitch every half minute for as long as you keep editing, which is the "the app
 * stutters periodically" report waiting to be filed. Above this threshold the interval
 * doubles per doubling of the cost, so an export stays a roughly constant FRACTION of
 * the time between saves instead of growing without bound.
 */
const SLOW_EXPORT_MS = 150;
const MAX_DEBOUNCE_MS = 300_000;
/**
 * A NEW object in the scene (an import, a drop, a prefab placed, a paste) is saved this soon,
 * whatever the cadence above says. The cadence is for edits that keep coming (a drag, a slider);
 * a new object is one act, and a reload or a crash inside a 30 s to 5 min wait lost a
 * just-imported model with no restore offer. A gizmo drag right after the drop does not push
 * the save out: the deadline holds once set (`soonAt`).
 */
const NEW_OBJECT_SAVE_MS = 2000;
/**
 * dataloss-restore: while the page is HIDDEN a change is saved this soon, whatever the cadence
 * says. A hidden tab is the one about to be closed or killed (a phone put away, the person in
 * the AI app while it builds here), its timers may never run again, and nobody is drawing frames
 * the export could stutter. The 30 s to 5 min cadence there meant a close after an AI save left
 * an older snapshot behind.
 */
const HIDDEN_SAVE_MS = 1500;
/**
 * dataloss-restore: THE CHANGE STAMP. When the last real change happened, in localStorage (a
 * synchronous write that survives a close, unlike an IndexedDB put still in flight). Each
 * snapshot records the last change it covers (`changedAt`); a boot that finds the stamp newer
 * than the snapshot knows the snapshot is OLDER than what the person last saw (a put that timed
 * out, a close mid-export) and the restore says so instead of looking current.
 */
const CHANGE_STAMP_KEY = 'autosaveChangedAt';
/**
 * THE EARLIER COPY. 'latest' is one key, so the first write of a page replaced the only copy there
 * was: a single edit made while the restore question was still open, or one bad snapshot, and the
 * work of the last session was gone. Before a page's first write the copy it is about to replace
 * is kept here, and the restore question offers it beside the newest one.
 */
const EARLIER_KEY = 'latest-previous';
/** a smaller copy does not push out a larger earlier one for this long (see `keepsEarlier`) */
const EARLIER_KEEP_MS = 7 * 24 * 3600_000;
/** the `ts` of the earlier copy the person has been shown and passed over (a restore question that
 * named it, answered with the newest copy or dismissed): that one rotates like any other */
const EARLIER_SEEN_KEY = 'autosaveEarlierSeen';

/**
 * What autosave is doing and what it last cost. Rendered by the Storage panel, because
 * a save cadence that quietly moved from 30s to 5 minutes is exactly the kind of
 * adaptive behaviour a user should be able to SEE rather than guess at.
 * @type {import('svelte/store').Writable<{lastExportMs: number, lastBytes: number,
 *   debounceMs: number, lastSaveAt: number, writes: number, coalesced: number,
 *   lastError: string | null}>}
 */
// 26-E (roadmap 26 section 3): what the last snapshot cost, for the budget sampler and
// the stress rig. The status store already held both numbers; nothing sampled them.
// Registered, not imported by sceneBudget — that module stays a leaf.
registerMetricSource('autosaveExportMs', () => get(autosaveStatus).lastExportMs || null);
registerMetricSource('autosaveBytes', () => get(autosaveStatus).lastBytes || null);

export const autosaveStatus = writable({
	lastExportMs: 0,
	lastBytes: 0,
	debounceMs: DEBOUNCE_MS,
	lastSaveAt: 0,
	/** snapshots actually written */
	writes: 0,
	/** saves asked for while one was already running, and therefore folded into it */
	coalesced: 0,
	lastError: /** @type {string | null} */ (null)
});

/**
 * How long to wait after a change, given what the last export cost. PURE and exported
 * so it can be asserted directly: ONE measurement decides the whole answer, which is
 * what keeps this from oscillating the way a stateful "double it, halve it" rule does.
 *
 * 150ms or less -> 30s (unchanged) · 150-300 -> 1min · 300-600 -> 2min · 600-1200 ->
 * 4min · beyond that the 5min cap.
 * @param {number} exportMs @returns {number}
 */
export function cadenceFor(exportMs) {
	if (!(exportMs > SLOW_EXPORT_MS)) return DEBOUNCE_MS;
	const doublings = Math.ceil(Math.log2(exportMs / SLOW_EXPORT_MS));
	return Math.min(MAX_DEBOUNCE_MS, DEBOUNCE_MS * 2 ** doublings);
}

/**
 * A CHEAP size estimate. This used to be `JSON.stringify(snapshot).length` — a full
 * serialisation of everything, thrown away immediately, purely to learn a number,
 * after which the structured clone inside `idbPut` walked the same graph again. Near
 * the 50MB ceiling the probe alone is hundreds of milliseconds, on the main thread,
 * every single save.
 *
 * Almost every byte of a snapshot lives in a handful of base64 strings whose `.length`
 * is free to read: the GLTF buffer and image data URIs, and the original file bytes of
 * each animated import. The rest is structure, estimated from COUNTS. The number is
 * approximate and says so — it exists to refuse a pathological write early, and
 * `idbPut` remains the thing that actually fails on size.
 * @param {any} snapshot @returns {number}
 */
export function estimateSnapshotBytes(snapshot) {
	let bytes = 0;
	const scene = snapshot?.scene;
	for (const buffer of scene?.buffers ?? []) bytes += buffer?.uri?.length ?? buffer?.byteLength ?? 0;
	for (const image of scene?.images ?? []) bytes += image?.uri?.length ?? 0;
	for (const entry of snapshot?.animated ?? []) bytes += entry?.bytes?.length ?? 0;
	// a multi-material twin carries its own toJSON, embedded textures included
	for (const entry of snapshot?.multiMaterial ?? [])
		for (const image of entry?.element?.images ?? []) bytes += image?.url?.length ?? 0;
	// structure: node/mesh/accessor metadata, and the graph documents beside it
	bytes += (scene?.nodes?.length ?? 0) * 400;
	for (const g of Object.values(snapshot?.graphs ?? {})) bytes += (g?.nodes?.length ?? 0) * 300;
	return bytes;
}

export const autosaveEnabled = writable(
	typeof localStorage === 'undefined' || safeStorage.getItem('autosave') !== 'false'
);
/**
 * 18-A: restore the snapshot on boot instead of asking. OFF by default — an
 * automatic scene load is a surprise unless it was asked for. Safe by
 * construction because checkRestore only ever fires on an EMPTY scene.
 */
export const autoRestoreEnabled = writable(
	typeof localStorage !== 'undefined' && safeStorage.getItem('autoRestore') === 'true'
);
/** restore offer for the toast: { ts, objects, snapshot } | null */
/** @type {import('svelte/store').Writable<any>} */
export const restoreAvailable = writable(null);

/**
 * 21-G9: a counter bumped on EVERY dirty mark — "something in the scene changed", the
 * one signal this module already computes for its own debounce. `sceneIdentity` rides
 * it so the window title's dirty asterisk costs no second set of subscriptions and, more
 * to the point, no work of its own: it is a bare integer, and its consumer throttles
 * before it does anything expensive. Deliberately NOT the `dirty` boolean as a store —
 * a save clears that flag, and the title's question ("does this differ from the version
 * its NAME points at") is not the same question.
 */
export const dirtyPulse = writable(0);

let started = false;
let dirty = false;
/** dataloss-restore: when the last real change happened (0 = none in this page) */
let lastChangeAt = 0;
/** subscriptions firing their current value, a load's own pokes: not changes the person made */
let stampQuietUntil = 0;
let stampQuiet = false;
/** the stamp as this page found it at boot, before any change of its own */
let bootChangeStamp = 0;
/** the last stamp value written (writes are skipped within STAMP_WRITE_MS of it) */
let stampWritten = 0;
/** the one immediate re-save a hidden page gets (cleared when it is visible again) */
let hiddenResaved = false;
const STAMP_WRITE_MS = 200;
/** @type {any} */ let debounceTimer = null;
/** when the pending save for a new object is due (0 = none) */
let soonAt = 0;
/** top-level uuids the last snapshot started from: a root not in here is new */
let savedRoots = new Set();
/** the cheap gate in front of the walk: a new root changes the count or the last child */
let seenCount = -1;
let seenLast = '';

/** A scene load just ended: its objects are the scene now, not new ones, and an early save asked
 * for before it is dropped (the load replaced what it was for). The cadence still saves it. */
function adoptLoadedRoots() {
	// the pokes a load leaves behind as it settles are the load, not a change
	stampQuietUntil = Date.now() + 1000;
	savedRoots = rootUuids();
	soonAt = 0;
	seenCount = -1;
	seenLast = '';
}

/** the scene's top-level uuids @returns {Set<string>} */
function rootUuids() {
	return new Set((get(objectsGroup)?.children ?? []).map((/** @type {any} */ c) => c.uuid));
}

/** Is there a top-level object the last snapshot did not start from? Walks only when the
 * children changed shape, so the per-poke cost stays two reads. @returns {boolean} */
function hasNewRoot() {
	const kids = get(objectsGroup)?.children;
	if (!kids?.length) return false;
	const last = kids[kids.length - 1]?.uuid ?? '';
	if (kids.length === seenCount && last === seenLast) return false;
	seenCount = kids.length;
	seenLast = last;
	for (const child of kids) if (!savedRoots.has(child.uuid)) return true;
	return false;
}

/**
 * Meshes whose MATERIAL ARRAY the GLTF snapshot cannot carry, as toJSON.
 *
 * GLTFExporter splits `geometry.groups` into one primitive per material and
 * GLTFLoader reassembles them as a GROUP of single-material child meshes: the scene
 * still LOOKS right (same pixels), which is exactly why this hid — but the object is
 * no longer one mesh with a slot array, so after a reload the UV editor showed one
 * texture and no slots. These ride alongside and REPLACE their GLTF twin on restore,
 * the same shape animated rigs already use for the same reason.
 * @param {(node: any) => boolean} [skip]
 */
function multiMaterialSnapshot(skip = inTransient) {
	const group = get(objectsGroup);
	/** @type {any[]} */
	const out = [];
	group?.traverse?.((/** @type {any} */ child) => {
		// B7: a transient object is not in the GLTF snapshot, so a twin for it would be a
		// replacement with nothing to replace
		if (child !== group && isMultiMaterial(child) && !skip(child))
			out.push({ uuid: child.uuid, element: serializeMeshWithGroups(child) });
	});
	return out;
}

/**
 * The entries taken when the export began, and those of objects added while it ran (the writer may have reached them).
 * @param {{uuid: string, element: any}[] | undefined} atStart
 * @param {(skip: (node: any) => boolean) => {uuid: string, element: any}[]} read
 */
function withLater(atStart, read) {
	const had = new Set(atStart?.map((e) => e.uuid));
	return [...(atStart ?? []), ...read((node) => inTransient(node) || had.has(node.uuid))];
}

/** The objects somebody hid (a layer, isolation and the camera preview are parked, so they do not count): glTF has no
 * word for hidden, nor for a draw order, so both ride beside it. Read while parked only. @param {any} group
 * @param {(node: any) => any} [read] what is noted of an object, undefined = nothing @returns {{uuid: string}[]} */
function hiddenSnapshot(group, read = (node) => (node.visible === false ? {} : undefined)) {
	/** @type {{uuid: string}[]} */
	const out = [];
	const walk = (/** @type {any} */ node) => {
		if (isTransient(node)) return;
		const note = read(node);
		if (note) out.push({ uuid: node.uuid, ...note });
		node.children.forEach(walk);
	};
	(group?.children ?? []).forEach(walk);
	return out;
}

/** Hide again what the snapshot says was hidden. @param {any} root @param {any} hidden a snapshot's `hidden` (absent in an older one) */
function restoreHidden(root, hidden) {
	if (!Array.isArray(hidden) || !hidden.length) return;
	const ids = new Set(hidden.map((e) => e?.uuid));
	root?.traverse?.((/** @type {any} */ node) => {
		if (ids.has(node.uuid)) node.visible = false;
	});
}

/** @param {any} root @param {any} order a snapshot's `order` (absent in an older one) */
function restoreOrder(root, order) {
	if (!Array.isArray(order) || !order.length) return;
	const by = new Map(order.map((e) => [e?.uuid, Number(e?.order) || 0]));
	root?.traverse?.((/** @type {any} */ node) => {
		if (by.has(node.uuid)) node.renderOrder = by.get(node.uuid);
	});
}

/** @returns {Promise<{scene: any, multiMaterial: any[], lights: any[], hidden: {uuid: string}[], order: {uuid: string}[], places: Map<string, any>} | null>} */
function exportScene() {
	return new Promise((resolve) => {
		const started = performance.now();
		/** M5: the measurement the cadence is derived from. Taken around the WHOLE export,
		 * park rituals included, because that is what the main thread spends.
		 * @param {any} result */
		const done = (result) => {
			const ms = performance.now() - started;
			autosaveStatus.update((state) => ({ ...state, lastExportMs: ms, debounceMs: cadenceFor(ms) }));
			resolve(result);
		};
		const group = get(objectsGroup);
		if (!group || group.children.length === 0) return resolve(null);
		// snapshots must store animation BASE poses, not the current swing (88)
		const restore = parkAnimatedAtBase();
		const atStart = parkForSave(); // while physics runs: where things started from, copied out below
		// B7: transient objects (a spawner's copies) are LEFT OUT of the export. There is
		// no per-child filter to hook here — the whole group goes through one GLTF pass —
		// and hiding them instead would lean on GLTFExporter's onlyVisible default, which
		// is the documented trap in reverse. A crash mid-run must not leave forty crates in
		// the snapshot to be restored as permanent scene content.
		// 33 L1: pristine kit pieces are written as STUBS (packRefs.packStubPatches).
		// fix-autosave-stamp-2: both are done in an EXPORT VIEW of the group (exportView.js),
		// never on the live tree. They used to be detached / hollowed on the live group and put
		// back after the async node walk, so a sync in that window missed the copies, a delete
		// of one was undone, and a userData write to a hollowed kit root was lost. The view
		// also means a frame drawn mid-export can no longer show a hollow castle.
		// The moving objects' base poses go into the view too, and the live ones move on at once: held for the
		// whole export they stood still at their authored place, and the physics threw what touched them.
		const stubs = packStubPatches(group);
		// A script that poses bones runs again as soon as its object moves on, and a bone cannot go into the view:
		// the file would get the skeleton mid-step, as its rest. Such a scene is held for the whole export.
		const posed = scriptBonesPosed() ? null : withPoses(group, parkedPoseObjects(), stubs);
		// What a clip, the Timeline or a constraint moves is copied out either way: their ticks do not wait for a save, so
		// the file used to get the pose of whatever frame the writer reached.
		const { patch, matrices, looks } = freezeHeld(group, [...heldPoseNodes(), ...atStart.nodes], posed ?? stubs);
		const view = exportView(group, { skip: transientObjects(group), patch });
		// these two read the live scene, so they are taken now, while it stands as authored
		const multiMaterial = multiMaterialSnapshot();
		const lights = lightsSnapshot(group, inTransient);
		const hidden = hiddenSnapshot(group);
		const order = hiddenSnapshot(group, (node) => (node.renderOrder ? { order: node.renderOrder } : undefined));
		// an animated import is restored from its own file and the place in its entry, which is read at the end
		/** @type {Map<string, any>} */
		const places = new Map();
		for (const o of [...parkedPoseObjects(), ...heldPoseNodes(), ...atStart.nodes])
			if (hasAnimatedImport(o.uuid)) places.set(o.uuid, { pos: o.position.toArray(), rot: [o.rotation.x, o.rotation.y, o.rotation.z], scale: o.scale.toArray() });
		atStart(); // physics writes on with the next frame
		if (posed) restore.poses();
		// H1 fix: GLTFLoader assigns NEW uuids on parse, which orphans everything
		// keyed by object uuid (object flows, annotations). Each node carries its
		// object's uuid as `extras.__uuid` so restoreSnapshot can re-assign the
		// ORIGINAL uuids. fix-autosave-stamp: written by the exporter's node hook into
		// its OWN JSON (withUuidExtras) — it used to be stamped on the LIVE userData
		// and stripped in the callback, and the export is async (it awaits textures),
		// so a session save, a peer sync or an undo snapshot taken in between carried
		// the stamp. Same bytes on disk; nothing in the scene is written.
		// 46: KTX2 twins are kept across a reload (KHR_texture_basisu beside the plain image)
		// fix-agenttest 1: lights ride the `lights` sidecar instead (lightSnapshot.js)
		// scratch `__` keys never reach the file (userDataKeys.js); the uuid plugin goes after it
		const exporter = withLooks(withUuidExtras(withoutScratchUserData(withoutPunctualLights(withTwins(withOwnMeshes(new GLTFExporter(), looks)))), view), looks);
		exporter.parse(
			view,
			(result) => {
				// 102 M7: GLTFExporter keeps a REFERENCE to each node's live `matrix.elements`; copy them
				// before anything unparks, or the snapshot stores the re-posed (animated/constrained) pose
				for (const n of /** @type {any} */ (result)?.nodes ?? []) if (n.matrix) n.matrix = Array.from(n.matrix);
				putMatrices(result, matrices);
				restore();
				done({ scene: result, multiMaterial, lights, hidden, order, places });
			},
			(error) => {
				restore();
				log('warn', 'autosave', 'export failed', String(error));
				done(null);
			},
			// the exporter leaves hidden objects out unless told otherwise
			{ onlyVisible: false }
		);
	});
}

/**
 * 27-H (audit M3): ONE SAVE AT A TIME. `markDirty` rescheduled `saveSnapshot`
 * unconditionally, and a snapshot is several awaits long (a GLTF export, then a put
 * that may be bounded at 10s) — so on a scene where the export is slower than the
 * debounce, every tick started a FRESH full export while the previous one was still
 * running, each one parking and unparking the same objects. The one that is running
 * will pick up whatever changed; a save asked for while it runs is remembered and
 * scheduled once, when it finishes.
 */
let saving = false;
let queuedWhileSaving = false;
/** @type {Promise<void> | null} the write in flight, so an explicit save can await it */
let savingPromise = null;

function saveSnapshot() {
	if (!get(autosaveEnabled)) return Promise.resolve();
	if (saving) {
		queuedWhileSaving = true;
		autosaveStatus.update((state) => ({ ...state, coalesced: state.coalesced + 1 }));
		return savingPromise ?? Promise.resolve();
	}
	saving = true;
	savingPromise = (async () => {
		try {
			await writeSnapshot();
		} finally {
			saving = false;
			savingPromise = null;
			if (queuedWhileSaving) {
				queuedWhileSaving = false;
				// dataloss-restore: a change asked for while a write ran, on a HIDDEN page, is written now:
				// a debounce there may never fire before the close, and the page would keep the older copy
				// once per hide: a stream of edits on a hidden tab must not run full exports back to back
				if (pageHidden() && !hiddenResaved) {
					hiddenResaved = true;
					saveUnlessLoading();
				} else schedule();
			}
		}
	})();
	return savingPromise;
}

/** Is a snapshot being written right now? (Storage panel / tests) */
export function isSaving() {
	return saving;
}

/**
 * TEST SEAM: exactly what the debounce timer calls — including the re-entrancy refusal,
 * which `saveNow` deliberately does NOT do (it waits its turn instead). The suite needs
 * the timer's path to prove that three ticks during one slow export produce ONE export.
 */
export function debugRequestSave() {
	return saveSnapshot();
}

/** How many objects a snapshot of `group` would hold (a spawner's copies are left out of it).
 * @param {any} group @returns {number} */
function unsavedObjects(group) {
	return (group?.children ?? []).filter((/** @type {any} */ c) => !isTransient(c)).length;
}

/**
 * A7: a snapshot over its limit, without the biggest rigged models' own files: largest first, and only when leaving
 * them out makes it fit. One is left out only while its still shape is in `scene`. A crash
 * copy short of a skeleton is worth more than none; it is said now, and again at the restore (`leftOut`). A scene the
 * person saves is never cut.
 * @param {any} snapshot @param {number} [max]
 * @returns {any | null} the smaller snapshot; null = nothing to do, or it would not help
 */
export function snapshotWithoutBiggest(snapshot, max = MAX_SNAPSHOT_BYTES) {
	let over = estimateSnapshotBytes(snapshot) - max;
	if (over <= 0) return null;
	const shapes = new Set((snapshot.scene?.nodes ?? []).map((/** @type {any} */ n) => n?.extras?.__uuid));
	/** @type {any[]} */
	const left = [];
	for (const e of (snapshot.animated ?? [])
		.filter((/** @type {any} */ e) => e?.bytes && shapes.has(e.uuid))
		.sort((/** @type {any} */ a, /** @type {any} */ b) => b.bytes.length - a.bytes.length)) {
		if (over <= 0) break;
		left.push(e);
		over -= e.bytes.length;
	}
	if (over > 0) return null;
	return { ...snapshot, animated: snapshot.animated.filter((/** @type {any} */ e) => !left.includes(e)), leftOut: left.map((e) => String(e.name || 'Model')) };
}

/** @param {any} names a snapshot's `leftOut` */
const namesOf = (names) => names.slice(0, 5).map((/** @type {any} */ n) => '"' + String(n).slice(0, 80) + '"').join(', ') + (names.length > 5 ? ' and ' + (names.length - 5) + ' more' : '');
/** the models a person was told about, as said */
let saidLeftOut = '';
/** how often the saved session was cleared by the person (clearSavedSession) */
let clearedCount = 0;
/** @param {string[]} names */
function sayLeftOut(names) {
	const list = namesOf(names);
	if (list === saidLeftOut) return;
	saidLeftOut = list;
	showInfoToast('autosave-partial', 'This scene is too large to autosave whole. After a crash these would come back as still shapes, without bones and clips: ' + list + '. Save the scene yourself to keep everything.');
}

async function writeSnapshot() {
	// the store reads the root the renderer draws, before anything is counted or exported: a store
	// left on an emptier root would export nothing while the scene shows objects (the scene-file
	// save does the same). First, so the change it signals is one this write covers.
	// (the move is not the person's change: the change stamp stays where their last change left it)
	const quiet = stampQuiet;
	stampQuiet = true;
	try {
		rebindSceneRoot();
	} finally {
		stampQuiet = quiet;
	}
	// What has changed BEFORE any of this runs. It has to be read HERE rather than
	// beside the write: the GLTF export below is the slow part, so a change made
	// during it is precisely the one that is NOT in the bytes we are about to store,
	// and clearing `dirty` unconditionally at the end would mark it saved.
	const markAtStart = get(dirtyPulse);
	// private when the write starts or when it ends: the copy says so, and comes back private (applyRestore)
	const privateAtStart = privateSceneNow();
	// dataloss-restore: the last change these bytes cover (a change during the export is not in them)
	// no change since boot (a load, a restore): it covers up to when this write STARTED, not when it
	// ended (a change during the export is not in it)
	const covers = lastChangeAt || Date.now();
	// this write covers every root there is now; a root added during the export is new again
	soonAt = 0;
	savedRoots = rootUuids();
	seenCount = -1; // measured against THIS snapshot from now on: an undone object that comes back is new to it
	// H1: persist EVERY graph document; orphan object graphs (owner object gone)
	// are pruned from the OUTPUT only.
	const group = get(objectsGroup);
	const graphs = captureGraphs(group);
	/** @type {any} */
	let scene = null;
	/** @type {Awaited<ReturnType<typeof exportScene>>} */
	let written = null;
	try {
		written = await exportScene();
		scene = written?.scene ?? null;
	} catch (error) {
		log('warn', 'autosave', 'export failed', String(error));
	}
	// AN EXPORT THAT FAILED IS NOT AN EMPTY SCENE. With objects on screen and no export, a scene that
	// has flow nodes used to be written as `scene: null` over the copy that held the objects, with the
	// change marked saved and nothing said. The copy on disk stays, the change stays unsaved (so the
	// next tick tries again) and the failure is said out loud.
	if (!scene && unsavedObjects(get(objectsGroup)) > 0) {
		reportSaveFailure('export-failed', 'Autosave could not write this scene, so crash recovery is off for now. Save it yourself.');
		return;
	}
	const fields = captureSceneFields('autosave', group, { graphs, annotations: annotationsSnapshot() });
	// never overwrite a good snapshot with emptiness (a menu, notes or a panel with no object is not empty)
	if (!scene && !holdsAnyWork(fields)) return;
	const copies = smallerCopiesPending(); // A7: read now, they may be done before the write is
	const clearedAtStart = clearedCount;
	fields.animated = fields.animated?.map((/** @type {any} */ e) => ({ ...e, ...written?.places.get(e.uuid) }));
	/** @type {any} */
	let snapshot = {
		ts: Date.now(),
		// dataloss-restore: the last change this copy holds (0 = none since boot: it holds the loaded scene)
		changedAt: covers,
		// B7: the count has to agree with what `scene` actually holds, or the restore
		// prompt offers "42 objects" and hands back 2
		objects: (get(objectsGroup)?.children ?? []).filter((/** @type {any} */ c) => !isTransient(c)).length,
		scene,
		// a MATERIAL ARRAY cannot cross the GLTF round trip (it comes back as a Group of
		// single-material children)
		multiMaterial: withLater(written?.multiMaterial, multiMaterialSnapshot),
		// mcp-diorama2: and a GROUP comes back as a plain Object3D (groupRestore.js): its uuids, to rebuild it
		groups: groupUuidsOf(group),
		// fix-agenttest 1: and no LIGHT survives it whole: Hemisphere/Ambient/RectArea came
		// back as empty nodes, the rest without shadows, decay or direction (lightSnapshot.js)
		lights: withLater(written?.lights, (skip) => lightsSnapshot(group, skip)),
		hidden: written?.hidden ?? [],
		...(written?.order?.length ? { order: written.order } : {}),
		// FORM-07b: THE SIDE FIELDS ARE THE SCENE FILE'S OWN, from the one capture the session builder
		// uses (sceneCapture.js), written through the field table (format/sceneFields.js): same keys,
		// same values, an unset optional field left out. The stamp (format, formatMinor, appVersion) is
		// the file's too, so a snapshot left by an older build is upgraded like its file would be (a
		// snapshot without it is from before 1.98 = formatMinor 0). What a snapshot does NOT carry, and
		// why, is the table's `autosave` column: no music (it would start sound on a reload), no game
		// identity, no module list; the camera is where it was, not the authored start view.
		// NOTE the GLTF re-uuid trap: everything keyed by an object uuid (graphs, shader graphs, joints,
		// the patch, sequences, an object's HUD document) relies on the userData.__uuid stamp that
		// brings each object back under its saved id.
		...writeSceneFields('autosave', {
			format: SESSION_FORMAT,
			formatMinor: SESSION_FORMAT_MINOR,
			appVersion: APP_VERSION,
			...fields
		}),
		// where the camera was (the table's 'own': a scene file prefers the authored start view)
		camera: sceneView(get(globalCamera), get(orbitControls))
	};
	const secret = privateAtStart ?? privateSceneNow();
	if (secret !== null) snapshot.keptPrivate = secret || 'Private scene';
	const cut = snapshotWithoutBiggest(snapshot);
	if (cut) snapshot = cut;
	const bytes = estimateSnapshotBytes(snapshot);
	autosaveStatus.update((state) => ({ ...state, lastBytes: bytes }));
	try {
		if (bytes > MAX_SNAPSHOT_BYTES) {
			log('warn', 'autosave', 'snapshot too large, skipped', { bytes });
			reportSaveFailure(
				'too-large',
				'This scene is too large to autosave, so crash recovery is off for it. Save it yourself.'
			);
			return;
		}
		// dataloss-index (two tabs): the change stamp is shared by every tab of the origin. A stamp
		// NEWER than every change this copy holds, and not written by this tab, is another tab's
		// later change: its copy is the one recovery should keep, so this older copy is not put over
		// it, and the stamp is left alone (the "older copy" notice stays true). Still dirty: this
		// tab's next change is newer again and saves.
		const shared = Number(safeStorage.getItem(CHANGE_STAMP_KEY)) || 0;
		if (shared > covers && shared > stampWritten) {
			log('info', 'autosave', 'another tab changed later, snapshot not written', {});
			return;
		}
		// the earlier copy moves only when this copy is really written (not when another tab's is newer)
		// ...and again when this copy is the first one with no objects left: the one that has them stays findable
		if (!snapshot.objects && lastCopyObjects > 0) earlierSettled = false;
		await keepEarlierCopy();
		await idbPut('latest', snapshot);
		lastCopyObjects = snapshot.objects;
		// a change made DURING the export is not in the bytes just written (the held-body
		// `lastWritten` rule): clearing unconditionally would mark it saved when it isn't
		if (get(dirtyPulse) === markAtStart) {
			dirty = false;
			// everything there is to save is on disk: the stamp says so too (this also settles a stamp
			// left by an older page whose changes never reached a snapshot: the person has moved on)
			writeChangeStamp(snapshotCovers(snapshot), true);
		}
		autosaveStatus.update((state) => ({
			...state,
			lastSaveAt: Date.now(),
			writes: state.writes + 1,
			lastError: null
		}));
		dismissToastById('autosave-failed');
		if (cut) {
			sayLeftOut(cut.leftOut);
			// a smaller copy on its way may make it fit: written once more then, not only after the next edit
			void copies?.then(() => {
				if (clearedCount !== clearedAtStart) return; // the person cleared the saved session meanwhile
				dirty = true;
				schedule();
			});
		}
		else {
			saidLeftOut = '';
			dismissToastById('autosave-partial');
		}
	} catch (error) {
		log('warn', 'autosave', 'snapshot save failed', String(error));
		const full = isQuotaError(error);
		reportSaveFailure(
			full ? 'quota' : 'failed',
			full
				? 'There is no room left to autosave this session. Crash recovery is off until some space is freed.'
				: 'Autosave could not write a snapshot, so crash recovery is off for now.',
			String(error)
		);
	}
}

/**
 * Is this the disk being full? Every engine spells it differently and two of the three
 * spellings are legacy numeric codes, so the name test alone would miss Firefox.
 * @param {any} error
 */
function isQuotaError(error) {
	const name = String(error?.name ?? '');
	return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || error?.code === 22;
}

/**
 * 27-H (audit M3): A FAILED AUTOSAVE IS SAID OUT LOUD. It used to reach `console.log`
 * and stop there — so a full disk meant autosave had silently stopped and the
 * crash-recovery promise was void with nothing to tell the user, which is the worst
 * shape a safety feature can fail in. STICKY, because a 5s toast about losing work is
 * a toast nobody reads, and it carries the way to act on it.
 * @param {string} kind @param {string} text @param {string} [detail]
 */
function reportSaveFailure(kind, text, detail) {
	autosaveStatus.update((state) => ({ ...state, lastError: detail ?? kind }));
	showInfoToast('autosave-failed', text, [
		{
			label: 'Manage storage',
			// storageUsage imports THIS module (clearSavedSession), so the edge has to be
			// dynamic or it is a cycle
			action: () => import('./storageUsage').then((m) => m.openStorageModal())
		}
	]);
}

/** 21-G8: one-shot listeners for "the scene just got dirtied" — the seam behind the
 * "Save into your project" prompt after opening a loose .tpscene. Each fires ONCE and
 * is removed BEFORE it runs (a listener that saves would re-enter markDirty).
 * @type {Set<() => void>} */
const dirtyOnce = new Set();
/** @param {() => void} fn @returns {() => void} unsubscribe */
export function onNextDirty(fn) {
	dirtyOnce.add(fn);
	return () => dirtyOnce.delete(fn);
}

function markDirty() {
	if (!started) return;
	dirty = true;
	noteChange();
	// 21-G9 + 21-G8 (union): both consumers ride this one funnel — the title's
	// dirtyPulse counter and the one-shot save-into-project listeners
	dirtyPulse.update((n) => n + 1);
	// what a scene LOAD brings (open, restore, a join) is not new: it came from a file or a peer,
	// and an early full export there is the long task the load just avoided (see adoptLoadedRoots)
	if (!soonAt && !sceneLoading() && hasNewRoot()) soonAt = Date.now() + NEW_OBJECT_SAVE_MS;
	if (dirtyOnce.size)
		for (const fn of [...dirtyOnce]) {
			dirtyOnce.delete(fn);
			try {
				fn();
			} catch {}
		}
	schedule();
}

/**
 * Arm the debounce at the CURRENT cadence — 30s normally, longer while the export is
 * expensive. Split out of `markDirty` because the re-entrancy guard re-arms it too.
 */
function schedule() {
	clearTimeout(debounceTimer);
	const cadence = get(autosaveStatus).debounceMs;
	let wait = soonAt ? Math.min(cadence, Math.max(0, soonAt - Date.now())) : cadence;
	// dataloss-restore: hidden = soon, but never faster than twice what an export costs, and not while
	// the last write failed (the quota or failure backoff stays)
	const st = get(autosaveStatus);
	if (pageHidden() && !st.lastError) wait = Math.min(wait, Math.max(HIDDEN_SAVE_MS, 2 * (st.lastExportMs || 0)));
	debounceTimer = setTimeout(scheduledSave, wait);
}

/** @returns {boolean} */
function pageHidden() {
	return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/** dataloss-restore: a real change (not a load, not a subscription's first value) moves the stamp */
function noteChange() {
	if (stampQuiet || sceneLoading()) return;
	const now = Date.now();
	if (now < stampQuietUntil) return;
	lastChangeAt = now;
	writeChangeStamp(now, false);
}

/**
 * @param {number} at @param {boolean} exact write even within STAMP_WRITE_MS (a snapshot settled it)
 */
function writeChangeStamp(at, exact) {
	if (!exact && at - stampWritten < STAMP_WRITE_MS) return;
	stampWritten = at;
	try {
		safeStorage.setItem(CHANGE_STAMP_KEY, String(at));
	} catch {
		/* unwritable storage: the restore cannot tell a stale copy, as before */
	}
}

/**
 * The last change a snapshot holds. One from before the stamp existed (no `changedAt`)
 * covers up to the time it was written. PURE, exported for the unit.
 * @param {any} snapshot @returns {number}
 */
export function snapshotCovers(snapshot) {
	const at = Number(snapshot?.changedAt);
	return at > 0 ? at : Number(snapshot?.ts) || 0;
}

/**
 * Is this snapshot older than the last change the stamp records? The answer the restore offer
 * carries: the time of that change, or 0 when the copy is current. PURE, exported for the unit.
 * @param {any} snapshot @param {number} stamp @returns {number}
 */
export function staleSince(snapshot, stamp) {
	if (!snapshot || !(stamp > 0)) return 0;
	return stamp > snapshotCovers(snapshot) ? stamp : 0;
}

/**
 * Does this snapshot hold anything worth offering? Objects, or nodes in any graph (2.0 writes
 * `graphs`; an older one holds top-level `nodes`). PURE, exported for the unit.
 * @param {any} snapshot @returns {boolean}
 */
export function holdsWork(snapshot) {
	if (!snapshot) return false;
	return !!snapshot.scene || holdsAnyWork(snapshot);
}

/**
 * Should the earlier copy on disk STAY when `outgoing` (the copy the next write replaces) could
 * take its place? It stays when the outgoing copy holds nothing, when both are the same copy, and
 * when the earlier one holds MORE objects and is not yet old: a small copy written over a big one
 * (a fresh start made while the restore question was open, a restore that did not finish) is the
 * case the earlier copy exists for, and a second reload must not rotate the big one away. That
 * hold ends once the person has SEEN it offered and passed it over (`seenTs`): a scene cut down on
 * purpose must not pin an old copy, or ask the restore question at every boot.
 * PURE, exported for the unit.
 * @param {any} earlier `{ts, objects}` of the copy kept now, or null
 * @param {any} outgoing the snapshot about to be replaced @param {number} now
 * @param {number} [seenTs] the `ts` of the earlier copy the person passed over @returns {boolean}
 */
export function keepsEarlier(earlier, outgoing, now, seenTs = 0) {
	if (!holdsWork(outgoing)) return true;
	if (!earlier) return false;
	if (Number(earlier.ts) === Number(outgoing.ts)) return true;
	if (seenTs > 0 && Number(earlier.ts) === seenTs) return false;
	const more = (Number(earlier.objects) || 0) > (Number(outgoing.objects) || 0);
	return more && now - (Number(earlier.ts) || 0) < EARLIER_KEEP_MS;
}

/** `{ts, objects}` of the earlier copy as this page last saw it; null = none; undefined = not read yet
 * @type {{ts: number, objects: number} | null | undefined} */
let earlierMeta;
/** this page has made its first write (the earlier copy is settled for this boot) */
let earlierSettled = false;
/** how many objects the copy this page wrote last holds */
let lastCopyObjects = 0;
/** the person restored the EARLIER copy: the newest one is kept as the earlier copy, whatever its size */
let keepNewestAsEarlier = false;

function earlierSeenTs() {
	try {
		return Number(safeStorage.getItem(EARLIER_SEEN_KEY)) || 0;
	} catch {
		return 0;
	}
}

/** The restore question that named the earlier copy was answered without taking it. @param {any} offer */
function noteEarlierPassedOver(offer) {
	if (!offer?.earlier?.ts) return;
	try {
		safeStorage.setItem(EARLIER_SEEN_KEY, String(offer.earlier.ts));
	} catch {}
}

/** @param {any} snapshot */
const metaOf = (snapshot) => (holdsWork(snapshot) ? { ts: Number(snapshot.ts) || 0, objects: Number(snapshot.objects) || 0 } : null);

/**
 * Before this page's FIRST write: keep the copy that write replaces. A failure here is logged and
 * the write goes on (the newest work still needs its copy); it is not tried again this boot, since
 * 'latest' no longer holds the last session after that write.
 */
async function keepEarlierCopy() {
	if (earlierSettled) return;
	earlierSettled = true;
	try {
		const outgoing = await idbGet('latest');
		if (earlierMeta === undefined) earlierMeta = metaOf(await idbGet(EARLIER_KEY));
		if (!(keepNewestAsEarlier && holdsWork(outgoing)) && keepsEarlier(earlierMeta, outgoing, Date.now(), earlierSeenTs())) return;
		await idbPut(EARLIER_KEY, outgoing);
		earlierMeta = metaOf(outgoing);
		// a restore question still open names a copy that is no longer there: it stops offering it
		restoreAvailable.update((/** @type {any} */ offer) => (offer?.earlier ? { ...offer, earlier: null } : offer));
	} catch (error) {
		log('warn', 'autosave', 'earlier copy not kept', String(error));
	}
}

/** TEST SEAM: what the safety-net interval and the page-hidden write call. */
export function debugAutoSave() {
	saveUnlessLoading();
}

/** TEST SEAM: the next write is a new page's first one. */
export function debugNewBoot() {
	earlierSettled = false;
	earlierMeta = undefined;
	keepNewestAsEarlier = false;
}

/**
 * 33 L1: the debounced save WAITS OUT a scene load. A snapshot is one export of the whole
 * tree on the main thread, and taken mid-load it is both the longest task of the load and a
 * picture of half a scene. An explicit `saveNow` is not deferred — its promise is "on disk
 * when I resolve".
 */
function scheduledSave() {
	if (sceneLoading()) {
		void loadSettled().then(schedule);
		return;
	}
	void saveSnapshot();
}

/**
 * The same wait for the saves nobody asked for by hand: the safety-net interval, the write when the
 * page goes hidden and the hidden re-save. A snapshot taken mid-load is a picture of HALF a scene,
 * and it replaced the full copy the load was reading from: put the app away during a restore and
 * the next boot offered the half. When the load settles the change is written at once on a page
 * that is still hidden (a debounce there may never fire), and on the usual cadence otherwise.
 */
function saveUnlessLoading() {
	if (!sceneLoading()) return void saveSnapshot();
	if (waitingOutLoad) return;
	waitingOutLoad = true;
	void loadSettled().then(() => {
		waitingOutLoad = false;
		if (!dirty) return;
		if (pageHidden()) saveUnlessLoading();
		else schedule();
	});
}
let waitingOutLoad = false;

/** Phase 22 registers its annotations getter/setter here (avoids a hard dependency) */
/** @type {(() => any[]) | null} */ let annotationsProvider = null;
/** @type {((annotations: any[], opts?: {merge?: boolean}) => void) | null} */ let annotationsRestorer = null;
/** @param {() => any[]} provider @param {(annotations: any[], opts?: {merge?: boolean}) => void} restorer */
export function registerAnnotationsPersistence(provider, restorer) {
	annotationsProvider = provider;
	annotationsRestorer = restorer;
}

/** Sessions (50) snapshot the same annotations without a hard dependency */
export function annotationsSnapshot() {
	return annotationsProvider ? annotationsProvider() : [];
}
/** @param {any[]} annotations */
export function annotationsRestore(annotations, opts = {}) {
	if (annotations?.length && annotationsRestorer) annotationsRestorer(annotations, opts);
}

/**
 * 60 Q4: "has this boot's restore question been ANSWERED?" — the launch inbox (a file shared
 * into the app or opened from the OS) waits on it, because a model imported into the empty
 * boot scene is wiped by a Restore pressed a second later, and a .tpscene opened over the
 * prompt overwrites the very autosave the prompt offers. Resolves once: no snapshot, a scene
 * already non-empty, an auto-restore finished, or the offer answered (Restore → after its
 * load; Dismiss → at once). A restore's Cancel that re-offers does not re-arm it.
 */
let settleRestore = () => {};
const restoreDecided = new Promise((resolve) => (settleRestore = () => resolve(undefined)));
/** the running applyRestore of an answered offer (restoreSnapshot), for restoreDecided
 * @type {Promise<boolean | null> | null} */
let restoreJob = null;
export function restoreSettled() {
	return restoreDecided;
}

async function checkRestore() {
	try {
		let snapshot = await idbGet('latest');
		// the earlier copy (read once per boot: the first write and the offer both need its date and count)
		/** @type {any} */
		let earlierCopy = null;
		try {
			earlierCopy = await idbGet(EARLIER_KEY);
		} catch (error) {
			log('warn', 'autosave', 'earlier copy unreadable', String(error));
		}
		if (earlierMeta === undefined) earlierMeta = metaOf(earlierCopy);
		// a snapshot of graphs alone is worth offering; with no newest copy the earlier one is the offer
		if (!holdsWork(snapshot)) {
			if (!holdsWork(earlierCopy)) return settleRestore();
			snapshot = earlierCopy;
		}
		/** the earlier copy, when it is another one than the copy offered @type {{ts: number, objects: number} | null} */
		const earlier = snapshot !== earlierCopy && holdsWork(earlierCopy) && earlierCopy.ts !== snapshot.ts ? metaOf(earlierCopy) : null;
		earlierCopy = null;
		// fix-agenttest 6: a reload while joined goes back to the session (rejoin.js) — offer our
		// own copy only when there is no live session to go back to
		if ((await rejoinOutcome()) === 'joined') return settleRestore();
		// wait for the scene group to exist, then only offer when it's still empty
		const unsubscribe = objectsGroup.subscribe((group) => {
			if (!group) return;
			setTimeout(() => unsubscribe(), 0);
			if (group.children.length !== 0) return settleRestore();
			let armed = false;
			try {
				armed = typeof localStorage !== 'undefined' && !!safeStorage.getItem('restoreArmed');
			} catch {
				/* unreadable storage reads as "not armed" — the old behaviour */
			}
			// dataloss-restore: `newerChangeAt` = a change after this copy was written (0 = it is current)
			const offer = {
				ts: snapshot.ts,
				objects: snapshot.objects ?? 0,
				snapshot,
				risky: armed,
				newerChangeAt: staleSince(snapshot, bootChangeStamp),
				earlier
			};
			// 18-A: with auto-restore on, restore straight away and REPORT it. The
			// offer deliberately never reaches `restoreAvailable` — the Toasts mirror
			// would flash the "Restore previous session?" prompt for a frame before
			// the restore nulled the store again.
			// 27-D: `risky` means the previous restore of this snapshot never reached a clean
			// flow tick. Auto-restoring it again is how one bad scene becomes a boot loop the
			// user cannot escape, so it always goes to the PROMPT, which says why.
			// an earlier copy that holds MORE than the newest one is the person's call as well: the
			// newest copy may be the short one (a fresh start, a restore that did not finish)
			// (once: a copy the person has been shown and passed over no longer asks)
			const earlierHoldsMore = !!earlier && earlier.objects > (offer.objects || 0) && earlier.ts !== earlierSeenTs();
			if (get(autoRestoreEnabled) && !armed && !earlierHoldsMore) autoRestore(offer).finally(settleRestore);
			else {
				restoreAvailable.set(offer);
				// answered = the offer cleared; a Restore clears it BEFORE its load starts, so
				// the microtask lets restoreSnapshot publish the job first
				const off = restoreAvailable.subscribe((value) => {
					if (value) return;
					queueMicrotask(() => {
						off();
						Promise.resolve(restoreJob).finally(settleRestore);
					});
				});
			}
		});
	} catch (error) {
		log('warn', 'autosave', 'restore check failed', String(error));
		settleRestore();
	}
}

/**
 * The auto-restore path: no prompt, but a STICKY report the user dismisses, so a
 * scene that appeared by itself is always accounted for. Its own toast id —
 * 'restore-session' is owned by the prompt mirror in Toasts.svelte, which
 * dismisses it whenever `restoreAvailable` is null (i.e. immediately).
 * @param {any} offer
 */
async function autoRestore(offer) {
	const ok = await applyRestore(offer.snapshot, offer);
	if (ok === null) return;
	if (!ok) return showToast('Could not restore the saved session');
	const count = offer.objects ?? 0;
	const when = new Date(offer.ts).toLocaleString();
	const older = offer.newerChangeAt
		? `. It is older than your last change at ${new Date(offer.newerChangeAt).toLocaleTimeString()}, so the newest changes are not in it.`
		: '';
	showInfoToast(
		'restore-done',
		`Restored ${count ? `${count} object${count === 1 ? '' : 's'}` : 'what you made'} from your last session (saved ${when})${older}`
	);
}

/**
 * Swap each saved multi-material mesh in for the GLTF twin, matching by uuid and
 * keeping the twin's world transform (the GLTF export baked it; the toJSON copy has
 * its own matrix, but the twin is what the rest of the restore already positioned).
 * @param {any[]} entries @param {boolean} [linked]
 */
function restoreMultiMaterial(entries, linked = false) {
	if (!entries.length) return;
	const group = get(objectsGroup);
	if (!group) return;
	for (const entry of entries) {
		const twin = group.getObjectByProperty('uuid', entry.uuid);
		if (!twin) continue;
		// a restore inside a linked session: the mesh the session holds is whole already and stays (the draft's stand-in is a group of parts)
		if (linked && Array.isArray(twin.material)) continue;
		/** @type {any} */
		let mesh;
		try {
			mesh = parseCheckedObject(entry.element, 'device', 'autosave');
		} catch (error) {
			log('warn', 'autosave', 'multi-material restore failed', String(error));
			continue;
		}
		stripEditOverlays(mesh);
		mesh.uuid = entry.uuid;
		mesh.position.copy(twin.position);
		mesh.quaternion.copy(twin.quaternion);
		mesh.scale.copy(twin.scale);
		const parent = twin.parent ?? group;
		parent.remove(twin);
		parent.add(mesh);
		markLatticesDirty(); // 111 deform
		// 27-G: the twin was parsed from the GLTF snapshot moments ago and is now replaced,
		// so nothing else refers to its buffers — but compute a keep set anyway, and AFTER
		// the add, so a resource the two happen to share is protected.
		//
		// The root here is the GROUP, where every other disposal site in this batch uses
		// the whole SCENE. That is deliberate, not an oversight: the scene root matters
		// when a helper shares a real mesh's resources (an onion-skin ghost shares its
		// source geometry), and a twin parsed seconds ago inside this function cannot be
		// the source of one. (autosave imports globalScene since 33 L1, for the program
		// warm-up; the reasoning above is why this site still keys on the group.)
		disposeTree(twin, { keep: keepSet(get(objectsGroup), twin) });
	}
	pokeScene();
}

/**
 * Put a snapshot back into the scene. Shared by the prompt and the 18-A
 * auto-restore path, which report the outcome differently.
 * @param {any} snapshot
 * @param {any} [offer] the prompt's offer, re-armed when the user cancels
 * @returns {Promise<boolean | null>} did it land? null = cancelled or superseded (33 L1)
 */
async function applyRestore(snapshot, offer = null) {
	// 27-D: arm BEFORE the restore, clear on the first clean flow tick (flowRuntime).
	// A flag still set at the next boot means this snapshot never reached a working
	// frame — so the next boot must not silently restore it again. Placed here rather
	// than at each call site so the explicit Restore button is covered too.
	try {
		if (typeof localStorage !== 'undefined') safeStorage.setItem('restoreArmed', '1');
	} catch {
		/* private mode or a full quota: the guard degrades to the old behaviour */
	}
	// 33 L1: the Restore button shows progress and keeps the window alive (see sceneLoader).
	// The total is unknown until the snapshot is parsed, so the bar starts on "Reading".
	const job = beginLoad('your last session', snapshot?.objects ?? 0, { phase: 'reading', verb: 'Restoring' });
	const kept = snapshot?.keptPrivate;
	if (typeof kept !== 'string') return applyRestoreNow(snapshot, offer, job, true);
	// the scene was private when this copy was written: it comes back private, over whatever the session put here meanwhile
	// (that stays with the people in it), and nothing of it is sent
	const [{ openKeptPrivate }, { clearSceneLocal }] = await Promise.all([import('./levels'), import('./commandsHandler.svelte')]);
	return openKeptPrivate(kept, () => isLive(job), async () => {
		if (!isLive(job)) return null;
		clearSceneLocal();
		return applyRestoreNow(snapshot, offer, job, false);
	});
}

/** what a model's draft entry and the model the session holds are compared by */
const MODEL_SAME = ['name', 'pos', 'rot', 'scale', 'parent', 'bytes', 'animRef'];

/**
 * A restore inside a linked session kept the session's models. An object has no change stamp, so a model the
 * person changed alone (the link was down) cannot be told from one the session changed later: where the draft's
 * differs, the draft stays findable as the earlier copy and ONE message says the shared version was kept.
 * @param {any} snapshot the draft being restored @param {any[]} entries its models @param {string[]} kept
 */
async function noteKeptShared(snapshot, entries, kept) {
	const held = animatedImportsSnapshot(get(objectsGroup));
	const pick = (/** @type {any} */ e) => JSON.stringify(MODEL_SAME.map((key) => e?.[key] ?? null));
	const differ = entries.filter((e) => kept.includes(e?.uuid) && pick(e) !== pick(held.find((h) => h.uuid === e.uuid)));
	if (!differ.length) return;
	// (restoring the earlier copy itself: the newest one takes its place at the first write, as the person chose)
	let saved = false;
	try {
		if (earlierMeta === undefined) earlierMeta = metaOf(await idbGet(EARLIER_KEY));
		if (!keepNewestAsEarlier) {
			if (Number(snapshot?.ts) !== earlierMeta?.ts) await idbPut(EARLIER_KEY, snapshot);
			earlierMeta = metaOf(snapshot);
			earlierSettled = saved = true; // this page's first write leaves it there
		}
	} catch (error) {
		log('warn', 'autosave', 'earlier copy not kept', String(error));
	}
	showInfoToast('restore-kept-shared', 'The shared version of ' + namesOf(differ.map((e) => e.name)) + ' was kept.' + (saved ? ' Your own version is saved as the earlier copy.' : ''));
}

/** @param {any} snapshot @param {any} offer @param {any} job the load applyRestore began
 * @param {boolean} share does the session get it? (false = a private scene) @returns {Promise<boolean | null>} */
async function applyRestoreNow(snapshot, offer, job, share) {
	const group = get(objectsGroup);
	/** @type {Promise<any>[]} */
	const refills = [];
	// 2.0: the side fields as the upgrade steps leave them (a snapshot from an older build says less: format/upgrades.js)
	let sideFields = upgradeSnapshotFields(snapshot);
	// a reloaded host pressing Restore while the session is linked: the session may hold newer scene-wide settings
	// than this draft (a guest changed the sky or the gravity during the reload). A single-stamp block of the draft
	// goes back only when its saved stamp is newer than the one on screen, so the room is not rolled back
	const roomPeer = /** @type {any} */ (get(peers));
	const linked = share && !!roomPeer && (roomPeer.openedPeers?.size ?? Object.keys(roomPeer.connections ?? {}).length) > 0;
	// a stamp further ahead of the session clock than a clock can drift is not believed (a peer can send any number)
	const believed = (/** @type {number} */ at) => (at > sessionNow() + 60000 ? 0 : at);
	const roomNewer = (/** @type {any} */ saved, /** @type {any} */ current) =>
		linked && (Number(saved?.changedAt) || 0) <= believed(Number(current?.changedAt) || 0);
	// ...the same for a block the draft keeps without a stamp: what the room has written stays
	const roomWrote = (/** @type {any} */ current) => linked && believed(Number(current?.changedAt) || 0) > 0;
	// ...and for documents kept by id: only those the room does not hold, or holds in an older version, go back
	const notInRoom = (/** @type {Record<string, any> | null | undefined} */ saved, /** @type {Record<string, any>} */ held) =>
		linked && saved && typeof saved === 'object' ? Object.fromEntries(Object.entries(saved).filter(([id, doc]) => !held[id] || !roomNewer(doc, held[id]))) : saved;
	// a flow has no stamp: one the room already gave this page stays whole
	const withRoomGraphs = (/** @type {Record<string, any>} */ saved) =>
		linked ? { ...saved, ...Object.fromEntries(Object.entries(get(flowGraphs)).filter(([, g]) => g?.nodes?.length)) } : saved;
	// the post block is the scene look AND every camera look: its stamp is the newest of them
	const postStamp = (/** @type {any} */ post) => ({
		changedAt: Math.max(Number(post?.changedAt) || 0, ...Object.values(post?.stacks ?? {}).map((/** @type {any} */ st) => Number(st?.changedAt) || 0))
	});
	try {
		// 36 L2: the saved view first, before any object exists (startView.js)
		beginStartView(job, snapshot.camera, { hold: sceneHoldsCamera(sideFields.physics) });
		// 33 L1: sky and lights before the objects, so pieces warming as their packs land
		// compile for THIS scene's lights (see sessions.applySession)
		if (!roomNewer(sideFields.environment, get(environment))) environmentRestore(sideFields.environment, share);
		// the look off-frame, then two near-empty frames for the post stack's own shaders, then
		// hold for the build (the reasoning is in sessions.applySession)
		holdFrames();
		await within(warmPrograms(get(globalScene)), WARM_WAIT_MS);
		if (!isLive(job)) {
			releaseFrames();
			return null;
		}
		if (!roomNewer(postStamp(sideFields.post), postStamp(scenePostSnapshot()))) scenePostRestore(sideFields.post, share);
		if (!(linked && get(bakeRecord) && roomNewer(sideFields.bake, get(bakeRecord)))) sceneBakeRestore(sideFields.bake, share);
		await within(warmComposer(), WARM_WAIT_MS);
		releaseFrames();
		await nextFrames(2);
		if (!isLive(job)) return null;
		holdFrames();
		if (snapshot.scene && group) {
			const loader = new GLTFLoader(embeddedOnlyManager('device', 'autosave'));
			/** @type {any} */
			const result = await new Promise((resolve, reject) =>
				loader.parse(snapshot.scene, '', resolve, reject)
			);
			void attachTwinsFromGltf(result, snapshot.scene);
			restoreGltfNames(result, snapshot.scene); // fix-late-joiners: names as saved, not as sanitized
			// cancelled or superseded (another scene opened) while the snapshot parsed
			if (!isLive(job)) {
				releaseFrames();
				return null;
			}
			const container =
				result.scene.getObjectByName('AuxScene')?.children?.[0] ??
				result.scene.children[0] ??
				result.scene;
			// H1 fix: restore the ORIGINAL uuids stamped at export time — object
			// flows/annotations are keyed by them, and the re-broadcast below then
			// carries the same uuids to peers
			stripEditOverlays(container); // a wireframe an older build baked into the snapshot
			const savedMinor = payloadMinor(snapshot);
			container.traverse((/** @type {any} */ child) => {
				// 2.0 (step U06): a snapshot from before the step gets its building blocks' collider hint here
				const hint = snapshotColliderHint(child, savedMinor);
				if (hint) (child.userData ??= {}).colliderHint = hint;
				if (!child.userData || !('__uuid' in child.userData)) return;
				// a stamp that is not a usable id is dropped: the object keeps the loader's fresh id
				const saved = savedUuid(child.userData.__uuid);
				if (saved) child.uuid = saved;
				delete child.userData.__uuid;
			});
			ownCopies(container); // a prefab's copies were written once
			// mcp-diorama2: the groups as groups again (GLTFLoader made them plain Object3D nodes)
			regroup(container, snapshot.groups);
			// fix-agenttest 1: the lights from their sidecar, BEFORE the build loop so the
			// copy each peer is sent below is the real light, not the GLTF's empty node (an
			// older snapshot has no sidecar: its punctual lights stay as GLTFLoader built them)
			restoreLights(container, snapshot.lights ?? [], (error) =>
				log('warn', 'autosave', 'light restore failed', String(error))
			);
			restoreOrder(container, snapshot.order);
			restoreHidden(container, snapshot.hidden); // before the build loop: a peer's copy arrives hidden too
			/** @type {any} */
			const peer = get(peers);
			// 33 L1: the wire copy is built only when somebody can receive it — a toJSON
			// re-encodes every texture as a PNG data URL, per child, and a solo restore paid
			// that for nobody. A pristine kit piece travels as its stub, as on every other path.
			const connected = share && !!peer && (peer.openedPeers?.size ?? Object.keys(peer.connections ?? {}).length) > 0;
			const children = [...container.children];
			updateLoad(job, { total: children.length, phase: 'objects' });
			// Cancel takes back what had been added and offers the restore again — the
			// snapshot is untouched in storage
			onCancel(() => {
				void import('./commandsHandler.svelte').then((m) => (share ? m.sceneCommand('/clear all') : m.clearSceneLocal()));
				if (offer) restoreAvailable.set(offer);
				showToast('Stopped restoring. Your last session is still saved; press Restore to try again.');
			});
			const poke = throttledPoke(pokeScene);
			beginSceneBatch();
			try {
				for (const child of children) {
					await slice(job);
					// the offer was made on an empty scene, but a session can bring the same objects back while it waits
					// (a host's guests return after its reload and hand it the session's scene): one copy of each, never two
					if (group.children.some((/** @type {any} */ c) => c.uuid === child.uuid)) {
						progress(job);
						continue;
					}
					group.add(child);
					// 80a: the autosave keeps drafts; restoring them makes them drafts here and sends none
					const draft = adoptLoadedDrafts(child);
					if (connected && !draft)
						peer.send({ type: 'object', element: isPristinePackRef(child) ? stubElementOf(child) : objectToJSON(child) });
					if (child.userData?.packStub) refills.push(fillPackRef(child).finally(() => progress(job)));
					else progress(job);
					poke();
				}
			} finally {
				endSceneBatch();
			}
			pokeScene();
			await warmObjects(group);
		}
		releaseFrames();
		// 36 F20: superseded while the programs warmed — the newer load owns the scene
		if (!isLive(job)) return null;
		// multi-material meshes come back from their toJSON, REPLACING the Group of
		// single-material children the GLTF export left behind (same twin-replacement
		// shape as rigs below). Keyed by uuid, which the __uuid stamp above restored.
		restoreMultiMaterial(snapshot.multiMaterial ?? [], linked);
		// shader graphs come back and recompile onto the restored objects, whose uuids
		// the __uuid stamp above put back — order does not matter, the objectsGroup
		// reconcile catches a graph whose target arrives later
		shaderGraphsRestore(notInRoom(sideFields.shaderGraphs, get(shaderGraphs)) ?? {});
		// rigs come back from their ORIGINAL bytes — this also replaces the static
		// twin the GLTF export wrote — and authored tracks from the snapshot
		// (linked: a whole model the session holds stays, like every other object it brought)
		/** @type {string[] | undefined} */
		const keptModels = linked ? [] : undefined;
		await animatedImportsRestore(sideFields.animated ?? [], share, () => isLive(job), keptModels);
		if (!isLive(job)) return null; // superseded while the rigs parsed
		if (keptModels?.length) await noteKeptShared(snapshot, sideFields.animated, keptModels);
		restoreOrder(group, snapshot.order);
		restoreHidden(group, snapshot.hidden); // the objects the two steps above replaced
		if (Array.isArray(snapshot.leftOut) && snapshot.leftOut.length)
			showInfoToast('autosave-restored-partial', 'Restored as still shapes, without bones and clips, because the scene was too large to autosave whole: ' + namesOf(snapshot.leftOut) + '. If you saved this scene, open that file instead.');
		// linked: the sets the session holds stay; a draft set it does not have, or has older, goes in beside them and is sent
		const backSets = notInRoom(sideFields.animations ?? {}, get(animations));
		animationsRestore(linked ? { ...get(animations), ...backSets } : backSets);
		if (linked && Object.keys(backSets).length) roomPeer.send({ type: 'animations', sets: backSets, playback: {} });
		// CONV-01: a draft kept by an older app holds graph nodes that have a library form now: the same
		// step a scene file gets (the door's U08), before its library map and its graphs go in
		sideFields = await convertToLibrary(sideFields);
		if (!isLive(job)) return null;
		restoreSessionSeed(sideFields, share); // LIB-01 (c): a restored draft rolls what it rolled
		mergeNodeLibrary(sideFields.nodeLibrary, { theirsWins: true }); // LIB-01: before its instances
		preloadCodeNodesFor(sideFields);
		if (sideFields.graphs && typeof sideFields.graphs === 'object') {
			restoreGraphs(withRoomGraphs(sideFields.graphs), { views: sideFields.flowViews }); // H1 format: every graph document
		} else if (sideFields.nodes?.length || sideFields.edges?.length) {
			restoreGraphs(withRoomGraphs({ [SCENE_GRAPH]: { nodes: sideFields.nodes ?? [], edges: sideFields.edges ?? [] } }));
		}
		annotationsRestore(sideFields.annotations ?? [], { merge: linked });
		// the restored look replicates alongside the objects this function just
		// re-broadcast, so a restore into a live room is consistent
		// (the look was restored before the objects, with the environment)
		// A6.1: and so do the sky and the gravity (absent = the scene's default, which
		// is what an older snapshot without these fields means)
		// (the environment was restored before the objects — see the build loop)
		if (!roomNewer(sideFields.physics, get(scenePhysicsState_))) scenePhysicsRestore(sideFields.physics, share);
		embedRestore(sideFields.embed);
		if (!linked || (sideFields.soundEdits && !roomWrote(get(soundEdits)))) soundEditsRestore(sideFields.soundEdits, share); // FORM-07b: a trimmed sound survives a reload, as in a saved scene
		if (!roomWrote(get(scenePanels))) scenePanelsRestore(sideFields.scenePanels ?? null, share); // 67 S2
		// resume:false — a reload must not start the beat lab on its own, the same
		// reasoning that keeps MUSIC out of this snapshot entirely
		if (!roomNewer(sideFields.transport, get(transport))) transportRestore(sideFields.transport, share, { resume: false });
		if (!roomNewer(sideFields.patch, get(patch))) patchRestore(sideFields.patch, share);
		// same reasoning: replicate, so a restore into a live room brings the HUD too
		// (linked: never `replace`, which drops here, and for everybody, what somebody made since the draft)
		hudDocsRestore(notInRoom(sideFields.hud, get(hudDocs)) ?? null, !linked, share);
		sequencesRestore(notInRoom(sideFields.sequences, get(sequences)) ?? null, !linked, share); // 48 S2
		// 102b: joints come back and replicate like every block above (an older snapshot has no
		// key: leave the list alone). The sessions.js restore shape: local set, then one jointcreate each.
		if (Array.isArray(sideFields.joints)) {
			const held = linked ? get(sceneJoints) : [];
			const back = sideFields.joints.filter((/** @type {any} */ j) => !held.some((/** @type {any} */ h) => h.id === j?.id));
			jointsRestore([...held, ...back]);
			const jointPeer = /** @type {any} */ (get(peers));
			if (jointPeer && share) for (const joint of back) jointPeer.send({ type: 'jointcreate', joint });
		}
		const heldChats = get(chats);
		chatsRestore(
			linked ? (sideFields.chats ?? []).filter((/** @type {any} */ c) => !heldChats[c?.id] || !roomNewer(c, heldChats[c.id])) : (sideFields.chats ?? null),
			linked && get(chatRefs).list.length ? null : (sideFields.chatRefs ?? null),
			!linked,
			share
		); // 56 C10
		if (!roomNewer(sideFields.game, get(gameState))) gameStateRestore(sideFields.game, share);
		// #20 P5: windows, selection and edit mode — the EXPLICIT-restore path. A plain
		// reload never reaches here, which is exactly the point.
		if (sideFields.workspace) applyEditResume(sideFields.workspace);
		// 36 L2: put the view back only if nobody moved the camera since the start
		settleStartView(job);
		// the bar stays (still cancellable) while kit pieces arrive from their packs
		if (refills.length) {
			updateLoad(job, { phase: 'models' });
			void Promise.allSettled(refills).then(() => {
				endLoad(job);
				void startSimOnLoad(sideFields.physics); // 36-fb-water F14
			});
		} else {
			endLoad(job);
			void startSimOnLoad(sideFields.physics); // 36-fb-water F14
		}
		return true;
	} catch (error) {
		releaseFrames();
		if (error instanceof LoadCancelled) return null;
		endLoad(job);
		log('warn', 'autosave', 'restore failed', String(error));
		return false;
	}
}

export async function restoreSnapshot() {
	/** @type {any} */
	const offer = get(restoreAvailable);
	if (!offer) return;
	noteEarlierPassedOver(offer);
	restoreAvailable.set(null);
	restoreJob = applyRestore(offer.snapshot, offer);
	const ok = await restoreJob;
	// null: cancelled (it said so itself and re-offered) or superseded by another load
	if (ok === null) return;
	showToast(
		ok
			? 'Session restored (' + (offer.snapshot?.objects ?? 0) + ' objects)'
			: 'Could not restore the saved session'
	);
}

/**
 * The restore question's second answer: restore the EARLIER copy instead of the newest one. The
 * newest copy stays where it is until this page's first write, which then keeps it as the earlier
 * one: the two swap, nothing is dropped.
 */
export async function restoreEarlier() {
	/** @type {any} */
	const offer = get(restoreAvailable);
	if (!offer?.earlier) return;
	/** @type {any} */
	let snapshot = null;
	try {
		snapshot = await idbGet(EARLIER_KEY);
	} catch (error) {
		log('warn', 'autosave', 'earlier copy unreadable', String(error));
	}
	if (!holdsWork(snapshot)) return showToast('Could not read the earlier copy');
	if (get(restoreAvailable) !== offer) return; // answered while the read ran
	restoreAvailable.set(null);
	// the newest copy is the one passed over now: this page's first write keeps it as the earlier copy
	if (!earlierSettled) keepNewestAsEarlier = true;
	restoreJob = applyRestore(snapshot, offer);
	const ok = await restoreJob;
	if (ok === null) return;
	showToast(ok ? 'Earlier copy restored (' + (snapshot.objects ?? 0) + ' objects)' : 'Could not restore the earlier copy');
}

export function dismissRestore() {
	noteEarlierPassedOver(get(restoreAvailable));
	restoreAvailable.set(null);
}

/**
 * Immediate save (Settings action / tests). With the re-entrancy guard in place a bare
 * `saveSnapshot()` during an in-flight save would return having only QUEUED one, and
 * this is the path whose whole promise is "it is on disk when I resolve" — so it waits
 * for the running write and then takes its own turn.
 */
export function saveNow() {
	const inflight = savingPromise;
	return inflight ? inflight.then(() => saveSnapshot()) : saveSnapshot();
}

/**
 * H12: annotations ride the snapshot but were NOT wired to the dirty tracker —
 * startAutosave only watched objectsGroup + flowGraphs, so a note added without
 * touching an object afterwards was never persisted ("some notes disappear on
 * reload"). annotationsHandler already imports this module for
 * registerAnnotationsPersistence, so calling in from there adds no import edge.
 */
export function markAnnotationsDirty() {
	markDirty();
}

/** Is a change waiting to be written? (Settings/tests) */
export function isDirty() {
	return dirty;
}

/** Storage panel: remove the earlier copy alone (the newest restore point stays). */
export async function clearEarlierCopy() {
	await idbDelete(EARLIER_KEY);
	earlierMeta = null;
}

export async function clearSavedSession() {
	clearedCount++;
	await idbDelete('latest');
	await idbDelete(EARLIER_KEY);
	earlierMeta = null;
	try {
		safeStorage.removeItem(EARLIER_SEEN_KEY);
		safeStorage.removeItem(CHANGE_STAMP_KEY);
	} catch {}
	dirty = false;
	showToast('Saved session cleared');
}

export function startAutosave() {
	if (started || typeof window === 'undefined') return;
	started = true;
	savedRoots = rootUuids(); // what the page booted with is not new
	{
		let wasLoading = false;
		sceneLoad.subscribe((job) => {
			if (wasLoading && !job) adoptLoadedRoots();
			wasLoading = !!job;
		});
	}
	// 61 G3: a "Test with players" bot keeps no autosave — Stop must leave no save behind (its idb is memory)
	if (storageIsolated) return;
	// dataloss-restore: the stamp as the last page left it, read before this page can move it
	try {
		bootChangeStamp = Number(safeStorage.getItem(CHANGE_STAMP_KEY)) || 0;
	} catch {}
	// each subscribe below hands over its CURRENT value at once: that is the boot, not a change
	stampQuiet = true;
	objectsGroup.subscribe(() => markDirty());
	flowGraphs.subscribe(() => markDirty()); // H1: any graph document change
	nodeLibrary.subscribe(() => markDirty()); // LIB-01
	// authored animation is its own uuid-keyed store, so building a movement
	// without touching an object afterwards left nothing to trigger a save (the
	// H12 annotations bug). This module already imports animationPreview for the
	// snapshot, so watching the store here adds no import edge — and the edge must
	// NOT go the other way: autosave <-> animationPreview would be a cycle.
	animations.subscribe(() => markDirty());
	shaderGraphs.subscribe(() => markDirty()); // a graph for the whole scene redraws no object
	// L2: same reasoning one more time — authoring a LOOK touches no object, so
	// without this a scene's post stack would be in the snapshot and never trigger
	// one being written ("my grading is gone after a reload")
	scenePost.subscribe(() => markDirty());
	bakeRecord.subscribe(() => markDirty()); // 98 P1
	// A6.1: and again for the sky and the gravity — the scenePost lesson is that
	// without the subscription the field sits in the snapshot and nothing ever
	// triggers one being written
	environment.subscribe(() => markDirty());
	scenePhysicsState_.subscribe(() => markDirty());
	transport.subscribe(() => markDirty()); // 23-A2
	patch.subscribe(() => markDirty()); // 23-A4
	soundEdits.subscribe(() => markDirty()); // FORM-07b: a trim touches no object either
	scenePanels.subscribe(() => markDirty()); // 67 S2: neither does a panel
	// A2: and once more — authoring a HUD touches no object, so without this the
	// document would sit in the snapshot with nothing ever triggering one being
	// written (the scenePost lesson, and the notes-disappear-on-reload one before it)
	hudDocs.subscribe(() => markDirty());
	sequences.subscribe(() => markDirty()); // 48 S2: authoring a sequence touches no object either
	chats.subscribe(() => markDirty()); // 56 C10: a chat is scene data (cloud rooms save on this signal)
	chatRefs.subscribe(() => markDirty());
	// and once more: a game's state changes touch no object either
	gameState.subscribe(() => markDirty());
	sceneJoints.subscribe(() => markDirty()); // 102b: adding or tuning a joint touches no object
	stampQuiet = false;
	setInterval(() => {
		// M5: the safety-net interval has to respect the adaptive cadence as well, or a
		// scene that backed off to 5 minutes still pays for a full export every 3
		// and the backoff buys nothing
		const state = get(autosaveStatus);
		if (dirty && Date.now() - state.lastSaveAt >= Math.min(state.debounceMs, INTERVAL_MS)) saveUnlessLoading();
	}, INTERVAL_MS);
	// a page that goes hidden (tab or app switch, a phone putting it away, the start of a reload
	// or close) writes its change NOW: hidden is the last moment a page is sure to run, and a
	// write that starts there gets the time the page has left. `pagehide` covers a close that
	// skips the hidden state.
	const flushOnHide = () => {
		if (!dirty) return;
		// dataloss-restore: the stamp's last value is on disk before the page can go
		if (lastChangeAt > stampWritten) writeChangeStamp(lastChangeAt, true);
		saveUnlessLoading();
	};
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState !== 'hidden') hiddenResaved = false;
		if (document.visibilityState === 'hidden') flushOnHide();
	});
	window.addEventListener('pagehide', flushOnHide);
	autosaveEnabled.subscribe((value) => safeStorage.setItem('autosave', String(value)));
	autoRestoreEnabled.subscribe((value) => safeStorage.setItem('autoRestore', String(value)));
	// 27-H: the storage story belongs in the bundle a user hands over. "Autosave last
	// failed with QuotaExceededError and has been backing off to 5 minutes" is the
	// single most useful line for a lost-work report, and nowhere else records it.
	registerDiagnosticsSection('autosave', () => ({
		...get(autosaveStatus),
		enabled: get(autosaveEnabled),
		dirty,
		saving
	}));
	checkRestore();
}
