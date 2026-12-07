// play-diet-195: THE VR CONTROLS LOAD WHEN VR IS ENTERED, never with a page's boot. vrControls.js and its
// concern files (src/lib/vr/: grip, pointer, panels, radial, locomotion, frame, ...; the radial menu, the AR
// table, colocation calibration) are one import cycle of ~50 KB gz that a flat-screen player never runs.
// The boot halves stay static: vr/core.js (renderer handle, controller slot by
// hand, hand segments, content-frame pose), vr/hooks.js (the registries), vr/haptics.js, vr/menuRegistry.js.
//
// The module PUBLISHES ITSELF (vrControls.js sets vrControlsModule in its body), so every path that loads
// the chunk -- this loader, the AR table entry, a lazy panel that imports it -- arms Scene's handlers.
// Entering VR awaits loadVRControls() before the session is requested, so no XR frame runs without them.
import { writable, get } from 'svelte/store';

import './vrBootKeep.js'; // the editor-boot modules /play keeps booting (FILES, not bytes: see there)

/** @type {import('svelte/store').Writable<any>} the vrControls namespace once loaded, else null */
export const vrControlsModule = writable(null);

/** @type {Promise<any> | null} */
let pending = null;

/** Load the VR controls (once). Resolves with the module namespace. */
export function loadVRControls() {
	if (!pending) {
		pending = import('./vrControls.js').then(
			(m) => {
				vrControlsModule.set(m);
				return m;
			},
			(err) => {
				pending = null; // a failed chunk fetch may be retried by the next press
				throw err;
			}
		);
	}
	return pending;
}

/** The loaded vrControls namespace, or null before VR was first entered. */
export function vrControlsNow() {
	return get(vrControlsModule);
}
