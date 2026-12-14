// @ts-nocheck
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { validateArgs, coerceArgs, schemaErrors, MAX_DEPTH, MAX_STRING } from '../../src/lib/connector/argsSchema.js';
import { BRIDGE_SCHEMAS, CONNECTOR_SCHEMAS } from '../../src/lib/connector/dispatcher.js';

// 2.0 arg-coerce (TEST-21): a model that writes a list / object argument as the JSON text that spells it
// (objects: "[{...}]") is read as meant, in the one check every path shares (argsSchema.js coerceArgs). The table is
// THE CATALOG: every tool, every field (at any depth) that wants a list or an object and takes no string.

const catalog = JSON.parse(fs.readFileSync(new URL('../../tools/agent/catalog.json', import.meta.url), 'utf8'));
/** @type {[string, any][]} */
const TOOLS = [
	...catalog.tools.map((/** @type {any} */ t) => /** @type {[string, any]} */ ([t.name, t.inputSchema])),
	...Object.entries(BRIDGE_SCHEMAS),
	...Object.entries(CONNECTOR_SCHEMAS)
];

/** @param {any} s @returns {Set<string> | null} */
function typesOf(s) {
	if (!s || typeof s !== 'object') return null;
	const alts = s.anyOf ?? s.oneOf;
	if (Array.isArray(alts)) {
		const all = new Set();
		for (const a of alts) {
			const t = typesOf(a);
			if (!t) return null;
			t.forEach((x) => all.add(x));
		}
		return all;
	}
	return s.type === undefined ? null : new Set([].concat(s.type));
}

/** one value the schema accepts, every property filled in @param {any} s @returns {any} */
function sample(s) {
	if (!s || typeof s !== 'object') return 'x';
	const alts = s.anyOf ?? s.oneOf;
	if (Array.isArray(alts)) return sample(alts[0]);
	if ('const' in s) return s.const;
	if (Array.isArray(s.enum)) return s.enum[0];
	const t = [].concat(s.type ?? 'string')[0];
	if (t === 'object') {
		/** @type {Record<string, any>} */
		const o = {};
		for (const [k, sub] of Object.entries(s.properties ?? {})) o[k] = sample(sub);
		return o;
	}
	if (t === 'array') return Array.from({ length: Math.max(1, s.minItems ?? 1) }, () => sample(s.items));
	if (t === 'number' || t === 'integer') return Math.min(s.maximum ?? Infinity, Math.max(s.minimum ?? 1, 1));
	if (t === 'boolean') return true;
	if (t === 'null') return null;
	return 'x'.repeat(Math.max(1, s.minLength ?? 1));
}

/** every place in `value` whose schema wants a list / object and takes no string: [path keys] @param {any} s @param {any} value
 * @param {(string | number)[]} at @param {(string | number)[][]} out */
function listPlaces(s, value, at, out) {
	if (!s || typeof s !== 'object') return out;
	const t = typesOf(s);
	if (at.length && t && (t.has('array') || t.has('object')) && !t.has('string') && value && typeof value === 'object') out.push(at);
	if (Array.isArray(value) && s.items && !Array.isArray(s.items)) value.forEach((v, i) => listPlaces(s.items, v, [...at, i], out));
	else if (value && typeof value === 'object' && s.properties) for (const k of Object.keys(value)) if (s.properties[k]) listPlaces(s.properties[k], value[k], [...at, k], out);
	return out;
}

/** a deep copy of `root` with the value at `path` replaced by f(value) @param {any} root @param {(string | number)[]} path
 * @param {(v: any) => any} f */
function swapped(root, path, f) {
	const copy = structuredClone(root);
	let node = copy;
	for (const k of path.slice(0, -1)) node = node[k];
	const last = /** @type {any} */ (path[path.length - 1]);
	node[last] = f(node[last]);
	return copy;
}
const say = (/** @type {(string | number)[]} */ p) => p.map((k, i) => (typeof k === 'number' ? '[' + k + ']' : (i ? '.' : '') + k)).join('');

/** @type {[string, any, any, (string | number)[]][]} tool, schema, a valid call, the place */
const CASES = [];
/** @type {string[]} */
const UNSAMPLED = [];
for (const [name, schema] of TOOLS) {
	const args = sample(schema);
	if (schemaErrors(schema, args).length) {
		UNSAMPLED.push(name);
		continue;
	}
	for (const place of listPlaces(schema, args, [], [])) CASES.push([name, schema, args, place]);
}

describe('arg-coerce: every list / object field of every tool, sent as JSON text', () => {
	it('the table covers the catalog (a tool the sampler cannot fill would be a hole in it)', () => {
		expect(UNSAMPLED).toEqual([]);
		expect(new Set(CASES.map((c) => c[0])).size).toBeGreaterThanOrEqual(84); // NODE-08: create_flow_nodes has no list field left (text only). 2.0: open_panel + update_panel are one tool, panels; take_photo is a mode of screenshot; AGEN-19: create_pivot is set_pivot {group: true}; AGEN-17: three import tools became one
		expect(CASES.length).toBeGreaterThanOrEqual(400);
		for (const must of ['create_objects', 'update_objects']) expect(CASES.some((c) => c[0] === must)).toBe(true);
	});
	it.each(CASES.map((c) => [c[0] + ' ' + say(c[3]), ...c]))('%s', (_label, _name, schema, args, place) => {
		const plain = /** @type {any} */ (validateArgs(schema, args));
		expect(plain.ok).toBe(true);
		const kind = Array.isArray(place.reduce((/** @type {any} */ n, /** @type {any} */ k) => n[k], args)) ? 'array' : 'object';
		// the JSON text (also with spaces around it) is read as the list / object, and the call is the one sent as a list
		for (const text of [(/** @type {any} */ v) => JSON.stringify(v), (/** @type {any} */ v) => ' ' + JSON.stringify(v, null, 1) + '\n']) {
			const r = /** @type {any} */ (validateArgs(schema, swapped(args, place, text)));
			expect(r.ok).toBe(true);
			expect(r.args).toEqual(plain.args);
			expect(r.coerced).toContain(say(place) + ': JSON text -> ' + kind);
		}
		// text that is not JSON, or JSON for another kind, is refused as before, in the same words
		const types = [...(typesOf(place.reduce((/** @type {any} */ s, /** @type {any} */ k) => (typeof k === 'number' ? s.items : s.properties[k]), schema)) ?? [])];
		const bad = [(/** @type {any} */ v) => JSON.stringify(v).slice(0, -1), () => 'not json', () => '"[1]"'];
		if (!types.includes('number') && !types.includes('integer')) bad.push(() => '12'); // a number field reads "12" (113)
		if (!types.includes('object')) bad.push(() => '{"a":1}');
		if (!types.includes('array')) bad.push(() => '[1]');
		for (const text of bad) {
			const r = /** @type {any} */ (validateArgs(schema, swapped(args, place, text)));
			expect(r.ok).toBe(false);
			expect(r.problems.join('; ')).toMatch(new RegExp('args\\.' + say(place).replace(/[.[\]]/g, '\\$&') + ': (expected ' + types.join(' or ') + ', got string|matches none of the allowed shapes)'));
		}
	});
});

describe('arg-coerce: the rules around it', () => {
	const schema = {
		type: 'object',
		properties: {
			name: { type: 'string' },
			points: { type: 'array', items: { type: 'array', items: { type: 'number' } } },
			at: { type: 'object', properties: { position: { type: 'array', items: { type: 'number' } }, on: { type: 'boolean' } } },
			either: { anyOf: [{ type: 'string' }, { type: 'array' }] },
			mode: { anyOf: [{ type: 'string', enum: ['a', 'b'] }, { type: 'array', items: { type: 'number' } }] },
			loose: {}
		}
	};
	it('the two TEST-21 shapes: create_objects objects and a position, as text', () => {
		const tool = TOOLS.find((t) => t[0] === 'create_objects')?.[1];
		const objects = [{ kind: 'primitive', primitive: 'Box', name: 'Flag Zone', params: [3, 3, 3], position: [0, 1.5, -8], physics: 'static', opacity: 0.1 }];
		const r = /** @type {any} */ (validateArgs(tool, { objects: JSON.stringify(objects) }));
		expect(r).toMatchObject({ ok: true, args: { objects }, coerced: ['objects: JSON text -> array'] });
		const nested = /** @type {any} */ (validateArgs(tool, { objects: [{ ...objects[0], position: '[0,1.5,-8]' }] }));
		expect(nested).toMatchObject({ ok: true, args: { objects }, coerced: ['objects[0].position: JSON text -> array'] });
	});
	it('a string field, a field with no type and a union that takes the string keep the text', () => {
		const args = { name: '[1,2]', either: '[1]', loose: '{"a":1}' };
		expect(validateArgs(schema, args)).toEqual({ ok: true, args, coerced: [] });
	});
	it('a union whose string form does not fit reads the list, when the list fits', () => {
		expect(validateArgs(schema, { mode: '[1,2]' })).toMatchObject({ ok: true, args: { mode: [1, 2] } });
		expect(validateArgs(schema, { mode: 'a' })).toMatchObject({ ok: true, args: { mode: 'a' }, coerced: [] });
		expect(validateArgs(schema, { mode: '["x"]' }).ok).toBe(false);
	});
	it('text inside the text is read too: numbers, switches and a nested list as text; each reading is named', () => {
		const r = /** @type {any} */ (validateArgs(schema, { points: '[["1","2"],"[3,4]"]', at: '{"position":"[1,2,3]","on":"true"}' }));
		expect(r.ok).toBe(true);
		expect(r.args).toEqual({ points: [[1, 2], [3, 4]], at: { position: [1, 2, 3], on: true } });
		expect(r.coerced).toEqual(expect.arrayContaining(['points: JSON text -> array', 'points[1]: JSON text -> array', 'points[0][0]: "1" -> 1', 'at: JSON text -> object', 'at.position: JSON text -> array', 'at.on: "true" -> true']));
	});
	it('what the text spells is checked like any other value: a wrong item is named at its own path', () => {
		const r = /** @type {any} */ (validateArgs(schema, { points: '[[1,"x"]]' }));
		expect(r.ok).toBe(false);
		expect(r.problems[0]).toMatch(/^args\.points\[0\]\[1\]: expected number, got string/);
	});
	it('only JSON is read: no code, no single quotes, no trailing comma, no bare words', () => {
		for (const text of ["['a']", '[1,2,]', '[1,2', 'Array(3)', '[1,2];alert(1)', '(function(){return [1]})()', '[NaN]', '[undefined]', ''])
			expect(/** @type {any} */ (validateArgs(schema, { points: text })).problems?.[0]).toMatch(/^args\.points: expected array, got string/);
	});
	it('the caps hold: forbidden keys, depth and size inside the text are not read', () => {
		expect(validateArgs(schema, { at: '{"__proto__":{"x":1}}' }).ok).toBe(false);
		expect(/** @type {any} */ ({}).x).toBeUndefined();
		expect(validateArgs(schema, { at: '{"constructor":1}' }).ok).toBe(false);
		const deep = '['.repeat(MAX_DEPTH + 2) + ']'.repeat(MAX_DEPTH + 2);
		expect(/** @type {any} */ (validateArgs(schema, { points: deep })).problems[0]).toMatch(/^args\.points: expected array, got string/);
		// deep enough only once it sits inside the call: the whole call is measured after the reading
		const inner = '['.repeat(MAX_DEPTH - 1) + ']'.repeat(MAX_DEPTH - 1);
		const loose = { type: 'object', properties: { a: { type: 'object', properties: { b: { type: 'object', properties: { c: { type: 'array' } } } } } } };
		expect(validateArgs(loose, { a: { b: { c: JSON.parse(inner) } } })).toMatchObject({ ok: false, problems: [expect.stringMatching(/nested too deeply/)] });
		expect(validateArgs(loose, { a: { b: { c: inner } } })).toMatchObject({ ok: false, problems: [expect.stringMatching(/nested too deeply/)] });
		const long = '[' + '1,'.repeat(MAX_STRING / 2) + '1]';
		expect(validateArgs(schema, { points: long }).ok).toBe(false);
		expect(coerceArgs(schema, { points: long }).value.points).toBe(long);
	});
	it('the value passed in is never changed in place', () => {
		const args = { points: '[[1,2]]', at: { position: '[1,2,3]' } };
		const frozen = JSON.stringify(args);
		const r = coerceArgs(schema, args);
		expect(JSON.stringify(args)).toBe(frozen);
		expect(r.value).toEqual({ points: [[1, 2]], at: { position: [1, 2, 3] } });
	});
});
