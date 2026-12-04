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
		if (read === undefined || (types.has('string') && schemaErrors(schema, read).length)) return value;
		coerced.push((path || 'args') + ': ' + JSON.stringify(value) + ' -> ' + JSON.stringify(read));
		return read;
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
	const problems = schemaErrors(s, value);
	return problems.length ? { ok: false, problems } : { ok: true, args: value, coerced };
}
