// restore-on-demand: the APPLY half of a restore (autosave.js holds the question, the copies and the saving). Loaded when a
// restore is answered, so no page start carries it. applyRestore in autosave.js began the load `job`, offers the restore
// again after a Cancel and passes the snapshot here.
import { parseCheckedObject, embeddedOnlyManager } from './loadGuard.js';
import { regroup } from './groupRestore.js';
import { get } from 'svelte/store';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { objectsGroup, globalScene, pokeScene, beginSceneBatch, endSceneBatch } from '../stores/sceneStore';
import { adoptLoadedDrafts } from './objectPermissions'; // 80a migration
import { flowGraphs, restoreGraphs, SCENE_GRAPH } from '../stores/flowStore';
import { mergeNodeLibrary, preloadCodeNodesFor, convertToLibrary } from './nodes/library/libraryState.js'; // LIB-01
import { restoreSessionSeed } from './sessionSeedSync.js';
import { shaderGraphs, shaderGraphsRestore } from './shaderGraph';
import { stripEditOverlays } from './editOverlays';
import { attachTwinsFromGltf } from './ktx2Twins';
import { restoreGltfNames } from './gltfNames';
import { fillPackRef, isPristinePackRef, stubElementOf, warmPrograms, warmObjects } from './packRefs';
import { endLoad, progress, slice, updateLoad, onCancel, isLive, LoadCancelled, throttledPoke, holdFrames, releaseFrames, nextFrames, within, WARM_WAIT_MS, warmComposer } from './sceneLoader';
import { beginStartView, settleStartView, sceneHoldsCamera } from './startView';
import { startSimOnLoad } from './sim/simOnLoad.js';
import { animatedImportsRestore } from './animatedImports';
import { animations, animationsRestore } from './animationPreview';
import { scenePostRestore, scenePostSnapshot } from './scenePost';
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
import { peers, showInfoToast } from '../stores/appStore';
import { restoreLights } from './lightSnapshot';
import { payloadMinor, upgradeSnapshotFields, snapshotColliderHint } from './format/upgrades.js';
import { log } from './diagnostics';
import { applyEditResume } from './editResume';
import { disposeTree, keepSet } from './disposeTree';
import { objectToJSON } from './slotGroups.js'; // 105: one serializer for slot groups
import { savedUuid } from './userDataKeys.js'; // fix-autosave-stamp
import { ownCopies } from './gltfTruth.js'; // a leaf
import { markLatticesDirty } from './lattice/latticeMark.js'; // 111 deform
import { annotationsRestore, namesOf, noteEarlierPassedOver, holdOwnVersion } from './autosave';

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

/** @param {any} snapshot @param {any} job the load applyRestore began
 * @param {boolean} share does the session get it? (false = a private scene) @returns {Promise<boolean | null>} */
export async function applyRestoreNow(snapshot, job, share) {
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
			// Cancel takes back what had been added; autosave.js offers the restore again
			onCancel(() => {
				void import('./commandsHandler.svelte').then((m) => (share ? m.sceneCommand('/clear all') : m.clearSceneLocal()));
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
		// ...and where one differs from the draft's, ONE message says so and the draft stays findable as the earlier copy
		// (restoreKept.js, reached through storageUsage, a part this file already loads on demand: a door of its own costs
		// the start more). That copy holds the person's own version: it stays, also when it is the earlier copy being
		// restored here, until it is restored where it can go in (outside a session, or the session no longer holds the model)
		const own = keptModels?.length ? await import('./storageUsage').then((m) => m.noteKeptShared(snapshot, sideFields.animated, keptModels)) : null;
		if (own) {
			holdOwnVersion(own);
		} else if (snapshot.own && !keptModels?.length) noteEarlierPassedOver({ earlier: snapshot });
		restoreOrder(group, snapshot.order);
		restoreHidden(group, snapshot.hidden); // the objects the two steps above replaced
		if (Array.isArray(snapshot.leftOut) && snapshot.leftOut.length)
			showInfoToast('autosave-restored-partial', 'Restored as still shapes, without bones and clips, because the scene was too large to autosave whole: ' + namesOf(snapshot.leftOut) + '. If you saved this scene, open that file instead.');
		// linked: the sets the session holds stay; a draft set it does not have, or has older, goes in beside them and is sent
		const backSets = notInRoom(sideFields.animations ?? {}, get(animations)) ?? {};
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
