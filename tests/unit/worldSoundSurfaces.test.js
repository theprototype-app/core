// World sounds: what a thing sounds like (worldSound/surfaces.js), and the shapes that travel.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { SURFACE_TYPES, SOUNDING, surfaceInWords, surfaceOf, surfaceOfColor, tagOf } from '../../src/lib/worldSound/surfaces.js';
import { EVEN } from '../../src/lib/worldSound/kit.js';
import { TAKES } from '../../src/lib/worldSound/takes.js';
import { STARTER_PRESETS } from '../../src/lib/materialPresetsCore.js';
import { normalizeScenePhysics, NEW_SCENE_PHYSICS, scenePhysicsRestore, scenePhysicsSnapshot } from '../../src/lib/scenePhysics.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';

const box = (name = '', material = {}) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(material));
	m.name = name;
	return m;
};

describe('a tag set by hand', () => {
	it('wins over everything a thing says about itself, on the thing or on the group around it', () => {
		const o = box('Metal crate', { metalness: 1 });
		expect(surfaceOf(o)).toBe('metal');
		const g = new THREE.Group();
		g.add(o);
		g.userData.surface = { type: 'grass' };
		expect(surfaceOf(o)).toBe('grass');
		o.userData.surface = { type: 'silent' };
		expect(surfaceOf(o)).toBe('silent');
	});
	it('is one of the known words or nothing', () => {
		for (const t of SURFACE_TYPES) expect(tagOf({ type: t })).toBe(t);
		for (const bad of [null, 'wood', 3, [], {}, { type: 'lava' }, { type: 'constructor' }, { type: { toString: () => 'wood' } }]) expect(tagOf(bad)).toBe('');
	});
});

describe('Auto', () => {
	it('reads names as words, not as letters', () => {
		expect(surfaceInWords('OakCrate_02')).toBe('wood');
		expect(surfaceInWords('stone-floor')).toBe('stone');
		expect(surfaceInWords('Swimming pool')).toBe('water');
		for (const no of ['Cube.001', 'Candle', 'Pineapple', 'Rocket', 'Tiny thing', 'Tina', '', null, 7]) expect(surfaceInWords(no)).toBe('');
	});
	it('reads the material preset before the name', () => {
		for (const [label, want] of [['Wood', 'wood'], ['Metal', 'metal'], ['Stone', 'stone'], ['Water', 'water']]) {
			expect(STARTER_PRESETS.some((p) => p.label === label)).toBe(true);
			const o = box('Grass');
			o.material.userData.materialPreset = label;
			expect(surfaceOf(o)).toBe(want);
		}
	});
	it('a plain box says nothing; a model is asked through its parts; the touched material wins on a mesh with several', () => {
		expect(surfaceOf(box('Box'))).toBe('');
		expect(surfaceOf(null)).toBe('');
		const g = new THREE.Group();
		g.add(box('Mesh_1'), box('wooden lid'));
		expect(surfaceOf(g)).toBe('wood');
		const m = box('Floor');
		const steel = new THREE.MeshStandardMaterial({ name: 'Steel' });
		m.material = /** @type {any} */ ([new THREE.MeshStandardMaterial({ name: 'Oak' }), steel]);
		expect(surfaceOf(m)).toBe('wood');
		expect(surfaceOf(m, null, { material: steel })).toBe('metal');
	});
	it('a painted ground by its colour', () => {
		expect(surfaceOfColor(0.3, 0.55, 0.2)).toBe('grass');
		expect(surfaceOfColor(0.54, 0.42, 0.29)).toBe('gravel');
		expect(surfaceOfColor(0.5, 0.5, 0.5)).toBe('stone');
		const t = box('Terrain');
		t.userData.terrain = {};
		expect(surfaceOf(t, null, { point: { x: 0, y: 0, z: 0 }, groundAt: () => 'gravel' })).toBe('gravel');
		expect(surfaceOf(t)).toBe('grass');
	});
});

it('every surface has a level for every step and hit, and a take where it needs one', () => {
	const kinds = ['walk', 'run', 'land', 'light', 'hard'];
	expect(Object.keys(EVEN).sort()).toEqual([...SOUNDING].sort());
	for (const s of SOUNDING) for (const k of kinds) expect(EVEN[s][k]).toBeGreaterThan(0);
	let end = 0.19;
	for (const s of ['grass', 'wood', 'stone'])
		for (const k of kinds)
			for (const n of [1, 2]) {
				const [at, long] = TAKES[s][k + '-' + n];
				expect(at).toBeGreaterThan(end); // in order, none inside another
				end = at + long;
			}
});

describe('the scene switch', () => {
	it('a new scene has it, an old one does not say and stays silent and unchanged', () => {
		expect(NEW_SCENE_PHYSICS.play.worldSounds).toBe(true);
		expect('worldSounds' in normalizeScenePhysics({ play: { walker: true } }).play).toBe(false);
		expect('worldSounds' in normalizeScenePhysics({ play: { worldSounds: 'yes' } }).play).toBe(false);
		scenePhysicsRestore({ play: { ...NEW_SCENE_PHYSICS.play } });
		expect(scenePhysicsSnapshot()?.play.worldSounds).toBe(true);
	});
});

describe('what travels', () => {
	const uuid = '3b241101-e2bb-4255-8caf-4136c566a962';
	const ok = (/** @type {any} */ d) => {
		const r = /** @type {any} */ (validateWireMessage(d));
		return r === true || r?.ok === true || r === null || r === undefined;
	};
	it('a surface is a short word or null', () => {
		const say = (/** @type {any} */ surface) => ok({ type: 'objectparams', parameter: 'surface', uuid, surface });
		expect(say({ type: 'wood' })).toBeTruthy();
		expect(say(null)).toBeTruthy();
		for (const bad of ['wood', { type: 3 }, { type: 'x'.repeat(200) }, {}, [], undefined]) expect(say(bad)).toBeFalsy();
	});
	it('a contact carries a finite strength and a plain word', () => {
		const say = (/** @type {any} */ hit) => ok({ type: 'nodetrigger', id: 'n1', t: 5, other: '', hit });
		expect(say([3.2, 'stone'])).toBeTruthy();
		expect(say(undefined)).toBeTruthy();
		for (const bad of [[NaN, 'stone'], [1e9, 'stone'], [1], [1, '<b>'], 'x', [1, 'a'.repeat(40)], null]) expect(say(bad)).toBeFalsy();
	});
});
