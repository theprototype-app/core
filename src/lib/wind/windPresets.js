// What only building a scene needs: the named winds, and which scattered things are plants.
import { sourceOf } from '../terrainScatterCore';

/** @typedef {import('./windCore.js').Wind} Wind */

/** the named winds (the Wind section's chips, the AI's `wind`) @type {Readonly<Record<string, Wind | null>>} */
export const WIND_PRESETS = Object.freeze({
	still: null,
	breeze: { direction: 0, strength: 3, gust: 0.4 },
	windy: { direction: 0, strength: 8, gust: 0.5 },
	strong: { direction: 0, strength: 14, gust: 0.6 },
	storm: { direction: 0, strength: 24, gust: 0.8 }
});
/** the preset whose strength and gusts a wind has, or null @param {Wind | null} wind */
export function windPresetOf(wind) {
	for (const [k, p] of Object.entries(WIND_PRESETS)) if (p ? wind?.strength === p.strength && wind.gust === p.gust : !wind) return k;
	return null;
}

const PLANT = /grass|plant|flower|tree|bush|fern|reed|wheat|corn|leaf|leaves|shrub|palm|pine|birch|willow|bamboo|vine|ivy|tulip|rose|daisy|lily|crop|hedge|sapling|clover|moss/i;
/** Does a source read as a plant by its name? A NEW set of plants follows the scene wind (absent = it does not, so
 * every saved set stays as it was). @param {any} s */
export function isPlantSource(s) {
	const n = sourceOf(s);
	return !!n && n.kind !== 'primitive' && PLANT.test((n.item || n.name || '') + ' ' + (n.path || '').split('/').pop());
}

/** a new set's `wind` by what it scatters @param {any} set */
export const plantWind = (set) => ((set.sources ?? [set]).some((/** @type {any} */ x) => isPlantSource(x.source)) ? { wind: 1 } : {});
