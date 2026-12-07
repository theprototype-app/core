// play-diet-195: THE VR CONTROLS LOAD WHEN VR IS ENTERED, never with a page's boot. vrControls.js and its
// concern files (src/lib/vr/: grip, pointer, panels, radial, locomotion, frame, ...; the radial menu, the AR
// table, colocation calibration) are one import cycle of ~50 KB gz that a flat-screen player never runs.
// The boot halves stay static: vr/core.js (renderer handle, controller slot by
// hand, hand segments, content-frame pose), vr/hooks.js (the registries), vr/haptics.js, vr/menuRegistry.js.
//
// The module PUBLISHES ITSELF (vrControls.js sets vrControlsModule in its body), so every path that loads
// the chunk -- this loader, the AR table entry, a lazy panel that imports it -- arms Scene's handlers.
// The Enter VR press stays synchronous (the browser needs that): the load starts when the Enter VR / AR choice is
// shown (playMode), and the play boot also primes it in the background right after boot (sdk/refs.js,
// gameShellWire.js, gameFeelActions.js), so the chunk is OFF THE BOOT PATH but still fetched by a flat-screen
// player. A session that begins before it arrived runs input-less until it does (Scene's onsessionstart), and is
// ended if the chunk cannot be fetched at all.
// A leaf again (svelte/store only): vr-bootkeep-shrink dropped vrBootKeep.js; the editor-boot modules the VR controls
// reach ride ONE group (scripts/boot-chunk-groups.cjs AFTER_BOOT), not /play's boot.
import { writable, get } from 'svelte/store';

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
