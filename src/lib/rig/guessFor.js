// "Add skeleton", first step: guess the joints of a still model in the scene (guessPoints.js and guessBird.js do it, in the weights worker).
// Changes nothing. Loaded on demand by the window that asks.
import { bonesBlocker, objectOf, tooBig } from './bonesBuild.js';
import { copiesOf, sourcesOf } from './bonesCopies.js';
import { parkAnimatedAtBase } from '../flowRuntime';
export { UNSURE, POINT_ORDER, landmarksOf } from './guessPoints.js';
export { BIRD_POINTS as BIRD_ORDER } from './bird.js';

/** the longest one guess may take */
const LONGEST = 30000;
/** ends the guess that is being made @type {(() => void) | null} */
let endOlder = null;

/**
 * The points of `uuid` in its OWN space, each with how sure it is. A newer call ends an older one, which answers {stale: true}.
 * @param {string} uuid @param {{moved?: Record<string, number[]>, forward?: number[], kind?: 'four-legs' | 'bird'}} [opts] what the person has placed stays where it is; kind: without it the shape decides
 * @returns {Promise<ReturnType<typeof import('./guessBird.js').guessBody> | {ok: false, error: string, stale?: boolean}>}
 */
export async function guessFor(uuid, opts = {}) {
	const root = objectOf(uuid);
	if (!root) return { ok: false, error: 'That object is no longer in the scene.' };
	// said now, not after the person has placed every point
	const why = bonesBlocker(root) || tooBig(sourcesOf(root).map((o) => ({ geo: o.geometry, material: o.material })));
	if (why) return { ok: false, error: why };
	endOlder?.();
	const unpark = parkAnimatedAtBase();
	/** @type {{positions: Float32Array, index: Uint32Array | null}[]} */
	let parts;
	try {
		parts = copiesOf(root).map(({ geo }) => {
			const p = geo.attributes.position;
			return { positions: Float32Array.from({ length: p.count * 3 }, (_, i) => p.getComponent(Math.floor(i / 3), i % 3)), index: geo.index ? Uint32Array.from(geo.index.array) : null };
		});
	} finally {
		unpark();
	}
	return new Promise((resolve) => {
		const w = new Worker(new URL('./weightsWorker.js', import.meta.url), { type: 'module' });
		const end = (/** @type {any} */ answer) => {
			clearTimeout(timer);
			w.terminate();
			if (endOlder === older) endOlder = null;
			resolve(answer);
		};
		const older = () => end({ ok: false, error: 'A newer guess took over.', stale: true });
		const timer = setTimeout(() => end({ ok: false, error: 'Guessing the points took too long: simplify the model first, or place them yourself.' }), LONGEST);
		endOlder = older;
		w.onmessage = (e) => end(e.data?.guess ?? { ok: false, error: 'Could not read the shape: ' + String(e.data?.error ?? 'no answer') });
		w.onerror = () => end({ ok: false, error: 'Could not read the shape: the worker stopped.' });
		w.postMessage({ op: 'guess', id: 1, parts, moved: opts.moved, forward: opts.forward, kind: opts.kind }, parts.flatMap((p) => [p.positions.buffer, ...(p.index ? [p.index.buffer] : [])]));
	});
}
