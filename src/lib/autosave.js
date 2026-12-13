import { parseCheckedObject, embeddedOnlyManager } from './loadGuard.js';
// @ts-ignore - no bundled three type declarations (project-wide)
import { groupUuidsOf, regroup } from './groupRestore.js';
import { rejoinOutcome } from './rejoin'; // fix-agenttest 6
import { get, writable } from 'svelte/store';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { objectsGroup, globalCamera, globalScene, orbitControls, pokeScene, beginSceneBatch, endSceneBatch } from '../stores/sceneStore';
import { adoptLoadedDrafts } from './objectPermissions'; // 80a migration
import { flowGraphs, restoreGraphs, SCENE_GRAPH, customNodeDefs } from '../stores/flowStore';
import { serializeGraphs } from './flowGraphs';
import { customNodeDefsSnapshot, customNodeDefsRestore } from './customNodes'; // 2.0-n3c
import { usedNodeLibrary, mergeNodeLibrary, preloadCodeNodesFor, convertToLibrary, nodeLibrary } from './nodes/library/libraryState.js'; // LIB-01
import { seedForSave, loadSessionSeed } from './sessionSeed.js';
import { stampNodeVersions } from './nodes/index.js'; // 2.0-n3c
import { flowViewsSnapshot } from './flowView';
import { serializeNode, serializeEdge } from './nodesHandler';
import { parkAnimatedAtBase } from './flowRuntime';
import { shaderGraphsSnapshot, shaderGraphsRestore } from './shaderGraph';
import { stripEditOverlays } from './editOverlays';
import { withTwins, attachTwinsFromGltf } from './ktx2Twins';
import { restoreGltfNames } from './gltfNames';
// B7: a spawner's copies must never reach a snapshot — a crash mid-run would otherwise
// restore them as permanent scene content
import { isTransient, transientObjects } from './transientObjects';
import { packStubPatches, fillPackRef, isPristinePackRef, stubElementOf, warmPrograms } from './packRefs';
import { beginLoad, endLoad, progress, slice, updateLoad, onCancel, isLive, LoadCancelled, throttledPoke, holdFrames, releaseFrames, nextFrames, within, WARM_WAIT_MS, warmComposer, loading as sceneLoading, loadSettled } from './sceneLoader';
// 36 L2: the saved view is applied at the START of a restore (startView.js)
import { beginStartView, settleStartView, sceneHoldsCamera } from './startView';
import { startSimOnLoad } from './sim/simOnLoad.js';
import { animatedImportsSnapshot, animatedImportsRestore } from './animatedImports';
import { animations, animationsSnapshot, animationsRestore } from './animationPreview';
import { scenePost, scenePostSnapshot, scenePostRestore } from './scenePost';
import { bakeRecord, sceneBakeSnapshot, sceneBakeRestore } from './sceneBake'; // 98 P1
import { environment, environmentSnapshot, environmentRestore } from './environment';
import { scenePhysicsState_, scenePhysicsSnapshot, scenePhysicsRestore } from './scenePhysics';
import { embedSnapshot, embedRestore } from './embedHook.js';
import { transport, transportSnapshot, transportRestore } from './musicClock';
import { patch, patchSnapshot, patchRestore } from './audioPatch';
import { hudDocs, hudDocsSnapshot, hudDocsRestore } from './hudDocs';
import { sequences, sequencesSnapshot, sequencesRestore } from './sequences'; // 48 S2
import { sceneJoints, jointsSnapshot, jointsRestore } from './joints'; // 102b: joints survive a reload
import { chats, chatRefs, chatsSnapshot, chatRefsSnapshot, chatsRestore } from './chat/tpchatStore.js'; // 56 C10
import { gameState, gameStateSnapshot, gameStateRestore } from './gameState';
import { peers, showToast, showInfoToast, dismissToastById } from '../stores/appStore';
import { isMultiMaterial, serializeMeshWithGroups } from './materialsHandler';
import { lightsSnapshot, restoreLights, withoutPunctualLights } from './lightSnapshot';
import { idbGet, idbPut, idbDelete } from './idb';
import { SESSION_FORMAT, SESSION_FORMAT_MINOR } from './format/upgrades.js';
import { APP_VERSION } from './version.js';
// 27-B: recovery paths report through the diagnostics ring instead of console.log,
// so a user can hand over what happened (hardening audit H4). A zero-import leaf.
import { log, registerDiagnosticsSection } from './diagnostics';
// #20 P5: selection + edit session + panel layout, restored only on an EXPLICIT restore
import { captureEditResume, applyEditResume } from './editResume';
import { disposeTree, keepSet } from './disposeTree';
import { safeStorage, storageIsolated } from './safeStorage';
import { registerMetricSource } from './sceneBudget';
import { objectToJSON } from './slotGroups.js'; // 105: one serializer for slot groups
import { withUuidExtras, withoutScratchUserData, savedUuid } from './userDataKeys.js'; // fix-autosave-stamp
import { exportView } from './exportView.js'; // fix-autosave-stamp-2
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
	bytes += (snapshot?.nodes?.length ?? 0) * 300;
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
/** @type {any} */ let debounceTimer = null;

/**
 * Meshes whose MATERIAL ARRAY the GLTF snapshot cannot carry, as toJSON.
 *
 * GLTFExporter splits `geometry.groups` into one primitive per material and
 * GLTFLoader reassembles them as a GROUP of single-material child meshes: the scene
 * still LOOKS right (same pixels), which is exactly why this hid — but the object is
 * no longer one mesh with a slot array, so after a reload the UV editor showed one
 * texture and no slots. These ride alongside and REPLACE their GLTF twin on restore,
 * the same shape animated rigs already use for the same reason.
 */
function multiMaterialSnapshot() {
	const group = get(objectsGroup);
	/** @type {any[]} */
	const out = [];
	group?.traverse?.((/** @type {any} */ child) => {
		// B7: a transient object is not in the GLTF snapshot, so a twin for it would be a
		// replacement with nothing to replace
		if (child !== group && isMultiMaterial(child) && !isTransient(child))
			out.push({ uuid: child.uuid, element: serializeMeshWithGroups(child) });
	});
	return out;
}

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
		const view = exportView(group, { skip: transientObjects(group), patch: packStubPatches(group) });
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
		const exporter = withUuidExtras(withoutScratchUserData(withoutPunctualLights(withTwins(new GLTFExporter()))), view);
		exporter.parse(
			view,
			(result) => {
				// 102 M7: GLTFExporter keeps a REFERENCE to each node's live `matrix.elements`; copy them
				// before anything unparks, or the snapshot stores the re-posed (animated/constrained) pose
				for (const n of /** @type {any} */ (result)?.nodes ?? []) if (n.matrix) n.matrix = Array.from(n.matrix);
				restore();
				done(result);
			},
			(error) => {
				restore();
				log('warn', 'autosave', 'export failed', String(error));
				done(null);
			}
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
				schedule();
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

async function writeSnapshot() {
	// What has changed BEFORE any of this runs. It has to be read HERE rather than
	// beside the write: the GLTF export below is the slow part, so a change made
	// during it is precisely the one that is NOT in the bytes we are about to store,
	// and clearing `dirty` unconditionally at the end would mark it saved.
	const markAtStart = get(dirtyPulse);
	// H1: persist EVERY graph document; orphan object graphs (owner object gone)
	// are pruned from the OUTPUT only. Legacy nodes/edges fields keep carrying the
	// scene graph so an old build can still restore this snapshot.
	const group = get(objectsGroup);
	const graphs = stampNodeVersions(serializeGraphs(serializeNode, serializeEdge, {
		pruneMissing: (uuid) => !group?.getObjectByProperty?.('uuid', uuid)
	}));
	const nodes = graphs[SCENE_GRAPH]?.nodes ?? [];
	const edges = graphs[SCENE_GRAPH]?.edges ?? [];
	const scene = await exportScene();
	// never overwrite a good snapshot with emptiness
	if (!scene && nodes.length === 0 && Object.keys(graphs).length <= 1) return;
	/** @type {any} */
	const camera = get(globalCamera);
	/** @type {any} */
	const controls = get(orbitControls);
	const snapshot = {
		ts: Date.now(),
		// 2.0: the same stamp a saved scene carries, so a snapshot left by an older build can be told from a
		// new one (a snapshot without it is from before 1.98 = formatMinor 0)
		format: SESSION_FORMAT,
		formatMinor: SESSION_FORMAT_MINOR,
		appVersion: APP_VERSION,
		// B7: the count has to agree with what `scene` actually holds, or the restore
		// prompt offers "42 objects" and hands back 2
		objects: (get(objectsGroup)?.children ?? []).filter((/** @type {any} */ c) => !isTransient(c)).length,
		scene,
		// the GLTF export carries no AnimationClip and mangles rigs, and authored
		// tracks live outside the scene graph entirely — both are saved beside it so
		// a restore does not hand back dead, static models (17-D follow-up)
		animated: animatedImportsSnapshot(group),
		// same reason, different loss: a MATERIAL ARRAY cannot cross the GLTF round
		// trip either (it comes back as a Group of single-material children)
		multiMaterial: multiMaterialSnapshot(),
		// mcp-diorama2: and a GROUP comes back as a plain Object3D (groupRestore.js) — its uuids, to rebuild it
		groups: groupUuidsOf(group),
		// fix-agenttest 1: and no LIGHT survives it whole — Hemisphere/Ambient/RectArea came
		// back as empty nodes, the rest without shadows, decay or direction (lightSnapshot.js)
		lights: lightsSnapshot(group, isTransient),
		// SH4: a GLTF export cannot carry a custom shader at all, so the GRAPH rides
		// beside the snapshot and is recompiled on restore (the same twin-replacement
		// reasoning as the two fields above). Orphans are pruned from the OUTPUT only.
		shaderGraphs: shaderGraphsSnapshot({
			pruneMissing: (uuid) => !group?.getObjectByProperty?.('uuid', uuid)
		}),
		animations: animationsSnapshot(),
		nodes,
		edges,
		graphs,
		// 2.0-n3c: the custom node definitions the graphs run (the .tpscene's `nodeDefs`); null when none is used
		nodeDefs: customNodeDefsSnapshot(graphs),
		...usedNodeLibrary(graphs), // LIB-01: the library modules the instances pin
		// LIB-01 (c): the session seed code nodes roll from (the .tpscene's `seed`); null when the scene holds no code
		seed: seedForSave(graphs),
		// 36 F10: where each graph was left in the node editor (null when never moved)
		flowViews: flowViewsSnapshot((id) => id === SCENE_GRAPH || !!group?.getObjectByProperty?.('uuid', id)),
		annotations: annotationsProvider ? annotationsProvider() : [],
		// L2: the post stack is screen-space scene data with nowhere in a GLTF to
		// live, so it rides beside the snapshot — the same shape rigs and material
		// arrays use, for the same reason
		post: scenePostSnapshot(),
		// 98 P1: the baked-light record (hashes + atlas placement), null when unbaked
		bake: sceneBakeSnapshot(),
		// A6.1: the sky and the gravity ride here for the same reason. GRAVITY had
		// nowhere else at all — scenePhysics keeps no localStorage — so an edited
		// gravity was simply lost on reload. The environment also persists locally,
		// but carrying it makes the snapshot self-contained (another device, or a
		// cleared localStorage, still gets the scene's own sky). MUSIC deliberately
		// does NOT ride: it is the one field that would start audio on reload, and
		// the module itself documents the shared track as not persisted.
		environment: environmentSnapshot(),
		physics: scenePhysicsSnapshot(),
		embed: embedSnapshot(), // 102b-embed: null when nothing is public
		// 23-A2: the transport's SETTINGS ride too (tempo, swing, loop length are
		// authored data with nowhere else to live). Whether it was PLAYING does not
		// survive the reload — see the restore below and the MUSIC note above.
		transport: transportSnapshot(),
		// 23-A4: the cables, keyed by the object uuids the __uuid stamp above restores
		patch: patchSnapshot(),
		// A2: a HUD is screen-space scene data with nowhere in a GLTF to live, so it
		// rides beside the snapshot for the same reason the post stack does. NOTE the
		// GLTF re-uuid trap: an OBJECT-keyed document would orphan on every reload and
		// would need re-keying through the userData.__uuid stamp like multiMaterial does.
		// The v1 UI only creates the 'scene' key, which is unaffected.
		hud: hudDocsSnapshot(),
		// 48 S2: the Timeline's sequences — scene data with nowhere in a GLTF to live; the
		// object uuids their tracks name survive through the __uuid stamp above
		sequences: sequencesSnapshot(),
		// 102b: the JOINTS too. They were never here, so a reload brought every object back and
		// silently dropped every weld, hinge and rope between them (sessions/.tpscene always had
		// them). Keyed by the object uuids the __uuid stamp restores; only joints whose both ends
		// still exist are written (a joint to a deleted object would never build anyway).
		joints: jointsSnapshot().filter(
			(/** @type {any} */ j) => !!group?.getObjectByProperty?.('uuid', j.a) && !!group?.getObjectByProperty?.('uuid', j.b)
		),
		// 56 C10/C8: the scene's AI chats and the pictures kept from them (null when none)
		chats: chatsSnapshot('all'),
		chatRefs: chatRefsSnapshot(),
		// 21-D6: same reasoning - session state with nowhere in a GLTF to live
		game: gameStateSnapshot(),
		// #20 P5: the selection, any open edit session, and the panel LAYOUT. This is the
		// path that makes Restore (and the auto-restore setting) bring your windows back,
		// while a plain reload stays a clean slate.
		workspace: captureEditResume(),
		camera: camera
			? { position: camera.position.toArray(), target: controls?.target?.toArray() ?? [0, 0, 0] }
			: null
	};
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
		await idbPut('latest', snapshot);
		// a change made DURING the export is not in the bytes just written (the held-body
		// `lastWritten` rule): clearing unconditionally would mark it saved when it isn't
		if (get(dirtyPulse) === markAtStart) dirty = false;
		autosaveStatus.update((state) => ({
			...state,
			lastSaveAt: Date.now(),
			writes: state.writes + 1,
			lastError: null
		}));
		dismissToastById('autosave-failed');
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
	// 21-G9 + 21-G8 (union): both consumers ride this one funnel — the title's
	// dirtyPulse counter and the one-shot save-into-project listeners
	dirtyPulse.update((n) => n + 1);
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
	debounceTimer = setTimeout(scheduledSave, get(autosaveStatus).debounceMs);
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

/** Phase 22 registers its annotations getter/setter here (avoids a hard dependency) */
/** @type {(() => any[]) | null} */ let annotationsProvider = null;
/** @type {((annotations: any[]) => void) | null} */ let annotationsRestorer = null;
/** @param {() => any[]} provider @param {(annotations: any[]) => void} restorer */
export function registerAnnotationsPersistence(provider, restorer) {
	annotationsProvider = provider;
	annotationsRestorer = restorer;
}

/** Sessions (50) snapshot the same annotations without a hard dependency */
export function annotationsSnapshot() {
	return annotationsProvider ? annotationsProvider() : [];
}
/** @param {any[]} annotations */
export function annotationsRestore(annotations) {
	if (annotations?.length && annotationsRestorer) annotationsRestorer(annotations);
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
		const snapshot = await idbGet('latest');
		if (!snapshot || (!snapshot.scene && !snapshot.nodes?.length)) return settleRestore();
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
			const offer = { ts: snapshot.ts, objects: snapshot.objects ?? 0, snapshot, risky: armed };
			// 18-A: with auto-restore on, restore straight away and REPORT it. The
			// offer deliberately never reaches `restoreAvailable` — the Toasts mirror
			// would flash the "Restore previous session?" prompt for a frame before
			// the restore nulled the store again.
			// 27-D: `risky` means the previous restore of this snapshot never reached a clean
			// flow tick. Auto-restoring it again is how one bad scene becomes a boot loop the
			// user cannot escape, so it always goes to the PROMPT, which says why.
			if (get(autoRestoreEnabled) && !armed) autoRestore(offer).finally(settleRestore);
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
	showInfoToast(
		'restore-done',
		`Restored ${count} object${count === 1 ? '' : 's'} from your last session (saved ${when})`
	);
}

/**
 * Swap each saved multi-material mesh in for the GLTF twin, matching by uuid and
 * keeping the twin's world transform (the GLTF export baked it; the toJSON copy has
 * its own matrix, but the twin is what the rest of the restore already positioned).
 * @param {any[]} entries
 */
function restoreMultiMaterial(entries) {
	if (!entries.length) return;
	const group = get(objectsGroup);
	if (!group) return;
	for (const entry of entries) {
		const twin = group.getObjectByProperty('uuid', entry.uuid);
		if (!twin) continue;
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
	const group = get(objectsGroup);
	// 33 L1: the Restore button shows progress and keeps the window alive (see sceneLoader).
	// The total is unknown until the snapshot is parsed, so the bar starts on "Reading".
	const job = beginLoad('your last session', snapshot?.objects ?? 0, { phase: 'reading', verb: 'Restoring' });
	/** @type {Promise<any>[]} */
	const refills = [];
	try {
		// 36 L2: the saved view first, before any object exists (startView.js)
		beginStartView(job, snapshot.camera, { hold: sceneHoldsCamera(snapshot.physics) });
		// 33 L1: sky and lights before the objects, so pieces warming as their packs land
		// compile for THIS scene's lights (see sessions.applySession)
		environmentRestore(snapshot.environment, true);
		// the look off-frame, then two near-empty frames for the post stack's own shaders, then
		// hold for the build (the reasoning is in sessions.applySession)
		holdFrames();
		await within(warmPrograms(get(globalScene)), WARM_WAIT_MS);
		if (!isLive(job)) {
			releaseFrames();
			return null;
		}
		scenePostRestore(snapshot.post, true);
		sceneBakeRestore(snapshot.bake, true);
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
			container.traverse((/** @type {any} */ child) => {
				if (!child.userData || !('__uuid' in child.userData)) return;
				// a stamp that is not a usable id is dropped: the object keeps the loader's fresh id
				const saved = savedUuid(child.userData.__uuid);
				if (saved) child.uuid = saved;
				delete child.userData.__uuid;
			});
			// mcp-diorama2: the groups as groups again (GLTFLoader made them plain Object3D nodes)
			regroup(container, snapshot.groups);
			// fix-agenttest 1: the lights from their sidecar, BEFORE the build loop so the
			// copy each peer is sent below is the real light, not the GLTF's empty node (an
			// older snapshot has no sidecar: its punctual lights stay as GLTFLoader built them)
			restoreLights(container, snapshot.lights ?? [], (error) =>
				log('warn', 'autosave', 'light restore failed', String(error))
			);
			/** @type {any} */
			const peer = get(peers);
			// 33 L1: the wire copy is built only when somebody can receive it — a toJSON
			// re-encodes every texture as a PNG data URL, per child, and a solo restore paid
			// that for nobody. A pristine kit piece travels as its stub, as on every other path.
			const connected = !!peer && (peer.openedPeers?.size ?? Object.keys(peer.connections ?? {}).length) > 0;
			const children = [...container.children];
			updateLoad(job, { total: children.length, phase: 'objects' });
			// Cancel takes back what had been added and offers the restore again — the
			// snapshot is untouched in storage
			onCancel(() => {
				void import('./commandsHandler.svelte').then((m) => m.sceneCommand('/clear all'));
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
			await within(warmPrograms(group), WARM_WAIT_MS);
		}
		releaseFrames();
		// 36 F20: superseded while the programs warmed — the newer load owns the scene
		if (!isLive(job)) return null;
		// multi-material meshes come back from their toJSON, REPLACING the Group of
		// single-material children the GLTF export left behind (same twin-replacement
		// shape as rigs below). Keyed by uuid, which the __uuid stamp above restored.
		restoreMultiMaterial(snapshot.multiMaterial ?? []);
		// shader graphs come back and recompile onto the restored objects, whose uuids
		// the __uuid stamp above put back — order does not matter, the objectsGroup
		// reconcile catches a graph whose target arrives later
		shaderGraphsRestore(snapshot.shaderGraphs ?? {});
		// rigs come back from their ORIGINAL bytes — this also replaces the static
		// twin the GLTF export wrote — and authored tracks from the snapshot
		await animatedImportsRestore(snapshot.animated ?? [], true, () => isLive(job));
		if (!isLive(job)) return null; // superseded while the rigs parsed
		animationsRestore(snapshot.animations ?? {});
		// 2.0-n3c: definitions before their instances (merged by id; absent in an older snapshot)
		customNodeDefsRestore(snapshot.nodeDefs, true);
		// CONV-01: a draft kept by an older app holds graph nodes that have a library form now: the same
		// step a scene file gets (the door's U08), before its library map and its graphs go in
		snapshot = await convertToLibrary(snapshot);
		if (!isLive(job)) return null;
		mergeNodeLibrary(snapshot.nodeLibrary, { theirsWins: true }); // LIB-01: before its instances
		preloadCodeNodesFor(snapshot);
		loadSessionSeed(snapshot.seed); // LIB-01 (c): a restored draft rolls what it rolled
		if (snapshot.graphs && typeof snapshot.graphs === 'object') {
			restoreGraphs(snapshot.graphs, { views: snapshot.flowViews }); // H1 format: every graph document
		} else if (snapshot.nodes?.length || snapshot.edges?.length) {
			restoreGraphs({ [SCENE_GRAPH]: { nodes: snapshot.nodes ?? [], edges: snapshot.edges ?? [] } });
		}
		if (snapshot.annotations?.length && annotationsRestorer) annotationsRestorer(snapshot.annotations);
		// the restored look replicates alongside the objects this function just
		// re-broadcast, so a restore into a live room is consistent
		// (the look was restored before the objects, with the environment)
		// A6.1: and so do the sky and the gravity (absent = the scene's default, which
		// is what an older snapshot without these fields means)
		// (the environment was restored before the objects — see the build loop)
		scenePhysicsRestore(snapshot.physics, true);
		embedRestore(snapshot.embed);
		// resume:false — a reload must not start the beat lab on its own, the same
		// reasoning that keeps MUSIC out of this snapshot entirely
		transportRestore(snapshot.transport, true, { resume: false });
		patchRestore(snapshot.patch, true);
		// same reasoning: replicate, so a restore into a live room brings the HUD too
		hudDocsRestore(snapshot.hud, true, true);
		sequencesRestore(snapshot.sequences ?? null, true, true); // 48 S2
		// 102b: joints come back and replicate like every block above (an older snapshot has no
		// key: leave the list alone). The sessions.js restore shape: local set, then one jointcreate each.
		if (Array.isArray(snapshot.joints)) {
			jointsRestore(snapshot.joints);
			const jointPeer = /** @type {any} */ (get(peers));
			if (jointPeer) for (const joint of snapshot.joints) jointPeer.send({ type: 'jointcreate', joint });
		}
		chatsRestore(snapshot.chats ?? null, snapshot.chatRefs ?? null, true, true); // 56 C10
		gameStateRestore(snapshot.game, true);
		// #20 P5: windows, selection and edit mode — the EXPLICIT-restore path. A plain
		// reload never reaches here, which is exactly the point.
		if (snapshot.workspace) applyEditResume(snapshot.workspace);
		// 36 L2: put the view back only if nobody moved the camera since the start
		settleStartView(job);
		// the bar stays (still cancellable) while kit pieces arrive from their packs
		if (refills.length) {
			updateLoad(job, { phase: 'models' });
			void Promise.allSettled(refills).then(() => {
				endLoad(job);
				void startSimOnLoad(snapshot.physics); // 36-fb-water F14
			});
		} else {
			endLoad(job);
			void startSimOnLoad(snapshot.physics); // 36-fb-water F14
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

export function dismissRestore() {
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

export async function clearSavedSession() {
	await idbDelete('latest');
	dirty = false;
	showToast('Saved session cleared');
}

export function startAutosave() {
	if (started || typeof window === 'undefined') return;
	started = true;
	// 61 G3: a "Test with players" bot keeps no autosave — Stop must leave no save behind (its idb is memory)
	if (storageIsolated) return;
	objectsGroup.subscribe(() => markDirty());
	flowGraphs.subscribe(() => markDirty()); // H1: any graph document change
	customNodeDefs.subscribe(() => markDirty()); // 2.0-n3c: a definition is saved now
	nodeLibrary.subscribe(() => markDirty()); // LIB-01
	// authored animation is its own uuid-keyed store, so building a movement
	// without touching an object afterwards left nothing to trigger a save (the
	// H12 annotations bug). This module already imports animationPreview for the
	// snapshot, so watching the store here adds no import edge — and the edge must
	// NOT go the other way: autosave <-> animationPreview would be a cycle.
	animations.subscribe(() => markDirty());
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
	setInterval(() => {
		// M5: the safety-net interval has to respect the adaptive cadence as well, or a
		// scene that backed off to 5 minutes still pays for a full export every 3
		// and the backoff buys nothing
		const state = get(autosaveStatus);
		if (dirty && Date.now() - state.lastSaveAt >= Math.min(state.debounceMs, INTERVAL_MS)) saveSnapshot();
	}, INTERVAL_MS);
	window.addEventListener('beforeunload', () => {
		// best effort — the async export may not finish, the debounce usually already ran
		if (dirty) saveSnapshot();
	});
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
