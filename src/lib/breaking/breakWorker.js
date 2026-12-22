// Cutting takes up to a second for a big wall: off the main thread. {id, job} in, {id, mesh | error} out.
import { cutUp } from './cutUp.js';

self.onmessage = (/** @type {MessageEvent} */ event) => {
	const { id, job } = event.data ?? {};
	try {
		const mesh = cutUp(job);
		/** @type {any} */ (self).postMessage({ id, mesh }, [mesh.position.buffer, mesh.normal.buffer, mesh.uv.buffer, mesh.color.buffer]);
	} catch (error) {
		/** @type {any} */ (self).postMessage({ id, error: String(/** @type {any} */ (error)?.message ?? error) });
	}
};
