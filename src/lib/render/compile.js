// 101 L1a guard — off-frame program compiles go through the seam.
//
// three r186's WebGPURenderer.compileAsync() calls `targetScene.onBeforeRender` and NEVER
// `onAfterRender` (common/Renderer.js: the compile path opens the bracket, only a real render
// closes it). lod.js counts that bracket (`renderDepth`), so an unclosed one leaves every LOD swap
// geometry on its mesh for good: LOD frozen, every pack piece serializes in full, saves throw and
// later loads fail (roadmap 100 spike, finding L1a, fixed there in be48fc4d).
//
// WebGLRenderer.compile/compileAsync reach the scene hooks only through a nodes handler 1.x never
// sets, so today this is the plain call. The guard is for the next caller and the next renderer:
// it COUNTS the hooks the call actually made and closes only what stayed open, so a renderer that
// brackets correctly is left alone and one that opens twice is closed twice.
//
// ONE AT A TIME (prepare-at-once). three keeps ONE prepare state per WebGPU renderer (`_precompilationState`), and a
// preparation lets go of the thread between two programs: a second one started meanwhile took the first one's state,
// both ended in an error, and every program was made in the next picture instead (a stop of 0.4 to 1.2 s: several heads
// of hair at once, a head that comes while the view opens). So on that renderer they wait for each other here. What a
// caller sets up for its start (target, a hidden thing shown, a light let in) belongs in `around`: a start that waits
// runs inside it when its turn comes.
// CI (`npm run check:render-seam`) fails a `.compileAsync(` anywhere outside src/lib/render/.

/** the longest the next one waits for a preparation that does not end (a lost device) */
const TURN_MS = 8000;
/** the last preparation asked of a WebGPU renderer that still has some to do @type {WeakMap<any, Promise<any>>} */
const last = new WeakMap();
/** renderers that are going away: what still waits for its turn there is not started @type {WeakSet<any>} */
const ended = new WeakSet();
/** the scene brackets of the preparations that have not ended on a renderer @type {WeakMap<any, Set<() => void>>} */
const unclosed = new WeakMap();

/** the end of what is being prepared on this renderer, null = nothing is @param {any} renderer @returns {Promise<any> | null} */
export const compilesEnd = (renderer) => last.get(renderer) ?? null;
/** nothing that waits is started on this renderer any more @param {any} renderer */
export const endCompiles = (renderer) => void (renderer && ended.add(renderer));

/**
 * Compile `object`'s programs for `camera` without drawing a frame, then close any scene render
 * bracket the renderer left open. Resolves when the renderer's own compile resolves (rejects
 * with its error, after the bracket is closed). A renderer without compileAsync resolves at once.
 * @param {any} renderer a WebGLRenderer or WebGPURenderer
 * @param {any} object what to compile (a scene, a group, a mesh)
 * @param {any} camera
 * @param {any} [targetScene] the scene whose lights/environment apply (three's 3rd argument);
 *   its hooks are the ones the renderer calls. Defaults to `object`.
 * @param {(start: () => any) => any} [around] every start runs inside it, synchronously; not calling `start` = not wanted any more
 * @returns {Promise<{ closed: number }>} `closed` = how many brackets the guard closed
 */
export function compileAsync(renderer, object, camera, targetScene = null, around = (start) => start()) {
	if (!renderer?.compileAsync) return Promise.resolve({ closed: 0 });
	const run = () => compileNow(renderer, object, camera, targetScene, around);
	if (!renderer.isWebGPURenderer) return run();
	const before = last.get(renderer);
	const mine = before ? before.then(() => (ended.has(renderer) ? { closed: 0 } : run())) : run();
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let timer;
	const limit = () => new Promise((r) => (timer = setTimeout(r, TURN_MS)));
	// (its own time starts with its turn, not while it waits)
	const over = (before ?? Promise.resolve())
		.then(() => Promise.race([mine.catch(() => {}), limit()]))
		.then(() => {
			clearTimeout(timer);
			if (last.get(renderer) === over) last.delete(renderer);
		});
	last.set(renderer, over);
	return mine;
}

/** @param {any} renderer @param {any} object @param {any} camera @param {any} targetScene @param {(start: () => any) => any} around */
async function compileNow(renderer, object, camera, targetScene, around) {
	const scene = targetScene ?? object;
	const watch = watchSceneBracket(scene);
	let done = false;
	// once: by the compile's own end, or before it by a view that is left while the card does not answer
	const close = () => {
		if (done) return;
		done = true;
		unclosed.get(renderer)?.delete(close);
		watch.release();
		for (let i = 0; i < watch.open(); i++) scene.onAfterRender?.(renderer, scene, camera, null);
	};
	if (!unclosed.has(renderer)) unclosed.set(renderer, new Set());
	unclosed.get(renderer)?.add(close);
	try {
		await around(() => renderer.compileAsync(object, camera, targetScene ?? undefined));
	} finally {
		close();
	}
	return { closed: watch.open() };
}

/**
 * A graphics card that never answers a compile never reaches its end: the scene bracket three opened stayed open for good, and
 * what counts it (water, the subdivision view) drew its stand-in in the standard view from then on. The view that is left
 * closes it here; a compile that ends later closes nothing a second time. @param {any} renderer
 */
export function closeCompiles(renderer) {
	for (const close of [...(unclosed.get(renderer) ?? [])]) close();
}

/**
 * Wrap `scene.onBeforeRender` / `onAfterRender` with counters for the length of one call. Frames
 * drawn meanwhile open AND close their bracket (a render is synchronous), so the net count is
 * exactly what the compile left open. The originals are put back only if nobody replaced the
 * wrappers in the meantime (lod.js installs and uninstalls its hooks at runtime).
 * @param {any} scene
 */
export function watchSceneBracket(scene) {
	let before = 0;
	let after = 0;
	if (!scene || typeof scene !== 'object') return { open: () => 0, release() {} };
	const own = {
		before: Object.prototype.hasOwnProperty.call(scene, 'onBeforeRender'),
		after: Object.prototype.hasOwnProperty.call(scene, 'onAfterRender')
	};
	const orig = { before: scene.onBeforeRender, after: scene.onAfterRender };
	/** @this {any} @param {any[]} args */
	const wrapBefore = function (...args) {
		before++;
		return orig.before?.apply(this, args);
	};
	/** @this {any} @param {any[]} args */
	const wrapAfter = function (...args) {
		after++;
		return orig.after?.apply(this, args);
	};
	scene.onBeforeRender = wrapBefore;
	scene.onAfterRender = wrapAfter;
	return {
		open: () => Math.max(0, before - after),
		release() {
			if (scene.onBeforeRender === wrapBefore) {
				if (own.before) scene.onBeforeRender = orig.before;
				else delete scene.onBeforeRender;
			}
			if (scene.onAfterRender === wrapAfter) {
				if (own.after) scene.onAfterRender = orig.after;
				else delete scene.onAfterRender;
			}
		}
	};
}
