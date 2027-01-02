// A coat grown off the main thread (furGrow.js). Out first: { up }. In: { job }, one at a time. Out: { grown } or { error }.
import { buffersOf, growShared } from './furGrow.js';

self.onmessage = (/** @type {MessageEvent} */ e) => {
	try {
		const grown = growShared(e.data.job);
		self.postMessage({ grown }, { transfer: buffersOf(grown) });
	} catch (error) {
		self.postMessage({ error: String(/** @type {any} */ (error)?.message ?? error).slice(0, 300) });
	}
};
self.postMessage({ up: true });
