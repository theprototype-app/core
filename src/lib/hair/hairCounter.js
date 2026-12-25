// One head's count from the hair as it hangs to the numbers the shader reads (hairCount.js does the steps). It asks for nothing but its letter, so it runs in the worker
// (hairCount.worker.js) and on the page alike (the first count, a snap turn, a film, a page without workers).
import { countGrid, fitCount, isBed, layHairs, packCount, packPair, placeHairs, reread, sumCount, sumLight } from './hairCount.js';
import { POINTS, depthAt } from './strandsCore.js';

/** the numbers at the head of a letter; the answer writes the box it was counted in over the first six */
export const LETTER = { wet: 0, pull: 1, puff: 2, short: 3, wide: 4, share: 5, cols: 6, no: 9, alone: 10, room: 16 };
/** and what stands in a letter that asks for the lights alone; its answer writes the box from `box` on */
export const LIT = { no: 0, gone: 1, share: 2, ways: 3, cols: 9, box: 12, size: 18 };

/** What a count needs of a head once: the hairs it looks at, and the head itself
 * @param {{ size: number, some: number, n: number, guides: number, field: any, lists: Record<string, ArrayLike<number>> }} o lists: aRoot aLock aGuide aBlend aRand normal, of all hairs */
export function headOf({ size, some, n, guides, field, lists }) {
	/** @type {Record<string, Float32Array>} */
	const few = {};
	const all = lists.aRand.length / 4;
	for (const [name, list] of Object.entries(lists)) {
		const wide = name === 'normal' ? 3 : list.length / all;
		const out = (few[name] = new Float32Array(some * wide));
		for (let s = 0; s < some; s++) for (let k = 0, i = Math.floor((s * n) / some); k < wide; k++) out[s * wide + k] = list[i * wide + k];
	}
	return { size, some, each: n / some, guides, field: { size: field.size, min: [...field.min], cell: [...field.cell], data: field.data }, few };
}
/** @typedef {ReturnType<typeof headOf>} Head */
/** how long a letter is: the numbers, the guides' points, their matrices there and back, their sides @param {number} guides */
export const letterFor = (guides) => new Float32Array(LETTER.room + guides * (POINTS * 3 + 33));

/** @param {Head} head */
export function counterOf(head) {
	const { size, some, each, guides, field, few } = head;
	const grid = countGrid(size);
	const places = new Float32Array(some * POINTS * 3);
	const [lo, hi] = [[0, 0, 0], [0, 0, 0]];
	const kept = () => ({ no: -1, alone: false, hair: new Float32Array(size ** 3), head: new Uint8Array(size ** 3), min: [0, 0, 0], cell: [1, 1, 1] });
	/** the last count, and the one the page shows */
	const [next, shown] = [kept(), kept()];
	const from = new Float32Array(size ** 3);
	const hair = new Float32Array(size ** 3);
	/** how the lights differ from what they were in the box before, and how far the hair had come when that was seen: it fades, or the head would jump in brightness */
	const off = [new Float32Array(size ** 3), new Float32Array(size ** 3)];
	let offAt = 1;
	return {
		grid,
		places,
		some,
		/** @param {Float32Array} m the letter @param {Uint16Array} data the numbers go in here @returns {boolean} false: the hair has no place, nothing was written */
		count(m, data) {
			const [P, T] = [LETTER.room, LETTER.room + guides * POINTS * 3];
			const cols = [m[LETTER.cols], m[LETTER.cols + 1], m[LETTER.cols + 2]];
			placeHairs(places, /** @type {any} */ ({ some, n: some, points: m.subarray(P, T), to: m.subarray(T, T + guides * 16), back: m.subarray(T + guides * 16, T + guides * 32), sides: m.subarray(T + guides * 32), ...few, pull: m[LETTER.pull], puff: m[LETTER.puff], short: m[LETTER.short], wet: m[LETTER.wet] }), lo, hi);
			if (!Number.isFinite(lo[0] + lo[1] + lo[2] + hi[0] + hi[1] + hi[2])) return false;
			// a cell counts as head only when all of it is: hair on the skin is not in the head
			fitCount(grid, lo, hi, (x, y, z, cell) => depthAt(field, x, y, z) < -0.6 * cell);
			layHairs(grid, places, some, cols, (s) => m[LETTER.wide] * (isBed(few.aRand, few.aBlend, s) ? 3 : 0.6) * each);
			const wide = grid.cell.map((v, a) => v * cols[a]);
			// hair at rest: the last count stays (held against the last one that was shown, so a slow change comes through)
			if (next.no >= 0 && !(m[LETTER.alone] > 0) && [0, 1, 2].every((a) => next.min[a] === grid.min[a] && next.cell[a] === grid.cell[a])) {
				let [other, all] = [0, 0];
				for (let o = 0; o < grid.hair.length; o++) {
					other += Math.abs(grid.hair[o] - next.hair[o]);
					all += grid.hair[o];
				}
				if (other < 0.02 * all) return false;
			}
			sumCount(grid, wide, m[LETTER.share]);
			packCount(grid, data);
			for (let a = 0; a < 3; a++) [m[a], m[a + 3]] = [grid.min[a], grid.cell[a]];
			next.hair.set(grid.hair);
			next.head.set(grid.head);
			Object.assign(next, { no: m[LETTER.no], alone: m[LETTER.alone] > 0, min: [...grid.min], cell: [...grid.cell] });
			return true;
		},
		/** The two lights as they stand now, through the hair as it is now: on its way from the count before to the one that is shown. What the page did in every picture
		 * @param {Float32Array} l @param {Uint16Array} data two numbers a cell @returns {boolean} */
		light(l, data) {
			const no = l[LIT.no];
			const g = l[LIT.gone];
			const both = () => {
				const wide = shown.cell.map((v, a) => v * l[LIT.cols + a]);
				for (const i of /** @type {const} */ ([0, 1])) {
					const way = [0, 1, 2].map((a) => l[LIT.ways + i * 3 + a]);
					if (Math.hypot(...way) > 0.5) sumLight({ size, hair, head: shown.head, lights: grid.lights }, wide, l[LIT.share], way, i);
				}
			};
			let other = false;
			if (next.no === no && shown.no !== no) {
				// that count is shown from now on: the hair starts from where it had come to
				offAt = 1;
				if (shown.no < 0 || next.alone) from.set(next.hair);
				else if ([0, 1, 2].every((a) => shown.min[a] === next.min[a] && shown.cell[a] === next.cell[a])) from.set(hair);
				else {
					other = g < 1;
					if (other) both();
					if (other) for (const i of [0, 1]) reread(size, shown, next, grid.lights[i], off[i], 1, 1, 0, 1);
					reread(size, shown, next, hair, from, 1, 1, 0, next.cell.reduce((v, c, a) => (v * c) / shown.cell[a], 1));
				}
				shown.hair.set(next.hair);
				shown.head.set(next.head);
				Object.assign(shown, { no, min: next.min, cell: next.cell });
			}
			if (shown.no !== no) return false;
			for (let o = 0; o < hair.length; o++) hair[o] = from[o] + (shown.hair[o] - from[o]) * g;
			both();
			if (other) {
				offAt = g;
				for (const i of [0, 1]) for (let o = 0; o < hair.length; o++) off[i][o] -= grid.lights[i][o];
			}
			const left = offAt < 1 ? (1 - g) / (1 - offAt) : 0;
			if (left > 0) for (const i of [0, 1]) for (let o = 0; o < hair.length; o++) grid.lights[i][o] = Math.max(0, grid.lights[i][o] + off[i][o] * left);
			packPair(grid.lights, data);
			for (let a = 0; a < 3; a++) [l[LIT.box + a], l[LIT.box + 3 + a]] = [shown.min[a], shown.cell[a]];
			return true;
		}
	};
}
