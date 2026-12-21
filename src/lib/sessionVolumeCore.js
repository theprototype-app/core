// Roadmap 56 C13 — THE SESSION VOLUME, its pure half (imports only other pure cores).
//
// A guest who joins a session sees the host's files as a read-only root, "<HOST>'s session", above
// their own Library — never mixed into it. The host decides how much it shows (the SHARE SCOPE), sends
// the rows (names, kinds, sizes, folders; thumbnails ride after) and answers byte pulls only for the
// rows it sent. Everything here is a rule over plain data, so it is unit-tested with no browser:
//
//   · volumeProjection — which of the host's files a scope shows, with the folder chain each needs;
//   · the bandwidth rule — a pull above ~50 MB asks first;
//   · the "When several libraries are open" setting and the Save project dialog's model.

import { projectRows } from './sessionProjectCore.js';

/** The host's share scope. 'scene' is the DEFAULT: never the whole library by default (roadmap 69). */
export const SHARE_SCOPES = /** @type {const} */ (['scene', 'thisProject', 'project', 'library', 'none']);
export const DEFAULT_SHARE_SCOPE = 'scene';
export const SHARE_SCOPE_LABELS = {
	scene: "Current scene's files",
	// session projects P1: only the session project's folders and files (sessionProjectCore)
	thisProject: 'This project',
	project: 'Every scene on this device, and shared files',
	library: 'Whole library',
	none: 'None'
};

/** @param {unknown} v @returns {'scene'|'thisProject'|'project'|'library'|'none'} */
export function normalizeShareScope(v) {
	return /** @type {any} */ (SHARE_SCOPES).includes(v) ? /** @type {any} */ (v) : DEFAULT_SHARE_SCOPE;
}

/**
 * May a peer that asked by content hash get these bytes? One of three things has to be true NOW:
 *   shared — a file this device shared, or one shared with it whose bytes the sharer sent (`recordShared`);
 *            a row on the session's index never decides it;
 *   inScene — the open scene uses it, so a peer in the session needs it to see or follow that scene
 *             (unless the scene is private: `sceneOpen`);
 *   inScope — the host's current share scope shows it to this peer, or it is the current version of one
 *             of the project's scenes and the scope lets those travel (`projectScenesTravel`).
 * Absent facts are false, so what nothing vouches for is refused.
 * @param {{shared?: boolean, inScene?: boolean, refHeld?: boolean, sceneOpen?: boolean, inScope?: boolean, projectOnly?: boolean, inProject?: boolean, guest?: boolean, elsewhere?: boolean, handShared?: boolean}} facts
 */
export function assetAnswerable(facts) {
	// "This project": the ONLY yes is a project record holding the hash. A hand share, the open scene or a
	// project scene elsewhere in the Library never widens it (a same-hash Library record is the same bytes;
	// its name and folder never travel)
	// It travels to the guests we host and sent the volume to; under "Only people in that scene" a guest in
	// another scene gets only a project file somebody shared by hand
	if (facts?.projectOnly) return !!facts.inProject && !!facts.guest && (!facts.elsewhere || !!facts.handShared);
	return !!(facts?.shared || facts?.inScope || (facts?.inScene && facts?.sceneOpen));
}

/**
 * Was this ask refused ONLY because the scene's reference is not one we vouch for (`refHeld`: the scene names
 * the file, the strict setting holds it back)? Then the person is asked, once. @param {any} facts
 */
export function refusedAsUnvouched(facts) {
	return !assetAnswerable(facts) && !facts?.projectOnly && !!facts?.refHeld && !!facts?.sceneOpen;
}

/**
 * "My files in a scene: Only ones I added or shared" (sceneRefTrust). Does a file the open scene names count as
 * the scene's, for an ask by hash? With the setting off: yes, whoever wrote the reference. With it on: only a
 * file this device vouches for (`vouched`: in the scene before the guests came, or the whole scene while nobody
 * is linked) or one the person said Send for (`allowed`). An Editor's reference alone never counts.
 * @param {{strict: boolean, hash: string, vouched: {has(h: string): boolean}, allowed: {has(h: string): boolean}}} s
 */
export function sceneRefTrusted(s) {
	if (!s?.strict) return true;
	return !!s.hash && (s.allowed.has(s.hash) || s.vouched.has(s.hash));
}

/** the most files one question covers, each of them named */
export const REF_QUESTION_MAX = 3;

/**
 * The person's question for files the scene names that nobody here shared or vouches for (sceneRefTrusted said
 * no and a peer asked for them, or a push was held). It names EVERY file it covers (a question holds at most
 * REF_QUESTION_MAX). @param {string[]} names
 */
export function sceneRefQuestionText(names) {
	const list = (names ?? []).map((n) => '"' + String(n || 'a file').slice(0, 60) + '"');
	if (list.length <= 1) return 'The scene uses ' + (list[0] ?? 'a file') + ', which you have not shared. If you did not add it, an Editor did. Share it with this session?';
	return 'The scene uses ' + list.length + ' files you have not shared: ' + list.join(', ') + '. If you did not add them, an Editor did. Share them with this session?';
}

/**
 * Told to the person whose device wrote a scene file without some files the scene names (a setting of theirs kept
 * them back). Names at most REF_QUESTION_MAX of them. @param {string[]} names @param {boolean} project
 */
export function sceneFileLeftOutText(names, project) {
	const list = (names ?? []).map((n) => '"' + String(n || 'a file').replace(/[\u0000-\u001f"]/g, '').slice(0, 60) + '"');
	const why = project ? 'not in the project' : 'not shared by you';
	const how = project ? 'Copy them into the project to include them.' : 'Share them to include them.';
	if (list.length <= 1) return 'The scene file was written without ' + (list[0] ?? 'a file') + ' (' + why + '). ' + how.replace('them', 'it').replace('them', 'it');
	const shown = list.slice(0, REF_QUESTION_MAX).join(', ') + (list.length > REF_QUESTION_MAX ? ' and ' + (list.length - REF_QUESTION_MAX) + ' more' : '');
	return 'The scene file was written without ' + list.length + ' files (' + why + '): ' + shown + '. ' + how;
}

/**
 * Did these bytes come to us from another participant? `sharedBy` is stamped when bytes land from the peer that
 * SENT them (never from the owner a row claims). A copy of bytes that landed before the stamp existed carries an
 * unnamed one (empty id): that says nothing about who sent them, so it does not count.
 * @param {any} item a library record
 */
export function bytesFromPeer(item) {
	const id = item?.sharedBy?.id;
	return typeof id === 'string' && id.length > 0;
}

/**
 * Does this record of ours count as SHARED when a peer asks for its bytes? Only by a decision of this device:
 * we shared it (`mine`), or it is a file somebody shared with us (`peer`) whose bytes they sent us, which we may
 * pass on. A record that only became `peer` because a row on the index named bytes we already held (our own
 * file, bound to that row) is not: a row says what its writer offers, never what we offer.
 * @param {any} item a library record
 */
export function recordShared(item) {
	if (item?.share === 'mine') return true;
	// a received row's card made from our own unshared bytes (`heldBytes`): the row named them, it did not share them
	return item?.share === 'peer' && bytesFromPeer(item) && item.heldBytes !== item.hash;
}

/**
 * Is this file shared, for the peer asking? Our OWN records decide (`recordShared`); a row on the session's
 * index never does on its own, whoever it says wrote it. With "Files added to a scene: Only people in that
 * scene" and an asker in another scene (`elsewhere`), only a file shared BY HAND counts: a record listed
 * because a scene pushed it (`sceneShare`) does not.
 * @param {any[]} items our library records @param {string} hash @param {boolean} elsewhere
 */
export function fileSharedFor(items, hash, elsewhere) {
	return items.some((i) => i?.hash === hash && recordShared(i) && !(elsewhere && i.sceneShare));
}

/**
 * What this device's own share sweep ("Files you add: always share", or a folder it shares) may do with a
 * record nobody has decided on yet. A record whose bytes came FROM another participant (`sharedBy`: a scene
 * push, a copy of someone's file) is not ours to list session-wide while "Files added to a scene: Only people
 * in that scene" is on: the sweep skips it. With Whole session it lists it, marked `sceneShare` when the bytes
 * came from someone else, so a later switch to the narrow value takes the row back like the pusher's own.
 * Our own files (no `sharedBy`) are always the person's choice.
 * @param {any} item a library record @param {boolean} roomOnly
 * @returns {null | {sceneShare: boolean}} null = leave it
 */
export function sweepListing(item, roomOnly) {
	const received = !!item?.sharedBy;
	if (received && roomOnly) return null;
	return { sceneShare: received };
}

/**
 * The same rule for a person's BULK answers that list files nobody picked one by one: the "Files you add"
 * strip's Share (and its remember box) and Share all. Received files drop out under "Only people in that
 * scene"; under Whole session they are listed as scene shares, so a later switch takes them back.
 * @param {any[]} items @param {boolean} roomOnly
 * @returns {{item: any, sceneShare: boolean}[]}
 */
export function bulkListings(items, roomOnly) {
	const out = [];
	for (const item of items ?? []) {
		const listing = sweepListing(item, roomOnly);
		if (listing) out.push({ item, sceneShare: listing.sceneShare });
	}
	return out;
}

/**
 * Is this hash the CURRENT version of one of the project's scenes (the newest entry of its history in the
 * replicated manifest)? A peer travelling by name pulls exactly that version from whoever holds it, often
 * before the holder stands in that scene itself. Older versions stay out: travel never asks for them.
 * @param {any} doc the project manifest @param {string} hash
 */
export function isCurrentProjectScene(doc, hash) {
	if (!hash || !doc?.scenes || typeof doc.scenes !== 'object') return false;
	return Object.values(doc.scenes).some((e) => Array.isArray(e?.history) && e.history.length > 0 && e.history[e.history.length - 1] === hash);
}

/**
 * Are this record's bytes OURS to offer under our own scopes? A card a row made (`share: 'peer'`) holds them only
 * as that row's word unless its writer sent them (`recordShared`), and a card made from bytes we held privately
 * (`heldBytes`) never is: a row can name and file our bytes, it cannot publish them.
 * @param {any} item a library record
 */
export function ownOffer(item) {
	if (!item) return false;
	if (item.heldBytes && item.heldBytes === item.hash) return false;
	return item.share !== 'peer' || recordShared(item);
}

/**
 * Is this hash the current version of one of OUR scenes? The scene histories are the session's union, so an entry
 * alone is somebody's word: the file must be a scene file of ours (`files`: our records holding this hash, a
 * row's card excluded by `ownOffer`) whose name is the scene the entry names, and the entry's newest version.
 * A scene kept private here (`isPrivate`) never travels, open or not.
 * @param {any} doc the project manifest @param {string} hash @param {any[]} files
 * @param {(name: string) => boolean} [isPrivate]
 */
export function isOwnCurrentScene(doc, hash, files, isPrivate = () => false) {
	if (!isCurrentProjectScene(doc, hash)) return false;
	const names = new Set(
		(files ?? [])
			.filter((i) => i?.hash === hash && ownOffer(i) && (i.kind === 'scene' || /\.tpscene$/i.test(String(i.name ?? ''))))
			.map((i) => String(i.name ?? '').replace(/\.tpscene$/i, ''))
	);
	return Object.entries(doc.scenes).some(
		([name, e]) => names.has(name) && !isPrivate(name) && Array.isArray(e?.history) && e.history[e.history.length - 1] === hash
	);
}

/**
 * Do the project's scenes travel under these settings? Every scope that shows anything does (a session
 * travels between its scenes by name); None and a private open scene do not, as for every other file.
 * @param {unknown} scope @param {boolean} privateScene
 */
export function projectScenesTravel(scope, privateScene) {
	const s = normalizeShareScope(scope);
	return s !== 'none' && s !== 'thisProject' && !privateScene;
}

/** Above this, an Open or a Copy asks "Download 72 MB from <HOST>?" first. */
export const BIG_PULL_BYTES = 50 * 1024 * 1024;

/** @param {number} bytes */
export function needsPullConfirm(bytes) {
	return Number(bytes) > BIG_PULL_BYTES;
}

/** "72 MB", "840 KB", "12 bytes" — the sizes every row shows. @param {number} bytes */
export function formatBytes(bytes) {
	const n = Math.max(0, Number(bytes) || 0);
	if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1).replace(/\.0$/, '') + ' MB';
	if (n >= 1024) return Math.round(n / 1024) + ' KB';
	return n + (n === 1 ? ' byte' : ' bytes');
}

/** The confirm's question. @param {number} bytes @param {string} host */
export function pullQuestion(bytes, host) {
	return 'Download ' + formatBytes(bytes) + ' from ' + host + '?';
}

/**
 * The volume's id, and so its `vol:` namespace key, for one host peer. A peer id is
 * `[A-Za-z0-9_-]`; anything else is dropped so the key can never carry a colon (the namespace's
 * separator — `mountedVolumes.volumeOf`).
 * @param {string} peerId
 */
export function sessionVolumeId(peerId) {
	return 'session-' + String(peerId ?? '').replace(/[^A-Za-z0-9_-]/g, '');
}

/** "AB12CD's session" @param {string} host */
export function sessionVolumeName(host) {
	return String(host || 'Host') + "'s session";
}

/**
 * WHAT THE HOST SHOWS. Pure over the host's library rows and the scope's facts.
 *
 *   scene   — the open scene's own file and every hash the scene references (sceneHashes);
 *   project — scene ∪ every project scene file ∪ every file the session already shares (projectHashes);
 *   library — every visible Library file and every folder;
 *   thisProject: the session project's records only (sessionProjectCore.projectRows): `projectId` names
 *             it; no project (or a missing root) shows nothing, never the wider Library;
 *   none    — nothing.
 *
 * A file is shown in its own folder; for scene / project only the folders on the chain from a
 * shown file to the root travel (a folder nobody offered stays unnamed — the shared index's
 * placement rule). A hash two records hold is shown once per record: they are two files.
 *
 * @param {{
 *   scope: string,
 *   folders: {id: string, name: string, parentId?: string | null}[],
 *   items: {id: string, name: string, kind: string, folderId?: string | null, hash: string, size?: number}[],
 *   sceneHashes?: Iterable<string>,
 *   projectHashes?: Iterable<string>,
 *   projectId?: string
 * }} input
 * @returns {{folders: {id: string, name: string, parentId: string | null}[],
 *   items: {id: string, name: string, kind: string, folderId: string | null, hash: string, size: number}[]}}
 */
export function volumeProjection(input) {
	const scope = normalizeShareScope(input?.scope);
	const allFolders = Array.isArray(input?.folders) ? input.folders : [];
	const allItems = Array.isArray(input?.items) ? input.items : [];
	if (scope === 'none') return { folders: [], items: [] };
	if (scope === 'thisProject') {
		const rows = projectRows({ folders: allFolders, items: allItems, projectId: String(input?.projectId ?? '') });
		return { folders: rows.folders, items: rows.items };
	}
	/** @type {Set<string> | null} null = every file */
	let wanted = null;
	if (scope !== 'library') {
		wanted = new Set([...(input?.sceneHashes ?? [])].map(String).filter(Boolean));
		if (scope === 'project') for (const h of input?.projectHashes ?? []) if (h) wanted.add(String(h));
	}
	const items = allItems
		.filter((i) => i && i.hash && (!wanted || wanted.has(i.hash)))
		.map((i) => ({
			id: String(i.id),
			name: String(i.name ?? 'file'),
			kind: String(i.kind ?? 'text'),
			folderId: i.folderId ?? null,
			hash: String(i.hash),
			size: Math.max(0, Number(i.size) || 0)
		}));
	const byId = new Map(allFolders.map((f) => [f.id, f]));
	/** @type {Set<string>} */
	const keep = new Set();
	if (scope === 'library') for (const f of allFolders) keep.add(f.id);
	else
		for (const item of items) {
			let at = item.folderId;
			// bounded: a corrupt tree must not hang the projection
			for (let n = 0; at && n < 64 && !keep.has(at); n++) {
				if (!byId.has(at)) break;
				keep.add(at);
				at = byId.get(at)?.parentId ?? null;
			}
		}
	const folders = allFolders
		.filter((f) => keep.has(f.id))
		.map((f) => ({
			id: String(f.id),
			name: String(f.name ?? 'Folder'),
			// a parent outside the projection roots the folder (never names a folder nobody offered)
			parentId: f.parentId && keep.has(f.parentId) ? String(f.parentId) : null
		}));
	// a file whose folder did not travel lands at the volume's root
	for (const item of items) if (item.folderId && !keep.has(item.folderId)) item.folderId = null;
	return { folders, items };
}

/** Does a projection carry this hash? (the host's check before it answers a pull) @param {{items: {hash: string}[]}} proj @param {string} hash */
export function projectionHas(proj, hash) {
	return !!hash && (proj?.items ?? []).some((i) => i.hash === hash);
}

/** Total bytes of some rows (a Copy selection's confirm). @param {{size?: number}[]} rows */
export function totalBytes(rows) {
	return (rows ?? []).reduce((n, r) => n + Math.max(0, Number(r?.size) || 0), 0);
}

// ---- 6: Save project with several libraries open (addendum 2026-10-28f) -------------------------

/** Settings ▸ Save options ▸ "When several libraries are open". 'ask' is the default. */
export const SAVE_MANY_OPTIONS = /** @type {const} */ (['ask', 'active', 'all']);
export const SAVE_MANY_LABELS = { ask: 'Ask', active: 'Save the active one', all: 'Save all I can' };
export const SAVE_MANY_KEY = 'saveManyLibraries';

/** @param {unknown} v @returns {'ask'|'active'|'all'} */
export function normalizeSaveMany(v) {
	return /** @type {any} */ (SAVE_MANY_OPTIONS).includes(v) ? /** @type {any} */ (v) : 'ask';
}

/**
 * @typedef {{id: string, kind: 'library'|'session'|'mount', name: string, active: boolean,
 *   canSave: boolean, reason?: string}} OpenLibrary
 * @typedef {OpenLibrary & {where: string, checked: boolean, disabled: boolean}} SaveRow
 */

/** Where a library saves to, in the dialog's words. @param {OpenLibrary} lib */
export function saveWhere(lib) {
	if (lib.kind === 'session') return 'Save on host';
	if (lib.kind === 'mount') return 'Mounted project';
	return 'This device';
}

/**
 * THE DIALOG'S ROWS: every open library, the ACTIVE one pre-checked (if it can be saved), those
 * this person cannot save disabled with the reason.
 * @param {OpenLibrary[]} libs @returns {SaveRow[]}
 */
export function saveDialogRows(libs) {
	return (libs ?? []).map((lib) => ({
		...lib,
		where: saveWhere(lib),
		disabled: !lib.canSave,
		checked: !!lib.active && !!lib.canSave
	}));
}

/**
 * What a Save project press (or Ctrl+S) does. One library = save it, no dialog. Several = the
 * setting decides: 'ask' opens the dialog, 'active' saves the active one (if it can be saved),
 * 'all' saves every one that can be.
 * @param {string} setting @param {OpenLibrary[]} libs
 * @returns {{dialog: boolean, save: string[]}}
 */
export function resolveSaveMany(setting, libs) {
	const list = libs ?? [];
	if (list.length <= 1) return { dialog: false, save: list.filter((l) => l.canSave).map((l) => l.id) };
	const mode = normalizeSaveMany(setting);
	if (mode === 'ask') return { dialog: true, save: [] };
	if (mode === 'all') return { dialog: false, save: list.filter((l) => l.canSave).map((l) => l.id) };
	const active = list.find((l) => l.active && l.canSave);
	return { dialog: false, save: active ? [active.id] : [] };
}

/**
 * A peer's folder rows as a tree the Explorer can walk: one row per id, and every parent chain ends
 * (a row in a loop or one too deep goes to the root).
 * @template {{id: string, parentId: string | null}} F
 * @param {F[]} rows @returns {F[]}
 */
export function safeFolderTree(rows) {
	const byId = new Map();
	for (const f of rows) if (!byId.has(f.id)) byId.set(f.id, f);
	return [...byId.values()].map((f) => {
		const seen = new Set([f.id]);
		let at = f.parentId;
		for (let depth = 0; at != null; depth++) {
			if (seen.has(at) || depth >= 64) return { ...f, parentId: null };
			seen.add(at);
			at = byId.get(at)?.parentId ?? null;
		}
		return f;
	});
}

/** the counts a save answer carries over the wire */
export const SAVE_FACTS = /** @type {const} */ (['objectCount', 'bytes']);

/**
 * The counts in a host's save answer, as whole numbers in range (a peer wrote them). Pure.
 * @param {any} data @returns {{objectCount?: number, bytes?: number, warning?: string}}
 */
export function saveAckFacts(data) {
	/** @type {any} */
	const out = {};
	for (const k of SAVE_FACTS) {
		const n = data?.[k];
		if (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER) out[k] = Math.floor(n);
	}
	if (typeof data?.warning === 'string' && data.warning) out.warning = data.warning.slice(0, 300);
	return out;
}
