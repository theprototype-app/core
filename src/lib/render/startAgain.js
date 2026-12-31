// THE MAIN VIEW'S SECOND CHANCE. A graphics card that is full can take the WebGL context away in the moment it is given:
// three then reads null and throws, inside <Canvas> or a moment later in the composer, and the whole page was the card "This page did not load". Once, a
// moment later and on a new canvas, it is tried again (components/MainCanvas.svelte); the second failure is what it was.

/** long enough for the card to take back what the first try held */
export const AGAIN_MS = 500;

/** what three got of the context goes back first @param {any} canvas */
function giveBack(canvas) {
	try {
		canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
	} catch {
		/* there was none */
	}
}

/** the start of this page's main view: Outline.svelte says when its composer stands @type {{ stands: () => void, failed: () => boolean } | null} */
let main = null;
/** the main view's composer stands (components/Outline.svelte): from here an error is not the start's any more */
export const mainViewStands = () => main?.stands();
/** the main view's start failed and it is not there (yet): it starts again, or the card "This page did not load" is up */
export const mainViewFailed = () => !!main?.failed();

/**
 * A start is up when its composer stands, not when its renderer is made: a context lost between the two made the
 * renderer and then threw in the composer ("alpha" of null), and the second chance missed it.
 * @param {(canvas: HTMLCanvasElement) => any} create makes the renderer, or throws
 */
export function startAgain(create) {
	let failed = 0;
	let up = false;
	/** a renderer is made and its composer does not stand yet @type {any} */
	let starting = null;
	/** @type {any} */
	let timer = 0;
	const start = {
		/** @param {HTMLCanvasElement} canvas */
		create(canvas) {
			try {
				const renderer = create(canvas);
				starting = canvas;
				return renderer;
			} catch (e) {
				failed++;
				giveBack(canvas);
				throw e;
			}
		},
		stands() {
			up = true;
			starting = null;
		},
		failed: () => !up && failed > 0,
		/** the boundary's handler, only for the first failed start: without one an error goes where it went before
		 * @returns {((error: unknown, reset: () => void) => void) | undefined} */
		get onerror() {
			if (up || failed + (starting ? 1 : 0) !== 1) return undefined;
			return (_error, reset) => {
				if (starting) {
					failed++;
					giveBack(starting);
					starting = null;
				}
				timer = setTimeout(reset, AGAIN_MS);
			};
		},
		stop: () => {
			clearTimeout(timer);
			if (main === start) main = null;
		}
	};
	main = start;
	return start;
}
