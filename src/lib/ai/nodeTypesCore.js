// 86 T1 (= 85 R9) — `describe_node_types`: what a flow node type takes and gives, so an agent wires
// `toHandle` / `fromHandle` right the FIRST time instead of learning the names from D24's edge errors.
// Imports NOTHING (the unit layer's entry rule): flowTools.js hands in the real catalog, docs and socket
// tables, so the answer is generated from the one source the editor draws from and cannot drift.
//
// Results stay SMALL (a voice conversation reads them): no arguments = the type names by group; a
// group = its types with their one-line docs; named types = the full card, at most MAX_TYPES per call.

import { RECIPE_RULE, wantsRecipe } from './recipes.js';

/** Most types described in full per call (a card is ~300-600 characters). */
export const MAX_TYPES = 12;

/**
 * @typedef {{
 *   vocabulary: {group: string, types: string[]}[],
 *   spec: (type: string) => any,
 *   doc: (type: string) => string, note?: (type: string) => string,
 *   inputs: (type: string) => {name: string, type: string}[],
 *   output: (type: string) => string,
 *   namedOutputs: (type: string) => {name: string, type: string}[],
 *   match: (raw: any) => string | null,
 *   behaviourGap?: string,
 *   search?: (entries: any[], query: string) => any[],
 *   library?: () => any[],
 *   libraryForm?: (type: string) => string | null,
 *   formerTypes?: readonly string[]
 * }} NodeTypeSource
 */

/** a param's value type, from its editor kind or its default @param {any} p @param {any} def */
function paramType(p, def) {
	const kind = p?.kind;
	if (kind === 'range' || kind === 'number') return 'number';
	if (kind === 'toggle') return 'boolean';
	if (kind === 'select') return 'choice';
	if (kind === 'color' || kind === 'vector3') return kind;
	if (kind === 'text' || kind === 'code') return 'text';
	if (Array.isArray(def)) return 'array';
	if (typeof def === 'string' && /^#[0-9a-f]{3,8}$/i.test(def)) return 'color';
	if (def === null || def === undefined) return 'any';
	return typeof def === 'object' ? 'object' : typeof def;
}

/** a setting described without a control: `dataDocs[key]` as an object in a control's own words (kind, options, hardMin...) @param {any} spec @param {string} key @returns {any} */
const dataRow = (spec, key) => {
	const row = Object.hasOwn(spec?.dataDocs ?? {}, key) ? spec.dataDocs[key] : null;
	return row && typeof row === 'object' && !Array.isArray(row) ? row : null;
};

/** a param's options, ends, label and doc onto its answer row. min / max are the slider's ends; hardMin / hardMax are
 * what is allowed (a value outside is refused) @param {any} row @param {any} p */
function describeInto(row, p) {
	if (Array.isArray(p.options)) row.options = p.options;
	for (const k of ['min', 'max', 'hardMin', 'hardMax']) if (Number.isFinite(p[k])) row[k] = p[k];
	if (typeof p.label === 'string' && p.label !== row.key) row.label = p.label;
	if (typeof p.doc === 'string') row.doc = p.doc; // 85 N1: units (degrees / metres) an agent cannot guess
}

/**
 * The data params of a spec: every editor param (with its kind, range, options) plus every default
 * the editor does not draw (e.g. Path patrol's `points`). A param's default is its `defaults` value
 * (2.0: the `legacy` key is gone; a node from before a key gets it written by its upgrade step).
 * @param {any} spec @returns {any[]}
 */
export function paramsOf(spec) {
	const defaults = spec?.defaults && typeof spec.defaults === 'object' ? spec.defaults : {};
	/** @type {Map<string, any>} */
	const out = new Map();
	for (const p of Array.isArray(spec?.params) ? spec.params : []) {
		if (!p || typeof p.key !== 'string' || out.has(p.key)) continue;
		const def = p.key in defaults ? defaults[p.key] : undefined;
		/** @type {any} */
		const row = { key: p.key, type: paramType(p, def) };
		if (def !== undefined) row.default = def;
		describeInto(row, p);
		out.set(p.key, row);
	}
	for (const [key, value] of Object.entries(defaults)) {
		if (out.has(key) || key === 'label') continue;
		/** @type {any} */
		const row = { key, type: paramType(dataRow(spec, key), value), default: value };
		// 110-arrange (row 13d): what an undrawn field holds (Toggle Animation's poses was only "array, default []")
		const doc = spec?.dataDocs?.[key];
		if (typeof doc === 'string') row.doc = doc;
		else if (dataRow(spec, key)) describeInto(row, doc);
		out.set(key, row);
	}
	// a setting only `dataDocs` describes (no control, no default in the spec)
	for (const key of Object.keys(spec?.dataDocs ?? {})) {
		const p = dataRow(spec, key);
		if (!p || out.has(key) || key === 'label') continue;
		/** @type {any} */
		const row = { key, type: paramType(p, p.default) };
		if (p.default !== undefined) row.default = p.default;
		describeInto(row, p);
		out.set(key, row);
	}
	return [...out.values()];
}

/**
 * 2.0-n3b (N3a star-once): may an agent set `key` on a node of this spec, and to what? Every editor param
 * and every default is settable (create_flow_nodes used to take DEFAULT keys only, so `latch {perRound: true}`
 * arrived as false and On Enter's `who` was dropped). A choice outside its options and a toggle that is not a
 * boolean are refused with the valid values, so the node never holds a value it ignores. So is a number that is
 * none or outside hardMin / hardMax, and a colour that is none. min / max are only the slider's ends: a value beyond
 * them is taken. A built-in's number with no declared kind (Set Variable's value) may hold other things: not checked.
 * `null` = not a param of this type (the caller names it, `unknownSetting`).
 * @param {any} spec @param {string} key @param {any} value @param {Record<string, number>} [colourNames] CSS colour names (three's table)
 * @returns {null | {ok: true, value: any} | {ok: false, error: string}}
 */
export function paramValue(spec, key, value, colourNames = {}) {
	const row = paramsOf(spec).find((p) => p.key === key);
	if (!row) return null;
	// its own default is always fine (an empty colour, a number that starts unset)
	if (value === row.default || (value === null && row.default === undefined && row.type !== 'choice' && row.type !== 'boolean')) return { ok: true, value };
	if (row.type === 'choice' && Array.isArray(row.options) && !row.options.includes(value)) {
		// a module's options are its author's text: a long list or a long name does not fill the answer
		const options = spec?.moduleId ? row.options.slice(0, 40) : row.options;
		return { ok: false, error: key + ' must be one of ' + options.map((/** @type {any} */ o) => (spec?.moduleId ? String(JSON.stringify(o)).slice(0, 80) : JSON.stringify(o))).join(', ') };
	}
	if (row.type === 'boolean' && typeof value !== 'boolean') {
		if (value === 'true' || value === 'false') return { ok: true, value: value === 'true' };
		return { ok: false, error: key + ' is true or false' };
	}
	if (row.type === 'number') return numberValue(spec, row, value);
	if (row.type === 'color') return colourValue(spec, row, value, colourNames);
	return { ok: true, value };
}

/** what was sent, short @param {any} value */
const given = (value) => ', given ' + String(JSON.stringify(value)).slice(0, 40);

/** @param {any} spec @param {any} row @param {any} value @returns {{ok: true, value: any} | {ok: false, error: string}} */
function numberValue(spec, row, value) {
	const declared = !!spec?.moduleId || !!dataRow(spec, row.key) || (Array.isArray(spec?.params) && spec.params.some((/** @type {any} */ p) => p?.key === row.key));
	if (!declared) return { ok: true, value };
	const n = typeof value === 'string' && value.trim() ? Number(value) : value;
	if (typeof n !== 'number' || !Number.isFinite(n)) return { ok: false, error: row.key + ' must be a number' + given(value) };
	const { hardMin, hardMax } = row;
	if ((hardMin !== undefined && n < hardMin) || (hardMax !== undefined && n > hardMax)) {
		const range = hardMin === undefined ? 'at most ' + hardMax : hardMax === undefined ? 'at least ' + hardMin : 'from ' + hardMin + ' to ' + hardMax;
		return { ok: false, error: row.key + ' must be ' + range + given(value) };
	}
	return { ok: true, value: n };
}

/** A module's colour is stored as #rrggbb (#rgb and a CSS name are turned into it); a built-in's stays as written, in any
 * form three.js reads. @param {any} spec @param {any} row @param {any} value @param {Record<string, number>} names
 * @returns {{ok: true, value: any} | {ok: false, error: string}} */
function colourValue(spec, row, value, names) {
	const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
	const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
	const hex = /^#[0-9a-f]{6}$/.test(text)
		? text
		: short
			? '#' + short.slice(1).map((c) => c + c).join('')
			: Object.hasOwn(names, text)
				? '#' + names[text].toString(16).padStart(6, '0')
				: '';
	if (!spec?.moduleId && (hex || /^(rgb|hsl)a?\([^()]+\)$/.test(text))) return { ok: true, value };
	if (hex) return { ok: true, value: hex };
	return { ok: false, error: row.key + ' must be a colour like "#3aa0ff"' + given(value) };
}

/** edit distance of two short keys @param {string} a @param {string} b */
function editDistance(a, b) {
	/** @type {number[]} */
	let before = [];
	let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		const cur = [i];
		for (let j = 1; j <= b.length; j++) {
			cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
			// two letters swapped are one slip
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], before[j - 2] + 1);
		}
		before = prev;
		prev = cur;
	}
	return prev[b.length];
}

/**
 * What an answer says about a key this type has no setting for: it was not written, with the nearest real name.
 * @param {any} spec @param {string} type @param {string} key @param {readonly string[]} [inputs] its wire inputs
 */
export function unknownSetting(spec, type, key, inputs = []) {
	const name = type + ' has no setting ' + JSON.stringify(key.slice(0, 40));
	if (inputs.includes(key)) return name + ': it is an input, wire a node into it';
	/** @param {any} s */
	const flat = (s) => String(s ?? '').slice(0, 40).toLowerCase().replace(/[\s_-]+/g, '');
	const want = flat(key);
	const rows = paramsOf(spec);
	const same = rows.find((r) => flat(r.key) === want || flat(r.label) === want);
	const near = same ?? rows.map((r) => ({ key: r.key, d: editDistance(want, flat(r.key)) })).filter((r) => r.d <= (want.length < 5 ? 1 : 2)).sort((a, b) => a.d - b.d)[0];
	return name + (near ? ', did you mean ' + JSON.stringify(near.key.slice(0, 40)) + '?' : '');
}

/** Most reasons one validate() answer passes on, and the most characters of each. */
export const MAX_REASONS = 8;
export const REASON_MAX = 200;

/**
 * A module row's own check, `def.validate(patch, data)`: the reasons it refuses these values for, [] = fine. It is
 * module code: it gets copies, and a throw or an answer that is no list counts as "no reasons" (core's own checks
 * have already passed), with one console line. There is no time limit: it runs in the page like the row's `eval`.
 * The reasons are the module author's text: `line` makes each one short line, the caller marks them.
 * @param {any} spec @param {any} patch the values asked for @param {any} data the node's settings now (a new node: its defaults)
 * @param {(text: any, max: number) => string} line @returns {string[]}
 */
export function moduleReasons(spec, patch, data, line) {
	if (spec?.validate === undefined) return [];
	try {
		const said = spec.validate(JSON.parse(JSON.stringify(patch)), JSON.parse(JSON.stringify(data)));
		if (said === undefined || said === null) return [];
		if (!Array.isArray(said)) {
			if (typeof said.then === 'function') Promise.resolve(said).catch(() => {});
			throw new Error('the answer is not a list of reasons');
		}
		/** @type {string[]} */
		const out = [];
		// a huge list is not walked to its end, nor a huge text cleaned whole
		for (const s of said.slice(0, 100)) {
			const text = typeof s === 'string' ? line(s.slice(0, REASON_MAX * 4), REASON_MAX) : '';
			if (text && out.push(text) >= MAX_REASONS) break;
		}
		return out;
	} catch (e) {
		console.warn('[module ' + spec.moduleId + '] validate skipped:', e);
		return [];
	}
}

/** the full card for one known type @param {string} type @param {string} group @param {NodeTypeSource} src */
export function describeType(type, group, src) {
	const spec = src.spec(type) ?? {};
	/** @type {any} */
	const card = { type, label: spec.label ?? type, group, doc: src.doc(type) || undefined };
	const inputs = src.inputs(type);
	if (inputs.length) card.inputs = inputs;
	card.output = src.output(type);
	const named = src.namedOutputs(type);
	if (named.length) card.namedOutputs = named;
	const params = paramsOf(spec);
	if (params.length) card.params = params;
	// both: the caller may have added a sentence of its own to the spec (flowTools.js withDirectTarget)
	const note = [src.note?.(type), spec.note].filter((n) => typeof n === 'string' && n).join(' ');
	if (note) card.note = note;
	// 2.0 N2: how this type reads in the graph's code (list_scene {flow} → code)
	card.code = codeShape(type, params, inputs, card.output);
	return card;
}

/**
 * 2.0 N2: one type's statement shape in the code view — `type({ params? }, { input: type }) -> output`.
 * @param {string} type @param {any[]} params @param {{name: string, type: string}[]} inputs @param {string} output
 */
export function codeShape(type, params, inputs, output) {
	const callee = /^[A-Za-z_$][\w$]*$/.test(type) ? type : "use('" + type + "')";
	const p = params.length ? '{ ' + params.map((x) => x.key + '?').join(', ') + ' }' : '{}';
	const w = inputs.length ? ', { ' + inputs.map((i) => i.name + ': ' + i.type).join(', ') + ' }' : '';
	return callee + '(' + p + w + ') -> ' + output;
}

/** Most results one search answers with (a voice conversation reads them). */
export const MAX_SEARCH = 8;

/** LIB-05: what every answer that names a library node says about it */
export const LIBRARY_RULE =
	'Library first: a node that works a value out of other values (math, compare, pick, map a range, a random number) is in the library; search for it and place it by its type. Write your own node({...}) only when no result fits.';

/** LIB-05: the library type that stands for a built-in type (`math` -> `std/math`), when this app ships it
 * @param {NodeTypeSource} src @param {any[]} library @returns {(type: string) => string | null} */
function libraryFormOf(src, library) {
	const shipped = new Set(library.map((m) => m.type));
	return (type) => {
		const form = src.libraryForm?.(type) ?? null;
		return form && shipped.has(form) ? form : null;
	};
}

/** @param {string} query @param {NodeTypeSource} src */
function searchAnswer(query, src) {
	const library = src.library?.() ?? [];
	const formOf = libraryFormOf(src, library);
	/** @type {any[]} */
	const entries = [];
	// LIB-05: the library goes in first, so on an equal score and name the library node leads
	for (const m of library) entries.push({ type: m.type, label: m.label, group: m.group, doc: m.doc ?? '', sockets: [...(m.inputs ?? []), ...(m.outputs ?? [])].flatMap((s) => [s.name, s.reads]), card: m });
	const cards = new Map(library.map((m) => [m.type, m]));
	for (const g of src.vocabulary)
		for (const t of g.types)
			entries.push({ type: t, label: src.spec(t)?.label ?? t, group: g.group, doc: src.doc(t) || '', sockets: [...src.inputs(t), ...src.namedOutputs(t)].map((s) => s.name), form: formOf(t) });
	// NODE-08: the old types the library stands for are not in the vocabulary, but their words still find the library node
	const listed = new Set(src.vocabulary.flatMap((g) => g.types));
	for (const t of src.formerTypes ?? [])
		if (!listed.has(t) && formOf(t)) entries.push({ type: t, label: src.spec(t)?.label ?? t, group: '', doc: src.doc(t) || '', sockets: [], form: formOf(t) });
	// a built-in type that has a library form answers AS its library node (once): the library node is the one to place
	/** @type {any[]} */
	const found = [];
	const seen = new Set();
	for (const e of src.search ? src.search(entries, query) : []) {
		const card = e.form ? cards.get(e.form) : (e.card ?? { type: e.type, label: e.label, group: e.group, doc: e.doc || undefined });
		if (seen.has(card.type)) continue;
		seen.add(card.type);
		found.push(card);
	}
	/** @type {any} */
	const out = { search: query, results: found.slice(0, MAX_SEARCH) };
	if (found.length > MAX_SEARCH) out.note = `the best ${MAX_SEARCH} of ${found.length}; narrow the search for the rest`;
	if (!found.length) out.note = 'nothing matches. Try another word, or write the node yourself: a script node whose code is one node({...}) module';
	else out.next = 'a result with `library` is a library node: a create_flow_nodes line places it (m = <its type> {params: {…}, values: {<input>: …}}; wire by socket name). For a built-in pass types:[…] for the full card. Write your own node({...}) only when no result fits';
	return out;
}

/**
 * The tool. `{}` = names by group; `{group}` = that group's types with docs; `{types:[…]}` = full cards.
 * Unknown names come back in `unknown` (with the near-miss the executor would take), never an error
 * for the whole call.
 * @param {any} args @param {NodeTypeSource} src
 */
export function describeNodeTypes(args, src) {
	// AGEN-31: the recipes moved to what_can_you_do {recipe}; a call that still asks here is told where they are
	if (wantsRecipe(args)) return { error: 'recipes are in what_can_you_do now: what_can_you_do {recipe: ' + JSON.stringify(typeof args.recipe === 'string' ? args.recipe.slice(0, 40) : '') + '}' };
	const groupOf = new Map();
	for (const g of src.vocabulary) for (const t of g.types) groupOf.set(t, g.group);
	// LIB-03: one search over the built-in types and the standard library (name, doc, family, sockets)
	if (typeof args?.search === 'string' && args.search.trim()) return searchAnswer(args.search.trim().slice(0, 80), src);
	const library = src.library?.() ?? [];
	const formOf = libraryFormOf(src, library);
	const raw = Array.isArray(args?.types) ? args.types : typeof args?.types === 'string' ? [args.types] : [];
	if (raw.length) {
		/** @type {any[]} */
		const cards = [];
		/** @type {string[]} */
		const unknown = [];
		/** @type {Record<string, string>} */
		const resolved = {};
		for (const r of raw.slice(0, MAX_TYPES)) {
			const hit = src.match(r);
			// NODE-08: an old name the library holds (`math`) answers as its library node, the one a create places
			const form = hit ? formOf(hit) : null;
			const lib = library.find((m) => m.type === r || m.library === r || m.type === form);
			if (lib) {
				if (form && lib.type !== r) resolved[String(r).slice(0, 64)] = lib.type;
				if (!cards.some((c) => c.type === lib.type)) cards.push(lib);
				continue;
			}
			if (!hit || !groupOf.has(hit)) {
				unknown.push(String(r).slice(0, 64));
				continue;
			}
			if (hit !== r) resolved[String(r).slice(0, 64)] = hit;
			if (!cards.some((c) => c.type === hit)) cards.push(describeType(hit, groupOf.get(hit), src));
		}
		/** @type {any} */
		const out = { types: cards };
		if (Object.keys(resolved).length) out.resolved = resolved;
		if (unknown.length) out.unknown = unknown;
		if (cards.some((c) => c.library)) out.library = 'a card with library is a library node: its type is what a create_flow_nodes line names (m = std/math {params: {…}, values: {<input>: …}})';
		if (raw.length > MAX_TYPES) out.note = `only the first ${MAX_TYPES} types are described per call; ask again for the rest`;
		if (cards.some((c) => c.params?.some((/** @type {any} */ p) => p.hardMin !== undefined || p.hardMax !== undefined))) out.limits = 'hardMin / hardMax: a value outside is refused; min / max are only the ends of the slider';
		out.code = 'code: how each type reads in list_scene {flow} → code — `const x = type({ params that differ from the defaults }, { input: source, input2: other.namedOutput })`; an unnamed input reads `in`; `// #id` = the node id.';
		out.wiring = 'wires: a -> b.<input name> (or a param key, which the wire then drives); a.<output name> only for namedOutputs (a alone is the plain output). Types must match, or number→boolean/vector3, boolean→number, event→number/boolean, vector3↔object.';
		return out;
	}
	const wanted = typeof args?.group === 'string' ? args.group.trim().toLowerCase() : '';
	if (wanted) {
		const g = src.vocabulary.find((x) => x.group.toLowerCase() === wanted);
		// NODE-08: a group lists its built-in types and the library nodes of that family
		const mine = library.filter((m) => String(m.group ?? '').toLowerCase() === wanted);
		if (!g && !mine.length) return { error: 'no node group "' + args.group + '". Groups: ' + src.vocabulary.map((x) => x.group).join(', ') };
		return {
			group: g?.group ?? mine[0].group,
			types: [...(g?.types ?? []).map((t) => ({ type: t, doc: src.doc(t) || undefined })), ...mine.map((m) => ({ type: m.type, library: m.library, doc: m.doc || undefined }))],
			next: 'pass types:[…] for inputs, outputs and params'
		};
	}
	return {
		groups: Object.fromEntries(src.vocabulary.map((g) => [g.group, g.types])),
		rule: RECIPE_RULE,
		// LIB-05: the standard library beside the built-in types, and the rule that goes with it
		...(library.length ? { library: library.map((m) => m.type), library_rule: LIBRARY_RULE } : {}),
		next: 'pass search:"<words>" to find a node (library nodes lead), group:"<name>" for one-line docs, types:[…] (up to ' + MAX_TYPES + ') for inputs, outputs and params. Worked builds: what_can_you_do {recipe: ""}'
	};
}
