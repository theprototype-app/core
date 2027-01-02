// prepare-at-once: "Preparing light", a quiet line under the Preview pill while a change of the lights waits for its
// programs (render/lightArrival.js): the switch in the Inspector flips at once, the picture follows up to some seconds
// later. After NOTE_AFTER_MS, one line for any number of changes, gone when the pictures have them all.
// This screen only. Not in Play or on a player's page, not in VR, not while a video is recorded; never takes focus.
// "Preparing hair" is the same line, at once: a press on another haircut (hair/hairRuntime.js), whose old hair stays meanwhile.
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

/** what is being prepared: how many changes of each stand in the line now (in this order) @type {Record<string, number>} */
const waits = { light: 0, hair: 0 };
/** @type {any} */
let line = null;
/** @type {(() => void) | null} */
let stop = null;

function put() {
	const pill = document.querySelector('#preview-pill');
	const at = pill?.getClientRects().length ? pill.querySelector('.pp-below') : null;
	line = document.createElement('p');
	line.id = 'light-note';
	line.className = 'hud-glass tp-ui';
	line.setAttribute('role', 'status');
	line.style.cssText =
		'margin:0;padding:4px 10px;border-radius:var(--radius-window);font-size:var(--fs-desc);color:var(--text-2);pointer-events:none;' +
		(at ? '' : 'position:fixed;z-index:var(--z-chrome);top:calc(var(--connect-bottom, 0px) + 68px);right:calc(var(--hud-inset) + var(--sb-free-right, 0px))');
	(at ?? document.body).append(line);
}

/** one line for all of them @param {boolean} yes may it stand here */
function show(yes) {
	const what = Object.keys(waits).filter((k) => waits[k] > 0);
	if (!yes || !what.length) {
		line?.remove();
		line = null;
		return;
	}
	if (!line) put();
	line.textContent = 'Preparing ' + what.join(' and '); // (after it is in the page: a screen reader says what changes in a status line)
}

/** @param {string} what @param {number} by */
function count(what, by) {
	waits[what] += by;
	const any = Object.values(waits).some((n) => n > 0);
	stop?.();
	stop = null;
	if (any) stop = allowed.subscribe(show);
	else show(false);
}

/** Something waits for its programs from now on. @param {'light' | 'hair'} what @param {number} [after] ms until the line says so; 0 = at once
 * @returns {() => void} the pictures have it */
export function waitNote(what, after = NOTE_AFTER_MS) {
	let on = false;
	let over = false;
	const start = () => {
		on = true;
		count(what, 1);
	};
	/** @type {any} */
	let timer = 0;
	if (after > 0) timer = setTimeout(start, after);
	else start();
	return () => {
		if (over) return;
		over = true;
		clearTimeout(timer);
		if (on) count(what, -1);
	};
}

/** A change of the lights waits from now on. @returns {() => void} the pictures have it */
export const lightNote = () => waitNote('light');
