// @ts-nocheck
// LIB-01 (a): the node({...}) module shape, the embedded library map and its checks.
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { parseNodeModule, printNodeModule, renameInput, canonical, looksLikeNodeModule, literalOf, NOT } from '../../src/lib/nodes/library/nodeModule.js';
import { hashOf, libraryEntry, verifyEmbed, libraryDigest, libraryInUse, sortedLibrary, instanceShape, EMBED_REASON } from '../../src/lib/nodes/library/nodeLibrary.js';

const mod = (version = '1.0.0', body = 'return { out: inputs.speed * params.gain };') =>
	printNodeModule({
		lib: 'std/scale', version, name: 'Scale', doc: 'Multiplies speed by gain.',
		inputs: [{ name: 'speed', id: 'a', type: 'number', value: 2 }, { name: 'extra', id: 'c', type: 'number' }],
		outputs: [{ name: 'out', id: 'out', type: 'number' }],
		params: { gain: 3 },
		fn: { key: 'eval', args: 'inputs, params', body }
	});
const entryOf = (text) => { const e = libraryEntry(text); if (!e.ok) throw new Error(e.error); return e; };
const inst = (id, e, extra = {}) => ({ id, type: 'script', data: { use: e.use, hash: e.entry.hash, params: {}, values: {}, sockets: { in: ['a'], out: ['out'] }, ...extra } });

describe('node({...}) module: static parse', () => {
	it('reads lib, version, doc, sockets with explicit ids, params and the kind', () => {
		const p = parseNodeModule(mod());
		expect(p.ok).toBe(true);
		expect(p.problems).toEqual([]);
		expect([p.lib, p.version, p.name, p.doc, p.kind]).toEqual(['std/scale', '1.0.0', 'Scale', 'Multiplies speed by gain.', 'value']);
		expect(p.inputs).toEqual([{ name: 'speed', id: 'a', type: 'number', value: 2 }, { name: 'extra', id: 'c', type: 'number' }]);
		expect(p.outputs).toEqual([{ name: 'out', id: 'out', type: 'number' }]);
		expect(p.params).toEqual({ gain: 3 });
		expect(p.args).toEqual(['inputs', 'params']);
	});
	it('a bare type is a socket whose id is its name; run() makes an effect', () => {
		const p = parseNodeModule('export default node({ inputs: { a: "number" }, outputs: {}, run(inputs, params, { object }) { object.position.x = inputs.a; } });');
		expect(p.ok && p.kind).toBe('effect');
		expect(p.inputs).toEqual([{ name: 'a', id: 'a', type: 'number' }]);
	});
	it('nothing runs at parse: a call in a literal slot is a problem, not a call', () => {
		globalThis.__ran = false;
		const p = parseNodeModule('export default node({ inputs: (globalThis.__ran = true, {}), outputs: {}, eval() { return {}; } });');
		expect(globalThis.__ran).toBe(false);
		expect(p.problems).toEqual(['`inputs` must be a literal']);
	});
	it.each([
		['syntax error', 'export default node({', false],
		['not a node call', 'export default behaviour({ eval() {} });', false],
		['a second top-level statement', 'const x = 1;\nexport default node({ eval() { return {}; } });', false],
		['no eval or run', 'export default node({ inputs: {} });', false]
	])('refuses %s', (_n, code, ok) => expect(parseNodeModule(code).ok).toBe(ok));
	it.each([
		['a duplicate socket id', 'export default node({ inputs: { a: { id: "x", type: "number" }, b: { id: "x", type: "number" } }, eval() { return {}; } });', 'inputs: socket id `x` is used twice'],
		['both eval and run', 'export default node({ eval() {}, run() {} });', 'a node has `eval` or `run`, not both'],
		['an arrow eval', 'export default node({ eval: () => ({}) });', '`eval` must be a plain method: `eval(inputs, params, ctx) { ... }`'],
		['an async eval', 'export default node({ async eval() {} });', '`eval` must be a plain method: `eval(inputs, params, ctx) { ... }`'],
		['a spread', 'export default node({ ...x, eval() {} });', 'a spread or computed key is not allowed in node({...})'],
		['lib without version', 'export default node({ lib: "std/a", eval() {} });', 'a library module needs both `lib` and `version`'],
		['a bad version', 'export default node({ lib: "std/a", version: "1", eval() {} });', '`version` must look like `1.0.0`'],
		['a key given twice', 'export default node({ params: {}, params: { a: 1 }, eval() {} });', '`params` is given twice']
	])('reports %s', (_n, code, problem) => {
		const p = parseNodeModule(code);
		expect(p.ok).toBe(true);
		expect(p.problems).toContain(problem);
	});
	it('literalOf refuses __proto__, getters, regex and template expressions', () => {
		const lit = (src) => literalOf(/** @type {any} */ (parseNodeModuleAst(src)));
		for (const src of ['({ __proto__: {} })', '({ get a() { return 1; } })', '/x/', '`a${1}`', '[...x]', '({ a() {} })']) expect(lit(src)).toBe(NOT);
		expect(lit('({ a: -1, b: [NaN, "x", null], c: undefined })')).toEqual({ a: -1, b: [NaN, 'x', null], c: undefined });
	});
	it('print -> parse round trips, and looksLikeNodeModule tells a module from a body', () => {
		const p = parseNodeModule(mod());
		const again = printNodeModule({ ...p, fn: { key: 'eval', args: p.args.join(', '), body: 'return { out: inputs.speed * params.gain };' } });
		expect(again).toBe(mod());
		expect(looksLikeNodeModule(mod())).toBe(true);
		expect(looksLikeNodeModule('// note\n/* more */ export default node({})')).toBe(true);
		expect(looksLikeNodeModule('return { out: inputs.a };')).toBe(false);
		expect(looksLikeNodeModule('const s = "export default node(";')).toBe(false);
	});
});

// a tiny AST helper for the literalOf row (acorn through the module under test would hide the node)
import { parse } from 'acorn';
const parseNodeModuleAst = (src) => /** @type {any} */ (parse('x = ' + src, { ecmaVersion: 'latest' })).body[0].expression.right;

describe('rename an input: the key changes, the id (the wire handle) stays', () => {
	const run = (code, inputs) => new Function('node', 'return ' + code.replace(/^export default /, ''))((d) => d).eval(inputs, { gain: 3 });
	it('rewrites the key and every read; the socket id is unchanged, so the wire still delivers', () => {
		const r = renameInput(mod(), 'speed', 'pace');
		expect(r.ok).toBe(true);
		const p = parseNodeModule(r.code);
		expect(p.inputs[0]).toEqual({ name: 'pace', id: 'a', type: 'number', value: 2 });
		// a wire delivers by ID: the value arriving on `a` is read under the new name
		const byId = { a: 15 };
		expect(run(r.code, Object.fromEntries(p.inputs.map((s) => [s.name, byId[s.id]]))).out).toBe(45);
		const back = renameInput(r.code, 'pace', 'speed');
		expect(back.ok && back.code).toBe(mod());
	});
	it('an implicit id is written down before the name changes', () => {
		const r = renameInput('export default node({ inputs: { speed: { type: "number" }, k: "number" }, eval(inputs) { const { speed, k } = inputs; return { out: speed + k }; } });', 'speed', 'pace');
		expect(r.ok).toBe(true);
		expect(parseNodeModule(r.code).inputs[0]).toEqual({ name: 'pace', id: 'speed', type: 'number' });
		expect(r.code).toContain('const { pace: speed, k } = inputs');
		const r2 = renameInput(r.code, 'k', 'gain');
		expect(parseNodeModule(r2.code).inputs[1]).toEqual({ name: 'gain', id: 'k', type: 'number' });
	});
	it('a destructured first argument is renamed too', () => {
		const r = renameInput('export default node({ inputs: { speed: { id: "a", type: "number" } }, eval({ speed }) { return { out: speed }; } });', 'speed', 'pace');
		expect(r.ok && r.code).toContain('eval({ pace: speed })');
	});
	it.each([
		['name-taken', mod(), 'speed', 'extra'],
		['no-such-input', mod(), 'nope', 'x'],
		['not-an-identifier', mod(), 'speed', 'a-b'],
		['dynamic-input-access', mod('1.0.0', 'const k = "speed"; return { out: inputs[k] };'), 'speed', 'pace'],
		['inputs-escapes', mod('1.0.0', 'return { out: Object.keys(inputs).length };'), 'speed', 'pace'],
		['inputs-redeclared', mod('1.0.0', 'return { out: [1].map((inputs) => inputs)[0] };'), 'speed', 'pace']
	])('refuses, never guesses: %s', (reason, code, from, to) => expect(renameInput(code, from, to)).toEqual({ ok: false, reason }));
});

describe('the embedded library map', () => {
	it('hash = SHA-256 over the canonical text, base64url; CRLF and a BOM normalise to the same stamp', () => {
		const text = mod();
		expect(hashOf(text)).toBe('sha256-' + createHash('sha256').update(text, 'utf8').digest('base64url'));
		expect(hashOf('')).toBe('sha256-' + createHash('sha256').update('').digest('base64url'));
		expect(hashOf('é漢')).toBe('sha256-' + createHash('sha256').update('é漢', 'utf8').digest('base64url'));
		const e = entryOf(text);
		expect(e.use).toBe('std/scale@1.0.0');
		expect(entryOf('﻿' + text.replace(/\n/g, '\r\n') + '\n\n').entry).toEqual(e.entry);
		expect(canonical(e.entry.code)).toBe(e.entry.code);
		expect(JSON.parse(JSON.stringify(e.entry))).toEqual(e.entry);
	});
	it('libraryEntry refuses a module without lib + version', () => {
		expect(libraryEntry('export default node({ eval() { return {}; } });').ok).toBe(false);
	});
	it('verifyEmbed: ok', () => {
		const e = entryOf(mod());
		const v = verifyEmbed({ [e.use]: e.entry }, [inst('n1', e), { id: 'plain', type: 'math', data: {} }]);
		expect(v).toEqual({ entries: { 'std/scale@1.0.0': 'ok' }, instances: { n1: 'ok' }, runnable: true });
	});
	it('verifyEmbed: bad-hash (the text was edited, the stamp was not), per instance', () => {
		const e = entryOf(mod());
		const v = verifyEmbed({ [e.use]: { code: e.entry.code.replace('params.gain', '1000'), hash: e.entry.hash } }, [inst('n1', e)]);
		expect(v.entries[e.use]).toBe('bad-hash');
		expect(v.instances.n1).toBe('bad-hash');
		expect(v.runnable).toBe(false);
	});
	it('verifyEmbed: bad-hash for a non-canonical text even when the stamp matches it', () => {
		const code = mod().replace(/\n/g, '\r\n');
		expect(verifyEmbed({ 'std/scale@1.0.0': { code, hash: hashOf(code) } }, []).entries['std/scale@1.0.0']).toBe('bad-hash');
	});
	it('verifyEmbed: bad-shape (stored under another key, or not a module)', () => {
		const e = entryOf(mod());
		expect(verifyEmbed({ 'std/other@1.0.0': e.entry }, []).entries['std/other@1.0.0']).toBe('bad-shape');
		expect(verifyEmbed({ 'std/scale@2.0.0': e.entry }, []).entries['std/scale@2.0.0']).toBe('bad-shape');
		const junk = 'alert(1)\n';
		expect(verifyEmbed({ 'std/scale@1.0.0': { code: junk, hash: hashOf(junk) } }, []).entries['std/scale@1.0.0']).toBe('bad-shape');
		expect(verifyEmbed({ 'std/scale@1.0.0': null }, []).entries['std/scale@1.0.0']).toBe('bad-shape');
	});
	it('verifyEmbed: missing and pin-differs (edited AND re-stamped: the instance still pins the old hash)', () => {
		const e = entryOf(mod());
		expect(verifyEmbed({}, [inst('n1', e)]).instances.n1).toBe('missing');
		expect(verifyEmbed(null, [inst('n1', e)]).instances.n1).toBe('missing');
		expect(verifyEmbed({}, [{ id: 'n1', type: 'script', data: { use: 'constructor', hash: 'x' } }]).instances.n1).toBe('missing');
		const edited = entryOf(mod('1.0.0', 'return { out: 1000 };'));
		const v = verifyEmbed({ [edited.use]: edited.entry }, [inst('n1', e), inst('n2', edited)]);
		expect(v.instances).toEqual({ n1: 'pin-differs', n2: 'ok' });
		for (const k of ['bad-hash', 'bad-shape', 'missing', 'pin-differs']) expect(EMBED_REASON[k]).toMatch(/does not run\.$/);
	});
	it('two versions side by side: each instance runs the version it pins', () => {
		const a = entryOf(mod('1.0.0'));
		const b = entryOf(mod('1.1.0', 'return { out: inputs.speed * params.gain + 1 };'));
		const v = verifyEmbed({ [a.use]: a.entry, [b.use]: b.entry }, [inst('n1', a), inst('n2', b)]);
		expect(v.runnable).toBe(true);
		expect(a.entry.hash).not.toBe(b.entry.hash);
	});
	it('libraryDigest: order-free, changes with any hash, empty for no library', () => {
		const a = entryOf(mod('1.0.0'));
		const b = entryOf(mod('1.1.0'));
		expect(libraryDigest({})).toBe('');
		expect(libraryDigest(null)).toBe('');
		const d = libraryDigest({ [a.use]: a.entry, [b.use]: b.entry });
		expect(d).toBe(libraryDigest({ [b.use]: b.entry, [a.use]: a.entry }));
		expect(d).toMatch(/^sha256-[\w-]{43}$/);
		expect(libraryDigest({ [a.use]: a.entry })).not.toBe(d);
		expect(libraryDigest({ [a.use]: a.entry, [b.use]: { ...b.entry, hash: a.entry.hash } })).not.toBe(d);
	});
	it('the stored map: sorted keys, only modules in use, each once; two orders write the same bytes', () => {
		const a = entryOf(mod('1.0.0'));
		const b = entryOf(mod('1.1.0'));
		const one = libraryInUse({ [b.use]: b.entry, [a.use]: { ...a.entry, stray: 1 } }, [inst('n1', a), inst('n2', a), inst('n3', b)]);
		const two = libraryInUse({ [a.use]: a.entry, [b.use]: b.entry }, [inst('n3', b), inst('n1', a)]);
		expect(JSON.stringify(one)).toBe(JSON.stringify(two));
		expect(Object.keys(one)).toEqual(['std/scale@1.0.0', 'std/scale@1.1.0']);
		expect(Object.keys(libraryInUse({ [a.use]: a.entry, [b.use]: b.entry }, [inst('n1', a)]))).toEqual([a.use]);
		expect(libraryInUse({ [a.use]: a.entry }, [])).toEqual({});
		expect(Object.keys(sortedLibrary({ b: { code: '', hash: '' }, a: { code: '', hash: '' }, bad: 1 }))).toEqual(['a', 'b']);
	});
	it('instanceShape: live sockets only, values by socket id over the module default, params over defaults', () => {
		const p = parseNodeModule(mod());
		const s = instanceShape(p, { sockets: { in: ['a'], out: ['out'] }, values: { a: 9, c: 4 }, params: { gain: 5 } });
		expect(s.inputs).toEqual([{ name: 'speed', id: 'a', type: 'number', value: 9 }]);
		expect(s.params).toEqual({ gain: 5 });
		const wide = instanceShape(p, { sockets: { in: ['a', 'c'], out: ['out'] } });
		expect(wide.inputs.map((x) => [x.id, x.value])).toEqual([['a', 2], ['c', undefined]]);
		expect(wide.params).toEqual({ gain: 3 });
	});
});
