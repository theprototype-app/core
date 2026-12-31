// prepare-at-once: "Preparing light", a quiet line under the Preview pill while a change of the lights waits for its
// programs (render/lightArrival.js): the switch in the Inspector flips at once, the picture follows up to some seconds
// later. After NOTE_AFTER_MS, one line for any number of changes, gone when the pictures have them all.
// This screen only. Not in Play or on a player's page, not in VR, not while a video is recorded; never takes focus.
// Loaded with lightArrival.js (the first change of the lights), so it is an element of its own, not a part of the pill:
// phones have no pill, and it can be hidden.
import { derived } from 'svelte/store';
import { isLocked, isVRMode } from '../../stores/sceneStore';
import { embedMode } from '../playerPage.js';
import { recordingState } from '../recording/recordingStores.js';

export const NOTE_AFTER_MS = 1000;

/** may the line stand on this screen now */
const allowed = derived(
	[isLocked, isVRMode, embedMode, recordingState],
	([$locked, $vr, $player, $rec]) => $locked !== true && !$vr && !$player && !['preparing', 'recording', 'finishing'].includes($rec?.status)
);

/** @returns {() => void} takes it away */
function put() {
	const pill = document.querySelector('#preview-pill');
	const at = pill?.getClientRects().length ? pill.querySelector('.pp-below') : null;
	const line = document.createElement('p');
	line.id = 'light-note';
	line.className = 'hud-glass tp-ui';
	line.setAttribute('role', 'status');
	line.style.cssText =
		'margin:0;padding:4px 10px;border-radius:var(--radius-window);font-size:var(--fs-desc);color:var(--text-2);pointer-events:none;' +
		(at ? '' : 'position:fixed;z-index:var(--z-chrome);top:calc(var(--connect-bottom, 0px) + 68px);right:calc(var(--hud-inset) + var(--sb-free-right, 0px))');
	(at ?? document.body).append(line);
	line.textContent = 'Preparing light'; // (after it is in the page: a screen reader says what changes in a status line)
	return () => line.remove();
}

/** A change of the lights waits from now on. @returns {() => void} the pictures have it */
export function lightNote() {
	/** @type {(() => void) | null} */
	let gone = null;
	/** @type {(() => void) | null} */
	let stop = null;
	const timer = setTimeout(() => {
		stop = allowed.subscribe((yes) => {
			gone?.();
			gone = yes ? put() : null;
		});
	}, NOTE_AFTER_MS);
	return () => {
		clearTimeout(timer);
		stop?.();
		gone?.();
		stop = gone = null;
	};
}
