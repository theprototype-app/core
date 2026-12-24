// A coat grown off the main thread (furGrow.js). In: { id, job }. Out: { id, grown } or { id, error }.
import { buffersOf, growAll } from './furGrow.js';

self.onmessage = (/** @type {MessageEvent} */ e) => {
	try {
		const grown = growAll(e.data.job);
		self.postMessage({ id: e.data.id, grown }, { transfer: buffersOf(grown) });
	} catch (error) {
		self.postMessage({ id: e.data.id, error: String(/** @type {any} */ (error)?.message ?? error) });
	}
};
