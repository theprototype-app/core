// A PICTURE OF THE VIEW for a cover, a thumbnail or a chat (2.10.1). One way for all of them, for two reasons:
//   Cinematic : the view gives the WebGL context away while it draws, and a picture made by the normal renderer then is empty
//               without an error. The Cinematic renderer draws it instead (cinematicView.js viewShot), on a canvas of its own.
//   a new light : it is kept out of the pictures until its programs are made (lightArrival.js). `lights: true` waits for it.
// An empty picture is never handed out: null, and who asked keeps what it had. Loaded with the first picture.
import { get } from 'svelte/store';
import { globalRenderer, globalScene, globalCamera, objectsGroup } from '../../stores/sceneStore';
import { HELPER_LAYER, markersAway } from '../helperLayer';
import { withCleanView } from '../cleanView';
import { holdCapture } from '../captureHold.js';
import { frameCanvas, mainContextReleased } from './view.js';
import { lightsSettled } from './lightArrival.js';

/** the longest a save waits for its picture: without one by then it is saved without, and the next save has one */
export const COVER_MS = 1500;
/** a small picture is drawn larger and made smaller, up to this width: thin things stay whole */
const DRAWN_W = 960;

/** nothing on it: every pixel is black or not there @param {any} canvas */
function blank(canvas) {
	const d = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
	for (let i = 0; i < d.length; i += 4) if (d[i + 3] && (d[i] || d[i + 1] || d[i + 2])) return false;
	return true;
}

/** @param {number} width @param {number} height */
function canvasOf(width, height) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	return { canvas, ctx: canvas.getContext('2d') };
}

/**
 * The picture through `camera`, drawn by the Cinematic view, without the editor's helpers.
 * @param {{ camera: any, width: number, height: number, people?: boolean, still?: () => boolean }} o `people: false` leaves the
 *   other people out. `still` is asked when it is drawn: false = no picture (another scene has come)
 * @returns {Promise<HTMLCanvasElement | null>} null = the view is off: the normal renderer can draw. Throws when no picture could be made
 */
export async function cinematicPicture({ camera, width, height, people = true, still = () => true }) {
	if (!mainContextReleased()) return null;
	// the camera as it is now: the person goes on moving while the picture waits
	camera.updateWorldMatrix?.(true, false);
	const eye = camera.clone(false);
	camera.matrixWorld.decompose(eye.position, eye.quaternion, eye.scale);
	eye.matrixAutoUpdate = true;
	eye.layers.disable(HELPER_LAYER);
	eye.updateMatrixWorld(true);
	const [{ viewShot }, { hideHelpers }] = await Promise.all([import('../cinematic/cinematicView.js'), import('../agent/screenshot.js')]);
	const hide = () => {
		if (!still()) throw new Error('No picture: another scene is on screen now.');
		const release = holdCapture(); // the saved shape, not a play's tween
		const show = hideHelpers(get(globalScene), get(globalRenderer), false, { people: !people });
		const markers = markersAway(); // or a camera's own body stands before its lens
		return () => {
			markers();
			show();
			release();
		};
	};
	const shot = await viewShot({ camera: eye, width, height, hide });
	if (shot && blank(shot.canvas)) throw new Error('No picture: it came out empty. Try again.');
	return shot?.canvas ?? null;
}

/**
 * The person's view as a canvas: at most `maxW` wide, or cut to fill `width` x `height`.
 * @param {{ maxW?: number, width?: number, height?: number, lights?: boolean, people?: boolean, asSeen?: boolean, around?: (draw: () => void) => void,
 *   still?: () => boolean }} o `around` hides what the normal renderer's picture leaves out. `asSeen`: the frame on screen, helpers and all
 * @returns {Promise<HTMLCanvasElement | null>} null = no view (VR, before the start), or it came out empty. Throws like cinematicPicture
 */
export async function viewPicture({ maxW = Infinity, width = 0, height = 0, lights = false, people = true, asSeen = false, around = (draw) => draw(), still }) {
	if (lights) await lightsSettled();
	/** @type {any} */
	const renderer = get(globalRenderer);
	const scene = get(globalScene);
	/** @type {any} */
	const camera = get(globalCamera);
	if (!renderer || !scene || !camera || renderer.xr?.isPresenting) return null;
	/** @param {any} src @param {number} w what of it is asked for @param {number} h */
	const cut = (src, w, h) => {
		const { canvas, ctx } = canvasOf(width || w, height || h);
		if (!ctx) return null;
		ctx.drawImage(src, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
		return canvas;
	};
	/** how large the whole view is in the picture @param {any} src @returns {[number, number]} */
	const sizeOf = (src) => {
		const [sw, sh] = [src.width || 1, src.height || 1];
		const scale = width && height ? Math.max(width / sw, height / sh) : Math.min(1, maxW / sw);
		return [Math.max(1, Math.round(sw * scale)), Math.max(1, Math.round(sh * scale))];
	};
	if (mainContextReleased()) {
		const src = frameCanvas(renderer);
		const [w, h] = sizeOf(src);
		const more = Math.max(1, Math.min(2, Math.min(DRAWN_W, src.width) / w));
		const frame = asSeen ? await (await import('../cinematic/cinematicView.js')).viewFrame() : null;
		const shot = frame ?? (await cinematicPicture({ camera, width: Math.round(w * more), height: Math.round(h * more), people, still }));
		if (shot) return cut(shot, w, h);
		// the view went off while the picture waited: the normal renderer draws again
	}
	/** @type {HTMLCanvasElement | null} */
	let out = null;
	// drawn and read in one task: the drawing buffer is not kept
	around(() => {
		renderer.render(scene, camera);
		out = cut(renderer.domElement, ...sizeOf(renderer.domElement));
	});
	return out && !blank(out) ? out : null;
}

/** The view without the editor in it, as a data URL @param {number} maxW @param {() => boolean} [still] @returns {Promise<string | null>} */
export async function viewThumb(maxW = 256, still) {
	const around = (/** @type {() => void} */ draw) => withCleanView(get(globalScene), get(globalCamera), draw);
	return (await viewPicture({ maxW, people: false, around, still }))?.toDataURL('image/webp', 0.7) ?? null;
}

/**
 * The picture of a save, or null when it does not come in time: a save never waits long for its picture, and never fails on it.
 * @param {any[]} objects the scene's top objects when it was saved: none of them left = another scene, no picture
 * @param {number} [ms] @returns {Promise<string | null>}
 */
export async function coverInTime(objects, ms = COVER_MS) {
	const still = () => {
		const now = get(objectsGroup)?.children ?? [];
		return objects.some((o) => now.includes(o));
	};
	/** @type {any} */
	let timer;
	const late = new Promise((r) => (timer = setTimeout(() => r(null), ms)));
	try {
		return await Promise.race([viewThumb(256, () => still() && !!timer), late]);
	} catch (error) {
		console.log('saved without a picture:', error);
		return null;
	} finally {
		clearTimeout(timer);
		timer = null; // one that comes too late is not drawn
	}
}
