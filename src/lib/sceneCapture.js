// THE ONE CAPTURE of a scene's side fields (FORM-07b): everything a save holds beside its objects.
// The session builder (sessions.buildSessionPayload) and autosave (autosave.writeSnapshot) both call it,
// and both write the result through the field table (format/sceneFields.js), so a field added here is
// in a saved scene AND in the crash-recovery snapshot, or the table says why not.
//
// The two targets differ only where the table says so:
//   - a snapshot takes no game identity, no music and no module list (rows with autosave 'no');
//   - a snapshot keeps the camera where it was (the scene file prefers the authored start view);
//   - a snapshot writes only the joints whose both ends exist, and does not prune HUD documents
//     (its objects come back under their saved ids, see autosave.js).
import { get } from 'svelte/store';
import { SCENE_GRAPH } from '../stores/flowStore';
import { serializeGraphs } from './flowGraphs';
import { serializeNode, serializeEdge } from './nodesHandler';
import { stampNodeVersions } from './nodes/index.js';
import { seedForSave } from './sessionSeed.js';
import { usedNodeLibrary } from './nodes/library/libraryState.js'; // LIB-01
import { flowViewsSnapshot } from './flowView';
import { animatedImportsSnapshot } from './animatedImports';
import { animationsSnapshot } from './animationPreview';
import { shaderGraphsSnapshot } from './shaderGraph';
import { jointsSnapshot } from './joints';
import { scenePostSnapshot } from './scenePost';
import { sceneBakeSnapshot } from './sceneBake';
import { environmentSnapshot } from './environment';
import { scenePhysicsSnapshot, scenePhysicsState_, scenePhysicsSetUp } from './scenePhysics';
import { workKeysOf } from './format/sceneFields.js';
import { embedSnapshot } from './embedHook.js';
import { musicSnapshot } from './sceneMusic';
import { soundEditsSnapshot } from './soundEdits';
import { scenePanelsSnapshot } from './scenePanels.js'; // 67 S2
import { transportSnapshot } from './musicClock';
import { patchSnapshot } from './audioPatch';
import { moduleRequirements } from './moduleRequirements';
import { hudDocsSnapshot } from './hudDocs';
import { gameStateSnapshot } from './gameState';
import { sequencesSnapshot } from './sequences';
import { chatsSnapshot, chatRefsSnapshot } from './chat/tpchatStore.js';
import { captureEditResume } from './editResume';
import { gameFields } from './gameIdentity.js';

/**
 * Every graph document as a save holds it: orphan object graphs (owner gone) pruned from the OUTPUT
 * only, each node stamped with its definition's version.
 * @param {any} group the objects group
 */
export function captureGraphs(group) {
	return stampNodeVersions(
		serializeGraphs(serializeNode, serializeEdge, { pruneMissing: (uuid) => !group?.getObjectByProperty?.('uuid', uuid) })
	);
}

/** Where a camera is, as a save's `camera` field holds it. @param {any} camera @param {any} controls */
export function sceneView(camera, controls) {
	return camera ? { position: camera.position.toArray(), target: controls?.target?.toArray() ?? [0, 0, 0] } : null;
}

/**
 * The side fields as raw values, keyed as the field table keys them (null = nothing authored). Sync;
 * reads the stores and the object graph as they are, so the caller parks animations first when it
 * needs base poses (the session builder does).
 * @param {'scene' | 'autosave'} target
 * @param {any} group the objects group
 * @param {{ graphs?: any, refsOnly?: boolean, fullModels?: boolean, annotations?: any[], camera?: any, controls?: any }} [opts]
 *   `graphs`: already captured (autosave takes them before its slow export)
 * @returns {Record<string, any>}
 */
export function captureSceneFields(target, group, opts = {}) {
	const snapshot = target === 'autosave';
	const has = (/** @type {string} */ uuid) => !!group?.getObjectByProperty?.('uuid', uuid);
	const pruneMissing = (/** @type {string} */ uuid) => !has(uuid);
	const graphs = opts.graphs ?? captureGraphs(group);
	const mods = snapshot ? [] : moduleRequirements();
	const joints = jointsSnapshot();
	const view = sceneView(opts.camera, opts.controls);
	return {
		// 36-community (C4): `gameId` / `parentGameId` / `template`, READ ONLY here (a payload is built
		// for the dirty check too); the deliberate saves mint it first
		...(snapshot ? {} : gameFields()),
		// animated imports are saved as their ORIGINAL bytes: toJSON and a glTF export carry no
		// AnimationClip and mangle rigs
		animated: animatedImportsSnapshot(group, snapshot ? undefined : { refsOnly: opts.refsOnly, fullModels: opts.fullModels }),
		animations: animationsSnapshot(),
		// H1: the full graph map (2.0: the scene graph is no longer written a second time as top-level `nodes` / `edges`)
		graphs,
		// LIB-01 (c): the session seed the code nodes' random() rolls from; null (left out) when no node holds code,
		// so a scene without code is byte-identical and a reloaded save rolls the same numbers
		seed: seedForSave(graphs),
		// LIB-01: the library modules the graphs' instances pin (sorted, each once); null (left out) when none
		nodeLibrary: usedNodeLibrary(graphs).nodeLibrary ?? null,
		// SH4: neither toJSON nor glTF can carry a custom shader, so the GRAPHS ride beside the objects
		shaderGraphs: shaderGraphsSnapshot({ pruneMissing }),
		annotations: opts.annotations ?? [],
		// 102b: a snapshot writes only the joints whose both ends exist (one to a deleted object would never build)
		joints: snapshot ? joints.filter((/** @type {any} */ j) => has(j.a) && has(j.b)) : joints,
		post: scenePostSnapshot(),
		// A6.1: each of these is NULL at its default and then left out of the file (the table's 'set')
		environment: environmentSnapshot(),
		physics: scenePhysicsSnapshot(),
		music: snapshot ? null : musicSnapshot(),
		soundEdits: soundEditsSnapshot(),
		bake: sceneBakeSnapshot(),
		embed: embedSnapshot(),
		transport: transportSnapshot(),
		patch: patchSnapshot(),
		// A6.2: {id, version}, the handshake's shape
		modules: mods.length ? mods : null,
		hud: snapshot ? hudDocsSnapshot() : hudDocsSnapshot({ pruneMissing }),
		game: gameStateSnapshot(),
		sequences: sequencesSnapshot(),
		// 67 S2: the scene's own tool panels; null (left out) when none
		scenePanels: scenePanelsSnapshot(),
		// 56 C10/C8: the conversations and the pictures kept from them. EVERY outward door drops the
		// chats without "Include when publishing" (exportSessionZip's `chats`, tpchatCore.payloadForDoor)
		chats: chatsSnapshot('all'),
		chatRefs: chatRefsSnapshot(),
		// 85 H6: in a scene file an authored opening view wins over wherever the saver's camera is
		camera: snapshot ? view : (get(scenePhysicsState_).startView ?? view),
		// P5: where the author left off (selection, an open edit session, the panel layout)
		workspace: captureEditResume(),
		// 36 F10: where the author LEFT each graph in the node editor
		flowViews: flowViewsSnapshot((id) => id === SCENE_GRAPH || has(id))
	};
}

/** the work in a payload or a snapshot, by field (the play settings every new scene has are none) @param {any} values @returns {string[]} */
const workIn = (values) => workKeysOf(values).filter((key) => key !== 'physics' || scenePhysicsSetUp(values.physics));

/** Does a scene payload or an autosave snapshot hold anything somebody made? (What is on screen: `sceneHasWork` in
 * sessionFormat.js.) @param {any} values */
export const holdsAnyWork = (values) => workIn(values).length > 0;
