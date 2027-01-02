// 81 round 2: an Explorer image dropped on EMPTY space becomes a flat picture (a plane) with the
// picture's true aspect. 1 pixel = 1 cm, so a 400 x 300 image is 4 m x 3 m; the larger side is capped
// (DROP_PLANE_MAX_M) so a photo never lands the size of a building. It stands upright on the drop
// point and faces the viewer. One create step, so one Undo takes it back.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalCamera, objectsGroup, selectedObject } from '../stores/sceneStore';
import { showToast } from '../stores/appStore';
import { beginHistoryBatch, endHistoryBatch, recordObjectPresence } from './history';

/** The larger side of a dropped picture, metres (Settings > Import cap is a later row). */
export const DROP_PLANE_MAX_M = 5;
/** One image pixel in metres. */
export const METRES_PER_PIXEL = 0.01;
const MIN_SIDE_M = 0.05;

/**
 * The plane size for a picture: 1 px = 1 cm, larger side capped, true aspect kept.
 * @param {number} px @param {number} py @param {number} [cap]
 * @returns {{w: number, h: number, capped: boolean}}
 */
export function imagePlaneSize(px, py, cap = DROP_PLANE_MAX_M) {
	let w = Math.max(1, px) * METRES_PER_PIXEL;
	let h = Math.max(1, py) * METRES_PER_PIXEL;
	const big = Math.max(w, h);
	const capped = big > cap;
	if (capped) {
		w = (w / big) * cap;
		h = (h / big) * cap;
	}
	const small = Math.min(w, h);
	if (small < MIN_SIDE_M) {
		const up = MIN_SIDE_M / small;
		w *= up;
		h *= up;
	}
	return { w: round3(w), h: round3(h), capped };
}

/** @param {number} n */
function round3(n) {
	return Math.round(n * 1000) / 1000;
}

/**
 * Yaw (radians) that turns a +Z-facing plane at `at` toward `from`.
 * @param {number[]} at @param {{x: number, z: number}} from
 */
export function yawToward(at, from) {
	return Math.atan2(from.x - at[0], from.z - at[2]);
}

/**
 * A 360 photo is 2:1 (equirectangular) and a lossless picture file (a .jpg stays the UltraHDR path).
 * @param {number} w @param {number} h @param {string} fileName
 */
export function looksLikePanorama(w, h, fileName) {
	return h > 0 && w >= 512 && Math.abs(w / h - 2) < 0.02 && /\.(png|webp)$/i.test(fileName);
}

/**
 * Place an image File as a plane at a world point.
 * @param {File} file @param {string} name @param {number[] | null} point @param {string | null} [hash]
 * @param {{offerSky?: boolean}} [opts] `offerSky`: a 2:1 picture asks first (sky or picture) instead of placing
 * @returns {Promise<string | null>} the new object's uuid
 */
export async function placeImagePlane(file, name, point, hash = null, opts = {}) {
	/** @type {ImageBitmap | null} */
	let bitmap = null;
	try {
		bitmap = await createImageBitmap(file);
	} catch {
		showToast('Could not read ' + name);
		return null;
	}
	const { w, h, capped } = imagePlaneSize(bitmap.width, bitmap.height);
	const pano = looksLikePanorama(bitmap.width, bitmap.height, file.name || name);
	bitmap.close?.();
	if (opts.offerSky && pano && hash) {
		showToast(name + ' looks like a 360 photo', [
			{
				label: 'Use as sky',
				action: async () => {
					const { editEnvSky } = await import('./environment');
					editEnvSky({ hdri: { src: 'hash:' + hash, name: file.name || name } });
				}
			},
			{ label: 'Place as picture', action: () => void placeImagePlane(file, name, point, hash) }
		]);
		return null;
	}
	const base = point ?? [0, 0, 0];
	const cam = get(globalCamera)?.position;
	// the Add menu's own replicated path (a plain Plane primitive every peer builds from the same uuid),
	// so the picture's texture message has a mesh to land on
	const { createGeometry, sendCreated } = await import('./geometries.svelte.js');
	const { setObjectTexture } = await import('./materialsHandler');
	const uuid = crypto.randomUUID();
	beginHistoryBatch();
	try {
		createGeometry('/create Plane ' + w + ' ' + h, uuid);
		const mesh = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
		if (!mesh) {
			showToast('Could not place ' + name);
			return null;
		}
		mesh.name = name;
		mesh.material.color.set(0xffffff);
		mesh.material.side = THREE.DoubleSide;
		mesh.position.set(base[0], base[1] + h / 2, base[2]);
		if (cam) mesh.rotation.y = yawToward(base, cam);
		recordObjectPresence('create', mesh);
		sendCreated(uuid);
		selectedObject.set(mesh);
		await setObjectTexture(uuid, file, 0, { source: hash, lossless: true });
	} finally {
		endHistoryBatch('Place image plane');
	}
	showToast(name + ' placed as a ' + w + ' x ' + h + ' m picture' + (capped ? ' (scaled to ' + DROP_PLANE_MAX_M + ' m)' : ''));
	return uuid;
}
