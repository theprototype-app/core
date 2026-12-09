// NODE-14 spike (not for merge). The node({...}) stored shape: parse, print, upgrade a Script
// body into it, compile for a Node-side parity run. acorn only: no regex reads code.
//
//   export default node({
//     lib: 'std/math', version: '1.0.0',            // library nodes only
//     name: 'Math',
//     inputs:  { a: { id: 'a', type: 'number', value: 0 } },   // key = the name the code reads; id = the wire handle
//     outputs: { out: { id: 'out', type: 'number' } },
//     params:  { op: { value: 'add', options: [...] } },
//     eval(inputs, params, { time, api, dist, lerp, clamp }) { ... return { out } }   // value node
//     run(inputs, params, { object, base, data, time, api, ... }) { ... }           // effect node
//   });
import { parse } from 'acorn';

const OPTS = { ecmaVersion: 'latest', locations: false };

/** today's positional signatures (scriptRuntime.SIGNATURES) */
export const SIGNATURES = {
	v1: ['object', 'base', 'data', 'time', 'params'],
	effect: ['object', 'base', 'data', 'time', 'params', 'inputs', 'dist', 'lerp', 'clamp', 'api'],
	value: ['inputs', 'time', 'dist', 'lerp', 'clamp', 'api']
};

function walk(n, fn, parent = null, key = '') {
	if (!n || typeof n.type !== 'string') return;
	if (fn(n, parent, key) === false) return;
	for (const k of Object.keys(n)) {
		const v = n[k];
		if (Array.isArray(v)) for (const c of v) walk(c, fn, n, k);
		else if (v && typeof v.type === 'string') walk(v, fn, n, k);
	}
}
const isFn = (n) => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';

/** a JSON-like literal out of an AST node, or NOT (a unique marker) when it is anything else */
export const NOT = Symbol('not-literal');
export function literalOf(n) {
	if (!n) return NOT;
	if (n.type === 'Literal') return n.regex || typeof n.value === 'bigint' ? NOT : n.value;
	if (n.type === 'TemplateLiteral' && n.expressions.length === 0) return n.quasis[0].value.cooked;
	if (n.type === 'UnaryExpression' && (n.operator === '-' || n.operator === '+') && n.argument.type === 'Literal' && typeof n.argument.value === 'number')
		return n.operator === '-' ? -n.argument.value : n.argument.value;
	if (n.type === 'Identifier' && n.name === 'undefined') return undefined;
	if (n.type === 'Identifier' && n.name === 'NaN') return NaN;
	if (n.type === 'Identifier' && n.name === 'Infinity') return Infinity;
	if (n.type === 'ArrayExpression') {
		const out = [];
		for (const e of n.elements) { if (!e || e.type === 'SpreadElement') return NOT; const v = literalOf(e); if (v === NOT) return NOT; out.push(v); }
		return out;
	}
	if (n.type === 'ObjectExpression') {
		const out = {};
		for (const p of n.properties) {
			if (p.type !== 'Property' || p.computed || p.kind !== 'init' || p.method) return NOT;
			const k = p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' ? String(p.key.value) : null;
			if (k === null) return NOT;
			const v = literalOf(p.value); if (v === NOT) return NOT;
			out[k] = v;
		}
		return out;
	}
	return NOT;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;
export function printLiteral(v, indent = '\t', depth = 1) {
	if (v === undefined) return 'undefined';
	if (typeof v === 'number') return Number.isNaN(v) ? 'NaN' : v === Infinity ? 'Infinity' : v === -Infinity ? '-Infinity' : Object.is(v, -0) ? '-0' : String(v);
	if (v === null || typeof v !== 'object') return JSON.stringify(v);
	if (Array.isArray(v)) return '[' + v.map((x) => printLiteral(x, indent, depth)).join(', ') + ']';
	const keys = Object.keys(v);
	if (!keys.length) return '{}';
	return '{ ' + keys.map((k) => (IDENT.test(k) ? k : JSON.stringify(k)) + ': ' + printLiteral(v[k], indent, depth + 1)).join(', ') + ' }';
}

/**
 * Read a Script BODY with the parser (as the function body it is today).
 * @returns {{ ok: false, error: string } | { ok: true, ast: any, names: Set<string>, topDecl: Map<string, {kind: string, node: any}>,
 *   inputsRead: string[], outputKeys: string[], flags: string[] }}
 */
export function analyzeBody(body) {
	let ast;
	const src = '(function(){' + body + '\n})';
	try { ast = parse(src, OPTS); } catch (e) { return { ok: false, error: String(e.message) }; }
	const fn = ast.body[0].expression;
	const flags = new Set();
	const names = new Set();
	const topDecl = new Map();
	for (const st of fn.body.body) {
		if (st.type === 'VariableDeclaration') for (const d of st.declarations) walk(d.id, (x) => { if (x.type === 'Identifier') topDecl.set(x.name, { kind: st.kind, node: st }); });
		else if (st.type === 'FunctionDeclaration' || st.type === 'ClassDeclaration') topDecl.set(st.id.name, { kind: st.type === 'ClassDeclaration' ? 'class' : 'function', node: st });
	}
	const inputsRead = [];
	const outputKeys = [];
	const add = (list, k) => { if (!list.includes(k)) list.push(k); };
	let sawReturn = false;
	(function scan(n, depth, parent, key) {
		if (!n || typeof n.type !== 'string') return;
		if (n.type === 'ThisExpression' && depth === 0) flags.add('uses-this');
		if (n.type === 'Identifier') {
			const isKey = parent && ((parent.type === 'MemberExpression' && key === 'property' && !parent.computed) || (parent.type === 'Property' && key === 'key' && !parent.computed && !parent.shorthand));
			if (!isKey) names.add(n.name);
			if (!isKey && n.name === 'arguments' && depth === 0) flags.add('uses-arguments');
			if (!isKey && n.name === 'inputs') {
				if (parent.type === 'MemberExpression' && key === 'object') {
					if (!parent.computed) add(inputsRead, parent.property.name);
					else { const v = literalOf(parent.property); if (typeof v === 'string') add(inputsRead, v); else flags.add('dynamic-input-access'); }
				} else if (parent.type === 'VariableDeclarator' && key === 'init' && parent.id.type === 'ObjectPattern') {
					for (const p of parent.id.properties) {
						if (p.type === 'RestElement' || p.computed) flags.add('dynamic-input-access');
						else add(inputsRead, p.key.name ?? String(p.key.value));
					}
				} else if (parent.type === 'VariableDeclarator' && key === 'id') { /* a body that declares its own `inputs` */ }
				else flags.add('inputs-escapes');
			}
		}
		if (n.type === 'AwaitExpression' || n.type === 'YieldExpression') flags.add('await-or-yield');
		if (n.type === 'ReturnStatement' && depth === 0) {
			sawReturn = true;
			const a = n.argument;
			if (!a) flags.add('bare-return');
			else if (a.type === 'ObjectExpression') {
				for (const p of a.properties) {
					if (p.type !== 'Property' || p.computed) flags.add('dynamic-return-keys');
					else add(outputKeys, p.key.name ?? String(p.key.value));
				}
			} else flags.add('non-literal-return');
		}
		const d2 = n !== fn && isFn(n) ? depth + 1 : depth;
		for (const k of Object.keys(n)) {
			const v = n[k];
			if (Array.isArray(v)) for (const c of v) scan(c, d2, n, k);
			else if (v && typeof v.type === 'string') scan(v, d2, n, k);
		}
	})(fn.body, 0, fn, 'body');
	if (!sawReturn) flags.add('no-return');
	return { ok: true, ast: fn, names, topDecl, inputsRead, outputKeys, flags: [...flags], offset: '(function(){'.length };
}

function socketMap(list, ids) {
	if (!list.length) return '{}';
	return '{\n' + list.map((s) => {
		const o = { id: ids?.[s.name] ?? s.id ?? s.name, type: s.type };
		if ('value' in s && s.value !== undefined) o.value = s.value;
		return '\t\t' + (IDENT.test(s.name) ? s.name : JSON.stringify(s.name)) + ': ' + printLiteral(o);
	}).join(',\n') + '\n\t}';
}

/** print a node({...}) module. `fn` = { key: 'eval'|'run', args: string, body: string } */
export function printNodeModule({ lib, version, name, inputs = [], outputs = [], params, fn, legacy }) {
	const L = [];
	if (lib) L.push(`\tlib: ${JSON.stringify(lib)}`, `\tversion: ${JSON.stringify(version)}`);
	if (name) L.push(`\tname: ${JSON.stringify(name)}`);
	if (legacy) L.push(`\tlegacy: ${JSON.stringify(legacy)}`);
	L.push(`\tinputs: ${socketMap(inputs)}`, `\toutputs: ${socketMap(outputs)}`);
	if (params && Object.keys(params).length) L.push(`\tparams: ${printLiteral(params)}`);
	const body = fn.body.replace(/\s+$/, '').split('\n').map((l) => (l ? '\t\t' + l : l)).join('\n');
	L.push(`\t${fn.key}(${fn.args}) {\n${body}\n\t}`);
	return 'export default node({\n' + L.join(',\n') + '\n});\n';
}

/** parse a node({...}) module STATICALLY (nothing runs). */
export function parseNodeModule(code) {
	let ast;
	try { ast = parse(code, { ...OPTS, sourceType: 'module' }); } catch (e) { return { ok: false, error: String(e.message) }; }
	const exp = ast.body.find((s) => s.type === 'ExportDefaultDeclaration');
	const call = exp?.declaration;
	if (!call || call.type !== 'CallExpression' || call.callee.name !== 'node' || call.arguments[0]?.type !== 'ObjectExpression')
		return { ok: false, error: 'expected `export default node({...})`' };
	if (ast.body.length !== 1) return { ok: false, error: 'only `export default node({...})` may be at the top level' };
	const out = { ok: true, inputs: [], outputs: [], params: {}, problems: [], declStart: call.start, declEnd: call.end };
	for (const p of call.arguments[0].properties) {
		const k = p.key?.name ?? p.key?.value;
		if (k === 'eval' || k === 'run') { out.kind = k === 'eval' ? 'value' : 'effect'; out.fnStart = p.value.start; out.fnEnd = p.value.end; continue; }
		const v = literalOf(p.value);
		if (v === NOT) { out.problems.push(`\`${k}\` must be a literal`); continue; }
		if (k === 'inputs' || k === 'outputs') {
			const seen = new Set();
			for (const [name, spec] of Object.entries(v)) {
				const s = typeof spec === 'string' ? { type: spec } : spec;
				const id = s.id ?? name;
				if (seen.has(id)) out.problems.push(`${k}: socket id \`${id}\` is used twice`);
				seen.add(id);
				out[k].push({ name, id, type: s.type ?? 'number', ...('value' in s ? { value: s.value } : {}) });
			}
		} else out[k] = v;
	}
	if (!out.kind) return { ok: false, error: 'a node needs `eval(...)` (a value) or `run(...)` (an effect)' };
	return out;
}

/** compile a node({...}) module in THIS process (the Node-side parity run only; the app compiles in the guest) */
export function compileNode(code) {
	const p = parseNodeModule(code);
	if (!p.ok) throw new Error(p.error);
	const def = new Function('node', '"use strict";\nreturn ' + code.slice(p.declStart, p.declEnd))((d) => d);
	return { def, shape: p };
}

/**
 * The upgrade step for ONE old Script node: data -> node({...}) module text. Never guesses:
 * `ambiguous` lists what a person must look at; `ok: false` = not upgraded at all.
 * @param {{ code?: string, inputs?: any[], outputs?: any[], name?: string, convertedFrom?: any }} data
 * @param {{ scriptInputs: Function, scriptOutputs: Function, isScriptV2: Function }} io scriptIO's readers
 */
export function upgradeScript(data, io) {
	const body = String(data?.code ?? '');
	const v2 = io.isScriptV2(data);
	const outputs = io.scriptOutputs(data);
	const inputs = v2 ? (io.scriptInputs(data) ?? []) : ['a', 'b', 'c'].map((name) => ({ name, type: 'number', ...(data?.[name] !== undefined ? { value: data[name] } : {}) }));
	const shape = !v2 ? 'v1' : outputs.length ? 'value' : 'effect';
	const a = analyzeBody(body);
	if (!a.ok) return { ok: false, shape, reason: 'syntax: ' + a.error };
	const ambiguous = [];
	const notes = [];
	for (const f of a.flags) {
		if (f === 'uses-this' || f === 'uses-arguments' || f === 'await-or-yield') ambiguous.push(f);
		else if (shape === 'value' && (f === 'non-literal-return' || f === 'dynamic-return-keys' || f === 'no-return' || f === 'bare-return')) notes.push(f);
		else if (shape !== 'v1' && (f === 'dynamic-input-access' || f === 'inputs-escapes')) notes.push(f);
	}
	if (shape !== 'v1') {
		const declared = new Set(inputs.map((s) => s.name));
		for (const k of a.inputsRead) if (!declared.has(k)) ambiguous.push('reads-undeclared-input:' + k);
		const outs = new Set(outputs.map((s) => s.name));
		if (shape === 'value') for (const k of a.outputKeys) if (!outs.has(k)) notes.push('returns-undeclared-output:' + k);
	}
	let text = body;
	let params;
	const sig = SIGNATURES[shape];
	const ctxNames = sig.filter((n) => n !== 'inputs' && n !== 'params' && a.names.has(n));
	let paramsArg = 'params';
	const prelude = [];
	const own = a.topDecl.get('params');
	if (shape === 'value') {
		if (own) {
			// a converted node: `const params = {literal};` as a top-level statement -> the `params:` key
			const st = own.node;
			const lit = st.declarations.length === 1 && st.declarations[0].id.type === 'Identifier' ? literalOf(st.declarations[0].init) : NOT;
			if (lit !== NOT && lit && typeof lit === 'object' && !Array.isArray(lit) && own.kind === 'const') {
				params = lit;
				const s = st.start - a.offset, e = st.end - a.offset;
				text = body.slice(0, s) + body.slice(e).replace(/^[ \t]*\n/, '');
				notes.push('params-lifted');
			} else { paramsArg = '_params'; notes.push('declares-own-params'); }
		} else if (a.names.has('params')) ambiguous.push('reads-params-unbound');
	} else if (a.names.has('params')) {
		// in an effect `params` IS the node's data today (runScript passes data twice)
		if (own) paramsArg = '_params';
		else { paramsArg = '_params'; if (!ctxNames.includes('data')) ctxNames.push('data'); prelude.push('const params = data;'); notes.push('params-alias-of-data'); }
	}
	const ctx = ctxNames.length ? `{ ${ctxNames.join(', ')} }` : '';
	const args = [shape === 'v1' ? '_inputs' : 'inputs', paramsArg, ctx].filter((x, i) => x || i < 2).join(', ').replace(/, $/, '');
	const code = printNodeModule({
		name: data?.name,
		legacy: shape === 'v1' ? 'script-v1' : undefined,
		inputs, outputs, params,
		fn: { key: shape === 'value' ? 'eval' : 'run', args, body: (prelude.length ? prelude.join('\n') + '\n' : '') + text }
	});
	const back = parseNodeModule(code);
	if (!back.ok) return { ok: false, shape, reason: 'emitted module does not parse: ' + back.error };
	return { ok: true, shape, code, inputs, outputs, params, ambiguous, notes, ctxNames, paramsArg };
}

/** call an upgraded def with today's positional arguments (the parity adapter) */
export function callUpgraded(def, shape, args) {
	const sig = SIGNATURES[shape];
	const bag = Object.fromEntries(sig.map((n, i) => [n, args[i]]));
	const fn = def.eval ?? def.run;
	return fn.call(undefined, bag.inputs, def.params ?? bag.params, bag);
}

/**
 * Rename an input: the KEY (the name the code reads) changes, the `id` (the wire handle) stays, and
 * every read of it in the function is rewritten by position (AST, no text search). Refuses, never
 * guesses: a computed read (`inputs[k]`), `inputs` passed along, or a nested scope that redeclares it.
 * @returns {{ ok: true, code: string } | { ok: false, reason: string }}
 */
export function renameInput(code, from, to) {
	if (!IDENT.test(to)) return { ok: false, reason: 'not-an-identifier' };
	const shape = parseNodeModule(code);
	if (!shape.ok) return { ok: false, reason: shape.error };
	if (!shape.inputs.some((s) => s.name === from)) return { ok: false, reason: 'no-such-input' };
	if (shape.inputs.some((s) => s.name === to)) return { ok: false, reason: 'name-taken' };
	const ast = parse(code, { ...OPTS, sourceType: 'module' });
	const obj = ast.body[0].declaration.arguments[0];
	const edits = [];
	let reason = '';
	for (const p of obj.properties) {
		const k = p.key?.name ?? p.key?.value;
		if (k === 'inputs') {
			const sp = p.value.properties.find((q) => (q.key.name ?? q.key.value) === from);
			const spec = sp.value.type === 'ObjectExpression' ? sp.value : null;
			const hasId = spec?.properties.some((q) => (q.key.name ?? q.key.value) === 'id');
			// the id was implicit (= the name): make it explicit BEFORE the name changes, so the wire keeps its handle
			if (spec && !hasId) edits.push([spec.start + 1, spec.start + 1, ` id: ${JSON.stringify(from)},`]);
			else if (!spec) edits.push([sp.value.start, sp.value.end, `{ id: ${JSON.stringify(from)}, type: ${code.slice(sp.value.start, sp.value.end)} }`]);
			edits.push([sp.key.start, sp.key.end, to]);
		}
		if (k !== 'eval' && k !== 'run') continue;
		const fn = p.value;
		const arg = fn.params[0];
		if (!arg || arg.type !== 'Identifier') { reason ||= 'inputs-argument-is-a-pattern'; continue; }
		const name = arg.name;
		walk(fn.body, (n, parent, key) => {
			if (n.type === 'VariableDeclarator' || isFn(n)) {
				const ids = n.type === 'VariableDeclarator' ? [n.id] : n.params;
				for (const id of ids) walk(id, (x) => { if (x.type === 'Identifier' && x.name === name) reason ||= 'inputs-redeclared'; });
			}
			if (n.type !== 'Identifier' || n.name !== name) return;
			if (parent.type === 'MemberExpression' && key === 'property' && !parent.computed) return;
			if (parent.type === 'Property' && key === 'key' && !parent.computed && !parent.shorthand) return;
			if (parent.type === 'MemberExpression' && key === 'object') {
				if (!parent.computed) { if (parent.property.name === from) edits.push([parent.property.start, parent.property.end, to]); }
				else { const v = literalOf(parent.property); if (typeof v !== 'string') reason ||= 'dynamic-input-access'; else if (v === from) edits.push([parent.property.start, parent.property.end, JSON.stringify(to)]); }
			} else if (parent.type === 'VariableDeclarator' && key === 'init' && parent.id.type === 'ObjectPattern') {
				for (const q of parent.id.properties) {
					if (q.type === 'RestElement' || q.computed) { reason ||= 'dynamic-input-access'; continue; }
					if ((q.key.name ?? q.key.value) !== from) continue;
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
