// THE MAIN VIEW'S SECOND CHANCE. A graphics card that is full can take the WebGL context away in the moment it is given:
// three then reads null and throws, inside <Canvas>, and the whole page was the card "This page did not load". Once, a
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

/** @param {(canvas: HTMLCanvasElement) => any} create makes the renderer, or throws */
export function startAgain(create) {
	let failed = 0;
	let up = false;
	/** @type {any} */
	let timer = 0;
	return {
		/** @param {HTMLCanvasElement} canvas */
		create(canvas) {
			try {
				const renderer = create(canvas);
				up = true;
				return renderer;
			} catch (e) {
				failed++;
				giveBack(canvas);
				throw e;
			}
		},
		/** the boundary's handler, only for the first failed start: without one an error goes where it went before
		 * @returns {((error: unknown, reset: () => void) => void) | undefined} */
		get onerror() {
			return up || failed !== 1 ? undefined : (_error, reset) => void (timer = setTimeout(reset, AGAIN_MS));
		},
		stop: () => clearTimeout(timer)
	};
}
