// Roadmap 56 C13 — ONE EXPLORER VOLUME PER CONNECTION (owner decision 2026-10-28e).
//
// A guest who joins sees the host's files as a READ-ONLY root, "<HOST>'s session", above its own
// Library — built like `mountedVolumes.js` (its own namespace, `vol:session-<peerId>`; it never
// touches `explorerItems` / `explorerFolders`), mounted when the host's index arrives and unmounted
// when the guest leaves. Nothing is swapped or merged into the guest's Library; nothing is
// downloaded until the guest opens or copies a file.
//
// TWO HALVES, one module, both lazy (peerHandler imports it on a `vol*` message or a connection):
//
//   HOST  — the SHARE SCOPE (Current scene's files, the default · Project · Whole library · None) and
//           the projection it implies (sessionVolumeCore.volumeProjection), sent as `volidx` on join
//           and re-sent on change; thumbnails follow in `volthumbs`, once per hash per peer. It
//           answers `volget` ONLY for a hash in the projection it sent THAT peer (the trust
//           boundary lives here, never in the guest's UI), and `volsave` through `hostSave.js` —
//           the same host-side path an agent's scene {action: "save"} takes (C12), editors only.
//   GUEST — the `sessionVolumes` store (rows + thumbnails, no bytes) and the three actions: Open
//           (bytes by hash through assetShare.pullVolumeBytes, which never lands them in the
//           Library), Copy to my library (`addItemFromBytes`, keeps the name and the folder path)
//           and Save on host (editors). A pull above ~50 MB asks first.
//
// Messages (all small; every one has a wireValidate row):
//   volidx     host -> guest  {rev, scope, host, role, folders, items}
//   volthumbs  host -> guest  {thumbs: {hash: dataURL}}
//   volget     guest -> host  {hash}            -> the ordinary assetstart/assetchunk/assetfile or assetmissing
//   volsave    guest -> host  {id, name?, count?}       -> volsaveack {id, ok, name?, error?, objectCount?, bytes?, warning?}

import { get } from 'svelte/store';
import { peers, userdata, showToast, waitingForApproval } from '../stores/appStore';
import { sessionHost } from './connectionState';
import { objectsGroup } from '../stores/sceneStore';
import { isTransient } from './transientObjects';
import { emptyHostRefusal } from './hostSave';
import { rolesInfo, knownRoleOf } from './cloudHooks';
import { shareScope, setShareScope } from './shareScope';
import { sessionVolumes, sessionVolumeById, isSessionVolumeId } from './sessionVolumeState';
import { explorerItems, explorerFolders, addItemFromBytes, createFolder, itemByHash, itemsByHash } from './explorer';
import { sharerStamp } from './sharerStamp.js';
import { projectManifest, isScenePrivateHere, setProjectScenesProbe, sendProjectManifest } from './projectManifest';
import { sceneAssets, refreshSceneAssetsNow } from './sceneAssets';
import { privateOpenInFlight } from './privateHold.js';
import { currentLevel, levelItems, levelSceneName } from './levels';
import { amPrivate, holdsPrivate, peerScenes, sameRoomOrUnknown } from './peerScenes';
import { sceneClearHandlers } from './sdk/registries.js';
import { sceneFilesRoomOnly, sceneFilesScope } from './sceneFilesScope';
import { activeSessionProject, activeProjectId } from './sessionProjectState';
import { cleanVolumeProject, awayLabel, projectRoot, projectName, inProjectFolder, projectVolumeName, freeRootName, neverShared, returnsAs, validSyncNonce, cleanSyncFiles, projectFolderName, readsAsBackups, SYNC_HOST_BACKUP_FOLDER } from './sessionProjectCore.js';
import { initProjectSync, handleSyncAnswer, signSyncAnswer, syncSoon, bindCopy, boundCopyFolder } from './sessionProjectSync';
export { projectSyncDebug, answerSyncQuestion, answerSyncWaiting, spendSyncAllowance, syncNow } from './sessionProjectSync';
import { sceneHashesNow, sessionGuestJoined, hostVouched, onBeforeCaptured, extendBefore, holdUnvouched, releaseHeld, holdingRefs } from './sessionProject';
import { sceneRefs, sceneRefsStrict, setSceneRefs, openedFileCarried } from './sceneRefTrust';
import { createCopyQuestions } from './sessionProjectCore.js';
// session projects P1: the runtime rides this lazy chunk (Connect's Work in and the suites reach it here)
export { makeSessionProject, useRememberedProject, workInLibrary, sessionProjectDebug, deactivateSessionProject } from './sessionProject';
export { setSessionProjectRecord } from './sessionProjectState';
import { answerAssetRequest, answerAssetThumbRequest, pullVolumeBytes, cancelPull, volumePullRunning, stopSendingTo, recheckSends, takeStoppedByHost, setPushScope, sendAsset } from './assetShare';
import { showChoice } from './confirmDialog';
import {
	normalizeShareScope,
	volumeProjection,
	projectionHas,
	assetAnswerable,
	fileSharedFor,
	recordShared,
	sceneRefTrusted,
	sceneRefQuestionText,
	sceneFileLeftOutText,
	REF_QUESTION_MAX,
	refusedAsUnvouched,
	ownOffer,
	isOwnCurrentScene,
	projectScenesTravel,
	needsPullConfirm,
	pullQuestion,
	totalBytes,
	sessionVolumeId,
	sessionVolumeName,
	safeFolderTree,
	SAVE_FACTS,
	saveAckFacts
} from './sessionVolumeCore';
import { sendToPeer } from './wire/send.js';

/** how many thumbnails ride one `volthumbs` message */
const THUMBS_PER_MESSAGE = 24;
/** how long a guest waits for the host's Save answer (ms). Generous: the host exports the whole scene,
 * and a big scene on a busy machine took well over 30 s (measured) — a short fuse said "no answer" to
 * a save that then landed */
const SAVE_TIMEOUT_MS = 120000;

/** @param {string} peerId */
function nameOf(peerId) {
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((u) => Array.isArray(u) && u[0] === peerId);
	return row?.[1] ? String(row[1]) : String(peerId ?? '').slice(0, 6).toUpperCase();
}

/** the conn each guest's handshake ran on — `peers.connections` may not list it yet at that moment
 * @type {Map<string, any>} */
const handshakeConns = new Map();

/** @param {string} peerId @param {any} msg */
function sendTo(peerId, msg) {
	/** @type {any} */
	const peer = get(peers);
	let conn = peer?.connections?.[peerId];
	if (!conn?.open) conn = handshakeConns.get(peerId);
	if (!conn?.open) return false;
	try {
		sendToPeer(conn, msg);
		return true;
	} catch {
		return false;
	}
}

/** The role the HOST sees for a peer: 'viewer' or 'editor' (no roles plugin = everyone edits). @param {string} peerId */
function roleOf(peerId) {
	return knownRoleOf(peerId) === 'viewer' ? 'viewer' : 'editor';
}

/** what the e2e reads: every request and answer this page made, newest last @type {string[]} */
const volumeLog = [];
/** @param {string} line */
function note(line) {
	volumeLog.push(line);
	if (volumeLog.length > 80) volumeLog.shift();
}

// =================================================================================================
// HOST
// =================================================================================================

// the share scope itself lives in a leaf (the Connect drawer shows it); re-exported for callers here
export { shareScope, setShareScope };
// this device's "My files in a scene:" (its Settings row and the tests reach it here too)
export { sceneRefs, setSceneRefs };

/** per guest: the projection (and scope) we last sent it, the thumbnails it already has, and the handle each
 * listed file goes by (a listing names no content hash; a file's hash is told when the guest opens or copies it)
 * @type {Map<string, {proj: {folders: any[], items: any[]}, scope: string, role: string, thumbs: Set<string>, handles: Map<string, string>, project?: string}>} */
const sentTo = new Map();
let rev = 0;

/** The hashes the open scene stands on: its own file and everything it references. */
function sceneHashes() {
	return sceneHashesNow();
}

/** "My files in a scene: Only ones I added or shared": the files the person said Send for, this page's life
 * @type {Set<string>} */
const allowedRefs = new Set();

/** Does a file the open scene names count as the scene's (sceneRefTrusted)? @param {string} hash */
function refTrusted(hash) {
	const strict = sceneRefsStrict();
	return sceneRefTrusted({ strict, hash, allowed: allowedRefs, vouched: strict ? hostVouched() : allowedRefs });
}

/** the scene's files a listing or an answer may count (all of them unless the strict setting is on) */
function trustedSceneHashes() {
	const all = sceneHashes();
	if (!sceneRefsStrict()) return all;
	const vouched = hostVouched();
	return new Set([...all].filter((h) => allowedRefs.has(h) || vouched.has(h)));
}

/** The working project as guests see it: its id and its root folder's CURRENT name (a rename shows live). */
function activeProjectNow() {
	const act = get(activeSessionProject);
	if (!act) return null;
	const root = projectRoot(get(explorerFolders), act.id);
	return root ? { id: act.id, name: projectName(root.name) } : null;
}

/** "This project" while we host: the session project is the only thing we show and send. */
function projectOnly() {
	return get(shareScope) === 'thisProject' && !get(sessionHost);
}

/** Project scope's extra hashes: every project scene file and every file the session already shares. */
function projectHashes() {
	/** @type {Set<string>} */
	// a row's card named like a scene is not one of our scenes (ownOffer)
	const out = new Set(levelItems().filter(ownOffer).map((i) => i.hash));
	for (const i of get(explorerItems)) if (recordShared(i)) out.add(i.hash);
	return out;
}

/** What this host shows right now (empty while its scene is private). */
export function currentProjection() {
	const scope = get(shareScope);
	if (scope === 'none' || holdsPrivate()) return { folders: [], items: [] };
	return volumeProjection({
		scope,
		folders: get(explorerFolders),
		items: get(explorerItems),
		sceneHashes: scope === 'library' || scope === 'thisProject' ? [] : trustedSceneHashes(),
		projectHashes: scope === 'project' ? projectHashes() : [],
		projectId: scope === 'thisProject' ? activeProjectId() : ''
	});
}

/** What one guest may see: the current scene's files belong to its room, so a guest standing elsewhere
 * sees none (Project and Whole library are the host's own wider choice). @param {string} peerId @param {any} [proj] */
function projectionFor(peerId, proj = currentProjection()) {
	if (get(shareScope) === 'thisProject' && sceneFilesRoomOnly() && !sameRoomOrUnknown(peerId)) return handSharedOnly(proj);
	return get(shareScope) === 'scene' && !sameRoomOrUnknown(peerId) ? { folders: [], items: [] } : proj;
}

/** The working project's Library records (the volume's items, as records with their share marks). */
function projectRecords() {
	const id = activeProjectId();
	if (!id) return [];
	const folders = get(explorerFolders);
	return get(explorerItems).filter((i) => i?.hash && inProjectFolder(folders, id, i.folderId));
}

/** "This project" for a guest in another scene under "Only people in that scene": the project files somebody
 * shared by hand, and only the folders that hold them. @param {{folders: any[], items: any[]}} proj */
function handSharedOnly(proj) {
	const byId = new Map(get(explorerItems).map((i) => [i.id, i]));
	const items = proj.items.filter((r) => {
		const rec = byId.get(r.id);
		return !!rec && fileSharedFor([rec], r.hash, true);
	});
	const fById = new Map(proj.folders.map((f) => [f.id, f]));
	/** @type {Set<string>} */
	const keep = new Set();
	for (const r of items) for (let at = r.folderId, n = 0; at && n < 64 && !keep.has(at); n++, at = fById.get(at)?.parentId ?? null) keep.add(at);
	return { folders: proj.folders.filter((f) => keep.has(f.id)), items };
}

/** A dial of ours still waiting for that peer's answer: that peer may become our host, never our guest. @param {string} peerId */
function askedToJoin(peerId) {
	return (/** @type {any[]} */ (get(waitingForApproval)) ?? []).some((w) => w?.[0] === peerId);
}

/** Do we host this peer? @param {string} peerId */
function hostOf(peerId) {
	return !get(sessionHost) && !askedToJoin(peerId);
}

/** Are we hosting a session with somebody in it? */
function hosting() {
	/** @type {any} */
	const peer = get(peers);
	if (get(sessionHost)) return false;
	const open = (/** @type {any} */ c) => !!c?.open;
	return Object.values(peer?.connections ?? {}).some(open) || [...handshakeConns.values()].some(open);
}

/** Send the volume to one guest (and the thumbnails it lacks). @param {string} peerId @param {any} [proj]
 * @returns {boolean} the rows left */
function sendVolume(peerId, proj = projectionFor(peerId)) {
	if (privateOpenInFlight()) scheduleRepublish(); // an empty listing now, looked at again once the open is over
	const prior = sentTo.get(peerId);
	const thumbs = prior?.thumbs ?? new Set();
	const handles = prior?.handles ?? new Map();
	const handleOf = (/** @type {string} */ hash) => {
		if (!handles.has(hash)) handles.set(hash, 'v' + crypto.randomUUID());
		return /** @type {string} */ (handles.get(hash));
	};
	sentTo.set(peerId, { proj, scope: get(shareScope), role: roleOf(peerId), thumbs, handles, project: activeProjectNow()?.name ?? '' });
	// session projects P1: the volume is the project, so the guest labels it by the project's name (and finds it
	// again after the host was away by its id). Only THIS project: no other project's id or name travels
	const act = get(shareScope) === 'thisProject' ? activeProjectNow() : null;
	const ok = sendTo(peerId, {
		type: 'volidx',
		rev: ++rev,
		scope: get(shareScope),
		...(act ? { project: { id: act.id, name: act.name } } : {}),
		host: nameOf(String(/** @type {any} */ (get(peers))?.peer?.id ?? '')),
		role: roleOf(peerId),
		folders: proj.folders,
		items: proj.items.map((/** @type {any} */ row) => ({ ...row, hash: handleOf(row.hash) }))
	});
	note('out volidx to ' + peerId + ' ' + proj.items.length + ' rows' + (ok ? '' : ' (NO OPEN CONN)'));
	if (!ok) return false;
	// thumbnails AFTER the rows, once per hash per guest, in small batches
	const byHash = new Map(get(explorerItems).map((i) => [i.hash, i.thumbnail]));
	/** @type {Record<string, string>} */
	let batch = {};
	let n = 0;
	for (const row of proj.items) {
		const t = byHash.get(row.hash);
		if (!t || thumbs.has(row.hash) || !String(t).startsWith('data:image/')) continue;
		thumbs.add(row.hash);
		batch[handleOf(row.hash)] = t;
		if (++n >= THUMBS_PER_MESSAGE) {
			sendTo(peerId, { type: 'volthumbs', thumbs: batch });
			batch = {};
			n = 0;
		}
	}
	if (n) sendTo(peerId, { type: 'volthumbs', thumbs: batch });
	return true;
}

/** Re-send to every guest that has a volume, if what it would see changed. */
function republish() {
	if (!hosting()) return;
	// a private open is loading: the listings wait for how it ends (what they name is not answered meanwhile)
	if (privateOpenInFlight()) return scheduleRepublish();
	const all = currentProjection();
	for (const [peerId, prior] of sentTo) {
		const proj = projectionFor(peerId, all);
		// a role change (made viewer / editor) is resent too: it decides Save on host on the guest
		if (JSON.stringify(prior.proj) === JSON.stringify(proj) && prior.scope === get(shareScope) && prior.role === roleOf(peerId) && prior.project === (activeProjectNow()?.name ?? '')) continue;
		sendVolume(peerId, proj);
	}
}

/** @type {any} */ let republishTimer = null;
function scheduleRepublish() {
	clearTimeout(republishTimer);
	republishTimer = setTimeout(republish, 400);
}

let watching = false;
/** Watch what the projection is made of (once, from the first guest on). */
function watch() {
	if (watching) return;
	watching = true;
	// projectManifest: a file's index row (what makes it shared) can go; currentLevel: going private
	for (const store of [explorerItems, explorerFolders, currentLevel, sceneAssets, shareScope, rolesInfo, peerScenes, projectManifest, sceneFilesScope, activeSessionProject, sceneRefs])
		/** @type {any} */ (store).subscribe(() => {
			// a send already running must obey the new sharing at once, not at its next slice or listing:
			// every send, a volume guest's or any peer's asked file
			const stopped = recheckSends();
			if (stopped) note('sharing changed: stopped ' + stopped + ' send(s)');
			if (sentTo.size) scheduleRepublish();
		});
}

/**
 * A connection to `peerId` opened (peerHandler's handshake, which only calls this while we host).
 * The handshake's own `conn` is used: at that moment `peers.connections` may not list it yet, which
 * left a guest with no volume at all whenever the two raced (measured on a busy machine). A send
 * that still finds no open conn is retried a few times.
 * @param {string} peerId @param {any} [conn]
 */
export function volumePeerOpened(peerId, conn) {
	if (!hostOf(peerId)) return;
	if (conn) handshakeConns.set(peerId, conn);
	watch();
	// session projects P1: the first guest asks "Turn this into a project?" (or picks up the project this
	// room already works in, after a host reload)
	try {
		sessionGuestJoined(peerId, [...sentTo.keys()].filter((k) => k !== peerId).length);
	} catch (e) {
		console.warn('session project', e);
	}
	let tries = 0;
	const attempt = () => {
		if (!hostOf(peerId)) return;
		if (!sendVolume(peerId) && ++tries < 6) setTimeout(attempt, 1000);
	};
	attempt();
}

/** The guest asked for bytes. Only a hash in what we SENT it is answered. @param {string} from @param {any} data */
function answerVolumeGet(from, data) {
	const hash = String(data?.hash ?? '');
	const sent = hostOf(from) ? sentTo.get(from) : null;
	// re-check against the CURRENT scope too: a scope narrowed since the last send must already bite
	if (!sent || !projectionHas(sent.proj, hash) || !projectionHas(projectionFor(from), hash)) {
		note('refused volget ' + hash.slice(0, 12) + ' from ' + from);
		sendTo(from, { type: 'assetmissing', hash });
		return;
	}
	note('answer volget ' + hash.slice(0, 12) + ' to ' + from);
	void answerAssetRequest(from, { hash }, { allow: () => hostOf(from) && sentTo.has(from) && projectionHas(projectionFor(from), hash) });
}

/** Every hash-shaped word in the open scene, at most a few seconds old. Only a request for a file we hold that
 * nothing else explains comes here, because reading the whole scene is not free. The chats and the game's
 * state (outcome, variables) stay out: their text is not a reference, and people below Editor may write them.
 * @type {{words: Set<string>, at: number, stands: string, running: Promise<Set<string>> | null}} */
const sceneWords = { words: new Set(), at: 0, stands: '', running: null };
const SCENE_WORDS_MS = 5000;
// they count for the scene they were read in: every scene switch clears the old scene first (a save or a rename does not)
sceneClearHandlers.push(() => Object.assign(sceneWords, { words: new Set(), at: 0 }));

/** the least time between two reads that a new object asks for: a "no" inside it waits, reading the scene is not free */
const SCENE_WORDS_AGAIN_MS = 1000;

/** what stands in the scene, as one cheap mark: it changes with every object added or removed (a spawner's copies
 * are not part of what is read, so they do not count) */
function sceneStands() {
	const children = (/** @type {any} */ (get(objectsGroup))?.children ?? []).filter((/** @type {any} */ c) => !isTransient(c));
	return children.length + ' ' + (children[children.length - 1]?.uuid ?? '');
}

/** the one wait all early askers share @type {Promise<void> | null} */
let wordsPause = null;

/** The words, read once more although the ones at hand are recent: at most once a second, for all askers together.
 * The pause stays outside `running`: a reader that needs the scene as it is NOW never waits for it.
 * @returns {Promise<Set<string>>} */
async function readSceneWordsAgain() {
	const wait = Math.min(SCENE_WORDS_AGAIN_MS, SCENE_WORDS_AGAIN_MS - (Date.now() - sceneWords.at));
	if (wait > 0) {
		wordsPause ??= new Promise((r) => setTimeout(r, wait)).then(() => {
			wordsPause = null;
		});
		await wordsPause;
	}
	return readSceneWords(true);
}

/** @param {boolean} [again] read even when the words at hand are recent @returns {Promise<Set<string>>} */
function readSceneWords(again = false) {
	if (!again && Date.now() - sceneWords.at < SCENE_WORDS_MS) return Promise.resolve(sceneWords.words);
	sceneWords.running ??= import('./sessions')
		.then((m) => {
			// the game's state stays out like the chats: anybody playing may write its outcome and variables
			const { chats: _chats, game: _game, ...scene } = m.buildSessionPayload('', { thumbnail: false, refsOnly: true });
			const words = new Set(JSON.stringify(scene)?.match(/[0-9a-f]{32,}/g) ?? []);
			// a private scene's words are for the caller alone, never kept for a later ask
			const keep = !holdsPrivate();
			sceneWords.words = keep ? words : new Set();
			sceneWords.at = keep ? Date.now() : 0;
			sceneWords.stands = sceneStands();
			return words;
		})
		.finally(() => {
			sceneWords.running = null;
		});
	return sceneWords.running;
}

/** What the current settings say about one peer and one file, for `assetAnswerable`.
 * @param {string} from @param {string} hash @param {number} [wordsAge] how old the scene's words may be
 * @returns {{shared?: boolean, inScene?: boolean, refHeld?: boolean, sceneOpen?: boolean, inScope?: boolean, projectOnly?: boolean, inProject?: boolean, guest?: boolean, elsewhere?: boolean, handShared?: boolean}} */
function assetFacts(from, hash, wordsAge = SCENE_WORDS_MS) {
	/** @type {any} */
	const doc = get(projectManifest);
	// "Files added to a scene: Only people in that scene": for a peer in another scene a file counts as shared
	// only when somebody shared it BY HAND, and the open scene's files are not offered at all
	const elsewhere = sceneFilesRoomOnly() && !sameRoomOrUnknown(from);
	// "This project": a project record holding the hash is the only yes (sessionVolumeCore.assetAnswerable)
	// The project travels to the guests we host and sent it to; under "Only people in that scene" a guest
	// standing in another scene gets only a project file somebody shared by hand (as everywhere else)
	if (projectOnly()) {
		const held = holdsPrivate() ? [] : projectRecords().filter((i) => i.hash === hash);
		return {
			projectOnly: true,
			inProject: held.length > 0,
			guest: hostOf(from) && sentTo.has(from),
			elsewhere,
			handShared: fileSharedFor(held, hash, true)
		};
	}
	// the scene names it; "My files in a scene: Only ones I added or shared" counts it only when we vouch for it
	const named = !elsewhere && (sceneHashes().has(hash) || (Date.now() - sceneWords.at < wordsAge && sceneWords.words.has(hash)));
	const trusted = named && refTrusted(hash);
	return {
		shared: fileSharedFor(get(explorerItems), hash, elsewhere),
		inScope:
			(hostOf(from) && sentTo.has(from) && projectionHas(projectionFor(from), hash)) ||
			// a travel by name pulls the scene's current version from whoever holds it, wherever that peer stands;
			// (isOwnCurrentScene: the histories are the session's union, so only OUR scene file of that name counts)
			(projectScenesTravel(get(shareScope), holdsPrivate()) && isOwnCurrentScene(doc, hash, itemsByHash(hash), isScenePrivateHere)),
		// also closed while a private open is still loading: its content stands here before its record does
		sceneOpen: !holdsPrivate(),
		inScene: trusted,
		refHeld: named && !trusted,
		elsewhere
	};
}

/** the left-out notice last shown (the same files are not announced again for a while) */
const leftOutSaid = { key: '', at: 0 };
const LEFT_OUT_AGAIN_MS = 10 * 60 * 1000;

/**
 * The files a scene file written now may carry, when this device narrows it (else null):
 *   "My files in a scene: Only ones I added or shared": a file we vouch for, one the person said Share for, or a
 *     record that is shared. A file on the held list never rides on a reference alone.
 *   "This project" while we host: a record of the project, or a file we vouch for (the sweep copies those in).
 * `leftOut` tells the person here, by the names on their own records; nobody else is told which files.
 * @returns {Promise<{may: (hash: string) => boolean, leftOut: (hashes: string[]) => void} | null>}
 */
export async function sceneFileCarries() {
	const strict = sceneRefsStrict();
	const project = projectOnly();
	if (!strict && !project) return null;
	// what the scene names right now is known before the file is written
	holdScanFiles();
	const vouched = hostVouched();
	/** @type {any[]} */
	const items = get(explorerItems) ?? [];
	const inProject = project ? new Set(projectRecords().map((i) => i.hash)) : null;
	const strictMay = (/** @type {string} */ h) => allowedRefs.has(h) || vouched.has(h) || fileSharedFor(items, h, false);
	return {
		may: (hash) => (inProject ? inProject.has(hash) || vouched.has(hash) : strictMay(hash)),
		leftOut: (hashes) => {
			const held = hashes.filter((h) => !!itemByHash(h));
			if (!held.length) return;
			note('scene file left out ' + held.map((h) => h.slice(0, 12)).join(' '));
			const key = [...held].sort().join(' ');
			if (leftOutSaid.key === key && Date.now() - leftOutSaid.at < LEFT_OUT_AGAIN_MS) return;
			leftOutSaid.key = key;
			leftOutSaid.at = Date.now();
			const own = (/** @type {string} */ h) => items.find((i) => i?.hash === h && i.share !== 'peer') ?? itemByHash(h);
			showToast(sceneFileLeftOutText(held.map((h) => String(own(h)?.name ?? 'a file')), !!inProject));
		}
	};
}

/** the "Send it to people in this session?" questions: one open at a time, each file asked once
 * @type {{q: ReturnType<typeof createCopyQuestions>, waiting: Set<string>, later: any}} */
const refAsk = { q: createCopyQuestions(), waiting: new Set(), later: null };

/** Is any peer linked right now? */
function anyLinked() {
	/** @type {any} */
	const p = get(peers);
	return Object.values(p?.connections ?? {}).some((/** @type {any} */ c) => !!c?.open);
}

/** The strict setting's answer for a PUSH of a file nobody shared yet (assetShare.sendAsset): yes when we vouch
 * for it or the person said Share; otherwise no push and the person is asked. With nobody linked there is
 * nobody to send to, and nothing is marked shared on a reference alone. @param {string} hash */
export function scenePushTrusted(hash) {
	if (!sceneRefsStrict()) return true;
	if (!anyLinked()) return false;
	if (allowedRefs.has(hash) || hostVouched().has(hash)) return true;
	note('held push ' + hash.slice(0, 12));
	if (!holdsPrivate()) askSceneRef(hash);
	return false;
}

/** A peer asked for a file the scene names and we do not vouch for, or a push of one was held. @param {string} hash */
function askSceneRef(hash) {
	// kept on this device until the person shares it: a reload or a new room does not make it "the scene as I left it"
	holdUnvouched([hash], { allowed: allowedRefs });
	if (refAsk.q.covered(hash) || refAsk.waiting.size >= 200) return;
	refAsk.waiting.add(hash);
	openRefQuestion();
}

function openRefQuestion() {
	const q = refAsk.q;
	for (const h of [...refAsk.waiting]) if (q.covered(h) || !itemByHash(h)) refAsk.waiting.delete(h);
	if (!refAsk.waiting.size) return;
	const again = () => {
		if (!refAsk.later) refAsk.later = setTimeout(() => ((refAsk.later = null), openRefQuestion()), q.wait() + 50);
	};
	const open = q.offer([...refAsk.waiting].slice(0, REF_QUESTION_MAX));
	if (!open) return again();
	for (const h of open.hashes) refAsk.waiting.delete(h);
	// the name on the person's OWN record (a card a peer's row made carries a name the peer chose)
	const own = (/** @type {string} */ h) => /** @type {any[]} */ (get(explorerItems) ?? []).find((i) => i?.hash === h && i.share !== 'peer') ?? itemByHash(h);
	const names = open.hashes.map((h) => String(own(h)?.name ?? 'a file'));
	const settle = (/** @type {boolean} */ yes) => {
		const list = q.settle(open.id, yes);
		if (!list) return; // answered already, or too late (a button left in the notification history)
		if (refAsk.waiting.size) again();
		if (!list.length) return;
		// the press shares what the scene STILL names (read again: the reference may be gone by now)
		sceneWords.at = 0;
		void readSceneWords()
			.catch(() => new Set())
			.then((words) => {
				if (holdsPrivate()) return;
				const scene = sceneHashes();
				for (const h of list) {
					if (!scene.has(h) && !words.has(h)) continue;
					allowedRefs.add(h);
					releaseHeld([h]);
					note('scene ref allowed ' + h.slice(0, 12));
					// the person's own Share: a session share like any file they add to the scene
					void sendAsset(h).catch(() => {});
				}
				if (sentTo.size) scheduleRepublish();
			});
	};
	note('scene ref question ' + open.hashes.map((h) => h.slice(0, 12)).join(' '));
	showToast(
		sceneRefQuestionText(names),
		[
			{ label: 'Share', action: () => settle(true) },
			{ label: 'Keep private', action: () => settle(false) }
		],
		{ keep: true }
	);
}

// the scene reader is loaded ahead while the strict setting is on, so the read below is not behind a download
sceneRefs.subscribe((v) => {
	if (v === 'mine' && typeof window !== 'undefined') void import('./sessions').catch(() => {});
});

// the files the scene names in free text (a note, a name) when this room's first guest came: read at that
// moment, so the strict setting knows them as the host's own too
onBeforeCaptured((room) => {
	if (!holdingRefs()) return;
	sceneWords.at = 0;
	wordsBefore = room;
	void readSceneWords()
		.then((words) => extendBefore(room, [...words].filter((h) => !!itemByHash(h))))
		.catch(() => {})
		.finally(() => {
			if (wordsBefore === room) wordsBefore = '';
		});
});

// ---- strict setting: the held list (sessionProject.holdUnvouched) is kept current while anybody is linked ----
// A reference is written by whoever edits; the list has to know it before a reload or a new room could take the
// scene as it stands for "the scene as I left it", whether or not anybody asked for the file meanwhile.
/** the room whose "before the guests" free-text read is still running (its words are not held meanwhile) */
let wordsBefore = '';
const HOLD_SCAN_MS = 15000;
/** @type {any} */ let holdTick = null;
/** @type {any} */ let holdWordsTimer = null;
let holdLinked = false;
let holdFilesKey = '';

/** The scene's own file list, now (cheap). */
function holdScanFiles() {
	if (!holdingRefs()) return;
	const added = holdUnvouched(sceneHashes(), { allowed: allowedRefs });
	if (added.length) note('held ' + added.map((h) => h.slice(0, 12)).join(' '));
}

/** The files the scene names in free text too (reads the scene). */
function holdScanWords() {
	if (!holdingRefs()) return;
	holdScanFiles();
	if (wordsBefore) return;
	sceneWords.at = 0;
	void readSceneWords()
		.then((words) => {
			if (wordsBefore) return;
			const added = holdUnvouched([...words].filter((h) => !!itemByHash(h)), { allowed: allowedRefs });
			if (added.length) note('held (text) ' + added.map((h) => h.slice(0, 12)).join(' '));
		})
		.catch(() => {});
}

// a private scene was left: the list of the scene's files is read again before any ask is judged by it
let wasPrivate = typeof window !== 'undefined'; // loaded late: one may have been left just now
currentLevel.subscribe(() => {
	const now = amPrivate();
	if (wasPrivate && !now) refreshSceneAssetsNow();
	wasPrivate = now;
});

if (typeof window !== 'undefined') {
	peers.subscribe(() => {
		const linked = anyLinked();
		if (linked && !holdTick) holdTick = setInterval(holdScanWords, HOLD_SCAN_MS);
		if (!linked && holdTick) {
			clearInterval(holdTick);
			holdTick = null;
		}
		// the last link closed: what the scene names now is read once more
		if (holdLinked && !linked) holdScanWords();
		holdLinked = linked;
	});
	sceneAssets.subscribe(() => {
		if (!holdingRefs()) return;
		// a loose file's own list may fill a moment after the file opened
		if (Date.now() - openedFileAt < OPENED_FILE_MS) holdOpenedFile();
		if (!anyLinked()) return;
		holdScanFiles();
		// the store also fires on a safety tick with nothing changed: read the free text only when the list moved
		const key = [...sceneHashes()].sort().join(' ');
		if (key === holdFilesKey) return;
		holdFilesKey = key;
		clearTimeout(holdWordsTimer);
		holdWordsTimer = setTimeout(holdScanWords, 2000);
	});
	window.addEventListener('pagehide', () => {
		if (holdLinked) holdScanWords();
	});
	// a scene file somebody handed us (opened from disk): its references are not ours until we share the files
	currentLevel.subscribe((/** @type {any} */ level) => {
		if (!level?.unsaved || !openedFileCarried(level.fromFile) || !holdingRefs()) return;
		openedFileAt = Date.now();
		setTimeout(() => holdOpenedFile(true), 0);
		setTimeout(() => holdOpenedFile(true), 3000);
	});
}

/** when a loose scene file was last opened on this page */
let openedFileAt = 0;
const OPENED_FILE_MS = 5000;

/** A scene file opened from disk: every file of ours it names without bringing the bytes is held (nothing in it
 * is "the scene as I left it"). Only a file opened from disk (`fromFile`): the person's own Library and Sessions
 * scenes are theirs. @param {boolean} [text] read the scene's free text too */
function holdOpenedFile(text = false) {
	/** @type {any} */
	const level = get(currentLevel);
	const carried = level?.unsaved ? openedFileCarried(level.fromFile) : null;
	if (!carried || !holdingRefs()) return;
	const allowed = { has: (/** @type {string} */ h) => allowedRefs.has(h) || carried.has(h) };
	const hold = (/** @type {Iterable<string>} */ named) => {
		const added = holdUnvouched(named, { allowed, everything: true });
		if (added.length) note('held (opened file) ' + added.map((h) => h.slice(0, 12)).join(' '));
	};
	hold(sceneHashes());
	if (!text) return;
	sceneWords.at = 0;
	void readSceneWords()
		.then((words) => hold([...words].filter((h) => !!itemByHash(h))))
		.catch(() => {});
}

// "This project": a pushed scene file reaches a peer only when that peer's ask for it would be answered
setPushScope((peerId, hash) => assetAnswerable(assetFacts(peerId, hash)));
// "This project": the project document names only the project's scenes (and the one everyone stands in)
setProjectScenesProbe(() => {
	if (!projectOnly()) return null;
	const names = new Set();
	const hashes = new Set();
	const folders = get(explorerFolders);
	const id = activeProjectId();
	if (id)
		for (const i of levelItems()) {
			if (!i?.hash || !inProjectFolder(folders, id, i.folderId)) continue;
			names.add(levelSceneName(i.name));
			hashes.add(i.hash);
		}
	return {
		names,
		hashes,
		open: /** @type {any} */ (get(currentLevel))?.name || undefined,
		files: new Set(projectRecords().map((i) => i.hash)),
		inFolder: (fid) => !!id && !!fid && inProjectFolder(folders, id, fid)
	};
});
// the document sent before this module loaded named nothing of the device (projectManifest fails closed): send it
// again now that the project's scenes can be told apart
if (get(shareScope) === 'thisProject' && !get(sessionHost)) sendProjectManifest('');

/** May this peer have the picture of a file we push on share? The rule an ask for its bytes follows, from what is
 * known now (the scene is not re-read for a push). @param {string} peerId @param {string} hash */
export function thumbMayGo(peerId, hash) {
	return assetAnswerable(assetFacts(peerId, hash));
}

/**
 * A peer asked for a file by its content hash. Knowing a hash is not a permission: the answer is worked
 * out here, from the current settings, on every request, and again while the bytes are on their way.
 * @param {string} from @param {any} data
 */
export async function answerAssetAsk(from, data) {
	const hash = String(data?.hash ?? '');
	watch();
	const refuse = () => {
		note('refused getasset ' + hash.slice(0, 12) + ' from ' + from);
		if (!data?.thumb) sendTo(from, { type: 'assetmissing', hash });
	};
	// not held: the plain "no" with no more work (`hash` below is therefore a real, whole hash)
	if (!itemByHash(hash)) return refuse();
	let facts = assetFacts(from, hash);
	if (!assetAnswerable(facts) && facts.sceneOpen) {
		try {
			// a file placed a moment ago is asked for at once, by every peer its object reached: words read before
			// that object stood here do not know it yet, and a "no" is final for the asker. Read again then
			const words = await (!sceneWords.words.has(hash) && sceneWords.stands !== sceneStands() ? readSceneWordsAgain() : readSceneWords());
			const again = assetFacts(from, hash);
			// the open scene's files are not offered to a peer standing in another scene (as in assetFacts)
			const named = !again.elsewhere && words.has(hash);
			const trusted = named && refTrusted(hash);
			facts = { ...again, inScene: trusted, refHeld: named && !trusted };
		} catch (e) {
			console.warn('asset request', e);
		}
	}
	if (!assetAnswerable(facts)) {
		// held back only because nobody here vouches for the scene's reference: the person is asked (the
		// peer hears the same plain "no" as for any file)
		if (refusedAsUnvouched(facts)) askSceneRef(hash);
		return refuse();
	}
	if (data?.thumb) return answerAssetThumbRequest(from, data);
	return answerAssetRequest(from, { hash }, {
		allow: () => {
			// between slices of a long send: the scene is read again only when nothing else vouches for
			// the file, in the background, so a send never waits on it
			const now = assetFacts(from, hash, SCENE_WORDS_MS * 6);
			if (now.sceneOpen && !now.shared && !now.inScope && Date.now() - sceneWords.at >= SCENE_WORDS_MS) void readSceneWords().catch(() => {});
			return assetAnswerable(now);
		}
	});
}

/** when each guest's last sync ask was answered (a few a second at most) @type {Map<string, number>} */
const syncAnswered = new Map();

/** this device's peer id in the session ('' before there is one) */
function myPeerId() {
	return String(/** @type {any} */ (get(peers))?.peer?.id ?? '');
}

/**
 * Session projects P2: a guest's copy of THIS project asks what the project holds now (file id -> hash) and for
 * the same-host signature over its fresh nonce. Answered only for the project we work in, only with rows this
 * guest was sent and would be sent now (the listing's own boundary). The signature names both ends of this link
 * (sessionProjectSync.signSyncAnswer), so it proves nothing to anybody but this guest; the key never travels.
 * @param {string} from @param {any} data
 */
async function answerSync(from, data) {
	// a refusal echoes the ask's nonce (the guest drops anything that does not)
	const refuse = () => void sendTo(from, { type: 'volhash', handle: 'sync', ...(validSyncNonce(data?.nonce) ? { nonce: data.nonce } : {}) });
	try {
		const sent = hostOf(from) ? sentTo.get(from) : null;
		const act = projectOnly() ? activeProjectNow() : null;
		const last = syncAnswered.get(from) ?? 0;
		// while our scene is private nothing is shown: no answer at all (the guest's copy stays as it is)
		if (!sent || !act || holdsPrivate() || data?.project !== act.id || !validSyncNonce(data?.nonce) || Date.now() - last < 400) return refuse();
		if (syncAnswered.size > 256) syncAnswered.clear();
		syncAnswered.set(from, Date.now());
		// what this guest may see right now: rows in the listing it was sent AND in what it would be sent now
		const rowsNow = () => {
			const now = hostOf(from) ? sentTo.get(from) : null;
			if (!now || !projectOnly() || activeProjectNow()?.id !== act.id) return null;
			const live = new Set(projectionFor(from).items.map((/** @type {any} */ l) => l.id + ' ' + l.hash));
			return cleanSyncFiles(now.proj.items.filter((/** @type {any} */ r) => live.has(r.id + ' ' + r.hash)).map((/** @type {any} */ r) => [r.id, r.hash]));
		};
		const files = rowsNow();
		// fewer rows than the project holds = this guest is shown only part of it (another scene, a listing on its
		// way): signed, so the guest does not take a file it is not shown for a deleted one
		const partial = !!files && files.size < Math.max(currentProjection().items.length, projectRecords().length);
		const signed = files ? await signSyncAnswer(act.id, data.nonce, from, files, partial) : null;
		// read again AFTER the awaits: a row that left this guest's view meanwhile is not sent (the guest asks again
		// with the next listing)
		const after = signed ? rowsNow() : null;
		if (!files || !signed || !after || JSON.stringify([...after]) !== JSON.stringify([...files])) return refuse();
		sendTo(from, { type: 'volhash', handle: 'sync', project: act.id, nonce: data.nonce, pub: signed.pub, proof: signed.proof, ...(partial ? { part: true } : {}), files: [...files] });
		note('out sync to ' + from + ' ' + files.size + ' files');
	} catch (e) {
		console.warn('session project sync answer', e);
		refuse();
	}
}

/** The guest opens or copies a listed file: tell it which file that is. @param {string} from @param {any} data */
function answerVolumeResolve(from, data) {
	const handle = String(data?.handle ?? '');
	if (handle === 'sync') return void answerSync(from, data);
	const sent = hostOf(from) ? sentTo.get(from) : null;
	const hash = sent ? [...sent.handles].find(([, h]) => h === handle)?.[0] : null;
	const shown = !!hash && projectionHas(/** @type {any} */ (sent).proj, hash) && projectionHas(projectionFor(from), hash);
	sendTo(from, { type: 'volhash', handle, ...(shown ? { hash } : {}) });
}

/** Saves a peer may start: one at a time here, and a pause per peer */
const SAVE_GAP_MS = 3000;
let hostSaving = false;
/** @type {Map<string, number>} */
const lastSaveAsk = new Map();

/** the objects on this page a peer can hold too (a draft never leaves its page) */
const sharedObjectCount = () => (get(objectsGroup)?.children ?? []).filter((/** @type {any} */ o) => !o.userData?.__localOnly).length;

/** The guest pressed Save on host. @param {string} from @param {any} data */
async function answerVolumeSave(from, data) {
	const id = String(data?.id ?? '');
	/** @type {{ok: boolean, name?: string, error?: string, objectCount?: number, bytes?: number, warning?: string}} */
	let result;
	const now = Date.now();
	if (!hostOf(from) || !sentTo.has(from)) result = { ok: false, error: 'only the session host can save on the host' };
	else if (roleOf(from) === 'viewer') result = { ok: false, error: 'view-only peers cannot save on the host. Copy to my library instead' };
	else if (!sameRoomOrUnknown(from)) result = { ok: false, error: 'you are in another scene than the host' };
	// a page here holding under half of what the asker holds is a host that lost the scene: never a thin file that reads as saved
	else if (emptyHostRefusal(sharedObjectCount(), data?.count)) result = { ok: false, error: /** @type {string} */ (emptyHostRefusal(sharedObjectCount(), data?.count)) };
	else if (hostSaving || now - (lastSaveAsk.get(from) ?? 0) < SAVE_GAP_MS) result = { ok: false, error: 'the host is busy saving, try again in a moment' };
	else {
		hostSaving = true;
		lastSaveAsk.set(from, now);
		try {
			const { saveSceneOnHost } = await import('./hostSave');
			result = await saveSceneOnHost({}, { by: nameOf(from), role: roleOf(from), remote: true });
		} catch (e) {
			// ANSWER EVEN A THROW: the guest is waiting on this ack, and silence reads as "no answer" 30 s later
			console.warn('save on host', e);
			result = { ok: false, error: 'the save failed on the host' };
		} finally {
			hostSaving = false;
		}
	}
	note('volsave from ' + from + ': ' + (result.ok ? 'saved ' + result.name : result.error));
	/** @type {any} */
	const ack = { type: 'volsaveack', id, ok: result.ok };
	if (result.name) ack.name = result.name;
	if (result.error) ack.error = result.error;
	// what the file holds, so the asker reads numbers and not only "ok" (additive: an older guest ignores them)
	for (const k of SAVE_FACTS) if (Number.isFinite(result[k])) ack[k] = result[k];
	if (typeof result.warning === 'string') ack.warning = result.warning;
	sendTo(from, ack);
}

// =================================================================================================
// GUEST
// =================================================================================================

// the store and its two lookups live in a leaf (the Explorer renders them from boot); re-exported here
export { sessionVolumes, sessionVolumeById, isSessionVolumeId };
/** @typedef {import('./sessionVolumeState').SessionVolume} SessionVolume */

/** @param {string} from @param {any} data */
function applyVolumeIndex(from, data) {
	const id = sessionVolumeId(from);
	const project = cleanVolumeProject(data.project);
	// session projects P1: the same project's volume left greyed when its host went away comes back as this one,
	// only from that same host (another peer naming the project's id never clears it)
	if (project)
		sessionVolumes.update((list) => list.filter((v) => !returnsAs(v, project, id, from)));
	const prior = sessionVolumeById(id);
	const thumbs = new Map((prior?.items ?? []).map((i) => [i.hash, i.thumbnail]));
	// the host's name as OUR peer list has it (the name a project volume's suffix and tooltip show); the name the
	// host's own listing carries only when the list has none yet
	const listed = (/** @type {any[]} */ (get(userdata)) ?? []).find((u) => Array.isArray(u) && u[0] === from)?.[1];
	const host = String(listed || data.host || nameOf(from)).slice(0, 60);
	/** @type {SessionVolume} */
	const vol = {
		id,
		peerId: from,
		// a project's volume is called by the project's name ("Castle"), unless that name would pass for a Library
		// root, a session or another volume (then the host's session follows it); otherwise "<HOST>'s session"
		name: project
			? projectVolumeName(project.name, host, get(sessionVolumes).filter((v) => v.id !== id).map((v) => v.name))
			: sessionVolumeName(host),
		host,
		...(project ? { project } : {}),
		scope: normalizeShareScope(data.scope),
		role: data.role === 'viewer' ? 'viewer' : 'editor',
		folders: safeFolderTree(
			(data.folders ?? []).map((/** @type {any} */ f) => ({
				id: String(f.id),
				name: String(f.name ?? 'Folder').slice(0, 200),
				parentId: f.parentId == null ? null : String(f.parentId)
			}))
		),
		items: (data.items ?? []).map((/** @type {any} */ r) => ({
			id: 'sv:' + String(r.id),
			name: String(r.name ?? 'file').slice(0, 200),
			kind: String(r.kind ?? 'text'),
			folderId: r.folderId == null ? null : String(r.folderId),
			hash: String(r.hash),
			size: Math.max(0, Number(r.size) || 0),
			thumbnail: thumbs.get(String(r.hash)) ?? null,
			createdAt: 0
		})),
		session: true,
		readOnly: true,
		rev: Number(data.rev) || 0,
		at: prior?.at ?? Date.now()
	};
	sessionVolumes.update((list) => (prior ? list.map((v) => (v.id === id ? vol : v)) : [...list, vol]));
	note('in volidx from ' + from + ' ' + vol.items.length + ' rows, scope ' + vol.scope);
	// session projects P2: our copy of this project (if we made one) is compared with what the host holds now
	if (project) syncSoon(id);
}

/** what one volume's thumbnails may hold */
const THUMB_BYTES = 32 * 1024 * 1024;

/** @param {string} from @param {any} data */
function applyVolumeThumbs(from, data) {
	const id = sessionVolumeId(from);
	/** @type {Record<string, string>} */
	const thumbs = Object.create(null);
	let room = THUMB_BYTES - (sessionVolumeById(id)?.items ?? []).reduce((n, i) => n + (i.thumbnail?.length ?? 0), 0);
	for (const [hash, t] of Object.entries(data.thumbs ?? {}))
		if (typeof t === 'string' && t.startsWith('data:image/') && t.length <= 200000 && (room -= t.length) >= 0) thumbs[hash] = t;
	sessionVolumes.update((list) =>
		list.map((v) =>
			v.id !== id ? v : { ...v, items: v.items.map((i) => (thumbs[i.hash] ? { ...i, thumbnail: thumbs[i.hash] } : i)) }
		)
	);
}

/** Unmount one host's volume (it left, or we did). @param {string} peerId */
export function dropSessionVolume(peerId) {
	const id = sessionVolumeId(peerId);
	sentTo.delete(peerId);
	handshakeConns.delete(peerId);
	heldForHost.delete(peerId);
	lastSaveAsk.delete(peerId);
	const vol = sessionVolumeById(id);
	if (!vol) return;
	// session projects P1: a project's volume stays, greyed, "<host> is away", until that project is hosted again
	// (applyVolumeIndex) or we leave the session. Nothing can be opened from it meanwhile
	if (vol.project) {
		sessionVolumes.update((list) => list.map((v) => (v.id === id ? { ...v, away: true, awayText: awayLabel(v.host) } : v)));
		note('away ' + id);
		return;
	}
	sessionVolumes.update((list) => list.filter((v) => v.id !== id));
	note('unmounted ' + id);
}

/** We left the session: every session volume goes, and the host side forgets its guests. */
export function dropAllSessionVolumes() {
	sentTo.clear();
	handshakeConns.clear();
	copyFolders.clear();
	if (get(sessionVolumes).length) sessionVolumes.set([]);
}

/** how many byte pulls this page has sent (the e2e's "no bytes until open") */
let pullCount = 0;

/**
 * Ask the person before a big pull. Resolves true to go ahead.
 * @param {number} bytes @param {SessionVolume} vol
 */
export async function confirmPull(bytes, vol) {
	if (!needsPullConfirm(bytes)) return true;
	const answer = await showChoice({
		title: pullQuestion(bytes, vol.host),
		message: 'The files stay on ' + vol.host + "'s device until you open or copy them.",
		choices: [{ value: 'go', label: 'Download' }]
	});
	note('confirm ' + bytes + ' -> ' + (answer === 'go' ? 'download' : 'cancel'));
	return answer === 'go';
}

/**
 * The bytes of one volume file, pulled from the host by hash (never landing in the Library).
 * `direct` = always fetched from the host, even when this Library already holds the same bytes (a synced copy's
 * upkeep: which files are asked for must not tell what else the guest holds).
 * `max` = the most bytes this pull may bring (the size the caller decided on; the row's own otherwise).
 * @param {string} volumeId @param {string} itemId @param {{confirmed?: boolean, direct?: boolean, max?: number}} [opts]
 * @returns {Promise<Blob | null>}
 */
export async function sessionVolumeBlob(volumeId, itemId, opts = {}) {
	const vol = sessionVolumeById(volumeId);
	const row = vol?.items.find((i) => i.id === itemId);
	if (!vol || !row) return null;
	if (vol.away) {
		showToast(vol.awayText || awayLabel(vol.host));
		return null;
	}
	if (!opts.confirmed && !(await confirmPull(row.size, vol))) return null;
	pullCount++;
	note('pull ' + row.name + ' ' + row.hash.slice(0, 12));
	const hash = await hashOfRow(vol.peerId, row.hash);
	const buffer = hash ? await pullVolumeBytes(vol.peerId, hash, { name: row.name, size: opts.max ?? row.size, ...(opts.direct ? { direct: true } : {}) }) : null;
	if (hash) {
		const stopped = takeStoppedByHost(hash);
		if (!buffer && stopped) stoppedRows.add(volumeId + ' ' + itemId);
	}
	note('pulled ' + row.name + ' ' + (buffer ? buffer.byteLength + ' bytes' : 'NOTHING'));
	return buffer ? new Blob([buffer]) : null;
}

/** '<volumeId> <itemId>' pulls the host stopped (its sharing changed) @type {Set<string>} */
const stoppedRows = new Set();
/** Did the host stop this row's last pull? Asked once. @param {string} volumeId @param {string} itemId */
export function pullWasStopped(volumeId, itemId) {
	return stoppedRows.delete(volumeId + ' ' + itemId);
}

/** '<host> <handle>' -> the file's hash, once told @type {Map<string, string>} */
const knownHashes = new Map();
/** '<host> <handle>' -> waiting on the host's answer @type {Map<string, (hash: string | null) => void>} */
const hashAsks = new Map();

/** The content hash behind a row's handle, asked of the host when first needed.
 * @param {string} peerId @param {string} handle @returns {Promise<string | null>} */
function hashOfRow(peerId, handle) {
	const key = peerId + ' ' + handle;
	const known = knownHashes.get(key);
	if (known) return Promise.resolve(known);
	if (!sendTo(peerId, { type: 'volresolve', handle })) return Promise.resolve(null);
	return new Promise((resolve) => {
		const timer = setTimeout(() => settleHashAsk(key, null), 30000);
		hashAsks.get(key)?.(null);
		hashAsks.set(key, (hash) => {
			clearTimeout(timer);
			resolve(hash);
		});
	});
}

/** @param {string} key @param {string | null} hash */
function settleHashAsk(key, hash) {
	const done = hashAsks.get(key);
	hashAsks.delete(key);
	done?.(hash);
}

/** Stop a running pull of one row. @param {string} volumeId @param {string} itemId */
export function cancelSessionPull(volumeId, itemId) {
	const vol = sessionVolumeById(volumeId);
	const row = vol?.items.find((i) => i.id === itemId);
	const hash = vol && row ? knownHashes.get(vol.peerId + ' ' + row.hash) : null;
	if (!vol || !hash || !volumePullRunning(hash)) return false;
	// tell the host too, or it keeps sending the whole file down the link for nothing
	sendTo(vol.peerId, { type: 'volcancel', hash });
	note('out volcancel ' + hash.slice(0, 12));
	return cancelPull(hash);
}

/** '<host peer> <project id>' -> the private Library folder made in this session for copies from that host's
 * project volume (another host showing the same project id never lands in it) @type {Map<string, string>} */
const copyFolders = new Map();
/** @param {SessionVolume} vol */
const copyKey = (vol) => vol.peerId + ' ' + (vol.project?.id ?? '');

/**
 * The Library folder for a volume folder path, made under `into` where missing. The copy keeps the
 * host's folder NAMES; it never reuses the host's folder ids (that would be merging libraries).
 * @param {SessionVolume} vol @param {string | null} volFolderId @param {string | null} into
 * @returns {string | null | undefined} undefined = a project copy's own folder could not be made: nothing is copied
 */
function libraryFolderFor(vol, volFolderId, into) {
	/** @type {string[]} */
	const chain = [];
	let at = volFolderId;
	for (let n = 0; at && n < 64; n++) {
		const f = vol.folders.find((x) => x.id === at);
		if (!f) break;
		chain.unshift(f.name);
		at = f.parentId;
	}
	// session projects P2: "Backups" inside a project copy keeps the guest's own versions; a host folder that reads
	// as that name lands beside it under another
	if (vol.project) for (let i = 0; i < chain.length; i++) if (readsAsBackups(chain[i])) chain[i] = SYNC_HOST_BACKUP_FOLDER;
	let parent = into;
	// session projects P1: a copy from a project's volume goes into a NEW private Library folder named after the
	// project ("Castle (2)" when the name is taken), never one of ours that already exists (it could be shared,
	// or our own project). Copies of the same project in this visit share the folder made for them
	if (parent == null && vol.project) {
		const made = copyFolders.get(copyKey(vol));
		const live = made ? get(explorerFolders).find((f) => f.id === made) : null;
		if (live && (live.parentId ?? null) === null && !(/** @type {any} */ (live).project) && neverShared(live)) parent = live.id;
		else {
			const folder = createFolder(freeRootName(get(explorerFolders), projectFolderName(vol.project.name)), null);
			// no folder of its own, no copy: falling through to the Library root would match the host's folder
			// names against our own root folders
			if (!folder) return undefined;
			copyFolders.set(copyKey(vol), folder.id);
			parent = folder.id;
		}
	}
	for (const name of chain) {
		const held = get(explorerFolders).find((f) => (f.parentId ?? null) === parent && f.name === name);
		parent = held?.id ?? createFolder(name, parent)?.id ?? parent;
	}
	return parent;
}

/**
 * COPY TO MY LIBRARY: the rows' bytes pulled once each and imported as ordinary Library files
 * (`addItemFromBytes`, hash-deduped), keeping each name and its folder path under `into`.
 * @param {string} volumeId @param {string[]} itemIds @param {string | null} [into]
 * @returns {Promise<number>} how many were copied
 */
export async function copySessionItems(volumeId, itemIds, into = null) {
	const vol = sessionVolumeById(volumeId);
	if (!vol) return 0;
	const rows = vol.items.filter((i) => itemIds.includes(i.id));
	if (!rows.length) return 0;
	if (!(await confirmPull(totalBytes(rows), vol))) return 0;
	// session projects P2: a copy of a project lands in the folder our earlier copy of it made (same host only),
	// and what lands there is followed from now on
	const follows = into == null && !!vol.project;
	if (follows) {
		const bound = await boundCopyFolder(vol);
		if (bound) copyFolders.set(copyKey(vol), bound);
	}
	/** @type {{id: string, hash: string, local: string}[]} */
	const bind = [];
	let copied = 0;
	let missing = 0;
	let stopped = 0;
	for (const row of rows) {
		const blob = await sessionVolumeBlob(volumeId, row.id, { confirmed: true });
		if (!blob) {
			missing++;
			if (pullWasStopped(volumeId, row.id)) stopped++;
			continue;
		}
		// the bytes are the host's: the copy keeps who they came from (shareDownload.js)
		const sharedBy = sharerStamp(vol.peerId, vol.host);
		const folder = libraryFolderFor(vol, row.folderId, into);
		if (folder === undefined) {
			missing++;
			continue;
		}
		const hash = knownHashes.get(vol.peerId + ' ' + row.hash) ?? '';
		// a followed copy is its own record in the copy folder (a same-bytes Library file elsewhere is never the
		// one that gets updated); bytes already in that folder are not doubled
		const there = follows && hash ? get(explorerItems).find((i) => i.hash === hash && (i.folderId ?? null) === folder) : null;
		/** @type {any} */
		const item = there ?? (await addItemFromBytes(await blob.arrayBuffer(), row.name, folder, { imported: true, ...(follows ? { allowDuplicate: true } : {}), ...(sharedBy ? { sharedBy } : {}) }));
		if (follows && item?.id && item.hash === hash) bind.push({ id: row.id.slice(3), hash, local: item.id });
		copied++;
	}
	const copyFolder = follows ? copyFolders.get(copyKey(vol)) : null;
	// the binding is made behind the press (it may wait for automatic work): the copy itself is done
	if (copyFolder && bind.length) bindCopy(vol, copyFolder, bind).catch((e) => console.warn('session project sync bind', e));
	if (copied)
		showToast(copied + ' file' + (copied === 1 ? '' : 's') + ' copied into your Library from ' + vol.host + (missing ? ' (' + missing + ' could not be fetched)' : ''));
	else if (stopped === missing && missing) showToast('Stopped by the host: ' + vol.host + ' no longer shares ' + (missing === 1 ? 'that file' : 'those files'));
	else if (missing) showToast(vol.host + ' did not send ' + (missing === 1 ? 'that file' : 'those files'));
	return copied;
}

/** save requests waiting on the host: id -> who answers, and the resolve @type {Map<string, {peer: string, done: (r: any) => void}>} */
const pendingSaves = new Map();
let saveSeq = 0;

/**
 * SAVE ON HOST: ask the host to save the session's scene into ITS library (editors only — the host
 * checks too). Resolves the host's answer.
 * @param {string} volumeId @param {{quiet?: boolean}} [opts]
 * @returns {Promise<{ok: boolean, name?: string, error?: string, objectCount?: number, bytes?: number, warning?: string}>}
 */
export function saveOnHost(volumeId, opts = {}) {
	const vol = sessionVolumeById(volumeId);
	if (!vol) return Promise.resolve({ ok: false, error: 'not in that session any more' });
	if (vol.role === 'viewer') {
		const error = "You're view-only in " + vol.host + "'s session. Use Copy to my library instead";
		if (!opts.quiet) showToast(error);
		return Promise.resolve({ ok: false, error });
	}
	const id = 's' + Date.now().toString(36) + '-' + ++saveSeq;
	/** @type {any} */
	const msg = { type: 'volsave', id, count: sharedObjectCount() }; // `count`: what this page holds, so an empty host page refuses
	if (!sendTo(vol.peerId, msg)) return Promise.resolve({ ok: false, error: vol.host + ' is not connected' });
	note('out volsave to ' + vol.peerId);
	// say so straight away: the answer can take a while on a big scene
	if (!opts.quiet) showToast('Saving on ' + vol.host + '…');
	return new Promise((resolve) => {
		pendingSaves.set(id, { peer: vol.peerId, done: (/** @type {any} */ r) => {
			if (!opts.quiet)
				showToast(r.ok ? 'Saved "' + (r.name ?? 'the scene') + '" on ' + vol.host + "'s device" : 'Save on host failed: ' + (r.error ?? 'no answer'));
			resolve(r);
		} });
		setTimeout(() => {
			const ask = pendingSaves.get(id);
			if (!ask) return;
			pendingSaves.delete(id);
			ask.done({ ok: false, error: vol.host + ' did not answer (an older app version, or the link dropped)' });
		}, SAVE_TIMEOUT_MS);
	});
}

// =================================================================================================
// DISPATCH (peerHandler, lazily)
// =================================================================================================

/** volume messages from a peer that is not my host (yet) @type {Map<string, any[]>} */
const heldForHost = new Map();

/** @param {string} from @param {any} data */
function applyFromHost(from, data) {
	if (data.type === 'volidx') applyVolumeIndex(from, data);
	else applyVolumeThumbs(from, data);
}

/** @param {string} from @param {any} data */
function holdForHost(from, data) {
	if (!heldForHost.has(from) && heldForHost.size >= 4) return;
	const list = heldForHost.get(from) ?? [];
	if (data.type === 'volidx') list.length = 0; // the newest listing replaces what was waiting
	if (list.length < 16) list.push(data);
	heldForHost.set(from, list);
}

// my host is known: its waiting messages apply, the others go. Hosting nobody any more, I forget my guests.
sessionHost.subscribe((host) => {
	if (!host) return;
	for (const data of heldForHost.get(host) ?? []) applyFromHost(host, data);
	heldForHost.clear();
	sentTo.clear();
	handshakeConns.clear();
});

/** @param {string} from @param {any} data */
export function handleVolumeMessage(from, data) {
	try {
		// a volume comes from my session's host; the rows can beat the approval dial-back, so they wait for it
		if (data.type === 'volidx' || data.type === 'volthumbs') {
			if (get(sessionHost) === from) applyFromHost(from, data);
			else holdForHost(from, data);
		} else if (data.type === 'volget') answerVolumeGet(from, data);
		else if (data.type === 'volresolve') answerVolumeResolve(from, data);
		else if (data.type === 'volhash' && data.handle === 'sync') handleSyncAnswer(from, data);
		else if (data.type === 'volhash') {
			const key = from + ' ' + String(data.handle);
			if (data.hash) knownHashes.set(key, String(data.hash));
			settleHashAsk(key, data.hash ? String(data.hash) : null);
		}
		else if (data.type === 'volsave') void answerVolumeSave(from, data);
		else if (data.type === 'volcancel') note('volcancel from ' + from + ': ' + (stopSendingTo(from, String(data.hash)) ? 'stopped' : 'nothing running'));
		else if (data.type === 'volsaveack') {
			const ask = pendingSaves.get(String(data.id));
			if (ask?.peer === from) {
				pendingSaves.delete(String(data.id));
				ask.done({ ok: data.ok === true, ...(data.name ? { name: String(data.name).slice(0, 120) } : {}), ...(data.error ? { error: String(data.error).slice(0, 200) } : {}), ...saveAckFacts(data) });
			}
		}
	} catch (e) {
		note('threw ' + (e instanceof Error ? e.message : String(e)));
		console.warn('session volume', e);
	}
}

initProjectSync({
	send: sendTo,
	volume: sessionVolumeById,
	me: myPeerId,
	pull: (volumeId, itemId, max) => sessionVolumeBlob(volumeId, itemId, { confirmed: true, direct: true, max }),
	cancel: cancelSessionPull,
	folderFor: libraryFolderFor,
	note
});

/** what the e2e reads (the debug hook row exposes the module): this page's pull count and log */
export function volumeDebug() {
	return { pullCount, log: [...volumeLog], sentTo: [...sentTo.keys()] };
}
