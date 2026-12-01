// 107b-int-3 (claude:9 on #688): files find's runner. A literal find runs on the main thread (escaped, linear); a REGEX
// runs in a blob Worker (findWorkerSource: no build file of its own) terminated at FIND_TIME_MS in all. Imports only
// filesCore, so the unit test reaches it with no app stores.
import { findInSources, findWorkerSource, FIND_TIME_MS } from './filesCore.js';

/** the regex find's Worker (a blob of findWorkerSource: no build file of its own). Unit tests swap it. */
const realFindWorker = () => {
	const url = URL.createObjectURL(new Blob([findWorkerSource()], { type: 'text/javascript' }));
	return { worker: /** @type {any} */ (new Worker(url)), done: () => URL.revokeObjectURL(url) };
};
let makeFindWorker = realFindWorker;

/**
 * 107b-int-3 (claude:9 on #688): a literal find runs here (escaped, linear); a REGEX runs in a Worker that is
 * terminated at FIND_TIME_MS in all, so no pattern can freeze the person's tab. `stopped` = it was cut off.
 * @param {{key: string, title: string, code: string}[]} sources @param {string} query @param {any} opts
 * @returns {Promise<any>}
 */
export function findRun(sources, query, opts) {
	if (!opts.regex) return Promise.resolve(findInSources(sources, query, opts));
	/** @type {{worker: any, done: () => void}} */
	let made;
	try {
		made = makeFindWorker();
	} catch {
		return Promise.resolve({ results: [], total: 0, capped: false, stopped: true });
	}
	return new Promise((resolve) => {
		let settled = false;
		const end = (/** @type {any} */ r) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			try {
				made.worker.terminate();
			} catch {}
			made.done();
			resolve(r);
		};
		const timer = setTimeout(() => end({ results: [], total: 0, capped: false, stopped: true }), FIND_TIME_MS);
		made.worker.onmessage = (/** @type {any} */ e) => end(e.data);
		made.worker.onerror = () => end({ results: [], total: 0, capped: false, stopped: true });
		made.worker.postMessage({ sources, query, opts });
	});
}

/** unit: swap the Worker maker; null = the real one @param {(() => {worker: any, done: () => void}) | null} fn */
export function setFindWorkerForTest(fn) {
	makeFindWorker = fn ?? realFindWorker;
}
