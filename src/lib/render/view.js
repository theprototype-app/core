// 100 C1 — WHO DRAWS THE MAIN VIEW (a boot-path leaf: no imports).
//
// Normally the WebGL renderer draws the main view: Outline.svelte's render task runs the composer.
// While the Cinematic view is on ($lib/cinematic, a lazy chunk), a WebGPU renderer draws the SAME
// live scene on its own canvas, and the WebGL renderer's context is RELEASED (one renderer in GPU
// memory at a time). Everything the boot path needs to know about that lives here:
//   · `viewOwnsFrame()` / `drawView(delta)`: the render task hands its frame to the other renderer
//     (threlte's scheduler keeps running: flows, physics, gizmos, the recorder's stages);
//   · `frameCanvas(renderer)` / `frameCount(renderer)`: the canvas a frame lands on and a counter
//     that moves once per drawn frame, for whoever copies frames (video export, the moment buffer);
//   · `mainContextReleased()`: the WebGL half of the switch loses and restores the context ON PURPOSE
//     (cinematic/mainContext.js, lazy); Scene.svelte's loss handler asks this and does not report a
//     lost 3D view for it;
//   · `setViewSelection` / `viewSelection()`: the outlined objects (Outline.svelte owns the sets).

/** @type {{ draw: ((delta: number) => void) | null, canvas: HTMLCanvasElement | null, renderer: any, frames: number, released: boolean, selection: (() => { selected: any[], locked: any[] }) | null }} */
const owner = { draw: null, canvas: null, renderer: null, frames: 0, released: false, selection: null };

/** what in the scene is too fine to draw without samples: fur says how many the composer takes while a coat is out */
export const fine = {
	samples: 0,
	/** when head hair was last drawn on a computer, at any size: it needs samples too (performance.now(); hair/hairStrands.js). Its corner shadows stay as they are */
	headAt: -1e9,
	/** this picture's corner shadows ask head hair to mark its pixels: half in alpha, whole again after them (n8aoHalfRes.js spareHair) */
	marks: false,
	/** and some hair did */
	hair: false,
	/** long hair is there and has its programs made for other lights: the last picture stays till then (hair/hairRuntime.js)
	 * @type {null | ((renderer: any, scene: any, camera: any, target: any) => boolean)} */
	wait: null,
	/** how many heads' programs are being made beside the drawing */
	making: 0
};

/** how long after its last picture head hair still asks for samples: a passing head must not switch them to and fro */
const HEAD_LINGER = 2000;
/** the samples this picture is drawn with: fur's, or head hair's. A machine the quality governor has already taken resolution from (`slow`) draws head hair without them @param {number} [now] @param {boolean} [slow] */
export const samplesNow = (now = performance.now(), slow = false) => Math.max(fine.samples, !slow && now - fine.headAt < HEAD_LINGER ? 4 : 0);

/** is a picture of the main view being drawn right now (Outline.svelte's render task runs inside `asPicture`): lightSet.js answers that one with the lights it has programs for */
export const picture = { drawing: false };
/** @template {any[]} A @param {(...a: A) => void} f @returns {(...a: A) => void} */
export const asPicture = (f) => (...a) => {
	picture.drawing = true;
	try {
		f(...a);
	} finally {
		picture.drawing = false;
	}
};

/** is another renderer drawing the main view right now? */
export function viewOwnsFrame() {
	return owner.draw !== null;
}

/** the render task's frame, drawn by the view's renderer @param {number} delta */
export function drawView(delta) {
	if (!owner.draw) return;
	owner.draw(delta);
	owner.frames++;
}

/**
 * Hand the main view to another renderer (null gives it back).
 * @param {{ draw: (delta: number) => void, canvas: HTMLCanvasElement, renderer?: any } | null} o
 */
export function setViewOwner(o) {
	owner.draw = o?.draw ?? null;
	owner.canvas = o?.canvas ?? null;
	owner.renderer = o?.renderer ?? null;
}

/** the renderer that draws the main view's frames (films read its canvas) @param {any} renderer the WebGL main renderer */
export function frameRenderer(renderer) {
	return owner.draw ? owner.renderer : renderer;
}

/** the canvas the main view's frames land on @param {any} renderer the WebGL main renderer */
export function frameCanvas(renderer) {
	return owner.draw && owner.canvas ? owner.canvas : (renderer?.domElement ?? null);
}

/** a number that moves once per drawn main-view frame @param {any} renderer the WebGL main renderer */
export function frameCount(renderer) {
	return owner.draw ? -1 - owner.frames : (renderer?.info?.render?.frame ?? 0);
}

/** was the main WebGL context lost on purpose (the view switch), not by the browser? */
export function mainContextReleased() {
	return owner.released;
}

/** a saved scene's picture, made just before the save while the main context is away (cinematic/pictures.js) @type {{ url: string, at: number } | null} */
let thumbnail = null;
/** @param {string | null} url */
export function keepThumbnail(url) {
	thumbnail = url ? { url, at: Date.now() } : null;
}
/** the one made a moment ago, or null @param {number} [ms] */
export const keptThumbnail = (ms = 5000) => (thumbnail && Date.now() - thumbnail.at < ms ? thumbnail.url : null);

/** Before a save that carries a picture. Null = nothing to wait for, the save goes on at once. @returns {Promise<void> | null} */
export function thumbnailFirst() {
	return owner.released ? import('../cinematic/pictures.js').then((m) => m.makeThumbnail()) : null;
}

/** the switch marks the WebGL context's loss as deliberate (cinematic/mainContext.js) @param {boolean} on */
export function setMainReleased(on) {
	owner.released = on;
	if (on) return void mainContext.lost?.();
	mainContext.back?.();
	mainContext.back = mainContext.waits = null;
}

/** the main WebGL context while the Cinematic view has let it go. `ask` = that view hears that somebody needs it, `lost` = what was kept
 * on it is gone: forget it here, `jobs` = how many still work on it (cinematic/mainContext.js contextIdle)
 * @type {{ ask?: (() => void) | null, lost?: (() => void) | null, waits?: Promise<void> | null, back?: (() => void) | null, jobs: number }} */
export const mainContext = { jobs: 0 };

/** wait here right before drawing with the main WebGL renderer: at once while it has its context, else until it is back */
export async function mainContextBack() {
	while (owner.released) {
		mainContext.waits ??= new Promise((resolve) => (mainContext.back = resolve));
		mainContext.ask?.(); // every one that waits asks: the view hears it once (cinematic/mainContext.js askOnce)
		await mainContext.waits;
	}
}

/** a job made of several steps on that context: the view does not take it again in between @template T @param {Promise<T>} job @returns {Promise<T>} */
export function contextJob(job) {
	mainContext.jobs++;
	return job.finally(() => mainContext.jobs--);
}

/** @type {any[]} geometry disposals held while the view draws */
const heldDisposals = [];

/**
 * Dispose a geometry that may SHARE an interleaved buffer with live meshes (lodGroup's swap geometries).
 * Under the WebGPU renderer, disposing one geometry destroys the shared GPU buffer under every other mesh
 * using it (spike W1: "Buffer used in submit while destroyed", the kit walls vanish) — so while the view
 * draws, such a disposal waits until the WebGL renderer has the frame again.
 * @param {any} geometry
 */
export function disposeSharedGeometry(geometry) {
	if (owner.draw && geometry?.attributes && Object.values(geometry.attributes).some((a) => /** @type {any} */ (a)?.isInterleavedBufferAttribute)) {
		heldDisposals.push(geometry);
		return;
	}
	geometry?.dispose?.();
}

/** run the held disposals (the view gave the frame back) @returns {number} how many */
export function flushHeldDisposals() {
	const list = heldDisposals.splice(0);
	for (const g of list) g.dispose();
	return list.length;
}

/** Outline.svelte registers where the outlined objects are @param {(() => { selected: any[], locked: any[] }) | null} fn */
export function setViewSelection(fn) {
	owner.selection = fn;
}

/** the outlined objects right now */
export function viewSelection() {
	return owner.selection?.() ?? { selected: [], locked: [] };
}
