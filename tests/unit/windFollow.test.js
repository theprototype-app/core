// @ts-nocheck
// Who follows the scene wind: nodes placed now do, nodes from an old scene keep their own numbers.
import { describe, it, expect } from 'vitest';
import { blownSway, windRatio, swayParams, WIND_REF } from '../../src/lib/motion/swayCore.js';
import { normalizeJiggle, jiggleState, stepJiggle } from '../../src/lib/sim/jiggleCore.js';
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
