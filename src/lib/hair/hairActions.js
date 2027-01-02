// An object's hair look, from the Inspector and the agent (lazy with both): one undo step, one message.
import { writeObjectKey, objectOf } from '../water/waterActions.js';
import { askHair } from './hairAsked.js';
import { hairOf, hairPreset, HAIR_STYLES, HAIR_BROWN } from './hairCore.js';

/** Change some of the fields ({preset} and {style} first, then the others), or null for none. A slider is a gesture (one step per scrub).
 * @param {string} uuid @param {any} patch @param {{ gesture?: boolean, open?: boolean }} [opts] */
export function setObjectHair(uuid, patch, opts = {}) {
	const now = hairOf(objectOf(uuid)?.userData?.hair);
	const { preset, style, ...rest } = patch ?? {};
	// a look leaves the strands as they are, a style leaves the look
	const cut = /** @type {any} */ (now ? { along: now.along, collide: now.collide, things: now.things, sway: now.sway, over: now.over, soaked: now.soaked, spring: now.spring, map: now.map, color: now.color, length: now.length, density: now.density, curl: now.curl, hold: now.hold, volume: now.volume, cover: now.cover, comb: now.comb } : {});
	const base = { ...(preset ? { ...hairPreset(preset), ...cut } : now), ...HAIR_STYLES.find((s) => s.value === style)?.hair };
	if (style && style !== 'none' && !base.color) base.color = HAIR_BROWN;
	if (style && style !== 'none') askHair(uuid);
	return writeObjectKey(uuid, 'hair', patch ? hairOf({ ...base, ...rest }) : null, { immediate: !opts.gesture && !opts.open, open: !!opts.open });
}

/** Colouring by hand (hairMapActions.js), for whoever does: the one way in, so a head nobody colours costs nothing */
export const hairColours = () => import('./hairMapActions.js');
