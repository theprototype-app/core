// @ts-nocheck — ad hoc fixtures (the checkJs rule for test fixtures)
import { describe, it, expect } from 'vitest';
import { particleCap, countForDensity, PARTICLE_CAPS, particlePreset } from '../../src/lib/particlePresets.js';

describe('gaps-kits: rain streaks and weather caps', () => {
	it('rain draws stretched drops (streaks), not round point sprites', () => {
		const rain = particlePreset('rain');
		expect(rain.render).toBe('stretch');
		expect(rain.stretch).toBeGreaterThan(0);
		expect(rain.ground).toBe('splash');
	});
	it('weather may hold more drops on high and medium; other emitters and VR keep the base cap', () => {
		expect(particleCap({ ground: 'splash' }, 'high', false)).toBe(4000);
		expect(particleCap({ ground: 'settle' }, 'auto', false)).toBe(4000);
		expect(particleCap({ ground: 'splash' }, 'medium', false)).toBe(2000);
		expect(particleCap({ ground: 'splash' }, 'low', false)).toBe(PARTICLE_CAPS.base);
		expect(particleCap({ ground: 'splash' }, 'high', true)).toBe(PARTICLE_CAPS.base);
		expect(particleCap({}, 'high', false)).toBe(500);
	});
	it('density over the area sets the count, within the weather cap', () => {
		expect(countForDensity(10, [8, 8])).toBe(640);
		expect(countForDensity(100, [40, 40])).toBe(4000);
		expect(countForDensity(0.001, [1, 1])).toBe(1);
	});
});
