// World sounds: what a thing sounds like (worldSound/surfaces.js), and the shapes that travel.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { BEST, SURFACE_TYPES, SOUNDING, VERSIONS, cleanSoundSet, surfaceInWords, surfaceOf, surfaceOfColor, tagOf, versionOf, versionsOf } from '../../src/lib/worldSound/surfaces.js';
import { EVEN, EVEN_OF, buildWorldSound } from '../../src/lib/worldSound/kit.js';
import { TAKES, packOf } from '../../src/lib/worldSound/takes.js';
import { PLAIN, stepHeard, tuned } from '../../src/lib/worldSound/tuned.js';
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
		for (const [name, want] of [['Beach sand', 'sand'], ['Desert terrain', 'sand'], ['Sandstone wall', 'stone'], ['Snow_ground', 'snow'], ['Muddy field', 'dirt'], ['Glass door', 'glass'], ['Metal window', 'metal'],
			['Persian rug', 'fabric'], ['Sofa', 'fabric'], ['TractorTire_L', 'rubber'], ['Pebble path', 'gravel']]) expect(surfaceInWords(name), name).toBe(want);
		for (const no of ['Glasses', 'Entire', 'Sandwich', 'Drug', 'Cube.001', 'Candle', 'Pineapple', 'Rocket', 'Tiny thing', 'Tina', '', null, 7]) expect(surfaceInWords(no)).toBe('');
	});
	it('reads the material preset before the name', () => {
		for (const [label, want] of [['Wood', 'wood'], ['Metal', 'metal'], ['Stone', 'stone'], ['Water', 'water'], ['Glass', 'glass'], ['Rubber', 'rubber']]) {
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
		// the layers a new terrain has: earth, rock, sand
		expect(surfaceOfColor(0.54, 0.42, 0.27)).toBe('dirt');
		expect(surfaceOfColor(0.5, 0.5, 0.5)).toBe('stone');
		expect(surfaceOfColor(0.85, 0.78, 0.56)).toBe('sand');
		expect(surfaceOfColor(0.95, 0.96, 1)).toBe('snow');
		expect(surfaceOfColor(0.9, 0.1, 0.1)).toBe('dirt');
		const t = box('Terrain');
		t.userData.terrain = {};
		expect(surfaceOf(t, null, { point: { x: 0, y: 0, z: 0 }, groundAt: () => 'gravel' })).toBe('gravel');
		expect(surfaceOf(t)).toBe('grass');
	});
});

it('every surface has a level for every step and hit in each of its versions, and a take where it needs one', () => {
	const kinds = ['walk', 'run', 'land', 'light', 'hard'];
	expect(Object.keys(EVEN).sort()).toEqual([...SOUNDING].sort());
	for (const s of SOUNDING)
		for (const v of versionsOf(s)) {
			const pack = packOf(s, v);
			for (const k of kinds) expect(((pack && EVEN_OF[pack]?.[s]) || EVEN[s])[k]).toBeGreaterThan(0);
			if (pack) for (const k of kinds) for (const n of [1, 2]) expect(TAKES[pack][s][k + '-' + n][1], `${pack} ${s} ${k}`).toBeGreaterThan(0.03);
		}
	for (const table of Object.values(TAKES)) {
		let end = 0.19;
		for (const set of Object.values(table)) for (const [at, long] of Object.values(set)) {
			expect(at).toBeGreaterThan(end); // in order, none inside another
			end = at + long;
		}
	}
});

describe('the version that plays', () => {
	it('is the choice of the thing, then of the scene, then the best one', () => {
		for (const s of SOUNDING) expect(versionsOf(s)).toContain(BEST[s]);
		expect(versionOf('wood', '', undefined)).toBe(BEST.wood);
		expect(versionOf('wood', '', { versions: { wood: 'recorded' } })).toBe('recorded');
		// a version the surface does not have is no choice
		expect(versionOf('sand', 'generated', undefined)).toBe(BEST.sand);
		expect(versionOf('sand', 'generated', { versions: { sand: 'recorded' } })).toBe('recorded'); // only cleanSoundSet drops it
		expect(packOf('sand', 'recorded')).toBe('');
		expect(cleanSoundSet({ versions: { sand: 'generated', snow: 'recorded', wood: 'recorded' } })).toEqual({ versions: { wood: 'recorded' } });
		expect(VERSIONS).toHaveLength(3);
		expect(versionOf('wood', 'mixed', { versions: { wood: 'recorded' } })).toBe('mixed');
	});
	/** as much of Web Audio as the kit uses; every number set on a node is kept */
	function studio() {
		/** @type {any[]} */
		const nodes = [];
		const param = () => ({ value: 0, setValueAtTime(/** @type {number} */ v) { this.value = v; }, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {} });
		const node = (/** @type {string} */ kind) => {
			const n = { kind, gain: param(), frequency: param(), Q: param(), playbackRate: param(), detune: param(), connect: (/** @type {any} */ to) => to, start() {}, stop() {}, disconnect() {} };
			nodes.push(n);
			return n;
		};
		const buffer = (/** @type {number} */ _c, /** @type {number} */ length) => ({ length, duration: length / 8000, getChannelData: () => new Float32Array(length) });
		return { nodes, ctx: /** @type {any} */ ({ sampleRate: 8000, currentTime: 0, createGain: () => node('gain'), createBiquadFilter: () => node('filter'), createBufferSource: () => node('source'), createOscillator: () => node('osc'), createBuffer: buffer }) };
	}
	it('asks for its own takes; until they are here the mixed one speaks', () => {
		const asked = /** @type {string[]} */ ([]);
		const { ctx } = studio();
		const play = (/** @type {string} */ surface, /** @type {string} */ version, /** @type {string[]} */ here) => {
			asked.length = 0;
			return buildWorldSound(ctx, ctx.createGain(), { surface, kind: 'walk', version }, 0, (pack, _s, take) => {
				if (!here.includes(pack)) return null;
				asked.push(pack + '/' + take);
				return ctx.createBuffer(1, 80, 8000);
			}, () => 0.4);
		};
		expect(play('metal', 'recorded', ['recorded'])).toBeGreaterThan(0);
		expect(asked.some((a) => a.startsWith('recorded/walk-'))).toBe(true);
		expect(play('metal', 'recorded', [])).toBeGreaterThan(0); // made
		expect(asked).toEqual([]);
		play('wood', 'generated', ['base', 'wood']);
		expect(asked.at(-1)).toMatch(/^wood\//);
		play('wood', 'generated', ['base']);
		expect(asked.at(-1)).toMatch(/^base\//);
		expect(play('stone', 'recorded', [])).toBe(0);
	});
	it('pitch moves every surface, and softness takes the top off', () => {
		for (const surface of SOUNDING) {
			const sum = (/** @type {number} */ pitch) => {
				const { ctx, nodes } = studio();
				buildWorldSound(ctx, ctx.createGain(), { surface, kind: 'run', pitch }, 0, () => ctx.createBuffer(1, 80, 8000), () => 0.4);
				return nodes.reduce((n, o) => n + (o.kind === 'source' ? o.playbackRate.value * 1000 : 0) + (o.kind === 'filter' ? o.frequency.value : 0), 0);
			};
			expect(sum(0.5), surface).toBeLessThan(sum(1));
		}
		const top = (/** @type {number} */ soft) => {
			const { ctx, nodes } = studio();
			buildWorldSound(ctx, ctx.createGain(), { surface: 'stone', kind: 'hit', soft }, 0, () => ctx.createBuffer(1, 80, 8000), () => 0.4);
			return nodes.filter((n) => n.kind === 'filter' && n.type === 'lowpass').map((n) => n.frequency.value);
		};
		expect(top(0)).toEqual([]);
		expect(top(1)[0]).toBeLessThan(500);
	});
});

describe('one step or hit, as it is set', () => {
	it('loudness and pitch multiply what the hit itself says; steps and hits have a sound of their own each', () => {
		const set = { ...PLAIN, volume: 0.5, pitch: 12, soft: 0.3, steps: 'steps-file', hits: 'hits-file' };
		expect(tuned({ surface: 'wood', kind: 'hit', level: 0.8, pitch: 1.5 }, set, undefined)).toEqual({ sound: { surface: 'wood', kind: 'hit', level: 0.4, pitch: 3, soft: 0.3, version: BEST.wood }, file: 'hits-file' });
		for (const kind of /** @type {const} */ (['walk', 'run', 'land'])) expect(tuned({ surface: 'wood', kind }, set, undefined)?.file).toBe('steps-file');
		expect(tuned({ surface: 'wood', kind: 'walk' }, PLAIN, { versions: { wood: 'recorded' } })).toEqual({ sound: { surface: 'wood', kind: 'walk', level: 1, pitch: 1, soft: 0, version: 'recorded' }, file: '' });
	});
	it('loudness 0, Silent and no surface are not heard', () => {
		expect(tuned({ surface: 'wood', kind: 'hit' }, { ...PLAIN, volume: 0 }, undefined)).toBe(null);
		for (const surface of ['silent', '']) expect(tuned({ surface, kind: 'hit' }, PLAIN, undefined)).toBe(null);
	});
	it('each kind of walker can be left out by the scene, one walking thing by itself or its group', () => {
		const wolf = box('Wolf');
		const all = () => [stepHeard('player', null, set), stepHeard('player:ann', box(), set), stepHeard(wolf.uuid, wolf, set)];
		/** @type {any} */
		let set;
		expect(all()).toEqual([true, true, true]);
		set = { quiet: ['self'] };
		expect(all()).toEqual([false, true, true]);
		set = { quiet: ['players', 'creatures'] };
		expect(all()).toEqual([true, false, false]);
		set = undefined;
		const pack = new THREE.Group();
		pack.add(wolf);
		pack.userData.surface = { walks: false };
		expect(all()).toEqual([true, true, false]);
	});
});

describe("the scene's own choices", () => {
	it('keep only what is known and not usual; they live on when the switch is off; an old scene has none', () => {
		expect(cleanSoundSet({ versions: { wood: 'recorded', lava: 'mixed', stone: 'best' }, quiet: ['self', 'ghosts'], more: 1 })).toEqual({ versions: { wood: 'recorded' }, quiet: ['self'] });
		for (const none of [null, 'x', {}, { versions: {}, quiet: [] }, { versions: { wood: 'constructor' }, quiet: 'self' }]) expect(cleanSoundSet(none)).toBe(null);
		expect('soundSet' in normalizeScenePhysics({ play: { walker: true } }).play).toBe(false);
		expect(normalizeScenePhysics({ play: { soundSet: { quiet: ['players'] } } }).play.soundSet).toEqual({ quiet: ['players'] });
	});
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
		expect(say({ volume: 0.5, later: { x: 1 } })).toBeTruthy(); // a newer version's part does not cost the rest
		for (const bad of ['wood', { type: 3 }, { type: 'x'.repeat(200) }, {}, [], undefined]) expect(say(bad)).toBeFalsy();
	});
	it('a contact carries a finite strength and a plain word', () => {
		const say = (/** @type {any} */ hit) => ok({ type: 'nodetrigger', id: 'n1', t: 5, other: '', hit });
		expect(say([3.2, 'stone'])).toBeTruthy();
		expect(say(undefined)).toBeTruthy();
		for (const bad of [[NaN, 'stone'], [1e9, 'stone'], [1], [1, '<b>'], 'x', [1, 'a'.repeat(40)], null]) expect(say(bad)).toBeFalsy();
	});
});
