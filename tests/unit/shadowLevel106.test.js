// @ts-nocheck — tier strings on purpose (an unknown tier must cap to Basic)
import { describe, it, expect } from 'vitest';
import {
	SHADOW_LEVELS,
	shadowLevelOf,
	shadowTierOf,
	drawnShadowLevel
} from '../../src/lib/shadows/shadowLevelCore.js';
import { planLight, SHADOW_QUALITIES } from '../../src/lib/ai/sceneSetupCore.js';
import { contactShadowsOn, levelParams, cascadeReach, cappedNote, cinematicShadowLevel, kernelRadiusFor } from '../../src/lib/shadows/shadowLevelParams.js';

describe('106 shadow level core', () => {
	it('absent or unknown is Basic (old scenes, old peers)', () => {
		expect(shadowLevelOf(undefined)).toBe('basic');
		expect(shadowLevelOf(null)).toBe('basic');
		expect(shadowLevelOf('ultra')).toBe('basic');
		for (const l of SHADOW_LEVELS) expect(shadowLevelOf(l)).toBe(l);
	});
	it('tiers from the finish facts', () => {
		expect(shadowTierOf({ presenting: true })).toBe('quest');
		expect(shadowTierOf({ headset: true, phone: true })).toBe('quest');
		expect(shadowTierOf({ phone: true })).toBe('phone');
		expect(shadowTierOf({})).toBe('pc');
	});
	it('caps per tier and never lifts Off', () => {
		expect(drawnShadowLevel('far', 'pc')).toBe('far');
		expect(drawnShadowLevel('soft', 'pc')).toBe('soft');
		expect(drawnShadowLevel('far', 'phone')).toBe('soft');
		expect(drawnShadowLevel('soft', 'phone')).toBe('soft');
		expect(drawnShadowLevel('far', 'quest')).toBe('basic');
		expect(drawnShadowLevel('off', 'quest')).toBe('off');
		expect(drawnShadowLevel(undefined, 'pc')).toBe('basic');
		expect(drawnShadowLevel('far', 'tv')).toBe('basic');
	});
	it('contact shadows only in Soft / Far on tiers that fit', () => {
		expect(contactShadowsOn('soft', 'pc')).toBe(false); // Q6: no tier fits it yet
		expect(contactShadowsOn('far', 'pc')).toBe(false);
		expect(contactShadowsOn('basic', 'pc')).toBe(false);
		expect(contactShadowsOn('far', 'phone')).toBe(false);
		expect(contactShadowsOn('soft', 'phone')).toBe(false);
		expect(contactShadowsOn('far', 'quest')).toBe(false);
	});
	it('Basic is the identity (today: radius 1, no cascades)', () => {
		expect(levelParams('basic')).toMatchObject({ radius: 1, cascades: false });
		expect(levelParams('far').cascades).toBe(true);
		expect(levelParams('nope')).toBe(levelParams('basic'));
	});
	it('cascade reach follows the scene size within 40..300 m', () => {
		expect(cascadeReach(5)).toBe(40);
		expect(cascadeReach(50)).toBe(125);
		expect(cascadeReach(500)).toBe(300);
		expect(cascadeReach(NaN)).toBe(300);
	});
	it('says when the device draws less', () => {
		expect(cappedNote('far', drawnShadowLevel('far', 'phone'))).toBe('This device draws Soft');
		expect(cappedNote('far', drawnShadowLevel('far', 'quest'))).toBe('This device draws Basic');
		expect(cappedNote('far', drawnShadowLevel('far', 'pc'))).toBe('');
		expect(cappedNote('basic', drawnShadowLevel('basic', 'quest'))).toBe('');
	});
});

describe('106 the Cinematic view', () => {
	it('draws Far as Soft, everything else as asked', () => {
		expect(cinematicShadowLevel('far', true)).toBe('soft');
		expect(cinematicShadowLevel('far', false)).toBe('far');
		for (const l of ['off', 'basic', 'soft']) expect(cinematicShadowLevel(l, true)).toBe(l);
	});
	it('set_light takes shadowQuality (the same levels; basic is stored as absent; absent leaves it alone)', () => {
		expect(SHADOW_QUALITIES).toEqual([...SHADOW_LEVELS]);
		const now = { payload: {}, lights: [], preset: 'studio', exposure: 1, named: {}, newId: () => 'x' };
		const far = planLight({ shadowQuality: 'far' }, now);
		expect(far.state.shadowLevel).toBe('far');
		expect(far.words).toContain('far shadows');
		const basic = planLight({ shadowQuality: 'basic' }, now);
		expect('shadowLevel' in basic.state && basic.state.shadowLevel === undefined).toBe(true);
		expect('shadowLevel' in planLight({ ambient: { intensity: 1 } }, now).state).toBe(false);
		expect(planLight({ shadowQuality: 'ultra' }, now).error).toMatch(/shadowQuality/);
	});
});

describe('106 Soft kernel in metres', () => {
	const ortho = (w, px) => ({ camera: { isOrthographicCamera: true, left: -w / 2, right: w / 2 }, mapSize: { x: px } });
	it('keeps radius 3 on a small scene map (30 m over 2048)', () => {
		expect(kernelRadiusFor(ortho(30, 2048), 3)).toBe(3);
	});
	it('falls to Basic radius 1 on the 240 m cap (12 cm texels)', () => {
		expect(kernelRadiusFor(ortho(240, 2048), 3)).toBe(1);
	});
	it('sits between on a 75 m castle map', () => {
		const r = kernelRadiusFor(ortho(75, 2048), 3);
		expect(r).toBeGreaterThan(1);
		expect(r).toBeLessThan(3);
	});
	it('leaves a perspective (spot / point) map at the level radius', () => {
		expect(kernelRadiusFor({ camera: { isPerspectiveCamera: true }, mapSize: { x: 1024 } }, 3)).toBe(3);
		expect(kernelRadiusFor(null, 3)).toBe(3);
	});
});

describe('106 a softness set while a level draws a wider one', () => {
	it('is what the light says from then on, also when the level ends', async () => {
		const { applyShadowLevel } = await import('../../src/lib/shadows/shadowLevels.js');
		const { setOwnSoftness } = await import('../../src/lib/lightParams.js');
		const { objectsGroup } = await import('../../src/stores/sceneStore');
		const THREE = await import('three');
		const light = new THREE.PointLight();
		light.castShadow = true;
		light.shadow.radius = 1;
		objectsGroup.set(new THREE.Group().add(light));
		const level = (drawn) => applyShadowLevel({ sun: null, drawn, tier: 'phone', radius: 10 });
		const said = () => light.toJSON().object.shadow?.radius ?? 1;
		level('soft');
		expect(light.shadow.radius).not.toBe(1); // premise
		expect(said()).toBe(1);
		setOwnSoftness(light.shadow, 7); // the Inspector
		expect(said()).toBe(7);
		level('soft'); // the level draws its own again
		expect(light.shadow.radius).not.toBe(7);
		expect(said()).toBe(7);
		// an undo, and another person's change that happens to be the number the level draws
		const { lightStateOf, applyLightState } = await import('../../src/lib/multiEdit.js');
		const { takeLight } = await import('../../src/lib/render/lightSet.js');
		const drawn = light.shadow.radius;
		const before = lightStateOf(light);
		expect(before.shadow.radius).toBe(7);
		applyLightState(light, { ...before, shadow: { ...before.shadow, radius: 2 } });
		level('soft');
		applyLightState(light, before);
		expect(said()).toBe(7);
		const theirs = light.clone();
		theirs.shadow.radius = drawn;
		takeLight(light, theirs);
		level('soft');
		expect(light.shadow.radius).toBe(drawn);
		expect(said()).toBe(drawn);
		setOwnSoftness(light.shadow, 7);
		level('soft');
		level('basic');
		expect(light.shadow.radius).toBe(7);
	});
});
