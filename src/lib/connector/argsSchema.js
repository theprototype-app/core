// Roadmap 86 B5 — EVERY RELAYED CALL IS CHECKED AGAINST THE TOOL'S OWN SCHEMA before it reaches
// tpAgent.exec. The schema is the one `tpAgent.tools()` hands a local agent (getAiTools' `parameters`,
// verbatim), so a remote caller is held to exactly the contract a local agent reads. Imports nothing.
//
// A JSON Schema SUBSET — the keywords the app's tool schemas use (type, properties, required, items,
// enum) plus the common bounds (minimum/maximum, min/maxItems, maxLength, additionalProperties,
// anyOf/oneOf). An unknown keyword is ignored, never a refusal. On top of the schema, hard caps on the
// SHAPE of what arrives (depth, node count, string length), so a hostile payload cannot make the tab
// walk a million-element structure before a tool even looks at it.

/** deepest nesting a call's args may have */
export const MAX_DEPTH = 24;
/** most values (objects + arrays + leaves) in one call's args */
export const MAX_NODES = 50000;
/** longest single string (a behaviour's source is the big one) */
export const MAX_STRING = 200000;
/** errors reported per call (enough to fix it, not a wall) */
const MAX_ERRORS = 8;

/** @param {any} v @returns {string} */
function typeOf(v) {
	if (v === null) return 'null';
	if (Array.isArray(v)) return 'array';
	return typeof v;
}

/** does `v` satisfy one JSON Schema type name? @param {any} v @param {string} t */
function isType(v, t) {
	switch (t) {
		case 'object':
			return typeOf(v) === 'object';
		case 'array':
			return Array.isArray(v);
		case 'string':
			return typeof v === 'string';
		case 'number':
			return typeof v === 'number' && Number.isFinite(v);
		case 'integer':
			return typeof v === 'number' && Number.isInteger(v);
		case 'boolean':
			return typeof v === 'boolean';
		case 'null':
			return v === null;
		default:
			return true; // a type this subset does not know: not ours to refuse
	}
}

/**
 * The shape caps alone (depth, node count, string length). Null = fine, else why not.
 * @param {any} value @returns {string|null}
 */
export function shapeProblem(value) {
	let nodes = 0;
	/** @param {any} v @param {number} depth @returns {string|null} */
	const walk = (v, depth) => {
		if (++nodes > MAX_NODES) return 'too many values (more than ' + MAX_NODES + ')';
		if (depth > MAX_DEPTH) return 'nested too deeply (more than ' + MAX_DEPTH + ' levels)';
		if (typeof v === 'string') return v.length > MAX_STRING ? 'a string longer than ' + MAX_STRING + ' characters' : null;
		if (typeof v === 'number') return Number.isFinite(v) ? null : 'a number that is not finite';
		if (Array.isArray(v)) {
			for (const x of v) {
				const p = walk(x, depth + 1);
				if (p) return p;
			}
			return null;
		}
		if (v && typeof v === 'object') {
			if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null) return 'a value that is not plain JSON';
			for (const k of Object.keys(v)) {
				if (k === '__proto__' || k === 'constructor' || k === 'prototype') return 'a forbidden key "' + k + '"';
				const p = walk(v[k], depth + 1);
				if (p) return p;
			}
		}
		return null;
	};
	return walk(value, 0);
}

/**
 * Validate `value` against `schema`. Returns the problems found (empty = valid), each `path: what`.
 * @param {any} schema @param {any} value @param {string} [path] @param {string[]} [errors]
 * @returns {string[]}
 */
export function schemaErrors(schema, value, path = 'args', errors = []) {
	if (errors.length >= MAX_ERRORS || !schema || typeof schema !== 'object') return errors;
	const push = (/** @type {string} */ msg) => {
		if (errors.length < MAX_ERRORS) errors.push(path + ': ' + msg);
	};

	const alts = Array.isArray(schema.anyOf) ? schema.anyOf : Array.isArray(schema.oneOf) ? schema.oneOf : null;
	if (alts && alts.length && !alts.some((/** @type {any} */ s) => schemaErrors(s, value, path).length === 0)) {
		push('matches none of the allowed shapes');
		return errors;
	}

	if (schema.type !== undefined) {
		const types = Array.isArray(schema.type) ? schema.type : [schema.type];
		if (!types.some((/** @type {string} */ t) => isType(value, t))) {
			push('expected ' + types.join(' or ') + ', got ' + typeOf(value) + formHint(value, types));
			return errors;
		}
	}
	if (Array.isArray(schema.enum) && !schema.enum.some((/** @type {any} */ e) => e === value)) {
		push('must be one of ' + schema.enum.map((/** @type {any} */ e) => JSON.stringify(e)).join(', '));
		return errors;
	}
	if ('const' in schema && schema.const !== value) {
		push('must be ' + JSON.stringify(schema.const));
		return errors;
	}

	if (typeof value === 'number') {
		if (typeof schema.minimum === 'number' && value < schema.minimum) push('must be ≥ ' + schema.minimum);
		if (typeof schema.maximum === 'number' && value > schema.maximum) push('must be ≤ ' + schema.maximum);
	}
	if (typeof value === 'string') {
		if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) push('longer than ' + schema.maxLength + ' characters');
		if (typeof schema.minLength === 'number' && value.length < schema.minLength) push('shorter than ' + schema.minLength + ' characters');
	}
	if (Array.isArray(value)) {
		if (typeof schema.minItems === 'number' && value.length < schema.minItems) push('needs at least ' + schema.minItems + ' items');
		if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) push('at most ' + schema.maxItems + ' items');
		if (schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items))
			for (let i = 0; i < value.length && errors.length < MAX_ERRORS; i++) schemaErrors(schema.items, value[i], path + '[' + i + ']', errors);
	}
	if (typeOf(value) === 'object') {
		const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
		if (Array.isArray(schema.required))
			for (const k of schema.required) if (!(k in value)) push('missing required "' + k + '"');
		for (const k of Object.keys(value)) {
			if (errors.length >= MAX_ERRORS) break;
			if (Object.prototype.hasOwnProperty.call(props, k)) schemaErrors(props[k], value[k], path + '.' + k, errors);
			else if (schema.additionalProperties === false) push('unknown field "' + k + '"');
			else if (schema.additionalProperties && typeof schema.additionalProperties === 'object')
				schemaErrors(schema.additionalProperties, value[k], path + '.' + k, errors);
		}
	}
	return errors;
}

// 113 row 1 (owner, 4 Dec) — A CALL BUILT BY VOICE READS A NUMBER OR A SWITCH AS TEXT ("20", "true"): the listing leaves
// a scalar field's type out (listingDiet), so a client may send what it heard as a string. Read in ONE place, for every
// tool: an unambiguous number ("20", "20.5", "-3") where only a number fits, "true" / "false" where only a switch fits.
// Nothing else is guessed: "yes", "1" / "0" for a switch, "20px", "1e3", " 20" stay errors that name the accepted form.
// A string a field takes (or a field with no type) is never changed. Each reading is named in the answer's `coerced`.

/** an unambiguous number written as text */
const NUMBER_TEXT = /^-?\d+(?:\.\d+)?$/;

/** the type names a schema accepts (its own type, or every anyOf / oneOf alternative's); null = anything @param {any} schema
 * @returns {Set<string> | null} */
function acceptedTypes(schema) {
	if (!schema || typeof schema !== 'object') return null;
	const alts = Array.isArray(schema.anyOf) ? schema.anyOf : Array.isArray(schema.oneOf) ? schema.oneOf : null;
	if (alts && alts.length) {
		/** @type {Set<string>} */
		const all = new Set();
		for (const s of alts) {
			const t = acceptedTypes(s);
			if (!t) return null;
			t.forEach((x) => all.add(x));
		}
		return all;
	}
	if (schema.type === undefined) return null;
	return new Set(Array.isArray(schema.type) ? schema.type : [schema.type]);
}

/** text read as the number or switch a field wants; undefined = left as it is @param {string} text @param {Set<string>} types */
function readAs(text, types) {
	if ((types.has('number') || types.has('integer')) && NUMBER_TEXT.test(text)) {
		const n = Number(text);
		if (Number.isFinite(n) && (types.has('number') || Number.isInteger(n))) return n;
	}
	if (types.has('boolean') && (text === 'true' || text === 'false')) return text === 'true';
	return undefined;
}

// 2.0 arg-coerce (TEST-21, 13 Dec): A LIST OR AN OBJECT SENT AS JSON TEXT. Some models write an array / object argument
// as the string that spells it (objects: "[{...}]", position: "[0,1,0]"); the refusal cost about 3 in 10 calls of a build
// and 3-4 retries each. Read in the SAME one place as 113's numbers, for every tool and every path (the connector's
// check, tpAgent.exec for the agent package, the in-app assistant): where the schema wants a list or an object, takes no
// such string, and the text is JSON for exactly that kind, the parsed value is used and then checked like any other.
// Only JSON.parse reads it. Text that does not parse, parses to another kind, or breaks the shape caps (depth, values,
// string length, forbidden keys) stays the string it was and is refused with the same "expected array, got string".

/** the list / object a text spells, when the field wants one; undefined = left as it is @param {string} text
 * @param {Set<string>} types @returns {any} */
function readJson(text, types) {
	const list = types.has('array');
	const object = types.has('object');
	if ((!list && !object) || text.length > MAX_STRING) return undefined;
	const s = text.trim();
	if (!((list && s[0] === '[') || (object && s[0] === '{'))) return undefined;
	let parsed;
	try {
		parsed = JSON.parse(s);
	} catch {
		return undefined;
	}
	if (!(Array.isArray(parsed) ? list : object && typeOf(parsed) === 'object')) return undefined;
	return shapeProblem(parsed) ? undefined : parsed;
}

/** the accepted form, named after a type error on a string @param {any} value @param {string[]} types */
function formHint(value, types) {
	if (typeof value !== 'string') return '';
	const shown = JSON.stringify(value.length > 24 ? value.slice(0, 24) + '…' : value);
	if (types.includes('number') || types.includes('integer')) return ' ' + shown + ': write the number alone, e.g. 20';
	if (types.includes('boolean')) return ' ' + shown + ': write true or false, without quotes';
	return '';
}

/** does `value` hold a string anywhere (anything coerceArgs could read or textProblems refuse)? PURE.
 * @param {any} value @returns {boolean} */
export function hasText(value) {
	if (typeof value === 'string') return true;
	if (Array.isArray(value)) return value.some(hasText);
	if (value && typeof value === 'object') return Object.values(value).some(hasText);
	return false;
}

/** only the problems of text where a number or a switch belongs ("yes", "20px"), each naming the accepted form: what an
 * agent page (no schema check of its own) refuses, in the connector's words. PURE. @param {any} schema @param {any} value
 * @returns {string[]} */
export function textProblems(schema, value) {
	return schemaErrors(schema, value).filter((p) => /: expected [^,]+, got string ".*": write /.test(p));
}

/**
 * `value` with every unambiguous number / switch text read as the schema wants it, and what was read (`coerced`, each
 * `path: "20" -> 20`). The value passed in is never changed in place (a changed object or array is a copy). PURE.
 * @param {any} schema @param {any} value @param {string} [path] @param {string[]} [coerced]
 * @returns {{value: any, coerced: string[]}}
 */
export function coerceArgs(schema, value, path = '', coerced = []) {
	return { value: coerceAt(schema, value, path, coerced), coerced };
}

/** @param {any} schema @param {any} value @param {string} path @param {string[]} coerced @returns {any} */
function coerceAt(schema, value, path, coerced) {
	if (!schema || typeof schema !== 'object') return value;
	if (typeof value === 'string') {
		const types = acceptedTypes(schema);
		if (!types) return value;
		// a field that also takes text keeps a string it takes ("dock"); one it refuses ("12" for [dock, left] or a number) is read
		if (types.has('string') && !schemaErrors(schema, value).length) return value;
		const read = readAs(value, types);
		if (read !== undefined && !(types.has('string') && schemaErrors(schema, read).length)) {
			coerced.push((path || 'args') + ': ' + JSON.stringify(value) + ' -> ' + JSON.stringify(read));
			return read;
		}
		// 2.0 arg-coerce: a list or an object sent as the JSON text that spells it is read as what it says
		const spelled = readJson(value, types);
		if (spelled === undefined) return value;
		/** @type {string[]} */
		const inner = [];
		const next = coerceAt(schema, spelled, path, inner);
		if (types.has('string') && schemaErrors(schema, next).length) return value;
		coerced.push((path || 'args') + ': JSON text -> ' + typeOf(next), ...inner);
		return next;
	}
	if (Array.isArray(value)) {
		if (!schema.items || typeof schema.items !== 'object' || Array.isArray(schema.items)) return value;
		let out = value;
		value.forEach((v, i) => {
			const next = coerceAt(schema.items, v, path + '[' + i + ']', coerced);
			if (next !== v) {
				if (out === value) out = value.slice();
				out[i] = next;
			}
		});
		return out;
	}
	if (typeOf(value) === 'object') {
		const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
		const extra = schema.additionalProperties && typeof schema.additionalProperties === 'object' ? schema.additionalProperties : null;
		let out = value;
		for (const k of Object.keys(value)) {
			const sub = Object.prototype.hasOwnProperty.call(props, k) ? props[k] : extra;
			if (!sub) continue;
			const next = coerceAt(sub, value[k], path ? path + '.' + k : k, coerced);
			if (next !== value[k]) {
				if (out === value) out = { ...value };
				out[k] = next;
			}
		}
		return out;
	}
	return value;
}

/**
 * The whole check for one relayed call: shape caps first (cheap, bounded), then 113's reading of number / switch text,
 * then the schema. `args` = what the tool runs with; `coerced` = what was read (empty = nothing).
 * @param {any} schema the tool's `parameters` (absent = an empty object schema)
 * @param {any} args
 * @returns {{ok: true, args: any, coerced: string[]} | {ok: false, problems: string[]}}
 */
export function validateArgs(schema, args) {
	const shape = shapeProblem(args);
	if (shape) return { ok: false, problems: ['args: ' + shape] };
	const s = schema && typeof schema === 'object' ? schema : { type: 'object' };
	const { value, coerced } = coerceArgs(s, args);
	// a list read from JSON text counts toward the caps of the whole call, like one sent as a list
	const grown = coerced.length ? shapeProblem(value) : null;
	if (grown) return { ok: false, problems: ['args: ' + grown] };
	const problems = schemaErrors(s, value);
	return problems.length ? { ok: false, problems } : { ok: true, args: value, coerced };
}

// 1.96 (owner, 7 Dec) — CLEARER WRONG-INPUT ANSWERS. A call with wrongly SHAPED arguments (wrong type, an object where a
// list belongs, a missing or unknown field, a name where a uuid belongs, an enum miss) is answered with (1) the expected
// shape of each offending field, compact, from the schema, and (2) ONE correct example call, built from the caller's own
// values where they fit. Generic: one helper for every tool, read from the schema the tool already has, so the listing
// carries not one byte for it. PURE.

/** a standard uuid (what list_scene hands out) */
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** a field that holds a uuid, by its name (uuid, parentUuid, uuids, memberUuids) */
const uuidKey = (/** @type {string} */ k) => /uuids?$/i.test(k);
/** how the example names a uuid it cannot know */
export const UUID_PLACEHOLDER = '<uuid from list_scene>';
/** widest object / enum a shape spells out, deepest nesting, longest caller text an example repeats */
const SHAPE_KEYS = 8;
const SHAPE_DEPTH = 4;
const EXAMPLE_TEXT = 80;
const EXAMPLE_ITEMS = 2;
/** a list of plain values (a position, a colour list) is kept whole up to this many */
const EXAMPLE_SCALARS = 16;

/** @param {any} schema @returns {any[] | null} */
const altsOf = (schema) => (Array.isArray(schema?.anyOf) ? schema.anyOf : Array.isArray(schema?.oneOf) ? schema.oneOf : null);

/**
 * The compact shape a schema wants: `number 0..1`, `"a"|"b"`, `[number, number, number]`, `[{type: string, size?: number}, ...]`.
 * @param {any} schema @param {string} [key] the field's name (a uuid field says so) @param {number} [depth] @returns {string}
 */
export function shapeOf(schema, key = '', depth = 0) {
	if (!schema || typeof schema !== 'object') return 'any';
	const alts = altsOf(schema);
	if (alts && alts.length) return [...new Set(alts.map((/** @type {any} */ s) => shapeOf(s, key, depth)))].join(' | ');
	if ('const' in schema) return JSON.stringify(schema.const);
	if (Array.isArray(schema.enum)) {
		const shown = schema.enum.slice(0, SHAPE_KEYS).map((/** @type {any} */ e) => JSON.stringify(e));
		return shown.join('|') + (schema.enum.length > SHAPE_KEYS ? '|... (' + schema.enum.length + ' values)' : '');
	}
	const type = Array.isArray(schema.type) ? schema.type[0] : (schema.type ?? (schema.properties ? 'object' : schema.items ? 'array' : 'any'));
	if (type === 'array') {
		if (depth >= SHAPE_DEPTH) return 'list';
		const item = schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items) ? shapeOf(schema.items, key.replace(/s$/, ''), depth + 1) : 'any';
		const n = schema.minItems;
		if (typeof n === 'number' && n === schema.maxItems && n >= 1 && n <= 4) return '[' + Array(n).fill(item).join(', ') + ']';
		return '[' + item + ', ...]' + (typeof schema.maxItems === 'number' ? ' (at most ' + schema.maxItems + ')' : '');
	}
	if (type === 'object') {
		const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
		const keys = Object.keys(props);
		if (!keys.length || depth >= SHAPE_DEPTH) return 'object';
		const need = new Set(Array.isArray(schema.required) ? schema.required : []);
		const order = [...keys.filter((k) => need.has(k)), ...keys.filter((k) => !need.has(k))];
		const shown = order.slice(0, SHAPE_KEYS).map((k) => k + (need.has(k) ? '' : '?') + ': ' + shapeOf(props[k], k, depth + 1));
		return '{' + shown.join(', ') + (order.length > SHAPE_KEYS ? ', ... (' + (order.length - SHAPE_KEYS) + ' more)' : '') + '}';
	}
	if (type === 'string') return uuidKey(key) ? 'uuid string (from list_scene)' : 'string';
	if (type === 'number' || type === 'integer') {
		const lo = typeof schema.minimum === 'number' ? schema.minimum : null;
		const hi = typeof schema.maximum === 'number' ? schema.maximum : null;
		return type + (lo !== null && hi !== null ? ' ' + lo + '..' + hi : lo !== null ? ' >= ' + lo : hi !== null ? ' <= ' + hi : '');
	}
	return String(type);
}

/** field names compared loosely: case, _ and -, a plural s @param {string} k */
const looseKey = (k) => k.toLowerCase().replace(/[_-]/g, '').replace(/s$/, '');
/** the same field under another spelling: loosely equal, or one letter more or less (colour / color) @param {string} a @param {string} b */
function sameField(a, b) {
	const x = looseKey(a);
	const y = looseKey(b);
	if (x === y) return true;
	const [long, short] = x.length >= y.length ? [x, y] : [y, x];
	if (short.length < 4 || long.length - short.length !== 1) return false;
	for (let i = 0; i < long.length; i++) if (long.slice(0, i) + long.slice(i + 1) === short) return true;
	return false;
}

/** a value the schema takes, made from nothing @param {any} schema @param {string} key @param {number} depth @returns {any} */
function madeValue(schema, key, depth) {
	if (!schema || typeof schema !== 'object') return '<' + (key || 'value') + '>';
	if (schema.default !== undefined && !schemaErrors(schema, schema.default).length) return schema.default;
	const alts = altsOf(schema);
	if (alts && alts.length) return madeValue(alts[0], key, depth);
	if ('const' in schema) return schema.const;
	if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
	const type = Array.isArray(schema.type) ? schema.type[0] : (schema.type ?? (schema.properties ? 'object' : schema.items ? 'array' : 'string'));
	switch (type) {
		case 'object': {
			/** @type {Record<string, any>} */ const out = {};
			const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
			if (depth <= MAX_DEPTH) for (const k of Array.isArray(schema.required) ? schema.required : []) out[k] = madeValue(props[k], k, depth + 1);
			return out;
		}
		case 'array': {
			const n = Math.max(typeof schema.minItems === 'number' ? schema.minItems : 0, schema.maxItems === 0 ? 0 : 1);
			const items = schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items) ? schema.items : null;
			return depth > MAX_DEPTH ? [] : Array.from({ length: n }, () => madeValue(items, key.replace(/s$/, ''), depth + 1));
		}
		case 'number':
		case 'integer': {
			let n = 1;
			if (typeof schema.exclusiveMinimum === 'number' && n <= schema.exclusiveMinimum) n = schema.exclusiveMinimum + 1;
			if (typeof schema.minimum === 'number' && n < schema.minimum) n = schema.minimum;
			if (typeof schema.maximum === 'number' && n > schema.maximum) n = schema.maximum;
			return type === 'integer' ? Math.round(n) : n;
		}
		case 'boolean':
			return true;
		case 'null':
			return null;
		default: {
			const text = uuidKey(key) ? UUID_PLACEHOLDER : '<' + (key || 'text') + '>';
			return typeof schema.maxLength === 'number' ? text.slice(0, schema.maxLength) : text;
		}
	}
}

/** JSON text read, or undefined @param {any} v */
function parsed(v) {
	if (typeof v !== 'string' || !/^\s*[[{]/.test(v)) return undefined;
	try {
		return JSON.parse(v);
	} catch {
		return undefined;
	}
}

/**
 * The caller's value kept where the schema takes it, repaired where the repair is plain (a list wrapped or unwrapped,
 * JSON text read, an enum's nearest value, a number clamped), else made from the schema.
 * @param {any} schema @param {any} have @param {string} key @param {number} depth
 * @param {((name: string) => string | null | undefined) | undefined} uuidOf a unique object name's uuid, when the caller can tell
 * @returns {any}
 */
function fitted(schema, have, key, depth, uuidOf) {
	if (have === undefined || !schema || typeof schema !== 'object' || depth > MAX_DEPTH) return madeValue(schema, key, depth);
	const alts = altsOf(schema);
	if (alts && alts.length) {
		const hit = alts.find((/** @type {any} */ s) => !schemaErrors(s, have).length && !nameForUuid(s, have, key));
		return fitted(hit ?? alts[0], have, key, depth, uuidOf);
	}
	const types = Array.isArray(schema.type) ? schema.type : schema.type !== undefined ? [schema.type] : [schema.properties ? 'object' : schema.items ? 'array' : 'any'];
	const wants = (/** @type {string} */ t) => types.includes(t);
	if (typeof have === 'string' && wants('string') && uuidKey(key) && !UUID_TEXT.test(have)) {
		let found = null;
		try {
			found = uuidOf?.(have) ?? null;
		} catch {
			found = null;
		}
		return typeof found === 'string' && UUID_TEXT.test(found) ? found : UUID_PLACEHOLDER;
	}
	if (wants('array') && !wants(typeOf(have))) {
		const read = parsed(have);
		if (Array.isArray(read)) return fitted(schema, read, key, depth, uuidOf);
		// "1, 2, 3" where a list of numbers belongs
		const itemType = schema.items && typeof schema.items === 'object' ? schema.items.type : undefined;
		if (typeof have === 'string' && (itemType === 'number' || itemType === 'integer') && /^\s*-?\d+(\.\d+)?(\s*[,\s]\s*-?\d+(\.\d+)?)+\s*$/.test(have))
			return fitted(schema, have.trim().split(/\s*[,\s]\s*/).map(Number), key, depth, uuidOf);
		return fitted(schema, [read !== undefined ? read : have], key, depth, uuidOf);
	}
	if (wants('object') && !wants(typeOf(have))) {
		const read = parsed(have);
		if (typeOf(read) === 'object') return fitted(schema, read, key, depth, uuidOf);
		if (Array.isArray(have) && have.length === 1 && typeOf(have[0]) === 'object') return fitted(schema, have[0], key, depth, uuidOf);
		return madeValue(schema, key, depth);
	}
	if (Array.isArray(have) && wants('array')) {
		const items = schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items) ? schema.items : null;
		const min = typeof schema.minItems === 'number' ? schema.minItems : 0;
		const plain = have.every((v) => v === null || typeof v !== 'object');
		const max = Math.min(typeof schema.maxItems === 'number' ? schema.maxItems : Infinity, Math.max(min, plain ? EXAMPLE_SCALARS : EXAMPLE_ITEMS));
		const out = have.slice(0, max).map((v) => (items ? fitted(items, v, key.replace(/s$/, ''), depth + 1, uuidOf) : v));
		while (out.length < min) out.push(madeValue(items, key.replace(/s$/, ''), depth + 1));
		return out;
	}
	if (typeOf(have) === 'object' && wants('object')) {
		const props = schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
		const extra = schema.additionalProperties && typeof schema.additionalProperties === 'object' ? schema.additionalProperties : null;
		const known = Object.keys(props);
		/** @type {Record<string, any>} */ const out = {};
		for (const k of Object.keys(have)) {
			if (Object.prototype.hasOwnProperty.call(props, k)) out[k] = fitted(props[k], have[k], k, depth + 1, uuidOf);
			else if (extra) out[k] = fitted(extra, have[k], k, depth + 1, uuidOf);
			else if (!known.length) out[k] = have[k];
			else {
				// an unknown field: its value moves to the real field it was meant for, when one reads the same
				const meant = known.find((p) => !(p in have) && !(p in out) && sameField(p, k));
				if (meant) out[meant] = fitted(props[meant], have[k], meant, depth + 1, uuidOf);
			}
		}
		for (const k of Array.isArray(schema.required) ? schema.required : []) if (!(k in out)) out[k] = madeValue(props[k], k, depth + 1);
		return out;
	}
	if (typeof have === 'string' && !wants('string')) {
		if ((wants('number') || wants('integer')) && Number.isFinite(Number(have)) && have.trim() !== '') return fitted(schema, Number(have), key, depth, uuidOf);
		if (wants('boolean') && /^(true|false)$/i.test(have.trim())) return have.trim().toLowerCase() === 'true';
		return madeValue(schema, key, depth);
	}
	if (typeof have === 'number' && wants('string') && !wants('number') && !Array.isArray(schema.enum)) return String(have);
	if (Array.isArray(schema.enum) && !schema.enum.includes(have)) {
		const text = String(have).toLowerCase();
		const near = schema.enum.find((/** @type {any} */ e) => String(e).toLowerCase() === text) ?? schema.enum.find((/** @type {any} */ e) => text && (String(e).toLowerCase().startsWith(text) || text.startsWith(String(e).toLowerCase())));
		return near !== undefined ? near : madeValue(schema, key, depth);
	}
	if (typeof have === 'number' && Number.isFinite(have)) {
		let n = wants('integer') && !wants('number') ? Math.round(have) : have;
		if (typeof schema.minimum === 'number' && n < schema.minimum) n = schema.minimum;
		if (typeof schema.maximum === 'number' && n > schema.maximum) n = schema.maximum;
		return schemaErrors(schema, n).length ? madeValue(schema, key, depth) : n;
	}
	if (typeof have === 'string') {
		const cap = Math.min(typeof schema.maxLength === 'number' ? schema.maxLength : Infinity, EXAMPLE_TEXT);
		const text = have.length > cap ? have.slice(0, Math.max(0, cap - 3)) + '...'.slice(0, cap) : have;
		return schemaErrors(schema, text).length ? madeValue(schema, key, depth) : text;
	}
	return schemaErrors(schema, have).length ? madeValue(schema, key, depth) : have;
}

/** is `have` a name (not a uuid) in a field that holds a uuid? @param {any} schema @param {any} have @param {string} key */
function nameForUuid(schema, have, key) {
	if (!uuidKey(key)) return false;
	if (typeof have === 'string') return !UUID_TEXT.test(have) && (!schema || schema.type === undefined || schema.type === 'string' || (Array.isArray(schema.type) && schema.type.includes('string')));
	return Array.isArray(have) && have.some((v) => typeof v === 'string' && !UUID_TEXT.test(v));
}

/**
 * What is wrong with the SHAPE of a call's arguments, beyond what `schemaErrors` refuses: the schema's own problems, plus
 * (never a refusal, only named) a top-level field the tool does not have and a name where a uuid belongs.
 * @param {any} schema @param {any} args @returns {string[]}
 */
export function shapeErrors(schema, args) {
	const s = schema && typeof schema === 'object' ? schema : { type: 'object' };
	const problems = schemaErrors(s, args);
	if (typeOf(args) !== 'object') return problems;
	const props = s.properties && typeof s.properties === 'object' ? s.properties : {};
	const known = Object.keys(props);
	for (const k of Object.keys(args)) {
		if (problems.length >= MAX_ERRORS) break;
		if (!Object.prototype.hasOwnProperty.call(props, k)) {
			if (known.length && s.additionalProperties === undefined) problems.push('args: unknown field "' + k + '"');
		} else if (nameForUuid(props[k], args[k], k) && !problems.some((p) => p.startsWith('args.' + k + ':') || p.startsWith('args.' + k + '[')))
			problems.push('args.' + k + ': expected a uuid from list_scene, got a name');
	}
	return problems;
}

/**
 * The help a wrongly shaped call is answered with: `expected` = the shape of each offending top-level field, `example` =
 * one call that passes the tool's schema, the caller's own values kept where they fit. Null = the shape is fine.
 * @param {string} tool @param {any} schema the tool's `parameters` @param {any} args
 * @param {{problems?: string[], uuidOf?: (name: string) => string | null | undefined}} [opts] `problems` already found for this call
 * @returns {{problems: string[], expected: Record<string, string>, example: {tool: string, args: any}} | null}
 */
export function wrongInputHelp(tool, schema, args, opts = {}) {
	const s = schema && typeof schema === 'object' ? schema : { type: 'object' };
	if (shapeProblem(args)) return null; // a payload past the caps is not walked again
	const problems = [...new Set([...(opts.problems ?? []), ...shapeErrors(s, args)])];
	if (!problems.length) return null;
	const props = s.properties && typeof s.properties === 'object' ? s.properties : {};
	/** @type {Record<string, string>} */ const expected = {};
	for (const p of problems) {
		const field = /^args\.([^.[:\s]+)/.exec(p)?.[1] ?? /^args: missing required "([^"]+)"/.exec(p)?.[1];
		if (field && Object.prototype.hasOwnProperty.call(props, field)) expected[field] = shapeOf(props[field], field, 1);
		else if (/^args: unknown field/.test(p)) expected['(fields)'] = Object.keys(props).slice(0, 2 * SHAPE_KEYS).join(', ') + (Object.keys(props).length > 2 * SHAPE_KEYS ? ', ...' : '');
		else if (!field) expected.args = shapeOf(s, '', 0);
	}
	const example = { tool: String(tool), args: fitted(s, typeOf(args) === 'object' ? args : (parsed(args) ?? (Array.isArray(args) && args.length === 1 ? args[0] : {})), '', 0, opts.uuidOf) };
	return { problems, expected, example };
}

/** the same help as one line of text, for an answer that is only a message @param {ReturnType<typeof wrongInputHelp>} help */
export function wrongInputText(help) {
	if (!help) return '';
	const shapes = Object.entries(help.expected).map(([k, v]) => k + ': ' + v);
	return (shapes.length ? ' Expected ' + shapes.join('; ') + '.' : '') + ' Example call: ' + help.example.tool + ' ' + JSON.stringify(help.example.args) + '.';
}
