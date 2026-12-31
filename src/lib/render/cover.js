// A PICTURE OF THE VIEW for a cover, a thumbnail or a chat (2.10.1). One way for all of them, for two reasons:
//   Cinematic : the view gives the WebGL context away while it draws, and a picture made by the normal renderer then is empty
//               without an error. The Cinematic renderer draws it instead (cinematicView.js viewShot), on a canvas of its own.
//   a new light : it is kept out of the pictures until its programs are made (lightArrival.js). `lights: true` waits for it.
// An empty picture is never handed out: null, and who asked keeps what it had. Loaded with the first picture.
import { get } from 'svelte/store';
import { globalRenderer, globalScene, globalCamera } from '../../stores/sceneStore';
import { HELPER_LAYER, markersAway } from '../helperLayer';
import { withCleanView, hideMarks } from '../cleanView';
import { holdCapture } from '../captureHold.js';
import { frameCanvas, mainContextReleased } from './view.js';
import { lightsSettled } from './lightArrival.js';
import { liftLocalObjects } from '../objectPermissions';
export { whenQuiet, watchQuiet, quietDebug } from './quietMoment.js';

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
 * @param {{ camera: any, width: number, height: number, people?: boolean, still?: () => boolean, black?: boolean, local?: boolean }} o `people: false` leaves the
 *   other people out, and the maker's notes, pings and measure lines. `local: false` leaves this device's own drafts out. `black`: a black picture is one too. `still` is asked when it is drawn: false = no picture (another scene has come)
 * @returns {Promise<HTMLCanvasElement | null>} null = the view is off: the normal renderer can draw. Throws when no picture could be made
 */
export async function cinematicPicture({ camera, width, height, people = true, still = () => true, black = false, local = true }) {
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
		/** @type {(() => void)[]} */
		const back = [];
		// every step back runs, the last set up first, whatever one of them throws: a draft left out of the scene
		// is missing from the next save
		const undo = () => {
			/** @type {{ error: unknown } | null} */
			let failed = null;
			for (let i = back.length - 1; i >= 0; i--) {
				try {
					back[i]();
				} catch (error) {
					failed ??= { error };
				}
			}
			back.length = 0;
			if (failed) throw failed.error;
		};
		try {
			if (!local) back.push(liftLocalObjects().restore); // around the drawing only: put back before anything else runs
			back.push(holdCapture()); // the saved shape, not a play's tween
			back.push(hideHelpers(get(globalScene), get(globalRenderer), false, { people: !people }));
			if (!people) back.push(hideMarks(get(globalScene)));
			back.push(markersAway()); // or a camera's own body stands before its lens
		} catch (error) {
			try {
				undo();
			} catch {
				// the set-up's own error is the one to report
			}
			throw error;
		}
		return undo;
	};
	const shot = await viewShot({ camera: eye, width, height, hide });
	if (shot && !black && blank(shot.canvas)) throw new Error('No picture: it came out empty. Try again.');
	return shot?.canvas ?? null;
}

/**
 * The person's view as a canvas: at most `maxW` wide, or cut to fill `width` x `height`.
 * @param {{ maxW?: number, width?: number, height?: number, lights?: boolean, clean?: boolean, asSeen?: boolean, around?: (draw: () => void) => void,
 *   still?: () => boolean, small?: boolean, local?: boolean }} o `local: false`: without the objects only this device has (drafts), for a picture
 *   that leaves it, by either renderer. `small`: the Cinematic picture is not drawn larger first. `clean`: without the editor and the people in it (cleanView.js). `around` hides something else from the
 *   normal renderer's picture. `asSeen`: the frame on screen, helpers and all, and
 *   black when the view is black. `still` false when it is drawn, by either renderer = no picture
 * @returns {Promise<HTMLCanvasElement | null>} null = no view (VR, before the start), or it came out empty. Throws like cinematicPicture
 */
export async function viewPicture({ maxW = Infinity, width = 0, height = 0, lights = false, clean = false, asSeen = false, around = (draw) => draw(), still, small = false, local = true }) {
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
		// `small` (an automatic checkpoint): drawn at its own size, a quarter of the pixels to draw and to read
		const more = small ? 1 : Math.max(1, Math.min(2, Math.min(DRAWN_W, src.width) / w));
		const frame = asSeen ? await (await import('../cinematic/cinematicView.js')).viewFrame() : null;
		const shot = frame ?? (await cinematicPicture({ camera, width: Math.round(w * more), height: Math.round(h * more), people: !clean, still, black: asSeen, local }));
		if (shot) return cut(shot, w, h);
		// the view went off while the picture waited: the normal renderer draws again
	}
	if (still && !still()) return null;
	if (asSeen && renderer.getContext?.().isContextLost?.()) return null;
	/** @type {HTMLCanvasElement | null} */
	let out = null;
	// drawn and read in one task: the drawing buffer is not kept
	const hidden = clean ? (/** @type {() => void} */ draw) => withCleanView(scene, camera, draw) : around;
	const lift = local ? null : liftLocalObjects();
	try {
		hidden(() => {
			renderer.render(scene, camera);
			out = cut(renderer.domElement, ...sizeOf(renderer.domElement));
		});
	} finally {
		lift?.restore();
	}
	return out && (asSeen || !blank(out)) ? out : null;
}

/** The view without the editor in it, as a data URL @param {number} maxW @param {() => boolean} [still]
 * @param {boolean} [small] not drawn larger first (the automatic checkpoint's picture)
 * @param {boolean} [local] false = without this device's own drafts (a file's picture) @returns {Promise<string | null>} */
export async function viewThumb(maxW = 256, still, small = false, local = true) {
	return (await viewPicture({ maxW, clean: true, still, small, local }))?.toDataURL('image/webp', 0.7) ?? null;
}
