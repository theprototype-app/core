// WORLD SOUNDS: the recorded takes of grass, wood and stone (sources and licence: SOURCES.md). One file, fetched and decoded once,
// the first time a scene plays a step or a hit; until it is there those three surfaces are silent, the others already sound.
import url from './takes.mp3?url';

/** where each take is: [start, length] in seconds @type {Record<string, Record<string, number[]>>} */
export const TAKES = {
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
};
/** the click that shows how many samples the decoder put in front */
const CLICK_AT = 0.05;

/**
 * Cut the decoded file into one buffer per take.
 * @param {BaseAudioContext} ctx @param {AudioBuffer} all @returns {Map<string, AudioBuffer>}
 */
export function cutTakes(ctx, all) {
	const data = all.getChannelData(0);
	const sr = all.sampleRate;
	let click = 0;
	const end = Math.min(data.length, Math.round(0.19 * sr));
	while (click < end && Math.abs(data[click]) < 0.25) click++;
	const late = click < end ? click - Math.round(CLICK_AT * sr) : 0;
	/** @type {Map<string, AudioBuffer>} */
	const out = new Map();
	for (const [surface, set] of Object.entries(TAKES))
		for (const [take, [at, seconds]] of Object.entries(set)) {
			const from = Math.max(0, Math.round(at * sr) + late);
			const buffer = ctx.createBuffer(1, Math.max(1, Math.round(seconds * sr)), sr);
			buffer.getChannelData(0).set(data.subarray(from, from + buffer.length));
			out.set(surface + '/' + take, buffer);
		}
	return out;
}

/** @type {Map<string, AudioBuffer> | null} */
let cut = null;
/** @type {Promise<void> | null} */
let loading = null;

/** Fetch and decode once; a failed load is tried again by the next call, at most every few seconds. @param {BaseAudioContext} ctx @returns {Promise<void>} */
export function loadTakes(ctx) {
	loading ??= fetch(url)
		.then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('takes ' + r.status))))
		.then((bytes) => ctx.decodeAudioData(bytes))
		.then((all) => void (cut = cutTakes(ctx, all)))
		.catch(() => void setTimeout(() => (loading = null), 5000));
	return loading;
}

/** @param {string} surface @param {string} take @returns {AudioBuffer | null} */
export const takeOf = (surface, take) => cut?.get(surface + '/' + take) ?? null;
