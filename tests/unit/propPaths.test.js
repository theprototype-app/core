// @ts-nocheck
// Roadmap 107 part 2 I1 (107b-props) — the property-path grammar and checks (src/lib/ai/propPaths/core.js): the
// pure half every area of both lanes (107b-props objects, 107b-scene scene / cameras / joints) goes through.
import { describe, it, expect, beforeEach } from 'vitest';
import {
	registerArea,
	registerTarget,
	targetDef,
	areasOf,
	_resetAreas,
	parseTarget,
	splitPath,
	flattenSet,
	checkValue,
	describeArea,
	pathFilter,
	planWrites,
	readBack,
	hexOf
} from '../../src/lib/ai/propPaths/core.js';

/** a light-like test area over a plain object */
const lamp = {
	id: 'lamp',
	label: 'Lamp',
	target: 'object',
	applies: (o) => o.kind === 'lamp',
	notHere: (o) => 'a ' + o.kind + ' is not a lamp',
	fields: (o) => [
		{ key: 'intensity', label: 'Intensity', type: 'number', min: 0, max: 10, get: (x) => x.intensity },
		{ key: 'color', label: 'Colour', type: 'color', get: (x) => x.color },
		{ key: 'shadow.size', label: 'Map size', type: 'enum', options: [512, 1024], get: (x) => x.size },
		{ key: 'kind', label: 'Kind', type: 'string', readOnly: true, get: (x) => x.kind },
		...(o.spot ? [{ key: 'angle', label: 'Angle', type: 'number', min: 1, max: 90, unit: 'deg', get: (x) => x.angle }] : [])
	]
};
const tags = {
	id: 'tags',
	label: 'Tags',
	target: 'object',
	applies: () => true,
	fields: () => [
		{ key: '', label: 'Tags', type: 'list', maxItems: 3, maxLength: 8, get: (x) => x.tags },
		{ key: 'add', label: 'Add', type: 'string', writeOnly: true }
	]
};

beforeEach(() => {
	_resetAreas();
	registerArea(lamp);
	registerArea(tags);
});

describe('targets', () => {
	it('an object uuid, "scene" and "joint:<id>"', () => {
		expect(parseTarget('abc-123')).toEqual({ kind: 'object', ref: 'abc-123' });
		expect(parseTarget(' scene ')).toEqual({ kind: 'scene' });
		expect(parseTarget('joint:j7')).toEqual({ kind: 'joint', id: 'j7' });
		expect(parseTarget('joint:')).toHaveProperty('error');
		expect(parseTarget('')).toHaveProperty('error');
		expect(parseTarget(42)).toHaveProperty('error');
	});
	it('a reserved target is found through its registered resolver', () => {
		expect(targetDef('scene')).toBeNull();
		const def = { resolve: () => ({ target: {}, name: 'Scene' }) };
		registerTarget('scene', def);
		expect(targetDef('scene')).toBe(def);
	});
});

describe('paths', () => {
	it('area, area.field, deeper dots and a numbered slot', () => {
		expect(splitPath('tags')).toEqual({ area: 'tags', key: '', slot: null });
		expect(splitPath('lamp.intensity')).toEqual({ area: 'lamp', key: 'intensity', slot: null });
		expect(splitPath('physics.lock.rx')).toEqual({ area: 'physics', key: 'lock.rx', slot: null });
		expect(splitPath('material[1].roughness')).toEqual({ area: 'material', key: 'roughness', slot: 1 });
	});
	it('nothing that walks: no brackets with words, no empty parts, no prototype tricks pass as an area', () => {
		for (const bad of ['', 'Lamp.x', 'lamp..x', 'lamp.', '.x', 'lamp[a].x', '__proto__.x', 'lamp.x/../y', 'lamp.x y', 'x'.repeat(200)]) expect(splitPath(bad)).toHaveProperty('error');
	});
	it('a nested set is its dotted paths; at most 64', () => {
		expect(flattenSet({ lamp: { intensity: 2, shadow: { size: 512 } }, tags: ['a'] }).pairs).toEqual([
			['lamp.intensity', 2],
			['lamp.shadow.size', 512],
			['tags', ['a']]
		]);
		expect(flattenSet([1, 2]).error).toBeTruthy();
		const many = Object.fromEntries(Array.from({ length: 65 }, (_, i) => ['lamp.k' + i, 1]));
		expect(flattenSet(many).error).toMatch(/at most 64/);
	});
});

describe('values', () => {
	it('numbers are refused out of range, never clamped', () => {
		const f = { type: 'number', min: 0, max: 10, unit: 'm' };
		expect(checkValue(f, 4)).toEqual({ value: 4 });
		expect(checkValue(f, '4.5')).toEqual({ value: 4.5 });
		expect(checkValue(f, 11)).toEqual({ error: '0 to 10 m' });
		expect(checkValue(f, NaN)).toHaveProperty('error');
		expect(checkValue({ type: 'int', min: -5, max: 5 }, 1.5)).toEqual({ error: 'takes a whole number' });
	});
	it('bool, enum (the option\'s own value), colour, vector, text, list', () => {
		expect(checkValue({ type: 'bool' }, 'true')).toHaveProperty('error');
		expect(checkValue({ type: 'enum', options: [512, 1024] }, '1024')).toEqual({ value: 1024 });
		expect(checkValue({ type: 'enum', options: ['on', 'off'] }, 'ON')).toEqual({ value: 'on' });
		expect(checkValue({ type: 'enum', options: ['on'] }, 'maybe')).toEqual({ error: 'one of on' });
		expect(checkValue({ type: 'color' }, '#FA0')).toEqual({ value: '#ffaa00' });
		expect(checkValue({ type: 'color' }, 'red')).toHaveProperty('error');
		expect(checkValue({ type: 'vector3', min: -1, max: 1 }, [0, 1, -1])).toEqual({ value: [0, 1, -1] });
		expect(checkValue({ type: 'vector3' }, [0, 1])).toHaveProperty('error');
		expect(checkValue({ type: 'string', maxLength: 3 }, 'abcd')).toEqual({ error: 'at most 3 characters' });
		expect(checkValue({ type: 'list', options: ['a', 'B'] }, ['b'])).toEqual({ value: ['B'] });
		expect(checkValue({ type: 'list', options: ['a'] }, ['z'])).toHaveProperty('error');
		expect(checkValue({ type: 'list', maxItems: 1 }, ['a', 'b'])).toEqual({ error: 'at most 1 items' });
	});
	it('null only where it means something; read-only never', () => {
		expect(checkValue({ type: 'number', nullable: true }, null)).toEqual({ value: null });
		expect(checkValue({ type: 'number' }, null)).toEqual({ error: 'cannot be null' });
		expect(checkValue({ type: 'string', readOnly: true }, 'x')).toEqual({ error: 'read-only' });
		expect(hexOf('abc')).toBe('#aabbcc');
		expect(hexOf('#12345g')).toBeNull();
	});
});

describe('describe', () => {
	it('every field with its value and limits; write-only rows carry no value', () => {
		const o = { kind: 'lamp', intensity: 1.234567, color: '#ffffff', size: 1024, tags: ['x'] };
		const d = describeArea(lamp, o);
		expect(d.area).toBe('lamp');
		expect(d.fields.find((f) => f.path === 'lamp.intensity')).toEqual({ path: 'lamp.intensity', label: 'Intensity', type: 'number', value: 1.2346, min: 0, max: 10 });
		expect(d.fields.find((f) => f.path === 'lamp.kind').readOnly).toBe(true);
		const t = describeArea(tags, o);
		expect(t.fields[0]).toMatchObject({ path: 'tags', value: ['x'] });
		expect(t.fields[1]).not.toHaveProperty('value');
	});
	it('a paths filter keeps whole areas or path prefixes', () => {
		const want = pathFilter(['lamp.shadow', 'tags']);
		expect(want('lamp', 'shadow.size')).toBe(true);
		expect(want('lamp', 'intensity')).toBe(false);
		expect(want('tags', 'add')).toBe(true);
		expect(pathFilter([])).toBeNull();
	});
	it('only the areas registered for a kind', () => {
		registerArea({ id: 'world', label: 'World', target: 'scene', applies: () => true, fields: () => [] });
		expect(areasOf('object').map((a) => a.id)).toEqual(['lamp', 'tags']);
		expect(areasOf('scene').map((a) => a.id)).toEqual(['world']);
	});
	it('an area is keyed by target and id: the scene\'s physics and an object\'s physics are two', () => {
		registerArea({ id: 'lamp', label: 'Scene lamp', target: 'scene', applies: () => true, fields: () => [] });
		expect(areasOf('scene').map((a) => a.label)).toEqual(['Scene lamp']);
		expect(areasOf('object').find((a) => a.id === 'lamp').label).toBe('Lamp');
		expect(() => registerArea({ id: 'x', label: 'X', target: 'camera', applies: () => true, fields: () => [] })).toThrow(/target/);
	});
	it('a read-only reason is said', () => {
		expect(checkValue({ type: 'string', readOnly: 'game_setup {spawn} writes it' }, 'x')).toEqual({ error: 'read-only (game_setup {spawn} writes it)' });
	});
	it('an area id is one word and registered once', () => {
		expect(() => registerArea({ ...lamp, id: 'a.b' })).toThrow();
		expect(() => registerArea({ ...lamp })).toThrow(/twice/);
	});
});

describe('planWrites', () => {
	const o = { kind: 'lamp', spot: false, intensity: 1, color: '#000000', size: 512, tags: [] };
	it('groups the good paths by area, one patch each', () => {
		const { plan, errors } = planWrites(areasOf('object'), o, [
			['lamp.intensity', 3],
			['lamp.color', '#f00'],
			['tags.add', 'coin']
		]);
		expect(errors).toEqual([]);
		expect(plan.map((p) => [p.area.id, p.patch, p.paths])).toEqual([
			['lamp', { intensity: 3, color: '#ff0000' }, ['lamp.intensity', 'lamp.color']],
			['tags', { add: 'coin' }, ['tags.add']]
		]);
	});
	it('each bad path refused with its reason; the rest still planned', () => {
		const { plan, errors } = planWrites(areasOf('object'), o, [
			['lamp.intensity', 99],
			['lamp.angle', 30],
			['lamp.kind', 'x'],
			['nope.x', 1],
			['lamp[2].intensity', 1],
			['tags', ['a']]
		]);
		expect(plan.map((p) => p.area.id)).toEqual(['tags']);
		expect(errors).toEqual([
			'lamp.intensity: 0 to 10',
			'lamp.angle: no such field; lamp takes lamp.intensity, lamp.color, lamp.shadow.size',
			'lamp.kind: read-only',
			'nope.x: no area "nope"; here: lamp, tags',
			'lamp[2].intensity: lamp has no numbered slots'
		]);
	});
	it('an area this target lacks says why', () => {
		const { errors } = planWrites(areasOf('object'), { kind: 'box', tags: [] }, [['lamp.intensity', 1]]);
		expect(errors).toEqual(['lamp.intensity: a box is not a lamp; here: tags']);
	});
	it('the fixed table: no path reaches what an area does not list', () => {
		const target = { kind: 'lamp', userData: { secret: 1 }, intensity: 1 };
		for (const p of ['lamp.userData', 'lamp.userData.secret', 'lamp.constructor', 'lamp.__proto__', 'userData.secret', 'settings.account', 'lamp.toString']) {
			const { plan, errors } = planWrites(areasOf('object'), target, [[p, 1]]);
			expect(plan, p).toEqual([]);
			expect(errors.length, p).toBe(1);
		}
	});
	it('readBack answers what each written path holds now', () => {
		const t = { kind: 'lamp', intensity: 1, color: '#000000', size: 512, tags: [] };
		const { plan } = planWrites(areasOf('object'), t, [['lamp.intensity', 2], ['tags.add', 'x']]);
		t.intensity = 2;
		expect(readBack(plan, t)).toEqual({ 'lamp.intensity': 2, 'tags.add': 'done' });
	});
});
