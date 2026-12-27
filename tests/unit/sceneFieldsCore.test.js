// Roadmap 107 part 2, I1 (107b-scene): the field tables and partial builders of the scene / camera / joint areas.
// Every area writes through the editor's own setter; these tests hold what reaches that setter.
import { describe, it, expect } from 'vitest';
import {
	SCENE_PHYSICS_FIELDS,
	SCENE_PLAY_FIELDS,
	CAMERA_FIELDS,
	CAMERA_ASPECTS,
	JOINT_LIMITS,
	jointFields,
	checkFieldValue,
	readPatch,
	described,
	flyChoiceOf,
	flyPatch,
	materialPresetOf,
	axisWord,
	physicsPartial,
	playPartial,
	jointValue,
	jointPatch
} from '../../src/lib/ai/propPaths/areas/sceneFieldsCore.js';
import { JOINT_RANGE, jointEditPatch, normalizeJointDef } from '../../src/lib/physicsTuning.js';
import { normalizeScenePhysics, DEFAULT_SCENE_PHYSICS } from '../../src/lib/scenePhysics.js';

const PRESETS = { ice: { friction: 0.02, restitution: 0.05 }, rubber: { friction: 0.9, restitution: 0.85 }, wood: { friction: 0.55, restitution: 0.25 }, metal: { friction: 0.3, restitution: 0.1 } };
/** @param {Record<string, any>} o */
const vals = (o) => new Map(Object.entries(o));

describe('field tables', () => {
	it('every path is under its area and appears once', () => {
		for (const [area, list] of /** @type {const} */ ([['world', SCENE_PHYSICS_FIELDS], ['play', SCENE_PLAY_FIELDS], ['camera', CAMERA_FIELDS], ['joint', jointFields('revolute')]])) {
			const paths = list.map((f) => f.path);
			expect(new Set(paths).size).toBe(paths.length);
			for (const p of paths) expect(p.startsWith(area + '.')).toBe(true);
		}
	});
	it('covers every Inspector row of Configure Scene ▸ Physics and ▸ Play', () => {
		// scout inventory C 2.1: Physics 19 writable rows (+ the fluid budget), Play 8 (one read-out, one action)
		expect(SCENE_PHYSICS_FIELDS.length).toBe(20);
		// + what visitors may do (mode, reach, wait): its Inspector rows come with plan 208 A2
		expect(SCENE_PLAY_FIELDS.length).toBe(24); // + mouse cursor + walk stick + world sounds: the switch, 6 versions, 3 walkers
	});
	it("every scene number range is inside what normalizeScenePhysics keeps (a value we accept is never clamped)", () => {
		for (const f of SCENE_PHYSICS_FIELDS.filter((x) => x.type === 'number' && !x.path.includes('fluidBudget'))) {
			const [block, key] = f.path.split('.').slice(1);
			for (const v of [f.min, f.max]) {
				const raw = key ? { [block]: { [key]: v } } : { [block]: v };
				const got = normalizeScenePhysics(raw);
				expect(key ? got[block][key] : got[block]).toBe(v);
			}
		}
	});
	it('the defaults read back as the shipped scene', () => {
		expect(DEFAULT_SCENE_PHYSICS.gravity).toBe(-9.81);
		expect(checkFieldValue(SCENE_PHYSICS_FIELDS[0], -9.81)).toBeNull();
	});
	it("camera aspects are the editor's", () => {
		expect([...CAMERA_ASPECTS]).toEqual(['16:9', '4:3', '1:1', '2.39:1', 'free']);
	});
	it("joint limits restate physicsTuning's JOINT_RANGE", () => {
		expect(JOINT_LIMITS.slide).toEqual(JOINT_RANGE.slide);
		for (const k of /** @type {const} */ (['rest', 'stiffness', 'damping', 'length'])) expect(JOINT_LIMITS[k]).toEqual(JOINT_RANGE[k]);
	});
	it('a joint has only the fields of its kind', () => {
		const paths = (/** @type {string} */ k) => jointFields(k).map((f) => f.path);
		expect(paths('revolute')).toContain('joint.motor.vel');
		expect(paths('prismatic')).toContain('joint.limits.min');
		expect(paths('prismatic')).not.toContain('joint.motor.vel');
		expect(paths('spring')).toEqual(expect.arrayContaining(['joint.rest', 'joint.stiffness', 'joint.damping']));
		expect(paths('rope')).toContain('joint.length');
		expect(paths('fixed')).toEqual(['joint.kind', 'joint.a', 'joint.b', 'joint.contacts']);
	});
});

describe('checkFieldValue: refused with the reason, never clamped', () => {
	const gravity = SCENE_PHYSICS_FIELDS.find((f) => f.path === 'world.gravity');
	const reach = SCENE_PLAY_FIELDS.find((f) => f.path === 'play.reach');
	const moments = SCENE_PLAY_FIELDS.find((f) => f.path === 'play.moments');
	it('a number out of range names the range', () => {
		expect(checkFieldValue(/** @type {any} */ (gravity), -30)).toMatch(/outside -20\.\.5/);
		expect(checkFieldValue(/** @type {any} */ (gravity), '3')).toMatch(/number/);
	});
	it('null only where the field takes it', () => {
		expect(checkFieldValue(/** @type {any} */ (reach), null)).toBeNull();
		expect(checkFieldValue(/** @type {any} */ (gravity), null)).toMatch(/null/);
	});
	it('read-only fields name who writes them', () => {
		expect(checkFieldValue(/** @type {any} */ (moments), true)).toMatch(/read-only — the person's own choice/);
	});
	it('enums and text', () => {
		const banner = /** @type {any} */ (SCENE_PLAY_FIELDS.find((f) => f.path === 'play.banner.text'));
		expect(checkFieldValue(banner, 'x'.repeat(81))).toMatch(/80/);
		const pointer = /** @type {any} */ (SCENE_PLAY_FIELDS[0]);
		expect(checkFieldValue(pointer, 'shoot')).toMatch(/grab, click, off/);
	});
	it('a write-only action takes only true', () => {
		const fromView = /** @type {any} */ (CAMERA_FIELDS.find((f) => f.path === 'camera.fromView'));
		expect(checkFieldValue(fromView, false)).toMatch(/only true/);
		expect(described(fromView, undefined)).not.toHaveProperty('value');
	});
});

describe('readPatch', () => {
	it('takes full paths and paths without the area', () => {
		const { values, errors } = readPatch('world', SCENE_PHYSICS_FIELDS, { 'world.gravity': -3, 'ground.height': 2 });
		expect(errors).toEqual([]);
		expect([...values.entries()]).toEqual([['world.gravity', -3], ['world.ground.height', 2]]);
	});
	it('an unknown path lists the writable ones; the other paths still apply', () => {
		const { values, errors } = readPatch('play', SCENE_PLAY_FIELDS, { 'play.speed': 3, 'play.simOnPlay': true });
		expect(errors[0]).toMatch(/^play\.speed: no such field here/);
		expect(errors[0]).not.toMatch(/play\.spawn/); // read-only fields are not offered
		expect(values.get('play.simOnPlay')).toBe(true);
	});
});

describe('physics partial', () => {
	it('nests per block, the way setScenePhysics merges', () => {
		const errors = /** @type {string[]} */ ([]);
		const p = physicsPartial(vals({ 'world.gravity': -3, 'world.ground.height': 2, 'world.knock.enabled': true, 'world.ccd': true }), errors, PRESETS);
		expect(p).toEqual({ gravity: -3, ground: { height: 2 }, knock: { enabled: true }, ccd: true });
		expect(errors).toEqual([]);
	});
	it('a material preset writes both numbers, default clears them, custom is refused', () => {
		const errors = /** @type {string[]} */ ([]);
		expect(physicsPartial(vals({ 'world.material.preset': 'ice' }), errors, PRESETS)).toEqual({ material: { friction: 0.02, restitution: 0.05 } });
		expect(physicsPartial(vals({ 'world.material.preset': 'default' }), errors, PRESETS)).toEqual({ material: { friction: null, restitution: null } });
		expect(physicsPartial(vals({ 'world.material.preset': 'custom' }), errors, PRESETS)).toEqual({});
		expect(errors[0]).toMatch(/custom/);
	});
	it('reads the preset back from the numbers', () => {
		expect(materialPresetOf({ friction: null, restitution: null }, PRESETS)).toBe('default');
		expect(materialPresetOf({ friction: 0.9, restitution: 0.85 }, PRESETS)).toBe('rubber');
		expect(materialPresetOf({ friction: 0.4, restitution: 0.85 }, PRESETS)).toBe('custom');
	});
});

describe('play partial', () => {
	it('Flying writes locomotion as the Inspector does (allowed also un-pins grounded)', () => {
		expect(flyPatch({ locomotion: { speed: 3 } }, 'allowed')).toEqual({ locomotion: { speed: 3, fly: true }, grounded: false });
		expect(flyPatch({ locomotion: { fly: true } }, 'off')).toEqual({ locomotion: null });
		expect(flyChoiceOf({ locomotion: { noFly: true } })).toBe('removed');
		expect(playPartial({}, vals({ 'play.flying': 'removed' }))).toEqual({ locomotion: { noFly: true } });
	});
	it('the banner: hint clears it, text alone makes it custom', () => {
		expect(playPartial({}, vals({ 'play.banner.mode': 'hint' }))).toEqual({ banner: null });
		expect(playPartial({}, vals({ 'play.banner.text': 'Find the keys' }))).toEqual({ banner: { mode: 'custom', text: 'Find the keys' } });
		expect(playPartial({ banner: { mode: 'custom', text: 'old' } }, vals({ 'play.banner.mode': 'custom', 'play.banner.text': 'new' }))).toEqual({ banner: { mode: 'custom', text: 'new' } });
	});
	it('what visitors may do and the world sounds in one write: each keeps its own part, and both are kept', () => {
		const before = normalizeScenePhysics({ play: { visitors: { v: 1, mode: 'marked', reach: 5 }, soundSet: { quiet: ['players'] } } }).play;
		const partial = playPartial(before, vals({ 'play.visitors.wait': 3, 'play.worldSounds': true, 'play.soundSet.steps.self': false }));
		const play = normalizeScenePhysics({ play: { ...before, ...partial } }).play;
		expect(play.visitors).toMatchObject({ mode: 'marked', reach: 5, wait: 3 });
		expect(play.worldSounds).toBe(true);
		expect([...play.soundSet.quiet].sort()).toEqual(['players', 'self']);
	});
	it('every play partial survives the boundary normalizer', () => {
		const play = normalizeScenePhysics({ play: { ...playPartial({}, vals({ 'play.reach': 2, 'play.interaction': 'click', 'play.simOnPlay': true, 'play.banner.mode': 'hide' })) } }).play;
		expect(play).toMatchObject({ reach: 2, interaction: 'click', simOnPlay: true, banner: { mode: 'hide' } });
		expect('reach' in normalizeScenePhysics({ play: { reach: null } }).play).toBe(false);
	});
	it('world sounds: versions and walkers one at a time, the rest kept; best and true leave nothing behind', () => {
		let play = normalizeScenePhysics({ play: playPartial({}, vals({ 'play.soundSet.versions.wood': 'recorded', 'play.soundSet.steps.self': false })) }).play;
		expect(play.soundSet).toEqual({ versions: { wood: 'recorded' }, quiet: ['self'] });
		play = normalizeScenePhysics({ play: { ...play, ...playPartial(play, vals({ 'play.soundSet.versions.metal': 'generated', 'play.soundSet.steps.creatures': false })) } }).play;
		expect(play.soundSet).toEqual({ versions: { wood: 'recorded', metal: 'generated' }, quiet: ['self', 'creatures'] });
		play = normalizeScenePhysics({ play: { ...play, ...playPartial(play, vals({ 'play.soundSet.versions.wood': 'best', 'play.soundSet.versions.metal': 'best', 'play.soundSet.steps.self': true, 'play.soundSet.steps.creatures': true })) } }).play;
		expect('soundSet' in play).toBe(false);
	});
	it('world sounds: play.worldSounds on = true, off leaves no key (a scene that never had it stays as it was)', () => {
		expect(normalizeScenePhysics({ play: playPartial({}, vals({ 'play.worldSounds': true })) }).play.worldSounds).toBe(true);
		expect('worldSounds' in normalizeScenePhysics({ play: playPartial({ worldSounds: true }, vals({ 'play.worldSounds': false })) }).play).toBe(false);
	});
	it('walker-feet-above-ground: play.walker on = true, off = false (2.0: always a boolean; the pin of a scene saved before 1.96)', () => {
		expect(playPartial({}, vals({ 'play.walker': true }))).toEqual({ walker: true });
		expect(playPartial({ walker: true }, vals({ 'play.walker': false }))).toEqual({ walker: false });
		expect(normalizeScenePhysics({ play: playPartial({}, vals({ 'play.walker': true })) }).play.walker).toBe(true);
		expect(normalizeScenePhysics({ play: playPartial({ walker: true }, vals({ 'play.walker': false })) }).play.walker).toBe(false);
		expect(normalizeScenePhysics({ play: { walker: null } }).play.walker).toBe(false); // an older writer's "off"
		expect(SCENE_PLAY_FIELDS.find((f) => f.path === 'play.walker')?.type).toBe('bool');
	});
});

describe('joints', () => {
	const hinge = { id: 'j1', a: 'A', b: 'B', kind: 'revolute', anchorA: [0, 0, 0], anchorB: [0, 0, 0], axisA: [0, 1, 0] };
	it('reads a hinge', () => {
		expect(jointValue(hinge, 'joint.kind')).toBe('revolute');
		expect(jointValue(hinge, 'joint.axis')).toBe('y');
		expect(jointValue(hinge, 'joint.limits.on')).toBe(false);
		expect(jointValue({ ...hinge, contacts: false }, 'joint.contacts')).toBe(false);
		expect(axisWord([0.6, 0.8, 0])).toBe('custom');
	});
	it('limits on take the Inspector default, then the ends given', () => {
		const errors = /** @type {string[]} */ ([]);
		expect(jointPatch(hinge, vals({ 'joint.limits.on': true }), errors)).toEqual({ limits: [-Math.PI / 4, Math.PI / 4] });
		expect(jointPatch(hinge, vals({ 'joint.limits.max': 1 }), errors)).toEqual({ limits: [-Math.PI / 4, 1] });
		expect(jointPatch({ ...hinge, limits: [-1, 1] }, vals({ 'joint.limits.on': false }), errors)).toEqual({ limits: null });
		expect(jointPatch(hinge, vals({ 'joint.limits.min': 2, 'joint.limits.max': 1 }), errors)).toEqual({});
		expect(errors[0]).toMatch(/min \(2\) is above max \(1\)/);
	});
	it('a motor needs a speed or an angle; off removes it', () => {
		const errors = /** @type {string[]} */ ([]);
		expect(jointPatch(hinge, vals({ 'joint.motor.vel': 3 }), errors)).toEqual({ motor: { vel: 3 } });
		expect(jointPatch(hinge, vals({ 'joint.motor.maxForce': 50 }), errors)).toEqual({});
		expect(errors[0]).toMatch(/needs joint\.motor\.vel/);
		expect(jointPatch({ ...hinge, motor: { vel: 1 } }, vals({ 'joint.motor.on': false }), errors)).toEqual({ motor: null });
	});
	it("jointEditPatch's motor branch merges, clamps and stays a valid received def", () => {
		const withMotor = jointEditPatch(hinge, { motor: { vel: 2, maxForce: 50 } });
		expect(withMotor.motor).toEqual({ vel: 2, maxForce: 50 });
		const faster = jointEditPatch(withMotor, { motor: { vel: 5000 } });
		expect(faster.motor).toEqual({ vel: 1000, maxForce: 50 }); // clamped to the received-def range
		expect(normalizeJointDef(faster)).toBe(faster); // a 1.84 peer keeps it as sent
		const angle = jointEditPatch(faster, { motor: { pos: 0.5, vel: null } });
		expect(angle.motor).toEqual({ maxForce: 50, pos: 0.5 });
		expect(jointEditPatch(angle, { motor: null }).motor).toBeUndefined();
		expect(jointEditPatch(hinge, { motor: null })).toBeNull(); // nothing to remove = no edit
		// a slider has no motor
		expect(jointEditPatch({ ...hinge, kind: 'prismatic' }, { motor: { vel: 1 } })).toBeNull();
	});
	it('a spring patch reaches jointEditPatch with its own words', () => {
		const spring = { id: 's', a: 'A', b: 'B', kind: 'spring', anchorA: [0, 0, 0], anchorB: [0, 1, 0], rest: 1, stiffness: 50, damping: 2 };
		const patch = jointPatch(spring, vals({ 'joint.stiffness': 80, 'joint.contacts': false }), []);
		expect(jointEditPatch(spring, patch)).toMatchObject({ stiffness: 80, contacts: false });
	});
});
