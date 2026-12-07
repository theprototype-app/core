// boot-diet-196 — the Profiler's SAVED RECORDINGS (IndexedDB, safeStorage-wrapped): list / get / delete / rename /
// pin / export / import / save. Split out of recorder.js, which keeps the always-on ring and the live recording and
// loads this half the first time a recording is saved or the saved list is read (its exports wrap these, async as
// they always were). Lazy, in the 'first-use' file.
import { idbGet, idbPut, idbDelete } from '../idb';
import { encodeTpprof, decodeTpprof, summarize } from './tpprof.js';
import { MAX_SAVED, makeId, publishState, setSavedCount } from './recorder.js';

const INDEX_KEY = 'perf:index';
const REC_PREFIX = 'perf:rec:';
/** a write that failed lives here for the session (the safeStorage rule) @type {Map<string, any>} */
const memory = new Map();
let storeFailures = 0;

/** @param {string} key */
async function storeGet(key) {
	if (memory.has(key)) return memory.get(key);
	try {
		return (await idbGet(key)) ?? null;
	} catch {
		return null;
	}
}
/** @param {string} key @param {any} value */
async function storePut(key, value) {
	try {
		await idbPut(key, value);
		memory.delete(key);
		return true;
	} catch {
		storeFailures++;
		memory.set(key, value);
		return false;
	}
}
/** @param {string} key */
async function storeDelete(key) {
	memory.delete(key);
	try {
		await idbDelete(key);
	} catch {
		/* gone either way for this session */
	}
}

/**
 * @typedef {{id: string, name: string, mode: string, kind?: string, startedAt: number, durationMs: number,
 *   pinned: boolean, scene: string | null, game: string | null, xr: boolean, build: string,
 *   frames: number, summary: ReturnType<typeof summarize>}} RecordingRow
 */
/** @returns {Promise<RecordingRow[]>} */
async function readIndex() {
	const idx = await storeGet(INDEX_KEY);
	return Array.isArray(idx) ? idx : [];
}

/** @param {string} id @param {import('./tpprof.js').Tpprof} doc @returns {RecordingRow} */
function rowOf(id, doc) {
	const m = doc.meta;
	return {
		id,
		name: m.name || 'Recording',
		mode: m.mode,
		...(m.kind ? { kind: m.kind } : {}),
		startedAt: m.startedAt,
		durationMs: m.durationMs ?? 0,
		pinned: !!m.pinned,
		scene: m.scene ?? null,
		game: m.game ?? null,
		xr: !!m.xr,
		build: m.build,
		frames: doc.frames.length,
		summary: summarize(doc)
	};
}

/** @param {string} id @param {import('./tpprof.js').Tpprof} doc */
export async function saveRecording(id, doc) {
	await storePut(REC_PREFIX + id, doc);
	let idx = (await readIndex()).filter((r) => r.id !== id);
	idx.unshift(rowOf(id, doc));
	// the oldest UNPINNED recordings go past the cap
	const unpinned = idx.filter((r) => !r.pinned);
	if (unpinned.length > MAX_SAVED) {
		const drop = new Set(unpinned.slice(MAX_SAVED).map((r) => r.id));
		for (const d of drop) await storeDelete(REC_PREFIX + d);
		idx = idx.filter((r) => !drop.has(r.id));
	}
	await storePut(INDEX_KEY, idx);
	setSavedCount(idx.length);
	return id;
}


/** Saved recordings, newest first (rows only — no frames). */
export async function listRecordings() {
	const idx = await readIndex();
	setSavedCount(idx.length);
	return idx;
}

/** One saved recording, whole. @param {string} id @returns {Promise<import('./tpprof.js').Tpprof | null>} */
export async function getRecording(id) {
	return /** @type {any} */ (await storeGet(REC_PREFIX + id));
}

/** @param {string} id */
export async function deleteRecording(id) {
	await storeDelete(REC_PREFIX + id);
	const idx = (await readIndex()).filter((r) => r.id !== id);
	await storePut(INDEX_KEY, idx);
	setSavedCount(idx.length);
	publishState();
	return true;
}

/** @param {string} id @param {(doc: import('./tpprof.js').Tpprof) => void} edit */
async function editRecording(id, edit) {
	const doc = await getRecording(id);
	if (!doc) return false;
	edit(doc);
	await saveRecording(id, doc);
	publishState();
	return true;
}

/** @param {string} id @param {string} name */
export function renameRecording(id, name) {
	return editRecording(id, (doc) => {
		doc.meta.name = String(name).slice(0, 120) || doc.meta.name;
	});
}

/** @param {string} id @param {boolean} on */
export function pinRecording(id, on) {
	return editRecording(id, (doc) => {
		doc.meta.pinned = !!on;
	});
}

/** A saved recording as a `.tpprof` Blob (gzip JSON). @param {string} id */
export async function exportRecording(id) {
	const doc = await getRecording(id);
	if (!doc) return null;
	const bytes = encodeTpprof(doc);
	return new Blob([/** @type {BlobPart} */ (bytes)], { type: 'application/x-tpprof' });
}

/**
 * Bring a `.tpprof` (or a plain-JSON T1 document, e.g. a beacon export) in as a saved
 * recording. Throws the decoder's readable message on a bad file.
 * @param {Blob | ArrayBuffer | Uint8Array | string} input @returns {Promise<string>} the new id
 */
export async function importRecording(input) {
	let data = input;
	if (typeof Blob !== 'undefined' && input instanceof Blob) data = new Uint8Array(await input.arrayBuffer());
	const doc = decodeTpprof(/** @type {any} */ (data));
	delete doc.summary;
	const id = makeId();
	if (!doc.meta.name) doc.meta.name = 'Imported ' + new Date(doc.meta.startedAt).toISOString().slice(0, 19).replace('T', ' ');
	await saveRecording(id, doc);
	publishState();
	return id;
}

/**
 * Save an already-built document as a recording (a "Report this moment" keeps a local copy).
 * @param {import('./tpprof.js').Tpprof} doc @returns {Promise<string>}
 */
export async function saveDocument(doc) {
	const id = makeId();
	await saveRecording(id, doc);
	publishState();
	return id;
}

/** what recorderDebug reports about the store */
export function storeStats() {
	return { storeFailures, memoryKeys: [...memory.keys()] };
}
