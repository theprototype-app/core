// The last picture of the standard view, laid over the 3D area while the Cinematic view starts: without it the
// area is dark from the moment the WebGL context goes until the first picture of the new renderer. A plain 2D
// canvas, drawn once: no second view. It takes no pointer and lies under the buttons, where the view's canvas does.

/** it never stays longer than this, whatever happened to the start */
const LONGEST = 5000;
/** no fresh picture within this: the switch goes on without one */
const PATIENCE = 200;

/** @type {HTMLCanvasElement | null} */
let cover = null;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;

/** take it away (nothing happens when there is none) */
export function dropLastPicture() {
	clearTimeout(timer);
	if (!cover) return;
	cover.remove();
	cover.width = cover.height = 0; // its memory goes now, not when it is collected
	cover = null;
}

/** the canvas it is on, for what has to lie under it */
export const lastPicture = () => cover;

/**
 * Copy the picture and lay it over the canvas. A WebGL canvas can be read only in the task that drew it, so this
 * looks after each frame's drawing whether there was one.
 * @param {any} gl the WebGL main renderer
 */
export async function keepLastPicture(gl) {
	dropLastPicture();
	const from = /** @type {HTMLCanvasElement} */ (gl.domElement);
	const until = performance.now() + PATIENCE;
	while (performance.now() < until && from.width > 0 && from.height > 0) {
		const before = gl.info.render.frame;
		// asked for now, it runs after the render loop's own callback, which was asked for in the frame before
		const fresh = await new Promise((resolve) => {
			const frame = requestAnimationFrame(() => {
				clearTimeout(late);
				resolve(gl.info.render.frame !== before && copy(from));
			});
			const late = setTimeout(() => {
				cancelAnimationFrame(frame); // a hidden tab has no frames
				resolve(false);
			}, PATIENCE);
		});
		if (fresh) return;
	}
}

/** @param {HTMLCanvasElement} from @returns {boolean} */
function copy(from) {
	const to = document.createElement('canvas');
	to.width = from.width;
	to.height = from.height;
	const c = to.getContext('2d', { alpha: false });
	if (!c || !from.parentElement) return false;
	c.drawImage(from, 0, 0);
	to.id = 'last-picture';
	to.setAttribute('aria-hidden', 'true');
	to.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none;display:block';
	from.parentElement.appendChild(to);
	cover = to;
	timer = setTimeout(dropLastPicture, LONGEST);
	return true;
}
