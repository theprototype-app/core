// An object's fur, from the Inspector and the agent (lazy with both): one undo step, one message.
import { writeObjectKey, objectOf } from '../water/waterActions.js';
import { furOf, FUR_PRESETS } from './furCore.js';

/** Change some of the fields ({preset} first, then the others), or null for none. A slider is a gesture (one step per scrub).
 * @param {string} uuid @param {any} patch @param {{ gesture?: boolean }} [opts] */
export function setObjectFur(uuid, patch, opts = {}) {
	const { preset, ...rest } = patch ?? {};
	const base = FUR_PRESETS.find((p) => p.value === preset)?.fur ?? furOf(objectOf(uuid)?.userData?.fur) ?? {};
	// one part of the body changed leaves the others
	if (rest.areas) rest.areas = { .../** @type {any} */ (base).areas, ...rest.areas };
	return writeObjectKey(uuid, 'fur', patch ? furOf({ ...base, ...rest }) : null, { immediate: !opts.gesture });
}
