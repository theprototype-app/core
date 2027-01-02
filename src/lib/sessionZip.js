// The session library's zip half (FORM-08): a session as a .zip (session.json + the scene's binary
// assets), reading one back, and the file and object lists an import picks from. Builds on
// sessionFormat.js only. `sessions.js` re-exports its public names.

import { parseCheckedObject } from './loadGuard.js';
import { SESSION_FORMAT } from './format/upgrades.js';
import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../stores/sceneStore';
import { copyGraphFrom } from './flowGraphs';
import { stripEditOverlays } from './editOverlays';
import { copyAnimationsFrom } from './animationPreview';
import { copyShaderGraphsOf } from './shaderGraph';
import { preloadSandboxFor } from './sandbox/preload.js';
import { peers, showToast } from '../stores/appStore';
import { recordObjectPresence } from './history';
import { payloadForDoor } from './chat/tpchatCore.js';
import { localThumb } from './loadGuardCore.js';
import { objectToJSON } from './slotGroups.js'; // 105: one serializer for slot groups
import { addPicture, confirmModuleRequirements, confirmSessionFormat, finishImport, parseSessionJson } from './sessionFormat.js';
import { withoutKeptPrivate } from './privateHold.js'; // a leaf
import { sharePictures } from './sharedPictures.js'; // a leaf
import { sceneRefsStrict, noteFileCarried } from './sceneRefTrust';
import { shareScope } from './shareScope';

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
 * The rule for the files a scene file may carry, when a setting of this device narrows it (else null). The rule
 * lives with the session's sharing rules (sessionVolumes.sceneFileCarries); if it cannot be read, nothing rides.
 * @returns {Promise<{may: (hash: string) => boolean, leftOut: (hashes: string[]) => void} | null>}
 */
export async function sceneFileRule() {
	if (!sceneRefsStrict() && get(shareScope) !== 'thisProject') return null;
	try {
		return await (await import('./sessionVolumes')).sceneFileCarries();
	} catch (e) {
		console.warn('scene file rule', e);
		return { may: () => false, leftOut: () => showToast('The scene file was written without its files: the sharing rules could not be read') };
	}
}

/** a library file as scene data names it: its content hash, alone or behind a short prefix ("hash:<sha256>") */
const FILE_HASH = /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g;

/**
 * Every content hash a payload names, wherever it sits: HUD and dialogue pictures, title and level pictures, shader
 * textures, decals, terrain layers and scatter models, LOD models, looks. The scene file is written from what the
 * payload SAYS, so a new kind of reference travels without a source of its own.
 * Code and embedded data (long strings) are not read, and a saved project's library travels as its own section.
 * @param {any} payload @returns {Set<string>}
 */
export function filesNamedIn(payload) {
	/** @type {Set<string>} */
	const out = new Set();
	const stack = Object.entries(payload ?? {}).filter(([key]) => key !== 'library' && key !== 'thumbnail').map(([, value]) => value);
	while (stack.length) {
		const v = stack.pop();
		if (typeof v === 'string') {
			if (v.length >= 64 && v.length <= 512) for (const hash of v.match(FILE_HASH) ?? []) out.add(hash);
		} else if (Array.isArray(v)) {
			// a list of numbers (geometry, matrices) holds no names
			if (typeof v[0] !== 'number') for (const x of v) stack.push(x);
		} else if (v && typeof v === 'object' && !ArrayBuffer.isView(v) && !(v instanceof ArrayBuffer) && !(v instanceof Blob)) {
			for (const key in v) stack.push(v[key]);
		}
	}
	return out;
}

/** Does a named file ride in a scene file? Another scene (its own save), a script (its code is in the scene) and notes do not.
 * @param {any} item */
const ridesAlong = (item) => item.kind !== 'scene' && item.kind !== 'perf' && !/\.tp$/i.test(item.name ?? '') && (item.kind !== 'text' || /\.cube$/i.test(item.name ?? ''));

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
 * @param {{assets?: boolean, packs?: boolean, flow?: boolean, preset?: 'full' | 'quest', onProgress?: (p: any) => void, report?: any, chats?: 'all' | 'published', saved?: boolean}} [opts]
 *   56 C10: `chats: 'all'` = the scene's own save; absent = an outward door (private chats left out)
 *   `saved: true` = a stored payload (a Sessions entry): its files come from the payload
 */
export async function exportSessionZip(payload, opts = { assets: true, packs: false, flow: true }) {
	await addPicture(payload);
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
	const { sceneAssetList, refreshSceneAssetsNow } = await import('./sceneAssets');
	refreshSceneAssetsNow(); // the list lags a change (and a scene switch) by 400 ms: a file is written from what is here now
	const { itemByHash, itemBlob } = await import('./explorer');
	// B3 (.tpscene): the include-checkboxes — flow strips nodes/edges, assets
	// toggles the hash bundle, packs adds the imported-pack section below
	// A6.3 (bug): this stripped the LEGACY nodes/edges fields and left `graphs`
	// untouched, so "don't include the flow" exported every graph document anyway —
	// including per-object ones the legacy fields never carried. `modules` goes with
	// it, because the requirement is DERIVED from the flow: keeping it would prompt
	// for a module the exported file no longer uses.
	if (opts.flow === false) {
		// 2.0: top-level nodes / edges are never written (a payload read from an older file may still hold them)
		payload = { ...payload, graphs: {} };
		delete payload.nodes;
		delete payload.edges;
		delete payload.modules;
	}
	payload = withoutKeptPrivate(payload); // this device's own note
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
	// and equal pictures (sharedPictures.js)
	const { shareGeometries } = await import('./sharedGeometryWrite.js');
	files['session.json'] = strToU8(JSON.stringify(sharePictures(shareGeometries(wire))));
	Object.assign(files, presetFiles);
	/** @type {Array<{hash: string, name: string, kind: string, file: string}>} */
	const index = [];
	const seen = new Set();
	// A file the scene names rides along only when this device lets it leave ("My files in a scene: Only ones I
	// added or shared", "This project"): whoever edits can write a reference, and a file written from the scene is
	// what the session, a publish and an export hand on. No rule (the default) = every file the scene names.
	const carries = opts.assets !== false ? await sceneFileRule() : null;
	/** @type {string[]} */
	const leftOut = [];
	// the live list describes the scene that is open; everything else the payload names is read from the payload
	/** @type {{hash: string | null, kind: string}[]} */
	const assets = opts.saved ? [] : sceneAssetList();
	if (opts.assets !== false)
		for (const hash of filesNamedIn(payload)) {
			const item = /** @type {any} */ (itemByHash(hash));
			if (item && ridesAlong(item)) assets.push({ hash, kind: item.kind });
		}
	if (opts.assets !== false)
		for (const asset of assets) {
			if (!asset.hash || seen.has(asset.hash)) continue;
			if (carries && !carries.may(asset.hash)) {
				if (!leftOut.includes(asset.hash)) leftOut.push(asset.hash);
				continue;
			}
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
	if (leftOut.length) carries?.leftOut(leftOut);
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
	// strict "My files in a scene": which files this scene file really carries (by their bytes, never by the
	// name the index gives them), so the ones it only names can be told apart
	const strict = sceneRefsStrict();
	/** @type {Set<string>} */
	const carried = new Set();
	noteFileCarried(carried);
	if (!index.length) return;
	const { applyAssetFile } = await import('./assetShare');
	const hashBytes = strict ? (await import('./explorer')).hashBytes : null;
	for (const entry of index) {
		const bytes = entries[entry.file];
		if (!bytes) continue;
		if (hashBytes) {
			const real = await hashBytes(/** @type {ArrayBuffer} */ (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
			if (real === entry.hash) carried.add(real);
		}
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
export function carryObjectDocuments(payload, uuidMap) {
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
