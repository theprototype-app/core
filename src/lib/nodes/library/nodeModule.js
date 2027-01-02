// LIB-01 (a): the node({...}) module, the ONE stored shape of a code node and of a library node.
//
//   export default node({
//     lib: 'std/math', version: '1.0.0',                       // library modules only
//     name: 'Math', doc: 'Adds, multiplies, ...',
//     inputs:  { speed: { id: 'a', type: 'number', value: 0 } }, // KEY = the name the code reads, id = the wire handle
//     outputs: { out: { id: 'out', type: 'number' } },
//     params:  { op: 'add' },
//     eval(inputs, params, { time, api, dist, lerp, clamp }) { ... return { out } }   // a value node
//     run(inputs, params, { object, base, data, time, api }) { ... }                 // an effect node
//   });
//
// Read STATICALLY with a real parser: literals only, nothing runs here. A rename changes a socket's
// key and keeps its id, so every wire stays.
import { parse } from 'acorn';

/** @type {any} */
const OPTS = { ecmaVersion: 'latest', locations: false };
const IDENT = /^[A-Za-z_$][\w$]*$/;
const KEY = /^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/;
const VERSION = /^\d+\.\d+\.\d+$/;

/** @param {any} n @param {(n: any, parent: any, key: string) => any} fn @param {any} [parent] @param {string} [key] */
function walk(n, fn, parent = null, key = '') {
	if (!n || typeof n.type !== 'string') return;
	if (fn(n, parent, key) === false) return;
	for (const k of Object.keys(n)) {
		const v = n[k];
		if (Array.isArray(v)) for (const c of v) walk(c, fn, n, k);
		else if (v && typeof v.type === 'string') walk(v, fn, n, k);
	}
}
/** @param {any} n */
const isFn = (n) => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';
/** @param {any} p */
const keyOf = (p) => (p.computed ? null : p.key?.type === 'Identifier' ? p.key.name : p.key?.type === 'Literal' ? String(p.key.value) : null);

/** marks "not a literal" (undefined is a legal literal value) */
export const NOT = Symbol('not-literal');

/** A JSON-like literal out of an AST node, or NOT when it is anything else. @param {any} n @returns {any} */
export function literalOf(n) {
	if (!n) return NOT;
	if (n.type === 'Literal') return n.regex || typeof n.value === 'bigint' ? NOT : n.value;
	if (n.type === 'TemplateLiteral' && n.expressions.length === 0) return n.quasis[0].value.cooked;
	if (n.type === 'UnaryExpression' && (n.operator === '-' || n.operator === '+')) {
		const v = literalOf(n.argument);
		return typeof v === 'number' ? (n.operator === '-' ? -v : v) : NOT;
	}
	if (n.type === 'Identifier' && n.name === 'undefined') return undefined;
	if (n.type === 'Identifier' && n.name === 'NaN') return NaN;
	if (n.type === 'Identifier' && n.name === 'Infinity') return Infinity;
	if (n.type === 'ArrayExpression') {
		const out = [];
		for (const e of n.elements) {
			if (!e || e.type === 'SpreadElement') return NOT;
			const v = literalOf(e);
			if (v === NOT) return NOT;
			out.push(v);
		}
		return out;
	}
	if (n.type === 'ObjectExpression') {
		/** @type {Record<string, any>} */
		const out = {};
		for (const p of n.properties) {
			if (p.type !== 'Property' || p.kind !== 'init' || p.method) return NOT;
			const k = keyOf(p);
			if (k === null || k === '__proto__') return NOT;
			const v = literalOf(p.value);
			if (v === NOT) return NOT;
			out[k] = v;
		}
		return out;
	}
	return NOT;
}

/** @param {any} v @returns {string} */
export function printLiteral(v) {
	if (v === undefined) return 'undefined';
	if (typeof v === 'number') return Number.isNaN(v) ? 'NaN' : v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : Object.is(v, -0) ? '-0' : String(v);
	if (v === null || typeof v !== 'object') return JSON.stringify(v);
	if (Array.isArray(v)) return '[' + v.map((x) => printLiteral(x)).join(', ') + ']';
	const keys = Object.keys(v);
	if (!keys.length) return '{}';
	return '{ ' + keys.map((k) => (IDENT.test(k) ? k : JSON.stringify(k)) + ': ' + printLiteral(v[k])).join(', ') + ' }';
}

/** The canonical stored text: LF, no BOM, one trailing newline. A module's hash is over THIS. @param {string} code */
export const canonical = (code) => String(code).replace(/^﻿/, '').replace(/\r\n?/g, '\n').replace(/\n*$/, '\n');

export { looksLikeNodeModule } from '../../scriptIO.js';

/**
 * @typedef {{ name: string, id: string, type: string, value?: any }} ModuleSocket
 * @typedef {{ ok: true, kind: 'value' | 'effect', lib?: string, version?: string, name?: string, doc?: string, family?: string,
 *   upgrade?: Record<string, { rename?: Record<string, string>, drop?: string[], set?: Record<string, any> }>,
 *   inputs: ModuleSocket[], outputs: ModuleSocket[], params: Record<string, any>, controls?: any[], problems: string[],
 *   args: string[], declStart: number, declEnd: number, fnStart: number, fnEnd: number }} ParsedModule
 */

/**
 * LIB-03: what is wrong with a module's `upgrade` ('' = fine). A step is data, not code:
 *   upgrade: { '1.0.0': { rename: { gain: 'factor' }, drop: ['old'], set: { mode: 'linear' } } }
 * all three about PARAMS (stored by name); a socket is stored by id and an id is for ever.
 * @param {any} v
 */
function upgradeProblem(v) {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return '`upgrade` must be an object of steps by version';
	for (const [from, step] of Object.entries(v)) {
		if (!VERSION.test(from)) return '`upgrade` keys must look like `1.0.0`';
		if (!step || typeof step !== 'object' || Array.isArray(step)) return `upgrade ${from}: a step is { rename, drop, set }`;
		for (const [k, x] of Object.entries(step)) {
			if (k === 'drop' ? !Array.isArray(x) || x.some((n) => typeof n !== 'string') : (k !== 'rename' && k !== 'set') || !x || typeof x !== 'object' || Array.isArray(x))
				return `upgrade ${from}: \`${k}\` is not a step field (rename: { old: 'new' }, drop: ['name'], set: { name: value })`;
			if (k === 'rename' && Object.values(x).some((n) => typeof n !== 'string' || !n)) return `upgrade ${from}: rename maps an old param name to a new one`;
		}
	}
	return '';
}

/**
 * Parse a node({...}) module statically (nothing runs). `ok: false` = not a module at all;
 * `problems` lists what makes a module unusable (a duplicate socket id, a non-literal key).
 * @param {string} code @returns {ParsedModule | { ok: false, error: string }}
 */
export function parseNodeModule(code) {
	/** @type {any} */
	let ast;
	try {
		ast = parse(String(code ?? ''), { ...OPTS, sourceType: 'module' });
	} catch (e) {
		return { ok: false, error: String(/** @type {any} */ (e)?.message ?? e) };
	}
	const call = ast.body.find((/** @type {any} */ s) => s.type === 'ExportDefaultDeclaration')?.declaration;
	if (!call || call.type !== 'CallExpression' || call.callee?.type !== 'Identifier' || call.callee.name !== 'node' || call.arguments.length !== 1 || call.arguments[0].type !== 'ObjectExpression')
		return { ok: false, error: 'expected `export default node({...})`' };
	if (ast.body.length !== 1) return { ok: false, error: 'only `export default node({...})` may be at the top level' };
	/** @type {any} */
	const out = { ok: true, inputs: [], outputs: [], params: {}, problems: [], args: [], declStart: call.start, declEnd: call.end };
	const seenKeys = new Set();
	for (const p of call.arguments[0].properties) {
		const k = p.type === 'Property' ? keyOf(p) : null;
		if (k === null) { out.problems.push('a spread or computed key is not allowed in node({...})'); continue; }
		if (seenKeys.has(k)) { out.problems.push(`\`${k}\` is given twice`); continue; }
		seenKeys.add(k);
		if (k === 'eval' || k === 'run') {
			if (out.kind) { out.problems.push('a node has `eval` or `run`, not both'); continue; }
			if (p.value.type !== 'FunctionExpression' || p.value.async || p.value.generator) { out.problems.push(`\`${k}\` must be a plain method: \`${k}(inputs, params, ctx) { ... }\``); continue; }
			out.kind = k === 'eval' ? 'value' : 'effect';
			out.fnStart = p.value.start;
			out.fnEnd = p.value.end;
			out.args = p.value.params.map((/** @type {any} */ a) => String(code).slice(a.start, a.end));
			continue;
		}
		const v = literalOf(p.value);
		if (v === NOT) { out.problems.push(`\`${k}\` must be a literal`); continue; }
		if (k === 'inputs' || k === 'outputs') {
			if (!v || typeof v !== 'object' || Array.isArray(v)) { out.problems.push(`\`${k}\` must be an object of sockets`); continue; }
			const seen = new Set();
			for (const [name, spec] of Object.entries(v)) {
				const s = typeof spec === 'string' ? { type: spec } : spec;
				if (!s || typeof s !== 'object' || Array.isArray(s)) { out.problems.push(`${k}: socket \`${name}\` must be a type or { id, type, value }`); continue; }
				const id = s.id ?? name;
				if (typeof id !== 'string' || !id) { out.problems.push(`${k}: socket \`${name}\` has a bad id`); continue; }
				if (seen.has(id)) out.problems.push(`${k}: socket id \`${id}\` is used twice`);
				seen.add(id);
				out[k].push({ name, id, type: typeof s.type === 'string' ? s.type : 'number', ...('value' in s ? { value: s.value } : {}) });
			}
		} else if (k === 'params') {
			if (!v || typeof v !== 'object' || Array.isArray(v)) out.problems.push('`params` must be an object');
			else out.params = v;
		} else if (k === 'controls') {
			// NODE-06: what the Node designer knows about each control (its range, its options); never read by the runtime
			if (Array.isArray(v)) out.controls = v;
		} else if (k === 'lib' || k === 'version' || k === 'name' || k === 'doc' || k === 'family') {
			if (typeof v !== 'string') out.problems.push(`\`${k}\` must be a string`);
			else out[k] = v;
		} else if (k === 'upgrade') {
			// LIB-03: literal steps, keyed by the version each one upgrades FROM (nothing runs)
			const bad = upgradeProblem(v);
			if (bad) out.problems.push(bad);
			else out.upgrade = v;
		}
		// any other literal key is kept out of the shape and ignored (room for later keys)
	}
	if (!out.kind && !out.problems.length) return { ok: false, error: 'a node needs `eval(...)` (a value) or `run(...)` (an effect)' };
	if (out.lib !== undefined && !KEY.test(out.lib)) out.problems.push('`lib` must look like `std/math`');
	if (out.version !== undefined && !VERSION.test(out.version)) out.problems.push('`version` must look like `1.0.0`');
	if ((out.lib === undefined) !== (out.version === undefined)) out.problems.push('a library module needs both `lib` and `version`');
	return out;
}

/** @param {ModuleSocket[]} list */
function socketMap(list) {
	if (!list.length) return '{}';
	return '{\n' + list.map((s) => {
		/** @type {Record<string, any>} */
		const o = { id: s.id ?? s.name, type: s.type };
		if ('value' in s) o.value = s.value;
		return '\t\t' + (IDENT.test(s.name) ? s.name : JSON.stringify(s.name)) + ': ' + printLiteral(o);
	}).join(',\n') + '\n\t}';
}

/**
 * Print a node({...}) module. `fn` = { key: 'eval' | 'run', args, body }.
 * @param {{ lib?: string, version?: string, name?: string, doc?: string, inputs?: any[], outputs?: any[],
 *   params?: Record<string, any>, fn: { key: 'eval' | 'run', args: string, body: string } }} m
 */
export function printNodeModule({ lib, version, name, doc, inputs = [], outputs = [], params, fn }) {
	const L = [];
	if (lib) L.push(`\tlib: ${JSON.stringify(lib)}`, `\tversion: ${JSON.stringify(version)}`);
	if (name) L.push(`\tname: ${JSON.stringify(name)}`);
	if (doc) L.push(`\tdoc: ${JSON.stringify(doc)}`);
	L.push(`\tinputs: ${socketMap(inputs)}`, `\toutputs: ${socketMap(outputs)}`);
	if (params && Object.keys(params).length) L.push(`\tparams: ${printLiteral(params)}`);
	const body = fn.body.replace(/\s+$/, '').split('\n').map((l) => (l ? '\t\t' + l : l)).join('\n');
	L.push(`\t${fn.key}(${fn.args}) {\n${body}\n\t}`);
	return 'export default node({\n' + L.join(',\n') + '\n});\n';
}

/**
 * LIB-04: the same module as a library module `lib@version`: an existing `lib` / `version` gets the new value in
 * place, else both go in as the first keys. Everything else stays byte for byte (the code, the sockets, the params).
 * @param {string} code @param {string} lib @param {string} version
 * @returns {{ ok: true, code: string } | { ok: false, reason: string }}
 */
export function stampLibrary(code, lib, version) {
	if (!KEY.test(lib) || !VERSION.test(version)) return { ok: false, reason: 'a library id looks like `mine/door` and a version like `1.0.0`' };
	const text = canonical(code);
	const p = parseNodeModule(text);
	if (!p.ok) return { ok: false, reason: p.error };
	/** @type {any} */
	let ast;
	try {
		ast = parse(text, { ...OPTS, sourceType: 'module' });
	} catch (e) {
		return { ok: false, reason: String(/** @type {any} */ (e)?.message ?? e) };
	}
	const obj = ast.body[0].declaration.arguments[0];
	/** @type {{ start: number, end: number, text: string }[]} */
	const swaps = [];
	for (const prop of obj.properties) {
		const k = prop.type === 'Property' ? keyOf(prop) : null;
		if (k === 'lib') swaps.push({ start: prop.value.start, end: prop.value.end, text: JSON.stringify(lib) });
		if (k === 'version') swaps.push({ start: prop.value.start, end: prop.value.end, text: JSON.stringify(version) });
	}
	let out = text;
	if (swaps.length === 2) for (const s of swaps.sort((a, b) => b.start - a.start)) out = out.slice(0, s.start) + s.text + out.slice(s.end);
	else if (swaps.length === 0) out = text.slice(0, obj.start + 1) + `\n\tlib: ${JSON.stringify(lib)},\n\tversion: ${JSON.stringify(version)},` + text.slice(obj.start + 1).replace(/^[ \t]*\n/, '\n');
	else return { ok: false, reason: 'a library module needs both `lib` and `version`' };
	const again = parseNodeModule(out);
	if (!again.ok || again.problems.length || again.lib !== lib || again.version !== version) return { ok: false, reason: again.ok ? again.problems[0] ?? 'the stamp did not hold' : again.error };
	return { ok: true, code: canonical(out) };
}

/**
 * Rename an input: the KEY (the name the code reads) changes, the `id` (the wire handle) stays, and
 * every read of it in the function is rewritten by position. Refuses, never guesses: a computed
 * read (`inputs[k]`), `inputs` passed along, or a nested scope that declares the name again.
 * @param {string} code @param {string} from @param {string} to
 * @returns {{ ok: true, code: string } | { ok: false, reason: string }}
 */
export function renameInput(code, from, to) {
	if (!IDENT.test(to)) return { ok: false, reason: 'not-an-identifier' };
	const shape = parseNodeModule(code);
	if (!shape.ok) return { ok: false, reason: shape.error };
	if (shape.problems.length) return { ok: false, reason: shape.problems[0] };
	if (!shape.inputs.some((s) => s.name === from)) return { ok: false, reason: 'no-such-input' };
	if (shape.inputs.some((s) => s.name === to)) return { ok: false, reason: 'name-taken' };
	/** @type {any} */
	const ast = parse(code, { ...OPTS, sourceType: 'module' });
	/** @type {[number, number, string][]} */
	const edits = [];
	let reason = '';
	for (const p of ast.body[0].declaration.arguments[0].properties) {
		const k = keyOf(p);
		if (k === 'inputs') {
			const sp = p.value.properties.find((/** @type {any} */ q) => keyOf(q) === from);
			const spec = sp.value.type === 'ObjectExpression' ? sp.value : null;
			const hasId = spec?.properties.some((/** @type {any} */ q) => keyOf(q) === 'id');
			// an implicit id (= the name) is written down BEFORE the name changes, so the wire keeps its handle
			if (spec && !hasId) edits.push([spec.start + 1, spec.start + 1, ` id: ${JSON.stringify(from)},`]);
			else if (!spec) edits.push([sp.value.start, sp.value.end, `{ id: ${JSON.stringify(from)}, type: ${code.slice(sp.value.start, sp.value.end)} }`]);
			edits.push([sp.key.start, sp.key.end, to]);
		}
		if (k !== 'eval' && k !== 'run') continue;
		const arg = p.value.params[0];
		if (!arg) continue;
		if (arg.type !== 'Identifier') {
			if (arg.type !== 'ObjectPattern') { reason ||= 'inputs-argument-is-a-pattern'; continue; }
			// `eval({ speed }, params)` -> `eval({ pace: speed }, params)`
			for (const q of arg.properties) {
				if (q.type === 'RestElement' || q.computed) { reason ||= 'dynamic-input-access'; continue; }
				if (keyOf(q) !== from) continue;
				edits.push(q.shorthand ? [q.start, q.end, `${to}: ${code.slice(q.value.start, q.value.end)}`] : [q.key.start, q.key.end, to]);
			}
			continue;
		}
		const name = arg.name;
		walk(p.value.body, (n, parent, key) => {
			if (n.type === 'VariableDeclarator' || isFn(n)) {
				const ids = n.type === 'VariableDeclarator' ? [n.id] : n.params;
				for (const id of ids) walk(id, (x) => { if (x.type === 'Identifier' && x.name === name) reason ||= 'inputs-redeclared'; });
			}
			if (n.type !== 'Identifier' || n.name !== name) return;
			if (parent.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
			if (parent.type === 'Property' && key === 'key' && !parent.computed && !parent.shorthand) return;
			if (parent.type === 'MemberExpression' && key === 'object') {
				if (!parent.computed) { if (parent.property.name === from) edits.push([parent.property.start, parent.property.end, to]); }
				else {
					const v = literalOf(parent.property);
					if (typeof v !== 'string') reason ||= 'dynamic-input-access';
					else if (v === from) edits.push([parent.property.start, parent.property.end, JSON.stringify(to)]);
				}
			} else if (parent.type === 'VariableDeclarator' && key === 'init' && parent.id.type === 'ObjectPattern') {
				for (const q of parent.id.properties) {
					if (q.type === 'RestElement' || q.computed) { reason ||= 'dynamic-input-access'; continue; }
					if (keyOf(q) !== from) continue;
					// `{ speed }` -> `{ pace: speed }`: the local binding keeps its name, only the read moves
					edits.push(q.shorthand ? [q.start, q.end, `${to}: ${code.slice(q.value.start, q.value.end)}`] : [q.key.start, q.key.end, to]);
				}
			} else reason ||= 'inputs-escapes';
		});
	}
	if (reason) return { ok: false, reason };
	let out = code;
	for (const [s, e, t] of edits.sort((a, b) => b[0] - a[0] || b[1] - a[1])) out = out.slice(0, s) + t + out.slice(e);
	const back = parseNodeModule(out);
	if (!back.ok || back.problems.length) return { ok: false, reason: 'rename produced a module that does not parse' };
	return { ok: true, code: out };
}
