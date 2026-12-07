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

// FILES, NOT BYTES (build ceiling 900): the editor boots the modules below (Explorer, Sidebar, whatsNew, Chat
// import them), and /play booted them too through vrControls.js. Reached on /play only by the VR panels' lazy
// loads, each one's set of triggers differs, so scripts/boot-chunk-groups.cjs keeps them as ~22 groups of a few
// KB (+21 build files; a merge would grow a player's lazy load, which its rule refuses). Kept on both boots
// here, in vrControls.js's order, as in v1.94.1: ~38 KB gz on /play, one group with the editor's boot code.
import './vrGrip';
import './vrPalette';
import './prefabs';
import './placeDrag';
import './arTableCore';
import './vrWindowPoses';
import './primitivesCatalog';
import './proxyCarrier';
import './ai/sttCapture';
import './scatterSources';
import './perfWatchStore';
import './vr/state';
import './vr/worldStores';
import './vr/peopleRing';
import './vr/setGrab';
import './vr/dollhouseMath';
import './vr/seatMath';
import './vr/menuRegistry';
import './vr/buildRings';
import './vr/handInput';
import './vr/worldSnap';
import './tours/builtin';
import './tours/controllerArt';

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
