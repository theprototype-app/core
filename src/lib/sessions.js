import { parseCheckedObject } from './loadGuard.js';
import { sessionTooLarge, TOO_LARGE_TOAST } from './sessionSize.js'; // 141.2: the size gate, a leaf
import { showProposalStopped } from './proposalStopped.js'; // 141.2 sweep 3: a leaf (appStore only)
import { acceptProposal, proposalStoppedByPeer, proposalLoadArrived, backupName, cleanName, newPid, closeProposal, closedName, stopMessage, askProposal, proposalAskStopped } from './proposalAccept.js'; // 141.186: a leaf (appStore only)
import { openPayload } from './format/open.js'; // 2.0: the one door a payload comes in through
import { upgradePayload, SESSION_FORMAT, SESSION_FORMAT_MINOR } from './format/upgrades.js';
import * as THREE from 'three';
import { renderOffscreen } from './render/offscreen.js';
import './threeFixes.js'; // 36-fb-water F14: transmissive materials survive a JSON trip (the export runtime loads scenes here too)
import { writable, get } from 'svelte/store';
import { objectsGroup, globalCamera, globalScene, globalRenderer, orbitControls, TControls, pokeScene, beginSceneBatch, endSceneBatch } from '../stores/sceneStore';
import { restoreGraphs, clearGraphs, SCENE_GRAPH, allNodes, withDataType } from '../stores/flowStore';
import { serializeGraphs, copyGraphFrom } from './flowGraphs';
import { customNodeDefsSnapshot, customNodeDefsRestore } from './customNodes'; // 2.0-n3c
import { usedNodeLibrary, mergeNodeLibrary, preloadCodeNodesFor } from './nodes/library/libraryState.js'; // LIB-01
import { restoreSessionSeed } from './sessionSeedSync.js';
import { seedForSave } from './sessionSeed.js';
import { stampNodeVersions } from './nodes/index.js'; // 2.0-n3c: per-node `v`
import { flowViewsSnapshot } from './flowView';
import { serializeNode, serializeEdge, replyNodes } from './nodesHandler';
import { parkAnimatedAtBase } from './flowRuntime';
import { stripEditOverlays } from './editOverlays';
import { adoptLoadedDrafts, clearInboundDraftFlags } from './objectPermissions'; // 80a migration
import { withCleanView } from './cleanView'; // 50-window (C2): thumbnails without the editor's scaffolding
import { isPristinePackRef, stubElementOf, stubNodeCount, fillPackRef, warmPrograms } from './packRefs';
// 36 L2: the scene's saved view is applied at the START of a load (startView.js)
import { beginStartView, settleStartView, sceneHoldsCamera } from './startView';
import { startSimOnLoad } from './sim/simOnLoad.js';
import { beginLoad, claimLoad, adoptLoad, scenesCleared, endLoad, progress, slice, updateLoad, onCancel, isLive, LoadCancelled, throttledPoke, holdFrames, releaseFrames, nextFrames, within, WARM_WAIT_MS, warmComposer } from './sceneLoader';
// B7: a spawner's copies exist only while the world runs — never in a scene file
import { isTransient } from './transientObjects';
import {
	animatedImportUuids,
	animatedImportsSnapshot,
	animatedImportsRestore
} from './animatedImports';
import { animationsSnapshot, animationsRestore, copyAnimationsFrom } from './animationPreview';
import { shaderGraphsSnapshot, shaderGraphsRestore, copyShaderGraphsOf } from './shaderGraph';
import { preloadSandboxFor } from './sandbox/preload.js';
import {
	peers,
	showToast,
	showInfoToast,
	dismissToastById,
	modulesOpen,
	templatesModalOpen,
	templatesModalTab,
	// R22 round 33: "Save scene & connect" hands over to the Explorer's own inline naming
	explorerClose,
	armExplorerSceneSave,
	chatHistory,
	mergeChatHistory
} from '../stores/appStore';
import { bottomDockActive } from './bottomDock';
// R22 round 33 — both are store-only leaves (svelte/store + localStorage), so this edge
// closes nothing: `mergeOnConnect` chooses which question the gate puts, and
// `pendingConnectDecision` is what sharedLibrary holds its downloads behind.
import { mergeOnConnect, pendingConnectDecision, sessionHost } from './connectionState';
// R22 round 33 — the naming handoff, unchanged, moved from the dial to the approval. This
// module's static imports are appStore/connectionState only, so there is no way back here.
import { waitForSceneName, modalClosed } from './peerApproval';
import { recordObjectPresence } from './history';
import { annotationsSnapshot, annotationsRestore } from './autosave';
// #20 P5: selection + any open edit session ride the file; PANEL LAYOUT does not (that
// is a local preference, workspace.js). Its own module so this file keeps no static edge
// into faceEdit/meshEdit/terrainSculpt.
import { captureEditResume, applyEditResume } from './editResume';
import { jointsSnapshot, jointsRestore } from './joints';
import { scenePostSnapshot, scenePostRestore } from './scenePost';
import { sceneBakeSnapshot, sceneBakeRestore } from './sceneBake'; // 98 P1
// A6.1: the scene's LOOK and RULES ride the file beside its objects. They were
// missing, so a template loaded into whatever sky and gravity the room happened to
// have — and a physics scene is unplayable at a peer's edited gravity. Each pair
// follows scenePost exactly: null when default, and restore stamps a fresh
// changedAt because a restore is an authoritative local write.
import { environmentSnapshot, environmentRestore } from './environment';
import { scenePhysicsSnapshot, scenePhysicsRestore, scenePhysicsState_, NEW_SCENE_PHYSICS } from './scenePhysics';
import { embedSnapshot, embedRestore } from './embedHook.js';
import { musicSnapshot, musicRestore } from './sceneMusic';
import { soundEditsSnapshot, soundEditsRestore } from './soundEdits'; // 102b-sound
// 23-A2: the musical transport, on the same terms as physics/music — null at the
// default, omitted rather than written, restart-from-now when it was playing
import { transportSnapshot, transportRestore } from './musicClock';
// 23-A4: the patch — orphan cables pruned at THIS boundary and nowhere else
import { patchSnapshot, patchRestore } from './audioPatch';
import {
	moduleRequirements,
	classifyRequirements,
	rememberSceneModules
} from './moduleRequirements';
import { disabledModules } from './moduleSDK';
import { findNodeSpec } from './nodeCatalog';
import { hudDocsSnapshot, hudDocsRestore } from './hudDocs';
import { sequencesSnapshot, sequencesRestore } from './sequences'; // 48 S2
// 56 C10: the scene's chats (.tpchat) and kept chat pictures — scene data, private at every outward door
import { chatsSnapshot, chatRefsSnapshot, chatsRestore } from './chat/tpchatStore.js';
import { payloadForDoor } from './chat/tpchatCore.js';
import { gameStateSnapshot, gameStateRestore } from './gameState';
// 31 K3: which GAME a scene is decides whose per-game settings apply (a leaf)
import { noteSceneFileName } from './gameSettings';
import { sceneCommand, sendObjects, clearSceneLocal } from './commandsHandler.svelte';
import { nameOf } from './lockControl';
import { idbGet, idbPut, idbDelete, idbKeys } from './idb';
import { showConfirm, showChoice } from './confirmDialog';
// fix-play-link: the modules ask on a player page (/play, /p/<id>, the play origin) — leaves
import { planPlayerAsk, rememberLoadAnyway } from './play/moduleAsk.js';
import { playEntry } from './play/playEntry.js';
import { onPlayOrigin } from './playOrigin.js';
// 33 (L2/L4): what happens to modules when the scene changes
import { prepareSceneSwitch, sceneArrived } from './sceneSwitch';
import { APP_VERSION } from './version.js';
import { oldRulesGame, RETIRED_GAME_NODES } from './oldGameScene.js';
// 36-community (C4): the scene's permanent game id rides session.json; a load takes it from the file
import { gameFields, noteLoadedGame, noteSceneLeft } from './gameIdentity.js';
import { localThumb } from './loadGuardCore.js';
import { objectToJSON } from './slotGroups.js'; // 105: one serializer for slot groups

// Multi-slot sessions (phase 50) on top of the autosave format. Each session
// stores its top-level objects as individual ObjectLoader jsons — that makes
// selective import trivial and full loads replicate per object. Loading with
// peers connected is a PROPOSAL: everyone gets an Accept/Decline toast and the
// load only applies when all connected peers accept (the apply then goes out
// through the normal clearscene/object messages).

const KEY = 'session:';

/** meta list for the manager: [{id, name, createdAt, count, thumbnail}] */
export const sessions = writable(/** @type {any[]} */ ([]));

/** Small offscreen render of the whole scene group @param {any} group */
/**
 * R22 round 11 — THE PICTURE COMES FROM THE VIEWPORT FIRST.
 *
 * The report was that saved entries showed the generic archive icon. MEASURED on this
 * branch, the offscreen path below works: a scene holding one box produced a 1567-byte
 * webp through the real UI, for both the scene save and the project save. So the
 * mechanism is not broken — which means the reported nulls came from one of the two ways
 * it can legitimately return null, and only one of those is acceptable:
 *
 *   · an EMPTY scene has nothing to picture, and a null there is honest;
 *   · anything the offscreen ritual can THROW on is not. It builds a SECOND WebGL context
 *     (browsers cap those), and it round-trips the whole scene through
 *     `ObjectLoader().parse(group.toJSON())` — which cannot rebuild every geometry a real
 *     scene contains (a WireframeGeometry is the documented one). Either failure is caught
 *     and turns into a silent null, and a silent null is exactly what "it shows the
 *     archive icon" looks like.
 *
 * So the primary path is now the one the cloud plugin's room thumbnails already use and
 * that has no second context and no serialization at all: render a fresh frame on the
 * LIVE renderer and read its canvas. It cannot throw on a geometry, it costs no context,
 * and it shows the scene the way the author is looking at it. The offscreen render stays
 * as the FALLBACK, for the one case the live path cannot serve (VR, where the canvas
 * belongs to the headset).
 *
 * A fresh render is what makes this work without `preserveDrawingBuffer`: the drawing
 * buffer is cleared after compositing, so it has to be read in the same tick it is drawn.
 * @param {number} maxW @returns {string|null} a dataURL, or null
 */
export function viewportThumbnail(maxW = 256) {
	/** @type {any} */
	const renderer = get(globalRenderer);
	const scene = get(globalScene);
	const camera = get(globalCamera);
	if (!renderer || !scene || !camera || renderer.xr?.isPresenting) return null;
	try {
		// 50-window (C2): the scene, not the editor — no gizmo, grid or helpers in the picture
		// (60 Q5: reference images sit on the helper layer, which withCleanView switches off)
		withCleanView(scene, camera, () => renderer.render(scene, camera));
		const source = renderer.domElement;
		const sw = source.width || maxW;
		const scale = Math.min(1, maxW / sw);
		const w = Math.max(1, Math.round(sw * scale));
		const h = Math.max(1, Math.round((source.height || maxW) * scale));
		const canvas = document.createElement('canvas');
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext('2d');
		if (!ctx) return null;
		ctx.drawImage(source, 0, 0, w, h);
		return canvas.toDataURL('image/webp', 0.7);
	} catch (error) {
		console.log('viewport thumbnail failed', error);
		return null;
	}
}

/** The saved entry's picture. @param {any} group @returns {string|null} */
function renderSceneThumbnail(group) {
	try {
		if (!group || group.children.length === 0) return null;
		// the live viewport first — see viewportThumbnail for why
		const live = viewportThumbnail();
		if (live) return live;
		const scene = new THREE.Scene();
		scene.background = new THREE.Color('#232a33');
		scene.add(new THREE.HemisphereLight(0xffffff, 0x444466, 2.2));
		const clone = parseCheckedObject(group.toJSON(), 'device', 'thumbnail');
		scene.add(clone);
		const box = new THREE.Box3().setFromObject(clone);
		if (!isFinite(box.min.x)) return null;
		const size = Math.max(box.getSize(new THREE.Vector3()).length(), 1);
		const center = box.getCenter(new THREE.Vector3());
		const camera = new THREE.PerspectiveCamera(40, 256 / 160, size / 100, size * 10);
		camera.position.copy(center).add(new THREE.Vector3(size * 0.65, size * 0.5, size * 0.85));
		camera.lookAt(center);
		// 101 F3: the shared off-screen renderer — one WebGL context for every thumbnail, made on
		// first use and released after idle (Chromium caps live contexts at 16)
		return renderOffscreen(256, 160, (renderer) => {
			renderer.render(scene, camera);
			return renderer.domElement.toDataURL('image/webp', 0.7);
		}, { release: scene });
	} catch (error) {
		console.log('session thumbnail failed', error);
		return null;
	}
}

/**
 * R22 round 9: HOW BIG IS THIS ENTRY. Two halves measured differently because they are
 * stored differently — the library's files are real Blobs (idb structured-clones them, so
 * `.size` is the truth; read back through `readPayload`, so a Safari Private Browsing copy is one too) while everything else is JSON, whose size has to be encoded to be
 * known. Reported as one number, because the user is asking about disk and not about our
 * storage layout.
 *
 * An ESTIMATE, and labelled as one in the UI: idb's own overhead is not observable from
 * here. It is measured per payload at load, which is affordable because `loadSessions`
 * already reads every payload in full.
 * @param {any} payload @returns {number}
 */
function payloadBytes(payload) {
	let bytes = 0;
	try {
		const { library, ...rest } = payload ?? {};
		for (const row of library?.items ?? []) bytes += Number(row?.blob?.size) || 0;
		bytes += new TextEncoder().encode(JSON.stringify(rest)).length;
	} catch {}
	return bytes;
}

/** @param {any} payload */
function metaOf(payload) {
	return {
		id: payload.id,
		name: payload.name,
		createdAt: payload.createdAt,
		count: payload.count,
		thumbnail: localThumb(payload.thumbnail),
		// R22 round 9: the PROJECT/SCENE distinction is not a new field to store — a project
		// entry is one that carries a library, which is exactly what `saveSessionWithLibrary`
		// adds. Derived, so every session ever saved answers correctly with no migration.
		hasLibrary: !!payload.library,
		libraryCount: payload.library?.items?.length ?? 0,
		bytes: payloadBytes(payload)
	};
}

export async function loadSessions() {
	try {
		const keys = await idbKeys();
		const list = [];
		for (const key of keys.filter((/** @type {any} */ k) => String(k).startsWith(KEY))) {
			// the list reads a row's name, date and stored size only: the record as stored, not opened
			const payload = await readStored(String(key));
			if (payload) list.push(metaOf(payload));
		}
		list.sort((a, b) => b.createdAt - a.createdAt);
		sessions.set(list);
	} catch {
		sessions.set([]);
	}
}

/** Build a session payload from the current scene
 * @param {string} name
 * @param {{thumbnail?: boolean, refsOnly?: boolean}} [opts] 37 R25: `thumbnail: false` for an in-memory snapshot
 *   nobody will see (the Undo after Clear scene) — the picture is a fresh render */
export function buildSessionPayload(name, opts = {}) {
	const group = get(objectsGroup);
	/** @type {any} */
	const camera = get(globalCamera);
	/** @type {any} */
	const controls = get(orbitControls);
	// sessions store animation BASE poses, not the current swing (88);
	// toJSON + thumbnail read the graph synchronously
	const restore = parkAnimatedAtBase();
	const animatedUuids = animatedImportUuids(group);
	/** @type {any} */
	let graphs;
	// A6.1/A6.2: none of these read the object graph, so they are taken before the
	// serialization block and folded in with a conditional spread below
	const env = environmentSnapshot();
	const gravity = scenePhysicsSnapshot();
	const track = musicSnapshot();
	const cuts = soundEditsSnapshot(); // 102b-sound: null when no sound is trimmed → no field
	const baked = sceneBakeSnapshot(); // 98 P1: null when unbaked → no field
	const embed = embedSnapshot(); // 102b-embed: null when nothing is public → no field
	const clock = transportSnapshot();
	const seqs = sequencesSnapshot(); // 48 S2
	const talk = chatsSnapshot('all'); // 56 C10
	const kept = chatRefsSnapshot(); // 56 C8
	const routing = patchSnapshot();
	const mods = moduleRequirements();
	const views = flowViewsSnapshot((id) => id === SCENE_GRAPH || !!group?.getObjectByProperty?.('uuid', id));
	try {
		return {
			id: crypto.randomUUID(),
			name: name || 'Session ' + new Date().toLocaleString(),
			createdAt: Date.now(),
			// V4: format gates loading (a NEWER int asks before importing);
			// appVersion is display-only provenance
			format: SESSION_FORMAT,
			formatMinor: SESSION_FORMAT_MINOR,			appVersion: APP_VERSION,
			// 36-community (C4): `gameId` / `parentGameId` / `template` — READ ONLY here (a payload is
			// built for autosave and the dirty check too); the deliberate saves mint it first
			...gameFields(),
			count: (group?.children ?? []).filter((/** @type {any} */ child) => !isTransient(child)).length,
			thumbnail: opts.thumbnail === false ? null : renderSceneThumbnail(group),
			// animated imports are saved as their ORIGINAL bytes below instead:
				// toJSON carries no AnimationClip and mangles rigs, so a saved scene
				// used to come back with dead, static models
				// B7: and a TRANSIENT object is not saved at all — it exists only while the
				// simulation runs, so saving mid-run would bake a spawner's crates into the
				// scene file as permanent content
				objects: (group?.children ?? [])
					.filter((/** @type {any} */ child) => !animatedUuids.includes(child.uuid) && !isTransient(child))
					// 30c: a pristine KIT PIECE is written as a stub its pack refills (packRefs.js
					// has the measurement: one wall is 7.9 MB as toJSON)
					.map((/** @type {any} */ child) => (isPristinePackRef(child) ? stubElementOf(child) : objectToJSON(child))),
				animated: animatedImportsSnapshot(group, { refsOnly: opts.refsOnly }),
				// authored movement tracks (the Animation window) were never saved
				animations: animationsSnapshot(),
				// H1: full graph map (+ legacy SCENE fields so old builds can load it)
			graphs: (graphs = stampNodeVersions(serializeGraphs(serializeNode, serializeEdge, {
				pruneMissing: (uuid) => !group?.getObjectByProperty?.('uuid', uuid)
			}))),
			// 2.0-n3c (formatMinor 3): the custom node definitions the graphs' instances run — OMITTED
			// when there are none, so a scene without one is byte-identical
			...usedNodeDefs(graphs),
			// LIB-01: the library modules the graphs' instances pin (sorted, each once); omitted when none
			...usedNodeLibrary(graphs),
			// LIB-01 (c): the session seed the code nodes' random() rolls from: OMITTED when no node holds code,
			// so a scene without code is byte-identical and a reloaded save rolls the same numbers
			...savedSeed(graphs),
			nodes: graphs[SCENE_GRAPH]?.nodes ?? [],
			edges: graphs[SCENE_GRAPH]?.edges ?? [],
			// SH4: toJSON would write our injected material as the object's own, so the
			// scene is saved PARKED (parkAnimatedAtBase, above) and the graphs ride here
			shaderGraphs: shaderGraphsSnapshot({
				pruneMissing: (uuid) => !group?.getObjectByProperty?.('uuid', uuid)
			}),
			annotations: annotationsSnapshot(),
			joints: jointsSnapshot(),
			// L2: the authored post stack rides BESIDE the objects like joints and
			// annotations — it is scene data, not per-object data. Absent (null) when
			// the scene has no look, so an older build reading this file sees no field.
			post: scenePostSnapshot(),
			// A6.1: sky/fog/exposure + extra lights, scene gravity, the shared music
			// track, and which MODULES the flow needs. Each snapshot is NULL when it
			// is the default, and a null one is OMITTED rather than written as
			// `"environment":null` — so a plain scene's session.json is byte-identical
			// to what a pre-A6 build wrote, and absent already means default on the
			// way back in. (`post` predates this and keeps its explicit null.)
			...(env ? { environment: env } : {}),
			...(gravity ? { physics: gravity } : {}),
			...(track ? { music: track } : {}),
			...(cuts ? { soundEdits: cuts } : {}),
			...(baked ? { bake: baked } : {}),
			...(embed ? { embed } : {}),
			...(clock ? { transport: clock } : {}),
			...(routing ? { patch: routing } : {}),
			// A6.2: {id, version} — the handshake's shape, so there is one shape for
			// "which modules" in the whole system.
			...(mods.length ? { modules: mods } : {}),
			// A2: the HUD, on the same reasoning and the same terms — scene data beside the
			// objects, null when nothing is authored so a default scene saves byte-identical
			hud: hudDocsSnapshot({
				pruneMissing: (uuid) => !group?.getObjectByProperty?.('uuid', uuid)
			}),
			// 21-D6: the game shell, null when pristine so a scene with no game is unchanged
			game: gameStateSnapshot(),
			// 48 S2: the Timeline's sequences — OMITTED when there are none, so a scene
			// without one is byte-identical to a 1.38 save (formatMinor says what it may hold)
			...(seqs ? { sequences: seqs } : {}),
			// 56 C10/C8: the conversations and the pictures kept from them — OMITTED when there are
			// none, so a scene without a chat is byte-identical. EVERY outward door (a download, Publish,
			// export as a game, a .tp) drops the chats without "Include when publishing": see
			// exportSessionZip's `chats` option and tpchatCore.payloadForDoor.
			...(talk ? { chats: talk } : {}),
			...(kept ? { chatRefs: kept } : {}),
			// 85 H6: an authored opening view wins over wherever the saver's camera happens to be
			camera:
				get(scenePhysicsState_).startView ??
				(camera ? { position: camera.position.toArray(), target: controls?.target?.toArray() ?? [0, 0, 0] } : null),
			// P5: where the author left off — the selection and any open mesh-edit /
			// sculpt session with its picks. NULL for an ordinary scene, so the field is
			// absent and every existing file stays byte-identical.
			workspace: captureEditResume(),
			// 36 F10: where the author LEFT each graph in the node editor (a pan or zoom by
			// hand). Omitted when nobody moved a view, so a template opens FRAMED and an
			// ordinary scene's file stays byte-identical.
			...(views ? { flowViews: views } : {})
		};
	} finally {
		restore();
	}
}

/**
 * R22 round 11 — A .tpscene OF A SELECTION, not of the world.
 *
 * The user picked the formats themselves: "prefab (.glb), prefab (.tpscene) — tooltip
 * when hovering that it includes animations/object-graph-nodes/shaders/etc". This is what
 * makes that sentence true, and it is a DIFFERENT ACT from buildSessionPayload rather
 * than an option on it. Two reasons to keep them apart: buildSessionPayload is on the
 * hot path that decides "has this scene changed" (sceneSignature, round 11 phase 1) and
 * an `only` flag there is one branch away from a wrong verdict; and what a selection
 * MEANS is different — a subtree, not a world.
 *
 * SO WHAT TRAVELS: the objects, their authored clips, their object flow graphs, their
 * shader graphs, and the joints whose BOTH ends are in the set. What does not: the
 * environment, the look, the gravity, the music, the HUD and the game shell. Those are
 * facts about a world, and a prefab dropped into somebody else's scene has no business
 * changing their sky. The menu's tooltip says both halves out loud.
 *
 * Every snapshot already takes a `pruneMissing` predicate for exactly this shape of
 * question, so the filtering is theirs and not a second copy here.
 * @param {string} name @param {string[]} uuids top-level objects
 * @returns {any} a payload readSessionZip/importObjects understand
 */
export function buildSelectionPayload(name, uuids) {
	const group = get(objectsGroup);
	const roots = (uuids ?? []).filter(Boolean);
	/** every uuid in the selected SUBTREES — a document may be keyed by a child */
	const inSet = new Set();
	for (const uuid of roots) {
		const object = group?.getObjectByProperty('uuid', uuid);
		object?.traverse?.((/** @type {any} */ node) => inSet.add(node.uuid));
	}
	const missing = (/** @type {string} */ id) => !inSet.has(id);
	/** @type {any} */
	let selGraphs; // 2.0-n3c
	const restore = parkAnimatedAtBase();
	const animatedUuids = animatedImportUuids(group);
	try {
		const objects = roots
			.map((uuid) => group?.getObjectByProperty('uuid', uuid))
			.filter((/** @type {any} */ object) => object && !animatedUuids.includes(object.uuid) && !isTransient(object))
			.map((/** @type {any} */ object) => (isPristinePackRef(object) ? stubElementOf(object) : objectToJSON(object)));
		const clips = animationsSnapshot();
		/** @type {any} */
		const animations = {};
		for (const [uuid, set] of Object.entries(clips ?? {})) if (inSet.has(uuid)) animations[uuid] = set;
		return {
			id: crypto.randomUUID(),
			name: name || 'Selection',
			createdAt: Date.now(),
			format: SESSION_FORMAT,
			formatMinor: SESSION_FORMAT_MINOR,			appVersion: APP_VERSION,
			count: objects.length,
			thumbnail: null,
			objects,
			// a rigged import replicates as its ORIGINAL bytes, so it rides the same way here
			animated: animatedImportsSnapshot(group).filter((/** @type {any} */ record) => inSet.has(record.uuid)),
			animations,
			// THE SCENE GRAPH IS NOT PART OF A SELECTION, and `pruneMissing` cannot say so:
			// it asks "is this graph's OBJECT still here", and the scene graph has no object,
			// so it survives every predicate. Measured while building the counterfactual —
			// the payload came out holding `{scene, <the box>}`, which would have travelled
			// the author's whole scene logic inside a prefab.
			graphs: (selGraphs = stampNodeVersions(Object.fromEntries(
				Object.entries(serializeGraphs(serializeNode, serializeEdge, { pruneMissing: missing })).filter(
					([key]) => key !== SCENE_GRAPH
				)
			))),
			// 2.0-n3c: the custom node definitions THESE graphs use (a prefab carries its own nodes)
			...usedNodeDefs(selGraphs),
			...usedNodeLibrary(selGraphs),
			nodes: [],
			edges: [],
			shaderGraphs: shaderGraphsSnapshot({ pruneMissing: missing }),
			annotations: annotationsSnapshot().filter((/** @type {any} */ note) => inSet.has(note.objectUuid)),
			// a joint with one end outside the set would arrive attached to nothing
			joints: jointsSnapshot().filter((/** @type {any} */ joint) => inSet.has(joint.a) && inSet.has(joint.b)),
			post: null,
			hud: null,
			game: null,
			camera: null
		};
	} finally {
		restore();
	}
}

/**
 * 21-F4: a payload with NOTHING in it — what "New scene…" saves as a fresh level asset.
 * The same shape buildSessionPayload writes, minus every capture: an empty level must not
 * inherit whatever scene happens to be open when it is created.
 * @param {string} name
 */
export function emptySessionPayload(name) {
	return {
		id: crypto.randomUUID(),
		name: name || 'New level',
		createdAt: Date.now(),
		format: SESSION_FORMAT,
		formatMinor: SESSION_FORMAT_MINOR,		appVersion: APP_VERSION,
		count: 0,
		thumbnail: null,
		objects: [],
		animated: [],
		animations: {},
		graphs: {},
		nodes: [],
		edges: [],
		shaderGraphs: {},
		annotations: [],
		joints: [],
		post: null,
		hud: null,
		game: null,
		sequences: null,
		camera: null,
		// walker-feet-above-ground: a new scene walks with the default walker (an older file without it keeps the pin)
		physics: { play: { ...NEW_SCENE_PHYSICS.play } }
	};
}

/** Persist a payload as a slot @param {any} payload */
/** @param {any} payload @param {{listOnly?: boolean}} [opts] fix-batch-4 B1: `listOnly` adds this one row
 * to the Sessions list instead of re-reading every saved session (see the backup in applySessionNow) */
async function persistSession(payload, opts = {}) {
	// 37 R15: a SAVED SESSION keeps the conversation (Sessions manager saves, projects and the
	// "Backup before" stashes all come through here). Additive and local: absent when nobody
	// has said anything, never written into a .tpscene/.zip export (exportSessionZip strips it).
	if (!Array.isArray(payload.chat)) {
		const chat = chatHistory();
		if (chat.length) payload.chat = chat;
	}
	if (sessionTooLarge(payload)) {
		showToast(TOO_LARGE_TOAST);
		return null;
	}
	await idbPut(KEY + payload.id, await storablePayload(payload));
	if (opts.listOnly) sessions.update((list) => [metaOf(payload), ...list.filter((m) => m.id !== payload.id)]);
	else await loadSessions();
	return payload;
}

/**
 * R22-R8 (locked answer) — SAVE THE PROJECT, THEN ADOPT THE HOST'S.
 *
 * "Save into session" saves the current project into sessions, CLEARS the Explorer and
 * downloads everything from the peers. The middle step is destructive, so the first one
 * has to be complete: an ordinary session payload is a SCENE snapshot and carries only
 * the assets that scene references, which means clearing the library afterwards would
 * throw away every file the scene does not happen to use.
 *
 * So this payload carries the LIBRARY as well — folders, item records and their bytes,
 * as real Blobs, which idb structured-clones for free. It rides BESIDE the scene the way
 * `animated` original bytes already do (the documented rule: anything the scene
 * serializer cannot round-trip travels beside the snapshot, not inside it).
 *
 * Additive: a session without the key restores exactly as it always did.
 * @param {string} name @returns {Promise<any>}
 */
export async function saveSessionWithLibrary(name) {
	const { explorerFolders, explorerItems, itemBlob } = await import('./explorer');
	const base = buildSessionPayload(name);
	if (!base) return null;
	/** @type {any[]} */
	const items = [];
	for (const item of get(explorerItems)) {
		const blob = await itemBlob(item.id);
		if (!blob) continue; // an index row whose bytes are gone carries nothing
		// R22 round 11 (user): "would be nice to be able to see thumbnails from project
		// files". The picture is already on the library record and was simply not copied
		// across, so a saved project's files had nothing to show. Additive: a project saved
		// before this carries no `thumbnail` key and falls back to its kind icon.
		items.push({
			name: item.name,
			kind: item.kind,
			folderId: item.folderId,
			hash: item.hash,
			blob,
			...(item.thumbnail ? { thumbnail: item.thumbnail } : {})
		});
	}
	/** @type {any} */
	const payload = base;
	payload.library = {
		folders: get(explorerFolders).map((f) => ({ id: f.id, name: f.name, parentId: f.parentId })),
		items
	};
	const saved = await persistSession(payload);
	if (saved) showToast('Session saved: ' + saved.name + ' (with ' + items.length + ' library file' + (items.length === 1 ? '' : 's') + ')');
	return saved;
}

/**
 * Put a saved session's library back. Called from the session RESTORE path; a payload
 * with no `library` key is a pre-R8 session and takes this as a no-op.
 * @param {any} payload @returns {Promise<number>} how many files were restored
 */
export async function restoreSessionLibrary(payload) {
	const lib = payload?.library;
	if (!lib) return 0;
	const { createFolder, addItemFromBytes } = await import('./explorer');
	for (const f of lib.folders ?? []) createFolder(String(f.name ?? 'Folder'), f.parentId ?? null, { id: f.id });
	let n = 0;
	for (const row of lib.items ?? []) {
		try {
			const buffer = await row.blob.arrayBuffer();
			await addItemFromBytes(buffer, row.name, row.folderId ?? null);
			n++;
		} catch {}
	}
	return n;
}

/** Snapshot the current scene into a named session @param {string} name */
/** @param {string} name @param {{listOnly?: boolean}} [opts] */
export async function saveSession(name, opts = {}) {
	const payload = await persistSession(buildSessionPayload(name), opts);
	if (payload) showToast('Session saved: ' + payload.name);
	return payload;
}

/** @param {string} id */
export function getSession(id) {
	return readPayload(KEY + id);
}

/**
 * A payload as it goes into IndexedDB: its library files (`library.items[].blob`) stay Blobs where the store keeps one,
 * and become the `explorer.storedBytes` shape where it refuses one (Safari Private Browsing), which used to fail the
 * whole save. The live payload is not written. @param {any} payload
 */
async function storablePayload(payload) {
	const items = payload?.library?.items;
	if (!Array.isArray(items) || !items.length) return payload;
	const { packRowBlobs } = await import('./explorer');
	const packed = await packRowBlobs(items);
	return packed === items ? payload : { ...payload, library: { ...payload.library, items: packed } };
}

/** A stored payload with its library files as Blobs again, whichever shape they were kept in. @param {string} key */
async function readStored(key) {
	const payload = await idbGet(key);
	const items = payload?.library?.items;
	if (Array.isArray(items) && items.some((r) => r?.blob && !(r.blob instanceof Blob))) {
		const { unpackRowBlobs } = await import('./explorer');
		unpackRowBlobs(items);
	}
	return payload;
}

/** A stored session, opened: a record stored by an older build comes back in the newest shape (2.0, the one door).
 * @param {string} key */
async function readPayload(key) {
	return openPayload(await readStored(key));
}

/** @param {string} id */
export async function deleteSession(id) {
	await idbDelete(KEY + id);
	await loadSessions();
}

/** @param {string} id @param {string} name */
export async function renameSession(id, name) {
	if (!name) return;
	const payload = await idbGet(KEY + id);
	if (!payload) return;
	payload.name = name;
	await idbPut(KEY + id, payload);
	await loadSessions();
}

/**
 * R22 round 13 P3b — SAVE A MOUNTED VOLUME BACK.
 *
 * Replace one saved record’s library block in place. The counterpart of
 * `saveSessionWithLibrary`, and deliberately NOT a variant of it: that one BUILDS a
 * payload from the live stores, while this one takes rows a mounted volume has been
 * editing and touches no live store at all — not the Explorer, not `projectManifest`,
 * not the scene. The record’s own scene snapshot is left exactly as it was saved.
 *
 * It lives here rather than as an idb reach from `mountedVolumes` because the key prefix
 * and the list refresh are this module’s business: a saved entry’s file COUNT is part of
 * its meta, so the card must be re-read or it goes on claiming the old number.
 * @param {string} id @param {{folders: any[], items: any[]}} library
 * @returns {Promise<boolean>} false when the record is gone
 */
export async function writeSessionLibrary(id, library) {
	const payload = await idbGet(KEY + id);
	if (!payload) return false;
	payload.library = { folders: library?.folders ?? [], items: library?.items ?? [] };
	await idbPut(KEY + id, await storablePayload(payload));
	await loadSessions();
	return true;
}

/** JSON string for a .session.json download @param {any} payload */
export function exportSession(payload) {
	return JSON.stringify(payload);
}

/** LIB-01 (c): `{seed}` when some node of `graphs` holds code, or {} @param {Record<string, {nodes: any[]}>} graphs */
function savedSeed(graphs) {
	const seed = seedForSave(graphs);
	return seed ? { seed } : {};
}

/** 2.0-n3c: `{nodeDefs}` holding the custom definitions some node in `graphs` runs (by `data.defId`), or {}
 * @param {Record<string, {nodes: any[]}>} graphs */
function usedNodeDefs(graphs) {
	const defs = customNodeDefsSnapshot(graphs ?? {});
	return defs ? { nodeDefs: defs } : {};
}

// the format numbers live beside the upgrade steps that read them (format/upgrades.js)
export { SESSION_FORMAT, SESSION_FORMAT_MINOR };

/** Parse + shape-validate a session JSON string. @param {string} json */
function parseSessionJson(json) {
	// 102b: a file's repeated meshes come back where they were used before anything reads the objects;
	// 2.0: and an old file comes back in the newest shape (format/open.js)
	return openPayload(json);
}

/** V4: true when the payload's format is loadable; a NEWER format asks first.
 * Older/absent formats (0) load silently — no noise after routine upgrades.
 * @param {any} payload */
async function confirmSessionFormat(payload) {
	const format = Number(payload?.format) || 0;
	if (format <= SESSION_FORMAT) return true;
	return showConfirm({
		title: 'Newer scene format',
		message:
			'This scene was saved by app ' + (payload?.appVersion || 'unknown') + ' (format ' + format +
			'); this app supports format ' + SESSION_FORMAT + '. Some content may not load correctly.',
		confirmLabel: 'Load anyway'
	});
}


/** does the payload name any module at all (the cheap test before the boot-restore wait)
 * @param {any} payload */
function classifyHasNeeds(payload) {
	const { missing, disabled, outdated } = classifyRequirements(payload?.modules);
	return !!(missing.length || disabled.length || outdated.length);
}

/**
 * A6.2: the module-requirement prompt. A scene's `modules` field names what its
 * FLOW needs; this is where a player finds out before the scene lands looking
 * broken.
 *
 * Runs where `confirmSessionFormat` runs — after the format check and BEFORE any
 * restore or asset loop — because a cancelled import must not mutate anything.
 * Returns false only for an explicit Cancel; every other answer proceeds, because
 * this is ADVISORY by design (so is `checkModuleVersions`) and a scene the player
 * wants to look at should never be un-openable.
 *
 * The one sentence it must say out loud is that installing here installs for THIS
 * player: modules do not travel over the wire, so each peer needs their own copy.
 * @param {any} payload @returns {Promise<boolean>} false = cancel the import
 */
async function confirmModuleRequirements(payload) {
	if (!classifyHasNeeds(payload)) return true;
	// fix-play-link: a module this player installed last visit is restored at boot — wait for that
	// restore (bounded) before calling it "Not installed"
	try {
		const { userModulesRestored } = await import('./userModules');
		await Promise.race([userModulesRestored(), new Promise((r) => setTimeout(r, 8000))]);
	} catch {
		/* no idb: nothing was restored, the classification below is the truth */
	}
	let { missing, disabled, outdated } = classifyRequirements(payload?.modules);
	if (!missing.length && !disabled.length && !outdated.length) return true;
	// fix-play-link (Q1): on a PLAYER page the person chose this one game. A module the official
	// modules repo lists installs without asking (it is first-party code, pinned to the release tag);
	// "Load anyway" is remembered per module + version. Only what is left is asked about.
	if (playEntry || onPlayOrigin) {
		let official = new Set();
		try {
			const { loadModuleGallery, galleryModules } = await import('./moduleGallery');
			await loadModuleGallery();
			official = new Set(get(galleryModules).map((/** @type {any} */ m) => m.id));
		} catch {
			/* gallery unreachable: everything is asked about, as before */
		}
		const plan = planPlayerAsk({ fetchable: [...missing, ...outdated], disabled, official });
		if (plan.autoInstall.length) await installRequired(plan.autoInstall);
		if (plan.skipAsk) return true;
		const left = new Set(plan.ask.fetchable.map((e) => e.id));
		missing = missing.filter((e) => left.has(e.id));
		outdated = outdated.filter((e) => left.has(e.id));
		disabled = plan.ask.disabled;
	}
	const name = (/** @type {any} */ entry) => entry.id + (entry.version ? ' v' + entry.version : '');
	const lines = [];
	if (missing.length) lines.push('Not installed: ' + missing.map(name).join(', '));
	if (outdated.length)
		lines.push('Older version installed: ' + outdated.map((/** @type {any} */ e) => e.id + ' v' + e.have + ' (this scene needs v' + e.version + ')').join(', '));
	if (disabled.length) lines.push('Switched off: ' + disabled.map(name).join(', '));
	/** @type {{value: string, label: string, color?: string}[]} */
	const choices = [];
	// one button for both: an update IS an install from the gallery (installUrl replaces the
	// installed copy live), and the suites/players already know `#confirm-dialog-install`
	const fetchable = missing.length + outdated.length;
	if (fetchable)
		choices.push({
			value: 'install',
			label: (missing.length && outdated.length ? 'Install + update' : missing.length ? 'Install' : 'Update') + ' (' + fetchable + ')'
		});
	if (disabled.length) choices.push({ value: 'enable', label: 'Enable (' + disabled.length + ')' });
	choices.push({ value: 'anyway', label: 'Load anyway', color: 'alternative' });
	const answer = await showChoice({
		title: 'This scene uses modules',
		message:
			lines.join('\n') +
			'\n\nEach player needs this module. Installing it here installs it for you only.',
		choices
	});
	if (!answer) return false; // Cancel / Esc / outside-close: nothing has been touched
	if (answer === 'anyway' && (playEntry || onPlayOrigin)) rememberLoadAnyway([...missing, ...outdated, ...disabled]);
	if (answer === 'enable') await enableRequired(disabled);
	if (answer === 'install') await installRequired([...missing, ...outdated]);
	return true;
}

/** Switch requested modules back on (they are already installed) — LIVE, 33 (L2): a module
 * the scene-switch ask unloaded comes back the moment a scene that needs it is opened,
 * through this prompt, with no reload. A user module re-activates from its stored record,
 * a core one re-registers from the app's own list.
 * 37 R25: exported for the Undo after Clear everything, which brings the scene's modules
 * back the same way (`quiet` = no "Enabled …" toast; the Undo says what it did).
 * @param {{id: string}[]} entries @param {{quiet?: boolean}} [opts] */
export async function enableRequired(entries, opts = {}) {
	const ids = entries.map((entry) => entry.id);
	disabledModules.update((list) => list.filter((id) => !ids.includes(id)));
	const late = [];
	try {
		const { userModules, activateUserModule } = await import('./userModules');
		const { initModules, isModuleLoaded } = await import('./moduleSDK');
		const { coreModules } = await import('../modules/index.js');
		for (const id of ids) {
			if (isModuleLoaded(id)) continue;
			const record = get(userModules).find((/** @type {any} */ r) => r.id === id);
			if (record) await activateUserModule(record);
			else {
				const core = coreModules.find((/** @type {any} */ m) => m.id === id);
				if (core) initModules([core]);
			}
			if (!isModuleLoaded(id)) late.push(id);
		}
	} catch {
		late.push(...ids);
	}
	if (opts.quiet && !late.length) return;
	showToast(
		'Enabled ' + ids.join(', ') + (late.length ? '. Reload if a node still shows as missing' : '')
	);
}

/**
 * Install the missing modules from the gallery. Reuses the Browse tab's own
 * machinery (`loadModuleGallery` + `galleryInstallUrl` + `installUrl`), so there
 * is no second install path to keep correct — and a module the gallery does not
 * list is REPORTED rather than silently skipped.
 * @param {{id: string}[]} entries
 */
async function installRequired(entries) {
	const { loadModuleGallery, galleryModules, galleryInstallUrl } = await import('./moduleGallery');
	const { installUrl } = await import('./userModules');
	await loadModuleGallery();
	const listed = get(galleryModules);
	const absent = [];
	let installed = 0;
	for (const entry of entries) {
		const found = listed.find((/** @type {any} */ item) => item.id === entry.id);
		if (!found) {
			absent.push(entry.id);
			continue;
		}
		if (await installUrl(galleryInstallUrl(found))) installed++;
		else absent.push(entry.id);
	}
	if (installed)
		showToast(
			'Installed ' + installed + ' module' + (installed === 1 ? '' : 's') + ' from the gallery' +
				'. Every player needs their own copy'
		);
	if (absent.length)
		showInfoToast(
			'scene-modules-missing',
			'Could not install: ' + absent.join(', ') + '. The scene loads without ' +
				(absent.length === 1 ? 'it' : 'them') + '. Nodes from ' +
				(absent.length === 1 ? 'that module' : 'those modules') + ' will show as missing.',
			[
				{
					label: 'Open Modules',
					// a sticky info toast is only removed by its id, so the action clears
					// its own prompt on the way out (the share-or-stash precedent)
					action: () => {
						dismissToastById('scene-modules-missing');
						modulesOpen.set(true);
					}
				}
			]
		);
}

/** Store an imported payload as a fresh slot. @param {any} payload */
async function finishImport(payload) {
	payload.id = crypto.randomUUID(); // never collide with an existing slot
	payload.name = payload.name || 'Imported session';
	payload.createdAt = Date.now();
	await idbPut(KEY + payload.id, await storablePayload(payload));
	await loadSessions();
	return payload;
}

/** Import a previously exported session file. Resolves NULL when the user cancels
 * a newer-format confirm (callers treat null as a silent no-op, not an error).
 * @param {string} json */
export async function importSession(json) {
	const payload = parseSessionJson(json);
	if (!(await confirmSessionFormat(payload))) return null;
	// A6.2: BEFORE finishImport writes the slot — a cancelled import must not mutate
	if (!(await confirmModuleRequirements(payload))) return null;
	return finishImport(payload);
}

/**
 * R22 round 13 — STORE A PAYLOAD BUILT OUT OF A FILE THIS MODULE CANNOT READ.
 *
 * `importSession` (a .session.json) and `importSessionZip` (a .tpscene) each parse their
 * own format and then do the same three things: confirm the scene format, confirm the
 * modules, write a fresh slot. `projectFile.importProjectAsSession` reads a THIRD format
 * whose shape belongs to that module, and needs exactly that ending. Exporting the ENDING
 * rather than teaching this module about `.tp` keeps the format knowledge where the format
 * is — the same line `exportProjectFromSession` draws from the other side.
 *
 * The confirms are not redundant just because the caller already asked about the PROJECT
 * format: `project.json` and the `session.json` inside its scene bundle carry different
 * version numbers, and a newer SCENE inside a readable project is precisely the case that
 * would otherwise land in silence.
 * @param {any} payload @returns {Promise<any|null>} the saved record, or null when a
 *   confirm was declined (a silent no-op for the caller, never an error)
 */
export async function importSessionPayload(payload) {
	if (!payload || typeof payload !== 'object') return null;
	if (!(await confirmSessionFormat(payload))) return null;
	if (!(await confirmModuleRequirements(payload))) return null;
	return finishImport(payload);
}

// ---- session ZIP: session.json + the scene's binary assets (127) ----

/**
 * 21-I5 — THE HONESTY TOAST, and the ONE half of the bundle that survives its revision.
 *
 * The interim 21-I5 build could WRITE a `versions/` section into a `.tpscene` from an
 * Export Settings checkbox. That option is GONE: `saveTpScene` exports whatever is in
 * the viewport, which cannot always answer "and its history" — an unnamed or
 * never-travelled scene has no manifest entry to look one up in, so the box silently
 * produced nothing. Per-scene DOWNLOADS in the Explorer replaced it, where the scene
 * card makes the name and the history unambiguous.
 *
 * **NOTHING IN THE APP WRITES `versions/` ANY MORE**, and nothing ever read it back
 * (the export-only ruling: a second door into the library is exactly what would let a
 * content-addressed item be created from a fat file whose hash is not its content's).
 * This stays because files produced by that interim build EXIST on people's disks, and
 * a load that ignored their extra section in silence would be the dishonest half of
 * what was just removed.
 * @param {Record<string, Uint8Array>} entries @returns {number} versions in the file
 */
function noteBundledVersions(entries) {
	const n = Object.keys(entries).filter((k) => k.startsWith('versions/')).length;
	if (!n) return 0;
	showToast(
		'This scene file also carries ' + n + ' saved version' + (n === 1 ? '' : 's') +
			' of the scene. ' + (n === 1 ? 'It is' : 'They are') +
			' not loaded. Unzip the file to open ' + (n === 1 ? 'it' : 'one') + '.'
	);
	return n;
}

/**
 * Build a .zip Uint8Array for a session: session.json + assets/<hash>.<ext>
 * (the 108 scene manifest's audio/config/textures) + an assets/index.json map.
 * Portable — re-importing on a fresh machine restores the assets too.
 *
 * A scene's VERSION HISTORY is deliberately not one of the include-options. The interim
 * 21-I5 build had it as a fourth checkbox and it could not work from here: this function
 * is handed "whatever is in the viewport", which is not always a named project scene, so
 * there was frequently no history to look up and the box wrote nothing. Downloading
 * versions is a per-SCENE action in the Explorer now — see `noteBundledVersions` above.
 *
 * 46 P3: `preset: 'quest'` applies the "For Quest / web" preset (sceneOptimize.js) and leaves
 * its numbers on `opts.report`; `onProgress` follows the texture work.
 * @param {any} payload
 * @param {{assets?: boolean, packs?: boolean, flow?: boolean, preset?: 'full' | 'quest', onProgress?: (p: any) => void, report?: any, chats?: 'all' | 'published'}} [opts]
 *   56 C10: `chats: 'all'` = the scene's own save; absent = an outward door (private chats left out)
 */
export async function exportSessionZip(payload, opts = { assets: true, packs: false, flow: true }) {
	const { zipSync, strToU8 } = await import('fflate');
	// 46 P3: the "For Quest / web" preset — resized textures + KTX2 sidecars + LOD groups
	/** @type {Record<string, Uint8Array>} */
	let presetFiles = {};
	if (opts.preset === 'quest') {
		const { optimizeScenePayload } = await import('./sceneOptimize.js');
		const done = await optimizeScenePayload(payload, { onProgress: opts.onProgress });
		payload = done.payload;
		presetFiles = done.files;
		opts.report = done.report;
	}
	const { sceneAssetList } = await import('./sceneAssets');
	const { itemByHash, itemBlob } = await import('./explorer');
	// B3 (.tpscene): the include-checkboxes — flow strips nodes/edges, assets
	// toggles the hash bundle, packs adds the imported-pack section below
	// A6.3 (bug): this stripped the LEGACY nodes/edges fields and left `graphs`
	// untouched, so "don't include the flow" exported every graph document anyway —
	// including per-object ones the legacy fields never carried. `modules` goes with
	// it, because the requirement is DERIVED from the flow: keeping it would prompt
	// for a module the exported file no longer uses.
	if (opts.flow === false) {
		payload = { ...payload, nodes: [], edges: [], graphs: {} };
		delete payload.modules;
	}
	// 37 R15: a saved session's chat stays on this device — a file is for sharing
	if (payload.chat) {
		payload = { ...payload };
		delete payload.chat;
	}
	// 56 C10 (fork F5): the scene's AI chats are PRIVATE at every outward door — a download, Publish,
	// export as a game. Only the scene's OWN saves (its library file, a cloud room save) pass
	// `chats: 'all'`; anything else keeps just the chats switched to "Include when publishing".
	payload = payloadForDoor(payload, opts.chats === 'all' ? 'all' : 'published');
	/**
	 * R22 round 12 — THE LIBRARY HAS TO TRAVEL AS FILES.
	 *
	 * MEASURED BUG, pre-existing since R8: this wrote `JSON.stringify(payload)`, and a
	 * PROJECT payload's `library.items[].blob` is a Blob — which stringifies to `{}`. So a
	 * project entry downloaded as a bundle silently arrived with every file gone, and
	 * nothing anywhere said so. It is the documented rule one layer down: what a serializer
	 * cannot round-trip rides BESIDE it, keyed so the reader can put it back.
	 *
	 * So the blobs become real zip entries under `library/` and session.json carries an
	 * INDEX in their place. A payload with no library is byte-identical to before.
	 */
	/** @type {Record<string, any>} */
	const files = {};
	/** @type {any} */
	let wire = payload;
	if (payload?.library?.items?.length) {
		/** @type {any[]} */
		const libIndex = [];
		let n = 0;
		for (const row of payload.library.items) {
			if (!row?.blob) continue;
			const file = 'library/' + n++ + '-' + String(row.name ?? 'file').replace(/[^\w.-]+/g, '_');
			files[file] = new Uint8Array(await row.blob.arrayBuffer());
			libIndex.push({ name: row.name, kind: row.kind, folderId: row.folderId ?? null, hash: row.hash, file, ...(row.thumbnail ? { thumbnail: row.thumbnail } : {}) });
		}
		wire = { ...payload, library: { folders: payload.library.folders ?? [], items: libIndex } };
	}
	// 102b: equal shapes are written once (sharedGeometry.js); the live payload is not changed
	const { shareGeometries } = await import('./sharedGeometryWrite.js');
	files['session.json'] = strToU8(JSON.stringify(shareGeometries(wire)));
	Object.assign(files, presetFiles);
	/** @type {Array<{hash: string, name: string, kind: string, file: string}>} */
	const index = [];
	const seen = new Set();
	if (opts.assets !== false)
		for (const asset of sceneAssetList()) {
			if (!asset.hash || seen.has(asset.hash)) continue;
			const item = /** @type {any} */ (itemByHash(asset.hash));
			if (!item) continue;
			const blob = await itemBlob(item.id);
			if (!blob) continue;
			seen.add(asset.hash);
			const ext = (item.name?.match(/\.[a-z0-9]+$/i)?.[0] ?? '').toLowerCase();
			const file = 'assets/' + asset.hash + ext;
			files[file] = new Uint8Array(await blob.arrayBuffer());
			index.push({ hash: asset.hash, name: item.name, kind: asset.kind, file });
		}
	files['assets/index.json'] = strToU8(JSON.stringify(index));
	if (opts.packs) {
		// bundle the IMPORTED packs (built-ins are bundled/CDN — nothing to carry):
		// pack metadata + each item's Explorer blob, re-registered on import
		const { installedPacksSnapshot } = await import('./packs');
		const packs = installedPacksSnapshot();
		/** @type {any[]} */
		const packIndex = [];
		for (const pack of packs) {
			for (const it of pack.items ?? []) {
				const blob = it.id ? await itemBlob(it.id) : null;
				if (!blob) continue;
				const file = `packs/${pack.name}/${it.id}`;
				files[file] = new Uint8Array(await blob.arrayBuffer());
				packIndex.push({ pack: pack.name, itemId: it.id, name: it.name, file });
			}
		}
		files['packs/index.json'] = strToU8(JSON.stringify({ packs, items: packIndex }));
	}
	return zipSync(files, { level: 6 });
}

/**
 * R22 round 12: the other half of writing the library out as files. A row whose `file` is
 * missing from the zip keeps its index entry and simply has no bytes — the same "counted,
 * never silently dropped" rule a pruned scene hash follows.
 * @param {any} payload @param {Record<string, any>} entries @returns {Promise<any>}
 */
async function restoreLibraryBlobs(payload, entries) {
	const rows = payload?.library?.items;
	if (!Array.isArray(rows)) return payload;
	let restored = 0;
	for (const row of rows) {
		const bytes = row?.file ? entries[row.file] : null;
		if (!bytes) continue;
		row.blob = new Blob([
			/** @type {BlobPart} */ (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
		]);
		restored++;
	}
	if (restored) console.log('session zip: restored ' + restored + ' library file(s)');
	return payload;
}

/** The zip's bundled assets into the Explorer (hash-deduped) so sound/texture hashes
 * resolve. Shared by importSessionZip and 21-F4's readSessionZip.
 * @param {Record<string, Uint8Array>} entries @param {(bytes: Uint8Array) => string} strFromU8 */
async function restoreZipAssets(entries, strFromU8) {
	let index = [];
	try {
		if (entries['assets/index.json']) index = JSON.parse(strFromU8(entries['assets/index.json']));
	} catch {
		index = [];
	}
	if (!index.length) return;
	const { applyAssetFile } = await import('./assetShare');
	for (const entry of index) {
		const bytes = entries[entry.file];
		if (!bytes) continue;
		// pass the Uint8Array VIEW — applyAssetFile slices byteOffset..length
		// so fflate's shared buffers don't corrupt the content hash
		await applyAssetFile({ hash: entry.hash, name: entry.name, buffer: bytes });
	}
}

/**
 * 21-F4: read a session zip WITHOUT importing it — no slot written, no dialogs. LEVEL
 * TRAVEL runs on every peer at once off a replicated trigger, so a confirm dialog has
 * nobody to answer it and a cancel could not be honoured anyway (the others already
 * left). A NEWER format is REFUSED with a toast instead of asked about; assets are
 * restored (hash-deduped) so the level's textures and sounds resolve.
 * @param {ArrayBuffer} buffer @returns {Promise<any|null>} the payload, or null
 */
export async function readSessionZip(buffer) {
	const { unzipSync, strFromU8 } = await import('fflate');
	const entries = unzipSync(new Uint8Array(buffer));
	const sessionBytes = entries['session.json'];
	if (!sessionBytes) return null;
	const payload = parseSessionJson(strFromU8(sessionBytes));
	const format = Number(payload?.format ?? 0);
	if (!payload || format > SESSION_FORMAT) {
		showToast('This level needs a newer app version (format ' + format + ' > ' + SESSION_FORMAT + ')');
		return null;
	}
	// 69: the engine loads while the assets restore (applySession asks again — a no-op by then)
	preloadSandboxFor(payload);
	await restoreZipAssets(entries, strFromU8);
	// R22 round 12: and the library's own files, which session.json carries only an index of
	await restoreLibraryBlobs(payload, entries);
	// 46 P3: a "For Quest / web" scene carries KTX2 twins for its textures
	(await import('./sceneOptimize.js')).restoreKtx2Sidecars(payload, entries);
	// 21-I5: `versions/` is read by NOTHING — say so rather than ignore it silently
	noteBundledVersions(entries);
	return payload;
}

/**
 * Import a session .zip: restore its bundled assets into the Explorer (Shared,
 * hash-deduped) FIRST so sound/texture hashes resolve, then the session.json.
 * @param {ArrayBuffer} buffer
 */
export async function importSessionZip(buffer) {
	const { unzipSync, strFromU8 } = await import('fflate');
	const entries = unzipSync(new Uint8Array(buffer));
	const sessionBytes = entries['session.json'];
	if (!sessionBytes) throw new Error('zip has no session.json');
	// V4: parse + confirm the format BEFORE the asset/pack restore loops — a
	// cancelled import must not mutate the Explorer library
	const payload = parseSessionJson(strFromU8(sessionBytes));
	if (!(await confirmSessionFormat(payload))) return null;
	// A6.2: and the module prompt sits right beside it, above the asset/pack loops
	// for the same reason — a cancelled import must not touch the Explorer either
	if (!(await confirmModuleRequirements(payload))) return null;
	// 21-I5: after the confirms (a cancelled import must not talk about the file it did
	// not read) and before the restore loops, which never touch `versions/`
	noteBundledVersions(entries);
	preloadSandboxFor(payload); // 69: as in readSessionZip
	await restoreZipAssets(entries, strFromU8);
	// R22 round 12: a bundle written by this build carries its library as real files, so
	// an imported PROJECT entry arrives with its files rather than with `{}` where each
	// Blob used to be (the measured pre-existing loss).
	await restoreLibraryBlobs(payload, entries);
	(await import('./sceneOptimize.js')).restoreKtx2Sidecars(payload, entries);
	// B3: restore bundled packs — re-store each item blob (content-hash deduped;
	// ids can CHANGE, so remap the pack's item ids), then re-register the pack
	if (entries['packs/index.json']) {
		try {
			const packData = JSON.parse(strFromU8(entries['packs/index.json']));
			const { addItemFromBytes } = await import('./explorer');
			const { registerImportedPack } = await import('./packs');
			/** @type {Record<string, string>} old itemId -> restored id */
			const remap = {};
			for (const entry of packData.items ?? []) {
				const bytes = entries[entry.file];
				if (!bytes) continue;
				const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
				const stored = await addItemFromBytes(buf, entry.name || 'item', null);
				remap[entry.itemId] = stored.id;
			}
			for (const pack of packData.packs ?? []) {
				registerImportedPack({
					...pack,
					items: (pack.items ?? []).map((/** @type {any} */ it) => ({ ...it, id: remap[it.id] ?? it.id }))
				});
			}
		} catch (error) {
			console.log('pack restore failed', error);
		}
	}
	// finishImport, NOT importSession — the format was already confirmed above
	// (importSession would double-confirm)
	return finishImport(payload);
}

/**
 * R22 round 11 (user): "for sessions instead of 'import objects' should be 'import files'
 * and within files which are scenes I should be able to import objects from there".
 *
 * THE FILES IN A SAVED ENTRY, which is a two-level thing and always was — it simply had no
 * first level. A PROJECT entry carries `library.items`; a SCENE-only entry carries none,
 * and rather than showing an empty list it shows the one file it IS. So both kinds answer
 * the same question, and drilling into a scene row is what reaches the old object list.
 * @param {any} payload @returns {any[]}
 */
export function sessionFileList(payload) {
	/** the entry's OWN scene, always first — it is the file the entry is about */
	const own = {
		index: -1,
		name: (payload?.name ?? 'Scene') + '.tpscene',
		kind: 'scene',
		own: true,
		thumbnail: localThumb(payload?.thumbnail),
		objects: (payload?.objects ?? []).length
	};
	const files = (payload?.library?.items ?? []).map((/** @type {any} */ row, /** @type {number} */ index) => ({
		index,
		name: row.name,
		kind: row.kind,
		own: false,
		thumbnail: localThumb(row.thumbnail),
		bytes: Number(row.blob?.size) || 0
	}));
	return [own, ...files];
}

/**
 * R22 round 12 (user): "for saved projects when 'import files' clicked I should be able to
 * multiselect files, or import folders (I do not see folder structure now, but should)".
 *
 * THE STRUCTURE WAS ALWAYS SAVED and simply never rendered: `saveSessionWithLibrary`
 * writes `library.folders = [{id, name, parentId}]` and every item row carries its
 * `folderId`. This lays them out as INDENTED ROWS — a folder followed by its own files,
 * depth-first — which is what makes "I do not see folder structure" answerable without a
 * tree widget: a row IS its place.
 *
 * Files at the ROOT come last rather than first, because a project's loose files are the
 * exception and burying its folders under them reads as no structure at all.
 * @param {any} payload
 * @returns {any[]} rows: {key, kind:'folder'|'file', depth, name, path, index?, id?, kindOf?, thumbnail?, bytes?}
 */
export function sessionLibraryTree(payload) {
	const folders = payload?.library?.folders ?? [];
	const items = payload?.library?.items ?? [];
	/** @type {any[]} */
	const rows = [];
	const childrenOf = (/** @type {any} */ parentId) =>
		folders
			.filter((/** @type {any} */ f) => (f.parentId ?? null) === (parentId ?? null))
			.sort((/** @type {any} */ a2, /** @type {any} */ b2) => String(a2.name).localeCompare(String(b2.name)));
	const filesIn = (/** @type {any} */ folderId) =>
		items
			.map((/** @type {any} */ row, /** @type {number} */ index) => ({ row, index }))
			.filter((/** @type {any} */ e) => (e.row.folderId ?? null) === (folderId ?? null))
			.sort((/** @type {any} */ a2, /** @type {any} */ b2) => String(a2.row.name).localeCompare(String(b2.row.name)));
	/** @param {any} folder @param {number} depth @param {string} path */
	const walk = (folder, depth, path) => {
		const here = path + '/' + folder.name;
		rows.push({ key: 'f:' + folder.id, kind: 'folder', depth, name: folder.name, path: here, id: folder.id });
		for (const child of childrenOf(folder.id)) walk(child, depth + 1, here);
		for (const entry of filesIn(folder.id)) rows.push(fileRow(entry, depth + 1, here));
	};
	for (const folder of childrenOf(null)) walk(folder, 0, '');
	for (const entry of filesIn(null)) rows.push(fileRow(entry, 0, ''));
	return rows;
}

/** @param {any} entry @param {number} depth @param {string} path */
function fileRow(entry, depth, path) {
	return {
		key: 'i:' + entry.index,
		kind: 'file',
		depth,
		name: entry.row.name,
		path: path + '/' + entry.row.name,
		index: entry.index,
		kindOf: entry.row.kind,
		thumbnail: localThumb(entry.row.thumbnail),
		bytes: Number(entry.row.blob?.size) || 0
	};
}

/**
 * Bring chosen files out of a saved entry and into the CURRENT library.
 *
 * A DIFFERENT ACT from importing objects into the scene, and the reason it needs saying is
 * that one dialog now offers both: this one writes files and folders into the Explorer,
 * and `importObjects` puts objects in the world.
 *
 * FOLDERS MERGE BY PATH rather than by id. `restoreSessionLibrary` recreates the saved ids
 * because it is putting a whole library BACK; taking two files out of somebody's project
 * is a merge into a library that already exists, so a folder called Textures lands in the
 * Textures you already have instead of a second one wearing a stranger's id.
 * @param {any} payload
 * @param {{items?: number[], folders?: string[]}} selection
 * @returns {Promise<number>} how many files landed
 */
export async function importSessionFiles(payload, selection) {
	const lib = payload?.library;
	if (!lib) return 0;
	const { createFolder, addItemFromBytes, explorerFolders } = await import('./explorer');
	const saved = lib.folders ?? [];
	const rows = lib.items ?? [];
	/** every saved folder id under (and including) the picked ones */
	const subtree = new Set(selection?.folders ?? []);
	let grew = true;
	while (grew) {
		grew = false;
		for (const f of saved)
			if (f.parentId && subtree.has(f.parentId) && !subtree.has(f.id)) {
				subtree.add(f.id);
				grew = true;
			}
	}
	/** @type {Map<string, string|null>} saved folder id -> the LIVE folder it maps onto */
	const mapped = new Map();
	/** @param {string|null|undefined} savedId @returns {string|null} */
	const ensurePath = (savedId) => {
		if (!savedId) return null;
		if (mapped.has(savedId)) return mapped.get(savedId) ?? null;
		const folder = saved.find((/** @type {any} */ f) => f.id === savedId);
		if (!folder) return null;
		const parent = ensurePath(folder.parentId);
		const existing = get(explorerFolders).find(
			(/** @type {any} */ f) => f.name === folder.name && (f.parentId ?? null) === parent
		);
		const live = existing ?? createFolder(String(folder.name ?? 'Folder'), parent);
		mapped.set(savedId, live?.id ?? null);
		return live?.id ?? null;
	};

	const picked = new Set(selection?.items ?? []);
	let n = 0;
	for (let index = 0; index < rows.length; index++) {
		const row = rows[index];
		const inFolder = row.folderId && subtree.has(row.folderId);
		if (!picked.has(index) && !inFolder) continue;
		try {
			const buffer = await row.blob.arrayBuffer();
			await addItemFromBytes(buffer, row.name, ensurePath(row.folderId));
			n++;
		} catch {}
	}
	return n;
}

/**
 * The objects inside ONE file of a saved entry. The entry's own scene is already a payload;
 * a library .tpscene is bytes that have to be read. Anything else has no object list — a
 * texture is not something you import objects FROM, and saying so is better than an empty
 * checklist that looks broken.
 * @param {any} payload @param {any} file a row from sessionFileList
 * @returns {Promise<{payload: any, entries: any[]} | null>}
 */
export async function sessionFilePayload(payload, file) {
	if (file?.own) return { payload, entries: sessionObjectList(payload) };
	const row = payload?.library?.items?.[file?.index];
	if (!row?.blob || row.kind !== 'scene') return null;
	try {
		const inner = await readSessionZip(await row.blob.arrayBuffer());
		return inner ? { payload: inner, entries: sessionObjectList(inner) } : null;
	} catch {
		return null;
	}
}

/** Top-level entries for the selective-import checklist @param {any} payload */
export function sessionObjectList(payload) {
	return (payload.objects ?? []).map((/** @type {any} */ element, /** @type {number} */ index) => ({
		index,
		name: element.object?.name || element.object?.type || 'Object',
		type: element.object?.type ?? 'Object3D'
	}));
}

/** Instantiate chosen session objects into the CURRENT scene (fresh uuids,
 * replicated + undoable — the prefab path). @param {any} payload @param {number[]} indices */
export function importObjects(payload, indices) {
	const group = get(objectsGroup);
	if (!group) return 0;
	/** @type {any} */
	const peer = get(peers);
	/** @type {Map<string, string>} saved uuid -> the fresh one we gave it */
	const uuidMap = new Map();
	let added = 0;
	for (const index of indices) {
		const element = payload.objects?.[index];
		if (!element) continue;
		let object;
		try {
			object = parseCheckedObject(element, 'file', 'import');
		} catch {
			continue;
		}
		stripEditOverlays(object); // a stale wireframe saved by an older build
		// A6.3 (bug): every uuid is REASSIGNED here (a merge must not collide with
		// what is already in the scene), and the payload's per-object documents are
		// keyed by the OLD uuid — so a merge import used to drop this object's flow
		// graph, its shader graph and its clips on the floor, silently. Remember the
		// mapping and carry them across afterwards.
		object.traverse((/** @type {any} */ node) => {
			const fresh = crypto.randomUUID();
			uuidMap.set(node.uuid, fresh);
			node.uuid = fresh;
		});
		// 30c: a kit-piece stub refills its children under the RECORDED uuids — which are
		// the file's, and this import is a merge; let the refill derive fresh ones
		if (object.userData?.packStub && object.userData.packRef) object.userData.packRef.kids = [];
		group.add(object);
		recordObjectPresence('create', object);
		if (peer) peer.send({ type: 'object', element: objectToJSON(object) });
		added++;
	}
	pokeScene();
	carryObjectDocuments(payload, uuidMap);
	showToast('Imported ' + added + ' object' + (added === 1 ? '' : 's') + ' from the session');
	return added;
}

/**
 * A6.3: carry a merge-imported object's PER-OBJECT documents across the uuid
 * reassignment `importObjects` performs — its flow graph, its shader graph and its
 * authored clips. Each rides the copy-from-a-document helper its own module owns,
 * so replication and the never-clobber rule are theirs, not this file's.
 *
 * Only objects we actually imported are remapped: a payload graph keyed by a uuid
 * outside the map belongs to an object the user did not tick.
 * @param {any} payload @param {Map<string, string>} uuidMap
 */
function carryObjectDocuments(payload, uuidMap) {
	if (!uuidMap.size) return;
	for (const [from, to] of uuidMap) {
		const graph = payload.graphs?.[from];
		if (graph) copyGraphFrom(graph, to);
		// 105-slot-shaders: the object key and every slot key (`<uuid>/<slotId>`, the ids ride the materials)
		copyShaderGraphsOf(payload.shaderGraphs, from, to);
		const clips = payload.animations?.[from];
		if (clips) copyAnimationsFrom(clips, to);
	}
}

/**
 * A6.4: after a scene load, say ONCE how many nodes cannot be rendered and why.
 *
 * The flow editor grows a badge for this, but the dock is closed for most players
 * loading a game, so the Notification Center is the channel that always reaches
 * them. Counted from the LIVE graphs (post-restore), never from the payload, so it
 * agrees with what the editor would show.
 * @param {any} payload
 */
function reportUnknownNodes(payload) {
	// remembered first: the unknown-node card names its provider from this
	rememberSceneModules(payload?.modules);
	// 36 (U10): a game saved before its rules moved onto the Main graph says so — and its retired
	// engine nodes (Mini Golf's golfinfo) are not "a module to install", so they leave this count
	const oldGame = reportOldRulesGame(payload);
	// 36 (N1): a group or a note is an editor-only VIEW node, never a missing module's
	const missing = allNodes().filter(
		(/** @type {any} */ node) =>
			node.type &&
			node.type !== 'group' &&
			node.type !== 'note' &&
			!(oldGame && RETIRED_GAME_NODES.has(node.type)) &&
			!findNodeSpec(node.type)
	);
	if (!missing.length) return;
	const kinds = [...new Set(missing.map((/** @type {any} */ node) => node.type))];
	const provider = classifyRequirements(payload?.modules).missing.map((entry) => entry.id);
	showInfoToast(
		'scene-unknown-nodes',
		missing.length + ' node' + (missing.length === 1 ? '' : 's') + ' in this scene need a module' +
			(provider.length ? ' (' + provider.join(', ') + ')' : '') + ': ' + kinds.join(', ') +
			'. They are kept exactly as saved. Install the module and they come back to life.',
		[
			{
				label: 'Open Modules',
				// a sticky info toast is only removed by its id, so the action clears its
				// own prompt on the way out (the share-or-stash precedent)
				action: () => {
					dismissToastById('scene-unknown-nodes');
					modulesOpen.set(true);
				}
			}
		]
	);
}

/**
 * 36 (U10, 36-int-123): ONE sticky notice when the loaded scene is a copy of a core game saved
 * before 1.23 — its marker is there, no rules node calls its engine, so the game would silently
 * never start. Points at the Games tab, where the same game opens with its readable rules.
 * @param {any} payload @returns {boolean} whether the scene is such a copy
 */
function reportOldRulesGame(payload) {
	const game = oldRulesGame(payload);
	if (!game) return false;
	showInfoToast(
		'scene-old-rules-game',
		'This ' + game.name + ' was saved before 1.23. Its rules now live on the Main graph as a node you can read ' +
			'and change, and this older copy has none, so the game will not start. Open ' + game.name +
			' from the Games tab to play or remix the new version.',
		[
			{
				label: 'Open Games',
				action: () => {
					dismissToastById('scene-old-rules-game');
					templatesModalTab.set('games');
					templatesModalOpen.set(true);
				}
			}
		]
	);
	return true;
}

/** Replace the scene with a session (safety-stash first). Replicates through
 * the normal clearscene/object/node messages.
 *
 * 21-F4 opts, every default preserving today's behaviour byte-identically:
 *   backup     false skips the safety-stash session — LEVEL TRAVEL runs this on every
 *              peer at once, and N peers each stashing a backup per hop is noise
 *   replicate  false applies LOCALLY with nothing sent — the deterministic model: a
 *              travel trigger already replicated, so EVERY peer runs this itself, and
 *              a replicating apply would be N peers broadcasting the same scene at
 *              each other (clear storms included)
 *   game       false EXCLUDES payload.game — fork 3: game state CARRIES across scene
 *              travel, so the traveller re-asserts the live state after the load
 *   workspace  false skips the edit-resume — a level hop mid-game must not reopen the
 *              author's mesh-edit session
 *   quiet      true skips the "Session loaded" toast — 33 (L3): a full Clear applies an EMPTY
 *              payload, and "Session loaded: Untitled (0 objects)" is not what happened
 *   backedUp   (141.2) the caller already wrote the "Backup before" stash (requestLoadPayload,
 *              before its module switch); with backup false, the Cancel toast still names it
 * @param {any} payload
 *   job        36 F20: the claim a person's click opened (`claimLoad`) — adopted, or nothing
 *              happens when a newer load superseded it meanwhile
 * @param {{backup?: boolean, replicate?: boolean, game?: boolean, workspace?: boolean, quiet?: boolean, backedUp?: boolean, job?: any}} [opts]
 * @returns {Promise<boolean>} false when a newer load (or Cancel) took over before it finished, or
 *   (141.2) when the "Backup before" stash could not be written, so nothing was replaced
 */
export async function applySession(payload, opts = {}) {
	// 33 L1: ONE load at a time, and it says what it is doing. Starting this one supersedes
	// a load still running (its loop stops at its next slice) — opening scene B while A is
	// still arriving is how a user cancels A, and it must not leave A's objects in B.
	// 36 F20: a person's click CLAIMED its job before downloading/asking (`claimLoad`); the
	// apply adopts that claim — and a claim a newer load has superseded applies NOTHING.
	// 69: a scene that carries code starts the sandbox engine now, so it loads while the objects build
	preloadSandboxFor(payload);
	const name = payload?.name ?? 'scene';
	const total = (payload?.objects ?? []).length;
	/** @type {any} */
	const job = opts.job ?? beginLoad(name, total, { phase: 'preparing' });
	if (opts.job && !adoptLoad(job, { name, total })) return false;
	try {
		await applySessionNow(payload, opts, job);
		// false = superseded or cancelled on the way: what follows a load (the level record,
		// the unsaved marker) must not describe a scene that is not on screen (36 F20)
		return !job.cancelled;
	} catch (error) {
		// a load that FAILED must not leave its bar up (endLoad ignores a superseded job)
		endLoad(job);
		throw error;
	}
}

/** 141.2: why a load stopped before replacing anything (requestLoadPayload's `outcome.stopped`) */
export const BACKUP_NOT_SAVED = 'the backup could not be saved';

/**
 * The "Backup before" stash of the scene a load is about to replace.
 * fix-batch-4 B1: the backup used to re-read EVERY saved session for the list afterwards
 * (loadSessions reads each payload whole: ~8 of the ~10 s an Accept waited under load).
 * It adds its own row instead (the manager re-reads on open anyway), and the bar says so.
 * 141.2: no backup, no replace. A backup that was not written (too large to save) ends the
 * load here: the job is cancelled, the scene on screen stays as it is, and the caller
 * reports false (not applied). A scene with nothing in it (or a half-built one a newer
 * load interrupted, 33 L1) needs no backup.
 * @param {any} payload @param {import('./sceneLoader').LoadJob} job
 * @param {boolean} [quiet] no toast: the caller says it in its own words (the stopped-proposal notice)
 * @returns {Promise<boolean>} true = written or not needed; false = the load stopped
 */
async function backupBeforeLoad(payload, job, quiet = false) {
	const group = get(objectsGroup);
	if (!group?.children.length || job.interrupted) return true;
	const phase = job.phase;
	updateLoad(job, { phase: 'backup' });
	const kept = await saveSession('Backup before "' + payload.name + '"', { listOnly: true });
	updateLoad(job, { phase });
	if (kept) return true;
	job.cancelled = true;
	endLoad(job);
	if (!quiet) showToast('Your scene was kept: its backup could not be saved, so "' + payload.name + '" was not opened.');
	return false;
}

/** @param {any} payload @param {{backup?: boolean, replicate?: boolean, game?: boolean, workspace?: boolean, quiet?: boolean, backedUp?: boolean}} opts
 * @param {import('./sceneLoader').LoadJob} job */
async function applySessionNow(payload, opts, job) {
	const { backup = true, replicate = true, game = true, workspace = true, quiet = false, backedUp = false } = opts;
	// 2.0: every apply sees the newest shape: the steps `openPayload` ran are no-ops here, a payload built in
	// memory (a level, a template) is upgraded now, and the steps kept for an apply (the Main graph links) run.
	// CONV-01: a scene with a node that has a library form waits for the library first, so step U08 can
	// turn it into an instance (the chunk is in the offline cache; if it cannot load the node stays as it is)
	await preloadCodeNodesFor(payload)?.catch(() => {});
	payload = upgradePayload(payload, { apply: true });
	// 31 K3: the file's own name is the game's identity for its per-game settings (a
	// Games-tab load is unnamed afterwards, but its session name is the game's title)
	noteSceneFileName(payload?.name);
	const group = get(objectsGroup);
	// 33 L1: a load that interrupted another one still building finds HALF of that scene on
	// screen — nothing anybody made, so no "Backup before" of it
	const hadContent = !!group?.children.length && !job.interrupted;
	// 141.2: `backedUp` = requestLoadPayload already wrote this load's backup (before its
	// module switch); the Cancel toast below still names it
	if (backup && !backedUp && !(await backupBeforeLoad(payload, job))) return;
	// 36-community (C4): the arriving scene's game identity — AFTER the backup, which saves the
	// scene being LEFT under its own id
	noteLoadedGame(payload);
	// R22-R8: a session saved by "Save into session" carries the whole Explorer library
	// beside the scene, because that gesture EMPTIES the library and the save is the only
	// thing standing between the user and losing it. Restoring it is hash-deduped, so a
	// file already here is not written twice; a payload with no `library` key is every
	// session written before R8 and takes this as a no-op.
	if (payload?.library) {
		const restored = await restoreSessionLibrary(payload);
		if (restored) showToast('Restored ' + restored + ' library file' + (restored === 1 ? '' : 's'));
	}
	// 30c: a scene REPLACE ends the run. The physics world holds bodies for the objects
	// about to be wiped and none for the ones arriving, and sim-on-play skips a start while
	// `simulating` is still true — so after playing one level, the next one loaded was
	// walked THROUGH (measured: the walker crossed the tavern's walls and stairs as if they
	// were not there). Stopped the quiet way a yielded run stops (no settling moves, no
	// undo entry for a layout that is being thrown away); the next Play builds a new world.
	try {
		const physics = await import('./physics');
		if (get(physics.simulating)) physics.stopSimulation({ yielded: true });
	} catch {
		/* physics failing to load must never block a scene load */
	}
	// a load superseded while the backup or the library restore awaited stops here
	if (!isLive(job)) return;
	if (replicate) sceneCommand('/clear all'); // replicated clear (objects + module content)
	else clearSceneLocal();
	scenesCleared(job); // 36 F20: a superseded load's half scene went with the clear
	updateLoad(job, { phase: 'objects' });
	// 36 L2: the START VIEW, now — it is in the payload before any object exists. Applied at
	// the end (as it was) it landed seconds into a heavy scene and overrode the user's moves.
	beginStartView(job, payload.camera, { hold: sceneHoldsCamera(payload.physics) });
	// 33 L1: the SKY AND LIGHTS first. The scene's own environment decides how many lights a
	// material is compiled for, and kit pieces warm their programs as their pack files land —
	// during this loop. Restored after the objects (as it was), every piece compiled for the
	// previous scene's lights and linked again on its first frame. It also shows the right sky
	// at once instead of the old one under the arriving level. (A6.1: absent = the default.)
	environmentRestore(payload.environment, replicate);
	// The new fog/lights RE-KEY every program already in the scene (helpers, grid, sky), and the
	// first frame after it linked them all at once: hold the viewport and link them a slice at a
	// time first. Then the LOOK (post stack): its pass shaders are compiled off-frame through
	// the composer seam Outline registers, and whatever that misses gets two frames of a
	// near-empty scene to itself. Then hold again for the build. (Measured on a CPU x6 phone: env and post
	// links together on one frame were the last tasks over 200 ms.)
	holdFrames();
	await within(warmPrograms(get(globalScene)), WARM_WAIT_MS);
	if (!isLive(job)) {
		releaseFrames();
		return;
	}
	scenePostRestore(payload.post, replicate);
	sceneBakeRestore(payload.bake, replicate); // 98 P1: absent = no bake (an old scene stays unbaked)
	// the composer's own pass shaders, off-frame too (Outline registers the warm-up)
	await within(warmComposer(), WARM_WAIT_MS);
	releaseFrames();
	await nextFrames(2);
	if (!isLive(job)) return;
	// ...then the viewport holds its last frame while the objects are built and warmed;
	// released below (bounded either way)
	holdFrames();
	/** @type {any} */
	const peer = get(peers);
	// 33 L1: Cancel (the load bar) takes back what this load had added — clearing for the
	// room as the load itself replicated. A load SUPERSEDED by another one is not cleared
	// here: the newer load's own clear does that.
	onCancel(() => {
		if (replicate) sceneCommand('/clear all');
		else clearSceneLocal();
		showToast(
			'Stopped loading "' + (payload?.name ?? 'scene') + '"' +
				((backup || backedUp) && hadContent ? '. Your previous scene is in Sessions as "Backup before ' + payload.name + '"' : '')
		);
	});
	/** @type {Promise<any>[]} kit pieces still refilling from their pack */
	const refills = [];
	const poke = throttledPoke(pokeScene);
	beginSceneBatch();
	try {
		// 33 L1: TIME-SLICED. This loop used to build every object in one task — a castle of
		// 180 pieces parsed, attached and broadcast before the window could paint again.
		// `slice` yields whenever the ~10 ms budget is spent, and stops at a clean point
		// between two objects when the load was cancelled or superseded.
		for (const element of payload.objects ?? []) {
			await slice(job);
			let object;
			try {
				object = parseCheckedObject(element, 'file', 'scene');
			} catch {
				progress(job);
				continue;
			}
			// A scene saved while a mesh-edit session was open carries the edit
			// wireframe as a real child object — it comes back as a permanent,
			// un-updatable wireframe nobody can switch off, and it accumulates on
			// every save/load round trip (the reported "wireframe glitch"). Drop it
			// on the way in; the peers do the same in `createObject`.
			stripEditOverlays(object);
			group.add(object); // keep original uuids — every peer converges on them
			// 80a migration: a file saved with drafts in it loads them as private drafts — marked
			// here, before anything is sent, and the draft itself is not sent at all
			// a load that replicates nothing (a travel node) is everyone's scene: it brings no drafts
			if (!replicate) clearInboundDraftFlags(object);
			const draft = replicate ? adoptLoadedDrafts(object) : false;
			if (replicate && peer && !draft) peer.send({ type: 'object', element });
			// a kit piece is not loaded until its pack refilled it: counted when it lands,
			// and asked for NOW rather than on the scan's next debounce
			if (object.userData?.packStub) refills.push(fillPackRef(object).finally(() => progress(job)));
			else progress(job);
			poke();
		}
	} catch (error) {
		if (error instanceof LoadCancelled) {
			releaseFrames();
			return;
		}
		throw error;
	} finally {
		endSceneBatch();
	}
	pokeScene();
	// 46 P3: the KTX2 twins a "For Quest / web" .tpscene carries beside its pictures
	if (payload.__ktx2) (await import('./ktx2Twins.js')).attachTwinsByTextureUuid(group, payload.__ktx2);
	// the objects this load built (kit pieces warm themselves as their packs land) — then draw
	await within(warmPrograms(group), WARM_WAIT_MS);
	releaseFrames();
	// 36 F20: superseded while the programs warmed — nothing below may touch the newer scene
	if (!isLive(job)) return;
	// animated imports come back from their original bytes (mixers rebuilt, peers
	// reparse the same file) and authored tracks from the payload. Each one awaits a
	// download and a parse: `live` stops the restore the moment a newer load takes over,
	// so no rig of this scene lands in the next one (36 F20)
	await animatedImportsRestore(payload.animated ?? [], replicate, () => isLive(job));
	// superseded while the rigs parsed: the newer load owns the scene now
	if (!isLive(job)) return;
	// replicate: a loaded scene's movements reach the peers already in the room,
	// the way each restored joint is re-broadcast below
	animationsRestore(payload.animations ?? {}, replicate);
	// H1: new format restores EVERY graph document; legacy payloads carry the
	// scene graph only. One 'nodes' snapshot replicates the whole map.
	const loadedGraphs =
		payload.graphs && typeof payload.graphs === 'object'
			? payload.graphs
			: payload.nodes?.length || payload.edges?.length
				? { [SCENE_GRAPH]: { nodes: payload.nodes ?? [], edges: payload.edges ?? [] } }
				: null;
	// 36 (G1): an old scene's Main graph has gained links to the logic it hides (its modules' code,
	// its object graphs) by now: step U02 of the upgrade registry ran at the top of this apply, so the
	// one 'nodes' snapshot below carries them to the room.
	const graphsPayload = loadedGraphs;
	// 2.0-n3c (formatMinor 3): the definitions BEFORE their instances, so no instance renders unknown
	customNodeDefsRestore(payload.nodeDefs, replicate);
	// LIB-01: the scene's library map BEFORE its instances (the save is the authority; additive,
	// so an import into a live scene keeps what the scene already pins), and the parser half with it
	mergeNodeLibrary(payload.nodeLibrary, { theirsWins: true });
	await preloadCodeNodesFor(graphsPayload ? { graphs: graphsPayload } : null)?.catch(() => {});
	restoreSessionSeed(payload, replicate); // LIB-01 (c): before the graphs, so the first code node rolls from it
	if (graphsPayload) {
		restoreGraphs(graphsPayload, { views: payload.flowViews });
		if (replicate && peer) {
			// 2.0-n3c: send the nodes as restoreGraphs made them (data.type filled, withDataType), not as the file
			// held them, or a file node lacking data.type hashes differently here and on every peer that merged it
			const sent = Object.fromEntries(
				Object.entries(graphsPayload).map(([id, g]) => [id, { ...g, nodes: (g?.nodes ?? []).map(withDataType) }])
			);
			peer.send({
				type: 'nodes',
				graphs: sent,
				nodes: sent[SCENE_GRAPH]?.nodes ?? [],
				edges: sent[SCENE_GRAPH]?.edges ?? [],
				re: 0 // ggp-reply-mark: a scene load is nobody's reply
			});
		}
	}
	// a scene LOAD replaces the world, so replace the documents too
	shaderGraphsRestore(payload.shaderGraphs ?? {}, replicate);
	annotationsRestore(payload.annotations ?? []);
	// 37 R15: a saved session brings its conversation back (merged by id, LOCAL — the room's
	// own history is each peer's; nothing here counts as unread)
	if (Array.isArray(payload.chat)) mergeChatHistory(payload.chat);
	// P-B: joints restore locally + replicate each def (receivers only apply)
	jointsRestore(payload.joints ?? []);
	// the look replicates on restore too, so loading a scene into a live room
	// brings its art direction along (the jointsRestore precedent below)
	// (the look — post stack — was restored before the objects, with the environment)
	// A6.1: and so do the sky, the gravity and the music — a game template that
	// loaded into the room's own sky and gravity was the reason this phase exists.
	// Each is a no-op when the field is absent (= the scene wants the defaults).
	// (the environment was restored before the objects — see the build loop)
	scenePhysicsRestore(payload.physics, replicate);
	embedRestore(payload.embed); // 102b-embed: absent = nothing public (no listener in an embed)
	musicRestore(payload.music, replicate);
	soundEditsRestore(payload.soundEdits, replicate); // 102b-sound: absent = no sound is trimmed
	// 23-A2: and the transport — absent means the default (stopped, 120), and a saved
	// PLAYING transport restarts from beat 0 now so every peer shares the phase
	transportRestore(payload.transport, replicate);
	// 23-A4: the cables — absent means none; the objects they name are the ones
	// this same load just re-created, with their saved uuids
	patchRestore(payload.patch, replicate);
	// and the HUD with it: loading a game scene into a live room must bring its overlay
	hudDocsRestore(payload.hud ?? null, true, replicate);
	// 48 S2: and its sequences — absent (every pre-1.39 scene) means none
	sequencesRestore(payload.sequences ?? null, true, replicate);
	// 56 C10/C8: and its chats — absent (every pre-56 scene) means none
	chatsRestore(payload.chats ?? null, payload.chatRefs ?? null, true, replicate);
	// and the game with it: loading a game scene into a live room must bring its state.
	// 21-F4 fork 3: LEVEL TRAVEL passes game:false — state/round/vars CARRY across the
	// hop (campaign semantics), so the traveller re-asserts the live state after this.
	if (game) gameStateRestore(payload.game ?? null, replicate);
	if (replicate && peer) for (const joint of payload.joints ?? []) peer.send({ type: 'jointcreate', joint });
	// 36 L2: the view went on at the start; put it back only if nobody moved the camera since
	settleStartView(job);
	// P5: last, once the objects exist and the camera is parked — a selection applied
	// before the tree is populated selects nothing, and a session entry needs its object
	if (workspace && payload.workspace) applyEditResume(payload.workspace);
	// A6.4: ONE Notification Center entry naming the unrenderable nodes, because the
	// flow editor's badge is invisible when the dock is closed — which it is for most
	// players loading a game. Runs after restoreGraphs, so the count is the real one.
	reportUnknownNodes(payload);
	// 33 (L4): the scene has arrived — modules the last one used and this one does not are
	// LEFT BEHIND now (their menus, music and spawn stop counting; sceneScope)
	sceneArrived(payload);
	// 33 L1: the bar stays up while kit pieces are still arriving from their pack — still
	// cancellable: a scene whose models crawl in over a slow link is exactly the one a user
	// abandons, and Cancel takes the whole load back either way
	// The "loaded" toast waits for the models too: it would otherwise slide in while pieces are
	// still arriving — saying "loaded" early, and its `fly` entrance forces a whole-document
	// layout in the middle of the load (measured inside its longest task). A load that was
	// cancelled or superseded meanwhile says nothing.
	const loaded = () => {
		if (!isLive(job)) return;
		endLoad(job);
		if (!quiet) showToast('Session loaded: ' + payload.name + ' (' + (payload.count ?? 0) + ' objects)');
		// 36-fb-water F14: a simulation scene starts running — on the peer that loaded it
		if (replicate) void startSimOnLoad(payload.physics);
	};
	if (refills.length) {
		updateLoad(job, { phase: 'models' });
		void Promise.allSettled(refills).then(loaded);
	} else loaded();
}

// ---- proposal flow (50.3) --------------------------------------------------

/** @type {{payload: any, opts?: any, pid: string, accepts: Set<string>, needed: string[], beforeApply?: () => void, afterApply?: () => void} | null} */
let pendingProposal = null;

/** Load a session — solo applies immediately, with peers it becomes a proposal
 * every connected peer must accept.
 * @param {string} id
 * @param {{job?: any}} [opts] 36 F20: a claim the caller already opened
 * @returns {Promise<boolean>} true when the load APPLIED NOW (solo path); false when
 *   it became a proposal (or the session was missing) — 21-G8's "opened as the
 *   current scene, unsaved" marker only makes sense for a load that actually happened */
export async function requestLoadSession(id, opts = {}) {
	// 36 F20: the click owns its load from here (the idb read is an await like any other)
	const job = opts.job ?? claimLoad(get(sessions).find((entry) => entry.id === id)?.name ?? 'scene');
	const payload = await getSession(id);
	if (!payload) {
		endLoad(job);
		return false;
	}
	return requestLoadPayload(payload, { job });
}

/**
 * R22 round 14 — the same request, for a caller that already HOLDS the payload and has no
 * saved slot to read it out of. A scene inside a MOUNTED project is exactly that: its
 * bytes live in another project's saved record, so `readSessionZip` hands the payload
 * straight over and there is no id `getSession` could resolve.
 *
 * The split is a split and nothing more — `requestLoadSession` is now this function with
 * an idb read in front of it, so the solo apply, the room-scoped proposal and the
 * did-it-apply verdict are ONE copy shared by every route into a scene replace. Minting a
 * session slot just to reach this code would have been the alternative, and it would put
 * a saved entry the user never asked for in the Sessions manager on every open.
 * @param {any} payload
 * @returns {Promise<boolean>} true when the load APPLIED NOW, false when it became a
 *   proposal (or there was nothing to load)
 */

/** Objects in a SERIALIZED payload, counting nested children — the same unit the
 * budget is stated in (`objectsGroup` tree nodes), not the top-level array length.
 * @param {any} payload */
export function countPayloadObjects(payload) {
	let n = 0;
	/** @param {any} node */
	const walk = (node) => {
		if (!node) return;
		n++;
		// 30c: a kit-piece stub stands for the nodes it refills to
		n += stubNodeCount(node);
		for (const kid of node.children ?? []) walk(kid);
	};
	for (const element of payload?.objects ?? []) {
		// a serialized element is `{object: {...}, geometries, materials}` (toJSON) or the
		// bare node; both shapes appear in saved payloads
		walk(element?.object ?? element);
	}
	return n;
}

/**
 * Ask when a file would take this device past its object budget. True = go ahead.
 * @param {any} payload
 */
async function confirmSceneSize(payload) {
	try {
		const [{ ingestVerdict, profileFor }, { showChoice }] = await Promise.all([
			import('./sceneBudget'),
			import('./confirmDialog')
		]);
		const group = get(objectsGroup);
		// the file REPLACES the scene, so the comparison is the file against the budget
		// and not the file plus what is already here
		const verdict = ingestVerdict(0, countPayloadObjects(payload), profileFor(get(globalRenderer)));
		if (!verdict.gate) return true;
		const answer = await showChoice({
			title: 'This scene is large',
			message:
				'"' + (payload?.name ?? 'This scene') + '" has ' + verdict.incoming +
				' objects, above the ' + verdict.limit +
				' recommended for this device. It may be slow, and on a phone or headset the tab can be closed by the browser.',
			choices: [{ value: 'open', label: 'Open anyway' }],
			cancelLabel: 'Cancel'
		});
		return answer === 'open';
	} catch {
		// the ask is a courtesy; never let it stop a load it could not evaluate
		return true;
	}
}

/** @param {any} payload @returns {Promise<boolean>} see the block comment above
 * @param {{backup?: boolean, quiet?: boolean, job?: any, afterApply?: () => void, outcome?: {stopped?: string, proposed?: boolean}}} [opts] applySession's, carried through a proposal too
 * (36 B14: a checkpoint restore cuts its own backup into the timeline, so it asks for none here).
 * 36 F20: `job` = the claim the click opened (absent = claimed here); every await below is
 * followed by `isLive(job)` — a click that a newer load superseded never applies.
 * 64-2d: `afterApply` runs once the payload REALLY applied here — at once when alone, after
 * every peer accepted when it went out as a proposal (the return value is false then).
 * 141.2: `outcome` (filled in) tells the false returns apart: `stopped` = the reason the load
 * stopped before changing anything (BACKUP_NOT_SAVED), `proposed` = it went out to the room */
export async function requestLoadPayload(payload, opts = {}) {
	if (!payload) {
		if (opts.job) endLoad(opts.job);
		return false;
	}
	const job = opts.job ?? claimLoad(payload.name ?? 'scene');
	const { job: _claim, afterApply, outcome, ...applyOpts } = opts;
	/** @param {boolean} go */
	const stillGo = (go) => {
		if (go && isLive(job)) return true;
		endLoad(job); // declined (or superseded: endLoad ignores a job that is not current)
		return false;
	};
	// 26-C (roadmap 26 Stage 2, last bullet): SAY HOW BIG IT IS BEFORE REPLACING THE
	// SCENE. This is the file half of the ingest gate, and it sits HERE rather than in
	// `applySession` on purpose: travel, a peer's proposal, an autosave restore and the
	// rejoin path all go through applySession, and a replicated hop must never stop at a
	// dialog nobody is standing at (the travel-node rule). This function is the one
	// entry point a PERSON reaches by opening a file or pressing Load.
	//
	// TWO ways out, not the wire's three. "Load the first N objects of this file" makes
	// a scene nobody saved, which the user would then re-save over their own file
	// silently truncated — a stream is divisible, a document is not.
	if (!stillGo(await confirmSceneSize(payload))) return false;
	// 33 (L2): the modules the scene being LEFT brings along and this one does not need —
	// keep or unload (Settings ▸ Scene decides when the person told us to remember). The
	// unload itself waits for the load to really apply: a proposal may be declined.
	const moduleSwitch = await prepareSceneSwitch(payload);
	if (!stillGo(!!moduleSwitch) || !moduleSwitch) return false;
	/** @type {any} */
	const peer = get(peers);
	let connected = Object.keys(peer?.connections ?? {});
	// A2: a session proposal REPLACES the current scene, so it is room-scoped on the
	// wire - a peer standing in another scene never receives it and can therefore never
	// accept it. Counting them among the `needed` would hang the proposer forever on
	// answers the gate ate, and the load would simply never apply. Count our room only.
	//
	// DYNAMIC import: peerScenes imports levels which imports THIS module, so a static
	// edge would close the cycle. Only-on-evidence as everywhere else - an unnamed scene
	// asks everybody, which is exactly today's behaviour.
	try {
		const { peersInScene, myScene } = await import('./peerScenes');
		const scene = myScene()?.scene ?? '';
		if (scene) {
			const here = new Set(peersInScene(scene));
			connected = connected.filter((id) => here.has(id));
		}
	} catch {}
	if (!stillGo(true)) return false;
	if (!connected.length) {
		// 141.2: the backup is written (or found impossible) BEFORE the module switch, so a
		// load it stops changes nothing at all — not the scene, not the loaded modules
		if ((applyOpts.backup ?? true) && !(await backupBeforeLoad(payload, job))) {
			if (outcome) outcome.stopped = BACKUP_NOT_SAVED;
			return false;
		}
		if (!stillGo(true)) return false;
		moduleSwitch.run();
		const applied = await applySession(payload, { ...applyOpts, backup: false, backedUp: applyOpts.backup ?? true, job });
		if (applied) afterApply?.();
		return applied;
	}
	// a proposal applies later, through its own load (acceptance runs applySession)
	endLoad(job);
	// 141.186 row 1: `pid` (additive) names this proposal; the answers and a stop echo it
	const pid = newPid();
	pendingProposal = { payload, opts: applyOpts, pid, accepts: new Set(), needed: connected, beforeApply: moduleSwitch.run, afterApply };
	peer.send({
		type: 'sessionproposal',
		name: payload.name,
		objects: payload.count ?? 0,
		pid,
		from: peer.peer.id
	});
	showToast('Asked ' + connected.length + ' peer' + (connected.length === 1 ? '' : 's') + ' to load "' + payload.name + '"…');
	if (outcome) outcome.proposed = true;
	return false;
}

/** Receiver side: Accept/Decline toast.
 * 141.186: Accept writes THIS device's own "Backup before" first and answers only once it is
 * written, so it is in place before the proposer's load can arrive; a backup that cannot be
 * written answers Decline (no backup, no replace). The lasting card names the backup and can
 * restore it (proposalAccept.js). The name is a peer's text: cleaned (row 2) before it is shown or
 * used as the backup's name. @param {any} data @param {string} [link] the peer it came from (the connection)
 */
export function applySessionProposal(data, link = data?.from) {
	/** @type {any} */
	const peer = get(peers);
	if (!peer) return;
	const pid = typeof data.pid === 'string' ? data.pid : undefined;
	const answer = (/** @type {boolean} */ accept) =>
		peer.send({ type: 'sessionanswer', accept, pid, from: peer.peer.id, to: data.from });
	const name = cleanName(data.name);
	const accept = () =>
		void acceptProposal({
			from: link,
			pid,
			name,
			// an empty scene needs no backup (undefined); null = it could not be written
			save: async () => (get(objectsGroup)?.children.length ? saveSession(backupName(name), { listOnly: true }) : undefined),
			answer,
			restore: (id) => requestLoadSession(id)
		});
	// #768-3: a sticky card per proposal (proposalAccept.askProposal), never a 15 s toast: it waits for the person
	askProposal({
		link,
		pid,
		name,
		text: nameOf(data.from) + ' wants to load session "' + name + '" (' + (Number(data.objects) || 0) + ' objects). This replaces the current scene.',
		accept,
		decline: () => answer(false)
	});
}

// ---- share-or-stash on connect (50.4) --------------------------------------
// The first time another peer requests our state while we own local objects,
// the objects/nodes replies DEFER behind a choice: share them into the joint
// space (old behavior) or stash them to a session and join clean. Asked once
// per app session; the prompt is STICKY with NO ✕ and waits for an explicit
// Share/Stash click (15-P2 — it used to auto-share after 14s, which could
// silently publish a scene the user meant to stash; a dismiss-that-shares
// would be the same trap smaller).

/**
 * A3: THE VERDICT IS PER ROOM, not per app session.
 *
 * `shareChoiceMade` was one boolean for the whole run, which was right while there was
 * one world to join: answer once, and every later joiner flows into the space you already
 * agreed to share. With scenes it is wrong in both directions - deciding to share into
 * Arena said nothing about Beta, and deciding to STAY OUT of Arena has to survive every
 * later request from Arena or the question comes back on the next `getnodes`.
 *
 * Keyed by the ASKER'S scene name, and `''` IS a key: it is the session's unnamed world,
 * which is where the old boolean's semantics live on unchanged - answer once there, and
 * later unnamed joiners auto-flow.
 *
 * A `stayed` verdict is IGNORED once we are standing in that room ourselves: it recorded
 * "not from over there", and travelling in is the user saying otherwise.
 * @type {Map<string, 'shared'|'stashed'|'stayed'>}
 */
const shareVerdicts = new Map();

/**
 * R22 ROUND 36 (rooms) — THE SESSION'S UNNAMED WORLD, AS A KEY.
 *
 * It MUST equal `peerScenes.UNNAMED_ROOM_TOKEN`, and it is declared here rather than
 * imported for the reason the `getobjects` call site already states: peerScenes -> levels
 * -> sessions closes the cycle, so this module may not import that one. Exported so the
 * truth-table suite can assert the two agree — a copied constant that nothing compares is
 * a copied constant that drifts.
 *
 * The leading space is what keeps it out of the namespace of anything a person can type
 * into the save dialog (`saveSceneAsLevel` trims), so it is safe as a Map key beside real
 * scene names. It must never be rendered: every row that speaks reads `hereLabel`/
 * `roomLabel` instead.
 */
export const UNNAMED_ROOM_TOKEN = ' unnamed';
/** @type {{senders: {objects: Set<string>, nodes: Set<string>}, payload: any, uuids: string[], room: string, theirHash: string, done: boolean} | null} */
let gate = null;

// sendObjects' second param only matters for the null-peerId group path —
// the handshake reply has always called it with the sender alone
const sendObjectsTo = /** @type {any} */ (sendObjects);

/**
 * R22 round 33 — THE SINGLETONS A GATED REPLY OWES, and the seam that can send them.
 *
 * `environment` / `music` / `scenephysics` / `scenepost` / `game` are PUSH-only: the
 * handshake states them once and — apart from scenepost — there is no `get*` request for
 * any of them. Round 32 made the share-or-stash ask hold BOTH directions, which means
 * those pushes are DROPPED while a question is open, and `resolveGate`'s refetch cannot
 * ask for what has no request: the peer who answers sits in the stock studio sky while
 * the room has a sunset, until its author happens to touch a slider. Round 33's connect
 * decision makes that worse rather than better, because dismissing your own world is
 * exactly the case where the room's look is the only look there is.
 *
 * An objects reply is "here is my world", and the sky is part of the world — so the reply
 * re-states them. Latest-wins stamps make it idempotent, so an ordinary (ungated) reply
 * only repeats what the handshake already said a moment earlier.
 *
 * A REGISTRATION SEAM rather than an import, the `registerToneMappingOwner` shape: this
 * module sits in the history family and must not reach environment/scenePost/gameSync,
 * while peerHandler already holds all five and is the module that pushes them.
 * @type {((peerId: string) => void) | null}
 */
let worldStatePush = null;

/** @param {(peerId: string) => void} fn */
export function registerWorldStatePush(fn) {
	worldStatePush = fn;
}

/**
 * @param {'objects'|'nodes'} kind @param {string} sender
 * @param {{override?: boolean}} [opts] forwarded to `sendObjects` — see the ARRIVING row
 *   below for the one caller that sets it. The NODES half needs no flag: a nodes reply
 *   lands in `applyNodesSnapshot`, whose `mergeGraphSnapshot` already updates a node it
 *   already holds in place, so graphs converge without one.
 */
function replyTo(kind, sender, opts = {}) {
	if (kind === 'objects') {
		// the scene singletons ride the objects half only — a nodes reply is the flow
		// document and says nothing about the world's look (see registerWorldStatePush)
		try {
			worldStatePush?.(sender);
		} catch {
			/* a look that failed to send must never cost the objects */
		}
		sendObjectsTo(sender, undefined, opts);
	} else replyNodes(sender);
}

/** How many objects we own — rides on the handshake getobjects request so the
 * other side only asks share-or-stash when BOTH scenes are non-empty. */
export function localSceneCount() {
	return get(objectsGroup)?.children.length ?? 0;
}

/**
 * R22 round 32 — IS OUR SHARE-OR-STASH ASK HOLDING THIS PEER?
 *
 * The gate was one-directional for its whole life: it queued what we would SEND and said
 * nothing about what we RECEIVE. So a peer who answered Share first — or who carried a
 * latched `shareVerdicts` entry from an earlier count-0 reply — poured its scene into ours
 * while our own question was still on screen, which is the merge happening BEFORE the
 * person was asked to consent to it. Reported as: open an invite link, edit while waiting
 * for approval, and the host's untitled world lands on top of your work mid-question.
 *
 * peerHandler DROPS `ROOM_SCOPED` content from a peer this returns true for — the same
 * treatment `canApplyByRoom` gives a peer standing elsewhere — and `resolveGate` re-asks
 * for full state, so answering loses nothing and Stay means it never lands.
 *
 * Cheap on purpose: it runs on every inbound message and the common case has no gate.
 * @param {string} peerId @returns {boolean}
 */
export function gateHolds(peerId) {
	if (!gate) return false;
	if (gate.done) return false;
	return gate.senders.objects.has(peerId) || gate.senders.nodes.has(peerId);
}

/**
 * R22 round 33 — PEERS WHOSE HANDSHAKE CONTENT HALF WE WITHHELD.
 *
 * When the connect decision is going to be put, our own handshake sends its mesh-wide half
 * and stops (`sendHandshake` in peerHandler): no scene singletons, no `requestFullState`,
 * no `getnodedefs`. That is what makes "nothing moves until you decide" true of the
 * direction the gate cannot reach — the gate withholds what a peer SENDS us and what WE
 * send them, but a request we make is an invitation for a world to arrive.
 *
 * The request is not cancelled, it is DEFERRED: whatever ends the decision issues it, by
 * which time we hold either a saved-and-cleared scene or nothing at all, and the host's
 * own fast path answers a count-0 request without ever being asked a question.
 * @type {Set<string>}
 */
const deferredHandshakes = new Set();

/** peerHandler tells us it withheld its content half from this peer. @param {string} peerId */
export function noteHandshakeDeferred(peerId) {
	deferredHandshakes.add(peerId);
}

/**
 * Ask a peer for the half our own handshake did not ask for. Delete-on-read: a deferral is
 * spent the moment it is honoured, and a peer we never deferred to is a no-op — which is
 * why this can sit on every path out of the gate.
 * @param {string} peerId
 * @param {boolean} [full] also re-request full state; `false` for callers that have
 *   arranged an arrival re-sync of their own (`joinRoom` ends in `resyncRoomPeers`)
 * @returns {boolean} did it fire
 */
function askDeferredState(peerId, full = true) {
	if (!deferredHandshakes.delete(peerId)) return false;
	/** @type {any} */
	const peer = get(peers);
	const conn = peer?.connections?.[peerId];
	if (!conn?.open) return false;
	try {
		if (full) peer.requestFullState?.(conn);
		// `getnodedefs` rides the withheld half and is NOT part of `requestFullState`, so
		// the round-32 refetch below cannot stand in for it
		conn.send({ type: 'getnodedefs', sender: peer.peer?.id });
	} catch {}
	return true;
}

/**
 * @param {{refetch?: boolean}} [opts] `refetch: false` for the callers that have already
 *   arranged an arrival re-sync of their own (`joinRoom` ends in `resyncRoomPeers`) —
 *   asking twice sends the whole burst twice for nothing.
 */
function resolveGate(opts = {}) {
	if (!gate || gate.done) return;
	gate.done = true;
	const pending = gate;
	gate = null;
	for (const sender of pending.senders.objects) replyTo('objects', sender);
	for (const sender of pending.senders.nodes) replyNodes(sender);
	const every = new Set([...pending.senders.objects, ...pending.senders.nodes]);
	if (opts.refetch === false) {
		// still owed the withheld `getnodedefs` — the arrival re-sync covers everything
		// `requestFullState` covers and nothing this one adds
		for (const sender of every) askDeferredState(sender, false);
		return;
	}
	// R22 round 32 — ASK BACK. Everything ROOM_SCOPED these peers sent while the question
	// was open was DROPPED on arrival (`gateHolds` in peerHandler), so answering has to
	// collect what the asking cost us. It is the arrival re-sync's move minus its flag:
	// deliberately NO `arriving`, because that flag CLAIMS "what I hold is your own scene"
	// and would walk straight past the other side's still-open ask. A plain request queues
	// behind their gate, which is the consent-preserving shape.
	//
	// This is the ONLY refetch rows 4 and 5 ever get: their rooms are unnamed, and
	// `resyncRoomPeers` needs a named scene, so it returns 0 there and covers nothing.
	/** @type {any} */
	const peer = get(peers);
	for (const sender of every) {
		// R22 round 33: a DEFERRED peer's ask is the same burst plus the withheld
		// `getnodedefs`, so it stands in for this one entirely
		if (askDeferredState(sender)) continue;
		const conn = peer?.connections?.[sender];
		if (!conn?.open) continue;
		try {
			peer.requestFullState?.(conn);
		} catch {}
	}
}

/**
 * R22 round 33 — DROP THE WORK THE GATE CAPTURED, locally and silently.
 *
 * Extracted from `stashAndJoin` because the connect decision's two answers both end here
 * and only one of them writes a session first: Dismiss banks a backup, Save has already
 * written the whole world into a library scene and would only be duplicating it.
 *
 * `gate.uuids` was captured when the question opened, so anything that arrived from the
 * peer since is NOT in it and survives — the sweep takes exactly the work we brought.
 */
function sweepGateWork() {
	if (!gate) return;
	// published-link-scene: our work leaves, the host's scene is the one on screen now
	noteSceneLeft();
	const group = get(objectsGroup);
	/** @type {any} */
	const controls = get(TControls);
	for (const uuid of gate.uuids) {
		const object = group?.getObjectByProperty('uuid', uuid);
		if (!object) continue;
		if (controls?.object?.uuid === uuid) controls.detach();
		object.parent?.remove(object);
	}
	pokeScene();
	clearGraphs(); // H1: a cleared scene empties every graph document
}

/** @param {{refetch?: boolean}} [opts] forwarded to `resolveGate` — see there */
async function stashAndJoin(opts = {}) {
	if (!gate || gate.done) return;
	const { payload } = gate;
	// 141.2: no backup, no sweep — the sweep below is only safe because the stash holds the work
	if (!(await persistSession(payload))) return void showToast('Your scene was kept: it could not be stashed, so nothing was cleared.');
	// drop OUR pre-connect objects locally WITHOUT broadcasting deletes —
	// anything that already arrived from the peer stays untouched
	sweepGateWork();
	showToast('Stashed to Sessions: ' + payload.name);
	resolveGate(opts);
}

/**
 * Gatekeeper for the handshake state requests. Runs the reply immediately
 * when no choice is needed (empty scene on either side, or already answered);
 * otherwise queues it behind the Share/Stash toast.
 *
 * A3 MADE IT SCENE-AWARE. The old question — "share your objects or stash them?" — has
 * exactly one answer shape because it assumed one world. Once two peers can stand in two
 * scenes it is the wrong question twice over: it never names the scene the objects would
 * land in, and it offers no way to decline, so the only route to "leave me where I am"
 * was to leave the prompt on screen forever and never sync anything again.
 *
 * M is OUR ROOM, T is THEIRS, and the table is five rows.
 *
 * R22 ROUND 36 (rooms) — ROOMS, NOT NAMES. Every row below used to be written in scene
 * NAMES, with `''` meaning "no evidence of a split" — the same only-on-evidence rule the
 * gates used, and wrong in the same place. The caller now resolves both sides through
 * `peerScenes.roomOf` and hands us ROOMS: a named scene is its own name, the session's
 * unnamed world is `UNNAMED_ROOM_TOKEN`, and only a peer we have never heard from is
 * still `''`. The NAMES ride along as `mineName`/`theirName` for the two questions that
 * are genuinely about a name rather than a room (see `hereName`/`roomName` below).
 *
 *   1. we hold NOTHING  ->  reply at once (and adopt T if they are the peer we joined).
 *      There is no merge to consent to; the world arriving is the only world there is.
 *   2. M != T and they are NOT the peer we joined  ->  WITHHOLD, silently. This is the
 *      HOST-SIDE half, and silence is the whole point: nothing of ours is at stake, they
 *      are the one who wandered off, and asking US about THEIR situation is how you get
 *      two prompts for one decision. Their side owns the verdict, and when they act on it
 *      their arrival re-sync collects everything this row refused.
 *   3. M != T and they ARE the peer we joined  ->  the three-option ask. This is the only
 *      row where a person is genuinely being asked to leave a scene, so it is the only
 *      one that offers STAY.
 *   4. GONE, and its disappearance is the whole of R22 round 36 (rooms). It read "we are
 *      UNNAMED and they are named -> two options, NO STAY", and its own note said why:
 *      "an unnamed scene cannot be ISOLATED (only-on-evidence: an empty scene is not
 *      evidence of being elsewhere), so a Stay button here would promise a separation the
 *      gate cannot deliver." That sentence was the BUG, written down as a design note —
 *      the same hole that let a shared private scene pour into an unnamed host's world.
 *      The unnamed world is a ROOM now, with the host's identity, so the gate CAN deliver
 *      the separation and a split is a split: an unnamed peer facing a named one falls
 *      into row 3 when it joined them (three options, Stay included) or row 2 when it did
 *      not (silent withhold, their decision to make). Nothing was lost with the row —
 *      "writing your work into a named document deserves the question" is exactly what
 *      row 3 asks, and it now asks it with the third answer that was missing.
 *   5. same room (both named the same, or both unnamed)  ->  exactly today's behaviour:
 *      both sides non-empty is the classic Share/Stash merge, anything else replies.
 *
 * @param {'objects'|'nodes'} kind @param {string} sender
 * @param {{otherCount?: number, theirScene?: string, theirName?: string, theirHash?: string, fromHost?: boolean, mineScene?: string, mineName?: string, arriving?: boolean, back?: boolean}|number} [opts]
 *   a bare number is read as `otherCount` — the pre-A1 shape, kept so no call site can
 *   silently pass a count into a field that ignores it. R22 round 36 (rooms):
 *   `mineScene`/`theirScene` are ROOMS and `mineName`/`theirName` are scene NAMES; a
 *   caller that passes only the old fields is read exactly as it was, because the names
 *   DEFAULT to the rooms and a build that never sends the token never sees one.
 */
export function deferUntilShareChoice(kind, sender, opts = {}) {
	/** @type {{otherCount?: number, theirScene?: string, theirName?: string, theirHash?: string, fromHost?: boolean, mineScene?: string, mineName?: string, arriving?: boolean, back?: boolean}} */
	const context = typeof opts === 'number' ? { otherCount: opts } : opts || {};
	const { otherCount = 0, theirScene = '', theirHash = '', fromHost = false, mineScene = '', arriving = false, back = false } = context;
	// `??`, never `||`: an explicit empty NAME beside a non-empty room is the whole point
	// of the pair (we are standing in the session's world, which has no name).
	const theirName = String(context.theirName ?? theirScene ?? '').trim();
	const mineName = String(context.mineName ?? mineScene ?? '').trim();
	const group = get(objectsGroup);
	const count = group?.children.length ?? 0;
	// M and T — the two ROOMS the whole table is written in.
	//
	// `asRoom` TRIMS EVERYTHING EXCEPT THE TOKEN, and that exception is load-bearing: the
	// unnamed room's label is deliberately a string no typed scene name can be (a LEADING
	// SPACE), so trimming it turns it into the perfectly ordinary scene name "unnamed" —
	// which the connect decision then hands to `joinRoom`, and the joiner adopts as its
	// scene. MEASURED that way: connect-decision read `the joiner claims no scene name
	// ("unnamed")` red, its Dismiss ending stranded (the joiner sat in a room of its own
	// called "unnamed" while the host stood in the real unnamed world, so the host's reply
	// was gated away and never arrived). A legacy caller never sends the token, so the trim
	// it always had is what it still gets.
	const asRoom = (/** @type {string | undefined} */ v) =>
		v === UNNAMED_ROOM_TOKEN ? v : String(v ?? '').trim();
	const here = asRoom(mineScene);
	const room = asRoom(theirScene);
	// …and the two NAMES, which are a different question and are asked in exactly two
	// places: "has THIS scene ever been saved" (the connect decision, which must not read
	// an adopted room as a save) and "which scene does Bring travel to" (the unnamed room
	// is not a scene, so there is nothing to travel to and `joinRoom` clears instead).
	const hereName = here === UNNAMED_ROOM_TOKEN ? '' : mineName;
	const roomName = room === UNNAMED_ROOM_TOKEN ? '' : room;
	// …and how each is SPOKEN, because the token must never reach a person.
	const hereLabel = here === UNNAMED_ROOM_TOKEN ? "the session's world" : '"' + here + '"';
	const roomLabel = room === UNNAMED_ROOM_TOKEN ? "the session's world" : '"' + room + '"';
	// DEMONSTRABLY different rooms: two rooms that disagree. An ABSENT row is still the one
	// answer that is no evidence at all (`roomLabelOf` answers '' for a peer we have never
	// heard from), so an older build allows exactly as it always did.
	const split = !!here && !!room && here !== room;
	if (gate && !gate.done) {
		gate.senders[kind].add(sender); // a dialog is already open — queue behind it
		return;
	}
	// ---- ROW 1: we hold nothing ------------------------------------------------
	if (count === 0) {
		// A1 ADOPTION. We hold NOTHING and the peer we joined is standing in a named
		// scene, so the world about to arrive down this handshake IS that scene — there
		// is no other world it could be. Without this a joiner who never travelled keeps
		// `currentLevel === null` for the whole session: it shows no name, it publishes an
		// empty `atscene` row, and every scene-aware read on BOTH sides answers "no
		// evidence" about the most ordinary peer there is.
		//
		// Through a DYNAMIC import, because levels.js imports THIS module (applySession)
		// and a static edge back would close the cycle. Fire-and-forget: a name is
		// presentation and the objects are the point, so the reply never waits on it.
		//
		// R22 round 36 (rooms): the NAME, never the room. Adoption writes `currentLevel`,
		// and a room label is not something a person can be standing in — adopting the
		// unnamed room's private token would name this joiner's world after it, gate it
		// away from the very host it just joined, and put the token on screen. Measured
		// exactly that way before the split: the joiner took nothing.
		// published-link-scene: an empty joiner takes the host's scene, so the link we last
		// published (another scene's) is no longer this one's
		if (fromHost) noteSceneLeft();
		if (fromHost && theirName) {
			// the world arriving is the host's scene: whatever embed lists this device still
			// held belong to another one (the lists are not on the wire, so none arrive)
			embedRestore(null);
			// the hash goes along because the caller has it, and it is what the next
			// phase's "same scene, same version?" question will be asked with. Adoption
			// itself deliberately does not store it — a joiner loaded no file.
			import('./levels')
				.then((m) => m.adoptSceneIdentity(theirName, theirHash))
				.catch(() => {});
		}
		replyTo(kind, sender);
		// R22 round 33: no decision is coming (we hold nothing to decide about), so
		// whatever our own handshake withheld is owed now. A no-op unless it withheld.
		askDeferredState(sender);
		return;
	}

	// ---- BACK: the link came back through the reconnect check ----------------
	// `back` is OUR record (peerHandler's `cameBack`), never a field off the wire: this peer was in this session,
	// its page or ours reloaded, and the link proved it with the secret the host gave it. What each side holds is
	// the session's scene, so there are not two worlds to merge and nothing to ask. The reply is the plain one
	// (add-only, never `override`): a reloaded host that dismissed its restore gets the session's scene back from
	// its guests, and a host that restored keeps it (the uuids are the same). No verdict is recorded.
	if (back && !split) {
		replyTo(kind, sender);
		askDeferredState(sender);
		return;
	}

	// ---- the standing verdict for THAT room ------------------------------------
	// Answered once, honoured for every later request out of the same scene — which is
	// what makes a Stay stick: `getnodes` follows `getobjects` by milliseconds, and a
	// per-call decision would re-ask the question the user has just answered.
	const verdict = shareVerdicts.get(room);
	if (verdict === 'stayed' && split) return; // decided: not from over there
	if (verdict === 'shared' || verdict === 'stashed') {
		// R22 round 32 — A STANDING VERDICT DECIDED *WHETHER* WE ANSWER, NOT *HOW*. This
		// short-circuit sits ABOVE the ARRIVING row below, so without the flag here an
		// arrival heal degrades silently to the old add-only reply for any room we have
		// already answered once — which is every travel BACK into a room we agreed to share
		// with, the case the arrival re-sync exists for. The verdict is consent to send this
		// peer our scene; sending it as a heal is the same bytes with one more field.
		replyTo(kind, sender, arriving ? { override: true } : {});
		askDeferredState(sender); // R22 round 33 — answered already, so nothing is deferred
		return;
	}

	// ---- ROW 2: the HOST-SIDE silent withhold ----------------------------------
	// They are somewhere else and they did not join US, so this is their decision to make
	// and they are already being asked. Nothing is queued: a queued reply would fire the
	// moment some unrelated gate resolved, which is precisely the leak this row closes.
	if (split && !fromHost) return;

	// ---- ARRIVING: they just travelled INTO our room ----------------------------
	// A traveller loads the room's scene file and then asks for what has happened since
	// (`resyncRoomPeers`), so it asks while HOLDING objects - which is exactly the shape
	// every row below reads as "two worlds are merging". It is not: what they hold is OUR
	// scene, out of OUR project, and asking us to consent to it would put a prompt in
	// front of everybody in the room every time somebody walked in.
	//
	// It is a CLAIM, not a proof, and that is fine: the row above has already established
	// we are in the same room, and inside one room the only thing this skips is a merge
	// question whose honest answer is Share. It records NO verdict - nothing was decided.
	//
	// R22 round 32 - AND IT IS THE ONE REPLY THAT MAY OVERWRITE. `createObject` DEDUPES BY
	// UUID, so the plain reply only ever ADDS what the traveller is missing: a box both
	// sides hold keeps the pose the .tpscene was saved with, forever, and the two peers
	// stand in one room looking at different worlds. Every other row is a MERGE of two
	// authored worlds, where overwriting somebody's object would be the wrong answer -
	// but this row has already decided the traveller is holding a snapshot of OUR scene,
	// and the live room is what it came to catch up with. `override` is additive on the
	// wire and only reaches builds that sent `arriving` in the first place.
	if (arriving) {
		replyTo(kind, sender, { override: true });
		askDeferredState(sender); // R22 round 33 — a traveller is not a decision either
		return;
	}

	const objects = count + ' object' + (count === 1 ? '' : 's');
	// R22 round 32 — SAY WHAT THE UNNAMED CASE ACTUALLY IS. Rows 4 and 5 are the two that
	// can be reached with no name on our side, and the person there is being asked to merge
	// without being told the thing that decides it: an unsaved scene is not a room (an empty
	// name is no evidence of a split), so their world and the asker's are already counted as
	// one. The second sentence is the round-32 fix speaking for itself — the ask now holds
	// BOTH directions, so nothing has moved yet and answering is the only thing that moves it.
	// R22 round 36 (rooms) CORRECTED THE FIRST SENTENCE, which said "unsaved scenes all
	// count as one shared room" — true of round 32's gate and false of this one. An unsaved
	// scene is the SESSION'S world (the host's, whatever it is called), which is a room like
	// any other; what has not changed is that you are standing in it with them, which is the
	// fact the person answering needs.
	const unnamed = hereName
		? ''
		: 'This scene is unsaved, so you are standing in the session\u2019s own world rather than one of your own. ';
	const held = hereName
		? ''
		: ' Nothing of yours leaves this screen, and nothing of theirs arrives, until you answer.';
	// R22 round 33: the BACKUP'S NAME is the caller's, because the two questions bank it
	// for different reasons — a Stash is work you meant to keep separate, a Dismiss is work
	// you said goodbye to and may still want back. The payload is built HERE either way,
	// when the question opens, so it holds what you brought and nothing that arrives after.
	const openGate = (/** @type {string} */ backupName) => {
		gate = {
			senders: { objects: new Set(), nodes: new Set() },
			payload: buildSessionPayload(backupName + ' ' + nameOf(sender) + ' ' + new Date().toLocaleTimeString()),
			uuids: (group?.children ?? []).map((/** @type {any} */ child) => child.uuid),
			room,
			theirHash,
			done: false
		};
		gate.senders[kind].add(sender);
	};
	// 15-P2, and it still holds with three buttons: a STICKY prompt with NO ✕. This
	// decides whether the user's work merges into somebody else's scene, so nothing may
	// decide it implicitly — the 14s auto-share could silently publish a scene they meant
	// to stash, and a dismiss-that-shares would be the same trap smaller.
	// mac-play-sim-successor-2: and a question that BLOCKS PLAY reaches a player in Play. Until it is answered the
	// joiner gets nothing of this room (gateHolds: the game's moves included, so it sees a frozen game), and a host in
	// Play never saw the toast (Play hides #editor-chrome). #717's Play notice option mirrors the same sticky card,
	// the same words and buttons, no close, into PlayNotices; a press there answers it here too. The `any` keeps this
	// line typed on a base without #717 (there showInfoToast takes five arguments and the option is not read).
	const ask = (/** @type {string} */ text, /** @type {any[]} */ actions) =>
		showInfoToast('share-or-stash', text, actions, undefined, true, { play: 'hand', offer: 'scene-share' });
	const bring = {
		label: 'Bring into ' + roomLabel,
		action: () => {
			shareVerdicts.set(room, 'shared');
			dismissToastById('share-or-stash');
			// ADOPT FIRST, REPLY SECOND, and that order is load-bearing: our reply is
			// scene CONTENT, and the peer receiving it runs the same room gate we do —
			// while our `atscene` row over there still names the scene we came from,
			// every object we send is DROPPED ON ARRIVAL. Adoption publishes the new row
			// down the same ordered conn, so the reply lands behind it.
			//
			// NO refetch here: `joinRoom` ends in `resyncRoomPeers`, which asks the whole
			// destination room for full state with `arriving` set — a strictly better ask
			// than this one, and asking twice would send the burst twice.
			void joinRoom(roomName, theirHash, () => resolveGate({ refetch: false }));
		}
	};
	const stash = {
		label: 'Stash & join ' + roomLabel,
		action: () => {
			shareVerdicts.set(room, 'stashed');
			dismissToastById('share-or-stash');
			// adopt (and re-sync) BEFORE the stash, not after: `gate.uuids` was captured
			// when the prompt opened, so the objects arriving from the room we are joining
			// are not in it and survive the sweep — the stash still takes exactly the work
			// we brought with us.
			// `refetch: false` for the same reason Bring passes it — joinRoom's own
			// `resyncRoomPeers` is the arrival ask, and it is the better one.
			void joinRoom(roomName, theirHash, () => void stashAndJoin({ refetch: false }));
		}
	};

	// ---- ROW 3: a real fork — their scene, our work, our call -------------------
	if (split) {
		openGate('Stashed before joining');
		ask(
			'Share your ' + objects + ' into ' + roomLabel + ', stash them to a session first, or stay in ' + hereLabel + '?',
			[
				bring,
				stash,
				{
					label: 'Stay in ' + hereLabel,
					action: () => {
						shareVerdicts.set(room, 'stayed');
						dismissToastById('share-or-stash');
						// SEND NOTHING — not even an empty `loading: 0`. Withholding is the
						// honest signal here; a zero-length sync would claim we had answered
						// and had nothing, which is a different and untrue statement.
						if (gate) gate.done = true;
						gate = null;
					}
				}
			]
		);
		return;
	}

	// ---- ROW 5 FAST PATH: they hold nothing ------------------------------------
	// LIFTED ABOVE the connect decision, and deliberately: taking your scratch world to a
	// friend who has nothing is the flow this whole feature must not break. There is no
	// merge, so there is nothing to decide. R22 round 36 (rooms): the test is `!roomName`
	// — "the room they are in has no name" — which is what `!room` meant when this table
	// was written in names. Reading the ROOM here would never fire, since the unnamed room
	// is a non-empty token by construction.
	if (!roomName && !otherCount) {
		shareVerdicts.set(room, 'shared'); // we shared into the space
		replyTo(kind, sender);
		askDeferredState(sender); // R22 round 33 — no decision is coming
		return;
	}

	// ---- R22 ROUND 33: THE CONNECT DECISION ------------------------------------
	// Rows 4 and 5, but only when the asker is the peer we JOINED and only when our own
	// scene has never been saved. Two people both holding unmerged objects in untitled
	// scenes is a state with no use, so the question with an answer replaces the question
	// without one: your work has no identity to be merged INTO, so save it or let it go —
	// and if neither, this connection was a mistake and should end.
	//
	// A MODAL (`showChoice` -> ConfirmModal, the app's one truly modal dialog) rather than
	// the sticky toast the other rows use, because unlike them it can END THE SESSION, and
	// a dialog whose ✕ disconnects may not be something you click past by accident. Every
	// way out — the labelled button, Esc, the backdrop — resolves through the same cancel
	// path, which is why the copy says so out loud.
	//
	// Everything else in this table is untouched: row 1's adoption, row 2's silent
	// withhold, row 3's three options, the arriving branch, both verdict short-circuits and
	// the HOST-side row 5 (`fromHost` false) all read exactly as they did. They are the
	// backstop against a peer on an older build, and against this branch being bypassed.
	// R22 round 36 (rooms): the NAME, not the room. `connectDecisionApplies` asks whether
	// OUR scene has ever been saved — an unnamed joiner that resolves into the host's named
	// room has still saved nothing, and reading the room here would silently retire the
	// whole connect decision.
	if (connectDecisionApplies(fromHost, hereName)) {
		openGate('Dismissed before joining');
		// the NAME again: this question's answers TRAVEL (`joinRoom`), and its copy names
		// the scene it would put your work into — the unnamed room is neither
		void askConnectDecision(sender, roomName, theirHash, count);
		return;
	}

	// ---- ROW 4 IS GONE (R22 round 36, rooms) — see the table's own note ---------
	// It sat here, and every state that reached it now reaches row 3 or row 2 above,
	// because an unnamed peer beside a named one is a SPLIT and the gate can hold it.

	// ---- ROW 5: one room — exactly what this gate always did --------------------
	if (!otherCount) {
		shareVerdicts.set(room, 'shared'); // we shared into the space
		replyTo(kind, sender);
		askDeferredState(sender); // R22 round 33 — no decision is coming
		return;
	}
	openGate('Stashed before joining');
	ask(
		unnamed + 'Share your ' + objects + ' with ' + nameOf(sender) + ', or stash them to a session first?' + held,
		[
			{
				label: 'Share',
				action: () => {
					shareVerdicts.set(room, 'shared');
					resolveGate();
				}
			},
			{
				label: 'Stash',
				action: () => {
					shareVerdicts.set(room, 'stashed');
					void stashAndJoin();
				}
			}
		]
	);
}

// ---- R22 round 33: the connect decision ------------------------------------------------

/**
 * IS THE CONNECT DECISION THE QUESTION FOR THIS PEER? Two callers, and they must agree or
 * the deferral and the dialog fall out of step: `deferUntilShareChoice` below, and
 * `sendHandshake` in peerHandler, which withholds its content half on the strength of it.
 *
 * The one thing peerHandler cannot know at handshake time is the other side's object
 * COUNT, which is why the row-5 fast path is a separate test at the call site: an empty
 * peer never asks anything, so a handshake deferred for one is released the moment its
 * `getobjects` arrives and takes the fast path.
 * @param {boolean} fromHost is this the peer whose session we joined
 * @param {string} here our own scene name — '' when it has never been saved
 * @returns {boolean}
 */
export function connectDecisionApplies(fromHost, here) {
	if (!fromHost) return false; // a peer that joined US decides nothing about our scene
	if (get(mergeOnConnect)) return false; // opted back into the classic Share/Stash merge
	if (String(here ?? '').trim()) return false; // a named scene has an identity to merge into
	return localSceneCount() > 0; // and nothing at stake means nothing to ask
}

/** The decision is over, however it ended. Clearing this is what releases sharedLibrary's
 * held auto-download. @returns {void} */
function finishDecision() {
	pendingConnectDecision.set(null);
}

/**
 * THE QUESTION ITSELF. Opened by the gate above, resolved into one of three endings that
 * all leave the world in a state somebody chose.
 * @param {string} sender @param {string} room @param {string} theirHash @param {number} count
 */
async function askConnectDecision(sender, room, theirHash, count) {
	const mine = gate; // the gate this question owns — see the staleness test below
	pendingConnectDecision.set({ peerId: sender });
	const objects = count + ' object' + (count === 1 ? '' : 's');
	const theirs = room ? '"' + room + '"' : 'their scene';
	const answer = await showChoice({
		title: nameOf(sender) + ' approved your connection',
		message:
			'You have ' +
			objects +
			' in a scene that was never saved. Peers tell worlds apart by scene name, so an unsaved one cannot be a room of its own. Joining puts your work into ' +
			theirs +
			'. Save this scene to your library and join clean, or dismiss your changes. A backup goes to Sessions, so nothing is lost either way. Closing this dialog disconnects instead, and leaves your scene exactly as it is.',
		choices: [
			{ value: 'save', label: 'Save scene & connect' },
			{ value: 'dismiss', label: 'Dismiss changes' }
		],
		// EVERY way out means the same thing. ConfirmModal resolves Esc, the backdrop and
		// this button through one cancel path, so making them differ is not on offer — and
		// the least surprising thing they can all mean is the one the copy names.
		cancelLabel: 'Disconnect'
	});
	// the connection can die while a dialog is up (the host leaves, the link drops), and
	// `showChoice` also resolves a dialog that a SECOND dialog replaced
	if (gate !== mine || !gate || gate.done) return finishDecision();
	if (answer === 'save') return void saveAndJoin(sender, room, theirHash);
	if (answer === 'dismiss') return void dismissAndJoin(sender, room, theirHash);
	disconnectFromDecision(sender);
}

/**
 * DISMISS: the stash machinery with a different name on the backup. Records NO verdict —
 * after the sweep we hold nothing, and row 1 answers everything from here.
 * @param {string} sender @param {string} room @param {string} theirHash
 */
async function dismissAndJoin(sender, room, theirHash) {
	if (!gate || gate.done) return finishDecision();
	const payload = gate.payload;
	// 141.2: no backup, no sweep — fall back to the dialog's own Disconnect, which leaves the scene as it is
	if (!(await persistSession(payload))) return disconnectFromDecision(sender);
	const done = () => {
		sweepGateWork();
		showToast('Your changes were dismissed. A backup is in Sessions: ' + payload.name);
		finishDecision();
	};
	if (room) {
		// row 4 — TAKE THE ROOM FIRST, for the reason Bring/Stash spell out: our reply is
		// scene content, and while our `atscene` row over there still names another scene
		// every object we send is dropped on arrival. `refetch: false` because joinRoom
		// ends in `resyncRoomPeers`, which is the better ask.
		await joinRoom(room, theirHash, () => {
			done();
			resolveGate({ refetch: false });
		});
		return;
	}
	done();
	resolveGate();
}

/**
 * SAVE: hand over to the Explorer's own inline naming — the round-31 handoff, moved here
 * whole — and finish the join once a name lands.
 *
 * The save is the ONE place this differs from an ordinary one: it must not record the C4
 * publish consent. Saving a scene in order to LEAVE it is not the act of publishing it to
 * the room ("it should not share any changes unless I choose"), so the arm carries
 * `consent: false` all the way to `saveSceneAsLevel`, whose `noteSceneOpened` is the
 * single thing that widens the outbound manifest scope.
 * @param {string} sender @param {string} room @param {string} theirHash
 */
async function saveAndJoin(sender, room, theirHash) {
	if (!gate || gate.done) return finishDecision();
	// WAIT FOR THE MODAL TO REALLY BE GONE: closing a <dialog> restores focus to whatever
	// held it, and arming the naming card before that lands hands the user a field that
	// looks ready and swallows every keystroke (peerApproval measured it).
	await modalClosed();
	// armed the way projectFile's bootstrap arms it: open the Explorer, make it the VISIBLE
	// dock panel (the card is useless behind the Flow tab), then hand it the write-once
	// request and let it own the input. Inventing a name here would be worse than asking.
	explorerClose.set(false);
	bottomDockActive.set('explorer');
	armExplorerSceneSave(null, { consent: false });
	showToast('Name your scene in the Explorer. You join as soon as it is saved.');
	/** @type {any} */
	let levels = null;
	try {
		levels = await import('./levels');
	} catch {
		/* the naming cannot happen without it — fall through to the offer below */
	}
	const named = levels ? await waitForSceneName(levels.currentLevel) : false;
	if (!gate || gate.done) return finishDecision(); // torn down while they were typing
	if (!named) {
		// ABANDONED. The gate is still holding both directions, so the decision has not
		// been dropped — it has to be reachable again, and a sticky info toast with the
		// same three answers is the share-or-stash shape for exactly that.
		offerDecisionAgain(sender, room, theirHash);
		return;
	}
	// the save wrote the whole world into a library scene, so the live copy has a home to
	// come back from. No second backup: `stashAndJoin`'s session would be the same bytes.
	sweepGateWork();
	showToast('Scene saved. Joining ' + nameOf(sender) + ' with a clean scene.');
	if (room) {
		await joinRoom(room, theirHash, () => {
			finishDecision();
			resolveGate({ refetch: false });
		});
		return;
	}
	// ROW 5 — LET THE SAVED NAME GO. `saveSceneAsLevel` writes it into `currentLevel`, and
	// that publishes an `atscene` row: standing in the host's unnamed world while claiming
	// to be in "Mine" is a lie every room-aware read would then believe, and the bytes that
	// name describes are not the ones on screen. The projectFile OPEN precedent.
	levels.currentLevel.set(null);
	finishDecision();
	resolveGate();
}

/**
 * The naming was abandoned. The question stands, so put it back where it can be answered.
 * @param {string} sender @param {string} room @param {string} theirHash
 */
function offerDecisionAgain(sender, room, theirHash) {
	showInfoToast(
		'connect-decision',
		'Your scene was not saved, so nothing has moved either way yet. ' +
			nameOf(sender) +
			' is connected and waiting.',
		[
			{
				label: 'Save scene & connect',
				action: () => {
					dismissToastById('connect-decision');
					void saveAndJoin(sender, room, theirHash);
				}
			},
			{
				label: 'Dismiss changes',
				action: () => {
					dismissToastById('connect-decision');
					void dismissAndJoin(sender, room, theirHash);
				}
			},
			{
				label: 'Disconnect',
				action: () => {
					dismissToastById('connect-decision');
					disconnectFromDecision(sender);
				}
			}
		],
		undefined,
		true
	);
}

/**
 * DISCONNECT: drop the gate the way Stay drops it — SEND NOTHING, not even an empty
 * `loading: 0`, which would claim we had answered and had nothing — and then leave the
 * session through the same call the Connect pill's own Disconnect makes.
 * @param {string} sender
 */
function disconnectFromDecision(sender) {
	const who = nameOf(sender); // read BEFORE leaving: the roster is what names a peer
	if (gate) gate.done = true;
	gate = null;
	deferredHandshakes.delete(sender);
	finishDecision();
	try {
		/** @type {any} */ (get(peers))?.leaveSession?.();
	} catch {}
	showToast('Disconnected from ' + who + '. Your scene is unchanged. Connect again any time.');
}

/**
 * A3 — TAKE THE ROOM, THEN DO THE THING THAT HAD TO WAIT FOR IT.
 *
 * Adoption is `levels.adoptSceneIdentity` (the NAME and nothing else — see its comment
 * for why no hash), and writing `currentLevel` is what publishes our new `atscene` row.
 * `after` runs once that has happened, which matters for anything that SENDS: the room
 * gate on the far side drops scene content from a peer whose row still names another
 * scene, so a reply issued a moment early is silently discarded.
 *
 * Then the arrival re-sync, for the mirror-image reason: while our row said elsewhere,
 * every reply THEY owed us was withheld by their own gate, so walking in means asking
 * again for the state we could not be given.
 *
 * Both imports are DYNAMIC: peerScenes -> levels -> sessions is a real cycle, and a
 * static edge either way TDZ-crashes the SSR prerender.
 * @param {string} room @param {string} hash @param {() => void} after
 */
async function joinRoom(room, hash, after) {
	try {
		const m = await import('./levels');
		// R22 round 36 (rooms): an EMPTY room here is the session's unnamed world, which has
		// no identity to adopt — becoming unnamed IS how you stand in it, and `currentLevel`
		// publishes the row that says so. (Every caller passes a NAME or this.)
		if (room) m.adoptSceneIdentity(room, hash);
		else m.currentLevel.set(null);
		noteSceneLeft(); // published-link-scene: we stand in the room's scene now
	} catch {}
	try {
		after();
	} catch {}
	try {
		const p = await import('./peerScenes');
		// `resyncRoomPeers` needs a name (it asks the peers standing in ours), so the unnamed
		// room asks for itself: everybody this gate does not read as elsewhere.
		if (room) p.resyncRoomPeers();
		else askUnnamedRoomForState(p);
	} catch {}
}

/**
 * R22 round 36 (rooms) — THE ARRIVAL ASK FOR A ROOM WITH NO NAME.
 *
 * `rejoinSession`'s ending, minus the wipe: Bring keeps the work it is bringing. Deliberately
 * WITHOUT `arriving` — that flag claims to be holding the room's own scene file, and what we
 * hold is our own world, which is exactly the thing the far side may still want to be asked
 * about.
 * @param {any} p the already-imported peerScenes module @returns {number} peers asked
 */
function askUnnamedRoomForState(p) {
	/** @type {any} */
	const peer = get(peers);
	const map = get(p.peerScenes);
	const host = get(sessionHost);
	let asked = 0;
	for (const [id, conn] of Object.entries(peer?.connections ?? {})) {
		/** @type {any} */
		const c = conn;
		if (!c?.open) continue;
		if (p.elsewhereThan(map, '', id, host)) continue;
		try {
			peer.requestFullState?.(c);
			asked++;
		} catch {}
	}
	return asked;
}

/**
 * Proposer side, everyone accepted: as `requestLoadPayload`'s solo path — the backup first
 * (141.2), then the module switch, then the apply — so a backup that cannot be written
 * stops the load before any module is kept or unloaded.
 * @param {{payload: any, opts?: any, pid?: string, accepts?: Set<string>, beforeApply?: () => void, afterApply?: () => void}} proposal
 */
async function applyAcceptedProposal(proposal) {
	const { payload, opts = {} } = proposal;
	const job = claimLoad(payload?.name ?? 'scene');
	const backup = opts.backup ?? true;
	if (backup && !(await backupBeforeLoad(payload, job, true))) {
		// 141.2 sweep 3: the proposer is the one who replicates the load, so a stop here means NOBODY loads.
		// The person whose scene now has no backup gets a LASTING notice with the scene download.
		const name = payload?.name ?? 'the session';
		showProposalStopped(name, () => import('./fileHandler.svelte').then((f) => f.saveTpScene()));
		// 141.186: every peer who accepted is told, and clears its accept state. An additive field on
		// `sessionanswer` with no `to`, so an older build (which reads only answers addressed to it) drops it.
		/** @type {any} */
		const peer = get(peers);
		if (peer && proposal.accepts?.size)
			peer.send(stopMessage({ from: peer.peer.id, pid: proposal.pid, name, peers: [...proposal.accepts] }));
		return;
	}
	if (!isLive(job)) return;
	proposal.beforeApply?.();
	if (await applySession(payload, { ...opts, backup: false, backedUp: backup, job })) proposal.afterApply?.();
}

/** 141.186 row 3: a peer cleared the scene (the proposer's load is arriving): an accept open for that peer's
 * proposal is settled, and its backup stays. @param {string} link */
export function noteSceneClearedBy(link) {
	proposalLoadArrived(link);
}

/** Proposer side: collect answers, apply when everyone accepted.
 * @param {any} data @param {string} [link] the peer it came from (the connection, never the payload's `from`) */
export function applySessionAnswer(data, link = data?.from) {
	/** @type {any} */
	const peer = get(peers);
	// 141.186: the proposer stopped after this device accepted. Row 1: only the proposer's own link, only the
	// proposal open here (proposalStoppedByPeer); row 3: the backup that accept took is deleted.
	if (data.stopped) {
		// #768-3: a peer that has not answered yet has its prompt closed by the same stop (same proposer, same pid)
		if (Array.isArray(data.peers) && data.peers.includes(peer?.peer?.id)) {
			if (!proposalStoppedByPeer(data, link, (id) => deleteSession(id))) proposalAskStopped(data, link);
		}
		return;
	}
	if (data.to !== peer?.peer?.id) return;
	// 141.186 row 4: an accept for a proposal that already closed (another peer declined) is told it stopped
	if (data.accept && typeof data.pid === 'string' && data.pid !== pendingProposal?.pid) {
		const closedAs = closedName(data.pid);
		if (closedAs !== undefined) peer.send(stopMessage({ from: peer.peer.id, pid: data.pid, name: closedAs, peers: [link] }));
		return;
	}
	if (!pendingProposal) return;
	if (!data.accept) {
		// only a peer this proposal asked can decline it
		if (!pendingProposal.needed.includes(link)) return;
		showToast(nameOf(data.from) + ' declined the session load');
		// 141.186 row 4: a decline stops the load for everyone; the peers that already accepted are told
		const { pid, payload, needed } = pendingProposal;
		const name = payload?.name ?? 'the session';
		closeProposal(pid, name);
		// #768-3: every other peer it asked: an accepter is told and its backup goes, an open prompt closes
		const others = needed.filter((id) => id !== link);
		if (others.length) peer.send(stopMessage({ from: peer.peer.id, pid, name, peers: others }));
		pendingProposal = null;
		return;
	}
	pendingProposal.accepts.add(data.from);
	if (pendingProposal.needed.every((id) => pendingProposal?.accepts.has(id))) {
		const proposal = pendingProposal;
		pendingProposal = null;
		void applyAcceptedProposal(proposal);
	}
}
