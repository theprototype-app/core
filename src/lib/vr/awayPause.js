// THE HEADSET IS OFF, OR ITS SYSTEM MENU IS OPEN (session.visibilityState is not 'visible'). The person sees nothing of
// the scene and holds no controller, so a world only they are in waits for them: the simulation pauses and goes on when
// they are back. Only when nobody else is connected (a pause is shared: it would stop the others too), and only a pause
// made here is undone here. Held objects, walking and a teleport aim are let go by the input code (frame.js,
// locomotion.js). Runs for one XR session (agentComfort start / stop).
import { get } from 'svelte/store';
import { globalRenderer } from '../../stores/sceneStore.js';
import { peers } from '../../stores/appStore.js';
import { simulating, simPaused, pauseSimulation } from '$lib/physics.js';

/** a session without the field (an old browser, a test double) counts as seen
 * @param {any} session */
export const sessionAway = (session) => !!session?.visibilityState && session.visibilityState !== 'visible';

const alone = () => !(/** @type {any} */ (get(peers))?.openedPeers?.size > 0);

/** true = the pause now in force is ours */
let paused = false;
/** @type {(() => void) | null} */
let stop = null;

function goOn() {
	if (!paused) return;
	paused = false;
	if (get(simulating) && get(simPaused)) pauseSimulation(false);
}

/** Start for the session that presents now. */
export function startAwayPause() {
	stopAwayPause();
	const session = /** @type {any} */ (get(globalRenderer))?.xr?.getSession?.();
	if (!session?.addEventListener) return;
	const change = () => {
		if (!sessionAway(session)) return goOn();
		if (paused || !get(simulating) || get(simPaused) || !alone()) return;
		paused = true;
		pauseSimulation(true);
	};
	session.addEventListener('visibilitychange', change);
	// somebody joins while the headset is off: their world must not stand still behind an absent host
	const offPeers = peers.subscribe(() => {
		if (paused && !alone()) goOn();
	});
	stop = () => {
		session.removeEventListener('visibilitychange', change);
		offPeers();
	};
}

/** The session ended: the person is on the page, so the world goes on there. */
export function stopAwayPause() {
	stop?.();
	stop = null;
	goOn();
}
