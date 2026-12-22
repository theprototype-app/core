// One thing cut into pieces and laid out as ONE mesh: what the worker does (breakWorker.js) and what the unit tests
// run in node. Everything is in the thing's own axes, in metres (its scale is in the numbers).

import { fracture, roughen, hullPoints, boundsOf, massOf } from './fractureCore.js';

/** how rough a broken face is: `amount` and `scale` in sizes of a piece, `times` the lids are cut finer
 * @type {Record<string, {amount: number, scale: number, times: number}>} */
const ROUGH = {
	stone: { amount: 0.1, scale: 0.45, times: 2 },
	brick: { amount: 0.03, scale: 0.25, times: 1 },
	wood: { amount: 0.05, scale: 0.2, times: 1 },
	glass: { amount: 0, scale: 1, times: 0 }
};

/** corners the broken faces of one thing may have */
const MOST = 90000;
const MOST_LOW = 24000;

/**
 * @typedef {{corners: Float64Array | number[], mats: number[] | Int32Array, slots: number, pattern: string, pieces: number, seed: number,
 *   grain?: string, at?: number[] | null, same?: boolean, low?: boolean}} Job slots = how many materials it has; same = a
 *   broken face takes the first of them, else one of its own (number `slots`)
 * @typedef {{id: number, center: number[], volume: number, touches: {to: number, area: number}[], min: number[], max: number[],
 *   hull: Float32Array, ranges: number[][], open: boolean}} Cut ranges = [first corner, corners] in the mesh
 * @typedef {{pieces: Cut[], position: Float32Array, normal: Float32Array, uv: Float32Array, groups: number[][]}} CutMesh
 *   groups = [first corner, corners, material]
 */

/** @param {Job} job @returns {CutMesh} */
export function cutUp(job) {
	const made = fracture(/** @type {any} */ ({ corners: job.corners, mats: job.mats }), { pattern: job.pattern, pieces: job.pieces, seed: job.seed, grain: job.grain, at: job.at });
	const volume = Math.abs(massOf(job.corners).volume) || boundsOf(job.corners).size ** 3 * 0.01;
	const one = Math.cbrt(volume / Math.max(1, made.length));
	const r = ROUGH[job.pattern] ?? ROUGH.stone;
	// every round makes four faces of one: as many rounds as the drawn mesh can pay for
	const lids = made.reduce((n, p) => n + p.mats.reduce((/** @type {number} */ k, /** @type {number} */ m) => k + (m < 0 ? 1 : 0), 0), 0);
	let times = job.low ? Math.max(0, r.times - 1) : r.times;
	while (times > 0 && lids * 3 * 4 ** times > (job.low ? MOST_LOW : MOST)) times--;
	/** @type {Cut[]} */
	const pieces = [];
	const all = made.map((piece) => {
		const b = boundsOf(piece.corners);
		pieces.push({ id: piece.id, center: piece.center, volume: piece.volume, touches: piece.touches, min: b.min, max: b.max, hull: hullPoints(piece), ranges: [], open: piece.open });
		return roughen(piece, { amount: r.amount * one, scale: r.scale * one, times });
	});
	const count = all.reduce((n, p) => n + p.mats.length * 3, 0);
	// the inside has a grain of its own, laid on along the axes; wood's runs along the wood
	const box = boundsOf(job.corners);
	const sizes = [0, 1, 2].map((k) => box.max[k] - box.min[k]);
	const longest = sizes.indexOf(Math.max(...sizes));
	const along = job.grain && 'xyz'.includes(job.grain) ? 'xyz'.indexOf(job.grain) : longest;
	// (a splinter is longest the way its board runs)
	const longOf = (/** @type {Cut} */ p) => [0, 1, 2].reduce((a, k) => (p.max[k] - p.min[k] > p.max[a] - p.min[a] ? k : a), 0);
	const tile = Math.max(0.05, one * 1.3);
	const position = new Float32Array(count * 3);
	const normal = new Float32Array(count * 3);
	const uv = new Float32Array(count * 2);
	/** @type {number[][]} */
	const groups = [];
	let to = 0;
	for (let slot = 0; slot <= job.slots; slot++) {
		const from = to;
		all.forEach((piece, i) => {
			const start = to;
			const own = job.pattern === 'wood' && along === longest ? longOf(pieces[i]) : along;
			for (let t = 0; t < piece.mats.length; t++) {
				const m = piece.mats[t];
				if ((m >= 0 ? Math.min(m, job.slots - 1) : job.same ? 0 : job.slots) !== slot) continue;
				for (let c = 0; c < 3; c++, to++) {
					const k = (t * 3 + c) * 8;
					// a hair bigger than it is: edges that meet corners halfway would let the light through
					for (let q = 0; q < 3; q++) position[to * 3 + q] = piece.corners[k + q] + (piece.corners[k + q] - piece.center[q]) * 0.0006;
					normal.set([piece.corners[k + 3], piece.corners[k + 4], piece.corners[k + 5]], to * 3);
					if (slot < job.slots) uv.set([piece.corners[k + 6], piece.corners[k + 7]], to * 2);
					else {
						const n = [3, 4, 5].map((q) => Math.abs(piece.corners[t * 24 + q]));
						const face = n.indexOf(Math.max(...n));
						const [a, b] = [0, 1, 2].filter((q) => q !== face);
						const [u, v] = a === own ? [b, a] : [a, b];
						uv.set([piece.corners[k + u] / tile + piece.id * 0.37, piece.corners[k + v] / tile + piece.id * 0.61], to * 2);
					}
				}
			}
			if (to > start) pieces[i].ranges.push([start, to - start]);
		});
		if (to > from) groups.push([from, to - from, slot]);
	}
	return { pieces, position, normal, uv, groups };
}
