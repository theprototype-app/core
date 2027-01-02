// THE SCRIPT LINT: advice on what scene code (a Script / code node, a behaviour) should not say.
//
// Scene code runs on EVERY peer and must be a pure function of what it is handed, or the
// peers drift apart with no error anywhere (moduleNodeIO's header). The GUARD for that is
// the guest realm (sandbox/engine.js: no page, and since LIB-01 (c) no Math.random, Date or
// performance either) and the loop guard. This file is ADVICE (LIB-01 (d)): it says the
// same thing in the editor and in a tool result before the code runs, with a line number.
// It refuses nothing, and scriptRuntime does not call it.
//   dom              the page (document, window, fetch, eval, import() ...): scene code
//                    reaches the scene through its arguments, never through a tab
//   nondeterministic Math.random, Date, performance, crypto: a value one peer rolls is a
//                    value no other peer rolled. Use random() / random(key) (seeded from
//                    the session seed) or `time` (the shared clock)
//   storage          localStorage / sessionStorage / indexedDB: this device's state
//   timers           setTimeout & co: a callback that lands between two ticks on one peer
//   unbounded-loop   while (true) / for (;;) / do ... while (true) with no break of that
//                    loop, no return and no throw. loopGuard still stops it at run time
//
// BY SYNTAX TREE (acorn), not by text: only a REFERENCE counts. An identifier that is a
// property key (`{ window: 3 }`, the method `eval(ctx) {}` of a node module), a member's
// plain name (`inputs.window`) or a name the file itself declares (`const fetch = ...`) is
// not the page. And every spelling of a reference is: `Math['random']`,
// `const { random } = Math`, `Date` passed as a value.
//
// Imports acorn (~34 KB gz): nothing on a page's boot may import this file statically
// (codeParse.js has the same rule).

import { parse } from 'acorn';

/** @typedef {{ rule: string, message: string, line: number, col: number }} LintIssue */

const USE_TIME = 'Use `time` (the shared clock)';
/** @type {Record<string, [string, string]>} global name -> [rule, message] */
const WORDS = {};
for (const w of ['document', 'window', 'navigator', 'globalThis', 'self', 'fetch', 'XMLHttpRequest', 'WebSocket', 'alert', 'confirm', 'prompt', 'eval', 'importScripts', 'require'])
	WORDS[w] = ['dom', '`' + w + '` reaches the page. Scene code reads the scene through its inputs'];
for (const w of ['localStorage', 'sessionStorage', 'indexedDB']) WORDS[w] = ['storage', '`' + w + '` is this device only. Peers would disagree'];
for (const w of ['setTimeout', 'setInterval', 'requestAnimationFrame', 'queueMicrotask'])
	WORDS[w] = ['timers', '`' + w + '` fires between ticks on one peer. Use `time` or a Delay node'];
WORDS.Date = ['nondeterministic', 'Date is not available in scene code: it differs per peer. ' + USE_TIME];
WORDS.performance = ['nondeterministic', 'performance is not available in scene code: it differs per peer. ' + USE_TIME];
WORDS.crypto = ['nondeterministic', 'crypto randomness differs per peer. Use random() (the same number on every device)'];
const MATH_RANDOM = 'Math.random is not available in scene code: it differs per peer. Use random() (the same number on every device)';

/** @param {string} code @param {'script' | 'module'} sourceType */
function tryParse(code, sourceType) {
	try {
		return parse(code, {
			ecmaVersion: 'latest',
			sourceType,
			allowReturnOutsideFunction: sourceType === 'script',
			allowAwaitOutsideFunction: true,
			locations: true
		});
	} catch {
		return null;
	}
}

/** visit every node of the tree with the chain of its ancestors @param {any} node @param {(n: any, parent: any, key: string) => void} fn @param {any} [parent] @param {string} [key] */
function walk(node, fn, parent = null, key = '') {
	if (!node || typeof node.type !== 'string') return;
	fn(node, parent, key);
	for (const k in node) {
		if (k === 'loc' || k === 'start' || k === 'end') continue;
		const child = node[k];
		if (Array.isArray(child)) for (const c of child) walk(c, fn, node, k);
		else if (child && typeof child.type === 'string') walk(child, fn, node, k);
	}
}

/** every name a binding pattern declares @param {any} p @param {Set<string>} out */
function patternNames(p, out) {
	if (!p) return;
	if (p.type === 'Identifier') out.add(p.name);
	else if (p.type === 'ObjectPattern') for (const q of p.properties) patternNames(q.type === 'RestElement' ? q.argument : q.value, out);
	else if (p.type === 'ArrayPattern') for (const q of p.elements) patternNames(q, out);
	else if (p.type === 'AssignmentPattern') patternNames(p.left, out);
	else if (p.type === 'RestElement') patternNames(p.argument, out);
}

/** Every name the file declares, in any scope: a local that shadows a global is not the global. @param {any} ast */
function declaredNames(ast) {
	/** @type {Set<string>} */
	const out = new Set();
	walk(ast, (n) => {
		if (n.type === 'VariableDeclarator') patternNames(n.id, out);
		else if (n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression') {
			if (n.id) out.add(n.id.name);
			for (const p of n.params) patternNames(p, out);
		} else if (n.type === 'ClassDeclaration' || n.type === 'ClassExpression') {
			if (n.id) out.add(n.id.name);
		} else if (n.type === 'CatchClause') patternNames(n.param, out);
		else if (n.type === 'ImportSpecifier' || n.type === 'ImportDefaultSpecifier' || n.type === 'ImportNamespaceSpecifier') out.add(n.local.name);
	});
	return out;
}

/** Is this Identifier a reference (a read or write of a variable), not a name in some other role? @param {any} parent @param {string} key */
function isReference(parent, key) {
	if (!parent) return true;
	switch (parent.type) {
		case 'MemberExpression':
			return key === 'object' || parent.computed;
		case 'Property':
			// the key of `{ a: 1 }` / `{ a() {} }` / a pattern `{ a: b }`; a shorthand's VALUE is the reference
			return key === 'value' || parent.computed;
		case 'MethodDefinition':
		case 'PropertyDefinition':
			return key === 'value' || parent.computed;
		case 'LabeledStatement':
		case 'BreakStatement':
		case 'ContinueStatement':
		case 'MetaProperty':
		case 'ImportSpecifier':
		case 'ImportDefaultSpecifier':
		case 'ImportNamespaceSpecifier':
		case 'ExportSpecifier':
			return false;
		default:
			return true;
	}
}

/** the constant text of a computed key (`'random'`, a template with no holes), else null @param {any} n */
function constantKey(n) {
	if (n?.type === 'Literal' && typeof n.value === 'string') return n.value;
	if (n?.type === 'TemplateLiteral' && n.expressions.length === 0) return n.quasis[0].value.cooked;
	return null;
}

/** does an object pattern take `random` out of what it destructures? @param {any} pattern */
function takesRandom(pattern) {
	return (
		pattern?.type === 'ObjectPattern' &&
		pattern.properties.some((/** @type {any} */ q) => q.type === 'Property' && ((!q.computed && q.key.name === 'random') || constantKey(q.key) === 'random'))
	);
}

/** @param {any} test */
function alwaysTrue(test) {
	if (!test) return false;
	if (test.type === 'Literal') return test.value === true || test.value === 1;
	return test.type === 'UnaryExpression' && test.operator === '!' && test.argument.type === 'Literal' && (test.argument.value === 0 || test.argument.value === false);
}

const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const LOOPS = new Set(['WhileStatement', 'DoWhileStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement']);

/**
 * Can control leave this loop from inside its body? A return or throw (not in a nested
 * function), a plain break that is not caught by a nested loop or switch, or a labelled
 * break aimed at a label outside the body.
 * @param {any} body
 */
function hasExit(body) {
	/** @param {any} n @param {boolean} breakable a plain `break` here still belongs to OUR loop @param {string[]} labels labels declared inside the body */
	const scan = (n, breakable, labels) => {
		if (!n || typeof n.type !== 'string') return false;
		if (FUNCTIONS.has(n.type)) return false;
		if (n.type === 'ReturnStatement' || n.type === 'ThrowStatement') return true;
		if (n.type === 'BreakStatement') return n.label ? !labels.includes(n.label.name) : breakable;
		let inner = breakable;
		let innerLabels = labels;
		if (LOOPS.has(n.type) || n.type === 'SwitchStatement') inner = false;
		if (n.type === 'LabeledStatement') innerLabels = [...labels, n.label.name];
		for (const k in n) {
			if (k === 'loc' || k === 'start' || k === 'end') continue;
			const child = n[k];
			if (Array.isArray(child)) {
				for (const c of child) if (scan(c, inner, innerLabels)) return true;
			} else if (child && typeof child.type === 'string' && scan(child, inner, innerLabels)) return true;
		}
		return false;
	};
	return scan(body, true, []);
}

/**
 * Lint scene code: a Script body (statements, `return` allowed at the top) or a module
 * (a `node({...})` file, a behaviour). Returns every issue in source order; an empty list
 * means clean. Source that does not parse returns no issues: the compile reports the real
 * syntax error, and a lint guessing at broken code would only add a second, wrong message.
 * @param {string} code
 * @returns {LintIssue[]}
 */
export function lintScript(code) {
	const ast = tryParse(code, 'script') ?? tryParse(code, 'module');
	if (!ast) return [];
	const declared = declaredNames(ast);
	/** @type {LintIssue[]} */
	const out = [];
	const report = (/** @type {any} */ n, /** @type {string} */ rule, /** @type {string} */ message) =>
		out.push({ rule, message, line: n.loc.start.line, col: n.loc.start.column + 1 });
	walk(ast, (n, parent, key) => {
		if (n.type === 'Identifier') {
			if (declared.has(n.name) || !isReference(parent, key)) return;
			if (n.name === 'Math') {
				const member = parent?.type === 'MemberExpression' && key === 'object';
				const name = member ? (parent.computed ? constantKey(parent.property) : parent.property.name) : null;
				const taken =
					(parent?.type === 'VariableDeclarator' && key === 'init' && takesRandom(parent.id)) ||
					(parent?.type === 'AssignmentExpression' && key === 'right' && takesRandom(parent.left));
				if (name === 'random' || taken) report(n, 'nondeterministic', MATH_RANDOM);
			} else if (n.name === 'Function') {
				if ((parent?.type === 'NewExpression' || parent?.type === 'CallExpression') && key === 'callee')
					report(parent, 'dom', 'Function() compiles code at run time. Not available in scene code');
			} else if (Object.hasOwn(WORDS, n.name)) report(n, WORDS[n.name][0], WORDS[n.name][1]);
		} else if (n.type === 'ImportExpression') report(n, 'dom', 'import() loads code at run time. Not available in scene code');
		else if ((n.type === 'WhileStatement' || n.type === 'DoWhileStatement') && alwaysTrue(n.test) && !hasExit(n.body))
			report(n, 'unbounded-loop', 'this loop has no exit (no break, return or throw). It would run until the loop guard stops it');
		else if (n.type === 'ForStatement' && !n.test && !hasExit(n.body))
			report(n, 'unbounded-loop', 'this loop has no exit (no break, return or throw). It would run until the loop guard stops it');
	});
	return out.sort((a, b) => a.line - b.line || a.col - b.col);
}

/** One line per issue, for a badge or a tool result. @param {LintIssue[]} issues */
export function formatLint(issues) {
	return issues.map((i) => 'line ' + i.line + ': ' + i.message).join('\n');
}
