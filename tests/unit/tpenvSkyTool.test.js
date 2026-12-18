// tpenv-v1: set_sky's named looks (preset = a scene / project look, saveLook) — the pure planner half
import { describe, it, expect } from 'vitest';
import { planNamedLook, looksWithSaved } from '../../src/lib/ai/sceneSetupCore.js';

const builtins = { studio: { label: 'Studio', background: '#363b43' }, night: { label: 'Night', background: '#05070d' } };
const dusk = { preset: 'night', background: '#2a1b3d', exposure: 0.8 };

describe('set_sky named looks (tpenv-v1)', () => {
	it('a scene look wins over a project look of the same name', () => {
		const p = /** @type {any} */ (planNamedLook({ preset: 'dusk' }, { scene: { Dusk: dusk }, project: { Dusk: { preset: 'studio' } }, builtins }));
		expect(p.base.preset).toBe('custom');
		expect(p.base.customPreset.background).toBe('#2a1b3d');
		expect(p.base.exposure).toBe(0.8);
		expect(p.words[0]).toContain('scene look "Dusk"');
		expect(p.more).toBe(false);
		expect(p.rest.preset).toBeUndefined();
	});
	it('a project look is found when the scene has none', () => {
		const p = /** @type {any} */ (planNamedLook({ preset: 'Warm', exposure: 2 }, { scene: null, project: { Warm: { preset: 'studio', exposure: 1.5 } }, builtins }));
		expect(p.base.preset).toBe('studio');
		expect(p.words[0]).toContain('project look');
		expect(p.more).toBe(true); // exposure still goes through planSky, on top of the look
		expect(p.rest).toEqual({ exposure: 2 });
	});
	it('a built-in preset name stays planSky\'s own', () => {
		const p = /** @type {any} */ (planNamedLook({ preset: 'night' }, { scene: {}, project: {}, builtins }));
		expect(p.base).toBeNull();
		expect(p.rest.preset).toBe('night');
		expect(p.more).toBe(true);
	});
	it('saveLook alone saves the current look, a bad name is refused', () => {
		const p = /** @type {any} */ (planNamedLook({ saveLook: ' Dusk ' }, { scene: {}, project: {}, builtins }));
		expect(p.saveAs).toBe('Dusk');
		expect(p.more).toBe(false);
		expect('error' in planNamedLook({ saveLook: '__proto__' }, { scene: {}, project: {}, builtins })).toBe(true);
		expect('error' in planNamedLook({ saveLook: 7 }, { scene: {}, project: {}, builtins })).toBe(true);
	});
	it('saveLook is refused past 32 looks, unless it replaces one', () => {
		/** @type {Record<string, any>} */
		const full = {};
		for (let i = 0; i < 32; i++) full['L' + i] = { preset: 'studio' };
		expect('error' in planNamedLook({ saveLook: 'New' }, { scene: full, project: {}, builtins })).toBe(true);
		expect('error' in planNamedLook({ saveLook: 'l3' }, { scene: full, project: {}, builtins })).toBe(false);
	});
	it('nothing named and nothing else lets planSky say what to give', () => {
		const p = /** @type {any} */ (planNamedLook({}, { scene: {}, project: {}, builtins }));
		expect(p.more).toBe(true);
	});
	it('looksWithSaved replaces a name case-blind and validates the result', () => {
		const next = looksWithSaved({ dusk: { preset: 'studio' }, Night2: { preset: 'night' } }, 'Dusk', { preset: 'custom', exposure: 0.7, customPreset: { background: '#112233', bogus: 1 }, lights: [] });
		expect(Object.keys(next).sort()).toEqual(['Dusk', 'Night2']);
		expect(next.Dusk.background).toBe('#112233');
		expect(next.Dusk.exposure).toBe(0.7);
		expect(next.Dusk.bogus).toBeUndefined();
	});
});
