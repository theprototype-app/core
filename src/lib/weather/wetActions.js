// The scene's rain and an object's own wetness, from the panels and the agent (lazy with both): one undo step, one message.
import { get } from 'svelte/store';
import { environment, commit } from '../environment';
import { sessionNow } from '../sessionClock';
import { rainPatched } from './rainMath.js';
import { writeObjectKey, objectOf } from '../water/waterActions.js';
import { wetOf } from './rainCore.js';

/** Change some of {amount 0..1, rain: does rain reach it}. A slider is a gesture (one step per scrub).
 * @param {string} uuid @param {{ amount?: number, rain?: boolean }} patch @param {{ gesture?: boolean }} [opts] */
export function setObjectWet(uuid, patch, opts = {}) {
	const now = wetOf(objectOf(uuid)?.userData?.wet) ?? { amount: 0, rain: true };
	return writeObjectKey(uuid, 'wet', wetOf({ ...now, ...patch }), { immediate: !opts.gesture });
}

/** Configure Scene, Rain and wetness (replicated, saved; absent = dry). The change starts from how wet the ground is now.
 * @param {any} patch some of {level, puddles, soak, dry, fall, shelter}, or null for no rain at all
 * @param {number} [seconds] how long it takes; 0 = at once, absent = the scene's own soak and dry times */
export function setSceneRain(patch, seconds) {
	commit({ rain: patch ? rainPatched(get(environment).rain, patch, sessionNow(), seconds) : undefined });
}
