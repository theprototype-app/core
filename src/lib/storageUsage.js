// R22 round 13 P2 — WHAT IS USING THE DISK, AND WHAT CAN GO.
//
// The user's ask was "clicking on space consumed can open a modal with estimated size
// (what consumed how much space) as a list and allow to cleanup per items or entire
// store". The SHAPE of the answer is decided by one measured fact rather than by taste:
// the whole app has exactly ONE IndexedDB store (`theprototype` / `snapshots`, see
// idb.js) with out-of-line string keys, no cursor and no size introspection. So there is
// no "per store" breakdown to read out of the browser — a breakdown is `idbKeys()` plus
// PREFIX CLASSIFICATION, and a byte number costs one read per key.
//
// A LEAF, deliberately: idb, the stores it classifies against, and arithmetic. No
// protocol, no history kind, nothing replicated. Storage is a fact about THIS machine —
// two peers in one session hold different bytes and always will — so there is nothing
// here for the wire, and that is also why every reclaim below is local and silent.
//
// TWO RULES THIS MODULE DOES NOT BEND.
//
// 1. RECLAIM GOES THROUGH THE OWNING MODULE'S DELETER, NEVER A RAW `idbDelete`. Nearly
//    every key in the store is HALF of something: a library blob has an index row, a
//    hidden version has a manifest pointer, a session has a store the manager renders.
//    Deleting the record behind the app's back leaves the other half claiming a file
//    that is gone — the dead-pointer shape the project already forbids in `.tp` exports.
//    `explorer.deleteItem`, `sessions.deleteSession`, `autosave.clearSavedSession`,
//    `prefabs.removePrefab`, `environment.deleteEnvPreset`,
//    `materialPresets.deleteMaterialPreset`, `userModules
//    .removeUserModule`, `sharedLibrary.purgeDeletedItem`, `assetShare
//    .forgetSharedThumb`, `vrSleeve.clearSlot` are the deleters, and each one keeps its
//    own index consistent. An UNKNOWN key — a prefix no module in this build claims — is
//    the single case that may be deleted directly, and its row says so out loud.
//
// 2. NOT EVERYTHING IS REMOVABLE, AND THE MODAL SAYS WHY RATHER THAN HIDING IT. The
//    app's convention is the Users popover's disabled Watch button with the reason
//    beside it: a control that is absent teaches nothing, a control that is refused
//    teaches the rule. `explorer:index` and `project:manifest` are STRUCTURE — dropping
//    them loses the library or the project's whole version record while freeing almost
//    nothing — and a version hash still inside `keepableHashes(name)` is what the
//    project currently POINTS AT. All three render with a disabled tick and a sentence.
//
// THE ESTIMATE IS A WHOLE-ORIGIN QUOTA. `navigator.storage.estimate()` covers
// localStorage, the caches, the service worker and IndexedDB's own overhead, not the
// library alone — which is exactly the honesty the Explorer chip's comment already
// insists on, so `unaccounted` is reported as its own figure instead of being quietly
// folded into a category. It is deliberately UNCLAMPED: `used - accounted` can come out
// NEGATIVE (idb may store a JSON record more compactly than its own text length), and a
// negative number is the truth about a coarse measurement while a clamped zero is a
// claim. The identity `accounted + unaccounted === used` therefore always holds, which
// is what makes the sum checkable.

import { writable, get } from 'svelte/store';
import { idbKeys, idbGet, idbDelete } from './idb';
import { explorerItems, hiddenItems, deleteItem, storedValueBytes, loadExplorer, libraryIndexAtRisk } from './explorer';
import { sessions, loadSessions, deleteSession } from './sessions';
import { projectManifest, keepableHashes } from './projectManifest';
import { deletedLog, purgeDeletedItem } from './sharedLibrary';
import { prefabs, removePrefab } from './prefabs';
import { envPresets, deleteEnvPreset } from './environment';
import { deleteMaterialPreset } from './materialPresets'; // 37 R5
import { userModules, removeUserModule } from './userModules';
import { sharedThumbs, forgetSharedThumb } from './assetShare';
import { sleeveSlots, clearSlot } from './vr/vrSleeve';
import { clearSavedSession, clearEarlierCopy } from './autosave';
// 36 B14: the checkpoint timeline's rows are their own category (its index is structure)
import { checkpoints, deleteCheckpoint, KEY as KEY_CHECKPOINT, INDEX_KEY as KEY_CHECKPOINT_INDEX } from './checkpoints';
import { fmtBytes } from './transferLedger';
import { loadPackCacheIndex, packCacheIndex, deletePackCache, clearPackCache } from './packCache';
import { assetCacheIndex, deleteCached } from './assetCache'; // 60 Q6: the rest of the local asset cache
import { clearMeasuredDims } from './placementDims';
import { PACKS_BASE, packs } from './packs';
import { listImageVersions, forgetImageVersions, isImageVersionKey } from './image/imageVersions'; // 40-image

/**
 * ONE formatter, not a fifth. The app already had four byte formatters (Explorer's
 * `fmtSize`, SessionsManager's `fmtBytes`, userModules' private `humanSize`, and this
 * one) — adding another for a panel that is ABOUT bytes would have been the joke
 * writing itself. `transferLedger.fmtBytes` was the only one already exported, so it
 * gained the GB tier it was missing (a whole-origin quota reads in gigabytes; "10240 MB"
 * is a number nobody parses at a glance) and every reading here goes through it.
 */
export { fmtBytes };
// what a restore says about a draft kept as the earlier copy: it loads with this file, which the autosave already
// reaches on demand (autosave.js applyRestoreNow)
export { noteKeptShared } from './restoreKept';

/** Is the breakdown modal open? Lives HERE rather than in appStore so the three entry
 * points (the Explorer chip, its background menu and Settings) and the modal itself
 * share one store with no component owning it — the `openToolboxes` shape.
 * @type {import('svelte/store').Writable<boolean>} */
export const storageModalOpen = writable(false);

/** The last completed scan, so the modal can re-render without re-reading the store.
 * @type {import('svelte/store').Writable<StorageScan | null>} */
export const storageScan = writable(null);

/** @type {import('svelte/store').Writable<boolean>} a scan is in flight */
export const storageScanning = writable(false);

/**
 * @typedef {Object} StorageRow
 * @property {string} id           unique within a scan — the idb key, plus a suffix for
 *                                 the keys that hold many things (prefabs, modules)
 * @property {string} category     which category key this row belongs to
 * @property {string} label        the name a person recognises
 * @property {string} [sub]        a second line: what it is, or when it arrived
 * @property {number} bytes        estimated, and labelled as such in the UI
 * @property {boolean} removable
 * @property {string} [reason]     WHY it is refused — required when removable is false
 * @property {string} kind         which deleter reclaims it (see `reclaimRow`)
 * @property {any} [ref]           what that deleter needs: an id, a hash, a name, a key
 */

/**
 * @typedef {Object} StorageCategory
 * @property {string} key
 * @property {string} label
 * @property {string} note   one sentence: what lives here and what deleting it costs
 * @property {number} bytes
 * @property {StorageRow[]} rows
 */

/**
 * @typedef {Object} StorageScan
 * @property {number} at
 * @property {{used: number, quota: number} | null} estimate  null where the browser has
 *   no `storage.estimate()` — an absence, never a zero, which would be a claim
 * @property {StorageCategory[]} categories
 * @property {number} accounted       the sum of every category
 * @property {number | null} unaccounted  `used - accounted`, UNCLAMPED (may be negative)
 * @property {number} keys            how many idb keys were read
 */

/**
 * The category ORDER, as data. Declared here rather than derived from what a scan
 * happened to find, so an empty category still has a defined place the day it fills up,
 * and two scans of the same store list in the same order.
 */
export const CATEGORIES = [
	{
		key: 'library',
		label: 'Library files',
		note: 'The files in your Explorer library. Deleting one here is the same delete as in the Explorer.'
	},
	{
		key: 'versions',
		label: 'Old scene versions',
		note: 'Earlier versions of your scenes, kept so you can go back. The project keeps the RECORD either way. This is only the bytes on this machine.'
	},
	{
		key: 'bin',
		label: 'Deleted files',
		note: 'Files in the recycle bin. Their bytes are still here so a delete can be undone; reclaiming them leaves the record of what was deleted.'
	},
	{
		key: 'scenes',
		label: 'Saved scenes',
		note: 'Saved sessions holding one scene.'
	},
	{
		key: 'projects',
		label: 'Saved projects',
		note: 'Saved sessions that carry a whole library with them, which is why they are the largest entries here.'
	},
	{
		key: 'autosave',
		label: 'Autosave',
		note: 'The snapshot the app restores after a crash or a reload. It is rewritten as you work, so clearing it only loses the restore point.'
	},
	{
		key: 'checkpoints',
		label: 'Checkpoints',
		note: 'The checkpoint timeline (burger menu ▸ Checkpoints): copies of your scene kept on this device. Its size limit is in Settings ▸ Scene.'
	},
	{
		key: 'structure',
		label: 'Project structure',
		note: 'The library index and the project manifest. Tiny, and everything else here is addressed THROUGH them. So they cannot be removed.'
	},
	{
		key: 'prefabs',
		label: 'Prefabs',
		note: 'Objects you saved to reuse.'
	},
	{
		key: 'thumbs',
		label: 'Peer thumbnails',
		note: 'Pictures of files other people shared but you never downloaded. Purely a cache: they come back the next time you see those files.'
	},
	{
		// 39 P5: not in IndexedDB at all — the pack cache is CacheStorage (packCache.js)
		key: 'packcache',
		label: 'Pack downloads',
		note: 'Files of pack items this device downloaded. Clearing them keeps every item in its pack: it downloads again the next time it is placed or a scene needs it.'
	},
	{
		// 60 Q6: the rest of the local asset cache (OPFS) — Settings ▸ Storage has its limit and Clear
		key: 'assetcache',
		label: 'Cached downloads',
		note: 'Skies, converted textures and downloaded files kept on this device so they load again without the network. Clearing them only costs a download (or a conversion) the next time.'
	},
	{
		key: 'modules',
		label: 'Installed modules',
		note: 'Modules you installed from a .zip or a URL, with their packaged files.'
	},
	{
		key: 'presets',
		label: 'Environment presets',
		note: 'Lighting and sky presets you saved.'
	},
	{
		key: 'matpresets',
		label: 'Material presets',
		note: 'Material swatches you saved in the Inspector (the starter set is built in and stores nothing).'
	},
	{
		key: 'sleeve',
		label: 'VR sleeve slots',
		note: 'The objects on your VR forearm strip.'
	},
	{
		key: 'imageversions',
		label: 'Image versions',
		note: 'Earlier states of images you edited in the Image editor (the original is always kept). Removing an image\'s versions keeps the image as it is now.'
	},
	{
		key: 'chats',
		label: 'Saved chats',
		note: 'Chats with the AI and what people wrote in each scene, kept on this device. Removing one here is the same delete as in the chat History.'
	},
	{
		key: 'plans',
		label: 'Reference images',
		note: 'Floor plans and reference pictures you placed in your scenes. Removing one here takes it out of its scene.'
	},
	{
		key: 'recordings',
		label: 'Performance recordings',
		note: 'Recordings you saved in the Profiler.'
	},
	{
		key: 'other',
		label: 'Other',
		note: 'Keys no part of this build claims, left over from an older version, or from a module that is gone. These are the one thing here deleted directly, because there is nothing left to keep consistent with them.'
	}
];

const KEY_INDEX = 'explorer:index';
const KEY_THUMBS = 'explorer:thumbs';
const KEY_BLOB = 'explorer:blob:';
const KEY_SESSION = 'session:';
const KEY_MANIFEST = 'project:manifest';
const KEY_PREFABS = 'prefabs-v1';
const KEY_MODULES = 'user-modules-v1';
const KEY_PRESET = 'envpreset:';
const KEY_MATPRESET = 'matpreset:'; // 37 R5
const KEY_SLEEVE = 'vrsleeve-slots-v1';
const KEY_AUTOSAVE = 'latest';
const KEY_AUTOSAVE_EARLIER = 'latest-previous';
const KEY_PACKDIMS = 'pack:dims-v1'; // 39 P4

/** a row nobody may remove here, and why @param {string} label @param {string} reason @param {string} [category] */
const fixedRow = (label, reason, category = 'structure') => ({ category, label, removable: false, reason, kind: 'none' });

/**
 * Keys whose OWNER is another window (chats, reference images, opened projects, recordings): each names its rows and is
 * deleted through that owner. A key of a known prefix never reaches "Other", where a delete is direct. First match wins.
 * @type {{key?: string, prefix?: string, rows: (key: string, value: any) => any[]}[]}
 */
const OWNED = [
	{ key: 'aichat:index', rows: () => [fixedRow('List of AI chats', 'The chat History reads this list. Remove chats instead and it shrinks with them.')] },
	{ key: 'chatlog:index', rows: () => [fixedRow('List of scene chats', 'The chat History reads this list. Remove chats instead and it shrinks with them.')] },
	{ prefix: 'aichat:img:', rows: () => [fixedRow('Picture in an AI chat', 'It goes when the last chat that shows it is removed.', 'chats')] },
	{
		prefix: 'aichat:',
		rows: (key, v) => [{ category: 'chats', label: v?.title || 'AI chat', sub: 'AI chat' + (v?.updatedAt ? ' · ' + fmtWhen(v.updatedAt) : ''), removable: true, kind: 'aichat', ref: key.slice(7) }]
	},
	{
		prefix: 'chatlog:',
		rows: (key, v) => [{ category: 'chats', label: v?.title || key.slice(8), sub: 'scene chat · ' + (v?.lines?.length ?? 0) + (v?.lines?.length === 1 ? ' line' : ' lines'), removable: true, kind: 'chatlog', ref: key.slice(8) }]
	},
	{
		key: 'underlays:v1',
		rows: (key, v) =>
			(Array.isArray(v) ? v : [])
				.filter((u) => u?.id)
				.map((u) => ({ id: key + '#' + u.id, category: 'plans', label: u.name || 'Reference', sub: u.scene || '', bytes: valueBytes(u), removable: true, kind: 'underlay', ref: u.id }))
	},
	{
		key: 'explorer:mounts',
		rows: () => [fixedRow('Projects opened in the Explorer', 'This holds the projects you opened beside your library, with edits not saved back yet. Close one in the Explorer instead.')]
	},
	{ key: 'explorer:index-detached', rows: () => [fixedRow('Library of the project before', 'The files of a library that was set aside while another project opened. The app puts it back or clears it by itself.')] },
	{ key: 'session:synckeys', rows: () => [fixedRow('Keys of shared projects', 'People who copied your project get its updates through these keys.')] },
	{ prefix: 'session:sync:', rows: () => [fixedRow('Record of a copied project', 'It tells which files of a copied project came from whom. It goes with that copy.')] },
	{ key: 'prefab-folders-v1', rows: () => [fixedRow('Prefab folders', 'The folders your prefabs are sorted in.')] },
	{ prefix: 'prefab-revs-v1:', rows: () => [fixedRow('Earlier states of a prefab', 'They go when the prefab is removed.')] },
	{ key: 'perf:index', rows: () => [fixedRow('List of recordings', 'The Profiler reads this list. Remove recordings instead and it shrinks with them.')] },
	{
		prefix: 'perf:rec:',
		rows: (key, v) => [{ category: 'recordings', label: v?.meta?.name || 'Recording', sub: '', removable: true, kind: 'recording', ref: key.slice(9) }]
	},
	{ prefix: 'cc0:', rows: (key) => [{ category: 'packcache', label: 'List from a free asset site', sub: 'downloaded again when needed', removable: true, kind: 'raw', ref: key }] }
];

/** how long one idb read may take before the scan gives up on measuring it */
const READ_TIMEOUT_MS = 5000;
/** a sentinel the timeout resolves with — `undefined` is a legitimate stored value */
const UNMEASURED = Symbol('unmeasured');
/**
 * A BOUNDED read. This was written around a bug in `idb.js`: it settled its promise on
 * the request's own `onsuccess` / `onerror` and nothing else, so a transaction that
 * ABORTED without firing either left the promise pending FOREVER and an `await` on it
 * stalled its holder with no error anywhere. Worth stating precisely, because the symptom
 * was so unhelpful: a scan opened from the header chip stopped after three keys, the
 * panel kept showing the PREVIOUS reading, `unhandledrejection` never fired, and a scan
 * started a few seconds later over the same store completed normally.
 *
 * 27-H FIXED THAT AT THE SOURCE — `idb.js` rejects on `onabort` and bounds every
 * operation at 10s — and this stays anyway, for a reason that has not changed: a panel
 * whose whole job is to report a number must not wait ten seconds per key for a store
 * that is misbehaving. A read that does not come back inside THIS window is reported as
 * an UNMEASURED row rather than being waited on. It is the honest degradation: the row
 * still appears, still says what it is, and still offers to remove itself — only its size
 * is missing, and it says so. (The scan needs six of these now rather than one per file:
 * see the blob branch.)
 * @param {string} key @returns {Promise<{value: any, measured: boolean}>}
 */
async function safeGet(key) {
	/** @type {any} */
	let timer = null;
	try {
		const value = await Promise.race([
			idbGet(key),
			new Promise((resolve) => {
				timer = setTimeout(() => resolve(UNMEASURED), READ_TIMEOUT_MS);
			})
		]);
		return value === UNMEASURED ? { value: null, measured: false } : { value, measured: true };
	} catch {
		return { value: null, measured: false };
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Bytes of one stored value, measured the way it is STORED. A Blob is structure-cloned
 * whole, so `.size` is the truth; everything else is JSON, whose size has to be encoded
 * to be known. An ESTIMATE either way — idb's own per-record overhead is not observable
 * from in here, which is why every number in this module is labelled as estimated.
 * @param {any} value @returns {number}
 */
export function valueBytes(value) {
	if (value == null) return 0;
	try {
		if (typeof Blob !== 'undefined' && value instanceof Blob) return value.size;
		if (value instanceof ArrayBuffer) return value.byteLength;
		if (typeof value?.byteLength === 'number') return value.byteLength;
		if (typeof value === 'string') return new TextEncoder().encode(value).length;
		// library-bytes-safari: a file kept as bytes (a library file, a project's or a volume's rows) counts by its
		// byteLength wherever it sits; the plain JSON encode wrote it as `{}`
		return storedValueBytes(value);
	} catch {
		return 0;
	}
}

/**
 * A module record's bytes: its packaged files plus the record around them. `userModules`
 * has a private `describeFiles` doing the same sum for its cards — it is not exported,
 * and the four lines of arithmetic here are not worth widening that module's surface to
 * share. @param {any} record @returns {number}
 */
function moduleBytes(record) {
	let bytes = 0;
	try {
		const { files, ...rest } = record ?? {};
		for (const f of Object.values(files ?? {})) bytes += Number(/** @type {any} */ (f)?.byteLength ?? /** @type {any} */ (f)?.length) || 0;
		bytes += valueBytes(rest);
	} catch {}
	return bytes;
}

/** short, locale-correct, sortable-looking — the Explorer's own date shape @param {number} t */
function fmtWhen(t) {
	if (!t) return '';
	try {
		return new Date(t).toLocaleDateString(undefined, {
			year: '2-digit',
			month: 'short',
			day: 'numeric'
		});
	} catch {
		return '';
	}
}

/**
 * Every hash the project's version history currently wants to keep, across every scene.
 * A hidden item whose hash is in here is what "the latest of Arena" MEANS — refusing it
 * is the same rule `pruneSceneVersions` already honours, said out loud in the UI instead
 * of silently skipping the row. @returns {Set<string>}
 */
function keptHashes() {
	const out = new Set();
	try {
		const names = Object.keys(get(projectManifest).scenes ?? {});
		for (const name of names) for (const h of keepableHashes(name)) out.add(h);
	} catch {}
	return out;
}

/**
 * READ THE STORE AND CLASSIFY IT. One `idbGet` per key, except for `session:` keys:
 * `loadSessions()` already reads every payload in full and publishes `bytes` (through
 * its own `payloadBytes`) and `hasLibrary` on each meta, so re-reading them here would
 * both cost twice and duplicate the one measurement that knows a project session's
 * library rows are Blobs.
 * @returns {Promise<StorageScan>}
 */
export async function scanStorage() {
	storageScanning.set(true);
	try {
		/** @type {any} */
		let estimate = null;
		try {
			const est = await navigator?.storage?.estimate?.();
			if (est && typeof est.usage === 'number')
				estimate = { used: est.usage ?? 0, quota: est.quota ?? 0 };
		} catch {}

		// the session metas are the authority on `session:` keys — see the note above
		try {
			await loadSessions();
		} catch {}

		/** @type {any[]} */
		let keys = [];
		try {
			keys = await idbKeys();
		} catch {}

		// a file with no record is garbage only while the library list is whole: not when its last read or write
		// failed, and not while an Open project (in any tab) holds the library aside
		await loadExplorer();
		const listWhole = !libraryIndexAtRisk() && !keys.map(String).includes('explorer:index-detached');

		/** @type {Map<string, StorageRow[]>} */
		const buckets = new Map();
		for (const c of CATEGORIES) buckets.set(c.key, []);
		/** @param {StorageRow} row */
		const push = (row) => buckets.get(row.category)?.push(row);

		const visible = new Map(get(explorerItems).map((/** @type {any} */ i) => [i.id, i]));
		const hidden = new Map(get(hiddenItems).map((/** @type {any} */ i) => [i.id, i]));
		// 24-C2: a bin row names ONE record when it carries an id (a deleted copy is its own
		// row); an older row names whatever hidden record holds its bytes. The reclaim ref is
		// the row's LOG KEY, which is what `purgeDeletedItem` resolves.
		const binRows = deletedLog(get(projectManifest));
		/** @param {any} item @returns {string | null} the log key of the row naming this record */
		const binKeyOf = (item) => {
			const row =
				binRows.find((/** @type {any} */ r) => r.id && r.id === item.id) ??
				binRows.find((/** @type {any} */ r) => !r.id && r.hash === item.hash);
			return row ? String(row.id || row.hash) : null;
		};
		const kept = keptHashes();
		const sessionMetas = new Map(get(sessions).map((/** @type {any} */ m) => [m.id, m]));

		for (const raw of keys) {
			const key = String(raw);

			// ---- library files, hidden versions, the recycle bin -----------------------
			// One key SHAPE, four populations, and they are told apart by which SHELF the
			// record sits on rather than by anything in the key: the blob is id-addressed
			// and hiding is a move between two lists that never touches it (21-G7).
			if (key.startsWith(KEY_BLOB)) {
				const id = key.slice(KEY_BLOB.length);
				const item = visible.get(id) ?? hidden.get(id);
				// THE RECORD ALREADY KNOWS. `explorer.writeItem` mirrors `blob.size` onto the
				// item as it stores it, so reading the blob back to measure it buys nothing and
				// costs everything: the first version of this loop pulled EVERY file in the
				// library into memory on every scan — up to the 25 MB import cap per file — to
				// learn a number already sitting in the index. It is also what exposed the
				// unsettling-read trap above, since it made one read per file instead of six in
				// total. Only an ORPHAN, whose record is gone, has to be opened.
				let bytes = Number(item?.size) || 0;
				let measured = true;
				if (!item) {
					const got = await safeGet(key);
					bytes = valueBytes(got.value);
					measured = got.measured;
				}
				if (visible.has(id)) {
					push({
						id: key,
						category: 'library',
						label: item.name,
						sub: item.kind + (item.hash ? ' · ' + String(item.hash).slice(0, 8) : ''),
						bytes,
						removable: true,
						kind: 'item',
						ref: id
					});
				} else if (hidden.has(id)) {
					const binKey = binKeyOf(item);
					const inBin = binKey !== null;
					const isKept = kept.has(item.hash);
					push({
						id: key,
						category: inBin ? 'bin' : 'versions',
						label: item.name,
						sub: inBin
							? 'in the recycle bin'
							: 'version ' + String(item.hash ?? '').slice(0, 8),
						bytes,
						removable: !isKept,
						reason: isKept
							? 'The project points at this version. It is the current or a pinned one. Unpin it, or lower Settings ▸ Explorer ▸ versions kept, and it becomes removable.'
							: undefined,
						kind: inBin ? 'bin' : 'item',
						ref: inBin ? binKey : id
					});
				} else {
					// no record on either shelf: real garbage, and `deleteItem` is still the
					// right deleter — it removes the bytes and rewrites the index, so an
					// orphan cannot come back as a half-row
					push({
						id: key,
						category: 'other',
						label: listWhole ? 'Orphaned file bytes' : 'Library file',
						sub: id.slice(0, 12) + (measured ? (listWhole ? ': no library record' : '') : ': size could not be read'),
						bytes,
						removable: listWhole,
						reason: listWhole ? undefined : 'The library list is not complete right now, so this may be one of your files. Reload the page and look again.',
						kind: 'item',
						ref: id
					});
				}
				continue;
			}

			// ---- what belongs to a window that keeps its own list ------------------------
			const owned = OWNED.find((o) => (o.key ? key === o.key : key.startsWith(String(o.prefix))));
			if (owned) {
				const value = (await safeGet(key)).value;
				for (const row of owned.rows(key, value)) push({ id: key, bytes: valueBytes(value), ...row });
				continue;
			}

			// ---- saved sessions: a scene, or a whole project --------------------------
			if (key.startsWith(KEY_SESSION)) {
				const id = key.slice(KEY_SESSION.length);
				const meta = sessionMetas.get(id);
				if (meta) {
					push({
						id: key,
						category: meta.hasLibrary ? 'projects' : 'scenes',
						label: meta.name || 'Untitled',
						sub: meta.hasLibrary
							? meta.libraryCount + (meta.libraryCount === 1 ? ' file' : ' files') + ' · ' + fmtWhen(meta.createdAt)
							: fmtWhen(meta.createdAt),
						bytes: Number(meta.bytes) || 0,
						removable: true,
						kind: 'session',
						ref: id
					});
				} else {
					// a record `loadSessions` could not read — it still occupies the disk
					push({
						id: key,
						category: 'scenes',
						label: 'Unreadable session',
						sub: id.slice(0, 12),
						bytes: valueBytes((await safeGet(key)).value),
						removable: true,
						kind: 'session',
						ref: id
					});
				}
				continue;
			}

			// ---- 36 B14: checkpoints (the index rows are the authority, like session metas) ----
			if (key.startsWith(KEY_CHECKPOINT)) {
				const id = key.slice(KEY_CHECKPOINT.length);
				const meta = get(checkpoints).find((r) => r.id === id);
				push({
					id: key,
					category: 'checkpoints',
					label: meta?.name || 'Checkpoint',
					sub: meta ? (meta.auto ? 'automatic · ' : '') + fmtWhen(meta.createdAt) + (meta.pinned ? ' · pinned' : '') : id.slice(0, 12),
					bytes: meta ? Number(meta.bytes) || 0 : valueBytes((await safeGet(key)).value),
					removable: true,
					kind: 'checkpoint',
					ref: id
				});
				continue;
			}
			if (key === KEY_CHECKPOINT_INDEX) {
				push({
					id: key,
					category: 'structure',
					label: 'Checkpoint index',
					sub: get(checkpoints).length + ' checkpoints',
					bytes: valueBytes((await safeGet(key)).value),
					removable: false,
					reason: 'The timeline reads this list instead of every checkpoint. Delete checkpoints instead and it shrinks with them.',
					kind: 'none'
				});
				continue;
			}

			// ---- environment presets --------------------------------------------------
			if (key.startsWith(KEY_PRESET)) {
				const name = key.slice(KEY_PRESET.length);
				push({
					id: key,
					category: 'presets',
					label: name,
					bytes: valueBytes((await safeGet(key)).value),
					removable: true,
					kind: 'preset',
					ref: name
				});
				continue;
			}

			// ---- material presets (37 R5) ---------------------------------------------
			if (key.startsWith(KEY_MATPRESET)) {
				const name = key.slice(KEY_MATPRESET.length);
				push({
					id: key,
					category: 'matpresets',
					label: name,
					bytes: valueBytes((await safeGet(key)).value),
					removable: true,
					kind: 'matpreset',
					ref: name
				});
				continue;
			}

			// ---- the two STRUCTURE keys ----------------------------------------------
			if (key === KEY_INDEX) {
				push({
					id: key,
					category: 'structure',
					label: 'Library index',
					sub: get(explorerItems).length + ' files · ' + get(hiddenItems).length + ' hidden',
					bytes: valueBytes((await safeGet(key)).value),
					removable: false,
					reason: 'Every file above is addressed through this index. Removing it would lose the whole library while freeing almost nothing. Delete the files instead and it shrinks with them.',
					kind: 'none'
				});
				continue;
			}
			if (key === KEY_MANIFEST) {
				push({
					id: key,
					category: 'structure',
					label: 'Project manifest',
					sub: Object.keys(get(projectManifest).scenes ?? {}).length + ' scenes',
					bytes: valueBytes((await safeGet(key)).value),
					removable: false,
					reason: 'This is the project: which scenes exist and every version of each. Removing it would lose that record while freeing almost nothing.',
					kind: 'none'
				});
				continue;
			}

			// ---- one key, many things -------------------------------------------------
			if (key === KEY_PREFABS) {
				const list = get(prefabs);
				for (const p of list)
					push({
						id: key + '#' + p.id,
						category: 'prefabs',
						label: p.name || 'Prefab',
						sub: fmtWhen(p.createdAt),
						bytes: valueBytes(p),
						removable: true,
						kind: 'prefab',
						ref: p.id
					});
				continue;
			}
			if (key === KEY_MODULES) {
				for (const m of get(userModules))
					push({
						id: key + '#' + m.id,
						category: 'modules',
						label: m.name || m.id,
						sub: (m.version ? 'v' + m.version : '') + (m.source ? ' · ' + m.source : ''),
						bytes: moduleBytes(m),
						removable: true,
						kind: 'module',
						ref: m.id
					});
				continue;
			}
			if (key === KEY_SLEEVE) {
				for (const s of get(sleeveSlots))
					push({
						id: key + '#' + s.id,
						category: 'sleeve',
						label: s.name || 'Slot',
						bytes: valueBytes(s),
						removable: true,
						kind: 'sleeve',
						ref: s.id
					});
				continue;
			}
			if (key === KEY_THUMBS) {
				// ONE row, not five hundred. Every entry is a few KB of the same cache with
				// the same answer, so a list of them would be five hundred identical
				// decisions — which is the shape the user asked to be able to clear "entire
				// store" in one gesture.
				const map = get(sharedThumbs);
				const hashes = Object.keys(map);
				let bytes = 0;
				for (const h of hashes) bytes += valueBytes(map[h]);
				if (hashes.length)
					push({
						id: key,
						category: 'thumbs',
						label: 'Cached pictures of files you do not hold',
						sub: hashes.length + (hashes.length === 1 ? ' thumbnail' : ' thumbnails'),
						bytes,
						removable: true,
						kind: 'thumbs',
						ref: hashes
					});
				continue;
			}
			if (key === KEY_AUTOSAVE) {
				push({
					id: key,
					category: 'autosave',
					label: 'Restore point',
					sub: 'the snapshot a reload offers to restore',
					bytes: valueBytes((await safeGet(key)).value),
					removable: true,
					kind: 'autosave'
				});
				continue;
			}
			if (key === KEY_AUTOSAVE_EARLIER) {
				push({
					id: key,
					category: 'autosave',
					label: 'Earlier restore point',
					sub: 'the copy kept from before the newest restore point',
					bytes: valueBytes((await safeGet(key)).value),
					removable: true,
					kind: 'autosave-earlier'
				});
				continue;
			}

			// ---- 39 P4: the sizes this device measured for pack items -----------------
			if (key === KEY_PACKDIMS) {
				push({
					id: key,
					category: 'packcache',
					label: 'Measured item sizes',
					sub: 'what the drag-to-place ghost knows about items whose pack row has no size',
					bytes: valueBytes((await safeGet(key)).value),
					removable: true,
					kind: 'packdims'
				});
				continue;
			}

			// ---- 40-image: per-image version history ----------------------------------
			// ONE row per image, from its list's recorded sizes (the never-read-blobs rule);
			// the blob keys are covered by that row and skipped here.
			if (isImageVersionKey(key)) {
				if (key.startsWith('imgver:list:')) {
					const itemId = key.slice('imgver:list:'.length);
					const list = await listImageVersions(itemId);
					const item = visible.get(itemId) ?? hidden.get(itemId);
					push({
						id: key,
						category: 'imageversions',
						label: item?.name ?? 'An image no longer in the library',
						sub: list.length + ' version' + (list.length === 1 ? '' : 's'),
						bytes: list.reduce((n, v) => n + (v.size || 0), 0),
						removable: true,
						kind: 'imgver',
						ref: itemId
					});
				}
				continue;
			}

			// ---- anything else --------------------------------------------------------
			push({
				id: key,
				category: 'other',
				label: key,
				sub: 'no part of this build claims this key',
				bytes: valueBytes((await safeGet(key)).value),
				removable: true,
				kind: 'raw',
				ref: key
			});
		}

		// ---- 39 P5: pack downloads, one row per pack (CacheStorage, not idb) ------------
		try {
			await loadPackCacheIndex();
			const base = String(PACKS_BASE).replace(/\/+$/, '') + '/';
			/** @type {Map<string, {urls: string[], bytes: number}>} */
			const byPack = new Map();
			for (const [url, bytes] of get(packCacheIndex)) {
				const name = url.startsWith(base) ? url.slice(base.length).split('/')[0] : new URL(url).host;
				const entry = byPack.get(name) ?? { urls: [], bytes: 0 };
				entry.urls.push(url);
				entry.bytes += bytes;
				byPack.set(name, entry);
			}
			const titles = new Map(get(packs).map((/** @type {any} */ p) => [p.name, p.title]));
			for (const [name, entry] of byPack)
				push({
					id: 'packcache:' + name,
					category: 'packcache',
					label: titles.get(name) ?? name,
					sub: entry.urls.length + (entry.urls.length === 1 ? ' file' : ' files'),
					bytes: entry.bytes,
					removable: true,
					kind: 'packcache',
					ref: entry.urls
				});
		} catch {}

		// ---- 60 Q6: the asset cache's other kinds, one row per kind ---------------------
		try {
			const labels = /** @type {Record<string, string>} */ ({ sky: 'Skies', texture: 'Converted textures', import: 'Downloaded files' });
			/** @type {Map<string, {keys: string[], hashes: Set<string>, bytes: number}>} */
			const byKind = new Map();
			for (const [k, e] of Object.entries(get(assetCacheIndex).entries)) {
				if (e.kind === 'pack') continue; // listed per pack above
				const row = byKind.get(e.kind) ?? { keys: [], hashes: new Set(), bytes: 0 };
				row.keys.push(k);
				if (!row.hashes.has(e.hash)) (row.hashes.add(e.hash), (row.bytes += e.bytes));
				byKind.set(e.kind, row);
			}
			for (const [kind, row] of byKind)
				push({
					id: 'assetcache:' + kind,
					category: 'assetcache',
					label: labels[kind] ?? kind,
					sub: row.hashes.size + (row.hashes.size === 1 ? ' file' : ' files'),
					bytes: row.bytes,
					removable: true,
					kind: 'assetcache',
					ref: row.keys
				});
		} catch {}

		/** @type {StorageCategory[]} */
		const categories = CATEGORIES.map((c) => {
			const rows = (buckets.get(c.key) ?? []).sort((a, b) => b.bytes - a.bytes || a.label.localeCompare(b.label));
			return { ...c, rows, bytes: rows.reduce((n, r) => n + r.bytes, 0) };
		});
		const accounted = categories.reduce((n, c) => n + c.bytes, 0);
		/** @type {StorageScan} */
		const scan = {
			at: Date.now(),
			estimate,
			categories,
			accounted,
			// UNCLAMPED on purpose — see the header. A negative figure says our own sum
			// exceeds what the browser reports, which is a fact about a coarse
			// measurement, not an error to hide.
			unaccounted: estimate ? estimate.used - accounted : null,
			keys: keys.length
		};
		storageScan.set(scan);
		return scan;
	} finally {
		storageScanning.set(false);
	}
}

/**
 * Reclaim ONE row through whoever owns it. Returns the bytes it claims to have freed,
 * or 0 when it refused. A non-removable row is refused HERE as well as in the UI: the
 * disabled tick is a courtesy, this is the rule.
 * @param {StorageRow} row @returns {Promise<number>}
 */
export async function reclaimRow(row) {
	if (!row?.removable) return 0;
	try {
		switch (row.kind) {
			case 'item':
				await deleteItem(String(row.ref));
				return row.bytes;
			case 'bin':
				// the LOG entry stays: "this was deleted" is still true once the bytes go
				await purgeDeletedItem(String(row.ref));
				return row.bytes;
			case 'session':
				await deleteSession(String(row.ref));
				return row.bytes;
			case 'autosave':
				await clearSavedSession();
				return row.bytes;
			case 'autosave-earlier':
				await clearEarlierCopy();
				return row.bytes;
			case 'checkpoint':
				await deleteCheckpoint(String(row.ref));
				return row.bytes;
			case 'prefab':
				await removePrefab(String(row.ref));
				return row.bytes;
			case 'preset':
				await deleteEnvPreset(String(row.ref));
				return row.bytes;
			case 'matpreset':
				await deleteMaterialPreset(String(row.ref));
				return row.bytes;
			case 'module':
				await removeUserModule(String(row.ref));
				return row.bytes;
			case 'sleeve':
				clearSlot(String(row.ref));
				return row.bytes;
			case 'thumbs':
				for (const h of /** @type {string[]} */ (row.ref ?? [])) forgetSharedThumb(h);
				return row.bytes;
			case 'packcache':
				// 39 P5: the item stays in its pack; only this device's copy goes
				return await deletePackCache(/** @type {string[]} */ (row.ref ?? []));
			case 'assetcache':
				// 60 Q6: only this device's copies go; the next use downloads (or converts) again
				return await deleteCached(/** @type {string[]} */ (row.ref ?? []));
			case 'packdims':
				await clearMeasuredDims();
				return row.bytes;
			case 'imgver':
				await forgetImageVersions(String(row.ref));
				return row.bytes;
			case 'aichat':
				await (await import('./chat/chatSaves.js')).deleteAiChat(String(row.ref));
				return row.bytes;
			case 'chatlog':
				await (await import('./chat/chatSaves.js')).deleteLog(String(row.ref));
				return row.bytes;
			case 'underlay': {
				const u = await import('./underlays.js');
				await u.loadUnderlays();
				u.removeUnderlay(String(row.ref));
				await u.saveUnderlaysNow();
				return row.bytes;
			}
			case 'recording':
				await (await import('./perf/perfStore.js')).deleteRecording(String(row.ref));
				return row.bytes;
			case 'raw':
				// THE ONE DIRECT DELETE. Nothing in this build reads this key, so there is
				// no index to keep consistent and no module to route through.
				await idbDelete(String(row.ref));
				return row.bytes;
			default:
				return 0;
		}
	} catch {
		return 0;
	}
}

/**
 * Reclaim a SET of rows and re-scan. Rows are taken in a defined order — biggest first
 * within the order the categories are declared — so two runs over one selection do the
 * same thing, and a failure part-way leaves a state that reads the same either way.
 * @param {StorageRow[]} rows @returns {Promise<{freed: number, removed: number, scan: StorageScan}>}
 */
export async function reclaimRows(rows) {
	let freed = 0;
	let removed = 0;
	for (const row of rows ?? []) {
		const n = await reclaimRow(row);
		if (n > 0 || (row?.removable && n === 0 && row.bytes === 0)) removed++;
		freed += n;
	}
	const scan = await scanStorage();
	return { freed, removed, scan };
}

/** The bytes a selection would free — the footer's number, and the arithmetic behind the
 * confirm. Skips anything refused, so it can never promise bytes that will not move.
 * @param {StorageRow[]} rows @returns {number} */
export function selectionBytes(rows) {
	return (rows ?? []).reduce((n, r) => n + (r?.removable ? r.bytes : 0), 0);
}

/** Open the breakdown, scanning as it goes. The three entry points share this so none of
 * them has to know that a scan is asynchronous. */
export function openStorageModal() {
	storageModalOpen.set(true);
	void scanStorage();
}

/** 39 P5: Storage's "Clear all pack downloads" — then a fresh reading. @returns {Promise<number>} bytes freed */
export async function clearAllPackDownloads() {
	const freed = await clearPackCache();
	await scanStorage();
	return freed;
}
