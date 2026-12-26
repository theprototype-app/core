// The session library's apply half (FORM-08): putting a payload into the live scene (the backup
// first, then the module switch, then the objects), and the load proposal every connected peer
// answers before a load replaces the shared scene. Builds on sessionFormat.js only. `sessions.js`
// re-exports its public names.

import { parseCheckedObject } from './loadGuard.js';
import { showProposalStopped } from './proposalStopped.js'; // 141.2 sweep 3: a leaf (appStore only)
import { noteLoadAccepted } from './peerRateGate';
import { sendPacer } from './peerRateLimit';
import { acceptProposal, proposalStoppedByPeer, proposalLoadArrived, backupName, cleanName, newPid, closeProposal, closedName, stopMessage, askProposal, proposalAskStopped } from './proposalAccept.js'; // 141.186: a leaf (appStore only)
import { upgradePayload } from './format/upgrades.js';
import { get } from 'svelte/store';
import { objectsGroup, isLocked, globalScene, globalRenderer, pokeScene, beginSceneBatch, endSceneBatch } from '../stores/sceneStore';
import { restoreGraphs, SCENE_GRAPH, allNodes, withDataType } from '../stores/flowStore';
import { restoreSessionSeed } from './sessionSeedSync.js';
import { mergeNodeLibrary, preloadCodeNodesFor } from './nodes/library/libraryState.js'; // LIB-01
import { stripEditOverlays } from './editOverlays';
import { adoptLoadedDrafts, clearInboundDraftFlags } from './objectPermissions'; // 80a migration
import { stubNodeCount, fillPackRef, warmPrograms, warmObjects } from './packRefs';
// 36 L2: the scene's saved view is applied at the START of a load (startView.js)
import { beginStartView, settleStartView, sceneHoldsCamera } from './startView';
import { startSimOnLoad } from './sim/simOnLoad.js';
import { beginLoad, claimLoad, adoptLoad, scenesCleared, endLoad, progress, slice, updateLoad, onCancel, isLive, LoadCancelled, throttledPoke, holdFrames, releaseFrames, nextFrames, within, WARM_WAIT_MS, warmComposer } from './sceneLoader';
import { animatedImportsRestore } from './animatedImports';
import { animationsRestore } from './animationPreview';
import { shaderGraphsRestore, shaderGraphs } from './shaderGraph';
import { preloadSandboxFor } from './sandbox/preload.js';
import { peers, userdata, showToast, showInfoToast, dismissToastById, modulesOpen, templatesModalOpen, templatesModalTab, mergeChatHistory } from '../stores/appStore';
import { annotationsRestore } from './autosave';
// #20 P5: selection + any open edit session ride the file; PANEL LAYOUT does not (that
// is a local preference, workspace.js). Its own module so this file keeps no static edge
// into faceEdit/meshEdit/terrainSculpt.
import { applyEditResume } from './editResume';
import { jointsRestore } from './joints';
import { scenePostRestore, keepPostLook } from './scenePost';
import { sceneBakeRestore, sceneBakeSnapshot } from './sceneBake'; // 98 P1
// A6.1: the scene's LOOK and RULES ride the file beside its objects. They were
// missing, so a template loaded into whatever sky and gravity the room happened to
// have — and a physics scene is unplayable at a peer's edited gravity. Each pair
// follows scenePost exactly: null when default, and restore stamps a fresh
// changedAt because a restore is an authoritative local write.
import { environmentRestore, environment, applyEnvironment } from './environment';
import { scenePhysicsRestore } from './scenePhysics';
import { embedRestore } from './embedHook.js';
import { musicRestore } from './sceneMusic';
import { soundEditsRestore } from './soundEdits'; // 102b-sound
import { scenePanelsRestore } from './scenePanels.js'; // 67 S2
// 23-A2: the musical transport, on the same terms as physics/music — null at the
// default, omitted rather than written, restart-from-now when it was playing
import { transportRestore } from './musicClock';
// 23-A4: the patch — orphan cables pruned at THIS boundary and nowhere else
import { patchRestore } from './audioPatch';
import { classifyRequirements, rememberSceneModules } from './moduleRequirements';
import { ensureGameModulesFor, ensureAllGameModules, pendingGameModules } from './gameModules';
import { findNodeSpec } from './nodeCatalog';
import { hudDocsRestore } from './hudDocs';
import { sequencesRestore } from './sequences'; // 48 S2
// 56 C10: the scene's chats (.tpchat) and kept chat pictures — scene data, private at every outward door
import { chatsRestore } from './chat/tpchatStore.js';
import { gameStateRestore } from './gameState';
// 31 K3: which GAME a scene is decides whose per-game settings apply (a leaf)
import { noteSceneFileName } from './gameSettings';
import { sceneCommand, clearSceneLocal } from './commandsHandler.svelte';
import { forgetHistory } from './history';
import { nameOf } from './lockControl';
import { showChoice } from './confirmDialog';
// 33 (L2/L4): what happens to modules when the scene changes
import { prepareSceneSwitch, sceneArrived } from './sceneSwitch';
import { oldRulesGame, RETIRED_GAME_NODES } from './oldGameScene.js';
// 36-community (C4): the scene's permanent game id rides session.json; a load takes it from the file
import { noteLoadedGame } from './gameIdentity.js';
import { deleteSession, getSession, restoreSessionLibrary, saveSession, sessions, sceneHasWork } from './sessionFormat.js';

/** 2.0 TEMP-19: the late game-module load below runs once per page */
let gamesTried = false;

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
	// 2.0 TEMP-19: a scene that lost its `modules` list but uses a game's nodes: load the games, look again
	if (!gamesTried && pendingGameModules().length) {
		gamesTried = true;
		ensureAllGameModules().then(() => reportUnknownNodes(payload), () => {});
		return;
	}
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
 * @param {{backup?: boolean, replicate?: boolean, game?: boolean, workspace?: boolean, quiet?: boolean, backedUp?: boolean, job?: any, kept?: boolean}} [opts]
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

/** The sky, look and light bake on screen now, and the shader graphs: a load sets them before it is whole and no clear
 * takes them away. @returns {() => void} puts them back as they were, stamps included, and sends nothing */
export function keepLook() {
	const was = [environment, shaderGraphs].map((/** @type {any} */ store) => [store, get(store)]);
	const post = keepPostLook();
	const bake = sceneBakeSnapshot();
	return () => {
		for (const [store, value] of was) store.set(value);
		post();
		applyEnvironment();
		sceneBakeRestore(bake, false);
	};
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
	if (job.interrupted || !sceneHasWork()) return true;
	const phase = job.phase;
	updateLoad(job, { phase: 'backup' });
	let kept = null;
	try {
		kept = await saveSession('Backup before "' + payload.name + '"', { listOnly: true });
	} catch (error) {
		// a full or blocked storage throws: the same answer as a refused save, and the load must end
		// (left running, it keeps the autosave waiting for good)
		console.warn('the backup before a load failed', error);
	}
	updateLoad(job, { phase });
	if (kept) return true;
	job.cancelled = true;
	endLoad(job);
	if (!quiet) showToast('Your scene was kept: its backup could not be saved, so "' + payload.name + '" was not opened.');
	return false;
}

/** @param {any} payload @param {{backup?: boolean, replicate?: boolean, game?: boolean, workspace?: boolean, quiet?: boolean, backedUp?: boolean, kept?: boolean}} opts
 * @param {import('./sceneLoader').LoadJob} job */
async function applySessionNow(payload, opts, job) {
	const { backup = true, replicate = true, game = true, workspace = true, quiet = false, backedUp = false } = opts;
	// 2.0: every apply sees the newest shape: the steps `openPayload` ran are no-ops here, a payload built in
	// memory (a level, a template) is upgraded now, and the steps kept for an apply (the Main graph links) run.
	// CONV-01: a scene with a node that has a library form waits for the library first, so step U08 can
	// turn it into an instance (the chunk is in the offline cache; if it cannot load the node stays as it is)
	await preloadCodeNodesFor(payload)?.catch(() => {});
	payload = upgradePayload(payload, { apply: true });
	// 2.0 TEMP-19: the game modules this scene needs register before its objects and nodes are restored
	await ensureGameModulesFor(payload);
	// 31 K3: the file's own name is the game's identity for its per-game settings (a
	// Games-tab load is unnamed afterwards, but its session name is the game's title)
	noteSceneFileName(payload?.name);
	/** the person's own load: it keeps its drafts and starts its simulation (a private scene's replicates nothing, yet is one) */
	const own = replicate || opts.kept === true;
	const group = get(objectsGroup);
	// 33 L1: a load that interrupted another one still building finds HALF of that scene on
	// screen — nothing anybody made, so no "Backup before" of it
	const hadContent = !job.interrupted && sceneHasWork();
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
	forgetHistory(); // Undo stays inside the scene that is open
	scenesCleared(job); // 36 F20: a superseded load's half scene went with the clear
	updateLoad(job, { phase: 'objects' });
	// 33 L1: Cancel (the load bar) takes back what this load had added — clearing for the
	// room as the load itself replicated. A load SUPERSEDED by another one is not cleared
	// here: the newer load's own clear does that.
	// (registered with the clear: a load stopped while its programs warm up is taken back too)
	onCancel(() => {
		if (replicate) sceneCommand('/clear all');
		else clearSceneLocal();
		showToast(
			'Stopped loading "' + (payload?.name ?? 'scene') + '"' +
				((backup || backedUp) && hadContent ? '. Your previous scene is in Sessions as "Backup before ' + payload.name + '"' : '')
		);
	});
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
	/** @type {Promise<any>[]} kit pieces still refilling from their pack */
	const refills = [];
	/** objects of the file that could not be read, by name @type {string[]} */
	const unread = [];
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
			} catch (error) {
				console.warn('an object of the scene could not be read', error);
				unread.push(String(element?.object?.name || element?.object?.type || 'an object without a name').slice(0, 60));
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
			if (!own) clearInboundDraftFlags(object);
			const draft = own ? adoptLoadedDrafts(object) : false;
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
	await warmObjects(group);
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
	// LIB-01: the scene's library map BEFORE its instances (the save is the authority; additive,
	// so an import into a live scene keeps what the scene already pins), and the parser half with it
	mergeNodeLibrary(payload.nodeLibrary, { theirsWins: true });
	await preloadCodeNodesFor(graphsPayload ? { graphs: graphsPayload } : null)?.catch(() => {});
	if (!isLive(job)) return; // stopped meanwhile: its graphs and HUD must not land after the clear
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
	// 67 S2: and its panels (absent means none)
	scenePanelsRestore(payload.scenePanels ?? null, replicate);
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
		if (!quiet) showToast('Session loaded: ' + payload.name + ' (' + Math.max(0, (payload.count ?? 0) - unread.length) + ' objects)');
		// said on a quiet load too: the next save would leave them out for good
		if (unread.length) {
			const names = unread.slice(0, 5).join(', ') + (unread.length > 5 ? ' and ' + (unread.length - 5) + ' more' : '');
			showToast((unread.length === 1 ? '1 object' : unread.length + ' objects') + ' of this scene could not be read and ' + (unread.length === 1 ? 'was' : 'were') + ' left out: ' + names + '. Save under another name to keep the old file as it is.');
		}
		// 36-fb-water F14: a simulation scene starts running — on the peer that loaded it
		if (own) void startSimOnLoad(payload.physics);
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
 * @param {{job?: any, beforeApply?: (payload: any) => Promise<void>}} [opts] 36 F20: a claim the caller already
 *   opened; `beforeApply`: see requestLoadPayload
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
	return requestLoadPayload(payload, { job, beforeApply: opts.beforeApply });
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
 * @param {{backup?: boolean, quiet?: boolean, job?: any, beforeApply?: (payload: any) => Promise<void>, afterApply?: () => void, outcome?: {stopped?: string, proposed?: boolean}}} [opts] applySession's, carried through a proposal too
 * (36 B14: a checkpoint restore cuts its own backup into the timeline, so it asks for none here).
 * 36 F20: `job` = the claim the click opened (absent = claimed here); every await below is
 * followed by `isLive(job)` — a click that a newer load superseded never applies.
 * 64-2d: `afterApply` runs once the payload REALLY applied here — at once when alone, after
 * every peer accepted when it went out as a proposal (the return value is false then).
 * 141.2: `outcome` (filled in) tells the false returns apart: `stopped` = the reason the load
 * stopped before changing anything (BACKUP_NOT_SAVED), `proposed` = it went out to the room.
 * `beforeApply` (solo loads) runs once every question is answered and the backup is written, right before the scene
 * is replaced: what a caller replaces WITH the scene (Open project's library) is untouched by a load that stops earlier */
export async function requestLoadPayload(payload, opts = {}) {
	if (!payload) {
		if (opts.job) endLoad(opts.job);
		return false;
	}
	const job = opts.job ?? claimLoad(payload.name ?? 'scene');
	const { job: _claim, afterApply, outcome, beforeApply, ...applyOpts } = opts;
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
	// a copy this device kept of a PRIVATE scene is no proposal: it opens here alone, private again (levels.openKeptPrivate)
	const kept = typeof payload.keptPrivate === 'string' ? payload.keptPrivate : null;
	if (kept !== null) connected = [];
	if (!stillGo(true)) return false;
	if (!connected.length) {
		// 141.2: the backup is written (or found impossible) BEFORE the module switch, so a
		// load it stops changes nothing at all — not the scene, not the loaded modules
		if ((applyOpts.backup ?? true) && !(await backupBeforeLoad(payload, job))) {
			if (outcome) outcome.stopped = BACKUP_NOT_SAVED;
			return false;
		}
		if (!stillGo(true)) return false;
		if (beforeApply) {
			try {
				await beforeApply(payload);
			} catch (error) {
				endLoad(job);
				throw error;
			}
			if (!stillGo(true)) return false;
		}
		moduleSwitch.run();
		const run = (/** @type {any} */ more = {}) => applySession(payload, { ...applyOpts, ...more, backup: false, backedUp: applyOpts.backup ?? true, job });
		// DYNAMIC: levels imports this module
		const applied = kept === null ? await run() : (await (await import('./levels')).openKeptPrivate(kept, () => isLive(job), () => run({ replicate: false, kept: true }))) === true;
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
		pid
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
		peer.send({ type: 'sessionanswer', accept, pid, to: data.from });
	const name = cleanName(data.name);
	const accept = () =>
		void acceptProposal({
			from: link,
			pid,
			name,
			// an empty scene needs no backup (undefined); null = it could not be written
			save: async () => (sceneHasWork() ? saveSession(backupName(name), { listOnly: true }) : undefined),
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
			peer.send(stopMessage({ pid: proposal.pid, name, peers: [...proposal.accepts] }));
		return;
	}
	if (!isLive(job)) return;
	proposal.beforeApply?.();
	sendPacer.loadStarts(); // the peers accepted: they do not count this load's objects
	if (await applySession(payload, { ...opts, backup: false, backedUp: backup, job })) proposal.afterApply?.();
}

/** 141.186 row 3: a peer cleared the scene (the proposer's load is arriving): an accept open for that peer's
 * proposal is settled, and its backup stays. @param {string} link @param {number} [held] objects this device held before the clear */
export function noteSceneClearedBy(link, held = 0) {
	// the load this device accepted: its objects are expected, not that peer's edits (peerRateGate.js)
	if (proposalLoadArrived(link)) {
		noteLoadAccepted(link);
		forgetHistory();
	}
	// a clear nobody proposed: its Undo puts back at most what it took away here
	else if (held > 0) noteLoadAccepted(link, held);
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
		if (closedAs !== undefined) peer.send(stopMessage({ pid: data.pid, name: closedAs, peers: [link] }));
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
		if (others.length) peer.send(stopMessage({ pid, name, peers: others }));
		pendingProposal = null;
		return;
	}
	pendingProposal.accepts.add(data.from);
	settleProposal();
}

/** The proposal goes ahead once everybody asked who is STILL HERE said yes: a person who left without answering no
 * longer holds it up. Run at each answer and at each change of the roster. */
function settleProposal() {
	if (!pendingProposal) return;
	const links = /** @type {any} */ (get(peers))?.connections ?? {};
	const { needed, accepts } = pendingProposal;
	// gone = no link AND off the roster: a link that is only being dialled again still has a say
	const here = new Set((get(userdata) ?? []).map((/** @type {any} */ r) => r?.[0]));
	if (!needed.every((id) => accepts.has(id) || (!links[id] && !here.has(id)))) return;
	const proposal = pendingProposal;
	pendingProposal = null;
	// everybody left and nobody had said yes: whoever plays goes on playing. A play link's own opening of the scene is
	// such an ask, and the host leaving would load it over the game this page has just taken over
	if (!accepts.size && get(isLocked) === true) return;
	void applyAcceptedProposal(proposal);
}
userdata.subscribe(() => settleProposal());
