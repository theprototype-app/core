import { writable } from 'svelte/store';
import { APP_VERSION, COMMIT_SHA, IS_DEV } from './version.js';
import { CHUNK_LOAD_RE, describeReason, ignoredMessage } from './errorReportCore.js';

// 27-B (hardening audit H4) — THE ONE PLACE A FAILURE LEAVES A TRACE.
//
// Every recovery path in this app used to end in `console.log` (135 of them in src/lib
// against 17 console.error/warn), and there was no `window.onerror` or
// `unhandledrejection` handler anywhere. Two consequences, both of which this module
// exists to end:
//
//   · an uncaught error inside a store subscriber breaks THAT subscriber chain and
//     nothing else — svelte does not re-subscribe — so the app half-works and says
//     nothing at all;
//   · a user cannot hand over what happened. Every hard bug in this project's history
//     (the P-A connect dance, B5's mesh formation, the R22 room rounds) was diagnosed by
//     adding logs AFTER a report and asking the user to reproduce it.
//
// A ZERO-DEPENDENCY LEAF, deliberately: `version.js` + `errorReportCore.js` (both import-free) and
// svelte/store are the only imports, so ANY module can log without thinking about
// cycles — and the modules that most need to log (peerHandler, flowRuntime, autosave,
// moduleSDK) are exactly the ones sitting inside the documented import cycles.
//
// The BUNDLE reads its context through REGISTERED SECTIONS rather than by importing the
// stores. That keeps this file a leaf and makes the seam additive: a module (or the
// cloud plugin) contributes a section without this file knowing it exists. Sections are
// SYNCHRONOUS, because the bundle is assembled at the moment the user presses the
// button, and an await there would report a different instant than the one they saw.
//
// NOTHING LEAVES THE BROWSER. The bundle goes to the clipboard and nowhere else; there
// is no endpoint, no beacon and no telemetry. The user pastes it, or it does not travel.

/** How many entries the ring holds. ~300 lines is a page of context — enough to see the
 * sequence that led to a failure, small enough to paste into an issue. */
const CAP = 300;

/** How much of one entry's `data` is kept, in characters. A stringified scene object
 * would otherwise push the whole ring out of the buffer in one call. */
const DATA_CAP = 400;

/** `n` / `last`: how many times this exact line arrived in a row, and when the latest one did (44 L4)
 * @typedef {{t: number, level: 'debug'|'info'|'warn'|'error', scope: string, message: string, data?: string, n?: number, last?: number}} Entry */

/** @type {Entry[]} */
const ring = [];

/** The last uncaught error/rejection, or null. Toasts.svelte MIRRORS this into one
 * sticky card (the `restoreAvailable` idiom) rather than this module importing appStore
 * — a leaf that toasts is a leaf that imports the UI. */
/** @type {import('svelte/store').Writable<{message: string, at: number} | null>} */
export const lastUncaught = writable(null);

/** Bumped on every entry, so a panel can react without reading the ring. */
export const diagnosticsCount = writable(0);

/** @type {Map<string, () => any>} */
const sections = new Map();

let started = false;
/** @type {{log: typeof console.log, warn: typeof console.warn, error: typeof console.error} | null} */
let realConsole = null;

/** @param {unknown} value @returns {string | undefined} */
function briefly(value) {
	if (value === undefined) return undefined;
	let text;
	try {
		text = typeof value === 'string' ? value : JSON.stringify(value);
	} catch {
		// a THREE object, a DOM node, anything circular
		text = String(value);
	}
	if (text === undefined) return undefined;
	return text.length > DATA_CAP ? text.slice(0, DATA_CAP) + '…' : text;
}

/**
 * Record one line. Cheap by construction: a push, a shift and a store bump — no
 * formatting until somebody asks for the bundle.
 * @param {Entry['level']} level
 * @param {string} scope the module, e.g. 'peer', 'autosave', 'flow'
 * @param {string} message
 * @param {unknown} [data]
 */
export function log(level, scope, message, data) {
	const brief = briefly(data);
	const prev = ring[ring.length - 1];
	// 44 L4: a line identical to the one before it (level, scope, message and data — the browser
	// console's rule) is that line again, counted. One library warning repeated per key event was
	// 180 of the 199 lines of the user's 1.34 bundle, and a 300-line ring that fills with one
	// sentence has pushed out the lines that explain the failure. Anything in between starts a
	// new line, so the ORDER of what happened is never lost.
	if (prev && prev.level === level && prev.scope === scope && prev.message === message && prev.data === brief) {
		prev.n = (prev.n ?? 1) + 1;
		prev.last = Date.now();
	} else {
		ring.push({ t: Date.now(), level, scope, message, data: brief });
		while (ring.length > CAP) ring.shift();
	}
	diagnosticsCount.update((n) => n + 1);
	// In DEV the console stays the developer's: `log()` forwards, so a `log('warn', …)`
	// reads exactly like the `console.log` it replaced. In PROD the shim below is what
	// catches console output, and forwarding here would double every line.
	if (IS_DEV) {
		const out = realConsole ?? console;
		const write = level === 'error' ? out.error : level === 'warn' ? out.warn : out.log;
		if (data === undefined) write.call(console, `[${scope}] ${message}`);
		else write.call(console, `[${scope}] ${message}`, data);
	}
}

/** The ring as printable lines, oldest first. @returns {string[]} */
export function lines() {
	const at = (/** @type {number} */ t) => new Date(t).toISOString().slice(11, 23);
	return ring.map(
		(e) =>
			at(e.t) +
			' ' +
			e.level.toUpperCase().padEnd(5) +
			' [' +
			e.scope +
			'] ' +
			e.message +
			(e.data ? ' ' + e.data : '') +
			(e.n && e.n > 1 ? ` (×${e.n}, last ${at(e.last ?? e.t)})` : '')
	);
}

/** 85 R3: the ring as plain copies, oldest first (the agent's `logs` tool and status read it) @returns {Entry[]} */
export function entries() {
	return ring.map((e) => ({ ...e }));
}

/** Drop everything (tests, and the "start again" case). */
export function clearDiagnostics() {
	ring.length = 0;
	diagnosticsCount.set(0);
	lastUncaught.set(null);
}

/**
 * Contribute a named section to the bundle. The function must be SYNCHRONOUS and must
 * not throw — and if it does throw, the bundle records that instead of failing, because
 * a diagnostics bundle that cannot be produced when something is broken is worthless.
 * @param {string} name @param {() => any} read @returns {() => void} unregister
 */
export function registerDiagnosticsSection(name, read) {
	sections.set(name, read);
	return () => sections.delete(name);
}

/**
 * Everything a report needs, assembled now. Synchronous on purpose (see the header).
 * `extra` carries the one fact that cannot be read synchronously — the storage estimate
 * — which `copyDiagnostics` gathers inside the clipboard write (or from the cache primed at panel open).
 * @param {Record<string, any>} [extra]
 */
export function bundle(extra = {}) {
	/** @type {Record<string, any>} */
	const out = {
		version: APP_VERSION,
		sha: COMMIT_SHA,
		dev: IS_DEV,
		at: new Date().toISOString(),
		ua: typeof navigator === 'undefined' ? '' : navigator.userAgent,
		language: typeof navigator === 'undefined' ? '' : navigator.language,
		viewport:
			typeof window === 'undefined' ? '' : window.innerWidth + 'x' + window.innerHeight + '@' + (window.devicePixelRatio ?? 1),
		entries: ring.length,
		sections: /** @type {Record<string, any>} */ ({}),
		...extra
	};
	for (const [name, read] of sections) {
		try {
			out.sections[name] = read();
		} catch (error) {
			out.sections[name] = { failed: String(error) };
		}
	}
	out.lines = lines();
	return out;
}

/** @type {Set<() => string[]>} */
const secretSources = new Set();

/**
 * 69 T2: a module holding credentials (AI / mesh / speech keys) registers a reader of the
 * CURRENT values, and every one of them is replaced by `[redacted]` in the bundle text — an
 * error line or a section may quote a URL or a header, and the bundle is made to be pasted.
 * @param {() => string[]} read @returns {() => void} unregister
 */
export function registerSecretSource(read) {
	secretSources.add(read);
	return () => secretSources.delete(read);
}

/** Replace every registered secret (6+ chars) in `text`. @param {string} text */
export function redactSecrets(text) {
	/** @type {string[]} */
	const secrets = [];
	for (const read of secretSources) {
		try {
			for (const value of read() ?? []) if (typeof value === 'string' && value.trim().length >= 6) secrets.push(value.trim());
		} catch {
			// a source that throws redacts nothing; the bundle still goes out
		}
	}
	let out = text;
	for (const secret of secrets.sort((a, b) => b.length - a.length)) {
		out = out.split(secret).join('[redacted]');
		// JSON.stringify escapes quotes and backslashes; cover the escaped spelling too
		const escaped = JSON.stringify(secret).slice(1, -1);
		if (escaped !== secret) out = out.split(escaped).join('[redacted]');
	}
	return out;
}

/** The bundle as the text that goes on the clipboard. @param {Record<string, any>} [extra] */
export function bundleText(extra = {}) {
	try {
		return redactSecrets(JSON.stringify(bundle(extra), null, 2));
	} catch (error) {
		// the bundle itself must never be the thing that fails
		return redactSecrets('diagnostics bundle failed: ' + String(error) + '\n' + lines().join('\n'));
	}
}

// ---- the storage figure, and the clipboard inside the gesture -------------------
//
// The bundle carries `navigator.storage.estimate()` (how full the disk is answers the whole
// autosave-stopped class of question at a glance), and that one figure is async. It used to be
// AWAITED before `writeText`, and WebKit refuses a clipboard write once the click's task has
// passed (mac-safari REPORT card 5: Safari 27.2 refuses every write made outside a gesture). So
// the write now happens INSIDE the gesture, first thing, in one of two ways:
//   1. `clipboard.write([new ClipboardItem({'text/plain': promise})])`: the write is called at
//      once, with the PROMISE of the text, and the browser waits for it (WebKit's own answer to
//      exactly this; Chromium takes it too). The estimate is gathered inside that promise.
//   2. where ClipboardItem is missing: `writeText` straight away, with the figure CACHED when the
//      panel opened (`primeDiagnostics`); a bundle with no cache yet simply has no storage line.
// The hidden-textarea fallback stays for a context with no async clipboard at all.

/** @type {{usage: number, quota: number, at: string} | null} */
let storageCache = null;

/** the storage figure, now (null when the browser has none) @returns {Promise<{usage: number, quota: number} | null>} */
async function readStorageEstimate() {
	try {
		if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
		const estimate = await navigator.storage.estimate();
		const out = { usage: estimate.usage ?? 0, quota: estimate.quota ?? 0 };
		storageCache = { ...out, at: new Date().toISOString() };
		return out;
	} catch {
		return null; /* private mode, or a browser without it: the rest of the bundle still stands */
	}
}

/**
 * Read the slow figure ahead of a Copy diagnostics click (Settings calls it when it opens, the
 * error toast when it shows), so a copy that cannot wait for it still carries it.
 * @returns {Promise<void>}
 */
export async function primeDiagnostics() {
	await readStorageEstimate();
}

/** the cached figure as a bundle field, with when it was read (a cache is not "now") */
function cachedStorage() {
	return storageCache ? { storage: { usage: storageCache.usage, quota: storageCache.quota, measuredAt: storageCache.at } } : {};
}

/** @returns {boolean} can this browser write a ClipboardItem whose value is a promise? */
function canWritePromisedText() {
	if (typeof navigator === 'undefined' || typeof navigator.clipboard?.write !== 'function') return false;
	const Item = /** @type {any} */ (globalThis).ClipboardItem;
	if (typeof Item !== 'function') return false;
	return typeof Item.supports !== 'function' || Item.supports('text/plain') !== false;
}

/** @param {string} text */
function copyThroughTextarea(text) {
	try {
		const area = document.createElement('textarea');
		area.value = text;
		area.setAttribute('readonly', '');
		area.style.position = 'fixed';
		area.style.opacity = '0';
		document.body.appendChild(area);
		area.select();
		const ok = document.execCommand('copy');
		document.body.removeChild(area);
		return ok;
	} catch (error) {
		log('warn', 'diagnostics', 'could not copy the bundle', String(error));
		return false;
	}
}

/**
 * Put the bundle on the clipboard. CALL IT FROM THE CLICK with nothing awaited before it: the
 * clipboard write is issued synchronously inside this call (see above), and everything slow
 * happens after the browser has accepted it.
 * @returns {Promise<boolean>} did it land on the clipboard?
 */
export function copyDiagnostics() {
	/** @type {string | null} */
	let text = null;
	if (canWritePromisedText()) {
		/** @type {Promise<Blob>} */
		const blob = readStorageEstimate().then((storage) => {
			text = bundleText(storage ? { storage } : {});
			return new Blob([text], { type: 'text/plain' });
		});
		/** @type {Promise<void>} */
		let written;
		try {
			const Item = /** @type {any} */ (globalThis).ClipboardItem;
			written = navigator.clipboard.write([new Item({ 'text/plain': blob })]);
		} catch (error) {
			written = Promise.reject(error);
		}
		return Promise.resolve(written).then(
			() => true,
			// refused (no focus, a browser that wants a Blob not a promise): the plain write, then the textarea
			async () => {
				const late = text ?? (await blob.then(() => /** @type {string} */ (text)).catch(() => bundleText(cachedStorage())));
				try {
					await navigator.clipboard.writeText(late);
					return true;
				} catch {
					return copyThroughTextarea(late);
				}
			}
		);
	}
	// no ClipboardItem: the cached figure, and writeText before anything is awaited
	text = bundleText(cachedStorage());
	void readStorageEstimate(); // fresher for the next copy
	/** @type {Promise<void>} */
	let written;
	try {
		written = navigator.clipboard.writeText(text);
	} catch (error) {
		written = Promise.reject(error);
	}
	const sure = /** @type {string} */ (text);
	return Promise.resolve(written).then(
		() => true,
		() => copyThroughTextarea(sure)
	);
}

/**
 * Does an uncaught error earn the "Something went wrong" toast? The browser's own benign
 * warnings (ResizeObserver loop, cross-origin "Script error.", an interrupted play()) do not:
 * the SAME list the error reports skip (errorReportCore's IGNORE), so the two never disagree.
 * The line still goes into the ring, so Copy diagnostics keeps it.
 * 110: nor does a lazy chunk that will not load ("Unable to preload CSS …" after a deploy): that IS the stale-deploy
 * case, and chunkReload's sticky "A new version is ready – Reload" notice says it (the error report still files it).
 * @param {string} message
 */
export function toastsUncaught(message) {
	return !ignoredMessage(message) && !CHUNK_LOAD_RE.test(message);
}

/**
 * Install the global capture. Idempotent, and safe to call before anything else in
 * App.svelte's onMount — it is the first thing that runs there precisely so that a
 * failure DURING boot is already being recorded.
 *
 * The console shim is PROD-ONLY: it tees `console.log/warn/error` into the ring so the
 * 135 legacy call sites are covered before they are migrated one by one, while a
 * developer's console keeps its exact line numbers and object inspection in dev.
 */
export function startDiagnostics() {
	if (started || typeof window === 'undefined') return;
	started = true;

	window.addEventListener('error', (event) => {
		// `event.error` is absent for a resource load failure, where `message` still is not
		const message = event.error?.message ?? event.message ?? 'unknown error';
		const where = event.filename ? ` (${event.filename}:${event.lineno}:${event.colno})` : '';
		log('error', 'window', message + where, event.error?.stack);
		if (toastsUncaught(message)) lastUncaught.set({ message, at: Date.now() });
	});

	window.addEventListener('unhandledrejection', (event) => {
		const reason = /** @type {any} */ (event).reason;
		// 54i b: a non-Error reason is named by constructor + a safe JSON (errorReportCore, a leaf)
		const message = describeReason(reason).message || 'unknown rejection';
		log('error', 'promise', message, reason?.stack);
		if (toastsUncaught(message)) lastUncaught.set({ message, at: Date.now() });
	});

	if (!IS_DEV) {
		realConsole = { log: console.log, warn: console.warn, error: console.error };
		/** @param {Entry['level']} level @param {(...args: any[]) => void} original */
		const tee = (level, original) =>
			/** @param {any[]} args */
			(...args) => {
				try {
					log(level, 'console', args.map((a) => (typeof a === 'string' ? a : briefly(a) ?? '')).join(' '));
				} catch {
					/* never let logging break the thing that logged */
				}
				original.apply(console, args);
			};
		console.log = tee('info', realConsole.log);
		console.warn = tee('warn', realConsole.warn);
		console.error = tee('error', realConsole.error);
	}

	log('info', 'app', 'started ' + APP_VERSION + ' (' + COMMIT_SHA + ')');
}
