// @ts-nocheck — ad hoc fixtures (the checkJs rule for test fixtures)
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { particleVertexShader, stripVertexShader, particleFragmentShader, stripFragmentShader } from '../../src/lib/particleShader.js';
import { particleCap, countForDensity, PARTICLE_CAPS, particlePreset, rainNearFade, RAIN_NEAR } from '../../src/lib/particlePresets.js';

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

describe('rain close to the eye (2.11.1)', () => {
	const drop = particlePreset('rain').sizeStart;
	it('a drop at the lens is not drawn, one a few metres off is whole, and it comes in without a step', () => {
		expect(rainNearFade(drop, 0.3)).toBe(0);
		expect(rainNearFade(drop, 2.6)).toBe(1);
		let last = 0;
		for (let d = 0.3; d < 2.6; d += 0.05) {
			const now = rainNearFade(drop, d);
			expect(now).toBeGreaterThanOrEqual(last);
			expect(now - last).toBeLessThan(0.06);
			last = now;
		}
	});
	it('a thinner drop may come closer: what counts is how wide it looks', () => {
		expect(rainNearFade(0.005, 0.6)).toBe(1);
		expect(rainNearFade(0.05, 0.6)).toBe(0);
	});
	it('both views read the same two numbers, and every drop shader uses them', () => {
		const glsl = `smoothstep(${RAIN_NEAR[0].toFixed(1)}, ${RAIN_NEAR[1].toFixed(1)}`;
		for (const v of [particleVertexShader, stripVertexShader]) {
			expect(v).toContain(glsl);
			expect(v).toMatch(/vNear = [^;]*nearFade\(/);
		}
		for (const f of [particleFragmentShader, stripFragmentShader]) expect(f).toContain('* vNear');
		expect(readFileSync('src/lib/cinematic/fxCover.js', 'utf8')).toContain('smoothstep(RAIN_NEAR[0], RAIN_NEAR[1]');
	});
});
