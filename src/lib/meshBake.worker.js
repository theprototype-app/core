// bake-ao-normal: one band of rows of a mesh bake (meshBakeCore bakeMeshMaps), off the main thread.
// In: {source, target, size, want, distance, aoDistance, samples, flipY, rows}. Out: {progress} messages, then the
// result (its images transferred), or {error}. {vertices: true, target, near, samples, aoDistance}: bakeVertexAo.
// {drape: true, target, near, ground, pins, weight, stiffness, thickness, seconds}: drapeCore drapeCloth.
// {relief: plan, flipY, invertGreen}: reliefCore reliefNormals.
import { reliefNormals } from './reliefCore.js';
import { drapeCloth } from './drapeCore.js';
import { bakeMeshMaps, bakeVertexAo } from './meshBakeCore.js';

self.onmessage = async (/** @type {MessageEvent} */ e) => {
	try {
		if (e.data.relief) {
			const data = reliefNormals(e.data.relief, e.data);
			return self.postMessage({ result: { data } }, { transfer: [data.buffer] });
		}
		if (e.data.drape) {
			const result = drapeCloth(e.data);
			return 'error' in result ? self.postMessage({ error: result.error }) : self.postMessage({ result }, { transfer: [result.position.buffer] });
		}
		if (e.data.vertices) {
			const result = bakeVertexAo(e.data);
			return self.postMessage({ result }, { transfer: [result.open.buffer] });
		}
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
