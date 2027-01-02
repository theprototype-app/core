// A headset or AR session draws through the standard renderer, whose graphics context the Cinematic view holds while it is on.
// So the view goes off first and only then is the session asked for, still by the same press. (Small: the boot path imports it.)
import { get } from 'svelte/store';
import { mainContextReleased } from '../render/view.js';
import { showToast } from '../../stores/appStore';
import { cinematicState } from './cinematicStore.js';

let leaving = false;

/**
 * Ask for the session. At once, in the same task, when the Cinematic view is off (a browser grants a session only for a press).
 * @param {() => void} ask @param {string} again what to press if it took too long
 */
export function beforeHeadset(ask, again) {
	if (get(cinematicState).mode === 'off' && !mainContextReleased()) return ask();
	if (leaving) return;
	leaving = true;
	import('./cinematicState.js')
		.then((m) => m.leaveForHeadset())
		.catch(() => false)
		.then((time) => (time ? ask() : showToast('The Cinematic view had to be turned off first. ' + again)))
		.finally(() => (leaving = false));
}
