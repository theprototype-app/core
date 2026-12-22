// Settings made safe, what holds a wall up, and what a hit does to it.
import { describe, expect, it } from 'vitest';
import { breakableOf, webOf, strike, unheld, powerOf, hitOf, speedToBreak, BREAK_PRESETS } from '../../src/lib/breaking/breakCore.js';

/** a wall of w x h unit blocks */
function wall(w = 5, h = 4) {
	const pieces = [];
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++)
			pieces.push({
				id: y * w + x, center: [x + 0.5, y + 0.5, 0.25], volume: 0.5, min: [x, y, 0], max: [x + 1, y + 1, 0.5],
				touches: [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].filter(([a, b]) => a >= 0 && a < w && b >= 0 && b < h).map(([a, b]) => ({ to: b * w + a, area: 0.5 }))
			});
	return pieces;
}
const cfg = /** @type {any} */ (breakableOf({ pattern: 'brick' }));

describe('breakableOf', () => {
	it('null for what is none, defaults of its pattern, limits', () => {
		expect(breakableOf(null)).toBe(null);
		expect(breakableOf([])).toBe(null);
		expect(breakableOf({ pattern: 'glass' })).toMatchObject({ hold: 'edges', strength: BREAK_PRESETS.glass.strength });
		expect(breakableOf({ pattern: 'x', pieces: 1e9, strength: NaN, inside: 'url(evil)', seed: -4, debris: Infinity })).toMatchObject({ pattern: 'stone', pieces: 200, strength: 0.65, inside: 'auto', seed: 0, debris: 20 });
	});
	it('stronger needs more speed, heavier needs less', () => {
		expect(speedToBreak(1)).toBeGreaterThan(speedToBreak(0.5) * 4);
		expect(powerOf(cfg, 6, 1)).toBeGreaterThan(1);
		expect(powerOf(cfg, 2, 1)).toBeLessThan(1);
		expect(powerOf(cfg, 2, 100)).toBeGreaterThan(1);
	});
});
describe('what holds it up', () => {
	it('a wall stands on its bottom, a pane sits in its frame, none is held by nothing', () => {
		expect(webOf(wall(), 'bottom').held.size).toBe(5);
		expect(webOf(wall(), 'edges').held.size).toBe(14);
		expect(webOf(wall(), 'none').held.size).toBe(0);
		// turned over, the other side is down
		expect([...webOf(wall(), 'bottom', { up: [0, -1, 0] }).held]).toEqual([15, 16, 17, 18, 19]);
	});
	it('a hole in the middle leaves the rest standing', () => {
		expect(unheld(webOf(wall(), 'bottom'), new Set([12]))).toEqual([]);
	});
	it('cut the legs and what was on them falls in one chunk', () => {
		const got = unheld(webOf(wall(), 'bottom'), new Set([0, 1, 2, 3, 4]));
		expect(got.length).toBe(1);
		expect(got[0].length).toBe(15);
	});
});
describe('strike', () => {
	const web = webOf(wall(), 'bottom');
	it('holds under a tap, loses a piece to a knock and more to a blow', () => {
		const at = [2.5, 2.5, 0.25];
		expect(strike(web, cfg, new Set(), { p: at, w: 0.9 })).toBe(null);
		expect(strike(web, cfg, new Set(), { p: at, w: 1 })?.loose).toEqual([12]);
		expect(strike(web, cfg, new Set(), { p: at, w: 6 })?.loose.length).toBeGreaterThan(5);
		// all of it: every piece once, some of them still in small groups that hang together
		const all = strike(web, cfg, new Set(), { p: at, w: 0, all: true });
		expect([...(all?.loose ?? []), ...(all?.falls.flat() ?? [])].sort((a, b) => a - b)).toEqual(web.ids.slice().sort((a, b) => a - b));
		expect(all?.falls.some((l) => l.length > 1)).toBe(true);
	});
	it('a hit through the hole hits nothing', () => {
		expect(strike(web, cfg, new Set(web.ids.filter((id) => id !== 0)), { p: [4.5, 3.5, 0.25], w: 1 })).toBe(null);
	});
});
describe('hitOf', () => {
	const good = { p: [0, 1, 0], d: [0, 0, 1], w: 2, t: 5, loose: [1, 2], falls: [[3, 4], [5]] };
	it('takes a good one, and each piece once', () => {
		const gone = new Set([2]);
		expect(hitOf(good, gone)).toEqual({ ...good, loose: [1] });
		expect(gone.size).toBe(5);
		expect(hitOf(good, gone)).toMatchObject({ loose: [], falls: [] });
	});
	it('refuses what is none', () => {
		for (const bad of [null, {}, { ...good, p: [0, 1] }, { ...good, p: [NaN, 0, 0] }, { ...good, d: [9, 0, 0] }, { ...good, loose: 'x' }, { ...good, falls: {} }]) expect(hitOf(bad, new Set())).toBe(null);
		expect(hitOf({ ...good, loose: [-1, 1.5, '7', 1e9], falls: [] }, new Set())).toMatchObject({ loose: [], falls: [] });
	});
	it('how it moved itself is kept, or left out when it is nonsense', () => {
		const raw = { p: [0, 0, 0], d: [0, 0, 1], w: 2, t: 5, loose: [1], falls: [] };
		expect(hitOf({ ...raw, v: [1, -4, 0] }, new Set())?.v).toEqual([1, -4, 0]);
		for (const v of [undefined, [1e9, 0, 0], 'x', [NaN, 0, 0]]) expect('v' in /** @type {any} */ (hitOf({ ...raw, v }, new Set()))).toBe(false);
	});
});
