// @ts-nocheck
// The connected AI's `wind` on set_look sky: names, partial edits, ranges refused.
import { describe, it, expect } from 'vitest';
import { planWind as plan } from '../../src/lib/ai/sceneSetupCore.js';
import { windOf } from '../../src/lib/wind/windCore.js';
import { WIND_PRESETS, windPresetOf } from '../../src/lib/wind/windPresets.js';

const planWind = (v, now) => plan(v, now, WIND_PRESETS);

describe('planWind', () => {
	it('a name sets the strength and gusts and keeps the heading', () => {
		expect(planWind('Storm', { direction: 45, strength: 3, gust: 0 }).wind).toEqual({ ...WIND_PRESETS.storm, direction: 45 });
		expect(planWind('still', { direction: 45, strength: 3, gust: 0 }).wind).toBeNull();
		expect(planWind(null, null)).toEqual({ wind: null, words: 'no wind' });
	});
	it('an object changes only what it names', () => {
		expect(planWind({ direction: 90 }, { direction: 0, strength: 12, gust: 0.2 }).wind).toEqual({ direction: 90, strength: 12, gust: 0.2 });
		expect(planWind({ strength: 0 }, { direction: 0, strength: 12, gust: 0.2 }).wind).toBeNull();
	});
	it('refuses what is out of range or unknown', () => {
		for (const v of ['hurricane', 'constructor', { strength: 41 }, { gust: -1 }, { direction: 'east' }, { speed: 3 }, [], 7]) expect(planWind(v, null).error).toMatch(/^wind/);
	});
	it('every preset is itself after the normalizer, and is found again', () => {
		for (const [k, p] of Object.entries(WIND_PRESETS)) {
			expect(windOf(p)).toEqual(p);
			expect(windPresetOf(p)).toBe(k);
		}
		expect(windPresetOf({ direction: 0, strength: 5, gust: 0.1 })).toBeNull();
	});
});
