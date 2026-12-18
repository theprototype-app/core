// bake-ao-normal: one band of rows of a mesh bake (meshBakeCore bakeMeshMaps), off the main thread.
// In: {source, target, size, want, distance, aoDistance, samples, flipY, rows}. Out: {progress} messages, then the
// result (its images transferred), or {error}.
import { bakeMeshMaps } from './meshBakeCore.js';

self.onmessage = async (/** @type {MessageEvent} */ e) => {
	try {
		let last = 0;
		const result = await bakeMeshMaps({
			...e.data,
			progress: (/** @type {number} */ done) => {
				if (done - last < 0.02) return;
				last = done;
				self.postMessage({ progress: done });
			}
		});
		/** @type {Transferable[]} */
		const transfer = [];
		if (result.normal) transfer.push(result.normal.buffer);
		if (result.ao) transfer.push(result.ao.buffer);
		self.postMessage({ result }, { transfer });
	} catch (error) {
		self.postMessage({ error: String(/** @type {any} */ (error)?.message ?? error) });
	}
};
