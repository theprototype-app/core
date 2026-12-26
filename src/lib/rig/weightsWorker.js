// 57 M6 — the automatic-weights WORKER: weightsCore's heat diffusion off the main thread (a dense
// character is seconds of diffusion). One message each way, keyed by `id`:
//   in:  {id, op: 'heat'|'smooth', positions, index, bones?, joints?, weights?, steps?}
//   out: {id, joints, weights} | {id, error}     (typed arrays transferred)
//   in: {id, op: 'body', parts, bones, mouth, softness}  out: {id, body} | {id, error}   (bodyJob.js: a whole body as one)
//   in: {id, op: 'guess', parts, moved, forward, kind}  out: {id, guess}   (guessPoints.js, guessBird.js: where the joints probably are)
// It also cuts what breaks into pieces (breaking/breakPieces.js), up to seconds for a big wall: {id, job} in, {id, mesh} |
// {id, error} out. Two small jobs in one file, a worker of its own each time: the build has a ceiling of files.
import { cutUp } from '../breaking/cutUp.js';
import { bodyJob } from './bodyJob.js';
import { guessBody } from './guessBird.js';
import { heatWeights, smoothWeights } from './weightsCore.js';

self.onmessage = (/** @type {MessageEvent} */ event) => {
	const d = event.data ?? {};
	try {
		if (d.job) {
			const mesh = cutUp(d.job);
			return /** @type {any} */ (self).postMessage({ id: d.id, mesh }, [mesh.position.buffer, mesh.normal.buffer, mesh.uv.buffer, mesh.color.buffer]);
		}
		if (d.op === 'body') {
			const body = bodyJob(d);
			const buffers = new Set(body.parts.flatMap((p) => [p.skinIndex.buffer, p.skinWeight.buffer, ...Object.values(p.attributes).map((a) => a.array.buffer)]));
			return /** @type {any} */ (self).postMessage({ id: d.id, body }, [...buffers]);
		}
		if (d.op === 'guess') return /** @type {any} */ (self).postMessage({ id: d.id, guess: guessBody(d.parts, { moved: d.moved, forward: d.forward, kind: d.kind }) });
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
