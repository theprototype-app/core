// 57 M6 — the automatic-weights WORKER: weightsCore's heat diffusion off the main thread (a dense
// character is seconds of diffusion). One message each way, keyed by `id`:
//   in:  {id, op: 'heat'|'smooth', positions, index, bones?, joints?, weights?, steps?}
//   out: {id, joints, weights} | {id, error}     (typed arrays transferred)
// It also cuts what breaks into pieces (breaking/breakPieces.js), up to seconds for a big wall: {id, job} in, {id, mesh} |
// {id, error} out. Two small jobs in one file, a worker of its own each time: the build has a ceiling of files.
import { cutUp } from '../breaking/cutUp.js';
import { heatWeights, smoothWeights } from './weightsCore.js';

self.onmessage = (/** @type {MessageEvent} */ event) => {
	const d = event.data ?? {};
	try {
		if (d.job) {
			const mesh = cutUp(d.job);
			return /** @type {any} */ (self).postMessage({ id: d.id, mesh }, [mesh.position.buffer, mesh.normal.buffer, mesh.uv.buffer, mesh.color.buffer]);
		}
		const mesh = { positions: d.positions, index: d.index ?? null };
		const out =
			d.op === 'smooth'
				? smoothWeights(mesh, d.joints, d.weights, { steps: d.steps })
				: heatWeights(mesh, d.bones, { steps: d.steps });
		/** @type {any} */ (self).postMessage({ id: d.id, joints: out.joints, weights: out.weights }, [
			out.joints.buffer,
			out.weights.buffer
		]);
	} catch (error) {
		/** @type {any} */ (self).postMessage({
			id: d.id,
			error: String(/** @type {any} */ (error)?.message ?? error)
		});
	}
};
