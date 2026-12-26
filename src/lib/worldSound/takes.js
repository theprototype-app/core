// WORLD SOUNDS: the takes (sources and licences: SOURCES.md), in five files. `base` = recordings of grass, wood and stone, fetched
// when a scene with sounds starts to play; `recorded` (gravel, metal, water), `more` (recordings of the second six surfaces), `wood` (generated wood, the best one) and `generated` (the other
// five) only when a step or a hit asks for that version. Each is fetched and decoded once.
import base from './takes.mp3?url';
import recorded from './takes-recorded.mp3?url';
import more from './takes-more.mp3?url';
import wood from './takes-wood.mp3?url';
import generated from './takes-generated.mp3?url';

/** @typedef {'base' | 'recorded' | 'more' | 'wood' | 'generated'} Pack */
const URLS = { base, recorded, more, wood, generated };

/** where each take is: [start, length] in seconds @type {Record<Pack, Record<string, Record<string, number[]>>>} */
export const TAKES = {
	base: {
		grass: {
			'walk-1': [0.2, 0.666], 'walk-2': [0.926, 0.666],
			'run-1': [1.652, 0.417], 'run-2': [2.129, 0.428],
			'land-1': [2.617, 0.15], 'land-2': [2.827, 0.521],
			'light-1': [3.408, 0.401], 'light-2': [3.869, 0.177],
			'hard-1': [4.106, 0.785], 'hard-2': [4.951, 0.401]
		},
		wood: {
			'walk-1': [5.412, 0.371], 'walk-2': [5.843, 0.5],
			'run-1': [6.403, 0.338], 'run-2': [6.801, 0.358],
			'land-1': [7.219, 0.3], 'land-2': [7.579, 0.267],
			'light-1': [7.906, 0.189], 'light-2': [8.155, 0.259],
			'hard-1': [8.474, 0.139], 'hard-2': [8.673, 0.447]
		},
		stone: {
			'walk-1': [9.18, 0.402], 'walk-2': [9.642, 0.413],
			'run-1': [10.115, 0.279], 'run-2': [10.454, 0.283],
			'land-1': [10.797, 1.108], 'land-2': [11.965, 1.108],
			'light-1': [13.133, 0.112], 'light-2': [13.305, 0.149],
			'hard-1': [13.514, 0.807], 'hard-2': [14.381, 0.817]
		}
	},
	recorded: {
		gravel: {
			'walk-1': [0.2, 0.431], 'walk-2': [0.691, 0.205],
			'run-1': [0.956, 0.357], 'run-2': [1.373, 0.17],
			'land-1': [1.603, 0.748], 'land-2': [2.411, 0.529],
			'light-1': [3.0, 0.4], 'light-2': [3.46, 0.4],
			'hard-1': [3.92, 0.85], 'hard-2': [4.83, 0.837]
		},
		metal: {
			'walk-1': [5.727, 0.196], 'walk-2': [5.983, 0.196],
			'run-1': [6.239, 0.238], 'run-2': [6.537, 0.36],
			'land-1': [6.957, 0.636], 'land-2': [7.653, 0.702],
			'light-1': [8.415, 0.4], 'light-2': [8.875, 0.4],
			'hard-1': [9.335, 0.649], 'hard-2': [10.044, 0.632]
		},
		water: {
			'walk-1': [10.736, 0.45], 'walk-2': [11.246, 0.45],
			'run-1': [11.756, 0.119], 'run-2': [11.935, 0.339],
			'land-1': [12.334, 0.402], 'land-2': [12.796, 0.172],
			'light-1': [13.028, 0.4], 'light-2': [13.488, 0.4],
			'hard-1': [13.948, 0.85], 'hard-2': [14.858, 0.85]
		}
	},
	more: {
		sand: {
			'walk-1': [0.2, 0.45], 'walk-2': [0.71, 0.45],
			'run-1': [1.22, 0.36], 'run-2': [1.64, 0.36],
			'land-1': [2.06, 0.6], 'land-2': [2.72, 0.6],
			'light-1': [3.38, 0.196], 'light-2': [3.636, 0.172],
			'hard-1': [3.868, 0.303], 'hard-2': [4.231, 0.473]
		},
		snow: {
			'walk-1': [4.764, 0.327], 'walk-2': [5.151, 0.45],
			'run-1': [5.661, 0.253], 'run-2': [5.974, 0.279],
			'land-1': [6.313, 0.275], 'land-2': [6.648, 0.33],
			'light-1': [7.038, 0.311], 'light-2': [7.409, 0.33],
			'hard-1': [7.799, 0.249], 'hard-2': [8.108, 0.275]
		},
		glass: {
			'walk-1': [8.443, 0.076], 'walk-2': [8.579, 0.392],
			'run-1': [9.031, 0.36], 'run-2': [9.451, 0.349],
			'land-1': [9.86, 0.179], 'land-2': [10.099, 0.171],
			'light-1': [10.33, 0.284], 'light-2': [10.674, 0.35],
			'hard-1': [11.084, 0.206], 'hard-2': [11.35, 0.6]
		},
		fabric: {
			'walk-1': [12.01, 0.45], 'walk-2': [12.52, 0.445],
			'run-1': [13.025, 0.271], 'run-2': [13.356, 0.28],
			'land-1': [13.696, 0.378], 'land-2': [14.134, 0.553],
			'light-1': [14.747, 0.316], 'light-2': [15.123, 0.292],
			'hard-1': [15.475, 0.108], 'hard-2': [15.643, 0.111]
		},
		rubber: {
			'walk-1': [15.814, 0.45], 'walk-2': [16.324, 0.45],
			'run-1': [16.834, 0.305], 'run-2': [17.199, 0.36],
			'land-1': [17.619, 0.123], 'land-2': [17.802, 0.321],
			'light-1': [18.183, 0.35], 'light-2': [18.593, 0.35],
			'hard-1': [19.003, 0.248], 'hard-2': [19.311, 0.579]
		},
		dirt: {
			'walk-1': [19.95, 0.45], 'walk-2': [20.46, 0.341],
			'run-1': [20.861, 0.234], 'run-2': [21.155, 0.331],
			'land-1': [21.546, 0.252], 'land-2': [21.858, 0.08],
			'light-1': [21.998, 0.339], 'light-2': [22.397, 0.348],
			'hard-1': [22.805, 0.253], 'hard-2': [23.118, 0.323]
		}
	},
	wood: {
		wood: {
			'walk-1': [0.2, 0.291], 'walk-2': [0.551, 0.449],
			'run-1': [1.06, 0.268], 'run-2': [1.388, 0.257],
			'land-1': [1.705, 0.261], 'land-2': [2.026, 0.407],
			'light-1': [2.493, 0.125], 'light-2': [2.678, 0.4],
			'hard-1': [3.138, 0.289], 'hard-2': [3.487, 0.23]
		}
	},
	generated: {
		grass: {
			'walk-1': [0.2, 0.45], 'walk-2': [0.71, 0.45],
			'run-1': [1.22, 0.359], 'run-2': [1.639, 0.355],
			'land-1': [2.054, 0.265], 'land-2': [2.379, 0.372],
			'light-1': [2.811, 0.045], 'light-2': [2.916, 0.053],
			'hard-1': [3.029, 0.036], 'hard-2': [3.125, 0.282]
		},
		gravel: {
			'walk-1': [3.467, 0.45], 'walk-2': [3.977, 0.275],
			'run-1': [4.312, 0.36], 'run-2': [4.732, 0.359],
			'land-1': [5.151, 0.75], 'land-2': [5.961, 0.75],
			'light-1': [6.771, 0.381], 'light-2': [7.212, 0.395],
			'hard-1': [7.667, 0.036], 'hard-2': [7.763, 0.749]
		},
		stone: {
			'walk-1': [8.572, 0.425], 'walk-2': [9.057, 0.445],
			'run-1': [9.562, 0.319], 'run-2': [9.941, 0.264],
			'land-1': [10.265, 0.252], 'land-2': [10.577, 0.744],
			'light-1': [11.381, 0.141], 'light-2': [11.582, 0.4],
			'hard-1': [12.042, 0.034], 'hard-2': [12.136, 0.294]
		},
		metal: {
			'walk-1': [12.49, 0.45], 'walk-2': [13.0, 0.45],
			'run-1': [13.51, 0.337], 'run-2': [13.907, 0.359],
			'land-1': [14.326, 0.43], 'land-2': [14.816, 0.747],
			'light-1': [15.623, 0.4], 'light-2': [16.083, 0.295],
			'hard-1': [16.438, 0.781], 'hard-2': [17.279, 0.624]
		},
		water: {
			'walk-1': [17.963, 0.45], 'walk-2': [18.473, 0.336],
			'run-1': [18.869, 0.36], 'run-2': [19.289, 0.22],
			'land-1': [19.569, 0.685], 'land-2': [20.314, 0.75],
			'light-1': [21.124, 0.168], 'light-2': [21.352, 0.344],
			'hard-1': [21.756, 0.758], 'hard-2': [22.574, 0.85]
		}
	}
};
/** the click that shows how many samples the decoder put in front */
const CLICK_AT = 0.05;

/** the file the takes of a surface are in, '' = it is made, not played @param {string} surface @param {string} version one of VERSIONS (surfaces.js) @returns {Pack | ''} */
export function packOf(surface, version) {
	if (surface in TAKES.more) return version === 'recorded' ? 'more' : '';
	if (version === 'generated') return surface === 'wood' ? 'wood' : 'generated';
	if (surface in TAKES.base) return 'base';
	return version === 'recorded' ? 'recorded' : '';
}

/**
 * Cut a decoded file into one buffer per take.
 * @param {BaseAudioContext} ctx @param {AudioBuffer} all @param {Record<string, Record<string, number[]>>} [table] @returns {Map<string, AudioBuffer>}
 */
export function cutTakes(ctx, all, table = TAKES.base) {
	const data = all.getChannelData(0);
	const sr = all.sampleRate;
	let click = 0;
	const end = Math.min(data.length, Math.round(0.19 * sr));
	while (click < end && Math.abs(data[click]) < 0.25) click++;
	const late = click < end ? click - Math.round(CLICK_AT * sr) : 0;
	/** @type {Map<string, AudioBuffer>} */
	const out = new Map();
	for (const [surface, set] of Object.entries(table))
		for (const [take, [at, seconds]] of Object.entries(set)) {
			const from = Math.max(0, Math.round(at * sr) + late);
			const buffer = ctx.createBuffer(1, Math.max(1, Math.round(seconds * sr)), sr);
			buffer.getChannelData(0).set(data.subarray(from, from + buffer.length));
			out.set(surface + '/' + take, buffer);
		}
	return out;
}

/** @type {Map<Pack, Map<string, AudioBuffer>>} */
const cut = new Map();
/** @type {Map<Pack, Promise<void>>} */
const loading = new Map();

/** Fetch and decode a file once; a failed load is tried again by the next call, at most every few seconds. @param {BaseAudioContext} ctx @param {Pack | ''} pack @returns {Promise<void>} */
export function loadTakes(ctx, pack) {
	if (!pack) return Promise.resolve();
	let p = loading.get(pack);
	if (!p) {
		p = fetch(URLS[pack])
			.then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('takes ' + r.status))))
			.then((bytes) => ctx.decodeAudioData(bytes))
			.then((all) => void cut.set(pack, cutTakes(ctx, all, TAKES[pack])))
			.catch(() => void setTimeout(() => loading.delete(pack), 5000));
		loading.set(pack, p);
	}
	return p;
}

/** @param {Pack} pack @param {string} surface @param {string} take @returns {AudioBuffer | null} */
export const takeOf = (pack, surface, take) => cut.get(pack)?.get(surface + '/' + take) ?? null;
/** which files are here @returns {Pack[]} */
export const takesHere = () => [...cut.keys()];
