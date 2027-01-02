// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { patternNeedsWhite } from '../../src/lib/ai/worldToolsCore.js';
import { postParamAliases } from '../../src/lib/ai/lookToolsCore.js';
import { planPlayCamera, planLight } from '../../src/lib/ai/sceneSetupCore.js';
import { RECIPES } from '../../src/lib/ai/recipes.js';
import { toolEntry } from '../../src/lib/agent/catalog/index.js';

// gaps-tool-fixes (19 Dec): small snags found while building the template scenes
describe('gap fixes', () => {
	it('a pattern with no colour of its own turns the base colour white', () => {
		expect(patternNeedsWhite({ pattern: 'wood' })).toBe(true);
		expect(patternNeedsWhite({ maps: { albedo: { noise: {} } } })).toBe(true);
		for (const a of [{ pattern: 'wood', color: '#f00' }, { pattern: 'wood', preset: 'gold' }, { maps: { normal: { noise: {} } } }, { maps: { albedo: 'abc' } }, { roughness: 1 }])
			expect(patternNeedsWhite(a), JSON.stringify(a)).toBe(false);
	});
	it('set_post takes the common param names', () => {
		expect(postParamAliases('bloom', { threshold: 0.5 })).toEqual({ luminanceThreshold: 0.5 });
		expect(postParamAliases('grain', { intensity: 0.2 })).toEqual({ opacity: 0.2 });
		expect(postParamAliases('grain', { intensity: 0.2, opacity: 0.4 })).toEqual({ opacity: 0.4 });
		expect(postParamAliases('bloom', { intensity: 2 })).toEqual({ intensity: 2 });
		expect(postParamAliases('dof', { aperture: 1 })).toEqual({ aperture: 1 });
	});
	it('set_play_camera says when a value was clamped', () => {
		const r = planPlayCamera({ mode: 'first', speed: 8 });
		expect(r.controller.speed).toBe(1);
		expect(r.warnings[0]).toMatch(/speed 8 is outside 0.01 to 1/);
		expect(planPlayCamera({ mode: 'first', speed: 0.2 }).warnings).toBeUndefined();
	});
	it('set_light reads a light object’s shadow words', () => {
		const now = { payload: {}, preset: 'studio', lights: [], exposure: 1, newId: () => 'x' };
		expect(planLight({ shadowQuality: 'medium' }, now).state.shadowLevel).toBe('soft');
		expect(planLight({ shadowQuality: 'soft' }, now).state.shadowLevel).toBe('soft');
		expect(planLight({ shadowQuality: 'huge' }, now).error).toMatch(/shadowQuality/);
	});
	it('the pickup and zone-damage recipes call the HUD tool the app has', () => {
		const calls = RECIPES.flatMap((r) => r.steps.filter((s) => typeof s !== 'string').map((s) => s.call));
		expect(calls).not.toContain('hud');
		expect(calls).toContain('create_hud');
		for (const c of calls) expect(toolEntry(c), c).toBeTruthy();
	});
});
