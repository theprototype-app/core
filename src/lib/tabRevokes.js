// ONE PRESS, EVERY OPEN TAB. "Always" answers are stored and read fresh; "This session" and "1 hour" live in each page's
// own memory. The tab with the press says what was taken back and every other tab drops its own copy. A message can
// only take away, never allow.
import { storageIsolated } from './safeStorage.js';

/** @type {Map<string, Set<(what: any) => void>>} */
const listeners = new Map();
/** @type {BroadcastChannel | null | undefined} */
let channel;

function open() {
	if (channel !== undefined) return channel;
	channel = null;
	// a "Test with players" frame keeps its answers to itself
	if (storageIsolated || typeof BroadcastChannel === 'undefined') return channel;
	try {
		channel = new BroadcastChannel('tp-revokes');
		/** @type {any} */ (channel).unref?.();
		channel.onmessage = (e) => {
			for (const fn of listeners.get(e.data?.topic) ?? [])
				try {
					fn(e.data.what);
				} catch (error) {
					console.error('revoke listener threw', error);
				}
		};
	} catch {
		/* no channel in this browser: each tab ends its own */
	}
	return channel;
}

/** the person took something back here @param {string} topic @param {any} [what] plain data */
export function sayRevoked(topic, what) {
	try {
		open()?.postMessage({ topic, what });
	} catch {
		/* a closing page */
	}
}

/** another tab's person took something back @param {string} topic @param {(what: any) => void} fn must only take away */
export function onRevoked(topic, fn) {
	const set = listeners.get(topic) ?? new Set();
	listeners.set(topic, set.add(fn));
	open();
}
