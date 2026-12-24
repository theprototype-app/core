// api.sandbox.batch: a small function from the scene, run over many items (sandbox/batch.js, guestBatch.js). What it may
// say, what its realm holds, that it gives every item's numbers or none, and that every limit stops it.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { loadSandbox, foreignSettled, foreignSlots, foreignFrame, resumeForeign, removeSlots, keepRemoved, setDeniedCheck, holdForeign, OVERRUNS_TO_PAUSE } from '../../src/lib/sandbox/engine.js';
import { Batch, openBatch, openBatches, BATCH_SLOT, MAX_BATCHES, MAX_CODE, MAX_ITEMS, MAX_CELLS, MAX_COLUMNS } from '../../src/lib/sandbox/batch.js';
import { BATCH_GLOBALS, BATCH_INTRINSICS, BATCH_MATH, batchName, plainText, realmSource, itemSource } from '../../src/lib/sandbox/guestBatch.js';
import { madeHereDebug, noteKitCode, isMadeHere, markMadeHere, denyCodes, isDenied } from '../../src/lib/sandbox/madeHere.js';
import { sdkSandbox } from '../../src/lib/sdk/sandbox.js';
import { frameExact } from '../../src/lib/recording/recordingStores.js';
import { runSceneClearHandlers } from '../../src/lib/moduleSDK.js';

/** @type {Batch[]} */
let made = [];
beforeAll(async () => {
	await loadSandbox();
});
beforeEach(() => {
	madeHereDebug.reset();
	for (const s of foreignSlots()) resumeForeign(s.key);
});
afterEach(() => {
	for (const b of made) b.dispose();
	made = [];
	runSceneClearHandlers(); // forgets the texts that hit a limit
});

const N = 50;
const Y = Float32Array.from({ length: N }, (_, i) => i / 10);
/** @param {string} code @param {Partial<import('../../src/lib/sandbox/batch.js').BatchSpec>} [more] */
function open(code, more = {}) {
	const b = new Batch({ code, items: N, input: { y: Y }, params: ['t'], output: { x: 0, up: 'y' }, ...more });
	made.push(b);
	return b;
}
/** past the loading of the engine and the start; the first answer @param {Batch} b @param {Record<string, number>} [p] */
async function first(b, p = { t: 0 }) {
	foreignFrame();
	let r = b.run(p);
	for (let i = 0; i < 6 && b.state === 'loading'; i++) {
		await foreignSettled();
		foreignFrame();
		r = b.run(p);
	}
	return r;
}
/** the reason a text is off @param {string} code */
async function why(code) {
	const b = open(code);
	const r = await first(b);
	expect(r).toBe(null);
	expect(b.state).toBe('off');
	expect(b.reason).not.toBe('');
	expect(b.reason.length).toBeLessThanOrEqual(160);
	expect(b.reason).not.toMatch(/\n/);
	return b.reason;
}

describe('a run', () => {
	it('gives every item its row; what the text does not set keeps its default', async () => {
		const b = open('out.x = y * 2 + t + index;');
		const r = /** @type {Float32Array} */ (await first(b, { t: 3 }));
		expect(b.state).toBe('ready');
		expect(b.columns).toEqual(['x', 'up']);
		expect(r.length).toBe(N * 2);
		for (let i = 0; i < N; i++) {
			expect(r[i * 2]).toBeCloseTo(Y[i] * 2 + 3 + i, 4);
			expect(r[i * 2 + 1]).toBe(Y[i]);
		}
	});
	it('out starts from the defaults for each item, never from the item before', async () => {
		const b = open('if (index === 0) { out.x = 9; out.up = 9; }');
		const r = /** @type {Float32Array} */ (await first(b));
		expect(Array.from(r.slice(0, 4))).toEqual([9, 9, 0, Y[1]]);
	});
	it('is a function of its numbers: the same twice, in any order, in a new batch', async () => {
		const code = 'const k = ease(clamp(t * 2 - hash(index, 7)));\nout.x = Math.sin(index + k) * mix(y, count, smooth(k)) + Math.pow(1.7, k);';
		const a = open(code);
		const b = open(code);
		await first(a);
		await first(b);
		const at = (/** @type {Batch} */ x, /** @type {number} */ t) => Array.from(/** @type {Float32Array} */ (x.run({ t })));
		const one = at(a, 0.3);
		at(a, 0.9);
		at(b, 0.1);
		expect(at(a, 0.3)).toEqual(one);
		expect(at(b, 0.3)).toEqual(one);
	});
	it('the helpers: in range, and hash is spread out', async () => {
		const b = open('out.x = hash(index); out.up = clamp(y - 1) + mix(2, 4, 0.5) + smooth(0.5) + ease(0.5);');
		const r = /** @type {Float32Array} */ (await first(b));
		const h = Array.from({ length: N }, (_, i) => r[i * 2]);
		expect(new Set(h).size).toBe(N);
		expect(Math.min(...h)).toBeGreaterThanOrEqual(0);
		expect(Math.max(...h)).toBeLessThan(1);
		expect(h.reduce((s, v) => s + v, 0) / N).toBeGreaterThan(0.3);
		expect(r[1]).toBe(4);
	});
	it('the same parameters run nothing again; a wrong parameter is the caller\'s error', async () => {
		const b = open('out.x = t;');
		const r = await first(b, { t: 1 });
		expect(b.run({ t: 1 })).toBe(r);
		expect(() => b.run({})).toThrow(/param t/);
		expect(() => b.run({ t: NaN })).toThrow(/param t/);
	});
	it('comments are fine, and an error names its line', async () => {
		expect(await first(open("// it's \"text\"\n/* `more`\n*/ out.x = 4; // 5n"))).not.toBe(null);
		expect(await why('out.x = 1;\n\nout.x = nope;')).toBe("ReferenceError: 'nope' is not defined (line 3)");
	});
});

describe('the language', () => {
	it.each([
		['a text', 'out.x = "a";'],
		['a template', 'out.x = `a`;'],
		['a big number', 'out.x = 12n;'],
		['a hex big number', 'out.x = 0xfn;'],
		['spread', 'const a = [1]; const b = [...a];'],
		['typeof', 'out.x = typeof y;'],
		['in', 'for (const k in out) {}'],
		['new', 'new Array(5);'],
		['this', 'out.x = this;'],
		['class', 'class A {}'],
		['try', 'try { nope(); } catch (e) {}'],
		['throw', 'throw 1;'],
		['async', '(async () => {})();'],
		['await', 'await y;'],
		['yield', 'function* g() { yield 1; }'],
		['import', 'import("x");'],
		['eval', 'eval(1);'],
		['arguments', 'arguments[0] = 1;'],
		['with', 'with (out) {}'],
		['debugger', 'debugger;'],
		['constructor', 'out.constructor;'],
		['a constructor chain', '(() => 0).constructor.constructor;'],
		['prototype', 'const f = function () {}; f.prototype.x = 1;'],
		['__proto__', 'out.__proto__;'],
		['the guard\'s counter', '__lg = 0;'],
		['Error', 'Error(1);'],
		['name', 'mix.name;'],
		['an escaped word', 'out.x = \\u0061sync;'],
		['a letter outside ASCII', 'const \u00e9 = 1;'],
		['a hidden character', 'out.x\u200b = 1;'],
		['a private name', '#a;']
	])('refuses %s before anything runs', (_, code) => {
		expect(plainText(code)).toHaveProperty('error');
		const b = open(code);
		expect(b.state).toBe('off');
		expect(b.run({ t: 0 })).toBe(null);
	});
	it.each(['}', '}, function () {', '}}, { item() {', '} [y] = function () {', '}); (function () {', '(', ')', '(]', '{', '/* }', '// \n }'])('text that closes or opens too much is refused: %j', (code) => {
		expect(plainText(code)).toHaveProperty('error');
	});
	it('what is compiled is the checked text: comments out, lines kept, `//` ends where a line ends for the engine', () => {
		expect(plainText('a /* x\ny */ = 1; // z\nb')).toEqual({ text: 'a \n = 1;  \nb', names: new Set(['a', 'b']) });
		expect(plainText('// a\u2028 "x"')).toHaveProperty('error');
		expect(plainText('1.5e-3 + .5 + 0x1F + 0b1 + 2.;')).toHaveProperty('text');
		for (const bad of ['1a', '1.2.3', '0x', '1..a', '3in']) expect(plainText(bad)).toHaveProperty('error');
	});
	it('what the engine takes for a comment is none here: a text cannot hide a bracket and close its own function', async () => {
		const hidden = ['<!-- ( {\n})\nlet s = 0;\n(function (index, count, y, t, out) {\ns = s + 1; out.x = s;\n<!-- } )', 'out.x = 1;\n--> ( {\n})\n(function () {\n--> } )'];
		for (const code of hidden) {
			const read = /** @type {any} */ (plainText(code));
			expect('error' in read || !/<!--|-->/.test(read.text)).toBe(true);
			expect(await first(open(code))).toBe(null);
		}
		const b = open('let i = 3; let n = 0; while (i-->0) { n = n + 1; } out.x = n;');
		expect((await first(b))?.[0]).toBe(3);
	});
	it('signs the engine can be slow with: a few only, and at most they are still quick', async () => {
		expect(plainText('y%2;'.repeat(33))).toHaveProperty('error');
		expect(plainText('const o = 1;' + 'o[1];'.repeat(17))).toHaveProperty('error');
		for (const code of ['let a = 1.7976931348623157e308; const o = [1]; for (;;) { ' + 'o[a]; '.repeat(15) + '}', 'const a = 1.7976931348623157e308, m = 3.1e-308; for (;;) { ' + 'a%m; '.repeat(32) + '}']) {
			const b = open(code);
			let most = 0;
			for (let i = 0; i < 6 && b.state !== 'off'; i++) {
				await foreignSettled();
				foreignFrame();
				const t = performance.now();
				b.run({ t: 0 });
				most = Math.max(most, performance.now() - t);
			}
			expect(b.state).toBe('off');
			expect(most).toBeLessThan(1500);
			resumeForeign(BATCH_SLOT);
		}
	});
	it('a pattern is no part of the engine', async () => {
		expect(await why('out.x = /a/;')).toMatch(/SyntaxError/);
	});
	it('names of columns become variables: only plain ones', () => {
		for (const n of ['x', 'rx', 'seed2', 'camelCase']) expect(batchName(n)).toBe(true);
		for (const n of ['', '2x', 'a b', 'a;b', 'a\n', '_a', '__lg', 'constructor', 'name', 'out', 'index', 'count', 'if', 'await', 'Math', 'mix', 'x'.repeat(25), 5, null, ['x']]) expect(batchName(n)).toBe(false);
	});
});

describe('the realm', () => {
	/** a realm by itself, so a test may ask it what the language above cannot: `ask` runs as code with no rules */
	async function realm() {
		const wasm = await newQuickJSWASMModuleFromVariant(variant);
		const vm = wasm.newRuntime().newContext({ intrinsics: BATCH_INTRINSICS });
		const shape = { items: 2, inputs: ['y'], params: ['t'], outputs: /** @type {[string, string | number][]} */ ([['x', 0], ['up', 'y']]), given: ['y'], set: ['x', 'up'] };
		vm.unwrapResult(vm.evalCode(realmSource(shape)));
		return (/** @type {string} */ code) => {
			const r = vm.evalCode(code);
			const h = r.error ?? r.value;
			const out = vm.dump(h);
			h.dispose();
			return r.error ? 'threw ' + (out?.name ?? out) : out;
		};
	}
	it('its global object holds exactly BATCH_GLOBALS, and cannot change', async () => {
		const wasm = await newQuickJSWASMModuleFromVariant(variant);
		const vm = wasm.newRuntime().newContext({ intrinsics: BATCH_INTRINSICS });
		// the ways to ask go with the rest: taken before
		vm.unwrapResult(vm.evalCode('const ask = Reflect.ownKeys, G = globalThis, frozen = Object.isFrozen, M = Math;'));
		vm.unwrapResult(vm.evalCode(realmSource({ items: 1, inputs: [], params: [], outputs: [['x', 0]], given: [], set: [] })));
		const dump = (/** @type {string} */ code) => vm.dump(vm.unwrapResult(vm.evalCode(code)));
		expect(dump('ask(G)').map(String).sort()).toEqual([...BATCH_GLOBALS].sort());
		expect(dump('frozen(G)')).toBe(true);
		expect(dump('ask(M)').sort()).toEqual([...BATCH_MATH].sort());
		expect(dump('[ask([].__proto__ ?? []), ask(mix), ask(M.sin)]')).toEqual([['length'], [], []]);
	});
	it.each(['Date', 'performance', 'setTimeout', 'setInterval', 'queueMicrotask', 'Promise', 'fetch', 'console', 'window', 'self', 'document', 'globalThis', 'Function', 'eval', 'Object', 'Reflect', 'Proxy', 'Symbol', 'Array', 'Map', 'WeakRef', 'JSON', 'RegExp', 'String', 'BigInt', 'ArrayBuffer', 'Float32Array', 'SharedArrayBuffer', 'Atomics', '__host', '__bridge', '__tag', 'std', 'os'])('%s does not exist', async (name) => {
		const ask = await realm();
		expect(ask('typeof ' + name)).toBe('undefined');
	});
	it('no literal leads to a built-in: every member is gone, and nothing can be added', async () => {
		const ask = await realm();
		for (const v of ['({})', '[]', '"a"', '1', 'true', '1n', '(() => 0)', '(function () {})', '(function* () {})', '(function* () {})()', '(class {})', 'Error("a")', 'mix', 'Math', 'Math.sin'])
			for (const m of ['constructor', 'toString', 'valueOf', '__proto__', '__defineGetter__', 'call', 'apply', 'bind', 'next', 'then', 'map'])
				expect(ask(`(${v})["${m}"] === undefined`), v + '.' + m).toBe(true);
		expect(ask('Math.random')).toBe(undefined);
		for (const code of ['Math.x = 1', 'mix.x = 1', 'Math.sin = 1', 'mix = 1', 'made = 1', 'Error.x = 1', 'delete Math.sin']) expect(ask('"use strict";' + code), code).toBe('threw ' + (code === 'made = 1' ? 'ReferenceError' : 'TypeError'));
		expect(ask('(() => { try { null.x } catch (e) { return e.constructor === undefined && e.__proto__ === undefined } })()')).toBe(true);
		expect(ask('const [a, b] = [1, 2]; a + b')).toBe(3);
	});
	it('the item function is strict and gets numbers and `out` only', () => {
		expect(itemSource('BODY', ['y'], ['t'])).toBe("(function (index, count, y, t, out) { 'use strict';\nBODY\n})");
	});
});

describe('limits', () => {
	it.each([
		['an endless loop', 'for (;;) {}', /loop limit/],
		['an endless loop in a value', 'const v = { valueOf() { while (true) {} } }; out.x = v;', /loop limit/],
		['deep recursion', 'const f = () => f() + 1; f();', /stack overflow/],
		['growing without end', 'const a = []; let i = 0; while (true) { a[i++] = { i }; }', /memory/],
		['nested without end', 'let a = []; while (true) { a = [a]; }', /memory/],
		['a huge array', 'let a = []; a[0] = 1; while (true) { a[a.length] = a.length; }', /memory/],
		['NaN', 'out.x = 0 / 0;', /^out\.x is not a usable number \(item 0\)$/],
		['Infinity', 'if (index === 3) { out.up = 1 / 0; }', /^out\.up is not a usable number \(item 3\)$/],
		['a number too large', 'out.x = 2e6;', /usable/],
		['nothing', 'out.x = undefined;', /usable/],
		['an object', 'out.x = [1];', /TypeError/],
		['a column that is not there', 'out.z = 1;', /not extensible/],
		['a write to a helper', 'mix = 1;', /read-only/],
		['no code', ' // later', /no code/],
		['too much code', '1;'.repeat(MAX_CODE), /longer than/]
	])('%s: off, with the reason', async (_, code, reason) => {
		expect(await why(/** @type {string} */ (code))).toMatch(/** @type {RegExp} */ (reason));
		expect(foreignSlots().every((s) => !s.paused)).toBe(true); // it ended itself, no other code
	});
	it('a branching recursion runs into the time limit, once: a new batch of the same text does not try again', async () => {
		const code = 'const f = (d) => (d > 0 ? f(d - 1) + f(d - 1) : 1); out.x = f(60);';
		const t0 = performance.now();
		expect(await why(code)).toMatch(/took longer than 250 ms/);
		expect(performance.now() - t0).toBeLessThan(1500);
		const t1 = performance.now();
		const again = open(code);
		expect([again.state, again.run({ t: 0 })]).toEqual(['off', null]);
		expect(performance.now() - t1).toBeLessThan(50);
	});
	it('long lines and many small steps stop at the time limit too', async () => {
		const long = 'y * '.repeat(900) + 'y';
		for (const code of [`for (let i = 0; i < 900000; i++) { out.x = ${long}; }`, 'let a = []; for (let i = 0; i < 900000; i++) { a.length = 24000; a.length = 0; }', 'for (let i = 0; i < 900000; i++) { const f = function () {}; }']) {
			const b = open(code);
			let most = 0;
			for (let i = 0; i < 6 && b.state !== 'off'; i++) {
				await foreignSettled();
				foreignFrame();
				const t = performance.now();
				b.run({ t: 0 });
				most = Math.max(most, performance.now() - t);
			}
			expect(b.state).toBe('off');
			expect(most).toBeLessThan(700);
			resumeForeign(BATCH_SLOT);
		}
	});
	it('a text that is fine at first and not later: off from then on, and never part of a result', async () => {
		const b = open('if (t > 0.5 && index === 40) { out.x = 0 / 0; } else { out.x = t; }');
		expect(await first(b, { t: 0 })).not.toBe(null);
		expect(b.run({ t: 0.6 })).toBe(null);
		expect(b.state).toBe('off');
		expect(b.run({ t: 0 })).toBe(null);
	});
	it('many batches that never end: together they stop within the frame limit, not one after the other', async () => {
		const all = Array.from({ length: MAX_BATCHES }, (_, i) => open(`const f = (d) => (d > 0 ? f(d - 1) + f(d - 1) : ${i}); out.x = f(60);`));
		for (let i = 0; i < 40 && all.some((b) => b.state === 'loading'); i++) {
			await foreignSettled();
			foreignFrame();
			for (const b of all) b.run({ t: 0 });
			if (all.some((b) => b.state === 'off')) break;
		}
		// the frame in which the first one ran out of time: no other ran
		expect(all.filter((b) => b.state === 'off').length).toBe(1);
		for (let i = 0; i < 5; i++) {
			foreignFrame();
			const t = performance.now();
			for (const b of all) b.run({ t: 0 });
			expect(performance.now() - t).toBeLessThan(700);
		}
		expect(foreignSlots().find((s) => s.key === BATCH_SLOT)?.paused).toBe(true);
		expect(all.every((b) => b.state === 'off' || b.state === 'paused')).toBe(true);
	});
	it('one greedy text leaves the batch beside it running', async () => {
		const good = open('out.x = t;');
		await first(good);
		await why('const a = []; let i = 0; while (true) { a[i++] = [i]; }');
		foreignFrame(); // on a slow machine the greedy one used this frame up: the other runs in the next
		expect(/** @type {Float32Array} */ (good.run({ t: 0.25 }))[0]).toBe(0.25);
	});
	it('a wrong call is an error of the caller', () => {
		const spec = { code: 'out.x = 1;', items: 2, output: { x: 0 } };
		const bad = (/** @type {any} */ more) => () => new Batch({ ...spec, ...more });
		expect(() => new Batch(/** @type {any} */ (undefined))).toThrow(TypeError);
		for (const more of [{ code: 5 }, { items: 0 }, { items: 1.5 }, { items: MAX_ITEMS + 1 }, { output: {} }, { output: { x: NaN } }, { output: { x: 'nope' } }, { output: { 'a;b': 0 } }, { input: { a: [1] } }, { input: { a: [1, NaN] } }, { input: { t: [1, 2] }, params: ['t'] }, { params: ['a', 'a'] }, { params: Array.from({ length: MAX_COLUMNS + 1 }, (_, i) => 'p' + i) }]) expect(bad(more), JSON.stringify(more)).toThrow(TypeError);
		const wide = Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['c' + i, new Float32Array(MAX_ITEMS)]));
		expect(bad({ items: MAX_ITEMS, input: wide, output: { a: 0, b: 0, c: 0, d: 0, e: 0, f: 0 } })).toThrow(String(MAX_CELLS));
		expect(openBatches()).toBe(0);
	});
	it('at most MAX_BATCHES are open; a refused one gives its registry entry back', () => {
		for (let i = 0; i < MAX_BATCHES; i++) open('out.x = 1;');
		let released = 0;
		expect(() => openBatch({ code: 'out.x = 1;', items: 1, output: { x: 0 } }, () => released++)).toThrow(/at most/);
		expect(released).toBe(1);
	});
});

describe('the rules for code from elsewhere', () => {
	it('runs in the engine of the batches, also when it was written here; it does not become code made here', async () => {
		const code = 'out.x = 31;';
		await first(open(code));
		expect(foreignSlots().some((s) => s.key === BATCH_SLOT)).toBe(true);
		expect(isMadeHere(code)).toBe(false);
		markMadeHere(code); // met as foreign on this page: saving it unchanged does not make it mine
		expect(isMadeHere(code)).toBe(false);
	});
	it('a slot over its frame budget is paused, the batch says so, and Resume brings it back', async () => {
		const b = open('let s = 0; for (let i = 0; i < 9000; i++) { s = s + Math.sqrt(i); } out.x = t + s * 0;');
		await first(b);
		const slot = () => foreignSlots().find((s) => s.key === BATCH_SLOT);
		for (let i = 1; i <= OVERRUNS_TO_PAUSE + 1 && !slot()?.paused; i++) {
			b.run({ t: i });
			foreignFrame();
		}
		expect(slot()?.paused).toBe(true);
		expect(b.run({ t: 99 })).toBe(null);
		expect([b.state, b.reason]).toEqual(['paused', 'Item code was paused: it used too much time']);
		resumeForeign(BATCH_SLOT);
		expect(b.run({ t: 99 })).not.toBe(null);
		expect(b.state).toBe('ready');
	});
	it('a video made frame by frame waits for a slow text: no pause, the picture stays', async () => {
		const b = open('let s = 0; for (let i = 0; i < 9000; i++) { s = s + Math.sqrt(i); } out.x = t + s * 0;');
		await first(b);
		frameExact.set(true);
		try {
			for (let i = 1; i <= OVERRUNS_TO_PAUSE + 3; i++) {
				expect(b.run({ t: i })?.[0]).toBe(i);
				foreignFrame();
			}
			expect(foreignSlots().find((s) => s.key === BATCH_SLOT)?.paused).toBe(false);
			expect((await first(open('for (;;) {}')))).toBe(null); // the limit of one call holds
		} finally {
			frameExact.set(false);
		}
	});
	it('a video frame waits for several slow batches together', async () => {
		const slow = (/** @type {number} */ n) => 'let s = ' + n + '; for (let i = 0; i < 9000; i++) { s = s + Math.sqrt(i); } out.x = t + s * 0;';
		const all = [1, 2, 3, 4, 5, 6].map((n) => open(slow(n)));
		frameExact.set(true);
		try {
			for (const b of all) await first(b);
			const t = performance.now();
			let i = 1;
			for (; performance.now() - t < 600; i++) for (const b of all) expect([b.run({ t: i })?.[0], b.state, b.reason]).toEqual([i, 'ready', '']);
		} finally {
			frameExact.set(false);
		}
	});
	it('0 and -0 are two parameters', async () => {
		const b = open('out.x = Math.atan2(0, t);');
		expect((await first(b, { t: 0 }))?.[0]).toBe(0);
		expect(b.run({ t: -0 })?.[0]).toBeCloseTo(Math.PI);
	});
	it('a scene cleared while the first batch loads closes that batch', async () => {
		const { sandbox } = sdkSandbox(/** @type {any} */ ({ onDispose: () => () => {} }));
		const coming = sandbox.batch({ code: 'out.x = 1;', items: 2, output: { x: 0 } });
		runSceneClearHandlers();
		expect((await coming).state).toBe('closed');
	});
	it('waits while the library check runs, and stops when its text is removed', async () => {
		const code = 'out.x = t + 77;';
		const b = open(code);
		await first(b);
		/** @type {() => void} */
		let done = () => {};
		const held = holdForeign(new Promise((r) => (done = () => r(undefined))));
		expect([b.run({ t: 1 }), b.state]).toEqual([null, 'paused']);
		done();
		await held;
		expect(b.run({ t: 1 })).not.toBe(null);
		setDeniedCheck(isDenied);
		denyCodes([code]);
		expect([b.run({ t: 1 }), b.state]).toEqual([null, 'paused']); // the same parameters: not even the last answer
		expect(b.reason).toMatch(/removed/);
		const again = open(code);
		expect([await first(again), again.state]).toEqual([null, 'paused']);
	});
	it("an installed kit's text stops with its kit", async () => {
		const code = 'out.x = t + 78;';
		noteKitCode([code], 'kitA', 'Kit A');
		const b = open(code);
		expect(await first(b)).not.toBe(null);
		removeSlots(['kit:kitA']);
		expect([b.run({ t: 2 }), b.state]).toEqual([null, 'paused']);
		keepRemoved();
		expect(b.run({ t: 2 })).not.toBe(null);
	});
});

describe('the end', () => {
	it('dispose frees it, twice is fine, and it answers null', async () => {
		let released = 0;
		const b = openBatch({ code: 'out.x = 1;', items: 2, output: { x: 0 } }, () => released++);
		await first(b, {});
		const before = openBatches();
		b.dispose();
		b.dispose();
		expect([openBatches(), b.state, b.run()]).toEqual([before - 1, 'closed', null]);
		expect(released).toBeGreaterThan(0);
	});
	it('a cleared scene closes them all', () => {
		const b = open('out.x = 1;');
		runSceneClearHandlers();
		expect([openBatches(), b.state]).toEqual([0, 'closed']);
	});
	it('opening and closing many leaves the engine with room', async () => {
		for (let i = 0; i < 150; i++) {
			resumeForeign(BATCH_SLOT); // this row is about room, not time: a loaded machine can pause the slot
			const b = open('out.x = t;', { items: 4000, input: { y: new Float32Array(4000) } });
			expect(await first(b), i + ' ' + b.reason).not.toBe(null);
			b.dispose();
		}
	}, 60000);
});
