// A set of map images in one go, each to the slot its file name says (72 LK1). The Inspector's Maps panel is the only
// caller, so it rides the panel's chunk and a game page never boots it.
import { setObjectsTexture } from './materialsHandler';
import { asOneStep, setObjectsMapSlot } from './materialMaps';
import { isMapSlotKey } from './materialParamRules.js';

/** the words a texture file name uses for each map, as the common PBR exporters write them */
const MAP_NAME_WORDS = /** @type {Record<string, string>} */ (
	Object.assign(Object.create(null), {
		normal: 'normalMap', normals: 'normalMap', nor: 'normalMap', norm: 'normalMap', nrm: 'normalMap', normalgl: 'normalMap', normaldx: 'normalMap',
		roughness: 'roughnessMap', rough: 'roughnessMap', rgh: 'roughnessMap',
		metalness: 'metalnessMap', metallic: 'metalnessMap', metal: 'metalnessMap', mtl: 'metalnessMap',
		emissive: 'emissiveMap', emission: 'emissiveMap', glow: 'emissiveMap', emit: 'emissiveMap',
		ao: 'aoMap', occlusion: 'aoMap', ambientocclusion: 'aoMap',
		height: 'bumpMap', displacement: 'bumpMap', disp: 'bumpMap', bump: 'bumpMap',
		basecolor: 'map', basecolour: 'map', albedo: 'map', diffuse: 'map', diff: 'map', color: 'map', colour: 'map', col: 'map'
	})
);

/** the slot a file name says it is, for a set of maps picked together (a PBR export, an AI tool's
 * output): 'map' for base colour, a slot key, or null when the name says nothing. Whole words only:
 * "chaos_color" must not read as AO through the "ao" inside a longer word.
 * @param {any} name @returns {string | null} */
export function guessMapSlot(name) {
	if (typeof name !== 'string') return null;
	const stem = name.replace(/\.[a-zA-Z0-9]+$/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
	const words = stem.split(/[^a-z0-9]+/).filter(Boolean);
	// the LAST word that names a map decides: in "metal_plate_diff_1k" the material is metal, the map is colour
	for (let i = words.length - 1; i >= 0; i--) {
		const slot = MAP_NAME_WORDS[words[i]];
		if (slot) return slot;
	}
	return null;
}

/**
 * A set of images in one go (a PBR export, an AI tool's output): each goes to the slot named by the map
 * given, or by its file name. One undo step for the lot.
 * @param {string[]} uuids
 * @param {{file: File | Blob, name?: string, slot?: string | null}[]} files `slot` = 'map' or a slot key
 * @param {number} [materialSlot] 105-slots: which MATERIAL slot of a slot list (here `slot` names a map)
 * @returns {Promise<{placed: {name: string, slot: string}[], unknown: string[]}>}
 */
export async function setObjectsMapSet(uuids, files, materialSlot = 0) {
	/** @type {{name: string, slot: string}[]} */
	const placed = [];
	/** @type {string[]} */
	const unknown = [];
	await asOneStep('Material maps', async () => {
		for (const entry of files) {
			const name = entry.name ?? /** @type {any} */ (entry.file).name ?? 'image';
			const slot = entry.slot ?? guessMapSlot(name);
			if (slot === 'map') {
				if (await setObjectsTexture(uuids, entry.file, materialSlot)) placed.push({ name, slot });
			} else if (slot && isMapSlotKey(slot)) {
				if (await setObjectsMapSlot(uuids, slot, entry.file, materialSlot)) placed.push({ name, slot });
			} else unknown.push(name);
		}
	});
	return { placed, unknown };
}
