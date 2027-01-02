// tpenv-v1: scene looks as files, the pure rules (validator, precedence, migration, blend)
import { describe, it, expect } from 'vitest';
import {
	parseTpenv,
	serializeTpenv,
	sanitizePayload,
	sanitizeLooks,
	resolveLook,
	lookNames,
	migrateOldPresets,
	lookFromState,
	stateFromLook,
	blendPayload,
	blendSecondsOf,
	sceneTpenvName,
	isTpenvName,
	MAX_LOOKS,
	MAX_TPENV_CHARS,
	MAX_LOOKS_CHARS,
	looksChars,
	MAX_LIGHTS
} from '../../src/lib/tpenvCore.js';

const BUILTINS = {
	studio: { label: 'Studio', background: '#363b43', fog: null, hemi: { sky: '#ffffff', ground: '#4c525c', intensity: 1.1 }, sun: { color: '#ffffff', intensity: 1.8, position: [6, 10, 4] }, exposure: 1 },
	night: { label: 'Night', background: '#0b0e1a', fog: null, hemi: { sky: '#3a4a7a', ground: '#0b0e1a', intensity: 0.4 }, sun: { color: '#9fb4ff', intensity: 0.5, position: [-6, 10, -4] }, exposure: 0.95 },
	sunset: { label: 'Sunset', background: '#33202f', fog: { color: '#4a2c3f', near: 30, far: 140 }, hemi: null, sun: null, exposure: 1.1 }
};

describe('parse and write', () => {
	it('round-trips a file', () => {
		const text = serializeTpenv({ look: { preset: 'sunset', exposure: 1.2 }, looks: { Dusk: { background: '#202040', fog: { color: '#303050', near: 10, far: 80 } } } });
		const r = parseTpenv(text);
		expect(r.ok).toBe(true);
		expect(r.problems).toEqual([]);
		expect(r.look).toEqual({ preset: 'sunset', exposure: 1.2 });
		expect(r.looks.Dusk.fog).toEqual({ color: '#303050', near: 10, far: 80 });
	});
	it('bad JSON never throws', () => {
		const r = parseTpenv('{ "looks": ');
		expect(r.ok).toBe(false);
		expect(r.problems[0]).toMatch(/^not JSON/);
	});
	it('an empty file is an empty file', () => {
		expect(parseTpenv('').ok).toBe(true);
	});
	it('refuses a file over the size cap', () => {
		const r = parseTpenv(' '.repeat(MAX_TPENV_CHARS + 1));
		expect(r.ok).toBe(false);
		expect(r.problems[0]).toMatch(/too big/);
	});
});

describe('received looks are data', () => {
	it('drops unknown keys, non-finite numbers and script-like strings', () => {
		/** @type {string[]} */
		const problems = [];
		const p = sanitizePayload(
			{ background: 'javascript:alert(1)', exposure: Infinity, onload: 'x', sun: { intensity: NaN, color: '#fff', evil: 1 }, hemi: { intensity: 1e30 } },
			'look',
			problems
		);
		expect(p).toEqual({ sun: { color: '#fff' }, hemi: { intensity: 1e6 } });
		expect(problems.length).toBe(5);
	});
	it('keeps every sky field the environment draws (gradient, solid ground)', () => {
		const look = { background: '#dbe8f2', gradient: { top: '#4a7fc0', bottom: '#dbe8f2' }, ground: { color: '#7b8866', roughness: 0.95 } };
		expect(sanitizePayload(look)).toEqual(look);
		expect(sanitizePayload({ ground: { color: 'url(x)', roughness: NaN, evil: 1 } })).toEqual({ ground: {} });
	});
	it('clamps exposure', () => {
		expect(sanitizePayload({ exposure: 99 })?.exposure).toBe(20);
		expect(sanitizePayload({ exposure: -1 })?.exposure).toBe(0);
	});
	it('never takes a prototype key as a look name', () => {
		const looks = sanitizeLooks(JSON.parse('{"__proto__": {"background": "#000"}, "constructor": {"background": "#000"}, "Ok": {"background": "#000"}}'));
		expect(Object.keys(looks)).toEqual(['Ok']);
		expect(/** @type {any} */ ({}).background).toBeUndefined();
	});
	it('bounds how many looks and lights', () => {
		/** @type {Record<string, any>} */
		const many = {};
		for (let i = 0; i < MAX_LOOKS + 5; i++) many['L' + i] = { background: '#000' };
		expect(Object.keys(sanitizeLooks(many)).length).toBe(MAX_LOOKS);
		const lights = Array.from({ length: MAX_LIGHTS + 4 }, () => ({ kind: 'point', color: '#fff', intensity: 1, position: [0, 1, 0] }));
		expect(sanitizePayload({ lights })?.lights.length).toBe(MAX_LIGHTS);
		expect(sanitizePayload({ lights: [{ kind: 'laser' }] })?.lights).toEqual([]);
	});
	it('cuts a long name', () => {
		expect(Object.keys(sanitizeLooks({ ['x'.repeat(200)]: { background: '#000' } }))[0].length).toBe(60);
	});
});

describe('scene > project > built-in', () => {
	const scene = { Dusk: { background: '#111111' } };
	const project = { Dusk: { background: '#222222' }, Storm: { background: '#333333' } };
	it('the scene wins a name both have', () => {
		expect(resolveLook('Dusk', { scene, project, builtins: BUILTINS })).toEqual({ from: 'scene', name: 'Dusk', look: scene.Dusk });
	});
	it('then the project', () => {
		expect(resolveLook('storm', { scene, project, builtins: BUILTINS })?.from).toBe('project');
	});
	it('then a built-in, by key or label', () => {
		expect(resolveLook('Night', { scene, project, builtins: BUILTINS })).toEqual({ from: 'builtin', name: 'night', look: { preset: 'night' } });
	});
	it('a scene look named like a built-in hides the built-in', () => {
		expect(resolveLook('night', { scene: { Night: { background: '#000001' } }, project: null, builtins: BUILTINS })?.from).toBe('scene');
	});
	it('nothing for an unknown name', () => {
		expect(resolveLook('Nope', { scene, project, builtins: BUILTINS })).toBeNull();
	});
	it('the picker lists a shadowed project look once', () => {
		expect(lookNames(scene, project)).toEqual([
			{ name: 'Dusk', from: 'scene' },
			{ name: 'Storm', from: 'project' }
		]);
	});
});

describe('state and look', () => {
	it('a plain preset stays a plain preset', () => {
		const st = stateFromLook({ preset: 'night', exposure: 1.3 }, BUILTINS);
		expect(st).toEqual({ preset: 'night', exposure: 1.3, customPreset: null, lights: [] });
		expect(lookFromState(st)).toEqual({ preset: 'night', exposure: 1.3 });
	});
	it('a preset with changes becomes custom, based on it', () => {
		const st = stateFromLook({ preset: 'night', fog: { color: '#000000', near: 1, far: 9 } }, BUILTINS);
		expect(st.preset).toBe('custom');
		expect(st.customPreset?.basedOn).toBe('night');
		expect(st.customPreset?.fog.far).toBe(9);
		expect(st.customPreset?.sun).toEqual(BUILTINS.night.sun);
	});
});

describe('migration of old saved presets', () => {
	it('moves each into project looks; the file keeps a name it already has', () => {
		const r = migrateOldPresets(
			[
				{ name: 'Moody', payload: { background: '#101010', label: 'Moody' } },
				{ name: 'dusk', payload: { background: '#999999' } },
				{ name: 'Broken', payload: 'nope' }
			],
			{ Dusk: { background: '#202020' } }
		);
		expect(r.looks.Moody).toEqual({ background: '#101010', label: 'Moody' });
		expect(r.looks.Dusk).toEqual({ background: '#202020' });
		expect(r.looks.dusk).toBeUndefined();
		expect(r.moved).toEqual(['Moody', 'dusk']);
		expect(r.movedFrom).toEqual(['Moody', 'dusk']);
		expect(r.kept).toEqual(['Broken']);
	});

	it('migration: 40 old presets, 32 move and 8 are kept (named, never lost)', () => {
		const old = Array.from({ length: 40 }, (_, i) => ({ name: ` p${i} `, payload: { background: '#112233' } }));
		const r = migrateOldPresets(old, {});
		expect(Object.keys(r.looks).length).toBe(MAX_LOOKS);
		expect(r.moved.length).toBe(32);
		expect(r.movedFrom[0]).toBe(' p0 '); // the record's own key, not the trimmed look name
		expect(r.kept).toEqual(old.slice(32).map((o) => o.name));
		expect(r.moved.length + r.kept.length).toBe(40);
	});

	it('migration keeps a row that would push the file past its size', () => {
		const big = { background: '#000000', lights: Array.from({ length: MAX_LIGHTS }, (_, i) => ({ id: 'x'.repeat(190) + i, kind: 'point', name: 'n'.repeat(200) })) };
		const old = Array.from({ length: 20 }, (_, i) => ({ name: 'big' + i, payload: big }));
		const r = migrateOldPresets(old, {});
		expect(r.kept.length).toBeGreaterThan(0);
		expect(r.moved.length + r.kept.length).toBe(20);
		expect(serializeTpenv({ looks: r.looks }).length).toBeLessThanOrEqual(MAX_TPENV_CHARS);
		expect(parseTpenv(serializeTpenv({ looks: r.looks })).ok).toBe(true);
	});

	it('sanitizeLooks bounds the total size (wire, .tpscene, autosave)', () => {
		const big = { background: '#000000', lights: Array.from({ length: MAX_LIGHTS }, (_, i) => ({ id: 'x'.repeat(190) + i, kind: 'point', name: 'n'.repeat(200) })) };
		/** @type {Record<string, any>} */
		const raw = {};
		for (let i = 0; i < 30; i++) raw['big' + i] = big;
		/** @type {string[]} */
		const problems = [];
		const looks = sanitizeLooks(raw, problems);
		expect(Object.keys(looks).length).toBeLessThan(30);
		expect(Object.keys(looks).length).toBeGreaterThan(0);
		expect(looksChars(looks)).toBeLessThanOrEqual(MAX_LOOKS_CHARS);
		expect(problems.some((p) => p.includes('characters'))).toBe(true);
	});

	it('a full file is written compact rather than past the read limit, and reads back', () => {
		const big = { background: '#000000', lights: Array.from({ length: 6 }, (_, i) => ({ id: 'x'.repeat(150) + i, kind: 'point', name: 'n'.repeat(150), position: [1, 2, 3] })) };
		/** @type {Record<string, any>} */
		const raw = {};
		for (let i = 0; i < 32; i++) raw['l' + i] = big;
		const looks = sanitizeLooks(raw);
		const text = serializeTpenv({ looks });
		expect(text.length).toBeLessThanOrEqual(MAX_TPENV_CHARS);
		const back = parseTpenv(text);
		expect(back.ok).toBe(true);
		expect(Object.keys(back.looks)).toEqual(Object.keys(looks));
	});
});

describe('blend', () => {
	it('mixes numbers and hex colours, steps the rest at half way', () => {
		const a = { background: '#000000', exposure: 1, sun: { color: '#000000', intensity: 0, position: [0, 0, 0] }, hdri: null };
		const b = { background: '#ffffff', exposure: 2, sun: { color: '#ffffff', intensity: 2, position: [2, 4, 6] }, hdri: { src: 'bundled:meadow' } };
		const m = blendPayload(a, b, 0.5);
		expect(m.background).toBe('#808080');
		expect(m.sun.intensity).toBe(1);
		expect(m.sun.position).toEqual([1, 2, 3]);
		expect(blendPayload(a, b, 0.4).hdri).toBeNull();
		expect(blendPayload(a, b, 0.6).hdri).toEqual({ src: 'bundled:meadow' });
		expect(blendPayload(a, b, 1)).toBe(b);
	});
	it('reads a blend time safely', () => {
		expect(blendSecondsOf('2')).toBe(2);
		expect(blendSecondsOf(NaN)).toBe(0);
		expect(blendSecondsOf(1e9)).toBe(60);
	});
});

describe('names', () => {
	it('a scene file name', () => {
		expect(sceneTpenvName('My level.tpscene')).toBe('My level.tpenv');
		expect(sceneTpenvName('')).toBe('scene.tpenv');
		expect(isTpenvName('global.TPENV')).toBe(true);
	});
});
