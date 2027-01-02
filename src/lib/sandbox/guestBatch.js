// WHAT A BATCH MAY SAY, AND WHERE IT RUNS (sandbox/batch.js). A batch is a small function from the scene, run over
// many items. It is maths: numbers in, numbers out. So both halves are made the other way round from the scripts
// guest: nothing is allowed unless this file names it.
//
// THE LANGUAGE (plainText) is a small part of JavaScript: numbers, names, operators, brackets and the words of
// WORDS. No text, no pattern, no `new`, `class`, `this`, `try` or `typeof`, no spread. It is all a
// motion needs, and small enough to check whole: an error cannot be caught, so it always ends the run; and as no
// quote, pattern or template exists, the check reads the text exactly as the engine will. What is compiled is the checked text, its comments gone, never the original.
//
// THE REALM (realmSource), as text that runs in the guest:
//   1. the context is made with BATCH_INTRINSICS only: no Date, no Promise (so nothing here may use `async`), no
//      RegExp, no JSON, no Proxy;
//   2. there is NO host function in it at all (the bridge is never installed);
//   3. it keeps what the item loop needs in its closure, then empties itself: every global but BATCH_GLOBALS is
//      deleted, every built-in object reachable by a member or a prototype loses all its members but `keep`
//      (`constructor` is one that goes), and all of it is frozen;
//   4. the code from the scene is compiled only after that.
// Nothing lasts from one item to the next: no global can be assigned, everything shared is frozen, and `out` is sealed
// and filled again before each item. The same numbers in give the same numbers out, on every device.

/** the engine parts a batch context has (quickjs-emscripten Intrinsics): a part not named here does not exist in it */
export const BATCH_INTRINSICS = Object.freeze({ BaseObjects: true, Eval: true, TypedArrays: true, MapSet: true });

/** the members of the guest's Math: all of the language's but `random` */
export const BATCH_MATH = Object.freeze(
	'E LN10 LN2 LOG10E LOG2E PI SQRT1_2 SQRT2 abs acos acosh asin asinh atan atan2 atanh cbrt ceil clz32 cos cosh exp expm1 floor fround hypot imul log log10 log1p log2 max min pow round sign sin sinh sqrt tan tanh trunc'.split(' ')
);
/** the app's own helpers in the realm */
export const BATCH_HELPERS = Object.freeze(['mix', 'clamp', 'smooth', 'ease', 'hash']);
/** EVERY own name of the realm's global object, nothing else (tests/unit/sandboxBatch.test.js reads it back) */
export const BATCH_GLOBALS = Object.freeze(['Error', 'Infinity', 'Math', 'NaN', 'isFinite', 'isNaN', 'undefined', ...BATCH_HELPERS]);

/** the language's words the text may use */
export const BATCH_WORDS = Object.freeze('const let var if else for while do of break continue return function switch case default true false null'.split(' '));
/** words the text may not use, also not as a member: the rest of the language's, and names that lead to a text, a
 * built-in object or another function's insides. (A name that starts with two underscores is refused too.) */
const REFUSED = new Set(
	(
		'arguments async await catch class debugger delete enum eval export extends finally get implements import in instanceof interface new package private protected public set static super this throw try typeof void with yield ' +
		'name constructor prototype Error'
	).split(' ')
);
/** brackets inside brackets */
const MAX_DEPTH = 40;
/** how often a text may use a sign that can be slow for the engine whatever its numbers are (a member by a number that
 * is not whole, the rest of a division): the engine looks at the clock between steps, not inside one */
const MOST = /** @type {Record<string, number>} */ ({ '[': 16, '%': 32 });
const NUMBER = /(?:0[xX][0-9a-fA-F]+|0[bB][01]+|0[oO][0-7]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)(?![\w$.])/y;
const NAME = /[A-Za-z_$][\w$]*/y;
const SIGN = /[-+*/%=<>!&|^~?:;,.()[\]{}]/y;
const SPACE = /[ \t\r\n]+|\/\/[^\r\n\u2028\u2029]*|\/\*[^]*?\*\//y;
const CLOSES = /** @type {Record<string, string>} */ ({ ')': '(', ']': '[', '}': '{' });

/**
 * Check the scene's text and give it back without its comments (its lines stay where they were), with the names it
 * uses. Brackets must match, so the text cannot close the function it becomes the body of.
 * @param {string} code @returns {{text: string, names: Set<string>} | {error: string, line: number}}
 */
export function plainText(code) {
	const names = new Set();
	/** @type {string[]} */
	const brackets = [];
	/** @type {Record<string, number>} */
	const used = { '[': 0, '%': 0 };
	let text = '';
	let line = 1;
	let at = 0;
	/** @param {RegExp} pattern */
	const next = (pattern) => {
		pattern.lastIndex = at;
		return pattern.exec(code)?.[0] ?? '';
	};
	const no = (/** @type {string} */ error) => ({ error, line });
	while (at < code.length) {
		const space = next(SPACE);
		if (space) {
			const breaks = space.split('\n').length - 1;
			text += '\n'.repeat(breaks) || ' ';
			line += breaks;
			at += space.length;
			continue;
		}
		const name = next(NAME);
		if (name && (REFUSED.has(name) || name.startsWith('__'))) return no('"' + name + '" is not available here');
		const token = name || next(NUMBER) || next(SIGN);
		if (!token) return no(/["'`]/.test(code[at]) ? 'texts are not available here, only numbers' : 'cannot read "' + code.slice(at, at + 8) + '"');
		if (name) names.add(name);
		else if ('([{'.includes(token)) {
			if (brackets.push(token) > MAX_DEPTH) return no('too many brackets inside brackets');
		} else if (CLOSES[token] && brackets.pop() !== CLOSES[token]) return no('"' + token + '" closes nothing');
		if (token in used && ++used[token] > MOST[token]) return no('"' + token + '" more than ' + MOST[token] + ' times');
		// `<!--` and `-->` start a comment for the engine, not for this check: apart they are the signs they look like
		if ((token === '>' && text.endsWith('--')) || (token === '!' && text.endsWith('<'))) text += ' ';
		if (token === '.' && code.startsWith('..', at + 1)) return no('"..." is not available here');
		text += token;
		at += token.length;
	}
	return brackets.length ? no('"' + brackets.pop() + '" is not closed') : { text, names };
}

/** names a column or a parameter cannot have besides: what the realm or the item function already names */
const TAKEN = new Set([...REFUSED, ...BATCH_WORDS, ...BATCH_GLOBALS, 'index', 'count', 'out']);
/** can this be a column's or a parameter's name? It becomes a variable in the item function. @param {unknown} name */
export const batchName = (name) => typeof name === 'string' && /^[a-zA-Z][a-zA-Z0-9]{0,23}$/.test(name) && !TAKEN.has(name);

/** the names the item function is called with, in order @param {string[]} inputs @param {string[]} params */
const argNames = (inputs, params) => ['index', 'count', ...inputs, ...params, 'out'];

/**
 * The realm's own source. Its value is `make(item, inBuffers..., outBuffer) -> run(params...)`. Only names that passed
 * batchName and finite numbers go into the text.
 *
 * Only what the scene's text names costs time in each item: an input it does not name (`given` holds those it does) is
 * no argument, and an output it does not name (`set` holds those it does) is not a member of `out`: its column is
 * filled once, here.
 * @param {{items: number, inputs: string[], params: string[], outputs: [string, string | number][], given: string[], set: string[]}} shape
 */
export function realmSource({ items, inputs, params, outputs, given, set }) {
	const row = outputs.length;
	const at = outputs.map(([name, from], i) => ({ name, from, i })).filter((o) => set.includes(o.name));
	const start = (/** @type {string | number} */ from) => (typeof from === 'number' ? '(' + from + ')' : 'i_' + from + '[i]');
	return `(function () {
	'use strict';
	const G = globalThis;
	const F32 = Float32Array;
	const { getOwnPropertyDescriptor, defineProperty, getPrototypeOf, setPrototypeOf, freeze, seal, isFrozen } = Object;
	const ownKeys = Reflect.ownKeys;
	const { floor, imul } = Math;
	const iterator = Symbol.iterator;
	const bare = (o) => setPrototypeOf(o, null);

	// ---- the helpers: plain arithmetic, the same on every device
	const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
	const mix = (a, b, t) => a + (b - a) * t;
	const smooth = (t) => ((t = clamp(t)), t * t * (3 - 2 * t));
	const ease = (t) => ((t = clamp(t)), t < 0.5 ? 4 * t * t * t : 1 - 4 * (1 - t) * (1 - t) * (1 - t));
	const hash = (a, b = 0) => {
		let h = imul(floor(a * 4096) ^ 0x9e3779b9, 0x85ebca6b) ^ imul(floor(b * 4096) + 0x7f4a7c15, 0xc2b2ae35);
		h = imul(h ^ (h >>> 15), 0x2c1b3c6d);
		h = imul(h ^ (h >>> 12), 0x297a2d39);
		return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
	};
	const helpers = bare({ ${BATCH_HELPERS.join(', ')} });

	// ---- everything reachable: from the global by members and prototypes, and what only syntax reaches
	const seen = new Set();
	const queue = [];
	const push = (v) => {
		if (((typeof v === 'object' && v !== null) || typeof v === 'function') && v !== G && !seen.has(v)) {
			seen.add(v);
			queue.push(v);
		}
	};
	const visit = (o) => {
		push(getPrototypeOf(o));
		for (const k of ownKeys(o)) {
			const d = getOwnPropertyDescriptor(o, k);
			push(d.value);
			push(d.get);
			push(d.set);
		}
	};
	for (const v of [function* () {}, (function* () {})(), [][iterator](), ''[iterator](), Iterator.from(bare({ next() {} })), [].values().map((x) => x), 1n, (function () { return arguments; })()]) {
		push(v);
		if (typeof v === 'bigint') push(getPrototypeOf(v));
	}
	for (const v of [clamp, mix, smooth, ease, hash]) push(v);
	visit(G);
	while (queue.length) visit(queue.pop());

	// ---- the members that stay, by object
	const keep = new Map([
		[Array.prototype, [iterator]], // const [a, b] = pair
		[getPrototypeOf([][iterator]()), ['next']],
		[Error, ['prototype']],
		[Error.prototype, ['name', 'message']],
		[Math, ${JSON.stringify(BATCH_MATH)}]
	]);
	for (const E of [TypeError, RangeError, ReferenceError, SyntaxError, InternalError]) keep.set(E.prototype, ['name', 'message']);
	const globals = ${JSON.stringify(BATCH_GLOBALS)};
	const has = (list, k) => {
		for (let i = 0; i < list.length; i++) if (list[i] === k) return true;
		return false;
	};
	const all = [...seen];
	const lists = [];
	for (let i = 0; i < all.length; i++) lists[i] = keep.get(all[i]) || [];
	for (let i = 0; i < all.length; i++) {
		const keys = ownKeys(all[i]);
		for (let k = 0; k < keys.length; k++) {
			if (has(lists[i], keys[k])) continue;
			const d = getOwnPropertyDescriptor(all[i], keys[k]);
			if (d.configurable) delete all[i][keys[k]];
			else if (d.writable && typeof d.value !== 'number') all[i][keys[k]] = undefined; // a constructor's own 'prototype'
		}
	}
	const names = ownKeys(G);
	for (let i = 0; i < names.length; i++) if (!has(globals, names[i])) delete G[names[i]];
	for (const k in helpers) defineProperty(G, k, bare({ value: helpers[k], writable: false, enumerable: false, configurable: false }));
	for (let i = 0; i < all.length; i++) freeze(all[i]);
	freeze(G);

	// ---- the item loop: syntax only from here on, the realm is empty
	return function make(item, ${[...inputs.map((n) => 'b_' + n), 'bytes'].join(', ')}) {
		${inputs.map((n) => `const i_${n} = new F32(b_${n});`).join(' ')}
		const o = new F32(bytes);
		for (let i = 0; i < ${items}; i++) {
			${outputs.map(([, from], i) => `o[i * ${row} + ${i}] = ${start(from)};`).join(' ')}
		}
		const out = seal(bare({ ${set.map((n) => n + ': 0').join(', ')} }));
		return function run(${params.map((n) => 'p_' + n).join(', ')}) {
			for (let i = 0, k = 0; i < ${items}; i++, k += ${row}) {
				${at.map((o) => `out.${o.name} = ${start(o.from)};`).join(' ')}
				item(i, ${items}, ${[...given.map((n) => `i_${n}[i]`), ...params.map((n) => 'p_' + n), 'out'].join(', ')});
				${at.map((o) => `o[k + ${o.i}] = out.${o.name};`).join(' ')}
			}
		};
	};
})()`;
}

/**
 * The item function. `body` is what plainText gave back (with the loop guard in it): its brackets match, so all of it
 * is inside this one function and there is nowhere outside to keep a value. It starts on line 2.
 * @param {string} body @param {string[]} given the inputs it names @param {string[]} params
 */
export const itemSource = (body, given, params) => '(function (' + argNames(given, params).join(', ') + ") { 'use strict';\n" + body + '\n})';
