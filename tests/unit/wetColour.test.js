import { describe, it, expect } from 'vitest';
import { Color } from 'three';
import { inWater, soakedBy } from '../../src/lib/hair/wetColour.js';

const light = (/** @type {number[]} */ c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const of = (/** @type {string} */ hex) => new Color(hex);
const list = (/** @type {{ r: number, g: number, b: number }} */ c) => [c.r, c.g, c.b];
/** how light wet hair is, as part of its dry light @param {Color} c @param {number} [wet] */
const kept = (c, wet = 1) => light(soakedBy(list(inWater(c, wet, false)), wet)) / light(list(c));

describe('the colour of wet hair', () => {
	it('dry hair, and brown and black hair in water, keep the very same numbers', () => {
		for (const hex of ['#c49a55', '#7c2412', '#7fd6c9', '#6b4226']) expect(list(inWater(of(hex), 0, false))).toEqual(list(of(hex)));
		for (const hex of ['#111111', '#20140c', '#5b2a12', '#6b4226']) expect(list(inWater(of(hex), 1, false))).toEqual(list(of(hex)));
	});
	it('blond stays far lighter than brown, and golden', () => {
		expect(kept(of('#c49a55'))).toBeGreaterThan(4 * kept(of('#6b4226')));
		const [r, g, b] = soakedBy(list(inWater(of('#c49a55'), 1, false)));
		expect(r).toBeGreaterThan(g);
		expect(g).toBeGreaterThan(2 * b);
	});
	it('there is no step between two hair colours', () => {
		const [from, to] = [of('#20140c'), of('#e8c98a')];
		let last = light(soakedBy(list(inWater(from, 1, false))));
		for (let i = 1; i <= 400; i++) {
			const now = light(soakedBy(list(inWater(from.clone().lerp(to, i / 400), 1, false))));
			expect(Math.abs(now - last)).toBeLessThan(0.006);
			last = now;
		}
	});
	it('it gets darker with the water and never lighter again', () => {
		for (const hex of ['#c49a55', '#7c2412', '#7fd6c9', '#8a5a34']) {
			let least = 1;
			for (let w = 0; w <= 1.0001; w += 0.05) {
				const now = kept(of(hex), Math.min(1, w));
				expect(now).toBeLessThan(least + 0.01);
				least = Math.min(least, now);
			}
		}
	});
});
