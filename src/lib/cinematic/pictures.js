// THE PERSON'S PICTURES WHILE THE CINEMATIC VIEW IS ON (lazy: loaded by the first picture that is taken then). The standard
// renderer's context is given away, so it draws nothing: a screenshot, the chat's viewport picture and a saved scene's picture were
// empty, without an error. They come from the view itself: its own still (viewStill) or its own shot (viewShot).
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene, globalCamera } from '../../stores/sceneStore';
import { mainContextReleased, frameCanvas, keepThumbnail } from '../render/view.js';
import { withCleanView } from '../cleanView';
import { liftLocalObjects } from '../objectPermissions';

/** said when the view cannot give one: never an empty picture */
export const NO_PICTURE = 'No picture yet: the Cinematic view is busy. Try again in a moment.';

/** a camera of its own at the place of the one the view draws from @param {any} camera @param {number} aspect */
function eyeOf(camera, aspect) {
	camera.updateWorldMatrix(true, false);
	const eye = camera.clone(false);
	camera.matrixWorld.decompose(eye.position, eye.quaternion, eye.scale);
	if (eye.aspect !== undefined) eye.aspect = aspect;
	eye.updateProjectionMatrix?.();
	eye.updateMatrixWorld(true);
	return eye;
}

/**
 * The scene without the editor's own things, from where the person looks, at most `maxW` wide.
 * @param {number} maxW @param {{ local?: boolean }} [o] `local: false` = without this device's own drafts, as a file is saved
 * @returns {Promise<HTMLCanvasElement | null>} null = the view went off meanwhile: the standard renderer draws again. Throws when there is no picture
 */
export async function cleanPicture(maxW, o = {}) {
	const scene = /** @type {any} */ (get(globalScene)), camera = /** @type {any} */ (get(globalCamera));
	const from = frameCanvas(null);
	if (!scene || !camera) throw new Error(NO_PICTURE);
	const sw = from?.width || maxW, sh = from?.height || Math.round((maxW * 9) / 16), scale = Math.min(1, maxW / sw);
	const width = Math.max(1, Math.round(sw * scale)), height = Math.max(1, Math.round(sh * scale));
	const eye = eyeOf(camera, width / height);
	return shot(eye, width, height, (draw) => {
		const lift = o.local === false ? liftLocalObjects() : null;
		try {
			withCleanView(scene, eye, draw);
		} finally {
			lift?.restore();
		}
	});
}

/**
 * What a camera sees, drawn by the view. @param {THREE.Camera} camera @param {number} width @param {number} height
 * @param {(draw: () => void) => void} around sets the scene up around the synchronous drawing
 * @returns {Promise<HTMLCanvasElement | null>} null = the view went off meanwhile
 */
export async function shot(camera, width, height, around) {
	const { viewShot } = await import('./cinematicView.js');
	const got = await viewShot({ camera, width, height, hide: () => () => {}, around });
	return got?.canvas ?? null;
}

/** what is on the screen, as a PNG at its own size @returns {Promise<Blob | null>} null = the view went off meanwhile */
export async function screenPicture() {
	const from = frameCanvas(null);
	const { viewStill } = await import('./cinematicView.js');
	const blob = from ? await viewStill({ width: from.width, height: from.height }) : null;
	if (blob?.size) return blob;
	if (!mainContextReleased()) return null;
	throw new Error(NO_PICTURE);
}

/** The picture a save is about to need. A save builds its content in one go and cannot wait for a picture, so it is made just before.
 * No picture is no reason to fail the save: the entry then has none. */
export async function makeThumbnail() {
	try {
		const canvas = await cleanPicture(256, { local: false });
		keepThumbnail(canvas ? canvas.toDataURL('image/webp', 0.7) : null);
	} catch (error) {
		keepThumbnail(null);
		console.log('viewport thumbnail failed', error);
	}
}
