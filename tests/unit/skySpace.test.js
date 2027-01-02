// @ts-nocheck
// gaps-look-perf: the Space sky preset (stars all around, no ground, no sky photo)
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { PRESET_WHY, skyStarsOf, starField } from '../../src/lib/envPresetCore.js';
import { sanitizePayload } from '../../src/lib/tpenvCore.js';

// environment.js needs the app (runes): the built-in table is read from its source, as envPresetCore.test does
const SRC = fs.readFileSync('src/lib/environment.js', 'utf8');
const TABLE = SRC.slice(SRC.indexOf('export const ENVIRONMENT_PRESETS'), SRC.indexOf('/** name-indexable view'));
const ENVIRONMENT_PRESETS = new Function('return ' + TABLE.slice(TABLE.indexOf('{'), TABLE.lastIndexOf('}') + 1))();

describe('Space sky preset', () => {
	it('is a built-in with stars, a dark background and no sky photo, fog or gradient', () => {
		const p = ENVIRONMENT_PRESETS.space;
		expect(p.label).toBe('Space');
		expect(skyStarsOf(p)).toBe(true);
		expect(p.hdri).toBeUndefined();
		expect(p.fog).toBeNull();
		expect(p.gradient).toBeUndefined();
		expect(typeof PRESET_WHY.space).toBe('string');
	});
	it('no other built-in has stars; a malformed value reads as none', () => {
		for (const [key, p] of Object.entries(ENVIRONMENT_PRESETS)) if (key !== 'space') expect(skyStarsOf(p), key).toBe(false);
		expect(skyStarsOf({ stars: 'yes' })).toBe(false);
		expect(skyStarsOf(null)).toBe(false);
	});
	it('a look file keeps the stars field, and drops a value that is not true or false', () => {
		expect(sanitizePayload({ label: 'Deep', background: '#000000', stars: true }).stars).toBe(true);
		expect(sanitizePayload({ label: 'Deep', background: '#000000', stars: 'many' }).stars).toBeUndefined();
	});
	it('the star field is the same every time and covers the whole sphere evenly', () => {
		const a = starField();
		const b = starField();
		expect(a.length).toBe(2600);
		expect(a).toEqual(b);
		expect(a.every((s) => s.u >= 0 && s.u < 1 && s.v >= 0 && s.v <= 1 && s.light > 0 && s.light <= 1)).toBe(true);
		// even over the sphere: half the stars above the horizon, and few in the polar caps (cos > 0.9 is 5% of a sphere)
		const up = a.filter((s) => s.v < 0.5).length;
		expect(up).toBeGreaterThan(1150);
		expect(up).toBeLessThan(1450);
		const cap = a.filter((s) => Math.cos(s.v * Math.PI) > 0.9).length;
		expect(cap).toBeGreaterThan(80);
		expect(cap).toBeLessThan(190);
	});
});
