// 21-G3 — THE .tp PROJECT FILE: a whole project as ONE file.
//
// FORK 1 (locked): "OSS without cloud — a project exports/imports as one .tp file
// (manifest + hashes zipped): the .tpscene machinery, ONE LEVEL UP." That sentence is
// the whole design. A .tpscene is `session.json` + the bytes that scene references; a
// .tp is `project.json` + the SCENES that project references + the assets its manifest
// tracks. Same zip, same fflate, same content-hash addressing, same "restore the bytes
// first, then the document" import order — no new concepts and nothing new on the wire.
//
// WHY ITS OWN MODULE, and not levels.js or projectManifest.js:
//   · `projectManifest.js` is a deliberate LEAF (stores + idb + two store-only reads).
//     fflate, the Explorer and a confirm dialog have no business in it.
//   · `levels.js` is reached from flowRuntime through a PRIMED DYNAMIC import for the
//     travel node — its import surface is load-bearing, and growing it for a
//     user-triggered file dialog would put the zip machinery on the travel path.
//   · This module is only ever reached from UI (the Explorer menu, fileHandler's open
//     switch, the debug hook), so a static edge to levels.js from HERE closes no cycle
//     and lets the rule-5 bootstrap reuse `ensureScenesFolder` rather than re-deriving
//     it — it is that function's one remaining caller (21-H1).
//
// WHAT IT DOES NOT DO: neither path here loads a scene into the viewport. OPEN
// (fork 12) replaces the PROJECT — library, folders, manifest — and IMPORT merges the
// file's contents in as a folder; in both cases the user travels when they are ready.
// A project with five scenes has no opinion about which one you want open, and
// auto-loading one would replace the world someone is standing in.

import { openPayload } from './format/open.js';
import { get } from 'svelte/store';
import { showToast, explorerClose, armExplorerSceneSave } from '../stores/appStore';
import { bottomDockActive } from './bottomDock';
import { APP_VERSION } from './version.js';
import { showConfirm } from './confirmDialog';
import {
	addItemFromBytes,
	itemByHash,
	itemBlob,
	detachLibrary,
	createFolder,
	explorerFolders,
	explorerItems,
	hiddenItems,
	folderSubtree,
	allItems,
	loadExplorer,
	hashBytes,
	kindOf
} from './explorer';
// loose-scenes fix (bug 2a): a .tp merge is an IMPORT a person asked for, so bytes it
// brings that we already hold get the same visible treatment a dropped file gets.
import { resolveDuplicates } from './importDuplicates';
import { applyAssetFile } from './assetShare';
import { fileNameBase, saveFileBase } from './saveName';
import {
	projectManifest,
	normalizeManifest,
	manifestInUse,
	manifestRestore,
	keepableHashes,
	latestSceneHash,
	projectName,
	setScenePrivateHere
} from './projectManifest';
import { ensureScenesFolder, currentLevel, travelToScene } from './levels';
import { sceneAtRisk } from './sceneOpenGuard';
import { sceneBytesForDoor as sceneBytesForDoorRaw } from './chat/tpchatDoor.js';
import { safeStorage } from './safeStorage';
import { vouchOpenedRecords, clearOpenedRecords } from './sessionProjectState';
import { readSaveOptions } from './saveOptions';
import { containerType } from './download/containerType.js';

/** V4's gating pattern with its own int: a NEWER format ASKS before importing, an
 * older or absent one loads silently. `appVersion` beside it is display-only
 * provenance, exactly as in a .tpscene.
 *
 * FORMAT 2 (21-G8, fork 11): a .tp is the WHOLE Explorer — project.json gains
 * `name`, `folders[]` and `items[]` (every library item, whatever its kind), with the
 * bytes hash-deduped across the zip's sections. A format-1 file still reads through
 * the same loops (its missing keys are empty lists — the additive-read rule), and a
 * format-1 READER of a format-2 file still gets what it understands: `scenes/` and
 * `assets/` are written exactly as format 1 wrote them.
 *
 * FORMAT 3 (R22-R1): the manifest inside `project.json` may now carry THE SHARED INDEX
 * (`manifest.folders` / `manifest.items` — which peers can see which files). The bytes
 * and both indexes are unchanged, so why bump at all: an older reader spreads those
 * unknown manifest keys through verbatim and then PUBLISHES them to its mesh, where
 * they name folder ids its own import just remapped away — rows nobody can serve. The
 * gate is exactly the right instrument for that, and `openProject` below remaps the
 * index rather than carrying the stale ids. */
export const PROJECT_FORMAT = 3;

/** @param {any} item @returns {string} the item's extension INCLUDING the dot, lowered */
function extOf(item) {
	return (String(item?.name ?? '').match(/\.[a-z0-9]+$/i)?.[0] ?? '').toLowerCase();
}

/**
 * 21-I4 (locked answer 3) — THE SCOPE of an export. `null` is the whole project; a
 * folder id scopes it to that folder's SUBTREE, and **the folder becomes the exported
 * project's ROOT**.
 *
 * Making it the root — rather than a top-level row inside the file — is what keeps both
 * import paths sane. `openProject` turns the library INTO that folder's contents, which
 * is what "this folder is a project" means; and `importProjectAsFolder`, which already
 * creates one folder named after the project, lands them in `<Folder>/` instead of
 * `<Folder>/<Folder>/`.
 *
 * `allItems()` and not `explorerItems` is load-bearing: 21-G7 folds a scene's old
 * versions onto the HIDDEN shelf, and a hidden record keeps its `folderId`, so a
 * folder's scene versions are inside its subtree exactly the way its visible cards are.
 * A folder export that walked the visible shelf alone would claim a history it could
 * not carry.
 *
 * @param {string | null | undefined} folderId
 * @returns {{id: string, ids: Set<string>, name: string, hashes: Set<string>} | null}
 */
function folderScope(folderId) {
	const id = typeof folderId === 'string' ? folderId.trim() : '';
	if (!id) return null;
	const ids = new Set(folderSubtree(id));
	/** @type {Set<string>} */
	const hashes = new Set();
	for (const item of allItems()) if (ids.has(item.folderId ?? '')) hashes.add(item.hash);
	// an id that names no folder scopes to nothing, which exports an empty project —
	// honest, and never the silent "whole project" a null fallback would produce
	const name = get(explorerFolders).find((f) => f.id === id)?.name ?? '';
	return { id, ids, name, hashes };
}

/**
 * What a folder's own project file says about the shared library: the rows that live in the folder, re-rooted like
 * the library rows, and the renames that lead to a scene the file carries. BUILT UP, not filtered down: the
 * deletion log, the unshared list and any field this build does not know describe the whole project, so they stay out.
 * @param {any} manifest @param {NonNullable<ReturnType<typeof folderScope>>} scope @param {string[]} claimed
 */
function folderManifest(manifest, scope, claimed) {
	const local = new Map(allItems().map((/** @type {any} */ i) => [i.id, i]));
	const up = (/** @type {string | null | undefined} */ id) => (id === scope.id ? null : (id ?? null));
	// this library's own record says where a file is now; a shared row may still name the folder it left
	const folderOf = (/** @type {any} */ row) => (local.has(row.id) ? local.get(row.id).folderId : row.folderId) ?? '';
	const folders = (manifest.folders ?? [])
		.filter((/** @type {any} */ f) => f.id !== scope.id && scope.ids.has(f.id))
		.map((/** @type {any} */ f) => ({ ...f, parentId: up(f.parentId) }));
	const items = (manifest.items ?? [])
		.filter((/** @type {any} */ r) => scope.ids.has(folderOf(r)))
		.map((/** @type {any} */ r) => ({ ...r, folderId: up(folderOf(r)) }));
	/** @type {Record<string, any>} */
	const renames = {};
	for (const [from, r] of Object.entries(/** @type {Record<string, any>} */ (manifest.renames ?? {}))) {
		let to = r?.to;
		for (let hops = 0; manifest.renames[to] && hops < 50; hops++) to = manifest.renames[to].to;
		if (claimed.includes(to)) renames[from] = r;
	}
	return {
		changedAt: manifest.changedAt,
		...(folders.length ? { folders } : {}),
		...(items.length ? { items } : {}),
		...(Object.keys(renames).length ? { renames } : {})
	};
}

/** The stored bytes of a content hash, or null when this machine does not hold them.
 * @param {string} hash @returns {Promise<{item: any, bytes: Uint8Array}|null>} */
async function bytesOf(hash) {
	const item = itemByHash(hash);
	if (!item) return null;
	const blob = await itemBlob(item.id);
	if (!blob) return null;
	return { item, bytes: new Uint8Array(await blob.arrayBuffer()) };
}

/**
 * 56 C10 (fork F5): a library `.tpscene` holds every chat; the .tp leaving the machine keeps only the
 * "Include when publishing" ones (tpchatDoor). A file that changes gets a NEW hash — the caller maps the
 * manifest onto it, or the file would name scene versions it does not carry (the dead-pointer rule).
 * @param {Uint8Array} bytes @returns {Promise<{bytes: Uint8Array, hash: string | null, dropped: number}>}
 */
async function sceneBytesForDoor(bytes) {
	const out = await sceneBytesForDoorRaw(bytes);
	if (!out.changed) return { bytes, hash: null, dropped: 0 };
	const exact = /** @type {ArrayBuffer} */ (out.bytes.buffer.slice(out.bytes.byteOffset, out.bytes.byteOffset + out.bytes.byteLength));
	return { bytes: out.bytes, hash: await hashBytes(exact), dropped: out.dropped };
}

/** 56 C10: the manifest with every remapped scene hash replaced @param {any} manifest @param {Map<string, string>} remap */
function remapManifestHashes(manifest, remap) {
	if (!remap.size) return manifest;
	const map = (/** @type {string} */ h) => remap.get(h) ?? h;
	/** @type {Record<string, any>} */
	const scenes = {};
	for (const [name, entry] of Object.entries(manifest.scenes ?? {})) {
		/** @type {any} */
		const e = { ...entry, history: (entry.history ?? []).map(map) };
		if (entry.pinned) e.pinned = entry.pinned.map(map);
		if (entry.labels) e.labels = Object.fromEntries(Object.entries(entry.labels).map(([h, l]) => [map(h), l]));
		scenes[name] = e;
	}
	/** @type {any} */
	const out = { ...manifest, scenes };
	if (Array.isArray(manifest.assets)) out.assets = manifest.assets.map(map);
	if (Array.isArray(manifest.items)) out.items = manifest.items.map((/** @type {any} */ r) => (r?.hash && remap.has(r.hash) ? { ...r, hash: map(r.hash) } : r));
	return out;
}

/**
 * EXPORT: the manifest plus every scene version this machine still KEEPS locally, plus
 * the assets the manifest tracks — one zip.
 *
 *   project.json          the normalized manifest + format/appVersion + the two indexes
 *   scenes/<hash>.tpscene one per kept scene version (newest KEEP_VERSIONS + pinned)
 *   assets/<hash><ext>    one per tracked asset whose bytes are here
 *
 * The manifest carries the FULL history whatever the bytes situation is — pruning was
 * always a statement about local disk, never about history (fork 4) — so a hash whose
 * bytes were pruned away stays in `project.json`'s history and is simply absent from
 * `scenes/`. It is COUNTED and reported rather than silently dropped: "8 scenes" when
 * the project has 10 versions is information, and a silent cap is how a lossy export
 * gets discovered a month later.
 *
 * 21-I5 (locked answer 2) adds a GATE, not machinery: "Include scene version history",
 * DEFAULT ON, because carrying history is what a .tp has done since 21-G3 and turning
 * that off silently would make an existing behaviour vanish. With it OFF the file
 * carries each scene's POINTER version only — the project still opens, every scene is
 * there, and the history in `project.json` is untouched (a manifest hash whose bytes are
 * absent is the pruned case, which this format already handles). What was left out is
 * COUNTED separately from the pruned ones: "we chose not to" and "we could not" are
 * different facts and the toast says which.
 *
 * 21-I4 adds `folderId` — the same export SCOPED to one folder's subtree (see
 * `folderScope`). THE MANIFEST QUESTION it forces, and the answer: a .tp's manifest may
 * only claim scenes the file CARRIES, or the other end opens a project full of dead
 * pointers (the rule this module's header states). So a scoped export filters the
 * manifest's scene MAP to the scenes whose files live in that folder, and its `assets`
 * list to the hashes the subtree holds — while each surviving scene's own entry
 * (history, pins, labels) rides VERBATIM. That asymmetry is deliberate and matches what
 * this format already does: a history hash whose bytes are absent is the PRUNED case,
 * which every reader has handled since 21-G3, so trimming a history would throw away
 * pins and version names to solve a problem the format does not have.
 *
 * @param {{versions?: boolean, folderId?: string | null, chats?: 'all' | 'published', deviceChats?: {total: number, chats: {id: string, title: string, text: string}[]}}} [opts] `versions` overrides
 *   the stored preference; `folderId` scopes the whole export to one folder's subtree; 56 C10 `chats`:
 *   absent = an outward door (scene files drop chats without "Include when publishing"), 'all' = the
 *   project's own save (a cloud room keeper)
 *   chat-export-s2 `deviceChats`: the Assistant chats (History, kept on this device) this file carries as
 *   chats/<id>.tpchat, with how many the device holds; absent = none (the cloud keeper never passes it)
 * @returns {Promise<{bytes: Uint8Array, scenes: number, assets: number, items: number,
 *   folder: string | null, skippedScenes: number, skippedAssets: number,
 *   omittedVersions: number, omittedScenes: number, privateChats: number, deviceChats: number, deviceChatsLeftOut: number}>}
 */
export async function exportProject(opts = {}) {
	const { zipSync, strToU8 } = await import('fflate');
	const withVersions = opts.versions ?? projectVersionsEnabled();
	// the scope reads the folder tree, so the library has to be loaded before it — the
	// v2 item walk below used to be the first thing that needed this
	await loadExplorer();
	const scope = folderScope(opts.folderId);
	// normalize at the boundary, like every other read of this document
	const manifest = normalizeManifest(get(projectManifest));
	// which SCENES this file may claim: all of them, or the ones with a file in the
	// folder. "In the folder" is ANY of the scene's versions, not just its pointer — a
	// scene dragged into a folder is in that folder whichever of its versions is the
	// visible card, and the pointer's bytes may have been pruned away locally.
	const sceneNames = Object.keys(manifest.scenes).filter(
		(name) => !scope || manifest.scenes[name].history.some((h) => scope.hashes.has(h))
	);
	const omittedScenes = Object.keys(manifest.scenes).length - sceneNames.length;
	const assetHashes = manifest.assets.filter((h) => !scope || scope.hashes.has(h));
	/** @type {Record<string, Uint8Array>} */
	const files = {};
	/** @type {{hash: string, name: string, file: string}[]} */
	const scenes = [];
	/** @type {{hash: string, name: string, file: string}[]} */
	const assets = [];
	let skippedScenes = 0;
	let skippedAssets = 0;
	let omittedVersions = 0;

	const seen = new Set();
	// 56 C10 (fork F5): a .tp is an outward door unless the caller is the project's own save
	const openDoor = opts.chats !== 'all';
	/** @type {Map<string, string>} scene hash in the library -> hash of the file this zip carries */
	const hashRemap = new Map();
	let privateChats = 0;
	for (const name of sceneNames) {
		const keep = keepableHashes(name);
		// the GATE: pointer-only when history is switched off. The pointer is what the
		// project's own travel resolves, so a gated file is still a whole project.
		const pointer = latestSceneHash(name);
		const wanted = withVersions ? keep : new Set(pointer ? [pointer] : []);
		if (!withVersions) omittedVersions += [...keep].filter((h) => !wanted.has(h)).length;
		for (const hash of wanted) {
			if (seen.has(hash)) continue; // two scenes may keep the same version
			seen.add(hash);
			const found = await bytesOf(hash);
			if (!found) {
				skippedScenes++;
				continue;
			}
			// 56 C10: the scene's private chats stay home (a changed file gets its own hash)
			const door = openDoor ? await sceneBytesForDoor(found.bytes) : { bytes: found.bytes, hash: null, dropped: 0 };
			if (door.hash) {
				hashRemap.set(hash, door.hash);
				privateChats += door.dropped;
			}
			const outHash = door.hash ?? hash;
			const file = 'scenes/' + outHash + '.tpscene';
			files[file] = door.bytes;
			scenes.push({ hash: outHash, name: found.item.name, file });
		}
	}

	for (const hash of assetHashes) {
		const found = await bytesOf(hash);
		if (!found) {
			skippedAssets++;
			continue;
		}
		const file = 'assets/' + hash + extOf(found.item);
		files[file] = found.bytes;
		assets.push({ hash, name: found.item.name, file });
	}

	// FORMAT 2 (fork 11): the WHOLE Explorer. Folders as rows, every library item as a
	// row with its placement, bytes hash-deduped against what scenes/ and assets/
	// already carry — an item whose hash travels there gets a row pointing at that
	// file rather than a second copy under items/.
	// 21-I4: a scoped export re-roots the tree — the exported folder itself is not a row
	// (it IS the project), and its direct children become top-level
	const inScope = (/** @type {string | null | undefined} */ id) =>
		!scope || scope.ids.has(id ?? '');
	const reparent = (/** @type {string | null | undefined} */ id) =>
		scope && id === scope.id ? null : (id ?? null);
	const folders = get(explorerFolders)
		.filter((f) => inScope(f.id) && (!scope || f.id !== scope.id))
		.map((f) => ({
			id: f.id,
			name: f.name,
			parentId: reparent(f.parentId)
		}));
	/** @type {{id: string, hash: string, name: string, kind: string, folderId: string | null, file: string}[]} */
	const items = [];
	/** @type {Record<string, string>} hash -> the zip path already carrying these bytes */
	const carried = {};
	for (const s of scenes) carried[s.hash] = s.file;
	for (const a of assets) carried[a.hash] = a.file;
	// 56 C10: a scene file this zip rewrote is carried under its NEW hash; the library item still
	// holds the old one
	for (const [orig, next] of hashRemap) if (carried[next]) carried[orig] = carried[next];
	for (const item of get(explorerItems)) {
		if (!inScope(item.folderId)) continue;
		let file = carried[item.hash];
		let rowHash = hashRemap.get(item.hash) ?? item.hash;
		if (!file) {
			const found = await bytesOf(item.hash);
			if (!found) {
				skippedAssets++; // a row whose bytes are gone: nothing to carry, but said
				continue;
			}
			// 56 C10: a scene item outside the manifest (a loose .tpscene) passes the same door
			const door = openDoor && item.kind === 'scene' ? await sceneBytesForDoor(found.bytes) : { bytes: found.bytes, hash: null, dropped: 0 };
			if (door.hash) {
				hashRemap.set(item.hash, door.hash);
				privateChats += door.dropped;
				rowHash = door.hash;
			}
			file = 'items/' + rowHash + extOf(item);
			files[file] = door.bytes;
			carried[item.hash] = file;
		}
		// 24-C2: the RECORD id rides beside the hash (additive — an older reader ignores it).
		// Two records holding one hash are two rows pointing at one zip entry, which is how a
		// copy survives the round trip: the reader mints a record per row, and the shared
		// index inside `manifest` is remapped onto those records by this same id.
		items.push({
			id: item.id,
			hash: rowHash,
			name: item.name,
			kind: item.kind,
			folderId: reparent(item.folderId),
			file
		});
	}

	/**
	 * 21-I (user): THE GATE COVERS THE DOCUMENT, NOT ONLY THE BYTES. With scene history
	 * switched off this file carries one version per scene — so it must CLAIM one, or the
	 * manifest names hashes the zip does not contain and the recipient opens a project
	 * showing five versions of which four say "Not held". That is the dead-pointer shape
	 * the 21-G3 header forbids, and the same reasoning 21-I4 used to scope a folder
	 * export's manifest; this is that rule applied to the other gate.
	 *
	 * `pinned` and `labels` come along for the ride: a pin or a name for a version this
	 * file does not carry is metadata about nothing (and `normalizeManifest` drops a label
	 * whose hash has left the history anyway, so leaving them would only differ until the
	 * first read). Trimming is safe HERE and nowhere else — the LOCAL manifest is never
	 * touched, because pruning was always about bytes and never about history.
	 * @param {any} entry @returns {any}
	 */
	const gateEntry = (entry) => {
		if (withVersions || !entry) return entry;
		const pointer = entry.history?.[entry.history.length - 1];
		if (!pointer) return entry;
		const label = entry.labels?.[pointer];
		const gated = {
			...entry,
			history: [pointer],
			pinned: (entry.pinned ?? []).filter((/** @type {string} */ h) => h === pointer)
		};
		if (label) gated.labels = { [pointer]: label };
		else delete gated.labels;
		return gated;
	};

	// 21-I4: THE SCOPED MANIFEST — the document the file is allowed to claim. Filtered
	// to what this zip carries, and NAMED after the folder, because the folder is the
	// project now (that name is also the .tp's filename and, on import-as-folder, the
	// folder it lands in).
	const claimed = scope ? sceneNames : Object.keys(manifest.scenes);
	/** @type {any} */
	const outManifest = remapManifestHashes(
		{
			...(scope ? folderManifest(manifest, scope, claimed) : manifest),
			...(scope ? { name: scope.name, assets: assetHashes } : {}),
			scenes: Object.fromEntries(claimed.map((name) => [name, gateEntry(manifest.scenes[name])]))
		},
		hashRemap
	);

	// chat-export-s2: Assistant chats picked in Save options travel as plain .tpchat files; project.json lists
	// them and says how many this device holds that the file left out (a reader that ignores `chats` loses nothing)
	const deviceChatTotal = opts.deviceChats?.total ?? 0;
	/** @type {{id: string, title: string, file: string}[]} */
	const chatRows = [];
	for (const c of opts.deviceChats?.chats ?? []) {
		const file = 'chats/' + String(c.id).replace(/[^A-Za-z0-9_-]/g, '_') + '.tpchat';
		if (files[file]) continue;
		files[file] = strToU8(c.text);
		chatRows.push({ id: c.id, title: c.title, file });
	}
	const deviceChatsLeftOut = Math.max(0, deviceChatTotal - chatRows.length);

	files['project.json'] = strToU8(
		JSON.stringify({
			format: PROJECT_FORMAT,
			appVersion: APP_VERSION,
			createdAt: Date.now(),
			// G9 owns the setter; normalize preserves the field, so it rides here whether
			// or not this build knows how to edit it
			name: String(outManifest.name ?? ''),
			// 56 C16: the scene that was open, so opening the file lands there (additive)
			...(claimed.includes(get(currentLevel)?.name ?? '') ? { lastScene: get(currentLevel)?.name } : {}),
			manifest: outManifest,
			scenes,
			assets,
			folders,
			items,
			...(chatRows.length ? { chats: chatRows } : {}),
			// what this file could NOT carry, so the other end can say so too.
			// 21-I5: `omittedVersions` is the other kind — versions this file could carry
			// and was told not to. Additive; a reader that does not know the key sees the
			// pruned counts exactly as before.
			// 21-I4: `omittedScenes` is the THIRD kind — project scenes that are simply
			// not in this folder. Recorded so the file itself says it is a slice.
			skipped: { scenes: skippedScenes, assets: skippedAssets, omittedVersions, omittedScenes, ...(deviceChatTotal ? { deviceChats: deviceChatsLeftOut } : {}) }
		})
	);
	return {
		bytes: zipSync(files, { level: 6 }),
		scenes: scenes.length,
		assets: assets.length,
		items: items.length,
		folder: scope ? scope.name : null,
		skippedScenes,
		skippedAssets,
		omittedVersions,
		omittedScenes,
		privateChats,
		deviceChats: chatRows.length,
		deviceChatsLeftOut
	};
}

/**
 * R22 round 13 P1 (user): ".tpscene only available as download for projects, its wrong,
 * should be .tp (project files) to download."
 *
 * They are right, and SessionsManager's own comment recorded why it shipped the other
 * way: a .tp is written by `exportProject` above, FROM THE LIVE STORES - the manifest, the
 * Explorer, the version history - so there was nothing that could write one from a SAVED
 * record, and the bundle button sent a project through the scene writer. The fix is
 * therefore not a label. It is this writer, the missing one.
 *
 * IT TOUCHES NO LIVE STORE, and that is the whole point: a saved project downloaded while
 * a different scene is on screen must be the project that was SAVED. Everything comes out
 * of the payload handed in - `payload.library.folders` are the folder rows,
 * `payload.library.items` are the item rows and their `blob`s are the bytes, and the scene
 * is the .tpscene this same record already produces through `exportSessionZip`.
 *
 * WHY `assets: false` on that inner bundle: `exportSessionZip`'s asset section is derived
 * from `sceneAssetList()`, which reads the LIVE scene graph. For a saved record that is a
 * different scene's asset list, and bundling it would be exactly the "read state this
 * record does not own" that this function exists to avoid. Nothing is lost: a project's
 * files ARE its library, and they travel as top-level `items/` rows, hash-addressed,
 * which is where a .tp has carried bytes since 21-G8. (It is also why the UI offers this
 * for a project and not for a bare scene - see SessionsManager.)
 *
 * THE SYNTHESIZED MANIFEST claims exactly one scene with a one-entry history, because
 * that is all a session record HAS: a session is a snapshot, not a history. Deliberately
 * ABSENT: `manifest.folders` / `manifest.items`, which are R22-R1's SHARED index - a saved
 * library row carries no `share` flag, so claiming them as shared would be a fabrication.
 * Top-level `folders`/`items` is where `restoreProjectContents` reads placement from
 * anyway, and the omit-when-empty rule (the `labels` precedent) covers the rest.
 *
 * @param {any} payload a saved session record, as `getSession` returns it
 * @returns {Promise<{bytes: Uint8Array, name: string, scenes: number, items: number,
 *   skippedItems: number} | null>} null = there is nothing usable in the payload
 */
export async function exportProjectFromSession(payload) {
	if (!payload || typeof payload !== 'object') return null;
	const { zipSync, strToU8 } = await import('fflate');
	// sessions.js is ALREADY reachable from here (this module imports levels.js, which
	// imports it), so this edge closes no cycle; it is dynamic for the same reason fflate
	// is - nothing on this module's own load path needs the zip machinery.
	const { exportSessionZip } = await import('./sessions');

	const sceneName = String(payload.name ?? '').trim() || 'Untitled scene';
	/** @type {Record<string, Uint8Array>} */
	const files = {};

	// THE SCENE - the bundle this record already produces, minus the library.
	//
	// STRIPPING IT IS THE POINT, not a shortcut: round 12 taught `exportSessionZip` to write
	// a project payload's library out as real `library/` entries, so handing it the payload
	// whole would put every file in this archive TWICE - once inside the scene bundle and
	// once as an `items/` row - and double the file. In a .tp the PROJECT owns the library
	// and a `scenes/<hash>.tpscene` is a scene, which is exactly what the entries
	// `exportProject` writes there are.
	/** @type {any} */
	const scenePayload = { ...payload };
	delete scenePayload.library;
	const sceneBytes = await exportSessionZip(scenePayload, { assets: false, packs: false, flow: true });
	// slice the exact bytes before hashing: a VIEW into a larger buffer hashes as the whole
	// buffer, and then the hash in project.json is not the hash of the file it names
	const sceneBuffer = /** @type {ArrayBuffer} */ (
		sceneBytes.buffer.slice(sceneBytes.byteOffset, sceneBytes.byteOffset + sceneBytes.byteLength)
	);
	const sceneHash = await hashBytes(sceneBuffer);
	const sceneFile = 'scenes/' + sceneHash + '.tpscene';
	files[sceneFile] = sceneBytes;
	// the row's NAME is what an import writes into the library, and its EXTENSION is what
	// kindOf reads to call the result a scene rather than an anonymous blob
	const scenes = [{ hash: sceneHash, name: sceneName + '.tpscene', file: sceneFile }];

	// THE LIBRARY - out of the record, never out of the Explorer
	const folders = (payload.library?.folders ?? []).map((/** @type {any} */ f) => ({
		id: String(f?.id ?? ''),
		name: String(f?.name ?? 'Folder'),
		parentId: f?.parentId == null ? null : String(f.parentId)
	}));
	/** @type {{hash: string, name: string, kind: string, folderId: string | null, file: string}[]} */
	const items = [];
	/** @type {Record<string, string>} hash -> the zip path already carrying these bytes */
	const carried = { [sceneHash]: sceneFile };
	let skippedItems = 0;
	for (const row of payload.library?.items ?? []) {
		/** @type {ArrayBuffer | null} */
		let buffer = null;
		try {
			buffer = row?.blob ? await row.blob.arrayBuffer() : null;
		} catch {
			buffer = null;
		}
		// a row whose bytes have gone is COUNTED and reported, never silently dropped
		if (!buffer) {
			skippedItems++;
			continue;
		}
		const name = String(row?.name ?? 'file');
		// hashed from the BYTES rather than trusted from the row: a .tp is content-addressed
		// and the stored hash is the one field here that could be stale
		const hash = await hashBytes(buffer);
		let file = carried[hash];
		if (!file) {
			file = 'items/' + hash + extOf(row);
			files[file] = new Uint8Array(buffer);
			carried[hash] = file;
		}
		items.push({
			hash,
			name,
			kind: String(row?.kind ?? kindOf(name) ?? 'text'),
			folderId: row?.folderId == null ? null : String(row.folderId),
			file
		});
	}

	// normalized at the boundary like every other read of this document, which is also
	// what drops the keys that would be empty
	const manifest = normalizeManifest({
		name: sceneName,
		scenes: { [sceneName]: { history: [sceneHash], pinned: [] } },
		assets: [],
		changedAt: Date.now()
	});

	files['project.json'] = strToU8(
		JSON.stringify({
			format: PROJECT_FORMAT,
			appVersion: APP_VERSION,
			createdAt: Date.now(),
			name: sceneName,
			manifest,
			scenes,
			// v1's asset section: a session record tracks no manifest assets, and the files it
			// does hold are the `items` rows above
			assets: [],
			folders,
			items,
			// the four documented counts are honestly ZERO here - this file carries the single
			// version the record holds, so nothing was pruned and nothing was left out.
			// `items` is additive (an older reader still sees the four it knows) and it is the
			// one thing this writer can fail to carry: a library row whose blob has gone.
			skipped: { scenes: 0, assets: 0, omittedVersions: 0, omittedScenes: 0, items: skippedItems }
		})
	);

	return {
		bytes: zipSync(files, { level: 6 }),
		name: sceneName,
		scenes: scenes.length,
		items: items.length,
		skippedItems
	};
}

/** 21-I5: the .tp half of the export-settings cog. DEFAULT ON (locked answer 2) — a
 * project file has carried its scene history since 21-G3. LOCAL, like every other
 * export preference. */
export function projectVersionsEnabled() {
	try {
		return safeStorage.getItem('tpProjectVersions') !== 'false';
	} catch {
		return true;
	}
}

/**
 * 21-G9: a project NAME is what the user calls this thing, and a file dialog is the one
 * place that name has to survive a filesystem. Everything Windows, macOS and the shell
 * dislike becomes a dash; a name that sanitizes to nothing falls back to the timestamp,
 * which is what an unnamed project gets anyway.
 * 21-I5: the implementation moved to `saveName.fileNameBase` so the save-name template
 * and this share ONE sanitiser. The name stays — it is what the suites and call sites
 * know it as, and the contract is unchanged.
 * @param {string} name @returns {string} a safe basename, or '' when nothing survives
 */
export function projectFileBase(name) {
	return fileNameBase(name);
}

/**
 * 21-H1 (locked answer 5): the BOOTSTRAP out of a completely empty library. The old
 * refusal DESCRIBED the thing to do next; this does it — open the Explorer, make a
 * `Scenes` folder the place you are looking at, and start the inline name input there.
 *
 * This is the ONE caller of `ensureScenesFolder` left in the app, and deliberately so:
 * every other save now lands where the user is looking or at the root (locked answer 6),
 * but a first-time user with nothing at all is better served by a starting structure
 * than by the purity of that rule — "the root" is not a place they recognise yet.
 *
 * The Explorer is reached through a write-once ARM store rather than a callback (the
 * `hudPickArm`/`hudPickResult` shape): the inline editor is component state in a panel
 * this module must not import, and a store is the seam that needs nothing back.
 */
export async function startSceneSaveBootstrap() {
	const folderId = await ensureScenesFolder();
	explorerClose.set(false);
	bottomDockActive.set('explorer'); // if it is docked, make it the visible panel
	armExplorerSceneSave(folderId);
}

/** Hand the project to the user as a file — the Explorer's `downloadItem` mechanism,
 * one level up (a Blob, an anchor, a revoked object URL).
 *
 * 21-H1 (locked answer 5 + the design note beside it): the gate is "is there anything
 * here", not "is the manifest in use". Fork 11 made a .tp the WHOLE Explorer, so a
 * library of models with no scene in it is a legitimate project export and not an empty
 * zip — refusing it was the first of the two things wrong with this refusal. The second
 * was that it only described what to do; it carries the action now.
 *
 * 21-I4 (locked answer 3): with a `folderId` this is "Export folder as .tp" — the same
 * file, scoped to one subtree. ONE function rather than two, because the gate, the
 * anchor, the filename rule and the honesty toast are the same three facts either way,
 * and a second copy of the toast is how two counts drift apart.
 * @param {{folderId?: string | null}} [opts]
 */
export async function downloadProject(opts = {}) {
	await loadExplorer();
	const scope = folderScope(opts.folderId);
	if (scope) {
		// a folder with no files and no subfolders would write a zip of nothing
		if (!scope.hashes.size && scope.ids.size <= 1) {
			showToast(
				'"' + (scope.name || 'That folder') + '" is empty. There is nothing to export yet.'
			);
			return null;
		}
	} else {
		const hasLibrary = get(explorerItems).length > 0 || get(explorerFolders).length > 0;
		if (!manifestInUse() && !hasLibrary) {
			showToast('There is nothing here yet. Save a scene and this becomes a project.', [
				{ label: 'Save a scene', action: () => void startSceneSaveBootstrap() }
			]);
			return null;
		}
	}
	// chat-export-s2: Save options > A project (.tp) includes > Assistant and agent chats (OFF by default)
	const { tpChats, tpChatIds } = readSaveOptions();
	const deviceChats = await import('./chat/chatSaves.js').then((m) => m.deviceChatsForProject(tpChats, tpChatIds)).catch(() => undefined);
	const result = await exportProject({ folderId: opts.folderId ?? null, ...(deviceChats ? { deviceChats } : {}) });
	// zipSync's Uint8Array is typed over ArrayBufferLike; BlobPart wants ArrayBuffer
	const blob = new Blob([/** @type {BlobPart} */ (result.bytes)], { type: containerType('.tp') });
	const a = document.createElement('a');
	document.body.appendChild(a);
	a.style.display = 'none';
	const url = URL.createObjectURL(blob);
	a.href = url;
	// 21-G9: a named project comes out as `<Name>.tp` — someone who called it "Dungeon
	// Crawl" should not have to recognise it by timestamp in their Downloads folder.
	// 21-I5: through the save-name template, whose DEFAULT is `[name]` and whose no-name
	// fallback is the old timestamp shape verbatim — so the behaviour above is intact and
	// a user who wants a date in the filename can now say so once, for every save path.
	// 21-I4: a folder export is a project called after the FOLDER — that is the thing the
	// user pointed at, and the name their file manager should show them
	a.download = `${saveFileBase(scope ? scope.name : projectName())}.tp`;
	a.click();
	URL.revokeObjectURL(url);
	a.remove();
	const skipped = result.skippedScenes + result.skippedAssets;
	const plural = (/** @type {number} */ n, /** @type {string} */ word) =>
		n + ' ' + word + (n === 1 ? '' : 's');
	showToast(
		(scope ? 'Folder exported: ' + (scope.name || 'folder') + ' — ' : 'Project exported: ') +
			plural(result.scenes, 'scene version') +
			', ' + plural(result.items, 'library item') +
			', ' + plural(result.assets, 'asset') +
			(skipped ? ' — ' + skipped + ' whose bytes are not on this machine were left out' : '') +
			// 21-I4: what a SLICE left behind. "we chose not to", "we could not" and "it is
			// not in this folder" are three different facts and the toast names each.
			(result.omittedScenes
				? ' — ' + plural(result.omittedScenes, 'project scene') +
					' outside this folder ' + (result.omittedScenes === 1 ? 'was' : 'were') + ' left out'
				: '') +
			(result.omittedVersions
				? ' — ' + plural(result.omittedVersions, 'older version') +
					' left out (scene version history is off in Export settings)'
				: '') +
			// 56 C10: the fourth fact — chats are private unless switched to "Include when publishing"
			(result.privateChats
				? ' — ' + plural(result.privateChats, 'private AI chat') + ' left out'
				: '') +
			// chat-export-s2: Assistant chats kept on this device — carried only when Save options says so
			(result.deviceChats ? ' — ' + plural(result.deviceChats, 'Assistant chat') + ' included' : '') +
			(result.deviceChatsLeftOut ? ' — ' + plural(result.deviceChatsLeftOut, 'Assistant chat') + ' left out' : '')
	);
	return result;
}

/** V4's confirm, verbatim in shape: a newer format ASKS. Unlike travel — which runs on
 * every peer at once off a replicated trigger and so cannot be asked anything — an
 * import is ONE person's deliberate action at a file dialog, so a dialog is right here.
 * @param {any} doc */
async function confirmProjectFormat(doc) {
	const format = Number(doc?.format) || 0;
	if (format <= PROJECT_FORMAT) return true;
	return showConfirm({
		title: 'Newer project format',
		message:
			'This project was saved by app ' + (doc?.appVersion || 'unknown') + ' (format ' + format +
			'); this app supports format ' + PROJECT_FORMAT + '. Some content may not load correctly.',
		confirmLabel: 'Import anyway'
	});
}

/** Unzip + parse a .tp's project.json, with the not-a-project toasts. The format
 * confirm is the CALLER's (open and import warn differently above it).
 * @param {ArrayBuffer} buffer
 * @returns {Promise<{entries: Record<string, Uint8Array>, doc: any}|null>} */
async function readProjectFile(buffer) {
	const { unzipSync, strFromU8 } = await import('fflate');
	/** @type {Record<string, Uint8Array>} */
	let entries;
	try {
		entries = unzipSync(new Uint8Array(buffer));
	} catch {
		showToast('That file could not be read as a project (.tp).');
		return null;
	}
	const raw = entries['project.json'];
	if (!raw) {
		showToast('That .tp file has no project.json. It is not a project export.');
		return null;
	}
	/** @type {any} */
	let doc = null;
	try {
		doc = JSON.parse(strFromU8(raw));
	} catch {
		doc = null;
	}
	if (!doc?.manifest) {
		showToast('That project file is missing its manifest.');
		return null;
	}
	return { entries, doc };
}

/**
 * Rebuild a saved folder TREE with fresh ids (ids are local identity — an import must
 * never collide with what this library already has). Top-level rows land under
 * `rootId` (null = the library root); children follow their parents; a row whose
 * parent could not be built (an invalid name, a cyclic file) falls back to `rootId`
 * rather than vanishing.
 * @param {any[]} rows @param {string | null} rootId
 * @returns {Map<string, string>} saved folder id -> the fresh one
 */
function restoreFolderTree(rows, rootId) {
	/** @type {Map<string, string>} */
	const remap = new Map();
	const pending = [...(rows ?? [])];
	let stuck = 0;
	while (pending.length && stuck <= pending.length) {
		const row = /** @type {any} */ (pending.shift());
		const savedParent = row?.parentId == null ? null : String(row.parentId);
		const parent = savedParent === null ? rootId : remap.get(savedParent);
		if (savedParent !== null && parent === undefined) {
			// parent not built yet — requeue; `stuck` breaks a cycle or an orphan chain
			pending.push(row);
			stuck++;
			continue;
		}
		stuck = 0;
		const folder = createFolder(String(row?.name ?? 'Folder'), parent ?? rootId);
		if (folder && row?.id != null) remap.set(String(row.id), folder.id);
	}
	// orphans (their parent never resolved) land at the root rather than being lost
	for (const row of pending) {
		const folder = createFolder(String(row?.name ?? 'Folder'), rootId);
		if (folder && row?.id != null) remap.set(String(row.id), folder.id);
	}
	return remap;
}

/**
 * The shared restore loops — bytes first, document last (the .tpscene rule, because a
 * manifest naming hashes the library does not hold is a project full of dead
 * pointers). Every loop is hash-dedupe-safe (`addItemFromBytes`/`applyAssetFile`), so
 * running all of them over a format-1 OR format-2 file is correct: a v1 file simply
 * has empty `folders`/`items` and takes the scenes/assets loops alone.
 * @param {any} doc @param {Record<string, Uint8Array>} entries
 * @param {string | null} rootId where the folder tree and loose items land
 * @param {string | null} sceneFolderId where `scenes/` entries WITHOUT an item row land
 * @param {{imported?: boolean, duplicates?: string}} [opts] loose-scenes fix: `imported`
 *   stamps provenance on everything written (an IMPORT, never a project-minted save), and
 *   `duplicates: 'ask'` surfaces bytes we already hold instead of deduping in silence
 * @returns {Promise<{scenes: number, assets: number, items: number, remap: Map<string, string>,
 *   itemRemap: Map<string, string>}>}
 *   `remap` is saved-folder-id -> the fresh local one; R22-R1's shared index is keyed by
 *   folder id, so the only caller that installs the manifest needs it to fix those rows.
 *   `itemRemap` (24-C2) is the same for ITEM rows: saved record id -> the record that
 *   received those bytes here, because the shared index is keyed by record id now.
 */
async function restoreProjectContents(doc, entries, rootId, sceneFolderId, opts = {}) {
	const remap = restoreFolderTree(doc.folders ?? [], rootId);
	/** @type {Map<string, string>} */
	const itemRemap = new Map();
	const imported = !!opts.imported;

	// loose-scenes fix (bug 2a): BEFORE writing anything, find out how much of this file
	// we already hold. addItemFromBytes dedupes silently, which is correct for the app
	// writing its own bytes and wrong for a person importing a project — a .tp that is
	// entirely already here used to report "Imported N items" having added nothing.
	// The ask happens ONCE for the whole file rather than per row, and its answer is a
	// set of copies keyed by hash that the loops below splice in.
	/** @type {Map<string, {name: string, buffer: ArrayBuffer}[]>} */
	const extraCopies = new Map();
	if (opts.duplicates === 'ask') {
		/** @type {any[]} */
		const dupes = [];
		const seen = new Set();
		for (const row of [...(doc.items ?? []), ...(doc.scenes ?? [])]) {
			const bytes = entries[row.file];
			if (!bytes) continue;
			const exact = /** @type {ArrayBuffer} */ (
				bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
			);
			const hash = await hashBytes(exact);
			if (seen.has(hash)) continue;
			seen.add(hash);
			const existing = itemByHash(hash);
			if (!existing) continue;
			const name = row.name || String(row.hash ?? 'item');
			dupes.push({ name, kind: kindOf(name) ?? 'text', hash, buffer: exact, existing });
		}
		if (dupes.length) {
			const { copies } = (await resolveDuplicates(dupes, { group: 'from this project file' })) ?? {
				copies: []
			};
			// keyed by the hash each was copied FROM, so a copy lands in the folder its own
			// row named rather than all of them at the project root
			for (const copy of copies ?? []) {
				const list = extraCopies.get(copy.from) ?? [];
				list.push(copy);
				extraCopies.set(copy.from, list);
			}
		}
	}

	// v2 items — every library item, placed where its saved folder landed
	let items = 0;
	/** 24-C2: hashes THIS FILE has already placed a record for. A second row with the same
	 * hash is a COPY the file is describing — two records, one zip entry — and goes in past
	 * the hash dedupe; the FIRST row still dedupes against what the library already held,
	 * which is the import rule (and the duplicate ask) exactly as before.
	 * @type {Set<string>} */
	const placedHashes = new Set();
	for (const row of doc.items ?? []) {
		const bytes = entries[row.file];
		if (!bytes) continue;
		// slice the exact bytes out of fflate's shared buffer, or the content hash the
		// Explorer computes is not the hash the manifest names (the assetShare rule)
		const exact = /** @type {ArrayBuffer} */ (
			bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
		);
		const hash = await hashBytes(exact);
		const folderId = row.folderId == null ? rootId : (remap.get(String(row.folderId)) ?? rootId);
		const record = await addItemFromBytes(exact, row.name || String(row.hash ?? 'item'), folderId, {
			imported,
			allowDuplicate: placedHashes.has(hash)
		});
		placedHashes.add(hash);
		if (record && row?.id != null) itemRemap.set(String(row.id), record.id);
		for (const copy of extraCopies.get(hash) ?? [])
			await addItemFromBytes(copy.buffer, copy.name, folderId, { imported });
		items++;
	}

	// v1 assets (and any v2 straggler whose bytes ride assets/ without an item row) —
	// applyAssetFile hash-dedupes into Shared and registers the pull path
	let assets = 0;
	for (const entry of doc.assets ?? []) {
		const bytes = entries[entry.file];
		if (!bytes) continue;
		// pass the VIEW — applyAssetFile slices byteOffset..length itself
		await applyAssetFile({ hash: entry.hash, name: entry.name, buffer: bytes });
		assets++;
	}

	// v1 scenes (for a v2 file the item rows above already placed these — the
	// hash-dedupe makes this loop a no-op there)
	let scenes = 0;
	for (const entry of doc.scenes ?? []) {
		const bytes = entries[entry.file];
		if (!bytes) continue;
		const exact = /** @type {ArrayBuffer} */ (
			bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
		);
		await addItemFromBytes(exact, entry.name || entry.hash + '.tpscene', sceneFolderId, {
			imported
		});
		for (const copy of extraCopies.get(await hashBytes(exact)) ?? [])
			await addItemFromBytes(copy.buffer, copy.name, sceneFolderId, { imported });
		scenes++;
	}

	return { scenes, assets, items, remap, itemRemap };
}

/**
 * R22-R1: rewrite a file's SHARED INDEX onto the folder ids this machine just minted.
 * A row whose folder did not survive the restore keeps its file and loses its
 * placement (folderId null = the library root) rather than being dropped — the whole
 * point of the index is that somebody said these files may be seen, and a placement we
 * cannot resolve is no reason to forget that.
 *
 * 24-C2: ITEM ROWS ARE KEYED BY RECORD ID NOW, so they are remapped the way folder rows
 * are — onto the record `restoreProjectContents` wrote for the same saved id — with two
 * differences from the folder rule. A LEGACY row (no id) is left as it is: it reads by
 * hash, and the record that holds those bytes is found that way. And a row whose id the
 * file could not map is KEPT under its original id rather than dropped: it names a record
 * this file did not carry the bytes of (a remote card at export time), and its original
 * holder may still be in the session to serve it — dropping the row would unshare it for
 * everyone, which a folder row with no surviving folder cannot do to anything.
 * @param {any} manifest @param {Map<string, string>} remap saved folder id -> fresh id
 * @param {Map<string, string>} [itemRemap] saved record id -> fresh record id
 * @returns {any}
 */
function remapSharedIndex(manifest, remap, itemRemap = new Map()) {
	if (!manifest || typeof manifest !== 'object') return manifest;
	const folders = Array.isArray(manifest.folders) ? manifest.folders : null;
	const items = Array.isArray(manifest.items) ? manifest.items : null;
	if (!folders && !items) return manifest;
	const to = (/** @type {any} */ id) => (id == null ? null : (remap.get(String(id)) ?? null));
	/** @type {any} */
	const out = { ...manifest };
	if (folders)
		out.folders = folders
			.map((/** @type {any} */ row) => ({ ...row, id: to(row.id), parentId: to(row.parentId) }))
			// a folder row with no surviving id names nothing at all; its items fall to the root
			.filter((/** @type {any} */ row) => !!row.id);
	if (items)
		out.items = items.map((/** @type {any} */ row) => ({
			...row,
			...(row?.id != null ? { id: itemRemap.get(String(row.id)) ?? row.id } : {}),
			folderId: to(row.folderId)
		}));
	return out;
}

/** Test seam for the remap above. It is pure and its inputs (a saved document, a remap
 * built inside a restore) are both unreachable from outside this module, so the only way
 * to cover the id rewrite is to hand it the pair directly.
 * @param {any} manifest @param {Map<string, string>} remap @param {Map<string, string>} [itemRemap] */
export function __remapSharedIndexForTest(manifest, remap, itemRemap) {
	return remapSharedIndex(manifest, remap, itemRemap);
}

/**
 * OPEN (21-G8, fork 12): a .tp REPLACES the current project. A real warning modal
 * first — this is the one destructive file operation in the app — then: wipe the user
 * library, restore the file's whole Explorer, install its manifest (replicated, so
 * opening a project inside a live room brings the room along), and FORGET
 * `currentLevel`. That last one is load-bearing: the scene on screen belongs to the
 * OLD project, and leaving it named would let the next travel-away publish old
 * content into the new project's history (the NAMED-ONLY gate reads the name). The
 * viewport itself is deliberately untouched — this module never loads a scene.
 * @param {ArrayBuffer} buffer
 * @returns {Promise<{scenes: number, assets: number, items: number}|null>} null = not
 *   a project file, or the user declined a confirm
 */
export async function openProject(buffer) {
	const read = await readProjectFile(buffer);
	if (!read) return null;
	const { entries, doc } = read;
	if (!(await confirmProjectFormat(doc))) return null;
	const name = String(doc.name ?? '').trim();
	// 56 C16: reopen the scene that was open when this file was saved; a missing one falls back to
	// the old behaviour (the scene on screen stays)
	const lastScene = lastSceneOf(doc);
	const ok = await showConfirm({
		title: 'Open project' + (name ? ': ' + name : ''),
		message:
			'This replaces your current project: the Explorer library, its folders and the scene history. ' +
			(lastScene
				? 'It opens "' + lastScene + '", the scene you had open.' + (sceneAtRisk() ? ' Unsaved changes to the scene on screen are lost.' : '') + ' Continue?'
				: 'The scene on screen stays, but it no longer belongs to a saved project scene until you save it. Continue?'),
		confirmLabel: 'Open project'
	});
	if (!ok) return null;

	await loadExplorer();
	// the old library leaves the stores but keeps its bytes until the new one is in: a restore
	// that throws puts it back rather than leaving the person with an empty Explorer
	const old = await detachLibrary();
	const before = new Set([...get(explorerItems), ...get(hiddenItems), ...get(explorerFolders)].map((r) => String(r.id)));
	// 21-H1 (locked answer 6): a v1 file carries no folder tree, and its scenes land at
	// the library ROOT rather than in a `Scenes` folder we invent for them. A v2 file's
	// own tree places its items itself, exactly as before.
	// OPEN wiped the library first, so nothing here can be a duplicate — and its manifest
	// becomes OURS, so its scene files are project-minted, never imported strangers
	/** @type {Awaited<ReturnType<typeof restoreProjectContents>>} */
	let counts;
	try {
		counts = await restoreProjectContents(doc, entries, null, null);
	} catch (error) {
		console.error('Open project failed', error);
		await old.rollback();
		showToast('Could not open that project. Your Explorer is as it was.');
		return null;
	}
	await old.commit();
	// sharing placement checks: only what this open creates is vouched for (a record that was here already, and
	// matched by bytes, is not this file's to adopt)
	clearOpenedRecords();
	// R22-R1: the file's shared index is keyed by the FOLDER IDS the file was written
	// with, and the restore above minted fresh ones (ids are local identity — a .tp must
	// never collide with the library it lands in). Carrying them unremapped would adopt
	// folders that exist nowhere and strand every item row inside them.
	// C4: the `true` is what makes this OPEN consent to publishing the file's scenes and
	// name — `manifestRestore` marks them, because it is the seam that can see what the
	// document holds. Without it the outbound scope would keep a joiner's freshly-opened
	// project to itself, which is the opposite of what "brings the room along" promises.
	// the file's own shared index names the records just restored: this device's to adopt (sharing placement checks)
	vouchOpenedRecords([...counts.remap.values(), ...counts.itemRemap.values()].filter((id) => !before.has(String(id))));
	manifestRestore(remapSharedIndex(doc.manifest, counts.remap, counts.itemRemap), true);
	// the open scene belongs to no scene of THIS project — a named currentLevel would
	// let travel-away publish the old world into the new project's history
	// (a PRIVATE scene stays private while it stays on screen: only its tie to the old project's file goes)
	const at = get(currentLevel);
	const names = Object.keys(normalizeManifest(doc.manifest).scenes);
	// a scene of this project may have its name: a save must not land in that one's history
	let kept = String(at?.name ?? '');
	while (names.includes(kept)) kept += ' (private)';
	if (at?.private === true && kept !== at.name) {
		setScenePrivateHere(at.name, false); // that name is the new project's own scene now
		setScenePrivateHere(kept, true);
	}
	currentLevel.set(at?.private === true ? { hash: '', name: kept, unsaved: true, private: true } : null);
	const reopened = !!lastScene && !!(await travelToScene(lastScene));
	showToast(
		'Project opened' + (name ? ': ' + name : '') + ' — ' + names.length + ' scene' +
			(names.length === 1 ? '' : 's') + ', ' + (counts.items || counts.scenes + counts.assets) +
			' library item' + ((counts.items || counts.scenes + counts.assets) === 1 ? '' : 's') +
			(reopened ? '. Back in "' + lastScene + '".' : '. Nothing was loaded. Travel to a scene when you are ready.')
	);
	return counts;
}

/**
 * Sessions > Open project: a saved entry replaces the scene AND the library. The library leaves only once the load
 * really goes ahead (every question answered, the backup written), and a load that stops or fails after that puts
 * it and the project back as they were.
 * @param {string} id @param {string} name @returns {Promise<boolean>} true = the project is open
 */
export async function openSavedProject(id, name) {
	await loadExplorer();
	// dynamic, as in exportProjectFromSession
	const { requestLoadSession } = await import('./sessions');
	/** @type {Awaited<ReturnType<typeof detachLibrary>> | null} */
	let old = null;
	const before = get(projectManifest);
	let applied = false;
	try {
		applied = await requestLoadSession(id, {
			beforeApply: async (/** @type {any} */ payload) => {
				old = await detachLibrary();
				// not replicated: the room was just left. The scenes come with their versions (absent in an older entry)
				manifestRestore(normalizeManifest({ name, scenes: payload?.library?.scenes ?? {} }), false);
			}
		});
	} catch (error) {
		console.error('Open project failed', error);
		showToast('Could not open that project.' + (old ? ' Your Explorer is as it was.' : ''));
	}
	const taken = /** @type {Awaited<ReturnType<typeof detachLibrary>> | null} */ (old);
	if (applied) await taken?.commit();
	else if (taken) {
		await taken.rollback();
		manifestRestore(before, false);
	}
	return applied;
}

/** The file's last-open scene, when the file still holds that scene. @param {any} doc @returns {string | null} */
export function lastSceneOf(doc) {
	const last = typeof doc?.lastScene === 'string' ? doc.lastScene : '';
	return last && normalizeManifest(doc.manifest).scenes[last] ? last : null;
}

/**
 * IMPORT (21-G8, fork 12): both file types ADD to the Explorer without opening
 * anything. A .tp merges in as ONE FOLDER named after the project (hash-dedupe
 * inside — re-importing what you already have adds nothing); the manifest is NOT
 * installed, because importing is furnishing, not switching projects. (.tpscene
 * import needs no code here — it is an ordinary library item and the Explorer's drop
 * already lands it in the active folder.)
 * @param {ArrayBuffer} buffer
 * @param {{fileName?: string, parentId?: string|null}} [opts] 21-I: `fileName` NAMES the
 *   folder (minus its extension) and `parentId` is where the command was started — see
 *   the two comments in the body for why each is the caller's fact to supply.
 * @returns {Promise<{scenes: number, assets: number, items: number}|null>}
 */
export async function importProjectAsFolder(buffer, opts = {}) {
	const read = await readProjectFile(buffer);
	if (!read) return null;
	const { entries, doc } = read;
	if (!(await confirmProjectFormat(doc))) return null;
	await loadExplorer();
	// 21-I (user): the folder is named after the FILE, not after the project document
	// inside it — you picked `Dungeon v3.tp` off a disk, so `Dungeon v3` is the name you
	// will look for afterwards, and two exports of one project would otherwise both land
	// under the same name. The document's own name is the fallback for a caller that has
	// no filename to offer.
	const fromFile = String(opts.fileName ?? '').replace(/\.tp$/i, '').trim();
	const name = fromFile || String(doc.name ?? '').trim() || 'Imported project';
	// …and it lands WHERE THE COMMAND WAS STARTED. `parentId` is honoured only when it is
	// a real library folder that still exists: `activeFolder` also holds pseudo locations
	// (`prefabs`, `packs`, `pack:<name>`, `scene…`) that hold no items of ours, and a
	// stale id survives a folder being deleted. Anything else means the root, as before.
	const wanted = typeof opts.parentId === 'string' ? opts.parentId.trim() : '';
	const parentId =
		wanted && get(explorerFolders).some((/** @type {any} */ f) => f.id === wanted) ? wanted : null;
	// createFolder validates names — a name its rules refuse falls back to the default
	const folder = createFolder(name, parentId) ?? createFolder('Imported project', parentId);
	const rootId = folder?.id ?? null;
	// IMPORT merges into a library that already has things in it, so both halves of the
	// loose-scenes fix apply: ask about bytes we already hold, and stamp what lands as
	// IMPORTED so another project's Arena.tpscene is never folded into ours as a version
	const counts = await restoreProjectContents(doc, entries, rootId, rootId, {
		imported: true,
		duplicates: 'ask'
	});
	const total = counts.items || counts.scenes + counts.assets;
	showToast(
		'Imported "' + (folder?.name ?? name) + '" as a folder: ' + total + ' item' +
			(total === 1 ? '' : 's') + '. Your project and manifest are untouched.'
	);
	return counts;
}

/**
 * R22 round 13 (user), from the Sessions modal: "When add .tp file using 'import session
 * file' button from Sessions modal should just add another item in Sessions 'projects',
 * same as when importing .tpscene, fix it as now it imports it as a folder inside projets
 * Library (for this I have another button and it already works: within Library anywhere I
 * can right click and select 'Import project as folder')".
 *
 * THE INVERSE OF `exportProjectFromSession`, and the shapes line up on purpose: that one
 * writes a saved record out as `project.json` + `scenes/<hash>.tpscene` + `items/`, this
 * one reads those three back into a record. The round trip through the pair is the case
 * this is built for and the one the suite pins.
 *
 * WHY A THIRD READER beside `openProject` and `importProjectAsFolder`: both of those write
 * into the LIVE Explorer — one replaces it, one furnishes it — and neither can answer "put
 * this file in my Sessions list", which is why the .tp arrived as a library FOLDER and the
 * list the user went looking in stayed empty. This one writes ONE saved record and touches
 * no live store at all, which is also what makes it the right call from the Explorer's
 * mount picker: a mount reads a SAVED record, so importing FOR a mount has to produce one.
 * The right-click "Import project as folder" is untouched and still means what it says.
 *
 * WHICH SCENE BECOMES THE RECORD'S. A session record is a SNAPSHOT and holds exactly one
 * scene; a .tp may carry several, and several versions of each. The manifest already
 * answers it — the pointer of the scene the document is NAMED after, else the first scene
 * it lists — and nothing is lost by the choice: every other scene in the file is an
 * ordinary library row and comes back as a `.tpscene` FILE inside the record's library,
 * which is exactly what it is inside a real project.
 *
 * WHAT IT READS FOR THE LIBRARY is the file's own `items` rows, then the v1 stragglers
 * (`assets`, and any `scenes` row no item row already carried) — the three loops
 * `restoreProjectContents` runs, into an array instead of into the Explorer. The chosen
 * scene is skipped THERE only when the file does not claim it as a library row itself: a
 * file written by `exportProject` does claim it, because in that project the scene really
 * is a library file, and a file written by `exportProjectFromSession` does not.
 *
 * Deliberately NOT read: the bytes inside the chosen scene bundle. `restoreProjectContents`
 * does not reach into a `.tpscene` either — a project's bytes live in the .tp's own
 * sections, and the bundle keeps its assets for whoever opens it.
 * @param {ArrayBuffer} buffer
 * @param {{fileName?: string}} [opts] the NAME rule is 21-I's, verbatim: the filename you
 *   picked off a disk wins, because that is what you will look for afterwards; the
 *   document's own name is the fallback for a caller with no filename to offer
 * @returns {Promise<any|null>} the saved session payload (it carries `.id`, which is what
 *   `mountVolume` takes), or null — not a project file, or a declined confirm
 */
export async function importProjectAsSession(buffer, opts = {}) {
	const read = await readProjectFile(buffer);
	if (!read) return null;
	const { entries, doc } = read;
	if (!(await confirmProjectFormat(doc))) return null;
	const { unzipSync, strFromU8 } = await import('fflate');
	const { emptySessionPayload, importSessionPayload } = await import('./sessions');

	/** the exact bytes of one zip entry — a VIEW into fflate's shared buffer hashes as the
	 * whole buffer, which is the assetShare rule and the one that silently corrupts ids */
	const exactly = (/** @type {Uint8Array} */ view) =>
		/** @type {ArrayBuffer} */ (view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));

	const manifest = normalizeManifest(doc.manifest);
	const names = Object.keys(manifest.scenes ?? {});
	const primary = lastSceneOf(doc) ?? (names.includes(String(manifest.name ?? '')) ? String(manifest.name) : names[0]);
	const history = primary ? (manifest.scenes[primary]?.history ?? []) : [];
	const pointer = history[history.length - 1] ?? null;
	const sceneRows = Array.isArray(doc.scenes) ? doc.scenes : [];
	const sceneRow = sceneRows.find((/** @type {any} */ r) => r.hash === pointer) ?? sceneRows[0] ?? null;

	const fromFile = String(opts.fileName ?? '')
		.replace(/\.tp$/i, '')
		.trim();
	const name = fromFile || String(doc.name ?? '').trim() || 'Imported project';

	/** @type {any} */
	let payload = null;
	const sceneBytes = sceneRow ? entries[sceneRow.file] : null;
	if (sceneBytes) {
		try {
			const inner = unzipSync(sceneBytes);
			const json = inner['session.json'];
			if (json) payload = openPayload(strFromU8(json)); // the one scene door (a text that is not a scene throws: caught below)
		} catch {
			payload = null;
		}
	}
	// a file with no readable scene still becomes a PROJECT entry — its library is the
	// point, and an empty payload says "no scene" honestly instead of failing the import
	if (!payload || !Array.isArray(payload.objects)) payload = emptySessionPayload(name);
	payload.name = name;

	/** @type {{name: string, kind: string, folderId: string|null, hash: string, blob: Blob}[]} */
	const items = [];
	/** @type {Set<string>} content hashes already in `items` */
	const carried = new Set();
	/** @param {any} row @param {string} fallbackName */
	const take = async (row, fallbackName) => {
		const raw = entries[row?.file];
		if (!raw) return;
		const bytes = exactly(raw);
		// hashed from the BYTES rather than trusted from the row: a .tp is content-addressed
		// and the stored hash is the one field here that could be stale
		const hash = await hashBytes(bytes);
		if (carried.has(hash)) return;
		const itemName = String(row?.name ?? fallbackName);
		items.push({
			name: itemName,
			kind: String(row?.kind ?? kindOf(itemName) ?? 'text'),
			folderId: row?.folderId == null ? null : String(row.folderId),
			hash,
			blob: new Blob([bytes])
		});
		carried.add(hash);
	};

	for (const row of doc.items ?? []) await take(row, 'file');
	for (const row of doc.assets ?? []) await take(row, String(row?.hash ?? 'asset'));
	for (const row of sceneRows) {
		// the chosen scene IS the record's payload; it joins the library only when the file
		// itself claims it as a library row, which the items loop above has already done
		if (sceneRow && row.file === sceneRow.file) continue;
		await take(row, String(row?.hash ?? 'scene') + '.tpscene');
	}

	payload.library = {
		folders: (doc.folders ?? []).map((/** @type {any} */ f) => ({
			id: String(f?.id ?? crypto.randomUUID()),
			name: String(f?.name ?? 'Folder'),
			parentId: f?.parentId == null ? null : String(f.parentId)
		})),
		items
	};

	const saved = await importSessionPayload(payload);
	if (saved)
		showToast(
			'"' + saved.name + '" is in Sessions now: a project with ' + items.length + ' file' +
				(items.length === 1 ? '' : 's') + '. Your library and manifest are untouched.'
		);
	return saved;
}
