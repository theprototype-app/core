// Minimal promise wrapper around IndexedDB — used for autosave snapshots,
// which regularly exceed the localStorage size limit.
//
// 27-H (hardening audit M3) — A PROMISE FROM HERE ALWAYS SETTLES.
//
// It used to settle on the request's own `onsuccess` / `onerror` and nothing else, so a
// transaction that ABORTED without firing either left the promise pending FOREVER and an
// `await` on it stalled its caller with no error anywhere: no rejection, no
// `unhandledrejection`, nothing in the console. `storageUsage.js` measured the symptom
// from the outside ("a scan opened from the header chip stopped after three keys") and
// wrote a bounded read around it; this is the fix that finding is owed.
//
// Three rules now, and they compose:
//   1. `tx.onabort` REJECTS. An abort is a real outcome — quota, a closing connection, a
//      `tx.abort()` from anywhere — and it has to reach the caller as one.
//   2. Every op is bounded by `withTimeout`. Rule 1 covers the aborts the browser tells
//      us about; a timeout covers the ones it does not, which is the whole class of "the
//      request object simply never fires again". A bounded failure a caller can report
//      beats an unbounded wait it cannot.
//   3. `open()` is CACHED. Every call used to open its own connection — one per read,
//      one per write — and a storage scan makes a few hundred of them in a burst. The
//      cache is dropped whenever the connection dies (`onclose`, `onversionchange`, or a
//      `transaction()` that throws because the handle is closing), so the next call
//      reopens rather than inheriting a dead handle.
import { log } from './diagnostics';
import { storageIsolated } from './safeStorage';

// 61 G3: a "Test with players" bot frame shares this origin's IndexedDB with the tab that started it,
// so it keeps its snapshots in memory instead (safeStorage.js says why). Nothing it saves survives Stop.
/** @type {Map<string, any> | null} */
const memoryStore = storageIsolated ? new Map() : null;
/** 61-int: the keys a bot frame still READS from the real store (writes stay in memory): it starts with this
 * user's installed modules, as it starts with their settings — a scene with an enemy needs `navigation` in
 * every player, and nobody can answer the "This scene uses modules" ask inside a hidden frame. */
const READ_THROUGH = new Set(['user-modules-v1']);

// Blob fallback. WebKit's EPHEMERAL contexts (Safari Private Browsing, a Playwright
// `launch()+newContext()`) refuse Blob/File values in IndexedDB: the put's transaction
// errors with `tx.error === null`, so callers only hear "idb transaction failed". A persistent
// context and Chromium keep Blobs. On a refusal we store `{ [BLOB_TAG]: 1, buf, type, ... }`
// (an ArrayBuffer is accepted everywhere) and `idbGet` turns both shapes back into a Blob.
// `blobsAsBuffers` flips once, after the first refusal that the buffer retry cured, so later
// writes skip the failing attempt. Chromium never refuses, so it never leaves the Blob path.
const BLOB_TAG = '__idbBlob';
let blobsAsBuffers = false;

/** @param {any} v */
const isBlob = (v) => typeof Blob !== 'undefined' && v instanceof Blob;
/** @param {any} v @param {Set<any>} [seen] @returns {boolean} */
function hasBlob(v, seen = new Set()) {
	if (!v || typeof v !== 'object' || seen.has(v)) return false;
	if (isBlob(v)) return true;
	if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return false;
	seen.add(v);
	for (const k of v instanceof Map ? [] : Object.keys(v)) if (hasBlob(v[k], seen)) return true;
	return false;
}
/** Copy of `v` with every Blob/File swapped for its tagged buffer form; `v` is not mutated.
 * @param {any} v @param {WeakMap<object, any>} [memo] @returns {Promise<any>} */
async function encodeBlobs(v, memo = new WeakMap()) {
	if (!v || typeof v !== 'object') return v;
	if (isBlob(v)) {
		const f = /** @type {any} */ (v);
		/** @type {any} */
		const out = { [BLOB_TAG]: 1, buf: await v.arrayBuffer(), type: v.type };
		if (typeof f.name === 'string') out.name = f.name;
		if (typeof f.lastModified === 'number') out.lastModified = f.lastModified;
		return out;
	}
	if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer || !hasBlob(v)) return v;
	if (memo.has(v)) return memo.get(v);
	/** @type {any} */
	const copy = Array.isArray(v) ? [] : {};
	memo.set(v, copy);
	for (const k of Object.keys(v)) copy[k] = await encodeBlobs(v[k], memo);
	return copy;
}
/** In-place on a freshly read value (it is this call's own structured clone).
 * @param {any} v @param {Set<any>} [seen] @returns {any} */
function decodeBlobs(v, seen = new Set()) {
	if (!v || typeof v !== 'object' || seen.has(v)) return v;
	if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer || isBlob(v)) return v;
	if (v[BLOB_TAG] === 1 && v.buf instanceof ArrayBuffer) {
		const type = typeof v.type === 'string' ? v.type : '';
		if (typeof v.name === 'string' && typeof File !== 'undefined')
			return new File([v.buf], v.name, { type, lastModified: v.lastModified });
		return new Blob([v.buf], { type });
	}
	seen.add(v);
	for (const k of Object.keys(v)) v[k] = decodeBlobs(v[k], seen);
	return v;
}

// One value may hold only so much (Chrome: about 127 MB once cloned), and a scene is one value. A file (Blob) is kept
// beside the value and has no such limit. So a value the browser calls too large is written again with its heavy
// top-level fields as JSON files, and `idbGet` puts them back. Only plain JSON data is packed; the rest stays as it is.
const PACK_TAG = '__idbJson';
/** a field shorter than this stays in the value */
const PACK_MIN_CHARS = 1024 * 1024;
/** how many op timeouts reading the files of one value may take: they are hundreds of MB, not one record */
const UNPACK_TIMEOUTS = 6;

/** the browser's own words for "this value is too large" (not a full disk) @param {any} error */
export const isValueTooLarge = (error) =>
	error?.name !== 'QuotaExceededError' && /too (large|big)|exceeds the maximum/i.test(String(error?.message ?? ''));

/** true when JSON keeps `v` whole: no file, typed array, Map, NaN or class instance in it. A -0 is let through and comes
 * back as 0: rounded normals and rotations are full of them, both draw the same, and refusing one refused the scene. @param {any} v @returns {boolean} */
function isJson(v) {
	if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
	if (typeof v === 'number') return Number.isFinite(v);
	if (Array.isArray(v)) {
		for (let i = 0; i < v.length; i++) if (!isJson(v[i])) return false;
		return true;
	}
	if (typeof v !== 'object') return false;
	const proto = Object.getPrototypeOf(v);
	if (proto !== Object.prototype && proto !== null) return false;
	for (const k of Object.keys(v)) if (v[k] !== undefined && !isJson(v[k])) return false;
	return true;
}

/** `value` with its heavy fields as files, or null when there is nothing to pack. `value` is not written. @param {any} value */
function packLarge(value) {
	if (!value || typeof value !== 'object' || Array.isArray(value) || typeof Blob === 'undefined') return null;
	/** @type {any} */
	let out = null;
	for (const k of Object.keys(value)) {
		const v = value[k];
		if (!v || (typeof v !== 'object' && typeof v !== 'string') || isBlob(v) || !isJson(v)) continue;
		const text = JSON.stringify(v);
		if (text.length < PACK_MIN_CHARS) continue;
		out ??= { ...value };
		out[k] = { [PACK_TAG]: 1, json: new Blob([text], { type: 'application/json' }) };
	}
	return out;
}

/** the other way, on a value just read (in place: it is this call's own copy) @param {any} value @returns {any} */
function unpackLarge(value) {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
	const packed = Object.keys(value).filter((k) => value[k]?.[PACK_TAG] === 1 && isBlob(value[k].json));
	if (!packed.length) return value;
	const read = Promise.all(packed.map(async (k) => (value[k] = JSON.parse(await value[k].json.text())))).then(() => value);
	return withTimeout(read, limit() * UNPACK_TIMEOUTS, 'unpack');
}

const DB_NAME = 'theprototype';
const STORE = 'snapshots';

/**
 * How long any one operation may take before it is reported as failed.
 *
 * MEASURED before choosing it (storage-hardening §1): a 25 MB put — larger than the
 * Explorer's own 25 MB import cap and half the autosave snapshot ceiling — completes in
 * well under a second on this hardware, so 10s is roughly two orders of magnitude of
 * headroom over the largest write the app can make. The number exists to bound a HANG,
 * not to police slowness, and the suite asserts the margin so a future change that makes
 * writes genuinely slow turns it red rather than silently failing a user's import.
 */
export const OP_TIMEOUT_MS = 10_000;

/** @type {number | null} test override for the timeout (null = OP_TIMEOUT_MS) */
let timeoutOverride = null;
/** @type {'abort' | 'stall' | 'quota' | null} test override for the next transaction */
let forcedFailure = null;
/** @type {any} the error a forced failure should report instead of the transaction's own */
let forcedError = null;

/**
 * TEST SEAM: make the next transaction fail the way the real ones do.
 * `'abort'` aborts it, `'stall'` swallows every completion callback (the state that
 * used to hang forever and now hits the timeout), and `'quota'` reports the exact
 * `QuotaExceededError` a full disk reports — which cannot be provoked honestly in a
 * headless run, where the origin is granted tens of gigabytes. One-shot: each clears
 * itself as soon as it is used, so a suite cannot poison the rest of its own run.
 * @param {'abort' | 'stall' | 'quota' | null} mode
 */
export function debugForceNextTx(mode) {
	forcedFailure = mode;
}

/**
 * TEST SEAM: shorten the timeout so the bounded-failure path can be exercised in a suite
 * without a ten-second wait. `null` restores the default.
 * @param {number | null} ms
 */
export function debugTimeoutMs(ms) {
	timeoutOverride = ms;
}

/** @returns {number} */
function limit() {
	return timeoutOverride ?? OP_TIMEOUT_MS;
}

/**
 * Bound a promise. Exported because it is the pure half of this module and is unit
 * tested with no IndexedDB at all (tests/unit/idbTimeout).
 *
 * The timer is cleared on BOTH settlements, not only on the win: a 10s handle left
 * running for every read would keep a storage scan's few hundred timers alive and, in a
 * test environment, hold the process open.
 * @template T
 * @param {Promise<T>} promise @param {number} ms @param {string} label
 * @returns {Promise<T>}
 */
export function withTimeout(promise, ms, label) {
	/** @type {any} */
	let timer = null;
	const settled = promise.then(
		(value) => {
			clearTimeout(timer);
			return value;
		},
		(error) => {
			clearTimeout(timer);
			throw error;
		}
	);
	return Promise.race([
		settled,
		new Promise((_resolve, reject) => {
			timer = setTimeout(() => {
				const error = new Error(`idb ${label} timed out after ${ms}ms`);
				// @ts-ignore - a marker the callers can branch on without string matching
				error.timedOut = true;
				log('warn', 'idb', 'operation timed out', { op: label, ms });
				reject(error);
			}, ms);
		})
	]);
}

/** @type {Promise<IDBDatabase> | null} */
let dbPromise = null;

/** Drop the cached connection so the next call reopens. @param {Promise<IDBDatabase>} [only] */
function invalidate(only) {
	if (!only || dbPromise === only) dbPromise = null;
}

/** @returns {Promise<IDBDatabase>} */
function open() {
	if (dbPromise) return dbPromise;
	/** @type {Promise<IDBDatabase>} */
	const pending = new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () => request.result.createObjectStore(STORE);
		request.onsuccess = () => {
			const db = request.result;
			// A cached handle that the browser closes underneath us (a tab in another
			// window upgrading the schema, storage being cleared, the OS reclaiming it)
			// would otherwise be handed out forever, and every transaction on it throws.
			db.onclose = () => invalidate(pending);
			db.onversionchange = () => {
				db.close();
				invalidate(pending);
			};
			resolve(db);
		};
		request.onerror = () => reject(request.error ?? new Error('idb open failed'));
		request.onblocked = () => reject(new Error('idb open blocked'));
	});
	dbPromise = pending;
	// a FAILED open must not be cached, or one transient error disables storage for the
	// life of the tab
	pending.catch(() => invalidate(pending));
	return withTimeout(pending, limit(), 'open');
}

/**
 * Run one transaction against the cached connection, reopening once if the handle turned
 * out to be dead. `db.transaction()` throws synchronously on a closing connection, which
 * is exactly the case the cache introduces — so the retry is what pays for the cache.
 * @template T
 * @param {string} label @param {(db: IDBDatabase) => Promise<T>} body @returns {Promise<T>}
 */
async function withDb(label, body) {
	try {
		return await withTimeout(body(await open()), limit(), label);
	} catch (error) {
		const name = /** @type {any} */ (error)?.name;
		if (name !== 'InvalidStateError' && name !== 'TransactionInactiveError') throw error;
		invalidate();
		log('warn', 'idb', 'connection was stale, reopening', { op: label });
		return withTimeout(body(await open()), limit(), label);
	}
}

/**
 * Settle on every outcome a transaction has: complete, error AND abort. The abort arm is
 * the one that was missing, and it is not hypothetical — `tx.abort()` fires it with
 * `tx.error === null`, which is why the fallback message exists.
 * @param {IDBTransaction} tx @param {() => any} value @returns {Promise<any>}
 */
function settle(tx, value) {
	return new Promise((resolve, reject) => {
		/** @param {string} fallback */
		const fail = (fallback) => {
			const forced = forcedError;
			forcedError = null;
			reject(forced ?? tx.error ?? new Error(fallback));
		};
		tx.oncomplete = () => resolve(value());
		tx.onerror = () => fail('idb transaction failed');
		tx.onabort = () => fail('idb transaction aborted');
	});
}

/**
 * Apply a one-shot test override to a live transaction.
 *
 * `'abort'` aborts AFTER the request has succeeded, and the timing is the whole point:
 * abort a transaction with a request still in flight and that request errors first, which
 * BUBBLES to `tx.onerror` — so the old wrapper happened to settle. Abort once every
 * request has already succeeded and `onabort` is the ONLY event that fires, which is the
 * case that hung forever and the one the counterfactual has to reproduce.
 *
 * `'stall'` removes every handler the transaction could settle through: the shape of an
 * operation the browser never reports on at all, which only the timeout can catch.
 *
 * `'quota'` aborts the same way and hands `settle` the error a full disk raises, so the
 * whole failure path downstream — the name test in autosave, the sticky toast, the
 * diagnostics line — runs against the real exception rather than a stand-in for it.
 * @param {IDBTransaction} tx @param {IDBRequest} [request]
 */
function applyForcedFailure(tx, request) {
	const mode = forcedFailure;
	forcedFailure = null;
	if (mode === 'abort' || mode === 'quota') {
		if (mode === 'quota')
			forcedError = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
		const fire = () => {
			try {
				tx.abort();
			} catch {}
		};
		// `onsuccess` is free to overwrite: every read below takes its value at
		// `oncomplete`, not from this handler
		if (request) request.onsuccess = fire;
		else queueMicrotask(fire);
	} else if (mode === 'stall')
		queueMicrotask(() => {
			tx.oncomplete = null;
			tx.onerror = null;
			tx.onabort = null;
		});
}

/** @param {string} key */
export function idbGet(key) {
	if (memoryStore && (memoryStore.has(String(key)) || !READ_THROUGH.has(String(key))))
		return Promise.resolve(memoryStore.get(String(key)));
	return withDb('get', (db) => {
		const tx = db.transaction(STORE);
		const request = tx.objectStore(STORE).get(key);
		const promise = settle(tx, () => decodeBlobs(request.result));
		applyForcedFailure(tx, request);
		return promise;
	}).then(unpackLarge);
}

/** @param {string} key @param {any} value */
export function idbPut(key, value) {
	if (memoryStore) return Promise.resolve(void memoryStore.set(String(key), value));
	return putBlobs(key, value).catch(async (error) => {
		const packed = isValueTooLarge(error) ? packLarge(value) : null;
		if (!packed) throw error;
		await putBlobs(key, packed);
		log('info', 'idb', 'a large value was stored in parts', { key });
	});
}

/** @param {string} key @param {any} value @returns {Promise<void>} */
function putBlobs(key, value) {
	if (blobsAsBuffers && hasBlob(value))
		return encodeBlobs(value).then((encoded) => putRaw(key, encoded));
	return putRaw(key, value).catch(async (error) => {
		// only a Blob can be what the browser refused; anything else (quota, timeout) is real
		if (!hasBlob(value) || /** @type {any} */ (error)?.name === 'QuotaExceededError' || isValueTooLarge(error)) throw error;
		const encoded = await encodeBlobs(value);
		await putRaw(key, encoded).catch(() => {
			throw error;
		});
		blobsAsBuffers = true;
		log('warn', 'idb', 'blob values refused, storing buffers instead', {});
	});
}

/** @param {string} key @param {any} value */
function putRaw(key, value) {
	return withDb('put', (db) => {
		const tx = db.transaction(STORE, 'readwrite');
		const request = tx.objectStore(STORE).put(value, key);
		const promise = settle(tx, () => undefined);
		applyForcedFailure(tx, request);
		return promise;
	});
}

/**
 * READ-MODIFY-WRITE one key in ONE readwrite transaction. IndexedDB runs readwrite
 * transactions on a store one at a time, across every tab of the origin, so no other
 * tab's write can land between the read and the put: the shape a document several tabs
 * write (the Library index, the project manifest) needs, where a plain put is last
 * writer wins. And a read that FAILS writes nothing, so a document that could not be
 * read is never replaced by a guess.
 *
 * `fn` is synchronous (an await would end the transaction) and gets the stored value
 * (`undefined` when the key is absent); it returns the value to store, or `undefined`
 * to leave the key as it is. Resolves to what the key holds afterwards. A throw from
 * `fn` aborts the transaction and rejects with that error. For values with no Blob in
 * them and far below the size limit: neither fallback above is applied here.
 * @param {string} key @param {(current: any) => any} fn @returns {Promise<any>}
 */
export function idbUpdate(key, fn) {
	if (memoryStore) {
		// a key it reads from the real store starts from what is there
		if (READ_THROUGH.has(String(key)) && !memoryStore.has(String(key)))
			return idbGet(key).then((v) => (memoryStore.set(String(key), v), idbUpdate(key, fn)));
		try {
			const next = fn(memoryStore.get(String(key)));
			if (next !== undefined) memoryStore.set(String(key), next);
			return Promise.resolve(memoryStore.get(String(key)));
		} catch (error) {
			return Promise.reject(error);
		}
	}
	return withDb('update', (db) => {
		const tx = db.transaction(STORE, 'readwrite');
		const store = tx.objectStore(STORE);
		const request = store.get(key);
		/** @type {any} */
		let out;
		/** @type {any} */
		let thrown = null;
		request.onsuccess = () => {
			try {
				const current = decodeBlobs(request.result);
				const next = fn(current);
				out = next === undefined ? current : next;
				if (next !== undefined) store.put(next, key);
			} catch (error) {
				thrown = error ?? new Error('idb update failed');
				try {
					tx.abort();
				} catch {}
			}
		};
		const promise = settle(tx, () => out).catch((error) => {
			throw thrown ?? error;
		});
		applyForcedFailure(tx, request);
		return promise;
	});
}

/** All keys in the store (used to list saved environment presets) */
export function idbKeys() {
	if (memoryStore) return Promise.resolve([...memoryStore.keys()]);
	return withDb('keys', (db) => {
		const tx = db.transaction(STORE);
		const request = tx.objectStore(STORE).getAllKeys();
		const promise = settle(tx, () => request.result);
		applyForcedFailure(tx, request);
		return promise;
	});
}

/** @param {string} key */
export function idbDelete(key) {
	if (memoryStore) return Promise.resolve(void memoryStore.delete(String(key)));
	return withDb('delete', (db) => {
		const tx = db.transaction(STORE, 'readwrite');
		const request = tx.objectStore(STORE).delete(key);
		const promise = settle(tx, () => undefined);
		applyForcedFailure(tx, request);
		return promise;
	});
}
