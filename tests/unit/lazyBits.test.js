// @ts-nocheck -- fixture test over the app's own sources
// build-files-room: the modules of one shared lazy file (scripts/lazy-bits.cjs) run together with the first one asked for,
// so each may only DECLARE at its top level. Same walk as editorBits.test.js.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseAst } from 'rolldown/parseAst';

const { LAZY_BITS, lazyBitsGroups } = createRequire(import.meta.url)('../../scripts/lazy-bits.cjs');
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

describe('lazy-bits', () => {
	const groups = new Map(lazyBitsGroups().map((g) => [g.name, g.test]));
	const members = Object.entries(LAZY_BITS).flatMap(([group, files]) => files.map((file) => [file, group]));
	it('lists a module once', () => {
		expect(new Set(members.map(([file]) => file)).size).toBe(members.length);
	});
	it.each(members)('%s only declares and rides %s', (file, group) => {
		expect(existsSync(lib + file + '.js')).toBe(true);
		expect([...groups].filter(([, test]) => test.test(lib + file + '.js')).map(([name]) => name)).toEqual([group]);
		expect(actions(readFileSync(lib + file + '.js', 'utf8'))).toEqual([]);
	});
});
