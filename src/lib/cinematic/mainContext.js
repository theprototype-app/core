// 100 C1 — THE WEBGL HALF OF THE SWITCH (lazy: loaded with the Cinematic view). The main WebGL context is lost
// and restored ON PURPOSE; render/view.js (the boot seam) remembers that so Scene.svelte does not report it.
import { setMainReleased, mainContext } from '../render/view.js';
import { endCompiles, closeCompiles } from '../render/compile.js';

/** @param {EventTarget} el @param {string} type @param {number} ms */
function once(el, type, ms) {
	return new Promise((resolve) => {
		const t = setTimeout(() => (el.removeEventListener(type, on), resolve(false)), ms);
		const on = () => (clearTimeout(t), el.removeEventListener(type, on), resolve(true));
		el.addEventListener(type, on);
	});
}

/**
 * Release the main WebGL renderer's GPU state: render lists dropped, the context lost on purpose
 * (every GL object goes with it). three keeps its JS state; `restoreMainContext` brings it back.
 * @param {any} renderer @param {number} [ms]
 */
export async function releaseMainContext(renderer, ms = 10000) {
	setMainReleased(true);
	const canvas = renderer.domElement;
	// a lost context answers null here, and an effect or tone pass made meanwhile threw on it: the picture stood still
	const gl = renderer.getContext?.(), attributes = gl?.getContextAttributes?.();
	if (attributes) gl.getContextAttributes = () => attributes;
	const lost = once(canvas, 'webglcontextlost', ms);
	renderer.renderLists?.dispose?.();
	renderer.forceContextLoss();
	const ok = await lost;
	// a TASK after the event: a loss nobody default-prevented cannot be restored, and the other
	// listeners (three's, Scene.svelte's) run after ours resolved
	await new Promise((resolve) => setTimeout(resolve, 0));
	return ok;
}

/** @param {any} renderer @param {number} [ms] */
export async function restoreMainContext(renderer, ms = 10000) {
	const canvas = renderer.domElement;
	const restored = once(canvas, 'webglcontextrestored', ms);
	try {
		renderer.forceContextRestore();
		return await restored;
	} finally {
		// the context's own answer again, but not before it is back (until then it answers null), and also when it does not come back
		delete renderer.getContext?.()?.getContextAttributes;
		setMainReleased(false);
	}
}

/**
 * WebGPU has no 8 or 16 bit whole numbers, so three swaps such an array (the bone numbers of every rigged model) for a 32 bit
 * one ON THE ATTRIBUTE. WebGL reads 32 bit ones as integers, its shader wants floats, and the draw is refused: the model was
 * gone after leaving the view. Call it once the renderer is ready; the answer gives every swapped array its own kind back.
 * @param {any} renderer three's WebGPURenderer @returns {() => number} how many were given back
 */
export function rememberArrays(renderer) {
	const utils = renderer.backend?.attributeUtils;
	if (!utils?.createAttribute) return () => 0;
	/** @type {Map<WeakRef<any>, any>} */
	const swapped = new Map();
	// a duplicate or a snapshot made while the view is on is made with the array's own kind: nothing else would ever
	// give it back (a copied character was gone after leaving, a saved one after loading)
	const keepKind = (/** @type {any} */ a, /** @type {any} */ Kind) => {
		const { clone, toJSON } = a;
		a.clone = function (/** @type {any[]} */ ...args) {
			const copy = clone.apply(this, args);
			if (copy.isBufferAttribute && copy.array.constructor !== Kind) copy.array = new Kind(copy.array);
			return copy;
		};
		a.toJSON = function (/** @type {any[]} */ ...args) {
			const json = toJSON.apply(this, args);
			return json.type === this.array.constructor.name ? { ...json, type: Kind.name } : json;
		};
	};
	const create = utils.createAttribute;
	utils.createAttribute = function (/** @type {any} */ attribute, /** @type {any[]} */ ...rest) {
		const own = attribute.isInterleavedBufferAttribute ? attribute.data : attribute;
		const Kind = own.array?.constructor;
		const out = create.call(this, attribute, ...rest);
		if (own.array?.constructor !== Kind && own.array?.BYTES_PER_ELEMENT > Kind.BYTES_PER_ELEMENT) {
			swapped.set(new WeakRef(own), Kind);
			keepKind(attribute, Kind);
		}
		return out;
	};
	return () => {
		let n = 0;
		for (const [ref, Kind] of swapped) {
			const own = ref.deref();
			if (!own) continue;
			delete own.clone;
			delete own.toJSON;
			if (own.array.constructor !== Kind) (own.array = new Kind(own.array)), n++; // a copy, so what was edited in the view stays
		}
		swapped.clear();
		return n;
	};
}

/**
 * A start that fails while its programs still compile: three goes on through the scene one object at a time, also after the
 * renderer is disposed, and marks the sky's own texture (back in the scene by then) as new. It lives only on the graphics
 * card, so the standard view has nothing to upload and threw on every frame. So the compile ends at the object it is at, and
 * the scene is given back after that. @param {any} renderer three's WebGPURenderer @param {Promise<any> | null | undefined} compiling
 * @param {number} [ms] the longest wait @returns {Promise<void>}
 */
export async function stopCompile(renderer, compiling, ms = 5000) {
	endCompiles(renderer);
	if (!compiling) return;
	if (renderer._nodes?.getForRenderAsync) renderer._nodes.getForRenderAsync = () => Promise.reject(new Error('the view is off'));
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let timer;
	await Promise.race([compiling.catch(() => {}), new Promise((resolve) => (timer = setTimeout(resolve, ms)))]);
	clearTimeout(timer);
	closeCompiles(renderer); // not ended in that time (a card that does not answer): the scene bracket it opened is closed here
}

/** how often a start's wait looks at the clock; a longer gap between two looks is a tab or a computer that slept, and is not counted */
const LOOK_MS = 1000;

/** how often a waiting start asks the graphics process for an answer */
const WAKE_MS = 100;
/** how long a start waits for its programs without any answer before it asks: a read then holds the page until they are built */
export const WAKE_PROGRAMS_MS = 2000;

/**
 * Keep the graphics process answering while a start waits for it. On a Mac, a start that follows an off (the WebGL context given
 * back, then lost again) got its WebGPU answers only at the browser's own marks, 5 s and 20 s later, or never: the adapter, the
 * device and every program waited. A read that must be answered now (one pixel of an own 1x1 WebGL canvas, every 100 ms) makes
 * the process hand the waiting answers over. A flush, a draw or a read into a buffer that is fetched later does not do it. But
 * such a read also waits for every program the card is building (2 s and more for new ones, the page stands still), so: only in a
 * start after an off, at once only while nothing is built (`from(0)`: adapter, device), else after a time without any answer
 * (`from(ms)`), and an answer begins that time again. Only in Chromium on a Mac, the one place this was seen and the repair was
 * proven. Safari, iPhone and iPad (which calls itself a Mac, but has a touch screen) only after a proof of their own.
 * @param {{ afterOff?: boolean, nav?: any, doc?: any }} [o]
 * @returns {{ from: (ms: number) => void, answered: () => void, rest: () => void, end: () => void }} `rest` = nothing is waited
 *   for just now; `end` also gives the small context back
 */
export function wakeGraphics(o = {}) {
	const doc = o.doc ?? (typeof document !== 'undefined' ? document : null);
	const nav = o.nav ?? (typeof navigator !== 'undefined' ? navigator : null);
	const here = !!o.afterOff && !!doc && /^Mac/.test(nav?.platform) && !(nav.maxTouchPoints > 1) && /Chrome\//.test(nav.userAgent);
	/** the small context, made at the first read; null = none is given @type {any} */
	let gl;
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let timer;
	let quiet = 0;
	const pixel = new Uint8Array(4);
	const read = () => {
		if (gl === undefined) {
			try {
				const canvas = doc.createElement('canvas');
				canvas.width = canvas.height = 1;
				gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
			} catch {
				gl = null;
			}
		}
		if (!gl || gl.isContextLost()) return;
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
		next(WAKE_MS);
	};
	const next = (/** @type {number} */ ms) => void (timer = setTimeout(read, ms));
	const rest = () => (clearTimeout(timer), (timer = undefined));
	const from = (/** @type {number} */ ms) => {
		rest();
		quiet = ms;
		if (here) next(ms);
	};
	return {
		from,
		answered: () => void (timer !== undefined && from(quiet)),
		rest,
		end() {
			rest();
			gl?.getExtension('WEBGL_lose_context')?.loseContext();
			gl = null; // a second call has nothing left to give back
		}
	};
}

/**
 * What a start waits for (the card's own start, its programs) ends in one of three ways: with its own answer, with 'off' = the view
 * was switched off meanwhile, or with 'late' = `ms` went by without any answer of the card. A graphics process that is stuck never
 * answers: the view stood at "entering" for good, and the off switch waited behind it. The time is time WITHOUT AN ANSWER: every
 * program the card hands back (`answered`) starts it again, so a slow phone with a big scene still comes up. Time in a hidden tab
 * does not count (the browser slows a hidden page down by itself).
 * @param {number} ms @param {{ hidden?: () => boolean }} [o]
 * @returns {{ stop: () => void, answered: () => void, wait: (p: any) => Promise<any> }}
 */
export function startWaits(ms, o = {}) {
	const hidden = o.hidden ?? (() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
	let stop = () => {};
	const stopped = new Promise((resolve) => (stop = () => resolve('off')));
	let left = ms;
	/** when the time left was last counted (an answer starts the count from its own moment) */
	let at = Date.now();
	return {
		stop,
		answered: () => void ((left = ms), (at = Date.now())),
		async wait(p) {
			/** @type {ReturnType<typeof setTimeout> | undefined} */
			let timer;
			left = ms;
			at = Date.now();
			const late = new Promise((resolve) => {
				const look = () => {
					const gone = Date.now() - at;
					at += gone;
					if (!hidden() && gone <= LOOK_MS * 3) left -= gone;
					if (left <= 0) resolve('late');
					else timer = setTimeout(look, Math.min(LOOK_MS, left));
				};
				timer = setTimeout(look, Math.min(LOOK_MS, left));
			});
			try {
				return await Promise.race([p, stopped, late]);
			} finally {
				clearTimeout(timer);
			}
		}
	};
}

/**
 * What hears that somebody waits for the context: one at a time, and as long as somebody waits. A second sky picked while the view is
 * just coming back waits for a context that went again in the middle of that start. @param {() => Promise<boolean>} round gives the
 * context back once and starts the view again; false = the view is not on @param {(e: any) => void} failed @returns {() => Promise<void>}
 */
export function askOnce(round, failed) {
	let giving = false;
	return async () => {
		if (giving) return;
		giving = true;
		try {
			while (mainContext.waits && (await round()));
		} catch (e) {
			failed(e);
		} finally {
			giving = false;
		}
	};
}

/** until no job is left on the main WebGL context, at most `ms` @param {number} [ms] @param {() => boolean} [wanted] stop waiting when not */
export async function contextIdle(ms = 8000, wanted = () => true) {
	const end = Date.now() + ms;
	while (mainContext.jobs && wanted() && Date.now() < end) await new Promise((resolve) => setTimeout(resolve, 30));
}
