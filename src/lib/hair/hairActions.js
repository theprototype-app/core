// An object's hair look, from the Inspector and the agent (lazy with both): one undo step, one message.
import { writeObjectKey, objectOf } from '../water/waterActions.js';
import { hairOf, hairPreset } from './hairCore.js';

/** Change some of the fields ({preset} first, then the others), or null for none. A slider is a gesture (one step per scrub).
 * @param {string} uuid @param {any} patch @param {{ gesture?: boolean }} [opts] */
export function setObjectHair(uuid, patch, opts = {}) {
	const now = hairOf(objectOf(uuid)?.userData?.hair);
	const { preset, ...rest } = patch ?? {};
	const base = preset ? { ...hairPreset(preset), ...(now ? { along: now.along } : {}) } : now;
	return writeObjectKey(uuid, 'hair', patch ? hairOf({ ...base, ...rest }) : null, { immediate: !opts.gesture });
}
