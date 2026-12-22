// An object's own wetness, from the Inspector and the agent (lazy with both): one undo step, one message.
import { writeObjectKey, objectOf } from '../water/waterActions.js';
import { wetOf } from './rainCore.js';

/** Change some of {amount 0..1, rain: does rain reach it}. A slider is a gesture (one step per scrub).
 * @param {string} uuid @param {{ amount?: number, rain?: boolean }} patch @param {{ gesture?: boolean }} [opts] */
export function setObjectWet(uuid, patch, opts = {}) {
	const now = wetOf(objectOf(uuid)?.userData?.wet) ?? { amount: 0, rain: true };
	return writeObjectKey(uuid, 'wet', wetOf({ ...now, ...patch }), { immediate: !opts.gesture });
}
