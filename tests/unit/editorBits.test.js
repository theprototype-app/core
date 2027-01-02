// @ts-nocheck -- fixture test over the app's own sources
// boot-diet: the modules of the shared 'editor-bits' file run together with the first one asked for, so each may only
// DECLARE at its top level. A member that starts to do something on load goes red here.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseAst } from 'rolldown/parseAst';

const { EDITOR_BITS, EDITOR_BITS_TEST } = createRequire(import.meta.url)('../../scripts/editor-bits.cjs');
const lib = new URL('../../src/lib/', import.meta.url).pathname;
const CALLS = new Set(['writable', 'derived', 'readable', 'Map', 'Set', 'WeakMap', 'WeakSet', 'freeze', 'fromEntries', 'entries', 'keys', 'values', 'map', 'RegExp', 'Float32Array', 'Color', 'Vector3']);
const ACTS = new Set(['AssignmentExpression', 'UpdateExpression', 'AwaitExpression', 'TaggedTemplateExpression', 'ImportExpression', 'ForStatement', 'ForOfStatement', 'WhileStatement', 'TryStatement', 'IfStatement']);

/** what a module does when it loads, beyond declaring @param {string} code */
function actions(code) {
	const found = [];
	const visit = (n) => {
		if (!n || typeof n !== 'object') return;
		if (Array.isArray(n)) return n.forEach(visit);
		if (/Function/.test(n.type ?? '') || n.type === 'MethodDefinition' || n.type === 'ImportDeclaration') return;
		const callee = /^(Call|New)Expression$/.test(n.type ?? '') ? n.callee : null;
		const name = callee && (callee.type === 'Identifier' ? callee.name : callee.property?.name);
		if (callee && !CALLS.has(name)) found.push(name ?? 'call');
		if (ACTS.has(n.type)) found.push(n.type);
		for (const key in n) if (typeof n[key] === 'object') visit(n[key]);
	};
	visit(parseAst(code).body);
	return found;
}

describe('editor-bits', () => {
	it('the check sees a module that acts on load', () => {
		expect(actions("import { a } from './a.js';\nexport const x = new Map();\nexport function go() { a(); }")).toEqual([]);
		expect(actions('register(1);')).toEqual(['register']);
		expect(actions('export let n = 0; n = 2;')).toEqual(['AssignmentExpression']);
	});
	it.each(EDITOR_BITS)('%s only declares', (file) => {
		expect(existsSync(lib + file + '.js')).toBe(true);
		expect(EDITOR_BITS_TEST.test(lib + file + '.js')).toBe(true);
		expect(actions(readFileSync(lib + file + '.js', 'utf8'))).toEqual([]);
	});
});
