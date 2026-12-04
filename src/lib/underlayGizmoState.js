// boot-diet-191 — the two LOCAL stores of editing a reference image (81 X4), on the boot path without the
// gizmo itself. underlayGizmo.js (the proxy, the drag, the calibration) loads with the Reference images
// window (UnderlayWindowLazy.svelte), the only way in; it registers here, so the scene reaches it only once
// it exists. Until then both stores are null and nothing can be dragged or calibrated.
import { writable } from 'svelte/store';

/** the id of the row carrying the gizmo, or null. LOCAL. */
export const underlayGizmo = writable(/** @type {string | null} */ (null));
/** the two-point calibration in progress: the row and the points picked so far (root frame). LOCAL. */
export const underlayCalibrate = writable(/** @type {{id: string, points: number[][]} | null} */ (null));

/** 110 row 3: TRACE in progress: the row, "leave out thin lines", and busy while the app follows the edge. LOCAL. */
export const underlayTrace = writable(/** @type {{id: string, thin: boolean, busy: boolean} | null} */ (null));

/** @type {any} */
let loaded = null;
/** underlayGizmo.js once it has loaded, else null @returns {typeof import('./underlayGizmo.js') | null} */
export function underlayGizmoNow() {
	return loaded;
}
/** @param {any} mod (underlayGizmo.js, when it loads) */
export function registerUnderlayGizmo(mod) {
	loaded = mod;
}
