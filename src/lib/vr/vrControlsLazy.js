// play-diet-195: THE VR CONTROLS LOAD WHEN VR IS ENTERED, never with a page's boot. vrControls.js and its
// concern files (src/lib/vr/: grip, pointer, panels, radial, locomotion, frame, ...; the radial menu, the AR
// table, colocation calibration) are one import cycle of ~50 KB gz that a flat-screen player never runs.
// The boot halves stay static: vr/core.js (renderer handle, controller slot by
// hand, hand segments, content-frame pose), vr/hooks.js (the registries), vr/haptics.js, vr/menuRegistry.js.
//
// The module PUBLISHES ITSELF (vrControls.js sets vrControlsModule in its body), so every path that loads
// the chunk -- this loader, the AR table entry, a lazy panel that imports it -- arms Scene's handlers.
// The Enter VR press stays synchronous (the browser needs that): the load starts when the Enter VR / AR choice is
// shown (playMode). vr-primes-out (#973): nothing else primes it -- the boot modules that keep a ref (sdk/refs.js,
// gameShellWire.js, gameFeelActions.js) take it via whenVRControls -- so a flat-screen player never fetches it.
// A session that begins before it arrived runs input-less until it does (Scene's onsessionstart), and is ended if
// the chunk cannot be fetched at all.
// NOT a leaf: vrBootKeep.js below statically imports ~23 modules (prefabs, placeDrag, tours, ...).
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

/**
 * vr-primes-out: hand `cb` the vrControls namespace WHEN it loads (now, if it already has), never causing the load.
 * The boot modules that keep a ref to it (sdk refs, game shell, game feel) use this instead of a primed import(), so a
 * page with no WebXR never downloads the chunk; playMode loads it when a headset session can be entered.
 * @param {(m: any) => void} cb
 */
export function whenVRControls(cb) {
	let done = false;
	const off = vrControlsModule.subscribe((m) => {
		if (!m || done) return;
		done = true;
		cb(m);
		queueMicrotask(() => off?.());
	});
}

/** The loaded vrControls namespace, or null before VR was first entered. */
export function vrControlsNow() {
	return get(vrControlsModule);
}
