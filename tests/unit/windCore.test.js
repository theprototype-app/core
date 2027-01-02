// @ts-nocheck
import { describe, it, expect, afterEach } from 'vitest';
import { windOf, gustFactor, windVector, MAX_WIND, MAX_WIND_TOTAL } from '../../src/lib/wind/windCore.js';
import { windAt, hasWind, setSceneWind, setWindZones, needWind } from '../../src/lib/wind/windField.js';

await needWind(); // the lazy half; without it the air is still

const zone = (o) => ({ shape: 'fan', pos: [0, 0, 0], dir: [1, 0, 0], strength: 10, length: 10, radius: 2, falloff: 0.5, ...o });

describe('windOf', () => {
	it('reads still air as null', () => {
		for (const v of [null, undefined, 5, 'x', [], {}, { strength: 0 }, { strength: NaN }, { strength: -3 }, { strength: '9' }]) expect(windOf(v)).toBeNull();
	});
	it('keeps known keys only, in range', () => {
		expect(windOf({ strength: 1e9, gust: 7, direction: 30, evil: 1 })).toEqual({ strength: MAX_WIND, gust: 1, direction: 30 });
		expect(windOf({ strength: 5, gust: NaN, direction: Infinity })).toEqual({ strength: 5, gust: 0.5, direction: 0 });
	});
	it('wraps the direction and is stable when applied twice', () => {
		expect(windOf({ strength: 5, direction: 270 }).direction).toBe(-90);
		for (const direction of [-180, 180, 181, -541, 0.1]) {
			const once = windOf({ strength: 5, direction });
			expect(windOf(once)).toEqual(once);
		}
	});
});

describe('gustFactor', () => {
	const w = { direction: 0, strength: 8, gust: 1 };
	it('is steady at gust 0 and stays in 0.4..1.6', () => {
		expect(gustFactor({ ...w, gust: 0 }, 3, 4, 5)).toBe(1);
		let lo = 9, hi = 0;
		for (let t = 0; t < 400; t += 0.1) {
			const g = gustFactor(w, 0, 0, t);
			lo = Math.min(lo, g);
			hi = Math.max(hi, g);
		}
		expect(lo).toBeGreaterThanOrEqual(0.4);
		expect(hi).toBeLessThanOrEqual(1.6);
		expect(hi - lo).toBeGreaterThan(0.8);
	});
	it('travels downwind at the wind speed, and is even across the wind', () => {
		expect(gustFactor(w, 16, 0, 12)).toBeCloseTo(gustFactor(w, 0, 0, 10), 9);
		expect(gustFactor(w, 0, 50, 10)).toBeCloseTo(gustFactor(w, 0, 0, 10), 9);
		expect(gustFactor(w, 16, 0, 10)).not.toBeCloseTo(gustFactor(w, 0, 0, 10), 2);
	});
	it('does not jump when the day clock wraps', () => {
		expect(gustFactor(w, 3, 0, 86400)).toBeCloseTo(gustFactor(w, 3, 0, 0), 6);
	});
});

describe('windVector', () => {
	it('blows toward the direction: 0 = +x, 90 = -z', () => {
		const a = windVector({ direction: 0, strength: 5, gust: 0 }, null, 0, 0, 0, 0);
		const b = windVector({ direction: 90, strength: 5, gust: 0 }, null, 0, 0, 0, 0);
		[5, 0, 0].forEach((v, i) => expect(a[i]).toBeCloseTo(v, 9));
		[0, 0, -5].forEach((v, i) => expect(b[i]).toBeCloseTo(v, 9));
	});
	it('a fan fades along its length and is nothing behind, beside or past it', () => {
		const at = (x, y = 0) => windVector(null, [zone()], x, y, 0, 0)[0];
		expect(at(0)).toBe(10);
		expect(at(5)).toBeCloseTo(5, 9);
		for (const v of [at(-0.1), at(10.1), at(1, 3)]) expect(v).toBe(0);
	});
	it('a tunnel is even from end to end', () => {
		const at = (x) => windVector(null, [zone({ shape: 'tunnel' })], x, 0, 0, 0)[0];
		expect([at(0), at(9.9)]).toEqual([10, 10]);
	});
	it('a blast pushes outwards and is finite at its middle', () => {
		const q = [zone({ shape: 'blast', radius: 4 })];
		expect(windVector(null, q, 0, 0, 0, 0)).toEqual([0, 0, 0]);
		expect(windVector(null, q, -1, 0, 0, 0)[0]).toBeCloseTo(-10, 9);
		expect(windVector(null, q, 0, 5, 0, 0)).toEqual([0, 0, 0]);
	});
	it('caps the total and reuses the out array', () => {
		const out = [9, 9, 9];
		const v = windVector({ direction: 0, strength: 40, gust: 0 }, Array(8).fill(zone({ strength: 40 })), 0, 0, 0, 0, out);
		expect(v).toBe(out);
		expect(Math.hypot(...v)).toBeCloseTo(MAX_WIND_TOTAL, 6);
	});
});

describe('windField', () => {
	afterEach(() => {
		setSceneWind(null);
		setWindZones([]);
	});
	it('fills in the live scene wind and zones', () => {
		expect(hasWind()).toBe(false);
		expect(windAt(1, 2, 3, 4)).toEqual([0, 0, 0]);
		setSceneWind({ direction: 0, strength: 5, gust: 0 });
		setWindZones([zone()]);
		expect(hasWind()).toBe(true);
		expect(windAt(0, 0, 0, 0)[0]).toBe(15);
	});
});
