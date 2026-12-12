import { describe, it, expect } from 'vitest';
import { lintScript, formatLint } from '../../src/lib/scriptLint.js';
import { codeMask } from '../../src/lib/loopGuard.js';

// 34 D3, on the syntax tree since LIB-01 (d): the determinism ADVICE for scene code (a Script
// body, a node module, a behaviour). Each rule is proven twice: it fires on the real thing in
// every spelling, and it stays quiet on the same word inside a string, a comment, a member
// name, an object key or a local of that name: the false positive that would make the lint
// something people learn to ignore.

const rules = (/** @type {string} */ code) => lintScript(code).map((i) => i.rule);

describe('codeMask', () => {
	it('blanks strings, templates, comments and regexes and keeps every offset', () => {
		const src = 'a = "QQ"; // WW\nb = `EE${1}`; /RR/.test(s)';
		const m = codeMask(src);
		expect(m).not.toBeNull();
		expect(m?.length).toBe(src.length);
		expect(m?.split('\n').length).toBe(2);
		expect(m).not.toMatch(/QQ|WW|EE|RR/);
		expect(m).toMatch(/a = /);
	});
	it('refuses an unterminated string', () => {
		expect(codeMask('a = "oops')).toBeNull();
	});
});

describe('dom / storage / timers', () => {
	it('flags the page', () => {
		expect(rules('document.title = 1')).toEqual(['dom']);
		expect(rules('window.x = 1')).toEqual(['dom']);
		expect(rules('fetch("/x")')).toEqual(['dom']);
		expect(rules('eval("1")')).toEqual(['dom']);
		expect(rules('new Function("return 1")')).toEqual(['dom']);
		expect(rules('import("x")')).toEqual(['dom']);
	});
	it('flags storage and timers', () => {
		expect(rules('localStorage.setItem("a", 1)')).toEqual(['storage']);
		expect(rules('const db = indexedDB')).toEqual(['storage']);
		expect(rules('setTimeout(() => {}, 10)')).toEqual(['timers']);
	});
	it('stays quiet on the same words where they are not references', () => {
		expect(rules('// document.title = 1')).toEqual([]);
		expect(rules('const s = "localStorage window fetch"')).toEqual([]);
		expect(rules('const o = { window: 3, document: 4 }')).toEqual([]);
		expect(rules('object.document = 1; inputs.window')).toEqual([]);
		expect(rules('const documentCount = 2; const myWindow = 1')).toEqual([]);
		expect(rules('const v = a ? window : 0')).toEqual(['dom']);
	});
});

describe('nondeterminism', () => {
	it('flags every clock and roll a peer would see differently', () => {
		expect(rules('const r = Math.random()')).toEqual(['nondeterministic']);
		expect(rules('const t = Date.now()')).toEqual(['nondeterministic']);
		expect(rules('const d = new Date()')).toEqual(['nondeterministic']);
		expect(rules('const d = Date()')).toEqual(['nondeterministic']);
		expect(rules('performance.now()')).toEqual(['nondeterministic']);
		expect(rules('crypto.randomUUID()')).toEqual(['nondeterministic']);
	});
	it('allows the deterministic forms', () => {
		expect(rules('const s = Math.sin(time * 2) + Math.floor(inputs.a)')).toEqual([]);
		expect(rules('// Math.random() would desync')).toEqual([]);
		expect(rules('const randomish = hash(time)')).toEqual([]);
	});
});

describe('references, not text (LIB-01 (d))', () => {
	it('flags every spelling of Math.random', () => {
		expect(rules("Math['random']()")).toEqual(['nondeterministic']);
		expect(rules('Math[`random`]()')).toEqual(['nondeterministic']);
		expect(rules('const { random } = Math; return random()')).toEqual(['nondeterministic']);
		expect(rules('const { random: roll, floor } = Math')).toEqual(['nondeterministic']);
		expect(rules('let r; ({ random: r } = Math)')).toEqual(['nondeterministic']);
		expect(rules('const { floor, sin } = Math')).toEqual([]);
		expect(rules("Math['floor'](2.5)")).toEqual([]);
	});
	it('flags Date, performance and crypto as values, not only as calls', () => {
		expect(rules('const D = Date; return new D()')).toEqual(['nondeterministic']);
		expect(rules('return typeof performance')).toEqual(['nondeterministic']);
		expect(rules('const { now } = performance')).toEqual(['nondeterministic']);
		expect(rules('return [Date, crypto].length')).toEqual(['nondeterministic', 'nondeterministic']);
		expect(rules('const o = { Date }')).toEqual(['nondeterministic']);
	});
	it('names what to use instead', () => {
		expect(lintScript('Math.random()')[0].message).toMatch(/^Math\.random is not available in scene code.*random\(\)/);
		expect(lintScript('Date.now()')[0].message).toMatch(/`time`/);
		expect(lintScript('performance.now()')[0].message).toMatch(/`time`/);
	});
	it('the seeded random() and `time` are clean', () => {
		expect(rules('return { v: random() + random("roll") + time }')).toEqual([]);
		expect(rules('const n = random(Math.floor(time / 2))')).toEqual([]);
	});
	it('a method or property NAMED like a global is not the global (a node module)', () => {
		const module = 'export default node({\n\tinputs: { a: "number" },\n\teval({ a }) {\n\t\treturn { out: a * 2 };\n\t},\n\tfetch: 1,\n\tDate() { return 0; }\n});';
		expect(lintScript(module)).toEqual([]);
		expect(rules('class K { eval() {} static window = 1; get document() { return 1; } }')).toEqual([]);
		expect(rules('const { window: w } = inputs; return w')).toEqual([]);
		expect(rules('out.Date = 1; out.performance.now()')).toEqual([]);
	});
	it('a module is read as a module, and its references are still reported', () => {
		const issues = lintScript('export default node({\n\teval() {\n\t\treturn { out: Math.random() };\n\t}\n});');
		expect(issues.map((i) => [i.rule, i.line])).toEqual([['nondeterministic', 3]]);
	});
	it('a name the file declares is the file\'s own', () => {
		expect(rules('const fetch = (x) => x; return fetch(1)')).toEqual([]);
		expect(rules('function alert(m) { return m; } alert(1)')).toEqual([]);
		expect(rules('const f = (window) => window.w; return f(inputs)')).toEqual([]);
		expect(rules('const random = () => 4; return random()')).toEqual([]);
	});
	it('labels and Function used as a type are not references', () => {
		expect(rules('window: for (const a of inputs.list) { continue window; }')).toEqual([]);
		expect(rules('return inputs.f instanceof Function')).toEqual([]);
		expect(rules('return Function("return 1")()')).toEqual(['dom']);
	});
});

describe('unbounded loops', () => {
	it('flags a loop with no way out', () => {
		expect(rules('while (true) { x++; }')).toEqual(['unbounded-loop']);
		expect(rules('while(1) x++;')).toEqual(['unbounded-loop']);
		expect(rules('for (;;) { x++; }')).toEqual(['unbounded-loop']);
		expect(rules('for (let i = 0; ; i++) { x++; }')).toEqual(['unbounded-loop']);
		expect(rules('do { x++; } while (true)')).toEqual(['unbounded-loop']);
	});
	it('accepts the same loops with an exit, and every bounded loop', () => {
		expect(rules('while (true) { if (x > 3) break; x++; }')).toEqual([]);
		expect(rules('for (;;) { return 1; }')).toEqual([]);
		expect(rules('do { if (x) throw new Error("no"); } while (true)')).toEqual([]);
		expect(rules('for (let i = 0; i < 10; i++) { x += i; }')).toEqual([]);
		expect(rules('while (x < 10) x++;')).toEqual([]);
		expect(rules('for (const p of inputs.list) {}')).toEqual([]);
		expect(rules('if (a) {} while (x < 3) { x++; }')).toEqual([]);
	});
	it('reads the exit by structure: only one that leaves THIS loop counts', () => {
		// a break that belongs to an inner loop or a switch does not leave the outer one
		expect(rules('while (true) { for (const a of list) { break; } }')).toEqual(['unbounded-loop']);
		expect(rules('for (;;) { switch (x) { case 1: break; } }')).toEqual(['unbounded-loop']);
		// a return inside a callback returns from the callback
		expect(rules('while (true) { list.forEach((a) => { return a; }); }')).toEqual(['unbounded-loop']);
		// the words in a string or a name are not exits
		expect(rules('while (true) { s = "break"; breakCount++; }')).toEqual(['unbounded-loop']);
		// a labelled break out of the loop is one; a labelled break of an inner block is not
		expect(rules('outer: while (true) { for (;;) { break outer; } }')).toEqual([]);
		expect(rules('while (true) { inner: { break inner; } }')).toEqual(['unbounded-loop']);
		expect(rules('while (!0) { if (x) return; }')).toEqual([]);
	});
});

describe('reporting', () => {
	it('reports line and column in source order', () => {
		const issues = lintScript('let a = 1;\nconst r = Math.random();\nwindow.x = r;');
		expect(issues.map((i) => [i.rule, i.line])).toEqual([
			['nondeterministic', 2],
			['dom', 3]
		]);
		expect(issues[0].col).toBe(11);
		expect(formatLint(issues)).toMatch(/^line 2: Math\.random/);
	});
	it('returns nothing for unparseable source (the compile reports that)', () => {
		expect(lintScript('const s = "unterminated')).toEqual([]);
	});
	it('passes the proposal snippets (§4.3 (d)) clean', () => {
		expect(lintScript('return { allow: dist(inputs.hand, inputs.piece.position) <= inputs.reach };')).toEqual([]);
		expect(lintScript('return { count: Math.min(10, inputs.sizeStart + inputs.sizeStep * (inputs.wave - 1)) };')).toEqual([]);
	});
});
