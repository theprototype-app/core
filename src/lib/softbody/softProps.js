// Cloth and ropes, the EAGER half, and all of it: the cheap per-frame check that loads the rest (index.js) the first time
// a scene has a cloth or a rope. It rides the play page's boot, so nothing is added here: a caller elsewhere asks
// softNow()?.<it>, or awaits loadSoft().

import { get } from 'svelte/store';
import { sceneRevision } from '../../stores/sceneStore';

/** @type {any} */
let live = null;
/** @type {Promise<any> | null} */
let loading = null;
/** the runtime and the maths (one lazy chunk) @returns {Promise<typeof import('./index.js')>} */
export function loadSoft() {
	loading ??= import('./index.js').then(
		(m) => (live = m),
		(err) => {
			loading = null;
			throw err;
		}
	);
	return /** @type {any} */ (loading);
}
/** the loaded half, or null (nothing soft has been seen) @returns {typeof import('./index.js') | null} */
export const softNow = () => live;

let seen = -1;
/** the sim tick's line (sim/runtime.js) @param {any} root @param {any} camera @param {number} now ms */
export function tickSoftBodies(root, camera, now) {
	if (live) return live.tickSoft(root, camera, now);
	const rev = get(sceneRevision);
	if (!root || loading || seen === rev) return;
	seen = rev;
	let any = false;
	root.traverse((/** @type {any} */ o) => {
		if (o.userData.cloth || o.userData.rope || o.userData.breakable) any = true;
	});
	if (any) loadSoft().catch((err) => console.warn('[cloth] could not load', err));
}
