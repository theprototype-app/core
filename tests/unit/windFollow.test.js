// @ts-nocheck
// Who follows the scene wind: nodes placed now do, nodes from an old scene keep their own numbers.
import { describe, it, expect } from 'vitest';
import { blownSway, windRatio, swayParams, clothBlow, WIND_REF } from '../../src/lib/motion/swayCore.js';
import { normalizeJiggle, jiggleState, stepJiggle } from '../../src/lib/sim/jiggleCore.js';
import { leanOf } from '../../src/lib/wind/scatterWind.js';
import { airPush } from '../../src/lib/wind/windCore.js';
import { findNodeSpec, freshData } from '../../src/lib/nodeCatalog.js';

const box = { min: [-0.5, 0, -0.5], max: [0.5, 2, 0.5] };

describe('fresh data', () => {
	it('a sway / water / jiggle placed now follows; a saved one with no marker does not', () => {
		expect(freshData(findNodeSpec('windsway')).source).toBe('scene');
		expect(freshData(findNodeSpec('waterflow')).source).toBe('scene');
		expect(freshData(findNodeSpec('jiggle')).windFollow).toBe(1);
		expect(findNodeSpec('windsway').defaults.source).toBe('own');
		expect(normalizeJiggle({ stiffness: 50 }).windFollow).toBe(0);
	});
	it('is the defaults for every other node', () => {
		const spec = findNodeSpec('spin');
		expect(freshData(spec)).toEqual(spec.defaults);
	});
});

describe('sway in the scene wind', () => {
	it('moves its own strength at the reference wind, more in more, never past four times', () => {
		const at = (v) => blownSway({ strength: 0.2, gust: 0.9 }, [v, 0, 0]);
		expect(at(WIND_REF)).toMatchObject({ strength: 0.2, gust: 0 });
		expect(at(WIND_REF * 2).strength).toBeCloseTo(0.4, 9);
		expect(at(60).strength).toBeCloseTo(0.8, 9);
		expect(at(0).strength).toBe(0);
		expect(windRatio([0, 3, 4])).toBe(1);
	});
	it('bends where the wind goes', () => {
		const p = swayParams(blownSway({ mode: 'plant' }, [0, 0, -5]), box, [0, 0, -1], 3);
		expect(p.bend[2]).toBeCloseTo(-1, 9);
		expect(p.strength).toBeCloseTo(0.15, 9);
	});
});

describe('jiggle in the scene wind', () => {
	const settle = (air) => {
		const s = jiggleState();
		const p = normalizeJiggle({ gravity: 0, damping: 1 });
		for (let i = 0; i < 300; i++) stepJiggle(s, [0, 0, 0], p, 1 / 60, i / 60, undefined, air);
		return s.d;
	};
	it('leans downwind; no air leaves it at rest', () => {
		expect(settle(null)).toEqual([0, 0, 0]);
		const d = settle([0, 0, -12]);
		expect(d[2]).toBeCloseTo(-12 / 120, 3);
		expect(d[0]).toBe(0);
	});
	it('the push scales with the follow amount and keeps its heading', () => {
		const a = airPush([10, 0, -10], 1, 4);
		const b = airPush([10, 0, -10], 0.5, 4);
		expect(a[0]).toBeGreaterThan(0);
		expect(a[0]).toBeCloseTo(-a[2], 9);
		expect(b[0]).toBeCloseTo(a[0] / 2, 9);
	});
});

describe('cloth in the scene wind', () => {
	const DOWN = [0, -1, 0], UP = [0, 1, 0], Z = [0, 0, 1], X = [1, 0, 0];
	const end = (axis, d, len) => Math.hypot(...axis.map((a, i) => a * len + d[i]));
	it('washing swings downwind and lifts, more in more wind, and keeps its length', () => {
		const calm = clothBlow(DOWN, Z, 1.1, Z, 2, UP);
		const gale = clothBlow(DOWN, Z, 1.1, Z, 24, UP);
		expect(calm[2]).toBeGreaterThan(0);
		expect(gale[2]).toBeGreaterThan(calm[2]);
		expect(gale[1]).toBeGreaterThan(0.5);
		for (const d of [calm, gale]) expect(end(DOWN, d, 1.1)).toBeCloseTo(1.1, 9);
	});
	it('a flag droops in a light wind and stands out in a gale', () => {
		const calm = clothBlow(X, Z, 2, X, 1, UP);
		const gale = clothBlow(X, Z, 2, X, 24, UP);
		expect(calm[1]).toBeLessThan(-1);
		expect(Math.abs(gale[1])).toBeLessThan(0.05);
		expect(end(X, calm, 2)).toBeCloseTo(2, 9);
	});
	it('one that does not follow the scene wind is drawn as before', () => {
		const p = swayParams({ mode: 'flag', anchor: 'left', strength: 3 }, { min: [0, 0, 0], max: [2, 1, 0.02] }, X, 1);
		expect(p.blow).toEqual([0, 0, 0, 0]);
		expect(p.strength).toBeGreaterThan(1);
	});
});

describe('scattered plants', () => {
	it('grass bends more of its height than a tree does', () => {
		expect(leanOf(0.4) / 0.4).toBeGreaterThan(2 * (leanOf(5) / 5));
		expect(leanOf(5)).toBeGreaterThan(leanOf(0.4));
	});
	it('a row of washing does not lift as one: each piece has its own weight', () => {
		const air = (seed) => ({ speed: 8, up: [0, 1, 0], seed });
		const lift = (seed) => swayParams({ mode: 'flag', anchor: 'top', source: 'scene', strength: 0.2 }, box, [0, 0, 1], 0, air(seed)).blow[1];
		// two seeds at the same moment of the gust, so only the weight differs
		expect(Math.abs(lift(0.4) - lift(0.2))).toBeGreaterThan(0.05);
	});
});
