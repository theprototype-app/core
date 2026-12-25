import { sceneRefsStrict } from './sceneRefTrust';
import { fileSharedFor } from './sessionVolumeCore.js';
import { get, writable } from 'svelte/store';
import { peers, showToast, userdata } from '../stores/appStore';
import { sharerStamp } from './sharerStamp.js';
import { neverShared, peerPlacementAllowed, inProjectFolder } from './sessionProjectCore.js';
import { openedRecord, activeProjectId } from './sessionProjectState';
import { shareScope } from './shareScope';
import { sessionHost } from './connectionState';
import {
	explorerFolders,
	explorerItems,
	itemBlob,
	itemByHash,
	itemById,
	addItemFromBytes,
	replaceItemBytes,
	hashBytes,
	patchRecord,
	maxItemBytes
} from './explorer';
import { projectManifest, isSyntheticId, itemRowLive } from './projectManifest';
import { sceneFilesRoomOnly, sceneFilesScope } from './sceneFilesScope';
import { idbGet, idbPut } from './idb';
import {
	beginTransfer,
	activateTransfer,
	progressTransfer,
	finishTransfer,
	failTransfer,
	transfers
} from './transferLedger';
import { sendToPeer } from './wire/send.js';

// Shared assets (97): the Explorer library is local, but any file a node USES
// is shared — bytes travel keyed by content hash, PUSHED once on assign and
// PULLED on demand by any peer missing the hash (late joiners, autosave
// restores, session loads). Received files land in the receiver's Explorer
// under a built-in 'Shared' folder so they are visible and reusable.

/**
 * R22-R8: 25 MB, up from 5. The old number existed because ONE message had to hold the
 * whole file; with slices it does not, so the share cap now matches `MAX_ITEM_BYTES` —
 * the Explorer's own import limit — and a file you were allowed to import is a file you
 * are allowed to share. Raising it was not the point of chunking, but it was the most
 * user-visible thing chunking unlocked.
 */
export const MAX_SHARED_BYTES = 25 * 1024 * 1024;
/** 77 K1: the per-kind cap (a video clip may be up to explorer's MAX_VIDEO_BYTES); an older
 * receiver keeps refusing anything over 25 MB, which is right — it cannot play the clip
 * @param {string|null|undefined} kind */
export function maxSharedBytes(kind) {
	return Math.max(MAX_SHARED_BYTES, maxItemBytes(kind));
}

// R22 round 9: `sharedFolderId` is GONE, along with the last thing in the app that could
// create a `Shared` folder. Round 2 narrowed it to "only when the asset has nowhere else
// to go"; round 9 removed the nowhere — see `destinationFor` below.

/**
 * Where should arriving bytes land? The shared index has the answer whenever the file is
 * one somebody shared: its row names a folder, and that folder has already been adopted
 * (folder rows are applied before item rows). Only bytes with NO row fall back.
 *
 * Read through the store rather than importing sharedLibrary: that module imports THIS
 * one, and the row we need is a plain lookup in a document we can already see.
 * @param {string} hash @returns {string | null}
 */
function destinationFor(hash) {
	/** @type {any} */
	const doc = get(projectManifest);
	const row = (doc?.items ?? []).find((/** @type {any} */ r) => r?.hash === hash);
	if (row) {
		const folder = row.folderId
			? get(explorerFolders).find((f) => f.id === row.folderId)
			: null;
		// the row's own folder when we have it, else the library ROOT — never a `Shared`
		// folder, because a shared file has a home the project agrees on
		return folder?.id ?? null;
	}
	// R22 round 9 — THE REPORTED STRAY `Shared` FOLDER, and the second half of its cure.
	//
	// This fallback was the ONLY thing in the app that created that folder, and by round 4
	// it had outlived its reason: every shared file carries placement, cascade publishes
	// the ancestors, so a row's own folder is always resolvable. What still arrives with no
	// row is a SCENE ASSET pushed by `sceneMusic` / `shaderTextures` / `hudImages` /
	// `handModels` / the LUT — bytes the scene needs, pushed on assign and again on the
	// handshake, which is why the folder reappeared around connect time. `markSharedForScene`
	// (below) gives those a row, so this line is now only reached by a hash nothing on the
	// wire describes.
	//
	// It lands at the library ROOT. "Shared" is a meaningful, replicated word in this batch
	// — a share flag, two dot colours, a filter — and a folder wearing it that carries none
	// of that is the kind of thing a user reads as a bug, which is exactly what happened.
	return null;
}

/**
 * 24-C2 — LAND ARRIVING BYTES ON EVERY ROW THAT NAMES THEM. A shared row is `{id, hash}`
 * now, and one hash may have several rows (a copy is a second record holding the same
 * bytes), so a single `addItemFromBytes` at the first row's folder is wrong twice: it
 * leaves the other copies as derived cards nothing will ever fill, and it mints a record
 * under a RANDOM id that no row names — a stray local file beside the shared ones.
 *
 * So: one record PER ROW, each under the row's own id (network identity) with the row's
 * name, placement and adoption marks written at once. A row whose record is already here
 * but holds DIFFERENT bytes is an edit the publisher made — the record follows in place
 * (`replaceItemBytes`), which is what keeps an edited copy one card and one transfer. A
 * legacy (synthetic-id) row still lands by hash, as it always did. Bytes nothing in the
 * document describes — a scene asset pushed before its row, or a hash nobody shared —
 * take the old path: one record at `destinationFor`.
 *
 * Every record written here keeps WHO THE BYTES CAME FROM (`sharedBy`: the participant that sent
 * them, whatever owner the row claims). `from` is absent when the caller is this device reading its own file
 * (a project or session import), and then nothing is stamped.
 * @param {string} hash @param {string} name @param {ArrayBuffer} buffer @param {string} [from]
 * @param {string} [kind] 77: the sender's kind when its name cannot say it (a recorded .webm video)
 */
async function landBytes(hash, name, buffer, from, kind) {
	const sender = from ? String(from) : '';
	const senderName = sender ? ((/** @type {any[]} */ (get(userdata)) ?? []).find((e) => e?.[0] === sender)?.[1] ?? '') : '';
	// the participant the bytes came from, never the owner a row claims (anyone can write that)
	const stamp = () => (sender ? sharerStamp(sender, senderName) : null);
	const kindOpt = kind ? { kind } : {};
	/** @type {any} */
	const doc = get(projectManifest);
	const tombs = doc?.removed?.items ?? {};
	const rows = (doc?.items ?? []).filter(
		(/** @type {any} */ r) => r?.hash === hash && itemRowLive(r, tombs)
	);
	if (!rows.length) {
		const sharedBy = stamp();
		await addItemFromBytes(buffer, name, destinationFor(hash), sharedBy ? { sharedBy, ...kindOpt } : kindOpt);
		return;
	}
	for (const row of rows) {
		const placed =
			row.folderId && get(explorerFolders).some((f) => f.id === row.folderId) ? row.folderId : null;
		// sharing placement checks: bytes from a row never land inside a project
		const folder = peerPlacementAllowed(get(explorerFolders), null, placed) ? placed : null;
		const sharedBy = stamp();
		if (isSyntheticId(row.id)) {
			// a pre-24 row: by hash, through the dedupe — the sweep marks whatever record holds it
			await addItemFromBytes(buffer, row.name ?? name, folder, sharedBy ? { sharedBy, ...kindOpt } : kindOpt);
			continue;
		}
		const held = itemById(row.id);
		if (held) {
			// sharing placement checks: a row naming a file nobody shared never rewrites its bytes
			if (held.hash !== hash && (!neverShared(held) || openedRecord(held.id))) {
				await replaceItemBytes(row.id, buffer);
				// the record now holds bytes that came over the wire, whoever minted it
				if (sharedBy && JSON.stringify(/** @type {any} */ (held).sharedBy ?? null) !== JSON.stringify(sharedBy)) patchRecord(row.id, { sharedBy });
			}
			continue;
		}
		await addItemFromBytes(buffer, row.name ?? name, folder, {
			...kindOpt,
			id: row.id,
			share: 'peer',
			owner: row.owner,
			...(sharedBy ? { sharedBy } : {})
		});
	}
}

/**
 * R22 round 9: a file whose BYTES we are pushing is part of the project by definition, so
 * it gets an index row. Called from `sendAsset`, which is the one path every scene-asset
 * push goes through (a texture assigned to a shader, the scene's music, a HUD image, a
 * hand model, a colour LUT).
 *
 * Sharing the NAME is strictly less exposure than sharing the bytes, and the bytes have
 * already gone — so this cannot leak anything the push did not. It also makes the receiver
 * able to FILE the arriving file, which is what the stray `Shared` folder was standing in
 * for. An explicit unshare still wins: `markSharedForScene` refuses a record whose `share`
 * is already set either way, so a file somebody deliberately unshared is not re-shared by
 * the scene continuing to reference it.
 *
 * A DYNAMIC import, because sharedLibrary imports THIS module — a static edge would close
 * the cycle (the documented moduleSDK rule).
 * @param {string} hash
 */
async function markSharedForScene(hash) {
	try {
		// project scope: the pushed file is the PROJECT's record (pushScopeAllows); a same-bytes record elsewhere in
		// the Library (often the one the project copy came from) is not, and never gets a row because of the push
		const item = projectScoped() ? projectRecordFor(hash) : itemByHash(hash);
		// only a record with NO decision on it: absent = local and never asked about
		if (!item || item.share) return;
		// "Files added to a scene: Only people in that scene": no library row, so nobody elsewhere learns the file
		// (its hash) from the index; the push itself still reaches the scene's people
		if (sceneFilesRoomOnly()) return;
		// ...and only a VISIBLE one. `itemByHash` searches the hidden shelf too, where a
		// record is either an old scene version or a file somebody deleted for everyone —
		// and `shareItem` clears the deleted-log entry, so marking one of those would
		// un-delete a file because the scene still happens to reference it.
		if (!get(explorerItems).some((i) => i.id === item.id)) return;
		/** @type {any} */
		const mod = await import('./sharedLibrary');
		// remembered as shared FOR THE SCENE (not by hand): a later "Only people in that scene" takes its row back
		mod.shareItem?.(item.id, { forScene: true });
	} catch {}
}

/** Push an item's bytes to every peer @param {string} hash */
/**
 * Push an item's bytes to every peer, SLICED (R22-R8) so each one has a progress row.
 *
 * Per CONNECTION rather than one broadcast, which is a real change: `peer.send` fans out
 * internally, and a fan-out cannot be paced against any one channel's buffer or
 * reported as separate transfers. The loop is what makes backpressure and per-peer
 * progress possible at all.
 * @param {string} hash
 */
export async function sendAsset(hash) {
	// project scope: the project's own record travels (its name too), never a same-bytes Library record
	const item = projectScoped() ? projectRecordFor(hash) : itemByHash(hash);
	/** @type {any} */
	const peer = get(peers);
	if (!item || !peer) return;
	// project scope: a push is a send like an answered ask, and goes only where an ask would be answered
	if (!pushScopeAllows(item.hash)) return;
	// "My files in a scene: Only ones I added or shared": a push is scene content like an answered ask, so a
	// file nobody here shared or vouches for is not pushed (and gets no row) on a reference alone
	if (sceneRefsStrict() && !(await strictPushAllows(item))) return;
	// give it a row BEFORE the bytes travel, so the receiver can file it (see above)
	await markSharedForScene(hash);
	const blob = await itemBlob(item.id);
	if (!blob) return;
	if (blob.size > maxSharedBytes(item.kind)) {
		showToast(item.name + ' is over the ' + Math.round(maxSharedBytes(item.kind) / 1048576) + ' MB sharing limit. Peers will not receive it');
		return;
	}
	const conns = Object.entries(peer.connections ?? {});
	for (const [peerId, conn] of conns) {
		// a pushed file is scene content: it goes only to a peer that can see our scene, asked again
		// before every slice and whenever the rooms or our privacy change (`recheckSends`)
		const allow = () => pushAllowed(peerId) && pushScopeAllows(item.hash, peerId);
		if (!(/** @type {any} */ (conn)?.open) || !allow() || runningSends.has(peerId + ' ' + item.hash)) continue;
		await sendSliced(conn, item, blob, peerId, allow);
	}
}

/**
 * "This project" while we host: the project's records are the only files that travel, pushed or asked for.
 * A scene can name any hash (a guest may set a sound or the music), so a push is checked like an ask: the hash
 * must be a project record's, and for one peer the ask's own answer (`setPushScope`: sessionVolumes'
 * assetAnswerable, which knows the guests and their scenes) must be yes. Other scopes: the room check alone.
 * @param {string} hash @param {string} [peerId]
 */
function pushScopeAllows(hash, peerId) {
	if (!projectScoped()) return true;
	if (!projectRecordFor(hash)) return false;
	return !peerId || pushScopeFor(peerId, hash);
}

/** The strict setting's answer for a push: a record already shared goes; any other is sessionVolumes' call
 * (vouched, or the person said so; else the person is asked). No answer = no push. @param {any} item */
async function strictPushAllows(item) {
	// the same test an ask gets: a visible record that is shared
	if (fileSharedFor(get(explorerItems), item.hash, false)) return true;
	try {
		return (await import('./sessionVolumes')).scenePushTrusted(item.hash) === true;
	} catch {
		return false;
	}
}

/** "This project" while we host (or nobody hosts us) */
function projectScoped() {
	return get(shareScope) === 'thisProject' && !get(sessionHost);
}

/** The working project's visible record holding these bytes, or null @param {string} hash */
function projectRecordFor(hash) {
	const id = activeProjectId();
	if (!id) return null;
	const folders = get(explorerFolders);
	return get(explorerItems).find((i) => i.hash === hash && inProjectFolder(folders, id, i.folderId)) ?? null;
}

/** the per-peer half of the project-scope push check (registered by sessionVolumes) @type {(peerId: string, hash: string) => boolean} */
let pushScopeFor = () => false;

/** @param {(peerId: string, hash: string) => boolean} gate */
export function setPushScope(gate) {
	pushScopeFor = gate;
}

/** May a pushed scene file go to this peer (it stands in our scene, we are not private): registered by
 * peerHandler, which holds the rooms (a static import of them here closes an import cycle).
 * @type {(peerId: string) => boolean} */
let pushAllowed = () => true;

/**
 * Register the room check pushes ask, and the stores whose change re-asks it for the pushes running now
 * (a peer leaving our scene stops its push at once; going private reaches them through sessionVolumes'
 * watch and the sends' own checks).
 * @param {(peerId: string) => boolean} gate @param {any[]} [stores]
 */
export function setPushGate(gate, stores = []) {
	pushAllowed = gate;
	for (const store of stores) store.subscribe(() => recheckSends());
	watchSceneFilesScope();
}

let sceneFilesWatched = false;
/** "Files added to a scene: Only people in that scene" on (set now, or followed from the host): the rows our
 * scene pushes added are taken back. The sends answering asks for those files are re-asked by `recheckSends`
 * (the store is one of the push gate's) and stop for a peer in another scene. */
function watchSceneFilesScope() {
	if (sceneFilesWatched) return;
	sceneFilesWatched = true;
	sceneFilesScope.subscribe(({ scope }) => {
		if (scope !== 'scene') return;
		import('./sharedLibrary')
			.then((/** @type {any} */ mod) => mod.unshareSceneShares?.())
			.catch(() => {});
	});
}

/** @type {Set<string>} hashes already asked for (one ask per session) */
const pendingRequests = new Set();

/**
 * Pull missing bytes from the mesh, once per hash.
 *
 * R22 round 12 — IT ONLY COUNTS AS AN ASK IF AN ASK WENT OUT. `pendingRequests` used
 * to be armed BEFORE the queue was consulted, so a call that sent nothing still burned
 * the one-ask-per-session slot and POISONED the hash for the rest of the session. The
 * reachable case is not exotic: applying a shared index while no connection is open
 * (an idb-restored manifest at boot, a .tp open, a document that arrived and was
 * applied before the mesh settled) runs `autoPullMissing` over every remote row with
 * zero open peers — after which the connect-edge sweep, the index-arrival sweep and
 * the user's own Download button all early-returned on `pendingRequests.has(hash)`
 * and the file could never be fetched again without a reload.
 *
 * The invariant is now: a hash is in `pendingRequests` IFF a request left this machine
 * and has not resolved — which is what every deleter of that set already assumes
 * (applyAssetFile, chunk completion, applyAssetMissing, the stall sweep, reviveHash).
 * @param {string} hash @returns {boolean} did a request actually leave
 */
export function requestAsset(hash) {
	/** @type {any} */
	const peer = get(peers);
	if (!peer || !hash || pendingRequests.has(hash) || itemByHash(hash)) return false;
	// R22-R8: through the QUEUE, not straight onto the wire. Auto-download can name two
	// hundred hashes at once (a shared folder), and two hundred simultaneous requests is
	// how you make every one of them slow.
	const sent = enqueuePull(hash);
	if (sent) pendingRequests.add(hash);
	return sent;
}

/** Receive pushed bytes -> Shared folder (content-hash dedup) @param {any} data @param {string} [from] */
export async function applyAssetFile(data, from) {
	if (!data?.hash || !data?.buffer) return;
	// 54i: a whole file answering a pull that was cancelled stays out of the Library
	if (pullCancelled(String(data.hash))) return;
	const pull = volumePulls.get(data.hash);
	if (pull && from && from !== pull.peer) return; // this pull is from one peer
	pendingRequests.delete(data.hash);
	// already here; the sender is behind, not wrong (a volume pull asked for these bytes itself: it gets them)
	if (itemByHash(data.hash) && !pull) return;
	// binarypack may deliver a typed-array VIEW into a larger buffer — slice
	// the exact bytes or the content hash comes out wrong
	const raw = data.buffer;
	const buffer =
		raw instanceof ArrayBuffer ? raw : raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
	// a volume pull gets the file it asked for, as the chunked path already checks
	if (pull && (buffer.byteLength > pull.max || (await hashBytes(buffer)) !== data.hash)) return refuseVolumePull(data.hash);
	if (pullCancelled(String(data.hash))) return; // cancelled during the check
	// R22-R8: the single-shot path still gets a ledger row, so a small file and an older
	// peer's whole-file answer both appear in the log rather than arriving invisibly
	// ...and the same on the single-shot path, for the same reason
	const tx =
		pullsInFlight.get(data.hash)?.tx ??
		beginTransfer({
			hash: data.hash,
			name: data.name ?? 'shared-asset',
			dir: 'in',
			size: buffer.byteLength
		});
	activateTransfer(tx, buffer.byteLength);
	// 56 C13: a session-volume pull hands the bytes to its opener and never lands them here
	try {
		if (!deliverToVolume(data.hash, buffer)) await landBytes(data.hash, data.name ?? 'shared-asset', buffer, from, data.kind === 'video' ? 'video' : undefined);
	} catch (error) {
		console.log('A received file could not be stored: ' + error);
		return failPull(data.hash, tx, NOT_STORED);
	}
	finishTransfer(tx);
	settlePull(data.hash);
}

/**
 * Answer a peer's pull. Replies over OUR stable outgoing connection to that
 * peer (the incoming conn a request arrives on can be a stale duplicate from
 * the connect dance — sendAnnotations pattern).
 * @param {string} peerId @param {any} data
 * @param {{allow?: () => boolean}} [opts] `allow` is asked again before and during the send
 */
export async function answerAssetRequest(peerId, data, opts = {}) {
	/** @type {any} */
	const peer = get(peers);
	const conn = peer?.connections?.[peerId];
	if (!conn?.open) return;
	const wanted = String(data?.hash ?? '');
	// a send of this file the sharing (or the receiver) just stopped is still winding down: wait for it to
	// end, then this new request is answered under the current settings
	await windDown(peerId + ' ' + wanted);
	// one send per file per peer: a repeat of a request already being served adds nothing
	if (runningSends.has(peerId + ' ' + wanted) || sendQueue.some((j) => j.peerId === peerId && j.item?.hash === wanted)) return;
	if (sendQueue.filter((j) => j.peerId === peerId).length >= QUEUED_PER_PEER) {
		// a big shared folder asks for everything at once. "Missing" is final for the asker, so what does not fit
		// waits as its hash alone (no file is read for it) and is answered as places come free
		if (waitingAsks.some((w) => w.peerId === peerId && w.hash === wanted)) return;
		if (waitingAsks.filter((w) => w.peerId === peerId).length >= WAITING_PER_PEER) sendToPeer(conn, { type: 'assetmissing', hash: wanted });
		else waitingAsks.push({ peerId, hash: wanted, allow: opts.allow });
		return;
	}
	const item = itemByHash(data?.hash);
	const blob = item ? await itemBlob(item.id) : null;
	// R22-R8 (round 4): SAY NO. Silence used to be the only answer for a hash we do not
	// hold, so the asker had to discover it with a timer — and could not tell "nobody
	// has this" from "the one peer who has it is slow". One tiny message removes the
	// guess entirely.
	if (!blob || blob.size > maxSharedBytes(item?.kind)) {
		sendToPeer(conn, { type: 'assetmissing', hash: String(data?.hash ?? '') });
		return;
	}
	// asked again while the read above ran
	if (runningSends.has(peerId + ' ' + wanted) || sendQueue.some((j) => j.peerId === peerId && j.item?.hash === wanted)) return;
	// ...and QUEUE the send: the cap belongs on outgoing bytes, which is the only
	// scarce thing here, rather than on the asker's questions
	sendQueue.push({ conn, item, blob, peerId, allow: opts.allow });
	pumpSendQueue();
}

// ---- R22 round 2: THUMBNAILS TRAVEL --------------------------------------------
//
// THE REPORT: a shared file shows an icon until you download it, and only then grows a
// picture. Which is exactly what the code did — a thumbnail is DERIVED from the bytes by
// `writeItemNow`, and a peer that has no bytes has nothing to derive it from.
//
// Two ways to fix it and only one of them is cheap. Putting the thumbnail ON THE INDEX
// ROW would bloat a document that re-replicates in full on every share toggle: measured
// 2-6 KB per 128px webp dataURL, so a fifty-file library would put a quarter of a
// megabyte on the wire every time somebody pressed Share. That is the same reasoning
// `shaderTextures` used to refuse an embedded dataURL for a graph texture.
//
// So thumbnails ride their own tiny channel, addressed by the same content hash as the
// bytes: ONE new message type (`assetthumb`) plus an additive `thumb` flag on the
// existing `getasset`, which an older peer simply answers with the whole file — a
// correct, merely wasteful, degradation.
//
// The cache is LOCAL and idb-backed: a thumbnail is a derived picture, never project
// data, and re-deriving it after a reload would need bytes this peer does not have.

const THUMB_KEY = 'explorer:thumbs';
/** how many remote thumbnails to keep. A bound, not a policy — each is a few KB, and the
 * oldest are dropped first, which is right because the newest are what is on screen. */
const THUMB_CAP = 500;

/** hash -> dataURL, for files we do NOT hold. @type {import('svelte/store').Writable<Record<string, string>>} */
export const sharedThumbs = writable({});

let thumbsLoaded = false;
/** Load the cache once. Idempotent. */
export async function loadSharedThumbs() {
	if (thumbsLoaded || typeof indexedDB === 'undefined') return;
	thumbsLoaded = true;
	try {
		const stored = await idbGet(THUMB_KEY);
		if (stored && typeof stored === 'object') sharedThumbs.set(stored);
	} catch {}
}

let thumbSaveTimer = /** @type {any} */ (null);
function persistThumbs() {
	// debounced: a burst of arriving thumbnails is one write, not one write each
	clearTimeout(thumbSaveTimer);
	thumbSaveTimer = setTimeout(() => {
		try {
			void idbPut(THUMB_KEY, get(sharedThumbs));
		} catch {}
	}, 400);
}

/** @type {Set<string>} hashes whose thumbnail we have already asked for (one ask per session) */
const thumbAsked = new Set();

/**
 * Ask the mesh for the PICTURE of a hash, not the file. Safe to call per render — the
 * guard is the same one-ask-per-session rule `requestAsset` uses, so a grid of fifty
 * remote cards produces fifty requests once and none afterwards.
 * @param {string} hash
 */
export function requestAssetThumb(hash) {
	const h = String(hash ?? '').trim();
	if (!h || thumbAsked.has(h)) return;
	if (get(sharedThumbs)[h] || itemByHash(h)) return; // have the picture, or the file
	/** @type {any} */
	const peer = get(peers);
	if (!peer) return;
	thumbAsked.add(h);
	// `thumb` is ADDITIVE on the existing request: a peer on an older build ignores it
	// and answers with the whole file, which is wasteful and not wrong
	peer.send({ type: 'getasset', hash: h, thumb: true });
}

/** Which peers may have a file's picture: the rule its BYTES follow (sessionVolumes' answer to an ask), handed in
 * by peerHandler, which loads that module (a static import here closes an import cycle). Until it is registered,
 * no picture is pushed: a peer can still ask for one, and the ask is answered by the same rule.
 * @type {() => Promise<(peerId: string, hash: string) => boolean>} */
let thumbRule = () => Promise.resolve(() => false);

/** @param {() => Promise<(peerId: string, hash: string) => boolean>} load */
export function setThumbRule(load) {
	thumbRule = load;
}

/**
 * Push the picture of an item we hold to the peers that could ask for its bytes. Called when a file is SHARED,
 * so a peer's card has something to show before anybody asks: the push half of golden rule 9, one payload size
 * down. Per CONNECTION, like `sendAsset`: the picture follows "Guests see" and the room setting as the bytes do.
 * @param {string} hash
 */
export function sendAssetThumb(hash) {
	if (!itemByHash(hash)?.thumbnail || !get(peers)) return;
	void thumbRule()
		.then((may) => {
			const item = itemByHash(hash);
			/** @type {any} */
			const peer = get(peers);
			if (!item?.thumbnail || !peer) return;
			for (const [peerId, conn] of Object.entries(peer.connections ?? {})) {
				if (!(/** @type {any} */ (conn)?.open) || !may(peerId, item.hash)) continue;
				try {
					sendToPeer(conn, { type: 'assetthumb', hash: item.hash, thumb: item.thumbnail });
				} catch {}
			}
		})
		.catch(() => {});
}

/** Receive one. @param {any} data */
export function applyAssetThumb(data) {
	const hash = String(data?.hash ?? '').trim();
	const thumb = String(data?.thumb ?? '');
	// a dataURL and nothing else: this string goes straight into an <img src>, so anything
	// that is not an inline image is refused rather than rendered
	if (!hash || !thumb.startsWith('data:image/')) return;
	if (thumb.length > 200000) return; // a 128px webp is a few KB; this is not one
	sharedThumbs.update((map) => {
		if (map[hash] === thumb) return map;
		const next = { ...map, [hash]: thumb };
		const keys = Object.keys(next);
		if (keys.length > THUMB_CAP) for (const k of keys.slice(0, keys.length - THUMB_CAP)) delete next[k];
		return next;
	});
	persistThumbs();
}

/**
 * Answer a peer's thumbnail request over our stable outgoing connection (the
 * answerAssetRequest rule, verbatim — an incoming conn can be a stale duplicate).
 * @param {string} peerId @param {any} data
 */
export function answerAssetThumbRequest(peerId, data) {
	const item = itemByHash(data?.hash);
	if (!item?.thumbnail) return; // no picture to give; another peer may have one
	/** @type {any} */
	const peer = get(peers);
	const conn = peer?.connections?.[peerId];
	if (!conn?.open) return;
	sendToPeer(conn, { type: 'assetthumb', hash: item.hash, thumb: item.thumbnail });
}

/** Drop the cached picture for a hash we now hold the FILE for — the real item's own
 * thumbnail is better (it is the one this machine rendered) and keeping both means two
 * sources of truth for one card. @param {string} hash */
export function forgetSharedThumb(hash) {
	const h = String(hash ?? '').trim();
	if (!h) return;
	sharedThumbs.update((map) => {
		if (!(h in map)) return map;
		const next = { ...map };
		delete next[h];
		return next;
	});
	persistThumbs();
}

// ---- R22-R8: CHUNKED TRANSFER, and why it is worth its own protocol -------------
//
// THE MEASUREMENT FIRST, because this project has a standing rule about building a
// protocol for a phantom: peerjs ALREADY chunks binary internally, and a single 12 MB
// message has been measured going through intact. So chunking buys nothing for
// THROUGHPUT. What it buys is three things one message cannot:
//
//   1. PROGRESS. peerjs's own chunking is invisible to us — no byte counts, no events —
//      so a per-file bar is impossible without slicing the file ourselves. That is the
//      whole reason this exists.
//   2. INTEGRITY. Reassembly ends with a hash check against the hash we asked for, which
//      the single-shot path never did. A truncated or crossed transfer is now caught
//      rather than stored.
//   3. THE 5 MB CAP. `MAX_SHARED_BYTES` existed because one message had to hold the whole
//      file. With slices it does not, so the share cap now matches the Explorer's own
//      import cap and a 20 MB model can finally be shared.
//
// THE COST, honestly: three correctness surfaces that a single send did not have.
//   · BACKPRESSURE. Twenty sends in a tight loop can outrun the DataChannel's buffer, so
//     `pace()` waits on `bufferedAmount` before each slice.
//   · PARTIAL STATE. A sender that leaves mid-file strands buffers, so an incoming
//     transfer with no slice for STALL_MS is abandoned and freed.
//   · ORDERING. A DataConnection is ordered, but the applier is written not to care: a
//     slice is filed by its own `seq`, and completion is "every index present".
//
// AN OLDER PEER is unaffected in both directions. It answers `getasset` with a whole
// `assetfile`, which we still accept; and it ignores `assetstart`/`assetchunk`, so it
// simply never receives a chunked file rather than receiving a broken one. That is a
// degradation, and it is the one golden rule 4 already licenses (peers assume the same
// app version).

/** slice size. 256 KB is comfortably inside a DataChannel message limit while keeping the
 * slice COUNT low enough that per-slice overhead stays noise (a 20 MB file is 80 sends). */
export const CHUNK_BYTES = 256 * 1024;
/** what an announcement may ask a receiver to set up */
const MAX_CHUNKS = 4096;
const MAX_INCOMING = 64;
/** below this, one message is simply cheaper than announcing a transfer */
const SINGLE_SHOT_BYTES = 192 * 1024;
/** an incoming transfer with no slice for this long is abandoned */
const STALL_MS = 20000;
/**
 * ...but a request NOBODY ANSWERED is a different thing, and it needs a much shorter
 * fuse. A pull holds one of `MAX_CONCURRENT_PULLS` slots from the moment it is sent, so
 * three dead hashes — a file whose only holder left, a hash from a peer that cleared its
 * library — starve every real download behind them for the whole stall window. Measured
 * as exactly that: three unanswerable pulls and the next file never moved.
 */
const REQUEST_MS = 6000;
/**
 * 56 C13: a session-volume pull is asked of ONE known host that always answers — bytes or
 * `assetmissing` — and holds no auto-download slot, so the short fuse above (which exists to free
 * slots from hashes nobody holds) only cut it off when the host was merely busy: measured, a photo
 * opened behind a big transfer on a loaded machine came back empty. It gets a minute.
 */
const VOLUME_REQUEST_MS = 60000;
/**
 * A hash nobody answered, and when we gave up on it. Without this, auto-download
 * re-queues a dead hash on every single index change — which is a retry loop that never
 * ends and permanently occupies the queue it is starving.
 * @type {Map<string, number>} */
const deadHashes = new Map();
/** how long a dead hash stays dead. Long enough to stop a loop, short enough that a peer
 * who arrives WITH the file is not locked out for the session. */
const DEAD_MS = 45000;
/**
 * 54i (F11 follow-up): hashes the person CANCELLED, and when. `deadHashes` alone only stops the
 * NEXT ask; a cancel also has to refuse what is already on its way — the sender may start the
 * file after the cancel (its send queue reached our request late), or finish the last slice while
 * we hash it — or the cancelled file lands anyway. Lifted by any new ask (a retry, a volume open)
 * and after DEAD_MS, like a dead hash.
 * @type {Map<string, number>} */
const cancelledPulls = new Map();

/** Was this hash cancelled (and not asked for again since)? @param {string} hash */
function pullCancelled(hash) {
	const at = cancelledPulls.get(hash);
	if (at === undefined) return false;
	if (Date.now() - at > DEAD_MS) {
		cancelledPulls.delete(hash);
		return false;
	}
	return true;
}

/** Tell one peer to stop sending us `hash` (it drops a queued send and ends a running one at its
 * next slice — sessionVolumes answers `volcancel` with `stopSendingTo`, whatever the pull was).
 * @param {string} peerId @param {string} hash */
function askToStop(peerId, hash) {
	/** @type {any} */
	const conn = /** @type {any} */ (get(peers))?.connections?.[peerId];
	if (!conn?.open) return;
	try {
		sendToPeer(conn, { type: 'volcancel', hash });
	} catch {}
}
/** keep the DataChannel buffer under this before queueing another slice */
const BUFFER_HIGH = 4 * 1024 * 1024;

/**
 * R22-R8 (round 4) — TWO CAPS, BECAUSE THERE ARE TWO SCARCE THINGS, and conflating them
 * is what caused the starvation bug.
 *
 * A REQUEST is about forty bytes. Capping requests to limit bandwidth was always aiming
 * at the wrong object: it meant a hash nobody could answer occupied one of three slots
 * until a timer expired, so three dead hashes stopped every real download behind them.
 * Requests are now unlimited — asking two hundred questions at once costs 8 KB.
 *
 * What is actually scarce is a SENDER's outgoing bandwidth, so the cap moved to where
 * the bytes are: `answerAssetRequest` queues, and at most SEND_CONCURRENCY files stream
 * at a time. That is also the only place it can work — a receiver cannot cap what a
 * sender chooses to push at it.
 */
const SEND_CONCURRENCY = 3;

/** hash -> reassembly state @type {Map<string, {name: string, kind?: string, size: number, chunks: number,
 *  parts: (Uint8Array|null)[], have: number, bytes: number, tx: string, at: number, from?: string}>} */
const incoming = new Map();

/**
 * Hashes we have asked for and not yet resolved. `waiting` is the set of peers that have
 * neither sent the file nor said they lack it — when it EMPTIES, every peer has answered
 * "no" and the pull is dead in milliseconds rather than on a six-second guess.
 * @type {Map<string, {tx: string, waiting: Set<string>}>} */
const pullsInFlight = new Map();

/** outgoing sends waiting for a slot @type {{conn: any, item: any, blob: Blob, peerId: string, allow?: () => boolean}[]} */
let sendQueue = [];
/** requests one peer may have waiting, and sends it may have running, so one peer cannot take every slot */
const QUEUED_PER_PEER = 16;
/** asks past that wait here, oldest first @type {{peerId: string, hash: string, allow?: () => boolean}[]} */
let waitingAsks = [];
/** ...at most this many per person; past it the answer is "missing" */
const WAITING_PER_PEER = 1000;
const RUNNING_PER_PEER = 2;
/** '<peerId> <hash>' of the running sends @type {Set<string>} */
const runningSends = new Set();
/** how many `sendSliced` calls are running right now */
let sending = 0;

/** Wait for the send buffer to drain enough. Resolves immediately when the channel does
 * not expose one (a stubbed conn in a test, a future transport).
 * @param {any} conn @param {(waits: number) => boolean} [stopped] */
async function pace(conn, stopped = () => false) {
	const ch = conn?.dataChannel;
	if (!ch || typeof ch.bufferedAmount !== 'number') return;
	for (let i = 0; ch.bufferedAmount > BUFFER_HIGH; i++) {
		// a send stopped while it waits on a full buffer ends now, not after the wait (`stopped` also asks
		// the sharing again every few waits, for a change no store watch saw)
		if (stopped(i)) return;
		if (i >= 2400) throw new Error('the receiver stopped reading');
		await new Promise((r) => setTimeout(r, 25));
	}
}

/**
 * Send one file over `conn`, sliced, with a ledger row tracking it. The single-shot path
 * survives for small files: announcing a transfer that completes in one message is pure
 * ceremony, and the receiver's `assetfile` handler already reports it.
 * @param {any} conn @param {any} item @param {Blob} blob @param {string} peerId
 * @param {() => boolean} [allow]
 */
async function sendSliced(conn, item, blob, peerId, allow) {
	const size = blob.size;
	const stopKey = peerId + ' ' + item.hash;
	stoppedSends.delete(stopKey);
	revokedSends.delete(stopKey);
	runningSends.add(stopKey);
	const tx = beginTransfer({ hash: item.hash, name: item.name, dir: 'out', size, peer: peerId });
	runningChecks.set(stopKey, { conn, hash: item.hash, allow, tx });
	/** @type {() => void} */
	let ended = () => {};
	runningEnds.set(stopKey, new Promise((r) => (ended = () => r(undefined))));
	/** while the buffer is full: stopped from outside, or (every ~250 ms) no longer allowed
	 * @param {number} i */
	const gone = (i) => {
		if (stoppedSends.has(stopKey) || revokedSends.has(stopKey)) return true;
		if (i % 10 !== 9 || !allow || allow()) return false;
		revokedSends.add(stopKey);
		tellStopped(conn, item.hash);
		return true;
	};
	/** ends the send when the receiver cancelled it or the sharing no longer lets it go on */
	const check = () => {
		if (!conn.open) throw new Error('connection closed');
		if (revokedSends.has(stopKey)) throw new Error(NO_LONGER_SHARED);
		if (stoppedSends.has(stopKey)) throw new Error('cancelled by the receiver');
		if (allow && !allow()) {
			tellStopped(conn, item.hash);
			throw new Error(NO_LONGER_SHARED);
		}
	};
	try {
		if (size <= SINGLE_SHOT_BYTES) {
			activateTransfer(tx, size);
			const buffer = await blob.arrayBuffer();
			check();
			sendToPeer(conn, { type: 'assetfile', hash: item.hash, name: item.name, buffer, ...(item.kind === 'video' ? { kind: 'video' } : {}) });
			finishTransfer(tx);
			return;
		}
		const chunks = Math.ceil(size / CHUNK_BYTES);
		// 77: `kind` rides along (additive) so a video keeps its kind — a recorded .webm would
		// otherwise land as audio by its extension — and may use the video size cap
		sendToPeer(conn, { type: 'assetstart', hash: item.hash, name: item.name, size, chunks, ...(item.kind === 'video' ? { kind: 'video' } : {}) });
		activateTransfer(tx, size);
		let sent = 0;
		for (let seq = 0; seq < chunks; seq++) {
			check();
			await pace(conn, gone);
			check();
			const slice = blob.slice(seq * CHUNK_BYTES, Math.min(size, (seq + 1) * CHUNK_BYTES));
			const bytes = await slice.arrayBuffer();
			check();
			sendToPeer(conn, { type: 'assetchunk', hash: item.hash, seq, buffer: bytes });
			sent += slice.size;
			progressTransfer(tx, sent, size);
		}
		finishTransfer(tx);
	} catch (e) {
		failTransfer(tx, /** @type {any} */ (e)?.message ?? 'send failed');
	} finally {
		stoppedSends.delete(stopKey);
		revokedSends.delete(stopKey);
		runningSends.delete(stopKey);
		runningChecks.delete(stopKey);
		runningEnds.delete(stopKey);
		ended();
	}
}

/** '<peerId> <hash>' -> settles when that running send has ended @type {Map<string, Promise<unknown>>} */
const runningEnds = new Map();

/** A running send that was stopped (by the sharing or the receiver) but has not ended yet: wait for it.
 * @param {string} key */
async function windDown(key) {
	if (!runningSends.has(key) || !(stoppedSends.has(key) || revokedSends.has(key))) return;
	await runningEnds.get(key);
}

const NO_LONGER_SHARED = 'stopped: no longer shared';
/** '<peerId> <hash>' -> what a running send asks again when the sharing changes
 * @type {Map<string, {conn: any, hash: string, allow?: () => boolean, tx: string}>} */
const runningChecks = new Map();
/** '<peerId> <hash>' running sends the sharing no longer allows (the receiver was already told) */
const revokedSends = new Set();

/** Tell the receiver its file stops here: `assetmissing` with `stopped`, so it drops what came so far.
 * @param {any} conn @param {string} hash */
function tellStopped(conn, hash) {
	try {
		sendToPeer(conn, { type: 'assetmissing', hash, stopped: true });
	} catch {}
}

/**
 * The sharing changed (the host narrowed its share scope, a file stopped being shared, a guest lost
 * access): every queued or running send is asked its `allow` again NOW. One that may no longer go is
 * dropped from the queue or ended before its next slice, and its receiver is told at once.
 * @returns {number} how many sends were stopped
 */
export function recheckSends() {
	let n = 0;
	sendQueue = sendQueue.filter((j) => {
		if (!j.allow || j.allow()) return true;
		tellStopped(j.conn, j.item?.hash);
		n++;
		return false;
	});
	waitingAsks = waitingAsks.filter((w) => {
		if (!w.allow || w.allow()) return true;
		/** @type {any} */
		const conn = get(peers)?.connections?.[w.peerId];
		if (conn?.open) tellStopped(conn, w.hash);
		n++;
		return false;
	});
	for (const [key, r] of runningChecks) {
		if (!r.allow || revokedSends.has(key) || r.allow()) continue;
		revokedSends.add(key);
		stoppedSends.add(key);
		tellStopped(r.conn, r.hash);
		// the row says so now; the send itself ends at its next step, which no further slice passes
		failTransfer(r.tx, NO_LONGER_SHARED);
		n++;
	}
	return n;
}

/** 56 C13: '<peerId> <hash>' sends the receiver cancelled — checked between chunks @type {Set<string>} */
const stoppedSends = new Set();

/**
 * 56 C13: the receiver CANCELLED a pull (a session-volume guest's Cancel): stop sending it that file —
 * drop a queued send and end a running one at the next chunk, so a cancelled 18 MB pull does not keep
 * filling a phone's link (and queueing everything after it) for nothing.
 * @param {string} peerId @param {string} hash @returns {boolean} something was stopped
 */
export function stopSendingTo(peerId, hash) {
	const h = String(hash ?? '');
	const before = sendQueue.length;
	sendQueue = sendQueue.filter((j) => !(j.peerId === peerId && j.item?.hash === h));
	const asks = waitingAsks.length;
	waitingAsks = waitingAsks.filter((w) => !(w.peerId === peerId && w.hash === h));
	const running = get(transfers).some((t) => t.dir === 'out' && t.hash === h && t.peer === peerId && (t.state === 'active' || t.state === 'queued'));
	if (running) stoppedSends.add(peerId + ' ' + h);
	return running || sendQueue.length !== before || waitingAsks.length !== asks;
}

/** Receive an announcement: open the reassembly buffer and the ledger row. @param {any} data @param {string} [from] */
export function applyAssetStart(data, from) {
	const hash = String(data?.hash ?? '').trim();
	const chunks = Number(data?.chunks) || 0;
	const size = Number(data?.size) || 0;
	if (!hash || !Number.isInteger(chunks) || chunks <= 0 || chunks > MAX_CHUNKS || size <= 0) return;
	// 54i: a file that starts after its pull was cancelled is not wanted — and say so, or the
	// sender streams every slice into nothing
	if (pullCancelled(hash)) {
		if (from) askToStop(from, hash);
		return;
	}
	const pull = volumePulls.get(hash);
	if (pull && from && from !== pull.peer) return; // this pull is from one peer
	if (itemByHash(hash) && !pull) return; // already here; the sender is behind, not wrong
	// 77: a video may be bigger than the shared-file cap (its own cap, maxItemBytes)
	const kind = data?.kind === 'video' ? 'video' : undefined;
	if (size > maxSharedBytes(kind)) return;
	if (pull && size > pull.max) return refuseVolumePull(hash);
	if (!incoming.has(hash) && incoming.size >= MAX_INCOMING) return;
	const name = String(data?.name ?? 'shared-asset');
	const held = incoming.get(hash);
	if (held) {
		// a second announcement for a transfer already running: the first sender may have
		// stalled, so take the newer one rather than interleaving two sets of slices
		failTransfer(held.tx, 'restarted by the sender');
	}
	// REUSE THE PULL'S ROW. A pull and the transfer that answers it are ONE thing to a
	// person watching a progress bar, and opening a second row left the first stuck at
	// 'queued' forever — which is why two shared files reported "2 files, 50%" with both
	// already downloaded. A row is only minted here for an UNSOLICITED push.
	const tx = pullsInFlight.get(hash)?.tx ?? beginTransfer({ hash, name, dir: 'in', size });
	incoming.set(hash, {
		name,
		kind,
		size,
		chunks,
		parts: new Array(chunks).fill(null),
		have: 0,
		bytes: 0,
		tx,
		at: Date.now(),
		...(from ? { from: String(from) } : {})
	});
	activateTransfer(tx, size);
}

/** Receive one slice; on the last one, verify and store. @param {any} data */
export async function applyAssetChunk(data) {
	const hash = String(data?.hash ?? '').trim();
	const seq = Number(data?.seq);
	const state = hash ? incoming.get(hash) : null;
	if (!state || !Number.isInteger(seq) || seq < 0 || seq >= state.chunks) return;
	if (state.parts[seq]) return; // a duplicate slice is not progress
	const raw = data.buffer;
	if (!raw) return;
	// binarypack delivers a VIEW into a larger buffer — slice the exact bytes or the
	// reassembled hash will not be the hash we asked for (the documented assetShare rule)
	const view =
		raw instanceof ArrayBuffer ? new Uint8Array(raw) : new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
	// a transfer never carries more than it announced
	if (view.byteLength > 4 * CHUNK_BYTES || state.bytes + view.byteLength > state.size) {
		incoming.delete(hash);
		failPull(hash, state.tx, 'more bytes than announced');
		return;
	}
	state.parts[seq] = view;
	state.have++;
	state.bytes += view.byteLength;
	state.at = Date.now();
	progressTransfer(state.tx, state.bytes, state.size);
	if (state.have < state.chunks) return;

	incoming.delete(hash);
	const whole = new Uint8Array(state.bytes);
	let at = 0;
	for (const part of state.parts) {
		if (!part) return failPull(hash, state.tx, 'a slice was missing');
		whole.set(part, at);
		at += part.byteLength;
	}
	// INTEGRITY, which the single-shot path never had: the bytes must hash to the hash we
	// were promised, or this is not the file and storing it would poison every peer that
	// later pulls it from us
	const digest = await hashBytes(whole.buffer);
	// 54i: cancelled while the last slice was being checked — the row already says so
	if (pullCancelled(hash)) return;
	if (digest !== hash) {
		failPull(hash, state.tx, 'content hash did not match');
		return;
	}
	pendingRequests.delete(hash);
	deadHashes.delete(hash);
	unavailableHashes.update((u) => {
		if (!u.has(hash)) return u;
		const next = new Set(u);
		next.delete(hash);
		return next;
	});
	try {
		if (!deliverToVolume(hash, whole.buffer)) await landBytes(hash, state.name, whole.buffer, state.from, state.kind);
	} catch (error) {
		console.log('A received file could not be stored: ' + error);
		return failPull(hash, state.tx, NOT_STORED);
	}
	finishTransfer(state.tx);
	settlePull(hash);
}

/** what the transfer row says when this device could not keep the file */
const NOT_STORED = 'could not be saved on this device';
/** A download ended without its file: the row says why, whoever waits for it is told, and it can be asked for again.
 * @param {string} hash @param {string} tx @param {string} why */
function failPull(hash, tx, why) {
	failTransfer(tx, why);
	pendingRequests.delete(hash);
	settlePull(hash);
}

/** Abandon transfers that have gone quiet, freeing their buffers. */
export function sweepStalledTransfers() {
	const now = Date.now();
	for (const [hash, state] of [...incoming])
		if (now - state.at > STALL_MS) {
			incoming.delete(hash);
			failTransfer(state.tx, 'the sender went quiet');
			pendingRequests.delete(hash);
			settlePull(hash);
		}
	for (const [hash, state] of [...pullsInFlight]) {
		const tx = state.tx;
		const row = get(transfers).find((t) => t.id === tx);
		// 'queued' means the request went out and not one byte came back, so REQUEST_MS
		// applies; a row that reached 'active' is mid-transfer and gets the stall window
		if (row && row.state === 'queued' && now - row.at > (volumeSinks.has(hash) ? VOLUME_REQUEST_MS : REQUEST_MS)) {
			failTransfer(tx, 'nobody answered');
			pendingRequests.delete(hash);
			deadHashes.set(hash, now);
			markUnavailable(hash);
			settlePull(hash);
		}
	}
	for (const [hash, at] of [...deadHashes]) if (now - at > DEAD_MS) deadHashes.delete(hash);
	for (const [hash, at] of [...cancelledPulls]) if (now - at > DEAD_MS) cancelledPulls.delete(hash);
}

/** what a receiver reads when the sender's sharing changed mid-send (a volume pull's sender is its host) */
export const STOPPED_BY_HOST = 'Stopped by the host';
const STOPPED_BY_SENDER = 'Stopped by the sender';
/** volume pulls the host stopped, until the caller asks @type {Set<string>} */
const stoppedByHost = new Set();
/** Did the host stop this volume pull (its sharing changed)? Asked once. @param {string} hash */
export function takeStoppedByHost(hash) {
	return stoppedByHost.delete(String(hash ?? ''));
}

/** One pull resolved (or died). @param {string} hash */
function settlePull(hash) {
	const state = pullsInFlight.get(hash);
	pullsInFlight.delete(hash);
	// 56 C13: a volume pull that ended any other way (missing, stalled, cancelled) ends with nothing
	volumePulls.delete(hash);
	const sink = volumeSinks.get(hash);
	if (sink) {
		volumeSinks.delete(hash);
		sink(null);
	}
	// belt and braces: if the row somehow survived (a path that stored the bytes without
	// going through finishTransfer), close it here rather than leaving the summary
	// permanently one file short of done
	if (state) {
		const row = get(transfers).find((t) => t.id === state.tx);
		if (row && (row.state === 'queued' || row.state === 'active')) finishTransfer(state.tx);
	}
}

/**
 * Ask every open peer for one hash. No cap: see SEND_CONCURRENCY.
 *
 * R22 round 12: it REPORTS whether anything left. The ledger row is minted below the
 * open-connection check on purpose — a row for a request that was never sent is a
 * spinner nobody can resolve — and the same rule now travels back up to the callers,
 * so `pendingRequests` and the Explorer's pending-pull marks cannot arm either.
 * @param {string} hash @returns {boolean} did a request actually leave
 */
function askFor(hash) {
	/** @type {any} */
	const peer = get(peers);
	if (!peer || pullsInFlight.has(hash) || itemByHash(hash)) return false;
	const open = Object.entries(peer.connections ?? {}).filter(
		([, c]) => /** @type {any} */ (c)?.open
	);
	if (!open.length) return false;
	cancelledPulls.delete(hash); // a new ask wants the file again
	const row = sharedRowFor(hash);
	const tx = beginTransfer({
		hash,
		name: row?.name ?? hash,
		dir: 'in',
		size: Number(row?.size) || 0
	});
	pullsInFlight.set(hash, { tx, waiting: new Set(open.map(([id]) => id)) });
	for (const [, conn] of open) sendToPeer(conn, { type: 'getasset', hash });
	return true;
}

/**
 * A peer says it does not hold a hash. When the LAST one says so the pull is over, and
 * we know it rather than waiting to find out — which is the difference between a file
 * that is genuinely gone and one whose only holder is slow.
 * @param {string} peerId @param {any} data
 */
export function applyAssetMissing(peerId, data) {
	const hash = String(data?.hash ?? '').trim();
	const from = String(peerId);
	// a "no" from the peer whose slices are arriving ends that transfer: what came so far is dropped,
	// never kept to be finished by later slices. Only that peer's own transfer: a third peer cannot end it.
	const part = hash ? incoming.get(hash) : null;
	const fromSender = !!part && part.from === from;
	if (fromSender) incoming.delete(hash);
	const state = hash ? pullsInFlight.get(hash) : null;
	if (!state) {
		if (fromSender && part) failTransfer(part.tx, data?.stopped === true ? STOPPED_BY_SENDER : 'the sender stopped');
		return;
	}
	// the sender's sharing changed while it sent or queued our file (the host narrowed what it shares):
	// a deliberate stop, so the file is not marked gone and a later ask may get it
	if (data?.stopped === true && (fromSender || state.waiting.has(from))) {
		state.waiting.delete(from);
		if (state.waiting.size && !fromSender) return; // somebody else may still answer
		const byHost = volumePulls.get(hash)?.peer === from;
		failTransfer(state.tx, byHost ? STOPPED_BY_HOST : STOPPED_BY_SENDER);
		if (byHost) stoppedByHost.add(hash);
		pendingRequests.delete(hash);
		settlePull(hash);
		return;
	}
	state.waiting.delete(from);
	if (fromSender) {
		// mid-transfer, as a stall would have ended it (the file is not marked gone)
		failTransfer(state.tx, 'the sender stopped');
		pendingRequests.delete(hash);
		settlePull(hash);
		return;
	}
	if (state.waiting.size) return; // somebody may still answer
	failTransfer(state.tx, 'no peer has this file');
	pendingRequests.delete(hash);
	deadHashes.set(hash, Date.now());
	markUnavailable(hash);
	settlePull(hash);
}

/**
 * R22 round 5 — WHAT IF THE ONLY PEER WHO HAD IT LEFT?
 *
 * The real answer is REDUNDANCY, and it already ships: auto-download is on by default,
 * so every peer holds every shared file and one leaving costs nothing. This is the
 * fallback for when it does not hold — a manual-download session, or a peer that left
 * before anybody fetched.
 *
 * There is nothing clever to do: nobody has the bytes. What the app CAN do is stop
 * pretending. An unavailable hash is recorded so the card can say so instead of looking
 * like a download that never finishes, and the mark is cleared whenever a NEW PEER
 * ARRIVES — they may be carrying it, and a session that never retries would keep telling
 * you a file is gone while the person holding it sits in the room.
 * @type {import('svelte/store').Writable<Set<string>>} */
export const unavailableHashes = writable(new Set());

/** @param {string} hash */
function markUnavailable(hash) {
	unavailableHashes.update((s) => (s.has(hash) ? s : new Set([...s, hash])));
}

/**
 * A peer joined (or rejoined). Everything we had given up on is worth one more ask —
 * this is the ONLY automatic retry, and it is triggered by new evidence rather than by a
 * timer, which is the difference between a retry and a loop.
 */
export function retryUnavailable() {
	const dead = [...get(unavailableHashes)];
	if (!dead.length) return 0;
	unavailableHashes.set(new Set());
	for (const hash of dead) {
		deadHashes.delete(hash);
		pendingRequests.delete(hash);
	}
	return dead.length;
}

/** Run queued sends up to the cap. @returns {void} */
function pumpSendQueue() {
	while (sending < SEND_CONCURRENCY) {
		const running = (/** @type {string} */ peerId) => [...runningSends].filter((k) => k.startsWith(peerId + ' ')).length;
		const at = sendQueue.findIndex((j) => running(j.peerId) < RUNNING_PER_PEER);
		if (at < 0) return;
		const job = sendQueue.splice(at, 1)[0];
		if (job.allow && !job.allow()) {
			tellStopped(job.conn, job.item?.hash);
			continue;
		}
		sending++;
		void sendSliced(job.conn, job.item, job.blob, job.peerId, job.allow).finally(() => {
			sending--;
			pumpSendQueue();
			admitWaitingAsks();
		});
	}
}

/** Answer the asks that waited for a place, as far as there are places now (answerAssetRequest judges each afresh). */
function admitWaitingAsks() {
	if (!waitingAsks.length) return;
	/** @type {any} */
	const open = get(peers)?.connections ?? {};
	/** @type {Map<string, number>} */
	const free = new Map();
	/** @type {typeof waitingAsks} */
	const now = [];
	waitingAsks = waitingAsks.filter((w) => {
		if (!open[w.peerId]?.open) return false; // gone: a new link asks again
		if (!free.has(w.peerId)) free.set(w.peerId, QUEUED_PER_PEER - sendQueue.filter((j) => j.peerId === w.peerId).length);
		const left = /** @type {number} */ (free.get(w.peerId));
		if (left <= 0) return true;
		free.set(w.peerId, left - 1);
		now.push(w);
		return false;
	});
	for (const w of now) {
		if (w.allow && !w.allow()) tellStopped(open[w.peerId], w.hash);
		else void answerAssetRequest(w.peerId, { hash: w.hash }, { allow: w.allow });
	}
}

/** The index row for a hash, for a name and a size to show before anything arrives.
 * @param {string} hash */
function sharedRowFor(hash) {
	/** @type {any} */
	const doc = get(projectManifest);
	return (doc?.items ?? []).find((/** @type {any} */ r) => r?.hash === hash) ?? null;
}

/** Queue a pull. Replaces the bare send in `requestAsset` so a folder share cannot turn
 * into two hundred simultaneous requests. R22 round 12: the verdict is askFor's, not a
 * bare `true` — reaching the ask is not the same as sending one, and the difference is
 * exactly the no-open-connections case the callers must not record.
 * @param {string} hash @returns {boolean} did a request actually leave */
export function enqueuePull(hash) {
	const h = String(hash ?? '').trim();
	if (!h || itemByHash(h) || pullsInFlight.has(h)) return false;
	// a hash we recently gave up on stays out of the queue, or auto-download re-queues it
	// on every index change and the loop occupies the slot it is starving
	if (deadHashes.has(h)) return false;
	return askFor(h);
}

/** Forget that a hash was unanswerable — an explicit user request means try again
 * whatever happened last time. @param {string} hash */
export function reviveHash(hash) {
	deadHashes.delete(String(hash ?? '').trim());
	cancelledPulls.delete(String(hash ?? '').trim());
	pendingRequests.delete(String(hash ?? '').trim());
}

/**
 * R22 round 6 — RETRY ONE FAILED PULL. The user pressed it, so every reason we had for
 * giving up is void: the dead-hash mark, the one-ask-per-session guard and the
 * unavailable flag all lift together. Anything less and the button would do nothing,
 * which is the failure mode a retry button exists to avoid.
 * @param {string} hash @returns {boolean} was a fresh ask sent
 */
export function retryPull(hash) {
	const h = String(hash ?? '').trim();
	if (!h || itemByHash(h)) return false;
	deadHashes.delete(h);
	cancelledPulls.delete(h);
	pendingRequests.delete(h);
	unavailableHashes.update((u) => {
		if (!u.has(h)) return u;
		const next = new Set(u);
		next.delete(h);
		return next;
	});
	pullsInFlight.delete(h);
	askFor(h);
	return pullsInFlight.has(h);
}

/**
 * Stop waiting for one. INCOMING only, and deliberately: an outgoing stream is somebody
 * else's download, and cancelling it from this side would leave them with a file that
 * simply stops — a failure they cannot act on and did not ask for. A queued OUTGOING
 * send has not started, so that one can go.
 * @param {string} hash @returns {boolean}
 */
export function cancelPull(hash) {
	const h = String(hash ?? '').trim();
	if (!h) return false;
	let stopped = false;
	// 54i (F11 follow-up): the peers that may be sending it. A library pull never told them, so a
	// cancelled 20 MB file kept streaming — and, once it had started, kept LANDING: the next
	// announcement or a late single-shot answer opened a fresh transfer. They are asked to stop
	// (a session-volume pull's own Cancel already sends this), and `cancelledPulls` refuses the rest.
	/** @type {Set<string>} */
	const senders = new Set();
	// mid-reassembly: free the buffers
	const partial = incoming.get(h);
	if (partial) {
		incoming.delete(h);
		failTransfer(partial.tx, 'cancelled');
		if (partial.from) senders.add(partial.from);
		stopped = true;
	}
	const waiting = pullsInFlight.get(h);
	if (waiting) {
		failTransfer(waiting.tx, 'cancelled');
		for (const id of waiting.waiting) senders.add(id);
		stopped = true;
	}
	if (stopped) {
		cancelledPulls.set(h, Date.now());
		if (!volumeSinks.has(h)) for (const id of senders) askToStop(id, h);
	}
	pendingRequests.delete(h);
	settlePull(h);
	// a cancel is a decision, so it also stops auto-download re-asking on the next index
	// change — otherwise the file would come straight back and the button would read as
	// broken. An explicit retry lifts it.
	deadHashes.set(h, Date.now());
	// ...and drop it from the outgoing queue if we had not started sending yet
	const before = sendQueue.length;
	sendQueue = sendQueue.filter((j) => j.item?.hash !== h);
	if (sendQueue.length !== before) stopped = true;
	return stopped;
}

/** How many pulls are outstanding — the popover's "files left". */
export function pullBacklog() {
	return pullsInFlight.size;
}

// ---- 56 C13: SESSION-VOLUME PULLS -------------------------------------------------
//
// A guest browsing "<HOST>'s session" pulls bytes by hash ONLY when it opens or copies a file, and
// only from the host — and those bytes must NOT land in its Library on their own (the volume is
// read-only and the guest's Library stays byte-identical until it chooses Copy). So a volume pull is
// the ordinary transfer (same slices, ledger row, integrity check, Cancel) with one difference at
// the end: the reassembled buffer goes to the waiting caller instead of `landBytes`. The request is
// `volget`, not `getasset`, so the host can answer it against the projection it sent this peer
// (sessionVolumes.js) — a hash outside the share scope gets `assetmissing`.

/** hash -> the waiting caller of a volume pull @type {Map<string, (buf: ArrayBuffer | null) => void>} */
const volumeSinks = new Map();
/** hash -> who a volume pull is from, and the most it may be @type {Map<string, {peer: string, max: number}>} */
const volumePulls = new Map();

/** End a volume pull whose answer is not the file. @param {string} hash */
function refuseVolumePull(hash) {
	const tx = pullsInFlight.get(hash)?.tx;
	if (tx) failTransfer(tx, 'not the file that was listed');
	settlePull(hash);
}

/** @param {string} hash @param {ArrayBuffer} buffer @returns {boolean} delivered */
function deliverToVolume(hash, buffer) {
	const sink = volumeSinks.get(hash);
	if (!sink) return false;
	volumeSinks.delete(hash);
	volumePulls.delete(hash);
	sink(buffer);
	// a library pull of the same hash racing this one still lands (it was asked for separately)
	return !pendingRequests.has(hash);
}

/**
 * Pull one file's bytes from ONE peer for a session volume. Resolves the bytes, or null (refused,
 * gone, stalled, cancelled). Held bytes are answered from this machine with no transfer at all, unless
 * `meta.direct` (a pull nobody clicked for: it must look the same to the peer whatever this Library holds).
 * @param {string} peerId @param {string} hash @param {{name?: string, size?: number, direct?: boolean}} [meta]
 * @returns {Promise<ArrayBuffer | null>}
 */
export async function pullVolumeBytes(peerId, hash, meta = {}) {
	const h = String(hash ?? '').trim();
	if (!h) return null;
	const held = meta.direct ? null : itemByHash(h);
	if (held) {
		const blob = await itemBlob(held.id);
		if (blob) return blob.arrayBuffer();
	}
	if (volumeSinks.has(h)) return null; // one pull per hash at a time; the first caller has it
	/** @type {any} */
	const peer = get(peers);
	const conn = peer?.connections?.[peerId];
	if (!conn?.open) return null;
	const tx = beginTransfer({ hash: h, name: String(meta.name ?? h), dir: 'in', size: Number(meta.size) || 0, peer: peerId });
	pullsInFlight.set(h, { tx, waiting: new Set([String(peerId)]) });
	deadHashes.delete(h);
	cancelledPulls.delete(h);
	return new Promise((resolve) => {
		volumeSinks.set(h, resolve);
		volumePulls.set(h, { peer: String(peerId), max: Math.min(MAX_SHARED_BYTES, Number(meta.size) || MAX_SHARED_BYTES) });
		try {
			sendToPeer(conn, { type: 'volget', hash: h });
		} catch {
			failTransfer(tx, 'send failed');
			settlePull(h);
		}
	});
}

/** Is a volume pull of this hash running? @param {string} hash */
export function volumePullRunning(hash) {
	return volumeSinks.has(String(hash ?? ''));
}
