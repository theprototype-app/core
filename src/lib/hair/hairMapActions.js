// Colouring hair by hand, for the toolbox, the Inspector and an AI (lazy with them): one undo step and one message a change, a
// stroke is seen by the others while it is drawn. It all goes through the hair record (hairActions.js), so nothing else is sent.
import { arraysChanged } from '../arrayTick.js';
import { pokeScene } from '../../stores/sceneStore';
import { objectOf } from '../water/waterActions.js';
import { hairOf } from './hairCore.js';
import { setObjectHair } from './hairActions.js';
import { REGIONS, colourRegion, emptyMap, readMap, startStroke, writeMap } from './hairMap.js';
import { endLive, showLive } from './hairMapLook.js';

/** others get a stroke so often while it is drawn: a peer takes 600 messages in two minutes, and brushing is not the only thing it is sent */
export const TELL_MS = 350;

/** the map on an object, or a new one: the middle of the head as the hair on it has it now @param {string} uuid @param {import('./hairMapLook.js').Field} [field] */
export function mapOn(uuid, field = 'map') {
	const hair = hairOf(objectOf(uuid)?.userData?.hair);
	return hair ? (readMap(hair[field]) ?? emptyMap(Math.min(0.5, hair.cover))) : null;
}

/** Colour parts of the head by name; null = take all colours off. @param {string} uuid @param {{ region: string, colour?: string, colours?: string[], strength?: number, erase?: boolean }[] | null} parts
 * @param {{ fresh?: boolean, field?: import('./hairMapLook.js').Field }} [o] fresh = instead of what is there, not over it; field = 'glitter' lays that, its strength is how thick
 * @returns {boolean} false: no hair there, or a part it does not know */
export function colourHair(uuid, parts, { fresh = false, field = 'map' } = {}) {
	const on = mapOn(uuid, field), map = on && fresh ? emptyMap(on.at) : on;
	if (!map) return false;
	for (const { region, ...paint } of parts ?? []) if (!colourRegion(map, region, paint)) return false;
	return setObjectHair(uuid, { [field]: parts ? writeMap(map) : null });
}

/** @typedef {NonNullable<ReturnType<typeof strokeHair>>} HairStroke */
/** A stroke by hand. @param {string} uuid @param {Parameters<typeof startStroke>[1]} brush @param {import('./hairMapLook.js').Field} [field] */
export function strokeHair(uuid, brush, field = 'map') {
	const object = objectOf(uuid), map = mapOn(uuid, field);
	if (!object || !map) return null;
	const was = hairOf(object.userData.hair)?.[field] ?? null;
	const stroke = startStroke(map, brush);
	let told = performance.now(), sent = false, over = false;
	const show = () => {
		if (showLive(object, map, field)) arraysChanged();
		pokeScene();
	};
	const end = () => {
		over = true;
		endLive(object, field);
		arraysChanged();
	};
	return {
		at: map.at,
		/** one touch of the brush: @param {[way: number[], t: number][]} places ways out from the middle of the head, and where along the hair, root 0 .. tip 1 */
		dabs(places) {
			if (over || !places.length) return;
			for (const [way, t] of places) stroke.dab(way, t);
			show();
			const now = performance.now();
			if (now - told < TELL_MS) return;
			told = now;
			sent = true;
			setObjectHair(uuid, { [field]: writeMap(map) }, { open: true });
		},
		/** @param {number[]} way @param {number} t */
		dab(way, t) {
			this.dabs([[way, t]]);
		},
		/** one undo step for all of it */
		done() {
			if (over) return;
			end();
			setObjectHair(uuid, { [field]: writeMap(map) });
		},
		cancel() {
			if (over) return;
			stroke.cancel();
			end();
			if (sent) setObjectHair(uuid, { [field]: was });
		}
	};
}

/** Colours in words, as an AI writes them: "tips #e6397c; inside #2f6fe0 60%; all #3a2417 #c49a55", or none.
 * @param {string} text @returns {{ parts: Parameters<typeof colourHair>[1], error?: string }} */
export function partsOf(text) {
	if (/^\s*(none)?\s*$/i.test(text)) return { parts: null };
	/** @type {NonNullable<Parameters<typeof colourHair>[1]>} */
	const parts = [];
	for (const one of text.split(/[;\n]/).map((x) => x.trim().toLowerCase()).filter(Boolean)) {
		const [region, ...rest] = one.split(/[\s,:]+/), colours = rest.filter((x) => /^#[0-9a-f]{6}$/.test(x)), share = rest.find((x) => /^\d{1,3}%$/.test(x));
		if (!REGIONS.includes(region)) return { parts, error: `no part "${region.slice(0, 20)}": one of ${REGIONS.join(', ')}` };
		if (!colours.length || colours.length > 3 || colours.length + (share ? 1 : 0) !== rest.length) return { parts, error: `"${one.slice(0, 40)}": a part, then 1 to 3 colours like #e6397c from root to tip, then a strength like 60% if not full` };
		parts.push({ region, colours, strength: share ? Math.min(100, parseInt(share, 10)) / 100 : 1 });
	}
	return parts.length > 24 ? { parts, error: '24 parts at most' } : { parts };
}
