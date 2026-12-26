// 21-F4 — SCENES AS LEVELS. 21-G1 renamed the vocabulary: what this module moves between
// is a SCENE. The exported function names keep their `level` spelling on purpose — they
// are load-bearing in saved graphs, the debug hook and every suite, and a rename would
// be churn for a word.
//
// 21-H1 (locked answer 6): a save no longer lands in a folder this module INVENTS. It
// lands in the folder the user is browsing, else at the library ROOT — see targetFolder.
//
// A SCENE ASSET is a .tpscene living in the Explorer as an ordinary content-hashed item, which
// is the whole design: the Explorer already gives us content addressing, thumbnails,
// folders, and — through assetfile/getasset — a pull path for a peer who does not hold
// the bytes yet. Nothing new travels on the wire for a level EXCEPT the travel trigger,
// which is an ordinary replicated node pulse: on the stamp edge EVERY peer loads the
// level itself through the existing session-apply path, locally and silently (the
// deterministic sync model — determinism IS the netcode). A replicating apply would be
// N peers broadcasting the same scene at each other.
//
// FORK 1 (locked): levels are travel-TOGETHER — one active scene per session. Per-peer
// scenes are a future roadmap on the rooms layer.
// FORK 3 (locked): game state CARRIES across travel (campaign semantics) — the level
// payload's own `game` field is EXCLUDED and the live state re-asserted after the load.
// Collectible latches are per-scene for free: the latch NODES live in the level's own
// graph, so a new level brings fresh latches while `vars` (the score) ride the carried
// singleton.
//
// Import discipline: svelte stores + sessions/explorer/assetShare/gameState. This module
// is reached from flowRuntime (the travel node) via a PRIMED DYNAMIC import only —
// sessions.js sits next to history-family modules, and a static edge from flowRuntime
// would close the TDZ cycle (the moduleSDK rule).

import { writable, get } from 'svelte/store';
import { APP_VERSION } from './version.js';
import { shareHeldAgentLines } from './agentLog';
import { sessionNow } from './sessionClock'; // 25-E: stamps another peer compares
// 36 F20: a hop claims its load before its awaits (a leaf: svelte/store only)
import { claimLoad, isLive, endLoad, loading, loadSettled } from './sceneLoader';
import { showToast, showToastById, showInfoToast, dismissToastById, peers, toastStore } from '../stores/appStore';
import { TOO_LARGE_TOAST, cannotOpenText, overShareLimitNote } from './sessionSize.js'; // 141.2: the size toast, a leaf
// R22 round 34: the adopt message names the peer who saved. `sessions.js` — which this
// module already imports — imports lockControl too, so this closes no new edge.
import { nameOf } from './lockControl';
import {
	buildSessionPayload,
	emptySessionPayload,
	exportSessionZip,
	readSessionZip,
	applySession,
	keepLook
} from './sessions';
import {
	explorerFolders,
	explorerItems,
	hiddenItems,
	createFolder,
	addItemFromBytes,
	itemByHash,
	libraryIndexAtRisk,
	itemBlob,
	deleteItem,
	setItemHidden,
	loadExplorer,
	nextCopyName,
	renameItemsWhere,
	MAX_ITEM_BYTES
} from './explorer';
// ROADMAP 22 R5 — the local half of a scene rename rewrites the LIVE Travel nodes. Both
// are leaves (flowStore is svelte/store only; nodesHandler is flowStore + appStore), so
// neither edge reaches the history family this module already keeps clear of.
import { allNodes } from '../stores/flowStore';
import { updateFlowNodeData } from './nodesHandler';
import { rewriteTravelNodes } from './sceneRename';
// 24-C3: a scene COPY is the import-a-copy rewrite (fresh id/createdAt, the new name inside
// the file) — one implementation of "the same bundle with a new identity", not a second.
// importDuplicates is a leaf (stores + explorer + fflate), so this closes no cycle.
import { sceneCopyBytes } from './importDuplicates';
import { requestAsset } from './assetShare';
import { gameState, gameStateRestore } from './gameState';
import { physicsForSignature } from './scenePhysics'; // 197-int: play.feet written out is not a change
// 21-G2: the manifest is the project's one mutable document; travel-away publishes
// the departing scene into it. connectionState answers "are we the writer".
import {
	publishSceneVersion,
	latestSceneHash,
	keepableHashes,
	autoVersionsOff,
	setVersionLabel,
	adoptSceneVersions,
	projectManifest,
	sceneEntry,
	noteSceneOpened,
	// R22 round 35: privacy's WIRE half — the outbound manifest withholds a scene marked
	// here, which is the only thing that makes the promise true for a HOST (it publishes
	// its project whole, so withholding consent alone would buy it nothing).
	setScenePrivateHere,
	isScenePrivateHere,
	manifestSceneNames,
	sendProjectManifest,
	// R5: the rename record and its two resolves
	renameProjectScene,
	resolveProjectSceneName,
	sceneRenames,
	sceneOfHash,
	projectWritten
} from './projectManifest';
import { underlaySceneNamed } from './underlays';
import { copySceneValues } from './gameStorage'; // 1.96 values-by-scene-id (a leaf)
import { sessionHost } from './connectionState';
import { peerFacts } from './inviteStore';
// loose-scenes fix: the prompt is for an EDITOR, so it stands down in play mode (see
// armSaveIntoProject). sceneStore is a leaf; sceneEntry answers "does the project know
// this exact file", which is what makes a dragged-in .tpscene loose.
import { isLocked, isVRMode, objectsGroup } from '../stores/sceneStore';
import { nodeTravelHeld, nodeTravelAsk, travelLabel } from './travelHold.js';
import { registerPerfContext } from './perf/perfMarks.js';
import { ensureGameId } from './gameIdentity.js';
import { beginPrivateOpen, privateOpenInFlight, privateLeft } from './privateHold.js'; // a leaf
import { withoutLocalObjects, noteLocalObjectsExcluded } from './objectPermissions';
import { liveSceneRoot, rebindSceneRoot, sceneCounts, saveMismatch } from './transientObjects';
import { armActions } from './askArm.js';

/** 21-G1: the name of the conventional scenes folder. It is freely renamable and
 * deletable, because it is NOT how a scene is found: `levelItems()` discovers by KIND
 * (see below), so the folder is a tidy default and never a registry.
 *
 * 21-H1: nothing lands here by default any more — only the empty-library bootstrap
 * premakes it (see `ensureScenesFolder`).
 *
 * Renamed from `Levels` in 21-G1 — the project is not only for games, and "level" is a
 * game word. An existing `Levels` folder keeps working BY CONSTRUCTION: its items are
 * ordinary kind-'scene' items, which is the only thing discovery looks at. */
export const SCENES_FOLDER = 'Scenes';

/**
 * 80a D2: the scene as a FILE sees it — drafts lifted out (objectPermissions.withoutLocalObjects).
 * A scene save lands in the library, whose bytes reach peers, so it may not carry a draft; and the
 * "has this scene changed" signature is taken the same way, or every draft edit would read as an
 * unsaved change of a file that will never hold it. @param {string} name
 * @returns {{payload: any, excluded: number}}
 */
export function filePayload(name) {
	const { result, excluded } = withoutLocalObjects(() => buildSessionPayload(name));
	return { payload: result, excluded };
}

/** the signature of the live scene as a file would hold it @param {string} name */
export function liveSceneSignature(name) {
	return sceneSignature(filePayload(name).payload);
}

/**
 * followups: does this opened file need its baseline taken from the LIVE scene? A file written by an older
 * build re-serializes with newer fields (materials) the file never held, so a baseline taken from the file
 * reads as changed the moment it opens. Same build = same fields = the file's own signature is right (and
 * saves one whole-scene serialization per open). @param {any} payload
 */
export function payloadNeedsLiveSignature(payload) {
	return payloadHoldsDrafts(payload) || payload?.appVersion !== APP_VERSION;
}

/** does a session payload carry local-only objects (a file saved before drafts were kept out)?
 * @param {any} payload */
export function payloadHoldsDrafts(payload) {
	return (payload?.objects ?? []).some((/** @type {any} */ o) => o?.object?.userData?.__localOnly === true);
}

/** Where we are: `{hash, name, signature}` after a travel or a save, null before
 * either. LOCAL on purpose — a late joiner converges on the level's CONTENT through the
 * ordinary handshake sync and simply shows no name until the next travel names one.
 * `signature` is the content identity the auto-save compares against (see sceneSignature).
 * 21-G8 fork 12: `unsaved` marks a loose .tpscene OPENED from disk — named, on screen,
 * but NOT a member of the project until the user saves it in.
 * R22 round 35: `private` marks a scene the user opened with "Edit privately" — its NAME
 * never leaves this machine and no scene content crosses in either direction. It rides
 * HERE rather than in a store of its own so that every later writer of this record clears
 * it by construction: travelling elsewhere, or `set(null)`, is leaving the private scene.
 * @type {import('svelte/store').Writable<{hash: string, name: string, signature?: string, unsaved?: boolean, adopted?: boolean, private?: boolean} | null>} */
export const currentLevel = writable(null);

/** Is this scene kept private here: marked so in this session, or open that way now (the marks end with the session,
 * the record does not)? What reopens it by itself (a version, an AI's switch, Back) opens it private again.
 * @param {string} name @returns {boolean} */
export function keptPrivate(name) {
	const at = get(currentLevel);
	return isScenePrivateHere(name) || (at?.private === true && at.name === name);
}
/**
 * Bring back what this device kept of a private scene (the autosave's copy, a saved backup): it comes back PRIVATE, whatever
 * the scene on screen is. Nothing of it is sent while it loads (the mark), and its record says private from there on.
 * @param {string} name @param {() => boolean} live is its load still the one running?
 * @param {() => Promise<boolean | null>} load true = it is on screen; null or false = it is not
 * @returns {Promise<boolean | null>} what `load` answered
 */
export async function openKeptPrivate(name, live, load) {
	const scene = String(name || 'Private scene');
	const putLookBack = keepLook();
	let takenBack = false;
	// (its own end is heard apart from the look: over a stopped open the look put back is that one's)
	const end = beginPrivateOpen(scene, live, putLookBack, () => {
		takenBack = !loading(); // cleared by a Cancel, not by a newer load's own clear
	});
	let opened = false;
	try {
		const done = await load();
		if (done) {
			if (get(currentLevel)?.private === true) privateLeft(); // the undo steps of the one it replaces stay behind
			setScenePrivateHere(scene, true);
			currentLevel.set({ hash: '', name: scene, unsaved: true, private: true });
			opened = true;
			showToast('"' + scene + '" is still private: only you see it until you share it.');
		}
		return done;
	} finally {
		end(opened);
		if (!opened) void afterStoppedOpen(end, () => takenBack);
	}
}
/** A kept copy's open stopped. A newer load that applies clears what stands of it; one that does not leaves that to us. With
 * nothing loading any more, the people here are asked for the scene they still have: the clear was this device's alone.
 * @param {(opened?: boolean) => boolean} end @param {() => boolean} takenBack */
async function afterStoppedOpen(end, takenBack) {
	const newer = loading();
	while (loading()) await loadSettled();
	const standing = end();
	if (standing) (await import('./commandsHandler.svelte')).clearSceneLocal();
	if (newer && !standing && !takenBack()) return; // the newer load's scene is on screen
	const { sameRoomOrUnknown } = await import('./peerScenes');
	// (still holding a scene = it stopped before its clear: asking then would read over there as two scenes meeting)
	if (loading() || get(objectsGroup)?.children?.length) return;
	/** @type {any} */
	const peer = get(peers);
	for (const [id, conn] of Object.entries(peer?.connections ?? {}))
		if (/** @type {any} */ (conn)?.open && sameRoomOrUnknown(id)) peer.requestFullState?.(conn);
}
/** Share is writing the record: the scene stays, it is not left */
let sharingRecord = false;
/** the private record last seen: one that goes any other way than by Share was left @type {any} */
let privateRecord = null;
currentLevel.subscribe((/** @type {any} */ v) => {
	const was = privateRecord;
	privateRecord = v?.private === true ? v : null;
	if (was && !privateRecord && !sharingRecord) privateLeft();
});

/**
 * 1.96 values-by-scene-id: WHOSE stored values a flow reads and writes — the open scene's
 * name and its manifest id. A loose file or an untitled scene has no entry, so no id, and
 * keeps the name namespace. A merge that changes the open scene's id (two peers minted
 * one each) hands this device's values on to the id that won.
 * @returns {{name: string|null, id: string|null}}
 */
export function currentSceneValueScope() {
	const at = get(currentLevel);
	const name = at?.name ?? null;
	const entry = name && !at?.unsaved ? /** @type {any} */ (get(projectManifest).scenes[name]) : null;
	const id = entry?.id ? String(entry.id) : null;
	if (name && id) {
		const was = lastValueScope;
		if (was && was.name === name && was.id !== id) copySceneValues(was.id, id, { move: true });
		if (!was || was.name !== name || was.id !== id) lastValueScope = { name, id };
	}
	return { name, id };
}
/** @type {{name: string, id: string} | null} */
let lastValueScope = null;
// 34 PF: a performance recording says which scene it was taken in (the recorder cannot import us)
registerPerfContext('scene', () => get(currentLevel)?.name || null);

/**
 * 21-G2: the CONTENT identity of a scene payload — what "has this scene changed" means.
 * The zip's own hash cannot answer it: a .tpscene embeds a fresh uuid, createdAt and a
 * re-rendered THUMBNAIL on every save, so two saves of an untouched scene hash apart.
 * This stringifies only the MEANINGFUL fields, in a fixed order. `game` is excluded on
 * purpose — travel already excludes it on load (fork 3), so a round ticking over must
 * not mint a scene version.
 * @param {any} payload @returns {string}
 */
export function sceneSignature(payload) {
	if (!payload) return '';
	const pick = {
		objects: payload.objects ?? [],
		animated: payload.animated ?? [],
		// R22 round 11: every keyed or singleton block below goes through stripStamps —
		// see it for why, and why objects/animated deliberately do not
		animations: stripStamps(payload.animations ?? {}),
		graphs: stripStamps(payload.graphs ?? {}),
		shaderGraphs: stripStamps(payload.shaderGraphs ?? {}),
		annotations: payload.annotations ?? [],
		joints: payload.joints ?? [],
		post: stripStamps(payload.post ?? null),
		environment: stripStamps(payload.environment ?? null),
		// 197-int: play.feet 'capsule' written out by a save is not a change (scenePhysics physicsForSignature)
		physics: stripStamps(physicsForSignature(payload.physics)),
		music: stripStamps(payload.music ?? null),
		// 102b-sound: a trim or a fade is scene data worth a save — keyed in only when present
		...(payload.soundEdits ? { soundEdits: payload.soundEdits } : {}),
		// 98 P1: a bake is scene data worth a save — keyed in only when present
		...(payload.bake ? { bake: stripStamps(payload.bake) } : {}),
		hud: stripStamps(payload.hud ?? null),
		// 48 S2: a sequence is scene data like the HUD — keyed in only when present, so
		// every scene without one keeps the signature an older build computed
		...(payload.sequences ? { sequences: stripStamps(payload.sequences) } : {}),
		// 56 C10/C8: a chat or a kept picture is scene data worth a save — keyed in only when present.
		// A DIGEST, not the chat: the pictures are megabytes and the signature is compared often.
		...(payload.chats ? { chats: payload.chats.map((/** @type {any} */ c) => [c.id, c.title, c.include, c.messages?.length ?? 0, c.messages?.[c.messages.length - 1]?.id ?? '', c.messages?.[c.messages.length - 1]?.text?.length ?? 0]) } : {}),
		...(payload.chatRefs ? { chatRefs: payload.chatRefs.map((/** @type {any} */ r) => r.hash) } : {}),
		// 23-A2/A4: the transport and the patch are scene data too — a tempo or a cable
		// is a change worth a save, and they take stripStamps like every block above
		// (the branch's own merge note asked for exactly this)
		transport: stripStamps(payload.transport ?? null),
		patch: stripStamps(payload.patch ?? null),
		...(payload.nodeLibrary ? { nodeLibrary: payload.nodeLibrary } : {}), // LIB-01
		// a panel made for this scene is work too; keyed in only when present, as above
		...(payload.scenePanels?.length ? { scenePanels: stripStamps(payload.scenePanels) } : {}),
		// what an embedding page may read and call. Its page list is left out: a device that never allowed a page
		// holds it back, so there it differs from the file with nobody having touched it. (The session `seed` is left
		// out for the same kind of reason: a load can roll one.)
		...(payload.embed?.events?.length || payload.embed?.values?.length
			? { embed: [payload.embed.events ?? [], payload.embed.values ?? []] }
			: {})
	};
	return JSON.stringify(pick);
}

/**
 * R22 round 11 — REPLICATION BOOKKEEPING IS NOT CONTENT, and until this existed the
 * signature called every freshly loaded scene dirty.
 *
 * MEASURED: save a scene with an environment, travel away, travel back, touch nothing —
 * and sceneSignature differed in exactly one field, `environment`, whose two values were
 * `{preset:"sunset",exposure:1,customPreset:null,lights:[],changedAt:1787721934690}` and
 * the identical object stamped 1787721946780. The stamp was the load.
 *
 * That is not a bug in the restore. Every latest-wins singleton restores by taking a
 * FRESH `Date.now()` on purpose — "a restore is an authoritative local write, so it must
 * WIN over whatever changedAt the file happens to carry", which environment, scenePhysics,
 * sceneMusic, scenePost, hudDocs and shaderGraph each say in as many words. The bug was on
 * this side: the stamp answers WHEN a block was last written, and this function asks WHAT
 * it says.
 *
 * TWO USER-VISIBLE SYMPTOMS, one cause. The reported one is the guard in the Explorer's
 * `openSceneItem`: open a scene, change nothing, double-click another, and it offered to
 * save work that did not exist. The quieter one is `publishCurrentIfChanged`, whose
 * SIGNATURE-GATED rule exists precisely so "an idle hop must not mint versions" — with the
 * stamp inside the signature, every hop through such a scene minted a ghost version.
 *
 * WHY IT CANNOT MISS A REAL EDIT: nothing moves `changedAt` on its own. It moves because
 * something else in the same block moved, and that something is still compared. Writing a
 * block back to the value it already held is a no-op, and reading it as one is right.
 *
 * WHY `objects` AND `animated` ARE LEFT ALONE — the cost rule. This runs over a
 * whole-scene serialization and those two are the megabytes in it; the blocks that carry
 * stamps are all small. Deep-copying a mesh's vertex buffer to hunt for a key it cannot
 * contain is the one thing this function may not afford. An object's `userData` is also
 * the one place a `changedAt` could legitimately BE content, since a module owns it.
 */
const VOLATILE_STAMPS = new Set([
	// the latest-wins stamp every singleton and keyed document carries
	'changedAt',
	// sceneMusic re-bases the loop PHASE to the moment of the load, for the same reason
	'startedAt'
]);

/**
 * A copy of `value` without the keys above, at any depth. Pure.
 * @param {any} value @returns {any}
 */
function stripStamps(value) {
	if (Array.isArray(value)) return value.map(stripStamps);
	if (value && typeof value === 'object') {
		/** @type {any} */
		const out = {};
		for (const key of Object.keys(value)) {
			if (VOLATILE_STAMPS.has(key)) continue;
			out[key] = stripStamps(value[key]);
		}
		return out;
	}
	return value;
}

/** Travels currently waiting on bytes or applying, keyed by hash — a re-stamped trigger
 * while a pull is in flight must not stack a second load of the same level.
 * @type {Set<string>} */
const inFlight = new Set();

/** The `Scenes` folder's id, created at the root on first use. A caller that finds an
 * existing one reuses it; a user who renamed or deleted it simply gets a fresh one, and
 * every scene they already had stays discoverable regardless.
 *
 * 21-H1: this is no longer where a save LANDS (see `targetFolder`). It survives with
 * exactly ONE caller — projectFile's "Save a scene" bootstrap, offered when the library
 * is completely empty — because that path is the one place where inventing a starting
 * structure is worth more than the never-invent-a-folder rule. */
export async function ensureScenesFolder() {
	await loadExplorer();
	const existing = get(explorerFolders).find(
		(/** @type {any} */ f) => f.name === SCENES_FOLDER && !f.parentId
	);
	if (existing) return existing.id;
	const folder = createFolder(SCENES_FOLDER, null);
	return folder?.id ?? null;
}

/**
 * 21-G9: WHERE a save lands. The caller may name a folder — the Explorer passes
 * whatever the user is looking at — and it is honoured only when it is a REAL library
 * folder: the activeFolder store also holds pseudo locations (`prefabs`, `packs`,
 * `pack:<name>`, `scene…`) that hold no items of ours, and a stale id survives a folder
 * being deleted.
 *
 * 21-H1 (locked answer 6): anything that fails that test now falls back to the library
 * ROOT — `null` — and NOT to a premade `Scenes` folder. A scene lands where you are
 * looking, or at the root; the app never invents a folder to put your work in. The one
 * deliberate exception is the rule-5 BOOTSTRAP (projectFile's "Save a scene" action for
 * a completely empty library), which is the sole remaining caller of
 * `ensureScenesFolder` — there, a starting structure beats the purity of this rule
 * because "the root" is not a place a first-time user recognises.
 * @param {string|null} [folderId] @returns {Promise<string|null>}
 */
async function targetFolder(folderId) {
	const id = typeof folderId === 'string' ? folderId.trim() : '';
	if (id) {
		await loadExplorer();
		if (get(explorerFolders).some((/** @type {any} */ f) => f.id === id)) return id;
	}
	return null;
}

/**
 * 21-G1: every scene on offer, discovered BY KIND — an item of kind 'scene' (a
 * .tpscene), wherever in the library it happens to live. There is deliberately NO
 * folder filter: the folder-name convention made the folder load-bearing, so renaming
 * it (or dragging a scene into `Prototypes/`) silently emptied the travel picker. The
 * extension test is the fallback for an item stored before the 'scene' kind existed —
 * both answer the same question, "is this file a scene".
 */
export function levelItems() {
	return get(explorerItems).filter(
		(/** @type {any} */ item) =>
			item.kind === 'scene' || /\.tpscene$/i.test(String(item.name ?? ''))
	);
}

/**
 * 21-G7 fork 10 — FOLD one scene's old versions onto the hidden shelf. After a publish
 * the manifest names the whole history; everything in it except the POINTER stops being
 * a card in the library and becomes a row in Version history instead. The bytes and the
 * blobs are untouched, so travel-by-hash, the .tp export and a peer's assetShare pull
 * all still find them (itemByHash searches both shelves).
 *
 * The G2 behaviour minted one visible .tpscene per save, so a scene edited five times
 * showed five identical-looking cards and no way to tell which one the project meant —
 * which is the whole reason this exists.
 *
 * It reconciles BOTH directions, because the pointer moves BACKWARDS as well: restoring
 * an older version makes a hidden record the current one, and a scene whose only card
 * sits on the hidden shelf is a scene that has vanished from the library.
 *
 * 21-I1 — THE REPORTED BUG: this used to fold only hashes the HISTORY names, so an item
 * the manifest never recorded stayed a visible card FOREVER — a save from before the
 * manifest existed, a viewer's save (publishSceneVersion refuses those), anything where
 * the publish returned false. A clean profile keeps one card through three saves and a
 * reload; a long-lived one grows a shelf of twins. So the fold is by NAME as well:
 * an item CALLED `<scene>.tpscene` which is not the pointer is an old version of that
 * scene, whether or not the document ever heard of its hash.
 *
 * And folding alone would be worse than the bug — it would hide bytes into a place with
 * no door, since Version history lists the HISTORY. So every such orphan is ADOPTED into
 * the history first (see adoptSceneVersions for where it lands and why the pointer may
 * not move), and only then folded. Both shelves are scanned: an orphan already hidden by
 * an earlier build of this sweep is exactly the doorless case.
 * @param {string} name @returns {number} how many items changed shelf
 */
export function hideOldVersions(name) {
	const scene = String(name ?? '').trim();
	const entry = get(projectManifest).scenes[scene];
	if (!entry) return 0;
	const pointer = entry.history[entry.history.length - 1];
	const fileName = levelFileName(scene);
	const known = new Set(entry.history);
	// orphans on EITHER shelf, oldest first — `createdAt` is the only ordering signal an
	// item the document never recorded can offer (deterministic tie-break on the hash,
	// because two saves inside one millisecond must not order differently on two peers)
	// THE WHOLE NAME-BASED SWEEP IS WRITER-ONLY, and the gate lives HERE because
	// projectManifest is a leaf that may not import connectionState.
	//
	// Matching by NAME is a migration of YOUR OWN library against YOUR OWN project. It is
	// not evidence that two machines' files are the same scene, and on a joiner it gets
	// both halves wrong at once. ADOPTION would file your unrelated `Arena.tpscene` into
	// the HOST's Arena history and broadcast it, so travelling to that version loads a
	// world nobody in the room has seen. And FOLDING is no safer: a joiner that has not
	// pulled the host's Arena bytes holds only its OWN file, so the sweep hides the one
	// copy it has — measured, and it left the library with zero Arena cards. Local data
	// must never disappear because a REMOTE document happened to name a scene the same.
	//
	// So a joiner does exactly what it did before 21-I1: the HISTORY-based fold below,
	// which only ever touches hashes the shared document itself names. The by-name
	// migration runs when you are the writer — which is every solo user, and the case the
	// reported bug actually came from.
	const writer = get(sessionHost) === null;
	const orphans = writer
		? [...get(explorerItems), ...get(hiddenItems)]
				.filter(
					(it) =>
						it.name === fileName &&
						it.hash !== pointer &&
						!known.has(it.hash) &&
						// loose-scenes fix (bug 1, second half): NOT a file the user imported.
						// Matching by name is a migration of the app's OWN old saves against the
						// app's OWN project, and two .tpscene files a user dragged in
						// independently are not versions of one scene just because they share a
						// name — folding them hid one of them with no warning, which is the
						// reported "a file disappeared" half of this bug. The stamp's ABSENCE
						// means "this app minted it", so the 21-I1 migration is untouched for
						// every profile that already has duplicates to migrate.
						!it.imported
				)
				.sort(
					(a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || String(a.hash).localeCompare(b.hash)
				)
		: [];
	if (orphans.length) adoptSceneVersions(scene, orphans.map((it) => it.hash));
	// re-read: adoption committed a new document, and `older` must reflect it
	const after = get(projectManifest).scenes[scene] ?? entry;
	const older = new Set(after.history.filter((h) => h !== pointer));
	// an adoption that was REFUSED — a viewer (fork 3), or a joiner under the gate above —
	// would leave its orphans unfolding on every sweep, so fold them by NAME regardless:
	// one card per scene is a local truth even when the document write is not ours
	for (const it of orphans) older.add(it.hash);
	let moved = 0;
	for (const item of [...get(explorerItems)])
		if (older.has(item.hash) && setItemHidden(item.id, true)) moved++;
	for (const item of [...get(hiddenItems)])
		if (item.hash === pointer && setItemHidden(item.id, false)) moved++;
	return moved;
}

/**
 * THE MIGRATION (and the ongoing invariant): fold every manifest scene at once. Run
 * after boot, and again whenever a manifest lands from a peer or a .tp import — a
 * project that arrives with five versions of one scene must not unfold five cards.
 * Idempotent and cheap: it only ever moves items that are visible and stale.
 * @returns {Promise<number>} how many items were folded away
 */
export async function foldSceneVersions() {
	await loadExplorer();
	let folded = 0;
	for (const name of Object.keys(get(projectManifest).scenes)) folded += hideOldVersions(name);
	return folded;
}

// REPORTED (release check): the toast "stays even when I do open another scene". Two
// leaks made that true: `onNextDirty` RETURNS an unsubscribe nobody kept, so every open
// stacked another armed one-shot (each firing later with ITS scene name); and once
// shown, a sticky info toast lives until `dismissToastById` - which only the button
// pressed. The app's own convention (the Toasts.svelte mirrors) is that a sticky
// prompt REFLECTS state and dismisses when the state stops being true. So: a new arm
// SUPERSEDES the old one (disarm + dismiss), and a shown toast watches `currentLevel`
// and goes the moment the open scene is no longer the unsaved scene it describes -
// another open, a save into the project, a project open clearing the level.
let disarmSaveIntoProject = /** @type {null | (() => void)} */ (null);
let unwatchSaveIntoProject = /** @type {null | (() => void)} */ (null);
let saveIntoProjectArmToken = 0;
/** Is the save-into-project one-shot ARMED right now? Read-only, for the debug hook:
 * the arm is a 1.5s timer, so a suite that edits after a FLAT wait races it under
 * load - the documented wait-on-the-thing rule needs a thing to wait on. */
export function saveIntoProjectArmed() {
	return !!disarmSaveIntoProject;
}
/**
 * 21-G8 fork 12, EXTRACTED here in the loose-scenes fix so both ways of arriving at a
 * loose scene share one path. It used to live in fileHandler and serve only "a .tpscene
 * opened off disk"; travel to a file the project does not name is the same state, and
 * re-deriving the offer at a second call site is how two of them drift apart.
 *
 * Arms a ONE-SHOT: on the user's first real edit, offer to save this scene into the
 * project. It stands down while PLAYING — a travel node hopping between frozen library
 * scenes is not somebody authoring, and an info toast about project membership in the
 * middle of a game is noise with no action behind it.
 * @param {string} name the scene's name, which is the manifest key it would be saved under
 * @returns {Promise<void>}
 */
export async function armSaveIntoProject(name) {
	const scene = String(name ?? '').trim();
	// every open lands here before anything is armed for it, so this is the one spot
	// that can retire whatever the PREVIOUS open left behind - armed or already shown
	disarmSaveIntoProject?.();
	disarmSaveIntoProject = null;
	unwatchSaveIntoProject?.();
	unwatchSaveIntoProject = null;
	dismissToastById('save-into-project');
	const token = ++saveIntoProjectArmToken;
	if (!scene) return;
	if (get(isLocked) === true) return;
	const { onNextDirty } = await import('./autosave');
	// arm AFTER the load settles — applying a session storms markDirty, and the prompt is
	// about the user's first edit, not about the load's own store pokes
	setTimeout(() => {
		// a second open inside this window already superseded us
		if (token !== saveIntoProjectArmToken) return;
		if (get(isLocked) === true) return;
		disarmSaveIntoProject = onNextDirty(() => {
			disarmSaveIntoProject = null;
			if (token !== saveIntoProjectArmToken) return;
			// travel does not come through armSaveIntoProject, so an armed one-shot can
			// outlive the scene that armed it and fire on the FIRST edit somewhere else -
			// about a scene no longer open. Show only what is true right now.
			const at = get(currentLevel);
			if (at?.name !== scene || !at?.unsaved) return;
			showInfoToast(
				'save-into-project',
				'"' + scene + '" is not part of your project yet: your edits live only in the autosave.',
				[
					{
						label: 'Save into project',
						action: () => {
							void saveSceneAsLevel(scene);
							dismissToastById('save-into-project');
						}
					}
				]
			);
			// the mirror half. Inside a function, not at module eval, so the TDZ rule for
			// module-level subscribes does not apply; the synchronous first call sees the
			// scene still open and does nothing.
			unwatchSaveIntoProject = currentLevel.subscribe((at) => {
				if (at?.name === scene && at?.unsaved) return;
				dismissToastById('save-into-project');
				unwatchSaveIntoProject?.();
				unwatchSaveIntoProject = null;
			});
		});
	}, 1500);
}

/** @param {string} name a scene name, filesystem-safe enough for an item name */
function levelFileName(name) {
	const base = String(name ?? '').trim() || 'Scene';
	return /\.tpscene$/i.test(base) ? base : base + '.tpscene';
}

/**
 * REPORTED (bug 1): rename the FILE of the scene you are standing in, edit, then
 * save - and the save landed under the OLD name, minting a second .tpscene beside
 * the renamed one. `currentLevel.name` is the manifest key every save and publish
 * reads, and nothing carried a file rename into it.
 *
 * Scoped to a LOOSE scene on purpose (locked answer: the scene is primary and files
 * follow). For a loose file there is no manifest entry to protect and the file IS
 * the scene's only identity, so the rename is the rename. For a scene the project
 * DOES name, renaming its file must not rekey the document behind the user's back -
 * that is the header rename, and it belongs with the shared-library work.
 * @param {string} hash the renamed item's content hash
 * @param {string} fileName its new name @returns {boolean} did the open scene move
 */
export function renameOpenLooseScene(hash, fileName) {
	const at = get(currentLevel);
	if (!at?.unsaved || at.hash !== String(hash ?? '')) return false;
	const next = levelSceneName(fileName);
	if (!next || next === at.name) return false;
	// the SIGNATURE is content identity and the content did not change, so it rides
	// across unchanged - renaming a scene must not make it look edited
	underlaySceneNamed(at.name, next);
	currentLevel.set({ ...at, name: next });
	return true;
}

/**
 * 21-I1 — the inverse: the scene NAME an item file name stands for. The Version history
 * panel needs it for a scene the manifest has no entry for yet (a New scene…, a viewer's
 * save): without it the panel derived its name only from `sceneOfHash` and rendered
 * NOTHING at all, which is an empty pane where "Save version…" belongs.
 * @param {string} fileName @returns {string}
 */
export function levelSceneName(fileName) {
	return String(fileName ?? '')
		.trim()
		.replace(/\.tpscene$/i, '');
}

/**
 * Save the CURRENT scene as a level asset: the existing .tpscene bundle (session.json +
 * the scene's binary assets), content-hashed into the Levels folder. The author's
 * workspace (open edit session, selection) is STRIPPED — a level is a place to travel
 * to, not a resume point.
 * @param {string} name
 * @param {string|null} [folderId] 21-G9: land it HERE when it is a real library folder
 *   (the Explorer's active folder); 21-H1: the library ROOT otherwise
 * @param {{label?: string, consent?: boolean, prune?: boolean, facts?: any}} [opts] `facts`: an object that takes
 *   what the save wrote (objectCount, onScreen, drafts, transient, bytes, mismatch, refused). 21-G7: `label` NAMES this version in
 *   the history panel (the manual "Save version…" path); absent = "Auto".
 *   R22 round 33: `consent: false` withholds the C4 publish consent — see below. Absent
 *   means consent, so every existing caller is byte-identical.
 *   `prune: false` keeps the scene's older versions (a save a peer asked for).
 * @returns {Promise<{id: string, hash: string, name: string}|null>}
 */
export async function saveSceneAsLevel(name, folderId = null, opts = {}) {
	const target = await targetFolder(folderId);
	// 36-community (C4): a deliberate save gives the scene its permanent game id (forks a remix)
	ensureGameId();
	// the stores read the root the renderer draws, before anything is serialized
	rebindSceneRoot();
	// REPORTED: read where we WERE before the save moves us: a LOOSE scene is about to
	// become a project scene, and its source file is the only record of what it looked
	// like before this save. Read HERE, with the content: another scene can open while the file is written.
	const cameFrom = get(currentLevel);
	// 80a D2: a scene save is a file — drafts stay out of it, said once
	const { payload: built, excluded } = filePayload(String(name ?? '').trim() || 'Scene');
	const payload = /** @type {any} */ (built);
	// the save guard: a file that would hold NOTHING while the scene shows objects is never written (it would
	// replace the scene's newest version with an empty one and still read as saved); `opts.facts` takes the counts
	const counts = sceneCounts(liveSceneRoot());
	const mismatch = saveMismatch(Number(payload.count ?? 0), counts);
	if (opts.facts) Object.assign(opts.facts, { objectCount: Number(payload.count ?? 0), onScreen: counts.live, drafts: counts.drafts, transient: counts.transient, mismatch: mismatch?.text ?? null });
	if (mismatch?.empty) {
		if (opts.facts) opts.facts.refused = mismatch.text;
		showToast('Not saved: ' + mismatch.text);
		noteLocalObjectsExcluded(excluded);
		return null;
	}
	noteLocalObjectsExcluded(excluded);
	delete payload.workspace;
	// 56 C10: the scene's OWN file keeps every chat (a download of it later is a door and filters)
	/** @type {Awaited<ReturnType<typeof exportSessionZip>>} */
	let bytes;
	try {
		bytes = await exportSessionZip(payload, { assets: true, packs: false, flow: true, chats: 'all' });
	} catch (e) {
		// 141.2: a scene past V8's string limit (~512 MB of JSON) throws a RangeError while the
		// zip stringifies it. Too long to write IS too large: the same toast as every session
		// save, null (not saved), and nothing written or replaced. Any other fault still throws.
		if (!(e instanceof RangeError)) throw e;
		showToast(TOO_LARGE_TOAST);
		return null;
	}
	const item = await addItemFromBytes(
		bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
		levelFileName(payload.name),
		target
	);
	if (!item) return null;
	if (opts.facts) opts.facts.bytes = bytes.byteLength;
	// saved here, and over what a peer or a publish takes: said now, not found out by the peer who never gets it
	const overLimit = overShareLimitNote(bytes.byteLength, MAX_ITEM_BYTES);
	if (overLimit) showToast(overLimit);
	// saved, but short of what the scene shows for no known reason: said, never silent
	if (mismatch?.unexplained) showToast('Check this save: ' + mismatch.text);
	// R22 ROUND 35 — A SAVE IS NOT A PUBLISH WHILE THE SCENE IS PRIVATE, and this is the one
	// `currentLevel` writer that deliberately CARRIES the flag forward rather than clearing
	// it. Every other writer clearing it is right: travelling elsewhere is leaving. Saving is
	// not. "Edit privately" promises the scene stays on this machine until the user says
	// otherwise, and the routes into this function include the unsaved-changes guard's own
	// "Save and open" — so a save that published would break the promise as a SIDE EFFECT of
	// an unrelated dialog, which is the worst way for a privacy rule to fail.
	//
	// It survives a rename (Save as) too, and marks the NEW name private: the same argument,
	// since the session has never heard of that name either. Leaving private mode is the
	// explicit act — Share with the session, granting access, or travelling away.
	const staysPrivate = cameFrom?.private === true;
	if (staysPrivate) setScenePrivateHere(payload.name, true);
	// 21-G2: a manual save IS a version — the manifest pointer moves with it (refused
	// for viewers inside publishSceneVersion; the local item exists either way)
	// C4: saving IS the consent to publish, and it has to be recorded BEFORE the write —
	// publishSceneVersion commits, and a commit is a broadcast, so consent given after it
	// scopes out the very version it was meant to release and nothing sends again until
	// the next manifest write. (Measured: the host's document stayed without the scene.)
	//
	// R22 round 33 — WITH ONE EXCEPTION, and it is the exception that proves the rule.
	// "Save scene & connect" saves in order to LEAVE the scene behind and join somebody
	// else's world clean. That is not the act of publishing it to the room ("it should not
	// share any changes unless I choose"), so the connect decision passes `consent: false`
	// and the name stays out of `outboundManifest`'s scope. The version is still written
	// locally, and saving it again — deliberately, later — is consent like any other save.
	// R22 round 35: `staysPrivate` is the third way to decline consent, and it declines it
	// for the same reason the two above do — the version is still written LOCALLY, and the
	// manifest mark keeps its name out of every outbound document until the user shares.
	if (opts.consent !== false && !staysPrivate) noteSceneOpened(payload.name);
	// 49 J2: a save made to LEAVE (consent: false) is the joiner's own project — it records the
	// version even while a cloud joiner already reads as the session's viewer (sent nowhere then)
	publishSceneVersion(payload.name, item.hash, { own: opts.consent === false });
	// R22 round 34 — A SAVE NAMES THE ROOM. After the manifest publish above: a peer that
	// takes the name and goes looking for the scene must find its history already there,
	// and PeerJS conns are ordered, so "after" here is "after" over there too.
	//
	// R22 ROUND 36 (rooms) — AND BEFORE OUR OWN ROW MOVES. This used to run last, after
	// `currentLevel.set` below had already published `atscene` with the new name. Under the
	// only-on-evidence gate that was harmless (an unnamed room-mate gated nothing); under
	// the resolver it is fatal twice over: `broadcast` reads US as already elsewhere from
	// everybody still standing in the room we are naming and withholds the message, and a
	// receiver that did get it would drop it for the same reason. So the room is TOLD FIRST,
	// while our row still says we are in it, and only then do we move — the receivers see
	// manifest -> sceneadopt -> atscene, in that order, on one ordered conn. Measured before
	// the reorder: scene-adopt's headline red, `told: 0`, the host never took the name.
	// …and only while that scene is still the one on screen: one opened meanwhile keeps its own name
	const announced = stillAt(cameFrom) ? await announceSceneName(cameFrom, payload.name, item.hash, opts) : { told: 0, note: '' };
	// a first name, or a new one for a scene not saved yet. Saved under a second name, the first keeps its own images
	if (stillAt(cameFrom) && (!cameFrom?.name || cameFrom.unsaved)) underlaySceneNamed(cameFrom?.name ?? '', payload.name);
	if (stillAt(cameFrom))
		currentLevel.set({
			hash: item.hash,
			name: payload.name,
			signature: sceneSignature(payload),
			...(staysPrivate ? { private: true } : {})
		});
	// ADOPT THE FILE WE CAME FROM. Reported as: open a dragged-in cube.tpscene, rename
	// it, move something, then save — and a SECOND cube2.tpscene appeared beside the
	// first. Both cards were real and different (the save is a new version), but the
	// source was left OUTSIDE the history, so the one-card-per-scene invariant could
	// not apply to it: `hideOldVersions` folds by name and deliberately skips imported
	// files, because two files a user dragged in independently are not versions of one
	// scene. This one is not a stranger — it is literally the scene we are standing in,
	// and `currentLevel.hash` says so, which is the signal the by-name sweep never has.
	//
	// Adopting it (rather than clearing its `imported` stamp) is what keeps both rules
	// true at once: the file becomes version 1 of this scene, the fold hides it because
	// the HISTORY now names it, and Version history gives those bytes a door. Nothing is
	// deleted, and a scene saved from nowhere adopts nothing.
	if (cameFrom?.unsaved && cameFrom.hash && cameFrom.hash !== item.hash && itemByHash(cameFrom.hash))
		adoptSceneVersions(payload.name, [cameFrom.hash]);
	if (opts.label) setVersionLabel(payload.name, item.hash, opts.label);
	// 21-G7: one visible card per scene name — the pointer we just wrote
	hideOldVersions(payload.name);
	await projectWritten();
	// dataloss-index: the Library index did not take this save (it retries): old versions keep
	// their bytes, and the toast does not call the scene saved in the Library until it is
	if (libraryIndexAtRisk()) {
		showToast(
			'Scene saved in this tab, but the Library could not record it yet. It will try again: keep this tab open until it does.'
		);
		return item;
	}
	if (opts.prune !== false) pruneSceneVersions(payload.name);
	showToast(
		'Scene saved: ' + payload.name + ' (' + (payload.count ?? 0) + ' objects, ' + sizeText(bytes.byteLength) + ')' + announced.note
	);
	return item;
}

/** a file size for the save toast @param {number} n */
function sizeText(n) {
	return n < 1024 ? n + ' B' : n < 1024 * 1024 ? Math.round(n / 1024) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB';
}

/**
 * 21-G7 fork 13 — the MANUAL "Save version…": an ordinary save that carries a name you
 * chose. It is deliberately the same write path (there is no second kind of version),
 * and it works even with auto-versions switched off, because it is the user asking.
 * @param {string} name @param {string} label
 */
export async function saveSceneVersion(name, label) {
	// REPORTED: saving a version of a scene that lived in a subfolder put the new file at
	// the ROOT — and since the new version becomes the pointer, and the pointer is the one
	// visible card, the scene appeared to MOVE there. The cause was this call passing
	// `null`, which since 21-H1 means "the library root" (locked answer 6 retired the
	// invented `Scenes` folder). A version is not a new scene: it belongs beside the
	// version it supersedes, which is the rule the travel-away write-back already used.
	return saveSceneAsLevel(name, sceneFolderOf(name), { label: String(label ?? '').trim() });
}

/** Is the scene on screen still the one a save began with? (a file takes time to write, and another scene can open)
 * @param {any} from the level as it was when the save read its content */
function stillAt(from) {
	const now = /** @type {any} */ (get(currentLevel));
	return now === from || ((now?.hash ?? '') === (from?.hash ?? '') && (now?.name ?? '') === (from?.name ?? ''));
}

/**
 * 21-I: WHERE this scene's files live — the folder a NEW VERSION of it belongs in.
 *
 * The pointer's own folder when this machine holds those bytes, else the newest older
 * version it still holds: a PRUNED pointer (fork 4 drops local bytes, never history) must
 * not send the next save to the root, which is the same "the app moved my files" surprise
 * one step removed. Null — the library root — only when no file of this scene is here at
 * all, which is the honest answer then.
 * @param {string} name @returns {string|null}
 */
function sceneFolderOf(name) {
	const entry = get(projectManifest).scenes[String(name ?? '').trim()];
	if (!entry) return null;
	for (let i = entry.history.length - 1; i >= 0; i--) {
		const item = itemByHash(entry.history[i]);
		if (item) return item.folderId ?? null;
	}
	return null;
}

/**
 * 21-G2 THE TRAVEL-AWAY AUTO-SAVE (fork 9): leaving a scene publishes the departing
 * scene to a NEW hash so edits survive round trips — the reported case: build in a new
 * scene, hop away and back, the objects were gone, because file-based travel had no
 * write-back. Three deliberate rules:
 *
 *   WRITER-ONLY. Every peer runs travel, but a .tpscene embeds a fresh uuid/createdAt/
 *   thumbnail per save, so N peers saving identical CONTENT would mint N different
 *   HASHES and spam the history with ghosts. One peer speaks for the session — the
 *   HOST (`sessionHost === null`, the F3 abandon-watch rule), which is also every solo
 *   user. Other peers pull the new hash by content when they travel back.
 *
 *   SIGNATURE-GATED. An idle hop must not mint versions, and the zip hash cannot tell
 *   idle from edited (see sceneSignature). Compare content identity, not bytes.
 *
 *   NAMED-ONLY. A scene that has never been saved or travelled to has no name to file
 *   a version under — inventing one would opt the user into the project machinery
 *   uninvited. The ordinary autosave still protects that scene locally.
 *
 * 21-G7 extracted this out of the travel path so RESTORE can share it verbatim: taking
 * a checkpoint before loading an older version is the same act, under the same three
 * rules, and re-deriving them at a second call site is how they drift apart. It also
 * gained a fourth gate — `keepVersionsSetting === 0` means "don't cut versions behind
 * my back", and this is the only place that cuts one unasked.
 * @param {{force?: boolean}} [opts] `force` = the user asked (a restore checkpoint),
 *   so the auto-versions-off gate does not apply
 * @returns {Promise<boolean>} did a version get published
 */
export async function publishCurrentIfChanged(opts = {}) {
	const at = get(currentLevel);
	if (!at?.name) return false;
	// 21-G8 fork 12: a loose .tpscene opened from disk carries a name but is NOT a
	// project member — publishing it on travel-away would add it to the project
	// uninvited. The user was offered "Save into project" on their first edit; until
	// they take it, this scene has the protection an unnamed scene has (the autosave).
	if (at.unsaved) return false;
	// R22 round 35: a PRIVATE scene gets the protection an unsaved one has, and for the same
	// reason one line up — this is an AUTOMATIC publish, and automatic is exactly what a
	// scene the user has declared private may not be. It calls `noteSceneOpened` below, so
	// without this a private HOST travelling away would consent to its own secret. The
	// ordinary autosave still protects the work.
	if (at.private) return false;
	// …and one still half loaded on screen is not this scene's content
	if (privateOpenInFlight()) return false;
	if (get(sessionHost) !== null) return false; // not the writer
	// 55 (41): an AI agent's page is never the writer — a host-less agent (its host left) would otherwise
	// read as one and publish a version of a scene it was only helping with
	if (!peerFacts.mayBeAuthority()) return false;
	if (!opts.force && autoVersionsOff()) return false; // fork 10: auto-versions off
	rebindSceneRoot();
	/** @type {any} */
	let payload = null;
	try {
		payload = filePayload(at.name).payload; // 80a D2: an auto-version is a file too (silent: nobody asked)
	} catch {
		return false;
	}
	delete payload.workspace;
	const signature = sceneSignature(payload);
	if (signature === at.signature) return false; // untouched since its hash — no ghost versions
	// the manual save's guard: a file that would hold nothing while the scene shows objects never becomes its newest version
	const mismatch = saveMismatch(Number(payload.count ?? 0), sceneCounts(liveSceneRoot()));
	if (mismatch?.empty) {
		showToast('Not saved: ' + mismatch.text);
		return false;
	}
	// 21-H1: a NEW VERSION of a scene belongs beside the version it supersedes — the
	// folder the pointer's item lives in, whatever that is, and the library ROOT when
	// this machine does not hold those bytes. It used to premake `Scenes`, which is
	// exactly the invented folder locked answer 6 retires: an automatic write-back is
	// the last thing that should be moving a user's files around.
	// 21-I: `sceneFolderOf` is the fallback for a PRUNED pointer — without it a scene whose
	// current bytes were pruned locally sent its next auto-version to the root as well.
	const pointerItem = itemByHash(at.hash);
	const folderId = await targetFolder(
		pointerItem ? pointerItem.folderId ?? null : sceneFolderOf(at.name)
	);
	const bytes = await exportSessionZip(payload, { assets: true, packs: false, flow: true, chats: 'all' }); // 56 C10
	const item = await addItemFromBytes(
		bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
		levelFileName(at.name),
		folderId
	);
	if (!item) return false;
	// C4, and BEFORE the publish for the reason saveSceneAsLevel spells out: an
	// auto-published version is still this peer's own edit to this scene, so it carries
	// the same consent a manual save does. Belt and braces beside the writer gate above —
	// only the host reaches here today, and a host publishes whole anyway.
	noteSceneOpened(at.name);
	const published = publishSceneVersion(at.name, item.hash);
	if (published) {
		// where we ARE is now this hash and this content — so a second call (travel runs
		// this too, right after a restore checkpoint) has nothing left to publish
		if (stillAt(at)) currentLevel.set({ hash: item.hash, name: at.name, signature });
		hideOldVersions(at.name);
		// dataloss-index: never delete old bytes while the index that names the new one is unwritten
		if (!libraryIndexAtRisk()) pruneSceneVersions(at.name);
	}
	return published;
}

/**
 * 21-G7 fork 13 — RESTORE an older version: nothing is ever destroyed by going back.
 *   1. CHECKPOINT the current scene ONLY if it changed since its own version (forced —
 *      you asked, so the auto-versions setting does not get to lose your unsaved work;
 *      `publishCurrentIfChanged` is already a no-op for an untouched scene),
 *   2. load the old version here. 1.99: restore is LOAD ONLY — it no longer re-appends
 *      the old hash as the newest version (that ate the keep-10 window: two restores
 *      cost two rows). A new version appears when you change something and save.
 * @param {string} name @param {string} hash @returns {Promise<boolean>}
 */
export async function restoreSceneVersion(name, hash) {
	const scene = String(name ?? '').trim();
	const key = String(hash ?? '').trim();
	if (!scene || !key) return false;
	try {
		await publishCurrentIfChanged({ force: true });
	} catch {}
	// an earlier version of a scene kept private is as private as the one it replaces
	const loaded = await travelToLevel(key, scene, { private: keptPrivate(scene) });
	if (!loaded) return false;
	hideOldVersions(scene);
	showToast('Restored an earlier version of ' + scene + '. Save to keep it as the newest.');
	return true;
}

/**
 * 21-G2 fork 4: prune LOCAL BYTES of old versions — the newest KEEP_VERSIONS plus every
 * pin stay; a hash that another scene's history still wants to keep is left alone. The
 * MANIFEST keeps the full list either way: pruning is about disk, never history.
 * @param {string} name
 */
export function pruneSceneVersions(name) {
	const m = get(projectManifest);
	const entry = m.scenes[String(name ?? '').trim()];
	if (!entry) return 0;
	const keep = keepableHashes(name);
	// a hash may appear in ANOTHER scene's keep set (a duplicated level) — respect it
	const keptElsewhere = new Set();
	for (const other of Object.keys(m.scenes))
		if (other !== name) for (const h of keepableHashes(other)) keptElsewhere.add(h);
	let dropped = 0;
	for (const hash of entry.history) {
		if (keep.has(hash) || keptElsewhere.has(hash)) continue;
		const item = itemByHash(hash);
		if (!item) continue;
		void deleteItem(item.id);
		dropped++;
	}
	return dropped;
}

/**
 * ROADMAP 22 R5 — THE LOCAL HALF OF EVERY SCENE RENAME, on every peer, off the document.
 * Fork 3 (locked): the scene is primary and its files follow. For each record the
 * manifest carries, resolved to where the name points NOW:
 *   · the scene's files (both shelves, by hash AND old name) take the new name;
 *   · the scene we are standing in, if it is that scene, takes it too (signature kept —
 *     a rename is not an edit, the `renameOpenLooseScene` rule);
 *   · every LIVE Travel node naming it is rewritten LOCALLY — never sent. Each peer
 *     rewrites its own graphs from the same replicated record, so they agree by
 *     construction (the travel node's own deterministic model), and a peer in another
 *     scene — which the room gate would never hand a `nodedata` to — is covered too.
 * IDEMPOTENT by construction, which is what lets it run on every manifest change and
 * after every scene load instead of exactly once: nothing here needs to remember what
 * it has already done. Graphs in FILES ON DISK are not touched; `travelToScene` resolves
 * a stale name at fire time, and a file that is loaded runs this on arrival.
 * @returns {number} how many things moved
 */
export function applySceneRenames() {
	/** was the open scene without edits before anything here touched it? @type {boolean | null} */
	let clean = null;
	const renames = sceneRenames();
	let touched = 0;
	let rewrote = 0;
	for (const from of Object.keys(renames)) {
		const to = resolveProjectSceneName(from);
		if (to === from) continue;
		underlaySceneNamed(from, to);
		const line = sceneEntry(to)?.history ?? [];
		if (line.length) touched += renameItemsWhere(line, levelFileName(from), levelFileName(to));
		const at = get(currentLevel);
		// standing in it: an adopted identity carries no hash and follows the name; a
		// loaded file follows only when its bytes ARE the renamed line — a loose file that
		// merely shares the old name is a different scene and keeps it
		if (at?.name === from && (!at.hash || line.includes(at.hash))) {
			currentLevel.set({ ...at, name: to });
			touched++;
		}
		const patches = rewriteTravelNodes(allNodes(), from, to, line);
		if (patches.length && clean === null) {
			try {
				clean = liveSceneSignature(get(currentLevel)?.name ?? '') === get(currentLevel)?.signature;
			} catch {
				clean = false;
			}
		}
		for (const p of patches) {
			updateFlowNodeData(p.id, p.data, p.graphId);
			touched++;
			rewrote++;
		}
	}
	// A rewritten node is a CHANGE to the open scene's graph, so the dirty check would
	// honestly read "differs from the saved version" — and a rename must not leave the
	// scene looking edited (the renameOpenLooseScene rule: the SIGNATURE is content
	// identity). Re-stamp it from what is on screen now: the rewrite is deterministic from
	// the replicated record, so a file that still says the old name is brought up to date
	// the moment it loads, and nothing here needs saving. One whole-scene serialization,
	// paid once per rename that touched a node — the same price an editing session pays.
	// Only a scene that HAD no edits: one with unsaved work keeps saying so.
	if (rewrote && clean) {
		const at = get(currentLevel);
		if (at?.name && typeof at.signature === 'string') {
			try {
				currentLevel.set({ ...at, signature: liveSceneSignature(at.name) });
			} catch {}
		}
	}
	return touched;
}

/**
 * ROADMAP 22 R5 — RENAME A SCENE (the header's double-click, the card menu). Two cases:
 * a PROJECT scene rekeys the document (replicated — the record rides the manifest and
 * every peer applies the local half above), while a LOOSE file's rename is just the
 * file's rename plus the name of the open scene, the inverse of `renameOpenLooseScene`
 * and the other half of fork 3's "renaming a loose file just renames the file".
 * A taken name is refused: a scene may not become a version of an unrelated one.
 * @param {string} from @param {string} to
 * @returns {{ok: boolean, reason: string}}
 */
export function renameScene(from, to) {
	const a = levelSceneName(from);
	const b = levelSceneName(to);
	if (!a || !b) return { ok: false, reason: 'invalid' };
	if (a === b) return { ok: true, reason: 'same' };
	// a change of CASE only is the same key to `sceneNameTaken` and a real rename to a person
	if (a.toLowerCase() !== b.toLowerCase() && sceneNameTaken(b)) {
		showToast('A scene called "' + b + '" already exists: choose another name');
		return { ok: false, reason: 'taken' };
	}
	if (sceneEntry(a)) {
		const verdict = renameProjectScene(a, b);
		if (verdict === 'viewer') showToast('Only an editor can rename a project scene');
		else if (verdict !== 'ok') showToast('Could not rename "' + a + '" (' + verdict + ')');
		if (verdict !== 'ok') return { ok: false, reason: verdict };
		applySceneRenames();
		showToast('Renamed "' + a + '" to "' + b + '": its files follow');
		return { ok: true, reason: 'project' };
	}
	const at = get(currentLevel);
	const file = levelFileName(a);
	const held = [...get(explorerItems)].find(
		(it) => it.name === file && (it.kind === 'scene' || /\.tpscene$/i.test(String(it.name)))
	);
	const hash = at?.name === a && at.hash ? at.hash : held?.hash;
	if (!hash) return { ok: false, reason: 'missing' };
	renameItemsWhere([hash], file, levelFileName(b));
	underlaySceneNamed(a, b);
	if (at?.name === a && at.hash === hash) currentLevel.set({ ...at, name: b });
	showToast('Renamed "' + a + '" to "' + b + '"');
	return { ok: true, reason: 'loose' };
}

/**
 * 21-G2 TRAVEL BY NAME: resolve a scene NAME through the replicated manifest to its
 * CURRENT pointer at fire time. Deterministic across peers — the manifest is the one
 * shared truth about where "the latest of Arena" is, unlike any local folder order.
 * @param {string} name @param {{node?: boolean, private?: boolean}} [opts] @returns {Promise<boolean>}
 */
export async function travelToScene(name, opts = {}) {
	// R5: a Travel node authored before a rename — in a saved graph nobody rewrote — names
	// the scene as it was. The record is replicated, so every peer resolves it the same.
	const scene = resolveProjectSceneName(String(name ?? '').trim());
	if (!scene) return false;
	const hash = latestSceneHash(scene);
	if (!hash) {
		showToast('No scene called "' + scene + '" in this project yet.');
		return false;
	}
	return travelToLevel(hash, scene, opts);
}

/**
 * A Travel node (or the Levels kit) asked for a scene. Not a person's own open, so it is not followed while a hold is on,
 * and work that only this device holds is kept as a backup before the scene goes (travelToLevel, `node`).
 * Outside Play nobody pressed Play: the open scene never goes by itself. The person gets one question (Go / Stay,
 * a plain toast with buttons: no agent kind, no level answers it); Stay, or no answer, changes nothing.
 * @param {{sceneName?: string, hash?: string, levelName?: string}} to @returns {Promise<boolean>}
 */
export async function travelFromNode(to) {
	const sceneName = String(to?.sceneName ?? '').trim();
	const hash = String(to?.hash ?? '').trim();
	if (!sceneName && !hash) return false;
	const levelName = String(to?.levelName ?? '').trim();
	if (nodeTravelHeld(travelLabel(sceneName || levelName))) return false;
	const go = () => (sceneName ? travelToScene(sceneName, { node: true }) : travelToLevel(hash, levelName, { node: true }));
	if (get(isLocked) === true || get(isVRMode) === true) return go();
	if (get((await import('./playMode')).embedMode)) return go(); // a game page: there is no editor scene to keep
	// The target is read ONCE: the question names exactly the version Go opens. The name is the project's own for that
	// version, or the stored file's; never the node's label (words somebody typed).
	const scene = sceneName ? resolveProjectSceneName(sceneName) : '';
	const key = sceneName ? (scene ? latestSceneHash(scene) || '' : '') : hash;
	const name = scene || (key && (sceneOfHash(key) || String(itemByHash(key)?.name ?? '').replace(/\.tpscene$/i, ''))) || '';
	// one line at a time, however many names a graph asks for (it is words from the node)
	if (sceneName && !key && Date.now() - noSceneAt >= 20_000) {
		noSceneAt = Date.now();
		showToastById('node-travel-none', 'No scene called "' + travelLabel(scene || sceneName) + '" in this project yet.');
	}
	if (!key || !name) return false; // nothing this device can name: nothing to ask, nothing opens
	const label = travelLabel(name);
	const id = 'node-travel:' + key;
	// one card per name shown: while it is up a second ask never swaps its buttons or stacks a twin (another version,
	// another id under the same name), and Stay is not asked away
	if (get(toastStore).some((t) => t && typeof t === 'object' && String(t.id ?? '').startsWith('node-travel:') && (t.id === id || t.text === 'The game wants to go to "' + label + '".'))) return false;
	if (!nodeTravelAsk(label)) return false;
	showToastById(id, 'The game wants to go to "' + label + '".', armActions([
		{
			label: 'Go',
			action: () => {
				// a Play the person did not start is on now (their AI's, a check): the scene stays, as for any game travel
				if (nodeTravelHeld(label)) return void showToast('Play is running for your AI: your scene stayed open.');
				// bytes this device does not hold are pulled, but the press does not stay armed: no scene within the limit, no travel
				void travelToLevel(key, name, { node: true, within: TRAVEL_PULL_MS }).catch(() => {});
			}
		},
		{ label: 'Stay', action: () => {} }
	]));
	return false;
}
/** a Go outside Play waits this long for a scene's bytes from a peer */
const TRAVEL_PULL_MS = 30_000;
/** when the "no scene called" line last showed */
let noSceneAt = 0;

/**
 * A brand-new EMPTY scene asset — it deliberately captures nothing from the open scene.
 * @param {string} name @param {string|null} [folderId] 21-G9: as saveSceneAsLevel
 */
export async function newLevel(name, folderId = null) {
	const target = await targetFolder(folderId);
	// a scene IS its name: an empty file under a taken one would be folded away as an old version of that scene
	const wanted = String(name ?? '').trim() || 'New scene';
	let free = wanted;
	for (let n = 2; sceneNameTaken(free); n++) free = wanted + ' ' + n;
	const payload = emptySessionPayload(free);
	const bytes = await exportSessionZip(payload, { assets: false, packs: false, flow: true });
	const item = await addItemFromBytes(
		bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
		levelFileName(payload.name),
		target
	);
	if (item) showToast('Scene created: ' + payload.name);
	return item;
}

// ---- 24-C3: DUPLICATE A SCENE — a copy is a new scene, not a new version ----------
//
// A scene's identity is its NAME (the manifest key) and the name is INSIDE the .tpscene,
// so "the same bytes under a second record" — what C1's Duplicate does for every other
// kind — cannot be a scene copy: it would be a second card of the SAME scene, and the
// first publish of either would fold the other onto the hidden shelf as an old version.
// A scene copy therefore rewrites the file (`sceneCopyBytes`: fresh id/createdAt, the new
// name, the author's workspace stripped as a save strips it) and lands as a NEW hash with
// a history of its own — which also means it costs peers ONE transfer (accepted in the
// plan), exactly like a save, where a duplicated texture costs them none (C2).

/**
 * Every name a new scene could collide with, lower-cased: the manifest's scenes (a
 * peer's included — publishing under one of those would append a version to THEIR scene)
 * and every scene FILE's stem on either shelf (a save files under `<name>.tpscene`).
 * @returns {Set<string>}
 */
function takenSceneNames() {
	const taken = new Set(manifestSceneNames().map((n) => n.toLowerCase()));
	for (const item of [...get(explorerItems), ...get(hiddenItems)])
		if (item.kind === 'scene' || /\.tpscene$/i.test(String(item.name ?? '')))
			taken.add(levelSceneName(item.name).toLowerCase());
	return taken;
}

/** Would a scene of this name collide with one this project already has? @param {string} name */
export function sceneNameTaken(name) {
	const scene = String(name ?? '').trim();
	return !!scene && takenSceneNames().has(scene.toLowerCase());
}

/**
 * The copy name a Duplicate prefills: "Arena" → "Arena copy" → "Arena copy 2" — the
 * Finder/Blender rule every other kind's copy already follows (`nextCopyName`).
 * @param {string} from the source scene's name
 */
export function sceneCopyName(from) {
	return nextCopyName(levelSceneName(from) || 'Scene', takenSceneNames());
}

/**
 * A scene name that is FREE: `base` itself when nothing holds it, else its copy name.
 * The Templates modal's "Save to Library" wants the template's own title when it can
 * have it and a copy name only when it cannot.
 * @param {string} base
 */
export function freeSceneName(base) {
	const scene = levelSceneName(base) || 'Scene';
	return sceneNameTaken(scene) ? nextCopyName(scene, takenSceneNames()) : scene;
}

/**
 * A NEW project scene out of a .tpscene's bytes — the write half every scene copy
 * shares, whether the bytes came from a library card (`duplicateScene`) or a template
 * fetched off the CDN (`sceneTemplates.saveRemoteSceneToLibrary`).
 *
 * The rules are `saveSceneAsLevel`'s, because that is what a copy IS: the file a save
 * would have written. Consent BEFORE the publish (the C4 gotcha — the commit is the
 * broadcast); `private` keeps the new name off the wire when the source is a scene this
 * machine is editing privately (the Save-as rule: the session has never heard of that
 * name either); a viewer's publish is refused inside publishSceneVersion and the local
 * file still lands. A name the project already has is REFUSED rather than appended to —
 * appending would make the copy a VERSION of an unrelated scene.
 * @param {ArrayBuffer} buffer a readable .tpscene
 * @param {string} name the copy's scene name — the manifest key, no extension
 * @param {string|null} [folderId] where the file lands (a real library folder, else the root)
 * @param {{thumbnail?: string | null, private?: boolean}} [opts]
 * @returns {Promise<{id: string, hash: string, name: string}|null>} the new item
 */
export async function addSceneFromBytes(buffer, name, folderId = null, opts = {}) {
	const scene = levelSceneName(name);
	if (!scene) return null;
	if (sceneNameTaken(scene)) {
		showToast('A scene called "' + scene + '" already exists: choose another name');
		return null;
	}
	const bytes = await sceneCopyBytes(buffer, scene, { workspace: false });
	if (!bytes) {
		showToast('That file could not be read as a scene.');
		return null;
	}
	const target = await targetFolder(folderId);
	const item = await addItemFromBytes(bytes, levelFileName(scene), target, {
		...(opts.thumbnail !== undefined ? { thumbnail: opts.thumbnail } : {})
	});
	if (!item) return null;
	if (opts.private === true) setScenePrivateHere(scene, true);
	else noteSceneOpened(scene);
	publishSceneVersion(scene, item.hash);
	return item;
}

/**
 * Duplicate a scene CARD: read its file, rewrite the identity, land the copy beside it.
 * The source's thumbnail rides over (a .tpscene decodes to none, and a peer-pushed
 * picture would otherwise be lost); `private` follows the source — a scene the user is
 * editing privately, or has marked private here, makes a private copy.
 * @param {any} item the library record (visible shelf)
 * @param {string} newName the copy's scene name, already chosen
 * @param {{folderId?: string | null}} [opts] R6: where the copy LANDS — a paste lands in
 *   the folder it was pasted into; absent keeps Duplicate's beside-its-source rule
 * @returns {Promise<{id: string, hash: string, name: string}|null>}
 */
export async function duplicateScene(item, newName, opts = {}) {
	if (!item?.id) return null;
	const blob = await itemBlob(item.id);
	if (!blob) {
		showToast('That scene\'s file is not on this device.');
		return null;
	}
	const from = levelSceneName(item.name);
	const at = get(currentLevel);
	const secret =
		isScenePrivateHere(from) || (at?.private === true && !!at.hash && at.hash === item.hash);
	const folderId = opts.folderId === undefined ? item.folderId ?? null : opts.folderId;
	const made = await addSceneFromBytes(await blob.arrayBuffer(), newName, folderId, {
		thumbnail: item.thumbnail ?? null,
		private: secret
	});
	if (made) {
		// 1.96 values-by-scene-id: the copy starts with its source's stored values (on this device)
		const m = get(projectManifest);
		const fromId = /** @type {any} */ (m.scenes[from])?.id;
		const toId = /** @type {any} */ (m.scenes[levelSceneName(made.name)])?.id;
		if (fromId && toId) copySceneValues(fromId, toId);
		showToast('Duplicated ' + from + ' as ' + levelSceneName(made.name));
	}
	return made;
}

/**
 * Resolve a level hash to its Explorer item, PULLING it from peers when missing — the
 * LUT precedent: ask once, then WATCH the library until the bytes land, never a second
 * attempt that never comes. Resolves null only if watching is impossible, or when `within` (ms) is given
 * and nothing landed in that time.
 * @param {string} hash @param {number} [within] @returns {Promise<any>}
 */
export function resolveLevelItem(hash, within = 0) {
	const item = itemByHash(hash);
	if (item) return Promise.resolve(item);
	requestAsset(hash);
	showToast('Pulling the scene from your peers…');
	return new Promise((resolve) => {
		// 55: watch BOTH shelves — itemByHash searches the hidden one too, and a pulled scene
		// file can land there (an older version of a scene this machine knows), which left a
		// follow waiting forever on a file it already had
		let done = false;
		/** @type {(() => void)[]} */
		const unsubs = [];
		const check = () => {
			if (done) return;
			const found = itemByHash(hash);
			if (!found) return;
			done = true;
			// never resolve inside the subscriber's own flush — read refs first, then act
			queueMicrotask(() => {
				for (const u of unsubs) u();
				resolve(found);
			});
		};
		unsubs.push(explorerItems.subscribe(check), hiddenItems.subscribe(check));
		if (within > 0 && !done)
			setTimeout(() => {
				if (done) return;
				done = true;
				for (const u of unsubs) u();
				resolve(null);
			}, within);
	});
}

/**
 * 93 LP4 — WHAT A HOP CARRIES BESIDE THE GAME STATE: the Levels table (a level scene with no table of
 * its own keeps the game's) and the keep-across-levels list (only the kept variables carry when the
 * game has a list; the kit score is put back after the load's kit reset). gameLevels/travel.js
 * registers it; absent = every hop byte-identical to 21-F fork 3.
 * @typedef {{capture: () => any, shapeGame?: (carried: any, captured: any) => any, restore?: (captured: any) => any}} TravelCarry
 * @type {TravelCarry | null} */
let travelCarry = null;
/** @param {TravelCarry} carry @returns {() => void} */
export function registerTravelCarry(carry) {
	travelCarry = carry;
	return () => {
		if (travelCarry === carry) travelCarry = null;
	};
}

/**
 * TRAVEL: load a level on THIS peer. The caller (the travel node's stamp edge, or a
 * menu action that pulsed that node) already replicated the intent, so this applies
 * locally with nothing sent, skips the safety-stash (N peers stashing a backup per hop
 * is noise), EXCLUDES the file's `game` field, and re-asserts the carried state after
 * the load. `gameStateRestore` stamps a fresh changedAt on purpose — each peer stamps
 * its own, the content is identical, and latest-wins converges.
 * @param {string} hash @param {string} [name] display name for the toast/store
 * @param {{private?: boolean, askModules?: boolean, freshGame?: boolean, node?: boolean, within?: number}} [opts] `within`: ms to wait for bytes this device does not hold (0 = until they land). `node`: a Travel node asked (travelFromNode). R22 round 35: open it PRIVATELY: no C4 consent, no
 *   "save into project" nag, no arrival re-sync, and the record carries the flag that
 *   isolates it. Absent means today's behaviour byte for byte, which is what keeps the
 *   travel NODE and every other caller untouched.
 *   33 (L2) `askModules`: a PERSON opening the scene (the Explorer's Open) — modules the
 *   scene being left brings along and this one does not need go through the keep/unload
 *   ask before anything is replaced. Never for the travel node (nobody at a dialog).
 *   33 (L4) `freshGame`: the scene's OWN game state (the file's `game` field, or a pristine
 *   menu) instead of fork 3's carry. The carry is campaign semantics for the travel NODE —
 *   a level hop inside one game; a person opening another scene from the Explorer is opening
 *   it fresh, and carrying Waves' round and variables into Towers was the L4 leak.
 * @returns {Promise<boolean>} did a load happen
 */
export async function travelToLevel(hash, name = '', opts = {}) {
	const key = String(hash ?? '').trim();
	if (!key) return false;
	if (inFlight.has(key)) return false;
	inFlight.add(key);
	// 36 F20: the hop owns its load from the start — the publish, the idb read, the unzip
	// and the keep/unload ask all await, and a scene opened meanwhile must win, not be
	// replaced by this one when its awaits come back
	const job = claimLoad(name || 'scene');
	let adopted = false;
	/** @type {((opened?: boolean) => void) | null} */
	let endPrivateOpen = null;
	let opened = false;
	try {
		// 21-G2 fork 9: the departing scene's edits are PUBLISHED before the world is
		// replaced (writer-only, signature-gated — see publishCurrentIfChanged)
		try {
			await publishCurrentIfChanged();
		} catch {}
		const item = await resolveLevelItem(key, Number(opts.within) || 0);
		// a Go outside Play (`within`): bytes that did not come in time end the press, and a Play the person did not start
		// that began while they were on their way keeps the scene, as it would have at the press
		if (opts.within && !item && isLive(job)) showToast('The scene did not arrive in time: nothing changed.');
		if (opts.within && item && nodeTravelHeld(travelLabel(name))) return false;
		if (!item || !isLive(job)) return false;
		const blob = await itemBlob(item.id);
		if (!blob || !isLive(job)) return false;
		/** @type {any} */
		let payload = null;
		let tooBig = '';
		try {
			payload = await readSessionZip(await blob.arrayBuffer());
		} catch (error) {
			payload = null;
			tooBig = /** @type {any} */ (error)?.expandsPastMb ? cannotOpenText(name, error) : '';
		}
		if (!isLive(job)) return false;
		if (!payload) {
			showToast(tooBig || 'That scene could not be read.', undefined, { play: 'triangle-alert' });
			return false;
		}
		if (opts.askModules === true) {
			const { prepareSceneSwitch } = await import('./sceneSwitch');
			const go = await prepareSceneSwitch(payload);
			if (!go || !isLive(job)) return false;
			go.run();
		}
		// a Travel node on the device that holds the scene: work no publish kept (never saved, a loose file, private,
		// versions off) goes into Sessions first. No backup written = no travel (sessionApply 141.2).
		let keep = false;
		// (a player-only page, an exported game or an embed, holds nobody's work: nothing to keep there)
		if (opts.node === true && get(sessionHost) === null && !get((await import('./playMode')).embedMode)) {
			try {
				const at = get(currentLevel);
				keep = at?.name && typeof at.signature === 'string' ? (await import('./sceneIdentity.js')).recomputeSceneDirty() : (await import('./sessionFormat.js')).sceneHasWork();
			} catch {
				keep = true;
			}
			if (!isLive(job)) return false;
		}
		// fork 3: capture the LIVE game before the world is replaced… (33 L4: unless a person
		// is opening this scene fresh — then the file's own game state applies)
		// (and a private scene's game and look stay behind with it)
		const leavesPrivate = get(currentLevel)?.private === true;
		const fresh = opts.freshGame === true || leavesPrivate;
		let carried = fresh ? null : { ...get(gameState), vars: { ...get(gameState).vars } };
		/** @type {any} 93 LP4 */
		let extra = null;
		try {
			extra = fresh ? null : (travelCarry?.capture() ?? null);
		} catch {}
		adopted = true;
		// a private open holds from before its content loads, so no request in between is answered with it
		if (opts.private === true) endPrivateOpen = beginPrivateOpen(sceneOfHash(key) || name || payload.name || item.name, () => isLive(job), keepLook());
		if (!(await applySession(payload, { backup: keep, replicate: false, game: fresh, workspace: false, job }))) return false;
		if (leavesPrivate && !payload.post) (await import('./scenePost')).postStacks.set({});
		// 93 LP4: a game with a keep list carries only what the list names
		try {
			if (carried && extra && travelCarry?.shapeGame) carried = travelCarry.shapeGame(carried, extra);
		} catch {}
		// …and put it back. The level's own `game` field never applied (game: false).
		if (carried) gameStateRestore(carried, false);
		try {
			if (extra) await travelCarry?.restore?.(extra);
		} catch (error) {
			console.warn('travel: carrying the levels state failed', error);
		}
		// R5: the graphs that just arrived from disk may name a scene by a name the
		// project has since renamed — bring them up to date (idempotent, local)
		applySceneRenames();
		// R5: the scene's NAME comes from the project first — a renamed scene's files keep
		// the old name INSIDE them (rewriting the bytes would change the hash the history
		// is made of), so the payload's own name is only the fallback for a file the
		// project has never recorded. The hash is the identity; the manifest says whose.
		//
		// the signature of what we LOADED, so an untouched stay here publishes nothing
		const here = sceneOfHash(key) || name || payload.name || item.name;
		// LOOSE-SCENES FIX (bug 1). Every gate in publishCurrentIfChanged asked a question
		// about US — are we the writer, is auto-versioning on, has the content changed —
		// and not one asked whether the project has ever heard of this scene. So opening a
		// .tpscene somebody dragged into the library, editing it and leaving MINTED a
		// project scene the user never created: publishSceneVersion creates the entry when
		// it is missing, and the manifest then owns a name it invented.
		//
		// A file the project does not name is exactly the case 21-G8 already solved for a
		// .tpscene opened off DISK, so it takes the same answer: mark it unsaved, and the
		// existing gates do the rest (travel-away publishes nothing, the first edit offers
		// to save it in). It was only missed here because opening an ITEM is normally how
		// you reach a project scene.
		//
		// The test is HASH-in-history, not name-in-manifest. An unrelated Arena.tpscene
		// dragged in beside a project scene called Arena is a different file with a
		// colliding name, and a name-only test would adopt it into that scene's history.
		// travelToScene resolves THROUGH the manifest, so its hash is always in there and
		// tracked travel is unaffected.
		const tracked = !!sceneEntry(here)?.history?.includes(key);
		// R22 round 35: PRIVATE. The flag is written WITH the record rather than after it, so
		// the `currentLevel.subscribe` that publishes our `atscene` row sees one write and
		// publishes the private shape once — a two-step would broadcast the NAME first and
		// take it back a tick later, which is a leak with a stack trace.
		const secret = opts.private === true;
		// from one private scene into another: the first one's undo steps stay behind too
		if (secret && get(currentLevel)?.private === true) privateLeft();
		currentLevel.set({
			hash: key,
			name: here,
			// 80a migration: an old file that still holds drafts loads them as drafts, and the
			// signature is then the live scene's as a file sees it (drafts left out), or the scene
			// would read as changed the moment it opened
			signature: payloadNeedsLiveSignature(payload) ? liveSceneSignature(here) : sceneSignature(payload),
			...(tracked ? {} : { unsaved: true }),
			...(secret ? { private: true } : {})
		});
		opened = true;
		// C4: travelling INTO a scene is opening it, which is the consent that lets this
		// machine's copy of that scene's history leave it. Keyed by the name the project
		// files it under, which is the key the scope is keyed by too.
		//
		// R22 round 35 — AND THAT IS EXACTLY WHAT "Edit privately" DECLINES. Round 33's
		// `consent: false` on the save path is the same act one door over: consent is an act
		// a person performs, and this person has just declined it. The manifest MARK is the
		// other half, and it is the half that covers a host (which publishes whole).
		if (secret) setScenePrivateHere(here, true);
		else noteSceneOpened(here);
		// …and the "save this into your project" prompt is an invitation to publish, so
		// arming it here would nag a decision the user has just made
		if (!tracked && !secret) void armSaveIntoProject(here);
		// A2 - ARRIVAL RE-SYNC. The room gate withholds every scene-scoped message from a
		// peer standing somewhere else, so the world we have just walked into is missing
		// whatever happened in it while we were away: the .tpscene we loaded is a
		// SNAPSHOT, and the live room has moved on. Ask everybody in it for full state,
		// which is the burst a fresh connection already sends.
		//
		// DYNAMIC, because peerScenes imports THIS module (currentLevel) and a static edge
		// back would close the cycle. Fire-and-forget: the load already happened.
		//
		// NOT wired to `currentLevel.subscribe` - which is where it would go if travel
		// were the only writer, and it is not. Adoption (A1) writes currentLevel too, on a
		// joiner whose host has ALREADY sent it everything down the handshake; asking
		// there would double the join transfer for nothing. This is about ARRIVING
		// somewhere the room has been running without us, which is what travel is.
		try {
			const m = await import('./peerScenes');
			m.resyncRoomPeers();
			// the load ended the run of the scene we left. With somebody here who may run this one, their word decides; alone,
			// nobody else will ever start it, and a player still in Play stood in a scene with no walls and no ground
			const conns = /** @type {any} */ (get(peers))?.connections ?? {};
			if (!Object.keys(conns).some((id) => conns[id]?.open && m.sameRoomOrUnknown(id))) (await import('./playMode')).simOnArrival();
		} catch {}
		return true;
	} finally {
		inFlight.delete(key);
		// it failed with its content standing and no newer load to replace it: take it off the screen
		if (endPrivateOpen?.(opened) && !loading()) (await import('./commandsHandler.svelte')).clearSceneLocal();
		// a hop that stopped before its apply (no item, unreadable, declined, superseded)
		if (!adopted) endLoad(job);
	}
}

/**
 * A1 — ADOPT the scene identity of the peer whose session we joined.
 *
 * A joiner who never travelled has `currentLevel === null`, so it publishes
 * `atscene {scene:''}` and nothing in the app ever teaches it the host's name: both
 * peer lists say nothing forever, and every scene-aware read answers "no evidence"
 * about the most ordinary peer in the session. The CONTENT is already on its way down
 * the handshake — this only names it, which is why it is safe to do unasked.
 *
 * THE NAME AND NOTHING ELSE — this is `fileHandler`'s loose-scene shape,
 * `{hash: '', name, unsaved: true}`, and for the same reason it exists there: named,
 * on screen, not a member of the project.
 *
 * NO HASH. A hash in `currentLevel` means "these are the bytes I loaded", and every
 * reader treats it that way — `openSceneItem` refuses to re-open the scene you are
 * already in, `publishCurrentIfChanged` places a new version beside that item. A joiner
 * loaded no file at all: it is standing in the host's LIVE world, which is that scene's
 * content plus whatever has happened since. Claiming the host's hash was tried and it
 * broke exactly the reader above — the Explorer's "Open here (downloads it)" on the
 * joiner became "you are already in it", so the bytes never arrived and a card that
 * exists precisely to fetch them could not (scene-rooms, three checks).
 *
 * NO SIGNATURE either, one step further down the same argument: a signature says "this
 * is exactly what that file holds", which we have never compared. Absent, the dirty
 * check answers false by construction rather than answering wrongly.
 *
 * So `unsaved` is unconditional, not derived: without a hash there is nothing to test
 * against the manifest, and the honest reading of this machine is that it holds no file
 * for this scene. It also keeps `publishCurrentIfChanged` refusing, which is belt and
 * braces beside the writer gate (`sessionHost !== null`) a joiner already fails.
 *
 * There is therefore NOTHING for the arriving manifest to lift, which is why the fold
 * sweep at the foot of this file is untouched: `unsaved` here is a fact about this
 * machine, and a document written by somebody else cannot settle it. It lifts the
 * ordinary way — travel to the scene, or save it in.
 * @param {string} name @param {string} [hash] the peer's hash — accepted because the
 *   caller has it and the next phase's "same scene, same version?" question will want
 *   it, deliberately not stored (see above)
 * @returns {boolean} did we take it
 */
export function adoptSceneIdentity(name, hash) {
	const scene = String(name ?? '').trim();
	if (!scene) return false;
	// C4: deliberately NO `noteSceneOpened`. Adoption is something the app does to a
	// joiner unasked, and consent must be an act the user performed — and it would buy
	// nothing anyway, because the name arrived in the host's manifest and is therefore
	// already inside `sessionSceneNames`.
	// `adopted`: the name came from the session (the host's manifest), unlike a file opened from disk, which
	// merely carries one (sessionProjectCore.sceneOwnFiles)
	currentLevel.set({ hash: '', name: scene, unsaved: true, adopted: true });
	return true;
}

// ---- R22 round 34: A SAVE NAMES THE ROOM ---------------------------------------------
//
// REPORTED: two peers edit ONE untitled world together; one of them saves it in the
// Library; from that moment the peers popup shows them in two different scenes, Watch
// reads wrong, and the identity has diverged from the content. Nothing was broken about
// the CONTENT — `currentLevel` is LOCAL by design, an unnamed side is never evidence of
// "elsewhere" (the only-on-evidence rule), so edits kept flowing exactly as before. What
// diverged was the NAME: only the saver's copy learned it.
//
// A1 already solved the joiner's half of this — `adoptSceneIdentity` names an empty
// joiner from the host's handshake. This is the same act at the other end of the session:
// the world acquires a name while everybody is standing in it, so everybody takes it.
//
// ONE SMALL MESSAGE, and it earns its keep by joining `ROOM_SCOPED`, which is the whole
// reason it is a type of its own rather than a field on something else. That membership
// buys, with no code here at all: withheld on SEND from a peer demonstrably elsewhere
// (`broadcast`), dropped on RECEIVE from one (`canApplyByRoom`), and dropped from a peer
// held behind an open share-or-stash / connect decision (`gateHolds`). A save made in
// one room can therefore never rename another.

/**
 * Tell the room what it is now called — when this save is the one that NAMED it.
 *
 * THREE GATES, and each excludes a real case rather than a hypothetical one:
 *   · the world was UNNAMED before this save. A re-save of an already-named scene changes
 *     no name (the manifest pointer machinery owns versions), and `newLevel` opens
 *     nothing, so neither has anything to announce.
 *   · CONSENT was recorded. Round 33's "Save scene & connect" passes `consent: false`: it
 *     saves in order to LEAVE this world behind and join somebody else's clean, so
 *     renaming everybody's scene on the way out is precisely what that button promises not
 *     to do. A private-by-intent save must not name a room.
 *   · somebody is HERE to hear it — an open conn we have no evidence is somewhere else,
 *     which is the same test `broadcast` will apply to the message itself, so this count
 *     is exactly its audience.
 * @param {{name?: string} | null} cameFrom `currentLevel` as it was BEFORE the save
 * @param {string} name @param {string} hash
 * @param {{consent?: boolean}} opts
 * @returns {Promise<{told: number, note: string}>} `note` is the save toast's suffix
 */
async function announceSceneName(cameFrom, name, hash, opts) {
	const wasUnnamed = !String(cameFrom?.name ?? '').trim();
	const shared = opts.consent !== false;
	const here = await roommatePeers();
	if (!here.length || !shared) return { told: 0, note: '' };
	// the note is about SHARING and not about naming, so it rides every consented save
	// made with company — a re-save publishes this version to the room just the same
	const note = '. Shared with this session.';
	if (!wasUnnamed) return { told: 0, note };
	try {
		/** @type {any} */
		const peer = get(peers);
		peer.send({ type: 'sceneadopt', name, hash, peerId: peer.peer.id, at: sessionNow() });
	} catch {
		return { told: 0, note };
	}
	return { told: here.length, note };
}

/**
 * The peers we can reach in OUR room: every open conn minus anybody demonstrably
 * elsewhere. `elsewhereThan` is the same predicate `broadcast` filters with, so this is
 * the audience of a room-scoped message, counted before one is sent.
 *
 * DYNAMIC import, the shape `travelToLevel`'s arrival re-sync already uses here:
 * `peerScenes` imports THIS module (currentLevel) and a static edge back would close the
 * cycle — and its module body subscribes at eval, which is where that bites.
 * @returns {Promise<string[]>}
 */
async function roommatePeers() {
	try {
		/** @type {any} */
		const peer = get(peers);
		if (!peer?.peer?.id) return [];
		const conns = peer.connections ?? {};
		const open = Object.keys(conns).filter((id) => conns[id]?.open);
		if (!open.length) return [];
		const m = await import('./peerScenes');
		// R22 round 35: while WE are private nobody is in our room BY DEFINITION, so the
		// audience is empty — which also stops the save toast claiming a scene was "shared
		// with this session" when the whole point of the save was that it was not.
		if (m.amPrivate()) return [];
		const map = get(m.peerScenes);
		const mine = m.myScene()?.scene ?? '';
		// R22 round 36 (rooms): the HOST, so an unnamed roommate resolves to the room it is
		// actually standing in — a host who saved this world has room-mates whose rows still
		// say nothing, and before this they were counted as being nowhere in particular.
		return open.filter((id) => !m.elsewhereThan(map, mine, id, get(sessionHost)));
	} catch {
		return [];
	}
}

/**
 * THE OTHER END: a peer saved the world we are standing in, so it has a name now.
 *
 * TWO GATES:
 *   (a) OUR OWN SCENE IS UNNAMED. A named scene is either a different room — in which case
 *       their save is none of our business — or this identity already, which makes a
 *       repeat message a no-op; so this is the idempotence guard too. An `unsaved: true`
 *       loose scene HAS a name and is therefore NOT unnamed: it is a file this machine
 *       opened, and a stranger's save does not get to re-label it.
 *   (b) the sender is in our room. Redundant by construction — `sceneadopt` is
 *       ROOM_SCOPED, so `canApplyByRoom` has already dropped this message from a peer
 *       standing elsewhere — and kept anyway as the backstop against a build that does not
 *       gate on send, which is the same reason the receive-side gate exists at all.
 *
 * THE NAME AND NOTHING ELSE, hash included: `adoptSceneIdentity` spells out why claiming
 * somebody else's hash broke the Explorer's "Open here". And adoption is NOT consent, so
 * nothing here widens `outboundManifest`'s scope — see that function's own note.
 * @param {any} data @returns {Promise<boolean>} did we take the name
 */
export async function applyRemoteSceneAdopt(data) {
	const scene = String(data?.name ?? '').trim();
	const from = String(data?.peerId ?? '');
	if (!scene) return false;
	if (String(get(currentLevel)?.name ?? '').trim()) return false;
	try {
		const m = await import('./peerScenes');
		// R22 ROUND 36 (rooms) — THIS RE-CHECK RUNS LATE, and that used to be harmless. The
		// dispatcher's own `canApplyByRoom` gated this message SYNCHRONOUSLY on arrival, when
		// the saver's row still named the room we share; by the time two dynamic imports have
		// resolved here, the saver's NEW `atscene` (it follows the announce on the same ordered
		// conn) has usually landed. Under only-on-evidence a named row beside our unnamed one
		// gated nothing, so the stale check passed by accident; under the resolver it is a
		// split, and the host refused the very name it was being given (scene-adopt's headline
		// red, `told: 1`, host `currentLevel` still null). A saver standing in the scene it has
		// just announced is not elsewhere — it is the message's own subject.
		if (from && !m.sameRoomOrUnknown(from) && m.sceneOfPeer(from) !== scene) return false;
	} catch {}
	if (!adoptSceneIdentity(scene, String(data?.hash ?? ''))) return false;
	showToast(nameOf(from) + ' saved this scene as "' + scene + '"');
	return true;
}

// ---- R22 round 35: THE ONE WAY OUT OF PRIVATE MODE -----------------------------------

/**
 * SHARE THE PRIVATE SCENE WITH THE SESSION — the exit path, and deliberately the ONLY one
 * that publishes. Both routes to it (the "Share scene" button on an access request, and
 * the popup's own Share) come through here, because the ORDER of these five steps is the
 * whole correctness of the thing and a second copy would get one of them wrong:
 *
 *   1. the WIRE mark comes off first, so anything the steps below send is already allowed
 *      to carry the name (`outboundManifest` reads that set on every send).
 *   2. CONSENT, recorded BEFORE the write that publishes it — the C4 rule this file states
 *      twice already, for the same measured reason: a commit is a broadcast, and consent
 *      given after one scopes out the very document it was meant to release.
 *   3. the RECORD, whose write is what publishes our real `atscene` row (the module-level
 *      subscribe in peerScenes) — so from here on the popup can offer Go to.
 *   4. the MANIFEST, pushed rather than waited for. The scene's history exists locally
 *      (it was saved before it was opened), and the send-back only fires when a document
 *      ARRIVES, so without this the room learns the history at the next unrelated write.
 *      A scene with no entry at all — a loose .tpscene — is fine: Go to travels HASH-first.
 *   5. the arrival re-sync, for what the room withheld while we were away.
 * @returns {Promise<{scene: string, hash: string} | null>} null when we were not private
 */
export async function sharePrivateScene() {
	const at = get(currentLevel);
	if (at?.private !== true) return null;
	const scene = String(at.name ?? '').trim();
	setScenePrivateHere(scene, false);
	noteSceneOpened(scene);
	const next = { ...at };
	delete next.private;
	sharingRecord = true;
	try {
		currentLevel.set(next);
	} finally {
		sharingRecord = false;
	}
	try {
		sendProjectManifest('');
	} catch {}
	// the autosave's copy still says private: written again
	try {
		(await import('./autosave')).markAnnotationsDirty();
	} catch {}
	// what was held back as part of this scene goes with it: its AI activity lines
	try {
		shareHeldAgentLines(scene);
	} catch {}
	try {
		const m = await import('./peerScenes');
		m.resyncRoomPeers();
	} catch {}
	return { scene, hash: String(at.hash ?? '') };
}

// ---- 21-G7: keeping the one-visible-item invariant true -------------------------------
//
// Every publish folds its own scene, so this only has to cover the manifests we did NOT
// write: the idb load at boot (a project built before G7 has a card per save), a peer's
// `manifest` message and a .tp import. The document is the trigger because the document
// is the thing that says which hash is the pointer.
//
// Coalesced through a microtask: a commit writes the store once, but a restore writes it
// twice in a row (checkpoint, then re-append) and there is no sense sweeping between them.
// This lives HERE and not in projectManifest.js, which is a leaf and must stay one.
let foldQueued = false;
projectManifest.subscribe(() => {
	if (foldQueued) return;
	foldQueued = true;
	queueMicrotask(() => {
		foldQueued = false;
		foldSceneVersions().catch(() => {});
	});
});

// ROADMAP 22 R5, LAST in the file on purpose (a module-level subscribe runs synchronously
// at import, so every `let` it reaches must already be declared — the documented TDZ
// rule). A rename that arrives in somebody else's document is applied here, off the
// document itself, exactly as the initiator applied its own. A MICROTASK, not inline:
// the applier renames library records, and the shared-library sweep that watches them
// writes the manifest back (debounced, but the rule is not to write a store from inside
// its own subscriber). Idempotent, so a second pass finds nothing to do.
projectManifest.subscribe(() => {
	queueMicrotask(() => {
		try {
			applySceneRenames();
		} catch {}
	});
});
