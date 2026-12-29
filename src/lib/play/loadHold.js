// QUIET UNTIL THE START. The small part of the loading screen that every play link pays for at its
// start: the two stores and the hold itself. What counts and draws (loadGate.js, loadScreen.js)
// comes a moment later as its own part; the screen's markup stands in the page from the first paint.
//
//   loadView   what to show, or null when nothing loads (written by loadGate.js)
//   loadHeld   true from the play page's first moment until the start: no sound, the game's HUD
//              away, and the scene's own logic (timers, scores) standing still
// LOCAL: never replicated or saved.
import { writable, get } from 'svelte/store';
import { setLoadQuiet } from '../audioEngine';
import { flowPaused } from '../../stores/flowStore';

/** @type {import('svelte/store').Writable<import('./loadProgress.js').LoadView | null>} */
export const loadView = writable(null);
export const loadHeld = writable(false);

const PAUSE = 'loading';
let hold = false;
/** an automatic Play waits for the start */
let autoWaits = false;
/** @type {(() => void)[]} */
const waiters = [];

export const isHeld = () => hold;

/** The play page, at its boot. The logic runs its first ticks before it is stopped, so what the
 * scene sets up at its load is set up. */
export function holdLoad() {
	hold = true;
	loadHeld.set(true);
	setLoadQuiet(true);
	requestAnimationFrame(() =>
		requestAnimationFrame(() => {
			if (hold && !get(flowPaused).paused) flowPaused.set({ paused: true, reason: PAUSE });
		})
	);
}

/** The start: the screen leaves and the game may speak. Also "Start anyway". Only OUR pause of
 * the logic is lifted (safe mode's and a fault's stay). The page's screen is hidden HERE, not only
 * by what draws it: a start without the drawn screen (its file did not come, or it failed) must
 * not leave the full screen on top. */
export function releaseLoad() {
	if (!hold) return;
	hold = false;
	const el = typeof document !== 'undefined' && document.getElementById('tp-load');
	if (el) el.hidden = true;
	loadHeld.set(false);
	setLoadQuiet(false);
	if (get(flowPaused).reason === PAUSE) flowPaused.set({ paused: false, reason: '' });
	for (const go of waiters.splice(0)) go();
}

/** Resolves at the start (at once where nothing is held): what an automatic Play waits for.
 * @param {boolean} [play] false = not a Play (the screen's own wait)
 * @returns {Promise<void>} */
export function whenLoadReleased(play = true) {
	if (!hold) return Promise.resolve();
	if (play) autoWaits = true;
	return new Promise((r) => waiters.push(r));
}

/** true = a Play is already waiting for the start: the screen's own Start must not ask for a second one */
export const playWaits = () => autoWaits;
