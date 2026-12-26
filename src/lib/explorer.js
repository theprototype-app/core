import { embeddedOnlyManager, checkGltf, checkFbx, refusal, checkStl } from './loadGuard.js';
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { renderOffscreen } from './render/offscreen.js';
import { writable, get } from 'svelte/store';
// @ts-ignore - see above
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
// @ts-ignore - see above
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
// @ts-ignore - see above
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
// @ts-ignore - see above
import { idbGet, idbPut, idbDelete, idbUpdate } from './idb';
import { log } from './diagnostics';
import { showToast } from '../stores/appStore';
import { heicToJpegFile } from './heic.js';
import { measureDims } from './placementDims';
import { localThumb } from './loadGuardCore.js';

// Explorer (phase 95): a LOCAL asset library (like prefabs — nothing here
// replicates until an asset is USED). Folder tree + items live as one small
// index record in IndexedDB; the raw file bytes live as one blob record per
// item so the in-memory store only carries metadata + small thumbnails.

const INDEX_KEY = 'explorer:index';
/** the library an Open project took off the stores, kept until the open commits or rolls back (detachLibrary) */
const DETACHED_KEY = 'explorer:index-detached';
const BLOB_KEY = 'explorer:blob:';
export const MAX_ITEM_BYTES = 25 * 1024 * 1024;
/** 77 K1: a video clip may be bigger (a phone take, an agent render) — it travels chunked like
 * everything else; the Timeline warns past VIDEO_WARN_BYTES (Quest / phone memory) */
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
export const VIDEO_WARN_BYTES = 60 * 1024 * 1024;
/** The library's size limit for a file of this kind. @param {string|null|undefined} kind */
export function maxItemBytes(kind) {
	return kind === 'video' ? MAX_VIDEO_BYTES : MAX_ITEM_BYTES;
}

/**
 * A file's bytes as an `explorer:blob:<id>` VALUE that every browser keeps: Safari Private Browsing (a WebKit
 * ephemeral session) refuses a Blob or File in IndexedDB ("Error preparing Blob/File data to be stored"), while an
 * ArrayBuffer is kept everywhere. The type and name ride beside the bytes. Written by every library write (writeItemNow,
 * updateItemBytes, replaceItemBytes: a drop, an import, a peer pull, a moment); every read goes through `blobFromStored`, which also passes an older stored Blob through.
 * @param {ArrayBuffer | ArrayBufferView} buffer @param {string | undefined} type @param {string} name
 */
export function storedBytes(buffer, type, name) {
	// 195-reds-fix: a caller may hold a typed array (addItemFromBytes(Uint8Array)); since #929 every library write lands
	// here, and a stored VIEW read back as no file (blobFromStored wants an ArrayBuffer): keep exactly its bytes
	const bytes = ArrayBuffer.isView(buffer) ? buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) : buffer;
	return { bytes, type: type ?? '', name: String(name ?? '') };
}

/** @param {any} v */
const isArrayBuffer = (v) => Object.prototype.toString.call(v) === '[object ArrayBuffer]';

/**
 * Does this browser's IndexedDB keep a Blob? False in Safari Private Browsing (WebKit ephemeral). Asked once per page
 * with a one-byte Blob under a scratch key, and only by the writers that would otherwise read a whole library into
 * memory to store it (a saved project's files, a mounted volume's buffered files): where a Blob is kept they keep
 * storing Blobs, which the browser holds on disk; where it is refused they store `storedBytes`.
 * @returns {Promise<boolean>}
 */
export function blobsKept() {
	blobProbe ??= (async () => {
		const key = 'tp:blobprobe';
		try {
			await idbPut(key, new Blob([new Uint8Array(1)]));
		} catch {
			return false;
		}
		await idbDelete(key).catch(() => {});
		return true;
	})();
	return blobProbe;
}
/** @type {Promise<boolean> | null} */
let blobProbe = null;
/** test seam: forget the answer @param {boolean | null} [to] */
export function resetBlobProbeForTest(to = null) {
	blobProbe = to == null ? null : Promise.resolve(to);
}

/**
 * Rows that carry a file as `row[field]` (a Blob), ready for `idbPut`: unchanged where the store keeps a Blob, else
 * copies whose `field` is the `storedBytes` shape. Rows are copied, never written, so the caller's live rows keep their
 * Blobs. `unpackRowBlobs` is the read half.
 * @param {any[] | undefined} rows @param {string} [field] @returns {Promise<any[] | undefined>}
 */
export async function packRowBlobs(rows, field = 'blob') {
	if (!Array.isArray(rows) || !rows.some((r) => isBlobValue(r?.[field])) || (await blobsKept())) return rows;
	const out = [];
	for (const row of rows) {
		const b = row?.[field];
		out.push(isBlobValue(b) ? { ...row, [field]: storedBytes(await b.arrayBuffer(), b.type, row?.name) } : row);
	}
	return out;
}

/** The read half of `packRowBlobs`, in place: every `row[field]` in the `storedBytes` shape becomes a Blob again.
 * @param {any[] | undefined} rows @param {string} [field] */
export function unpackRowBlobs(rows, field = 'blob') {
	if (!Array.isArray(rows)) return rows;
	for (const row of rows) if (row && isArrayBuffer(row[field]?.bytes)) row[field] = blobFromStored(row[field]);
	return rows;
}

/**
 * Bytes of a value as IndexedDB holds it: every Blob, ArrayBuffer and typed array inside it by size, the rest as its JSON
 * encoding (an estimate; idb's own overhead is not observable). JSON writes an ArrayBuffer and a Blob as `{}`, so a plain
 * encode counted a `storedBytes` file as a few bytes. `storageUsage.valueBytes` measures through this.
 * @param {any} value @returns {number}
 */
export function storedValueBytes(value) {
	if (isBlobValue(value)) return value.size;
	if (isArrayBuffer(value) || ArrayBuffer.isView(value)) return value.byteLength;
	let files = 0;
	const json = JSON.stringify(value, (_k, v) => {
		if (v && typeof v === 'object') {
			if (isBlobValue(v)) return (files += v.size), null;
			if (isArrayBuffer(v)) return (files += v.byteLength), null;
			if (ArrayBuffer.isView(v)) return (files += v.byteLength), null;
		}
		return v;
	});
	return files + new TextEncoder().encode(json ?? '').length;
}

/** @param {any} v */
const isBlobValue = (v) => typeof Blob !== 'undefined' && v instanceof Blob;

/**
 * Back from the store: a Blob as before, or the `storedBytes` shape made into one. Anything else is null.
 * @param {any} v @returns {Blob | null}
 */
export function blobFromStored(v) {
	if (v == null) return null;
	if (typeof Blob !== 'undefined' && v instanceof Blob) return v;
	if (isArrayBuffer(v?.bytes)) return new Blob([v.bytes], v.type ? { type: v.type } : undefined);
	// a view written before 195-reds-fix normalised it (a 1.95 int build) still reads
	if (ArrayBuffer.isView(v?.bytes)) return new Blob([v.bytes], v.type ? { type: v.type } : undefined);
	// a Blob from another realm (a test's idb fake) still reads
	if (typeof v?.arrayBuffer === 'function' && typeof v?.size === 'number') return v;
	return null;
}

/**
 * R22-R1 — THE NAMING PASS the plan asked for. Three flags now live on a library
 * record and they answer three DIFFERENT questions, which is exactly why they read as
 * confusable and needed settling once:
 *
 *   `imported` — PROVENANCE. A person brought these bytes in from outside (21-I1). Says
 *                nothing about who can see them.
 *   `share`    — DISTRIBUTION, and the only one that replicates anything:
 *                  absent  = LOCAL. Nobody else knows this file exists. THE MIGRATION
 *                            RULE — everything that already existed reads as local for
 *                            free, which is what makes R1 a no-op until Share is pressed.
 *                  'mine'  = I publish this row into the project's shared index.
 *                  'peer'  = the row arrived in the index; somebody else publishes it.
 *                  'no'    = an explicit VETO. Only meaningful inside a shared folder,
 *                            where it is what stops the inheritance sweep putting back
 *                            what the user just unshared.
 *   `wasShared`— it WAS 'peer' and the row went away. The copy stays (hash-addressing
 *                means unshare can never reach into a peer's library) and says so.
 *
 * `owner` rides beside them: display provenance for a row somebody else published, in
 * cloudHooks.ownerStamp's three tiers.
 * @type {import('svelte/store').Writable<{id: string, name: string, parentId: string | null, share?: string, owner?: any, wasShared?: boolean, sharedBy?: any}[]>} */
export const explorerFolders = writable([]);
/** @type {import('svelte/store').Writable<{id: string, name: string, kind: string, folderId: string | null, size: number, hash: string, thumbnail: string | null, createdAt: number, imported?: boolean, share?: string, owner?: any, wasShared?: boolean, sharedBy?: any, sceneShare?: boolean, deletedForAll?: boolean | 'mine', heldBytes?: string}[]>} */
export const explorerItems = writable([]);
/**
 * 21-G7 — THE HIDDEN SHELF. Same record shape as `explorerItems`, same idb index
 * record, same id-addressed blobs: an item MOVES between the two lists and nothing
 * else about it changes. It exists because a scene's old versions are real files the
 * project still owns (travel by hash, a .tp export, a peer's assetShare pull all want
 * them) that must not each occupy a card — fork 10: ONE visible Explorer item per
 * scene name, the pointer, and the rest browsed only through Version history.
 *
 * Every hash-addressed read (`itemByHash`) therefore searches BOTH lists, which is
 * what keeps every existing call site working on a hidden version with no edit at all.
 * The record shape is the one `explorerItems` documents — an item MOVES between
 * the two lists and nothing else about it changes, R22-R1 share flags included.
 * @type {import('svelte/store').Writable<{id: string, name: string, kind: string, folderId: string | null, size: number, hash: string, thumbnail: string | null, createdAt: number, imported?: boolean, share?: string, owner?: any, wasShared?: boolean, sharedBy?: any, sceneShare?: boolean, deletedForAll?: boolean | 'mine', heldBytes?: string}[]>}
 */
export const hiddenItems = writable([]);
/** selected folder id, null = library root, 'prefabs' = the virtual prefab folder */
/** @type {import('svelte/store').Writable<string | null>} */
export const activeFolder = writable(null);

const EXTENSIONS = {
	image: ['png', 'jpg', 'jpeg', 'webp', 'gif'],
	// 23-D1: the containers the app's own recorder writes (MediaRecorder: webm/opus,
	// ogg/opus, mp4) - decoding is decodeAudioData, which handles what the browser records
	audio: ['mp3', 'wav', 'ogg', 'webm', 'weba', 'opus', 'm4a', 'flac'],
	// 36-share: a dropped .webm stays audio (above wins); the recorder stamps its own webm `video`
	video: ['mp4', 'm4v', 'mov'],
	text: ['txt', 'json', 'md', 'cfg', 'js', 'tpenv'], // tpenv-v1: a looks file is JSON text
	object: ['glb', 'gltf', 'obj', 'stl', 'fbx', 'vrm'],
	// 21-F4: a LEVEL — a .tpscene zip the travel node loads by content hash. Its own
	// kind so it never opens in the text editor (it is a binary zip) and gets a map icon.
	scene: ['tpscene'],
	// 37-hdri: an equirect HDRI — Configure Scene ▸ Environment lights the scene with it by hash
	hdri: ['hdr', 'exr'],
	// 57 M1: an animation CLIP (.tpanim). A .vrma / .bvh / animation-only .glb or .fbx is converted
	// to one on import (tpanim/convert.js), so the library only ever holds .tpanim clips
	anim: ['tpanim'],
	// 64-text TX3: a FONT the 3D text object draws with (a WOFF2 is decoded to TTF on import —
	// troika and opentype.js cannot read it)
	font: ['ttf', 'otf', 'woff', 'woff2'],
	// 102: a Gaussian SPLAT (a captured scene drawn as soft points). A .ply that is a mesh is refused
	// at the gate (splat/splatImport.js); one over the 25 MB cap is offered a smaller .spz copy
	splat: ['ply', 'spz', 'splat'],
	// 107b R1: a Profiler recording kept in the Library (gzip JSON); double-click opens it in the Profiler
	perf: ['tpprof'],
	// light probes: the baked grid moving objects take light from (binary; the bake record names it, nothing opens it)
	probes: ['tpprobes'],
	// 81 X2: a vector drawing. THE RULE (svgKindOf below): a record is kind `svg` only while its bytes
	// are exactly what the sanitiser writes; a person's file is sanitised on import, and bytes from
	// anywhere else that are not already that are kept as `text`, which nothing draws
	svg: ['svg']
};

const SVG_TYPE = 'image/svg+xml';

/** 81 X2: does this claim to be an SVG, by kind, by name or by type? @param {string} name @param {string} [kind] @param {string} [type] */
function claimsSvg(name, kind, type) {
	return kind === 'svg' || /\.svg$/i.test(String(name ?? '')) || /svg/i.test(String(type ?? ''));
}

/**
 * 81 X2: the kind of bytes that claim to be an SVG. `svg` when they are byte for byte the sanitiser's
 * own output (svg/svgSanitize.js is a fixed point, so that is true of every SVG this app stored and
 * of nothing else), `text` otherwise. This is where bytes a PEER sent are held to the allow-list:
 * every record is minted in `writeItemNow`, and a transfer, a pack, a project file and a copy all
 * end there.
 * @param {ArrayBuffer} buffer @returns {Promise<'svg' | 'text'>}
 */
async function svgKindOf(buffer) {
	try {
		const { isSanitisedSvg } = await import('./svg/svgItem.js');
		return isSanitisedSvg(buffer) ? 'svg' : 'text';
	} catch (error) {
		console.log('svg check failed', error);
		return 'text';
	}
}

/** 57 M1: extensions whose files MAY be animation clips — the converter decides (lazy chunk) */
const MAYBE_ANIMATION = /\.(vrma|bvh|glb|fbx)$/i;

/**
 * 57 M1: an animation file -> the `.tpanim` files to store instead; null = import it as it is;
 * false = it claimed to be a clip and could not be read (said once, skipped).
 * @param {File} file @returns {Promise<File[] | null | false>}
 */
async function convertForImport(file) {
	if (/\.(ply|spz|splat)$/i.test(file.name)) {
		// 102: the splat gate — a mesh .ply refused, an over-cap scan offered "reduce to fit" (lazy)
		try {
			const { prepareSplatFile } = await import('./splat/splatImport.js');
			return await prepareSplatFile(file);
		} catch (error) {
			console.log('splat import failed', file.name, error);
			showToast('Could not read the splat ' + file.name);
			return false;
		}
	}
	if (/\.woff2$/i.test(file.name)) {
		// 64-text: the Library keeps fonts as sfnt bytes (lazy WASM decoder)
		try {
			const { decodeWoff2 } = await import('./textFonts.js');
			const ttf = await decodeWoff2(new Uint8Array(await file.arrayBuffer()));
			return [new File([/** @type {BlobPart} */ (ttf)], file.name.replace(/\.woff2$/i, '.ttf'), { type: 'font/ttf' })];
		} catch (error) {
			console.log('woff2 import failed', file.name, error);
			showToast('Could not read the font ' + file.name);
			return false;
		}
	}
	if (!MAYBE_ANIMATION.test(file.name)) return null;
	try {
		const { convertAnimationFile } = await import('./tpanim/convert.js');
		return await convertAnimationFile(file);
	} catch (error) {
		console.log('animation import failed', file.name, error);
		showToast('Could not read the animation in ' + file.name);
		return false;
	}
}

/** @param {string} name */
export function kindOf(name) {
	const ext = name.split('.').pop()?.toLowerCase() ?? '';
	for (const [kind, exts] of Object.entries(EXTENSIONS)) if (exts.includes(ext)) return kind;
	return null;
}

let loaded = false;
/** the in-flight load, so a second caller AWAITS it instead of racing past an
 * already-flipped `loaded` flag with an empty store (21-G7: the version migration is
 * one such second caller, and folding against an empty library is a silent no-op)
 * @type {Promise<void> | null} */
let loading = null;

/**
 * dataloss-index: THE LIBRARY INDEX IS A DOCUMENT SEVERAL WRITERS SHARE (every tab of the
 * origin), so it is never written blind. Each write reads what is on disk and merges BY ID,
 * three ways, inside the one transaction that puts the result (`idbUpdate`):
 *   base  = the index as this tab last read or wrote it,
 *   local = this tab's stores now,
 *   disk  = what is stored now (another tab may have written since `base`).
 * A row this tab added, changed or removed since `base` takes this tab's side; everything
 * else takes the disk's; a row the disk no longer has is gone (its file was deleted with it, so
 * keeping our copy would leave a row with nothing behind it). So a second tab's new scene survives our next write, and a read
 * that failed (base = null: nothing known) can only ADD rows, never drop one: the old
 * failure, an empty store written over the whole index, cannot happen.
 * @type {{folders: any[], items: any[], hidden: any[], stamp?: string} | null} */
let indexBase = null;
/** the boot read failed: retried by the next load or write (both read the disk) */
let indexLoadFailed = false;
/** the last index write failed: callers that would DELETE bytes on the strength of it ask first */
let indexWriteFailed = false;

/** @param {any} idx @returns {{folders: any[], items: any[], hidden: any[], stamp?: string}} */
function indexLists(idx) {
	return {
		folders: Array.isArray(idx?.folders) ? idx.folders : [],
		items: Array.isArray(idx?.items) ? idx.items : [],
		hidden: Array.isArray(idx?.hidden) ? idx.hidden : [],
		// a fresh token per write: the disk still holding OUR last token means nobody else
		// wrote since, and the write skips the row-by-row merge
		...(typeof idx?.stamp === 'string' ? { stamp: idx.stamp } : {})
	};
}

/** @param {any[]} a @param {any[]} b */
function sameRefs(a, b) {
	return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** @param {any} a @param {any} b */
function sameRow(a, b) {
	return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Three-way merge of one id-keyed list (see `indexBase`). Order: ours, then rows only
 * the other side has, in its order. A row either side removed stays removed: a delete
 * removes the file too, so a row kept because we renamed or moved it would point at nothing.
 * @param {any[]} base @param {any[]} local @param {any[]} disk @param {(e: any) => any} idOf
 */
function mergeRows(base, local, disk, idOf) {
	const b = new Map(base.map((e) => [idOf(e), e]));
	const d = new Map(disk.map((e) => [idOf(e), e]));
	const l = new Set(local.map(idOf));
	const out = [];
	for (const e of local) {
		const id = idOf(e);
		const be = b.get(id);
		const de = d.get(id);
		if (be === undefined) out.push(e);
		else if (de === undefined) continue;
		else if (!sameRow(e, be)) out.push(e);
		// unchanged on both sides: keep our object (the stores do not churn on every write)
		else out.push(sameRow(de, be) ? e : de);
	}
	for (const e of disk) {
		const id = idOf(e);
		if (!l.has(id) && !b.has(id)) out.push(e);
	}
	return out;
}

/**
 * dataloss-index: PURE, exported for the unit. `items` and `hidden` are ONE id space (an
 * item moves between the shelves and nothing else about it changes), so they merge as
 * one list tagged with the shelf.
 * @param {any} base @param {any} local @param {any} disk
 * @returns {{folders: any[], items: any[], hidden: any[]}}
 */
export function mergeLibraryIndex(base, local, disk) {
	const B = indexLists(base);
	const L = indexLists(local);
	const D = indexLists(disk);
	/** @param {{items: any[], hidden: any[]}} x */
	const tagged = (x) => [
		...x.items.map((r) => ({ shelf: 'items', r })),
		...x.hidden.map((r) => ({ shelf: 'hidden', r }))
	];
	const rows = mergeRows(tagged(B), tagged(L), tagged(D), (e) => e.r?.id);
	return {
		folders: mergeRows(B.folders, L.folders, D.folders, (f) => f?.id),
		items: rows.filter((e) => e.shelf === 'items').map((e) => e.r),
		hidden: rows.filter((e) => e.shelf === 'hidden').map((e) => e.r)
	};
}

function localIndex() {
	return { folders: get(explorerFolders), items: get(explorerItems), hidden: get(hiddenItems) };
}

/**
 * Take `merged` (what is on disk now) into the stores, keeping any change this tab made
 * after `seen` (the local copy the merge was computed from): a write is async, and the
 * stores can move while it runs. Only stores whose content changed are set.
 * @param {any} seen @param {{folders: any[], items: any[], hidden: any[]}} merged
 */
function adoptIndex(seen, merged) {
	const now = localIndex();
	const next = mergeLibraryIndex(seen, now, merged);
	if (!sameRefs(next.folders, now.folders)) explorerFolders.set(next.folders);
	if (!sameRefs(next.items, now.items)) explorerItems.set(next.items);
	if (!sameRefs(next.hidden, now.hidden)) hiddenItems.set(next.hidden);
}

/** @param {any} stored */
function readableIndex(stored) {
	// a stored value that is not an index (damaged, a future shape) is not ours to replace
	if (stored !== undefined && (stored === null || typeof stored !== 'object'))
		throw new Error('library index unreadable');
	return indexLists(stored);
}

export async function loadExplorer() {
	if (typeof indexedDB === 'undefined') return;
	if (loaded) return loading ?? undefined;
	loaded = true;
	// on the write queue: a write's `indexBase` and this read's can never land out of order
	loading = indexQueue = indexQueue.then(async () => {
		try {
			const seen = localIndex();
			const disk = readableIndex(await idbGet(INDEX_KEY));
			// 21-G7: `hidden` is absent in a pre-G7 index, which is exactly right: nothing was
			// hidden yet, and the migration (levels.foldSceneVersions) folds the duplicates on boot.
			// Merged, not set: rows this tab added while a failed read was retried are kept.
			adoptIndex(seen, mergeLibraryIndex(indexBase, seen, disk));
			indexBase = disk;
			indexLoadFailed = false;
			listenForOtherTabs();
			// an Open project that never finished (the tab closed mid-restore): the old library comes back beside
			// whatever the open had already written, so neither is lost. The held key goes only once the write landed.
			const held = await idbGet(DETACHED_KEY);
			if (held && typeof held === 'object') {
				const back = mergeIndex(held, localIndex());
				explorerFolders.set(back.folders);
				explorerItems.set(back.items);
				hiddenItems.set(back.hidden);
				// already on the write queue: write now (persistIndex would wait for this very load)
				if (await writeIndexNow()) await idbDelete(DETACHED_KEY);
			}
		} catch (error) {
			// dataloss-index: NOT loaded. The flag goes back down so the next call retries,
			// and every write reads the disk first (`indexBase` stays null: it can only add).
			indexLoadFailed = true;
			loaded = false;
			log('warn', 'explorer', 'library index load failed', String(error));
		}
	});
	return loading;
}

/** two library indexes as one, the first one's rows first; a row id in both is kept once
 * @param {any} a @param {any} b */
function mergeIndex(a, b) {
	const join = (/** @type {any} */ x, /** @type {any} */ y) => {
		const list = [...(Array.isArray(x) ? x : []), ...(Array.isArray(y) ? y : [])];
		const seen = new Set();
		return list.filter((row) => row && !seen.has(String(row.id)) && seen.add(String(row.id)));
	};
	return { folders: join(a.folders, b.folders), items: join(a.items, b.items), hidden: join(a.hidden, b.hidden) };
}

/** @type {BroadcastChannel | null} another tab's write says so here, and this tab re-reads */
let indexChannel = null;
function listenForOtherTabs() {
	if (indexChannel || typeof BroadcastChannel === 'undefined') return;
	try {
		indexChannel = new BroadcastChannel('tp-library-index');
		indexChannel.onmessage = () => void refreshLibraryIndex();
	} catch {}
}

/** @type {Promise<any>} writes run one at a time, so `indexBase` always names the last one */
let indexQueue = Promise.resolve();
/** @type {ReturnType<typeof setTimeout> | null} */
let indexRetry = null;
let indexRetryMs = 0;

async function writeIndexNow() {
	/** @type {any} */
	let seen = null;
	/** @type {any} */
	let merged = null;
	try {
		await idbUpdate(INDEX_KEY, (stored) => {
			const disk = readableIndex(stored);
			seen = localIndex();
			merged =
				indexBase?.stamp && disk.stamp === indexBase.stamp
					? { ...seen }
					: mergeLibraryIndex(indexBase, seen, disk);
			merged.stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
			return merged;
		});
		indexBase = merged;
		adoptIndex(seen, merged);
		if (indexLoadFailed) {
			// the write read the whole disk index: the library is complete again
			indexLoadFailed = false;
			loaded = true;
			loading = null;
			listenForOtherTabs();
		}
		indexWriteFailed = false;
		indexRetryMs = 0;
		try {
			indexChannel?.postMessage('index');
		} catch {}
		return true;
	} catch (error) {
		indexWriteFailed = true;
		log('warn', 'explorer', 'library index write failed', String(error));
		// the change is still in this tab's stores: write it again a little later
		indexRetryMs = Math.min(Math.max(indexRetryMs * 2, 2000), 60_000);
		if (!indexRetry)
			indexRetry = setTimeout(() => {
				indexRetry = null;
				void persistIndex();
			}, indexRetryMs);
		return false;
	}
}

/**
 * Write the index (merged with the disk, see `indexBase`). Never rejects: resolves to
 * whether the write landed, so a caller about to delete bytes can depend on it.
 * @returns {Promise<boolean>}
 */
function persistIndex() {
	const run = indexQueue.then(writeIndexNow, writeIndexNow);
	indexQueue = run;
	return run;
}

/** dataloss-index: did the last Library index write fail (or the boot read)? A caller that
 * would delete old bytes because the index names their replacement checks this first. */
export function libraryIndexAtRisk() {
	return indexWriteFailed || indexLoadFailed;
}

/** dataloss-index: re-read the index another tab wrote (merge, nothing written). */
export async function refreshLibraryIndex() {
	if (typeof indexedDB === 'undefined' || !loaded) return;
	await (indexQueue = indexQueue.then(async () => {
		try {
			const seen = localIndex();
			const disk = readableIndex(await idbGet(INDEX_KEY));
			if (indexBase?.stamp && disk.stamp === indexBase.stamp) return;
			adoptIndex(seen, mergeLibraryIndex(indexBase, seen, disk));
			// rows changed locally since `seen` still differ from this base: the next write keeps them
			indexBase = disk;
		} catch {}
	}));
}

/** TEST SEAM (unit): forget what this module knows about the stored index. */
export function resetLibraryIndexForTest() {
	loaded = false;
	loading = null;
	indexBase = null;
	indexLoadFailed = false;
	indexWriteFailed = false;
	indexQueue = Promise.resolve();
	indexChannel?.close();
	indexChannel = null;
	if (indexRetry) clearTimeout(indexRetry);
	indexRetry = null;
	indexRetryMs = 0;
}

// ---- folders ----

/** Folder names can't carry `* \ /` (106) @param {string} name */
export function isValidName(name) {
	return !!name?.trim() && !/[*\\/]/.test(name);
}

/**
 * @param {string} name @param {string | null=} parentId
 * @param {{id?: string, share?: string, owner?: any, project?: string}} [meta] R22-R1: a SHARED folder's
 *   id is network identity — every peer adopting the row must create the folder under
 *   the SAME uuid so each `folderId` reference resolves everywhere with no remapping.
 *   (That is the one place this differs from a .tp import, which remaps ids precisely
 *   because a file must not collide with the library it lands in.) Passing an id that
 *   is already here is a no-op returning the folder that holds it.
 */
export function createFolder(name, parentId = null, meta = {}) {
	if (!isValidName(name)) return null;
	const given = String(meta.id ?? '').trim();
	if (given) {
		const held = get(explorerFolders).find((f) => f.id === given);
		if (held) return held;
	}
	/** @type {any} */
	const folder = { id: given || crypto.randomUUID(), name: name.trim(), parentId };
	if (meta.share) folder.share = meta.share;
	if (meta.owner) folder.owner = meta.owner;
	// session projects P1: a project root's stamp (sessionProjectCore.validProjectId shape)
	if (typeof meta.project === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(meta.project)) folder.project = meta.project;
	explorerFolders.update((list) => [...list, folder]);
	persistIndex();
	return folder;
}

/** @param {string} id @param {string} name */
export function renameFolder(id, name) {
	if (!isValidName(name)) return false;
	explorerFolders.update((list) => list.map((f) => (f.id === id ? { ...f, name: name.trim() } : f)));
	persistIndex();
	return true;
}

/** Every folder id inside a subtree, root included @param {string} id */
export function folderSubtree(id) {
	const list = get(explorerFolders);
	const out = [id];
	for (let i = 0; i < out.length; i++)
		for (const f of list) if (f.parentId === out[i]) out.push(f.id);
	return out;
}

/** What a cascade delete would remove (for the confirm, 106) @param {string} id */
export function folderCounts(id) {
	const subtree = folderSubtree(id);
	const items = get(explorerItems).filter((item) => subtree.includes(item.folderId ?? ''));
	return { folders: subtree.length, items: items.length };
}

/** Cascade delete (106): the folder, its subfolders AND their items @param {string} id */
export async function deleteFolder(id) {
	const subtree = folderSubtree(id);
	// 21-G7: a hidden version lives in the same folder as the scene it belongs to, so a
	// cascade delete has to take it too — otherwise the bytes outlive every way of
	// reaching them
	const doomed = [...get(explorerItems), ...get(hiddenItems)].filter((item) =>
		subtree.includes(item.folderId ?? '')
	);
	explorerFolders.update((list) => list.filter((f) => !subtree.includes(f.id)));
	explorerItems.update((list) => list.filter((item) => !subtree.includes(item.folderId ?? '')));
	hiddenItems.update((list) => list.filter((item) => !subtree.includes(item.folderId ?? '')));
	activeFolder.update((current) => (current && subtree.includes(current) ? null : current));
	for (const item of doomed) await idbDelete(BLOB_KEY + item.id);
	await persistIndex();
}

/**
 * R22 round 36 — REMOVE FOLDER RECORDS AND NOTHING ELSE.
 *
 * `deleteFolder` above is the DESTROYER: it takes the folders, the items inside them and
 * their blobs. That is exactly wrong for a delete that goes to the bin, where the whole
 * point is that the files still exist (hidden, bytes intact, `folderId` untouched) so
 * Restore can put them back where they were. So the bin needs the other half on its own:
 * the PLACES go, the things do not.
 *
 * It is also what a peer runs when it applies somebody else's folder deletion — a peer
 * must never destroy bytes on the strength of a message (the recycle-bin rule), and the
 * hidden items inside keep pointing at these ids so the tree can be rebuilt from the log.
 * @param {string[]} ids @returns {number} how many records went
 */
export function removeFolderRecords(ids) {
	const doomed = new Set(ids ?? []);
	if (!doomed.size) return 0;
	explorerFolders.update((list) => list.filter((f) => !doomed.has(f.id)));
	// standing in a folder that no longer exists shows an empty grid with a breadcrumb
	// naming nothing — the same reset `deleteFolder` performs, for the same reason
	activeFolder.update((current) => (current && doomed.has(current) ? null : current));
	persistIndex();
	return doomed.size;
}

/**
 * R22 round 36 — the DISPLAY PATH of a folder: its own name and every ancestor's, root
 * first. Recorded on a deleted row because a name that can no longer be resolved (the
 * folder purged from the library AND evicted from the log) cannot be re-derived — the
 * thumbnail's own argument, one field over.
 *
 * BOUNDED like every other parent walk here: a corrupted index must not hang the caller.
 * @param {string | null | undefined} folderId @returns {string[]} `[]` for the root or an
 *   id nothing here knows
 */
export function folderPath(folderId) {
	const byId = new Map(get(explorerFolders).map((f) => [f.id, f]));
	/** @type {string[]} */
	const out = [];
	let at = folderId ?? null;
	for (let i = 0; at && i < 64; i++) {
		const folder = byId.get(at);
		if (!folder) break;
		out.push(folder.name);
		at = folder.parentId ?? null;
	}
	return out.reverse();
}

/** Re-parent a folder by drag (106); refuses cycles @param {string} id @param {string | null} parentId */
export function moveFolder(id, parentId) {
	if (id === parentId) return false;
	if (parentId && folderSubtree(id).includes(parentId)) return false; // no cycles
	explorerFolders.update((list) =>
		list.map((f) => (f.id === id ? { ...f, parentId } : f))
	);
	persistIndex();
	return true;
}

/**
 * 21-G8: wipe the whole user library — every item's blob, every folder, the index.
 * The destructive half of "Open project" (fork 12: open REPLACES); the caller owns
 * the warning dialog. Prefabs and packs live in their own stores and are untouched.
 */
export async function clearLibrary() {
	// 21-G7 (union): the hidden shelf is part of the library — old scene versions
	// belong to the project being replaced, so their bytes go too
	const doomed = [...get(explorerItems), ...get(hiddenItems)];
	explorerItems.set([]);
	hiddenItems.set([]);
	explorerFolders.set([]);
	activeFolder.set(null);
	for (const item of doomed) await idbDelete(BLOB_KEY + item.id);
	await persistIndex();
}

/** ids of the library an Open project has taken off the stores; null when none is detached.
 * A record minted FOR one of these ids meanwhile (a peer's bytes landing) would overwrite that record's bytes.
 * @type {Set<string> | null} */
let detachedIds = null;

/**
 * Open project, failure-safe: take the whole library OFF the stores without deleting any
 * bytes, so a restore that throws can put it back. `commit` deletes the old bytes once the
 * new project is in; `rollback` drops whatever the failed restore added and returns the
 * old library exactly as it was. Same scope as `clearLibrary` (prefabs and packs untouched).
 * @returns {Promise<{commit: () => Promise<void>, rollback: () => Promise<void>}>}
 */
export async function detachLibrary() {
	if (detachedIds) throw new Error('an Open project is already running');
	const saved = {
		items: get(explorerItems),
		hidden: get(hiddenItems),
		folders: get(explorerFolders),
		active: get(activeFolder)
	};
	const oldIds = new Set([...saved.items, ...saved.hidden].map((r) => String(r.id)));
	// kept on disk until commit or rollback: a tab that closes mid-restore gets it back at the next load
	await idbPut(DETACHED_KEY, { folders: saved.folders, items: saved.items, hidden: saved.hidden });
	detachedIds = oldIds;
	explorerItems.set([]);
	hiddenItems.set([]);
	explorerFolders.set([]);
	activeFolder.set(null);
	await persistIndex();
	let done = false;
	return {
		async commit() {
			if (done) return;
			done = true;
			detachedIds = null;
			const kept = new Set([...get(explorerItems), ...get(hiddenItems)].map((r) => String(r.id)));
			for (const id of oldIds) if (!kept.has(id)) await idbDelete(BLOB_KEY + id);
			await idbDelete(DETACHED_KEY);
		},
		async rollback() {
			if (done) return;
			done = true;
			const added = [...get(explorerItems), ...get(hiddenItems)].filter((r) => !oldIds.has(String(r.id)));
			explorerItems.set(saved.items);
			hiddenItems.set(saved.hidden);
			explorerFolders.set(saved.folders);
			activeFolder.set(saved.active);
			await persistIndex();
			detachedIds = null;
			for (const item of added) await idbDelete(BLOB_KEY + item.id);
			await idbDelete(DETACHED_KEY);
		}
	};
}

/**
 * R22-R1: patch fields on a library record. The ONE write path for the share flags,
 * so `sharedLibrary.js` never reaches into the store shape itself — and undefined in
 * the patch DELETES the key, which is what keeps 'absent = local' expressible (a
 * record carrying `share: undefined` is not the same document as one carrying nothing,
 * and only the second one serializes byte-identically to a pre-R1 index).
 * @param {string} id @param {Record<string, any>} patch
 * @param {'item'|'folder'} [which]
 * @returns {boolean} did anything change
 */
export function patchRecord(id, patch, which = 'item') {
	const store = which === 'folder' ? explorerFolders : explorerItems;
	let changed = false;
	store.update((list) =>
		/** @type {any} */ (list).map((/** @type {any} */ row) => {
			if (row.id !== id) return row;
			const next = { ...row };
			// a sharing decision about an item ends any deletion for everyone it carried, unless the patch sets it
			const entries = Object.entries(patch);
			if (which !== 'folder' && 'share' in patch && !('deletedForAll' in patch)) entries.push(['deletedForAll', undefined]);
			for (const [k, v] of entries) {
				if (v === undefined) {
					if (k in next) {
						delete next[k];
						changed = true;
					}
				} else if (next[k] !== v) {
					next[k] = v;
					changed = true;
				}
			}
			return changed ? next : row;
		})
	);
	if (changed) persistIndex();
	return changed;
}

/** @param {string} itemId @param {string | null} folderId */
export function moveItem(itemId, folderId) {
	explorerItems.update((list) =>
		list.map((item) => (item.id === itemId ? { ...item, folderId } : item))
	);
	persistIndex();
}

// ---- items ----

/** @param {ArrayBuffer} buffer */
async function sha256(buffer) {
	const digest = await crypto.subtle.digest('SHA-256', buffer);
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The content hash of some bytes, exported because AN ITEM'S IDENTITY IS ITS HASH — a
 * caller that wants to know "do I already hold this?" BEFORE writing anything has to be
 * able to ask the same question this module answers internally. Every import path does.
 * @param {ArrayBuffer} buffer @returns {Promise<string>}
 */
export function hashBytes(buffer) {
	return sha256(buffer);
}

/** offscreen render shared by every 3D kind (prefabs pattern) @param {any} object */
function renderObjectThumbnail(object) {
	try {
		const scene = new THREE.Scene();
		scene.add(new THREE.HemisphereLight(0xffffff, 0x444466, 2.4));
		scene.add(object);
		const box = new THREE.Box3().setFromObject(object);
		if (!isFinite(box.min.x)) return null;
		const size = Math.max(box.getSize(new THREE.Vector3()).length(), 0.001);
		const center = box.getCenter(new THREE.Vector3());
		const camera = new THREE.PerspectiveCamera(40, 1, size / 100, size * 10);
		camera.position.copy(center).add(new THREE.Vector3(size * 0.7, size * 0.55, size * 0.9));
		camera.lookAt(center);
		// 101 F3: the shared off-screen renderer (one WebGL context for every thumbnail)
		return renderOffscreen(128, 128, (renderer) => {
			renderer.render(scene, camera);
			return renderer.domElement.toDataURL('image/webp', 0.72);
		}, { release: scene });
	} catch (error) {
		console.log('explorer thumbnail failed', error);
		return null;
	}
}

/** @param {Blob} blob */
function imageThumbnail(blob) {
	return new Promise((resolve) => {
		const img = new Image();
		const url = URL.createObjectURL(blob);
		img.onload = () => {
			const scale = Math.min(1, 128 / Math.max(img.width, img.height));
			const canvas = document.createElement('canvas');
			canvas.width = Math.max(1, Math.round(img.width * scale));
			canvas.height = Math.max(1, Math.round(img.height * scale));
			canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
			URL.revokeObjectURL(url);
			resolve(canvas.toDataURL('image/webp', 0.75));
		};
		img.onerror = () => {
			URL.revokeObjectURL(url);
			resolve(null);
		};
		img.src = url;
	});
}

/** Parse a 3D file into a THREE object (thumbnail + N4 preview) @param {ArrayBuffer} buffer @param {string} ext */
export async function parseObjectFile(buffer, ext) {
	if (ext === 'obj') return new OBJLoader().parse(new TextDecoder().decode(buffer));
	if (ext === 'stl') {
		if (!checkStl(buffer, 'library', 'model')) throw refusal('model');
		const geometry = new STLLoader().parse(buffer);
		return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x8899aa }));
	}
	if (ext === 'fbx') {
		if (!checkFbx(buffer, 'library', 'model')) throw refusal('model');
		// 102-boot-diet-2: the FBX parser (~13 KB gz) loads with the first .fbx, not with every page
		const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
		return new FBXLoader(embeddedOnlyManager('library', 'model')).parse(buffer, '');
	}
	// glb/gltf
	if (!checkGltf(buffer, 'library', 'model', { uris: false })) throw new Error('model refused by the load check');
	const gltf = await new Promise((resolve, reject) =>
		new GLTFLoader(embeddedOnlyManager('library', 'model')).parse(buffer, '', resolve, reject)
	);
	// R22 ROUND 15: CARRY THE CLIPS. GLTFLoader hands back `{scene, animations}` as two
	// separate fields, so returning the scene alone silently dropped every animation in
	// the file — and this is the ONE parse path the Explorer, its thumbnails and the
	// preview all go through, so an animated GLB has been arriving here inert. Hanging
	// them on the object is three's own convention (its examples do exactly this) and it
	// is what FBXLoader already does unprompted, which is why FBX was the only format
	// where animation data survived the trip.
	gltf.scene.animations = gltf.animations ?? [];
	return gltf.scene;
}

/** @param {Blob} blob @param {string} name @param {string} kind */
async function thumbnailFor(blob, name, kind) {
	return (await itemFacts(blob, name, kind)).thumbnail;
}

/**
 * The picture AND (39 P4) the size of a new library item, from ONE parse: a model's bounds in
 * its root frame + its triangles ride the record as `dims`, so the drag-to-place ghost knows the
 * size before the file is ever decoded again.
 * @param {Blob} blob @param {string} name @param {string} kind
 * @returns {Promise<{thumbnail: string | null, dims: any}>}
 */
async function itemFacts(blob, name, kind) {
	try {
		if (kind === 'image') return { thumbnail: await imageThumbnail(blob), dims: null };
		// 81 X2: an SVG's picture is drawn through an <img> of its sanitised text (svg/svgItem.js)
		if (kind === 'svg') {
			const { svgThumbnail } = await import('./svg/svgItem.js');
			return { thumbnail: await svgThumbnail(await blob.arrayBuffer()), dims: null };
		}
		// 57 M1: a clip draws its own skeleton (lazy; a 2D canvas, no WebGL context per card)
		if (kind === 'anim') {
			const { clipThumbnail } = await import('./tpanim/thumb.js');
			return { thumbnail: clipThumbnail(await blob.arrayBuffer()), dims: null };
		}
		if (kind === 'object') {
			const ext = name.split('.').pop()?.toLowerCase() ?? '';
			const object = await parseObjectFile(await blob.arrayBuffer(), ext);
			const measured = measureDims(object, { bytes: blob.size, animated: !!object.animations?.length });
			const dims = measured ? { size: measured.size, box: measured.box, tris: measured.tris, bytes: measured.bytes, ...(measured.animated ? { animated: true } : {}) } : null;
			return { thumbnail: renderObjectThumbnail(object), dims };
		}
	} catch (error) {
		console.log('thumbnail skipped for ' + name, error);
	}
	return { thumbnail: null, dims: null }; // audio/text get icon cards
}

/**
 * THE DUPLICATE-IMPORT SEAM (loose-scenes fix, bug 2a). An item's identity IS its
 * content hash, so re-importing bytes the library already holds can only ever mean one
 * of three things — reuse what is there, say nothing, or make a genuinely new file —
 * and which one is a USER SETTING plus, in the Ask case, a modal.
 *
 * It is a registration seam and not an import, for the ordinary reason: the decision
 * needs the setting store, a modal component and (for a scene copy) fflate, while this
 * module is the LEAF every one of those sits above. importDuplicates.js registers
 * itself; with nothing registered the behaviour is `reuse`, which is what every
 * programmatic caller wants anyway.
 * @type {((dupes: any[], context: any) => Promise<{copies: {name: string, buffer: ArrayBuffer}[]}>) | null}
 */
let duplicateResolver = null;
/** @param {(dupes: any[], context: any) => Promise<any>} fn */
export function registerDuplicateResolver(fn) {
	duplicateResolver = fn;
}

/**
 * SESSION PROJECTS P1: where a new file with no folder lands while a session works in a project (the project's
 * root folder), so guest drops, pastes, AI imports and saved scenes go into the project and never the Library
 * root. A registration seam for the same reason as the duplicate resolver: sessionProject.js sits above this
 * leaf. Nothing registered, or no project active = null = the Library root as always.
 * @type {(() => string | null) | null}
 */
let landingFolderFn = null;
/** @param {(() => string | null) | null} fn */
export function registerLandingFolder(fn) {
	landingFolderFn = fn;
}
/** @returns {string | null} the working session project's root folder id, or null */
export function sessionLandingFolder() {
	return landingFolder();
}
/** @returns {string | null} */
function landingFolder() {
	try {
		const id = landingFolderFn?.() ?? null;
		return id && get(explorerFolders).some((f) => f.id === id) ? id : null;
	} catch {
		return null;
	}
}

/**
 * Import dropped/picked files into a folder.
 *
 * DEDUPE (loose-scenes fix): this used to write an item unconditionally, so dropping
 * the same file twice minted TWO items sharing one hash — and `itemByHash` answers with
 * the first, which is the invariant travel-by-hash, the .tp export and every assetShare
 * pull stand on. It now asks the same question `addItemFromBytes` always asked, and
 * routes the answer through `duplicateResolver` so the user can SEE it.
 *
 * The return contract is "the item each input file resolved to", existing items
 * included — a picker handing us a texture the library already holds wants that item,
 * not an empty array (ShaderTexturePicker / HudImagePicker both index `created[0]`).
 * @param {FileList | File[]} files @param {string | null} folderId
 * @param {{duplicates?: 'ask' | 'reuse'}} [opts] `reuse` = silently answer with the
 *   item already held (programmatic callers: the pickers, a generated mesh); `ask` =
 *   consult the setting and, when it says so, the user
 */
export async function importFiles(files, folderId = null, opts = {}) {
	if (folderId == null) folderId = landingFolder();
	/** @type {any[]} */
	const created = [];
	/** @type {any[]} */
	const dupes = [];
	let fresh = 0;
	const queue = [...files];
	for (let qi = 0; qi < queue.length; qi++) {
		const picked = queue[qi];
		// 46-media H1: a HEIC/HEIF photo enters as the JPEG it decodes to (heic.js) — the item, its
		// hash, its thumbnail and every byte a peer pulls are the JPEG's; the decoder loads only here
		const file = await heicToJpegFile(picked, { onError: showToast });
		if (!file) continue;
		// 57 M1: an animation file enters as the .tpanim clip(s) it converts to
		const clips = await convertForImport(file);
		if (clips === false) continue;
		if (clips) {
			queue.push(...clips);
			continue;
		}
		const kind = kindOf(file.name);
		if (!kind) {
			showToast('Unsupported: ' + file.name + ' (images incl. HEIC photos, SVG drawings, audio, text/config, 3D objects, animation clips, Gaussian splats)');
			continue;
		}
		if (file.size > maxItemBytes(kind)) {
			showToast(file.name + ' is over the ' + Math.round(maxItemBytes(kind) / 1048576) + ' MB Explorer limit');
			continue;
		}
		let buffer = await file.arrayBuffer();
		if (kind === 'svg') {
			// 81 X2: an SVG is UNTRUSTED. What is stored, hashed and later sent is the sanitiser's output
			// (an allow-list: svg/svgSanitize.js), never the file as it came
			const { cleanSvgFile } = await import('./svg/svgItem.js');
			const clean = cleanSvgFile(buffer);
			if (!clean.ok) {
				showToast(clean.reason);
				continue;
			}
			if (clean.left) showToast('Left out of ' + file.name + ': ' + clean.left);
			buffer = clean.buffer;
		}
		const hash = await sha256(buffer);
		const visible = get(explorerItems).find((item) => item.hash === hash);
		if (visible) {
			dupes.push({ name: file.name, kind, hash, buffer, existing: visible });
			created.push(visible);
			continue;
		}
		// bytes on the HIDDEN shelf are an old scene version we folded away — bring the
		// record back rather than asking about a file the user cannot see (and rather than
		// minting a second item for one blob). Exactly what addItemFromBytes does, and the
		// fold sweep still gets the last word on whether it stays a card.
		const shelved = get(hiddenItems).find((item) => item.hash === hash);
		if (shelved) {
			setItemHidden(shelved.id, false);
			created.push(shelved);
			continue;
		}
		const item = await writeItem(buffer, file.name, folderId === 'prefabs' ? null : folderId, {
			kind,
			type: kind === 'svg' ? SVG_TYPE : file.type,
			imported: true
		});
		// the in-flight guard can hand back an item an earlier file in this same batch
		// already wrote (one file listed twice in a drop) — count what LANDED, not calls
		if (!created.some((c) => c.id === item.id)) fresh++;
		created.push(item);
	}
	if (fresh) {
		await persistIndex();
		showToast('Imported ' + fresh + ' item' + (fresh === 1 ? '' : 's'));
	}
	if (dupes.length && opts.duplicates === 'ask' && duplicateResolver) {
		const { copies } = (await duplicateResolver(dupes, { folderId })) ?? { copies: [] };
		for (const copy of copies ?? []) {
			const item = await writeItem(
				copy.buffer,
				copy.name,
				folderId === 'prefabs' ? null : folderId,
				{ imported: true }
			);
			created.push(item);
		}
		if (copies?.length) await persistIndex();
	}
	return created;
}

/** hash -> the write currently in flight for it @type {Map<string, Promise<any>>} */
const writing = new Map();

/**
 * The one place an item RECORD is minted. Extracted from the two import paths so the
 * dedupe, the `imported` stamp and the thumbnail rule cannot drift between them; the
 * caller owns `persistIndex` because a batch import should write the index once.
 * @param {ArrayBuffer} buffer @param {string} name @param {string | null} folderId
 * @param {{kind?: string, type?: string, imported?: boolean, hash?: string, thumbnail?: string | null, sharedBy?: any}} [meta]
 */
async function writeItem(buffer, name, folderId, meta = {}) {
	const hash = meta.hash ?? (await sha256(buffer));
	// THE RACE, and why a plain itemByHash check upstream is not enough: writing an
	// item awaits a thumbnail (an image decode, a GLB parse — up to the 4s cap below),
	// and the store is not updated until that resolves. Two drops of one file inside
	// that window BOTH looked fresh and BOTH wrote, leaving two items sharing one hash
	// — measured on a 1x1 PNG dropped three times 500ms apart. `itemByHash` answers with
	// whichever came first, so travel-by-hash, the .tp export and every assetShare pull
	// would have been resolving against an arbitrary one of them.
	//
	// An in-flight PROMISE per hash (not a bare flag) is what makes the second caller
	// correct rather than merely blocked: it awaits the first write and receives the
	// SAME item, which is exactly the answer the dedupe path gives.
	const pending = writing.get(hash);
	if (pending) return pending;
	const job = writeItemNow(buffer, name, folderId, { ...meta, hash });
	writing.set(hash, job);
	try {
		return await job;
	} finally {
		writing.delete(hash);
	}
}

/** @param {ArrayBuffer} buffer @param {string} name @param {string | null} folderId
 *  @param {{kind?: string, type?: string, imported?: boolean, hash?: string, thumbnail?: string | null,
 *    id?: string, share?: string, owner?: any, sharedBy?: any, heldBytes?: string, asBytes?: boolean}} meta
 *  `thumbnail` (24-C1): a copy carries its source's, so a duplicate costs no decode.
 *  `id` (24-C2): the record is minted under a GIVEN uuid — a shared row's id is network
 *  identity, so a peer materialising the row must hold it under the same one (the
 *  `createFolder(name, parent, {id})` rule). `share`/`owner` stamp the adoption marks at
 *  write, so the record never spends a sweep looking like a local file nobody decided about. */
async function writeItemNow(buffer, name, folderId, meta) {
	let kind = meta.kind ?? kindOf(name) ?? 'text';
	let type = meta.type;
	if (claimsSvg(name, kind, type)) {
		// 81 X2: only the sanitiser's own bytes are an SVG here (see svgKindOf); anything else is text
		const wasSvg = kind === 'svg';
		kind = await svgKindOf(buffer);
		type = kind === 'svg' ? SVG_TYPE : 'text/plain';
		if (wasSvg && kind !== 'svg') showToast(name + ' is not a cleaned SVG, so it is kept as a text file');
	}
	const blob = new Blob([buffer], type ? { type } : undefined);
	// the thumbnail is DECORATIVE — never let a wedged loader/renderer block
	// storing the bytes (a hung GLB parse used to silently swallow shared
	// assets on the receiving peer, R-3); the card falls back to an icon
	/** @type {{thumbnail: string | null, dims: any}} */
	const facts =
		// a carried thumbnail goes straight into an <img>: an embedded image or nothing
		meta.thumbnail !== undefined
			? { thumbnail: localThumb(meta.thumbnail), dims: null }
			: /** @type {any} */ (
					await Promise.race([
						itemFacts(blob, name, kind),
						new Promise((resolve) => setTimeout(() => resolve({ thumbnail: null, dims: null }), 4000))
					])
				);
	const thumbnail = facts.thumbnail;
	const item = {
		id: String(meta.id ?? '').trim() || crypto.randomUUID(),
		name,
		kind,
		folderId,
		size: buffer.byteLength,
		hash: /** @type {string} */ (meta.hash),
		thumbnail,
		createdAt: Date.now(),
		// loose-scenes fix (bug 1, second half): PROVENANCE. `hideOldVersions` folds
		// same-NAMED scene files together as versions of one scene, which is right for
		// the legacy duplicates that migration was written for and WRONG for two files a
		// user dragged in independently — one of them silently vanishes onto the hidden
		// shelf. A stamp is the only thing that can tell the two apart, and its ABSENCE
		// means "this app minted it", so every item written before today keeps folding.
		...(meta.imported ? { imported: true } : {}),
		...(meta.share ? { share: meta.share } : {}),
		...(meta.owner ? { owner: meta.owner } : {}),
		// where the bytes came from, when that was another participant (shareDownload.js); LOCAL, and
		// unlike `share`/`owner` nothing later clears it
		...(meta.sharedBy ? { sharedBy: meta.sharedBy } : {}),
		// LOCAL: these bytes were copied from a file of ours nobody shared (sharedLibrary.materialiseRow)
		...(meta.heldBytes ? { heldBytes: meta.heldBytes } : {}),
		// 39 P4: a model's size (LOCAL — never published in the shared index, which carries
		// hash/name/kind/folderId only)
		...(facts.dims ? { dims: facts.dims } : {})
	};
	// kept as an ArrayBuffer (storedBytes), which Safari Private Browsing stores and a Blob it refuses. Every library
	// write lands here (a drop, an import, a peer pull, a copy, a moment); the caller already holds the buffer, so this
	// costs no extra read (`asBytes` is still accepted and means the same)
	await idbPut(BLOB_KEY + item.id, storedBytes(buffer, blob.type, name));
	explorerItems.update((list) => [...list, item]);
	return item;
}

/**
 * Add raw bytes programmatically (97 shared sounds land here). Dedupes by
 * content hash — SILENTLY, which is right here: every caller of this one is the app
 * writing its own bytes (a save, a pack, a peer's push), where "we already hold these"
 * is the answer rather than a question. The paths where a PERSON is importing go
 * through `importFiles` / the duplicate resolver instead.
 * @param {ArrayBuffer} buffer @param {string} name
 * @param {string | null} folderId
 * @param {{imported?: boolean, allowDuplicate?: boolean, id?: string, share?: string, owner?: any, sharedBy?: any, thumbnail?: string | null, kind?: string, type?: string, asBytes?: boolean}} [opts]
 *   loose-scenes fix: stamp provenance — see `writeItem`. Absent means "this app minted
 *   it", so nothing already stored changes. `allowDuplicate` (24-C1): skip the hash dedupe
 *   and mint a SECOND record for bytes we already hold — a copy is a record, its bytes are
 *   content. `id` (24-C2): write the record under THIS uuid — a shared row's identity — and
 *   skip the dedupe for the same reason; a record already held under that id is returned
 *   as-is (idempotent, the `createFolder` rule). `share`/`owner` ride onto the record.
 *   `thumbnail` (24-C3): a scene copy carries its source card's picture rather than
 *   decoding one (a .tpscene decodes to none anyway); undefined = derive as before.
 *   `kind` (36-share): the record's kind when the NAME cannot say it — a recorded `.webm` is a
 *   `video`, while `kindOf` maps that extension to audio (the mic recorder writes webm too).
 */
export async function addItemFromBytes(buffer, name, folderId = null, opts = {}) {
	const wantId = String(opts.id ?? '').trim();
	// a write FOR a given id goes through the per-id lock: the shared library's sweep and
	// the bytes landing from a peer both want to mint the same record, and the second
	// caller must receive the first one's record rather than a twin under one id
	if (wantId) return mintOnce(wantId, () => addItemFromBytesNow(buffer, name, folderId, opts, wantId));
	return addItemFromBytesNow(buffer, name, folderId, opts, '');
}

/** @type {Map<string, Promise<any>>} record id -> the write minting it (24-C2) */
const mintingById = new Map();

/**
 * 24-C2: ONE WRITE PER RECORD ID. Two async callers can ask for the same id inside one
 * tick — `landBytes` writing a row's record as the bytes arrive, and the library sweep
 * copying the same row from a sibling record — and both would pass an `itemById` check
 * before either had written. The second waits for the first and gets its record, the same
 * shape as `writeItem`'s in-flight promise per hash.
 * @param {string} id @param {() => Promise<any>} fn
 */
async function mintOnce(id, fn) {
	const pending = mintingById.get(id);
	if (pending) return pending;
	const job = fn();
	mintingById.set(id, job);
	try {
		return await job;
	} finally {
		mintingById.delete(id);
	}
}

/** the body of addItemFromBytes, once any id lock is held
 * @param {ArrayBuffer} buffer @param {string} name @param {string | null} folderId
 * @param {{imported?: boolean, allowDuplicate?: boolean, id?: string, share?: string, owner?: any, sharedBy?: any, thumbnail?: string | null, kind?: string, type?: string, asBytes?: boolean}} opts
 * @param {string} wantId */
async function addItemFromBytesNow(buffer, name, folderId, opts, wantId) {
	// an Open project holds this id's bytes until it commits or rolls back: the write waits for a later sweep
	if (wantId && detachedIds?.has(wantId)) return null;
	if (wantId) {
		const held = itemById(wantId);
		if (held) return held;
	}
	const hash = await sha256(buffer);
	// session projects P1: a file with no folder lands in the working project. A same-hash record OUTSIDE it is
	// not reused (that would hand back a Library record, its name and place, for bytes a guest sent): a project
	// copy is minted instead, under the name it came with
	const landing = !wantId ? landingFolder() : null;
	if (landing && folderId == null) folderId = landing;
	const sub = landing ? new Set(folderSubtree(landing)) : null;
	// a write INTO the project (no folder, or a folder inside it) dedupes only against the project's own records
	const inLanding = sub && sub.has(folderId ?? '') ? sub : null;
	if (!opts.allowDuplicate && !wantId) {
		const existing = get(explorerItems).find((item) => item.hash === hash && (!inLanding || inLanding.has(item.folderId ?? '')));
		if (existing) return existing;
		// 21-G7: we may already hold these exact bytes on the hidden shelf — a restored
		// version being saved again, or a peer pushing back a hash we folded away. Bring
		// the record back rather than minting a second item for one blob; the caller's
		// publish then decides whether it stays visible (it is the pointer) or is folded
		// straight back by the hide sweep.
		const shelved = get(hiddenItems).find((item) => item.hash === hash && (!inLanding || inLanding.has(item.folderId ?? '')));
		if (shelved) {
			setItemHidden(shelved.id, false);
			return shelved;
		}
	}
	const copyIn = !!inLanding && !opts.allowDuplicate && !wantId && get(explorerItems).some((item) => item.hash === hash);
	const from = opts.sharedBy ? { sharedBy: opts.sharedBy } : {};
	const thumb = {
		...(opts.thumbnail !== undefined ? { thumbnail: opts.thumbnail } : {}),
		...(opts.kind ? { kind: opts.kind } : {}),
		...(opts.type ? { type: opts.type } : {}),
		...(opts.asBytes ? { asBytes: true } : {})
	};
	const item =
		opts.allowDuplicate || wantId || copyIn
			? await writeItemNow(buffer, name, folderId, {
					hash,
					imported: !!opts.imported,
					...thumb,
					...(wantId ? { id: wantId } : {}),
					...(opts.share ? { share: opts.share } : {}),
					...(opts.owner ? { owner: opts.owner } : {}),
					...from
				})
			: await writeItem(buffer, name, folderId, { hash, imported: !!opts.imported, ...thumb, ...from });
	await persistIndex();
	return item;
}

// ---- 24-C1: Duplicate / Copy / Paste — a record is a pointer, bytes are content ----
//
// The git model, and the folder precedent this library already keeps ("a folder's id is
// network identity"): a copy is a NEW RECORD holding the SAME hash. Locally that is a
// second id-addressed blob (nothing is shared between records, so deleting one leaves the
// other); on the wire (C2) it is a second row with the same content pointer, which a peer
// that already holds the hash materialises with no transfer. `share` is NOT copied — the
// copy is local until shared, unless it lands in a shared folder, where the inheritance
// sweep picks it up exactly as it would a dropped file.

/**
 * The Finder/Blender copy name: "Tower.glb" → "Tower copy.glb" → "Tower copy 2.glb",
 * extension preserved, an existing " copy N" suffix collapsed rather than stacked.
 * @param {string} name @param {Iterable<string>} siblings names already in the folder
 */
export function nextCopyName(name, siblings) {
	const m = /^(.*?)(\.[^./]+)?$/.exec(String(name || 'file'));
	const rawBase = m?.[1] ?? '';
	// a dot-file (".env") has no extension: the whole name is the stem
	const ext = rawBase ? (m?.[2] ?? '') : '';
	const stem = (rawBase || String(name || 'file')).replace(/ copy( \d+)?$/i, '') || 'file';
	const taken = new Set([...siblings].map((s) => String(s).toLowerCase()));
	for (let n = 1; n < 10000; n++) {
		const candidate = (n === 1 ? stem + ' copy' : stem + ' copy ' + n) + ext;
		if (!taken.has(candidate.toLowerCase())) return candidate;
	}
	return stem + ' copy ' + Date.now() + ext;
}

/** the names in one folder (visible items), for collision checks @param {string | null} folderId */
function namesIn(folderId) {
	return get(explorerItems)
		.filter((item) => (item.folderId ?? null) === (folderId ?? null))
		.map((item) => item.name);
}

/**
 * A second record for an item's bytes — a local blob read, no hashing (the hash is
 * known), the thumbnail carried over, `share` NOT copied. Into the same folder it takes
 * the copy name; into another folder it keeps its name unless that collides.
 * @param {string} id @param {{folderId?: string | null, name?: string, id?: string, share?: string, owner?: any, heldBytes?: string}} [opts]
 *   `folderId` undefined = the source's folder. `id`/`share`/`owner` (24-C2): the copy is
 *   being made FOR a shared row a peer published — it takes the row's id (network identity)
 *   and its adoption marks, and a record already held under that id is returned as-is.
 * @returns {Promise<any | null>} the new record
 */
export async function duplicateItem(id, opts = {}) {
	const wantId = String(opts.id ?? '').trim();
	// the same per-id lock as addItemFromBytes: a copy made FOR a shared row must not race
	// the bytes of that row landing from a peer into a second record under one id
	if (wantId) return mintOnce(wantId, () => duplicateItemNow(id, opts, wantId));
	return duplicateItemNow(id, opts, '');
}

/** the body of duplicateItem, once any id lock is held
 * @param {string} id @param {{folderId?: string | null, name?: string, id?: string, share?: string, owner?: any, heldBytes?: string}} opts
 * @param {string} wantId */
async function duplicateItemNow(id, opts, wantId) {
	if (wantId) {
		const held = itemById(wantId);
		if (held) return held;
	}
	const source = allItems().find((item) => item.id === id);
	if (!source) return null;
	const blob = await itemBlob(id);
	if (!blob) return null;
	const folderId = opts.folderId === undefined ? source.folderId ?? null : opts.folderId;
	const siblings = namesIn(folderId);
	const sameFolder = (folderId ?? null) === (source.folderId ?? null);
	const collides = siblings.some((n) => n.toLowerCase() === source.name.toLowerCase());
	const name = opts.name ?? (sameFolder || collides ? nextCopyName(source.name, siblings) : source.name);
	const item = await writeItemNow(await blob.arrayBuffer(), name, folderId, {
		hash: source.hash,
		kind: source.kind,
		type: blob.type || undefined,
		imported: !!source.imported,
		thumbnail: source.thumbnail ?? null,
		...(wantId ? { id: wantId } : {}),
		...(opts.share ? { share: opts.share } : {}),
		...(opts.owner ? { owner: opts.owner } : {}),
		...(opts.heldBytes ? { heldBytes: opts.heldBytes } : {}),
		// a copy of somebody else's file is still their bytes; with no stamp (bytes that landed before
		// stamps existed) it keeps an unnamed one: a row's claimed owner is never copied in as the sender
		...(/** @type {any} */ (source).sharedBy || source.share === 'peer'
			? { sharedBy: /** @type {any} */ (source).sharedBy ?? { id: '', name: '' } }
			: {})
	});
	await persistIndex();
	return item;
}

/**
 * A folder and everything under it as new records (a new folder id — network identity
 * is minted here, C2 makes its rows zero-transfer for held hashes). Same naming rule
 * against the sibling folders.
 * @param {string} id @param {string | null} [parentId] undefined = beside the source
 * @returns {Promise<any | null>} the new root folder
 */
export async function duplicateFolder(id, parentId) {
	const source = get(explorerFolders).find((f) => f.id === id);
	if (!source) return null;
	const into = parentId === undefined ? source.parentId ?? null : parentId;
	if (into && folderSubtree(id).includes(into)) return null; // never into itself
	const siblingNames = get(explorerFolders)
		.filter((f) => (f.parentId ?? null) === (into ?? null))
		.map((f) => f.name);
	const sameParent = (into ?? null) === (source.parentId ?? null);
	const collides = siblingNames.some((n) => n.toLowerCase() === source.name.toLowerCase());
	const name = sameParent || collides ? nextCopyName(source.name, siblingNames) : source.name;
	const copy = createFolder(name, into);
	if (!copy) return null;
	/** @param {string} fromId @param {string} toId */
	const walk = async (fromId, toId) => {
		for (const item of get(explorerItems).filter((i) => i.folderId === fromId))
			await duplicateItem(item.id, { folderId: toId, name: item.name });
		for (const sub of get(explorerFolders).filter((f) => f.parentId === fromId)) {
			const made = createFolder(sub.name, toId);
			if (made) await walk(sub.id, made.id);
		}
	};
	await walk(id, copy.id);
	await persistIndex();
	return copy;
}

/** Delete an item and its bytes. 21-G7: the id may name a HIDDEN version (Version
 * history ▸ Delete) — one filter over each list, so the caller never has to know which
 * shelf it was on. @param {string} id */
export async function deleteItem(id) {
	explorerItems.update((list) => list.filter((item) => item.id !== id));
	hiddenItems.update((list) => list.filter((item) => item.id !== id));
	await idbDelete(BLOB_KEY + id);
	await persistIndex();
}

/**
 * 21-G7: move one item between the visible library and the hidden shelf. The record is
 * carried across UNCHANGED and the blob is never touched (it is id-addressed), so
 * hiding is reversible and costs nothing.
 * @param {string} id @param {boolean} hidden @returns {boolean} did anything move
 */
export function setItemHidden(id, hidden = true) {
	const from = hidden ? explorerItems : hiddenItems;
	const to = hidden ? hiddenItems : explorerItems;
	const record = get(from).find((item) => item.id === id);
	if (!record) return false;
	// back on the visible shelf by any path (an import of the same bytes, a scene pointer, a restore): a deletion for
	// everyone it carried is over, so a later row cannot put it back as that deletion's restore
	/** @type {any} */
	let moved = record;
	if (!hidden && /** @type {any} */ (record).deletedForAll) {
		moved = { ...record };
		delete moved.deletedForAll;
	}
	from.update((list) => list.filter((item) => item.id !== id));
	to.update((list) => (list.some((item) => item.id === id) ? list : [...list, moved]));
	persistIndex();
	return true;
}

/** Every item on either shelf — the hash-addressed reads and the .tp export walk this.
 * @returns {any[]} */
export function allItems() {
	return [...get(explorerItems), ...get(hiddenItems)];
}

/**
 * ROADMAP 22 R5 — FILES FOLLOW THE SCENE. Rename every record on EITHER shelf that holds
 * one of `hashes` and is called `from`, to `to`. Both shelves, because a scene's old
 * versions sit hidden and keep the scene's file name; by hash AND name, because a loose
 * file that merely shares the name is a different scene. Idempotent (a record already
 * called `to` is skipped), so every peer may run it on every manifest change.
 * @param {Iterable<string>} hashes @param {string} from @param {string} to
 * @returns {number} how many records moved
 */
export function renameItemsWhere(hashes, from, to) {
	const line = new Set(hashes ?? []);
	const a = String(from ?? '');
	const b = String(to ?? '');
	if (!line.size || !a || !b || a === b) return 0;
	let n = 0;
	const swap = (/** @type {any[]} */ list) =>
		list.map((item) => {
			if (!line.has(item.hash) || item.name !== a) return item;
			n++;
			return { ...item, name: b };
		});
	const visible = swap(get(explorerItems));
	const hidden = swap(get(hiddenItems));
	if (!n) return 0;
	explorerItems.set(visible);
	hiddenItems.set(hidden);
	persistIndex();
	return n;
}

/** @param {string} id @param {string} name */
export function renameItem(id, name) {
	explorerItems.update((list) => list.map((item) => (item.id === id ? { ...item, name } : item)));
	persistIndex();
}

/** the item whose properties show in the Inspector (107) */
/** @type {import('svelte/store').Writable<string | null>} */
export const inspectedFile = writable(null);

/**
 * loose-scenes fix (bug 2a): "show me the one I already have". A REQUEST store rather
 * than a callback, because the asker is a modal at the App root and the answer —
 * switch folder, select the card, scroll it into view — belongs to the Explorer
 * component, which may not even be mounted. It writes an id; the Explorer consumes it
 * and clears it, and a request nobody consumes simply expires with the session.
 * @type {import('svelte/store').Writable<string | null>}
 */
export const revealItemId = writable(null);
/** 107: a FOLDER id reveals the folder too (its card selected in its parent) @param {string} id */
export function revealItem(id) {
	revealItemId.set(String(id ?? '') || null);
}

/** keyboard-nav: open an item the way its card does (the palette's Ctrl+Enter); the Explorer consumes and clears it.
 * @type {import('svelte/store').Writable<string | null>} */
export const openItemRequest = writable(null);
/** @param {string} id */
export function requestOpenItem(id) {
	openItemRequest.set(String(id ?? '') || null);
}

/**
 * 107 — EXPAND THE TREE DOWN TO A FOLDER (the assistant's show {reveal}, beside revealItem): a request the
 * Explorer consumes and clears, because the tree's expansion is the component's own (`explorerExpanded`) and the
 * Explorer may not be mounted yet. It opens every ancestor of `folderId` and the folder itself, then scrolls the
 * folder's tree row into view. null = the Library root (nothing to expand).
 * @type {import('svelte/store').Writable<string | null>}
 */
export const explorerExpandTo = writable(null);
/** @param {string | null} folderId */
export function expandExplorerTo(folderId) {
	explorerExpandTo.set(String(folderId ?? '') || null);
}

/** Save edited text back into an item — hash + size recompute (107)
 * @param {string} id @param {string} text */
export async function updateItemBytes(id, text) {
	const buffer = new TextEncoder().encode(text).buffer;
	const hash = await sha256(buffer);
	await idbPut(BLOB_KEY + id, storedBytes(buffer, 'text/plain', itemById(id)?.name));
	// 81 X2: typed text is not the sanitiser's output, so a record that was an SVG is one no longer
	const kindNow = itemById(id)?.kind === 'svg' ? { kind: await svgKindOf(buffer) } : {};
	explorerItems.update((list) =>
		list.map((item) => (item.id === id ? { ...item, hash, size: buffer.byteLength, ...kindNow } : item))
	);
	await persistIndex();
}

/** The stored file bytes @param {string} id @returns {Promise<Blob | null>} */
export function itemBlob(id) {
	return idbGet(BLOB_KEY + id).then(blobFromStored);
}

/**
 * Find an item by content hash (97 pull path). 21-G7: VISIBLE first, then the hidden
 * shelf — this one line is what keeps travel-by-hash, the .tp export and a peer's
 * assetShare pull working on an old scene version with no call-site edits anywhere.
 * @param {string} hash
 */
export function itemByHash(hash) {
	return (
		get(explorerItems).find((item) => item.hash === hash) ??
		get(hiddenItems).find((item) => item.hash === hash) ??
		null
	);
}

// ---- 24-C2: a record is a pointer, and the pointer has an identity ------------------
//
// Four reads and writes the shared library needs once a row is `{id, hash}` rather than a
// hash: find a record by its id on EITHER shelf, list every record holding one hash (the
// copies), re-key a record onto a row's id (a peer's own copy of the same bytes BINDS to the
// arriving row rather than sitting beside a duplicate), and replace a record's bytes in
// place (an edited copy is the same record with a new hash — one transfer, no second card).

/** A record by id, visible or hidden. @param {string} id @returns {any | null} */
export function itemById(id) {
	const want = String(id ?? '').trim();
	if (!want) return null;
	return (
		get(explorerItems).find((item) => item.id === want) ??
		get(hiddenItems).find((item) => item.id === want) ??
		null
	);
}

/** Every record holding these bytes, visible first then hidden. @param {string} hash @returns {any[]} */
export function itemsByHash(hash) {
	const want = String(hash ?? '').trim();
	if (!want) return [];
	return [...get(explorerItems), ...get(hiddenItems)].filter((item) => item.hash === want);
}

/**
 * Give a record a new id, blob included. The blob is copied under the new key BEFORE the
 * index changes and dropped under the old one after, so no read in between finds a record
 * whose bytes are missing. Refuses to collide with a record already held under `newId`.
 * @param {string} oldId @param {string} newId @returns {Promise<boolean>} did it move
 */
export async function rekeyItem(oldId, newId) {
	const from = String(oldId ?? '').trim();
	const to = String(newId ?? '').trim();
	if (!from || !to || from === to) return false;
	if (itemById(to) || !itemById(from)) return false;
	const blob = await idbGet(BLOB_KEY + from);
	if (blob) await idbPut(BLOB_KEY + to, blob);
	const swap = (/** @type {any[]} */ list) => list.map((item) => (item.id === from ? { ...item, id: to } : item));
	explorerItems.update(swap);
	hiddenItems.update(swap);
	// the old bytes go only once the index that names the new id is on disk
	if ((await persistIndex()) && blob) await idbDelete(BLOB_KEY + from);
	return true;
}

/**
 * Replace a record's bytes in place: new blob under the SAME id, hash and size recomputed,
 * the thumbnail re-derived (time-boxed like every write). `updateItemBytes` is the text
 * editor's special case of this; the shared library uses it when a row it holds points at a
 * hash it does not — the publisher edited the file, and the record follows.
 * @param {string} id @param {ArrayBuffer} buffer @param {{type?: string}} [opts]
 * @returns {Promise<any | null>} the updated record
 */
export async function replaceItemBytes(id, buffer, opts = {}) {
	const record = itemById(id);
	if (!record) return null;
	const hash = await sha256(buffer);
	// 81 X2: new bytes are held to the SVG rule like new records (a row a peer edited lands here)
	const svg = claimsSvg(record.name, record.kind, opts.type);
	const kind = svg ? await svgKindOf(buffer) : record.kind;
	const type = svg ? (kind === 'svg' ? SVG_TYPE : 'text/plain') : opts.type;
	const blob = new Blob([buffer], type ? { type } : undefined);
	const thumbnail = await Promise.race([
		thumbnailFor(blob, record.name, kind),
		new Promise((resolve) => setTimeout(() => resolve(svg ? null : (record.thumbnail ?? null)), 4000))
	]);
	await idbPut(BLOB_KEY + record.id, storedBytes(buffer, blob.type, record.name));
	const patch = (/** @type {any[]} */ list) =>
		list.map((item) => (item.id === record.id ? { ...item, hash, size: buffer.byteLength, thumbnail, kind } : item));
	explorerItems.update(patch);
	hiddenItems.update(patch);
	await persistIndex();
	return itemById(record.id);
}
