import { describe, it, expect, beforeAll } from 'vitest';
import { loadSandbox, newGuest, ownFunction, ownValue, foreignPlay, foreignSettled } from '../../src/lib/sandbox/engine.js';
import { compileInGuest, runValueInGuest, scriptGuestForTest } from '../../src/lib/sandbox/scripts.js';
import { runPanelScriptInGuest } from '../../src/lib/sandbox/panels.js';
import { renderCustomInGuest } from '../../src/lib/sandbox/hud.js';
import { createBehaviourSim } from './sim/behaviourSim.js';
import { resolveEvent } from '../../src/lib/behaviours/events.js';
import { problems } from '../../src/lib/behaviours/define.js';
import { markMadeHere } from '../../src/lib/sandbox/madeHere.js';

// Scene code names the host members it calls (an op, a kit piece and call, a context member, an api
// call). Every such name is answered from the table the app built and from nothing else: a name that
// every JavaScript object has (`constructor`, `toString`, ...) is refused like any unknown name, and a
// host function reaches scene code only when the app meant it to.

/** names every object answers to without owning them */
const INHERITED = [
	'constructor',
	'__proto__',
	'prototype',
	'toString',
	'toLocaleString',
	'valueOf',
	'hasOwnProperty',
	'isPrototypeOf',
	'propertyIsEnumerable',
	'__defineGetter__',
	'__defineSetter__',
	'__lookupGetter__',
	'__lookupSetter__'
];

/** a prelude with one entry: run `code` (a function body) and answer `{ok, v}` or `{ok: false, m}` */
const PROBE_PRELUDE = String.raw`
Object.defineProperty(globalThis, '__probe', {
	value: (json) => {
		const [code] = __bridge.decode(json);
		try {
			return __bridge.encode({ ok: true, v: new Function(code)() });
		} catch (e) {
			return __bridge.encode({ ok: false, m: String(e && e.message) });
		}
	}
});
`;

beforeAll(async () => {
	await loadSandbox();
});

describe('the lookup rule', () => {
	it('answers own data functions only', () => {
		const table = { run: () => 1, n: 2 };
		Object.defineProperty(table, 'got', { get: () => () => 1, enumerable: true });
		expect(typeof ownFunction(table, 'run')).toBe('function');
		expect(ownFunction(table, 'n')).toBe(null);
		expect(ownFunction(table, 'got')).toBe(null); // an accessor is never read
		expect(ownFunction(table, 'missing')).toBe(null);
		for (const name of INHERITED) expect(ownFunction(table, name), name).toBe(null);
		expect(ownFunction(table, /** @type {any} */ (7))).toBe(null);
		expect(ownFunction(null, 'run')).toBe(null);
		expect(ownValue(table, 'n')).toBe(2);
		for (const name of INHERITED) expect(ownValue(table, name), name).toBe(undefined);
	});

	it('refuses the three names even when a table owns them', () => {
		const table = Object.create(null);
		for (const name of ['constructor', '__proto__', 'prototype']) Object.defineProperty(table, name, { value: () => 1, enumerable: true });
		for (const name of ['constructor', '__proto__', 'prototype']) {
			expect(ownFunction(table, name), name).toBe(null);
			expect(ownValue(table, name), name).toBe(undefined);
		}
	});
});

describe('the engine: ops and host functions', () => {
	/** @param {Record<string, any>} ops */
	const guestWith = (ops) => /** @type {NonNullable<ReturnType<typeof newGuest>>} */ (newGuest(ops, [PROBE_PRELUDE]));
	/** @param {any} g @param {string} code */
	const probe = (g, code) => g.callEntry('__probe', code);

	it('an op name every object has is refused like an unknown op', () => {
		const g = guestWith({ ping: () => 'pong' });
		expect(probe(g, `return __bridge.call('ping')`)).toEqual({ ok: true, v: 'pong' });
		for (const name of [...INHERITED, 'nope']) {
			const out = probe(g, `return typeof __bridge.call(${JSON.stringify(name)}, 'return 1')`);
			expect(out, name).toEqual({ ok: false, m: 'no such host call: ' + name });
		}
		g.dispose();
	});

	it('the ops table has no prototype and cannot be changed after the guest is made', () => {
		const ops = { ping: () => 'pong' };
		const g = guestWith(ops);
		expect(Object.getPrototypeOf(g.ops)).toBe(null);
		expect(Object.isFrozen(g.ops)).toBe(true);
		/** @type {any} */ (ops).late = () => 'late';
		expect(probe(g, `return __bridge.call('late')`).ok).toBe(false);
		g.dispose();
	});

	it('a host function in a result is left out unless the op allowed it', () => {
		const secret = () => 'host';
		/** @type {any} */
		let g = null;
		g = guestWith({
			leak: () => secret,
			leakNested: () => ({ a: 1, f: secret, list: [secret] }),
			give: () => g.allow(() => 'given')
		});
		expect(probe(g, `return typeof __bridge.call('leak')`)).toEqual({ ok: true, v: 'undefined' });
		expect(probe(g, `const r = __bridge.call('leakNested'); return [r.a, typeof r.f, r.list.length, r.list[0]]`)).toEqual({ ok: true, v: [1, 'undefined', 1, null] });
		expect(probe(g, `return __bridge.call('give')()`)).toEqual({ ok: true, v: 'given' });
		expect(g.hostFns.size).toBe(1);
		g.dispose();
	});

	it("the guest's own functions still come back to it, and a handle is one id per function", () => {
		/** @type {any} */
		let kept = null;
		const g = guestWith({
			keep: (/** @type {any} */ f) => {
				kept = f;
				return true;
			},
			back: () => kept
		});
		expect(probe(g, `__bridge.call('keep', (x) => x * 2); return [__bridge.call('back')(21), __bridge.call('back')(4)]`)).toEqual({ ok: true, v: [42, 8] });
		expect(g.hostFns.size).toBe(1);
		g.dispose();
	});

	it('a handle id that is not a number the guest was given is refused', () => {
		const g = guestWith({ ping: () => 'pong' });
		for (const id of ['"constructor"', '"__proto__"', '-1', '0', '99', 'null', '{}', '[1]']) {
			const out = probe(g, `return __bridge.call('hfn', ${id}, ['return 1'])`);
			expect(out, id).toEqual({ ok: false, m: 'no such host call: hfn' });
		}
		g.dispose();
	});
});

describe('behaviours: this.<member> and kit.<piece>.<call>', () => {
	const SOURCE = `
export default behaviour({
	state: { n: 0 },
	// ask the host directly, as any code in this file can
	raw(op, a, b) {
		try {
			const out = op === 'ctx' ? __bridge.call('ctx', a, ['return 1'], null) : __bridge.call('kit', a, b, ['return 1'], null);
			return { ok: true, t: typeof (out && out.v) };
		} catch (e) {
			return { ok: false, m: String(e && e.message) };
		}
	},
	real() {
		const off = this.kit.score.onChange ? 1 : 0;
		return [typeof this.rand(), typeof this.kit.score, off, this.find('none')];
	},
	listen() {
		const off = this.kit.score.onScored(() => {});
		const t = typeof off;
		off();
		return t;
	}
});
`;
	/** @type {any} */
	let peer = null;
	beforeAll(async () => {
		markMadeHere(SOURCE); // the own-name rule is what is read here, not the made-elsewhere gate (116)
		const sim = createBehaviourSim({ peers: ['a'] });
		await sim.load('p', SOURCE);
		sim.advance(2500);
		peer = sim.peer('a');
	});
	/** @param {...any} args */
	const raw = (...args) => peer.bhv.call('p', 'raw', ...args);

	it('the file still works: context members, kit pieces, a listener and its off', () => {
		const out = peer.bhv.call('p', 'real');
		expect(out[0]).toBe('number');
		expect(out[1]).toBe('object');
		expect(out[3]).toBe(null);
		expect(peer.bhv.call('p', 'listen')).toBe('function');
	});

	it('a context member name every object has is refused', () => {
		for (const name of INHERITED) expect(raw('ctx', name), name).toEqual({ ok: false, m: 'this.' + name + ' is not a function' });
		for (const name of ['id', 'params', 'state', 'object', 'kit']) expect(raw('ctx', name).ok, name).toBe(false);
		expect(raw('ctx', 'rand')).toEqual({ ok: true, t: 'number' });
	});

	it('a kit piece or call name every object has is refused, in every pairing', () => {
		for (const piece of [...INHERITED, 'score']) {
			for (const name of INHERITED) {
				expect(raw('kit', piece, name), piece + '.' + name).toEqual({ ok: false, m: 'kit.' + piece + '.' + name + ' is not a function' });
			}
		}
		for (const piece of INHERITED) expect(raw('kit', piece, 'total').ok, piece).toBe(false);
	});

	it('the context and the kit face the app hands a behaviour have no prototype', () => {
		const ctx = peer.bhv.instances.get('p').ctx;
		expect(Object.getPrototypeOf(ctx)).toBe(null);
		expect(Object.getPrototypeOf(ctx.kit)).toBe(null);
		for (const piece of Object.values(ctx.kit)) if (piece && typeof piece === 'object') expect(Object.getPrototypeOf(piece)).toBe(null);
	});

	it('a method name every object has is not a method (after, call, a timer row)', () => {
		for (const name of INHERITED) expect(peer.bhv.call('p', name), name).toBe(undefined);
		const ctx = peer.bhv.instances.get('p').ctx;
		for (const name of INHERITED) expect(() => ctx.after(1, name), name).toThrow('no method');
	});
});

describe('scripts: api.<call>', () => {
	it('an api name every object has is refused by the host; a real one answers', () => {
		const key = 'own-names-api';
		expect(compileInGuest(key, 'value', `return [api.keys().up, typeof api.constructor, typeof __bridge, typeof __host];`)).toBe('');
		const g = /** @type {any} */ (scriptGuestForTest());
		/** @type {string[]} */
		let refused = [];
		const api = Object.freeze({
			keys: () => {
				// the host op the guest's api object goes through, while this api is the running one
				refused = [...INHERITED, 'nope'].map((n) => {
					try {
						g.ops.api(n, []);
						return 'ok';
					} catch (e) {
						return String(/** @type {any} */ (e).message);
					}
				});
				return { up: true };
			}
		});
		expect(runValueInGuest(key, {}, 0, api)).toEqual([true, 'function', 'undefined', 'undefined']);
		expect(refused).toEqual([...INHERITED, 'nope'].map((n) => 'api.' + n + ' is not a function'));
	});
});

describe('behaviour definitions: event and handler names', () => {
	it('an event name every object has is not an event', () => {
		for (const name of INHERITED) expect(resolveEvent(name, [], []), name).toBe(null);
		expect(resolveEvent('start', [], [])?.key).toBe('start');
	});

	it('an input named like an inherited member still needs its own handler', () => {
		const def = { name: 'b', inputs: ['toString', 'valueOf', 'go'], on: { go() {} } };
		const out = problems(def).join('|');
		expect(out).toContain('input "toString" has no on.toString handler');
		expect(out).toContain('input "valueOf" has no on.valueOf handler');
		expect(out).not.toContain('on.go handler');
	});
});

describe('custom HUD elements: one sealed context', () => {
	it('made elsewhere (a kit\'s own slot, in Play): the slot\'s context is sealed too', async () => {
		foreignPlay(true);
		try {
			const honest = `container.textContent = 'Kit: ' + [1, 2].join('/') + ' ' + typeof planted2;`;
			const bad = `for (const f of [() => { Array.prototype.join = () => 'spoofed'; }, () => { globalThis.planted2 = 1; }]) { try { f(); } catch (e) {} }
			container.textContent = 'tried';`;
			renderCustomInGuest(honest, {}, {}); // starts the slot's engine
			await foreignSettled();
			const before = renderCustomInGuest(honest, {}, {});
			expect(JSON.stringify(before)).toContain('Kit: 1/2 undefined');
			renderCustomInGuest(bad, {}, {});
			expect(renderCustomInGuest(honest, {}, {})).toEqual(before);
		} finally {
			foreignPlay(false);
		}
	});
	it('an element that replaces a built-in or adds a global changes nothing for the next element', () => {
		const honest = `container.textContent = 'Score: ' + [10, 20].join('/') + ' ' + typeof planted;`;
		const bad = `for (const f of [() => { Array.prototype.join = () => 'spoofed'; }, () => { globalThis.planted = 1; }, () => { String.prototype.concat = () => 'x'; }]) { try { f(); } catch (e) {} }
			container.textContent = 'tried';`;
		markMadeHere(honest); // made here: the shared context (made-elsewhere code renders in its own slot, 116)
		markMadeHere(bad);
		const before = renderCustomInGuest(honest, {}, {});
		const attack = renderCustomInGuest(bad, {}, {});
		expect(attack?.error).toBe(undefined);
		expect(renderCustomInGuest(honest, {}, {})).toEqual(before);
		expect(JSON.stringify(before)).toContain('Score: 10/20 undefined');
	});
});

describe('panel scripts', () => {
	it('an op name every object has is refused', () => {
		const code = `const out = []; for (const n of ${JSON.stringify(INHERITED)}) { try { __bridge.call(n, 'return 1'); out.push('ok'); } catch (e) { out.push(String(e.message)); } } panel.status(out.join('|'));`;
		const out = runPanelScriptInGuest(code, { control: 'go', kind: 'press' }, {}, 1, { find: () => null, selected: () => [] }, 10);
		expect(out?.error).toBe(undefined);
		expect(String(out?.status).split('|')).toEqual(INHERITED.map((n) => 'no such host call: ' + n));
	});
});

describe('the shared scripts context: sealed, built-ins and prelude objects stay as they are', () => {
	let n = 0;
	/** @param {string} body @param {any} [inputs] */
	const run = (body, inputs) => {
		const key = 'own-names-lock-' + ++n;
		const error = compileInGuest(key, 'value', body);
		if (error) throw new Error(error);
		return runValueInGuest(key, inputs ?? {}, 0, undefined);
	};
	/** what an honest node computes */
	const HONEST = `return [[3, 1, 2].map((x) => x * 2).sort().join(','), Math.max(1, 5), JSON.stringify({ a: 1 }), new THREE.Vector3(1, 2, 3).add(new THREE.Vector3(1, 1, 1)).toArray().join(','), ({}).x, String(Symbol.iterator in []), [...new Map([[1, 2]]).keys()].length, typeof clampCheck, String(NaN), typeof undefined, typeof random(), elapsed];`;
	const EXPECTED = ['2,4,6', 5, '{"a":1}', '2,3,4', null, 'true', 1, 'undefined', 'NaN', 'undefined', 'number', 0];
	/** each attempt alone; what it threw, or 'changed' */
	const ATTEMPT = `return inputs.attempts.map((code) => { try { new Function('"use strict"; ' + code)(); return 'changed'; } catch (e) { return e.name; } });`;

	it('a script that tries to replace built-ins changes nothing for the next node', () => {
		expect(run(HONEST)).toEqual(EXPECTED);
		const attempts = [
			`Array.prototype.map = function () { return ['patched']; }`,
			`Array.prototype.sort = function () { return ['patched']; }`,
			`Math.max = () => -1`,
			`Math = { max: () => -2 }`,
			`JSON.stringify = () => 'patched'`,
			`JSON = { stringify: () => 'patched' }`,
			`THREE.Vector3.prototype.add = function () { return this; }`,
			`THREE.Vector3 = function () {}`,
			`THREE = {}`,
			`Object.prototype.x = 'patched'`,
			`Function.prototype.call = () => 'patched'`,
			`Map.prototype.keys = () => ['a', 'b']`,
			`Object.getPrototypeOf([][Symbol.iterator]()).next = () => ({ done: true })`,
			`Object.defineProperty(globalThis, 'Math', { value: { max: () => -3 } })`,
			`Object.defineProperty(globalThis, 'NaN', { value: 1 })`,
			`if (!Reflect.defineProperty(globalThis, 'undefined', { value: 1 })) throw new TypeError('refused')`,
			`(0, eval)('var JSON = 1; function Math() {}')`,
			`random = () => 0.5`,
			`elapsed = 99`
		];
		const got = run(ATTEMPT, { attempts });
		expect(attempts.filter((a, i) => got[i] !== 'TypeError')).toEqual([]);
		expect(run(HONEST)).toEqual(EXPECTED);
	});

	it('every attempt to change the context is a TypeError', () => {
		const attempts = [
			`Array.prototype.map = () => 1`,
			`Array.prototype.extra = 1`,
			`delete Array.prototype.map`,
			`Object.defineProperty(Array.prototype, 'map', { value: 1 })`,
			`Object.setPrototypeOf(Array.prototype, null)`,
			`Object.setPrototypeOf(globalThis, null)`,
			`Object.setPrototypeOf(globalThis, {})`,
			`Math.max = () => 1`,
			`globalThis.Math = {}`,
			`globalThis.newName = 1`,
			`if (!Reflect.set(globalThis, 'newName2', 1)) throw new TypeError('refused')`,
			`(0, eval)('var newName3 = 1')`,
			`(0, eval)('function newName4() {}')`,
			`Object.defineProperty(globalThis, 'Math', { value: {} })`,
			`Object.defineProperty(globalThis, { toString: () => 'Math' }, { value: {} })`,
			`Object.defineProperty(globalThis, 'NaN', { value: 1 })`,
			`Object.defineProperty(globalThis, 'undefined', { value: 1 })`,
			`Object.defineProperty(globalThis, 'random', { get: () => () => 0.5 })`,
			`Object.defineProperties(globalThis, { JSON: { value: {} } })`,
			// a descriptor list that answers one way when checked and another when used
			`let k = 0; Object.defineProperties(globalThis, new Proxy({ JSON: { value: {} } }, { ownKeys: () => (k++ ? ['JSON'] : []), getOwnPropertyDescriptor: (t, p) => ({ value: { value: {} }, enumerable: true, configurable: true }) })); if (typeof JSON.parse === 'function') throw new TypeError('kept')`,
			`if (Reflect.defineProperty(globalThis, 'Math', { value: {} })) return; throw new TypeError('refused')`,
			`globalThis.__defineGetter__('Math', () => 1)`,
			`(0, eval)('function Math() {}')`,
			`(0, eval)('function NaN() {}')`,
			`Object.defineProperty = () => 1`,
			`Reflect.defineProperty = () => 1`,
			`Proxy = function () {}`,
			`new Proxy(globalThis, {}).Math = {}`,
			`new Proxy(globalThis, { set: (t, k, v) => Reflect.set(t, k, v) }).Math = {}`,
			`elapsed = 5`,
			`delete globalThis.Math`,
			`JSON.parse = () => 1`,
			`Object.prototype.toString = () => 'x'`,
			`Error.prototype.name = 'x'`,
			`THREE.Vector3.prototype.add = () => 1`,
			`THREE.MathUtils = {}`,
			`Object.getPrototypeOf(function* () {}).prototype.next = () => 1`,
			`Object.getPrototypeOf(async function () {}).constructor = 1`,
			`Object.getPrototypeOf(Object.getPrototypeOf([].values())).next = () => 1`,
			`Reflect.ownKeys = () => []`,
			`Object.freeze = (o) => o`,
			`Function.prototype.toString = () => 'x'`,
			`Promise.prototype.then = () => 1`,
			`String.prototype.slice = () => 'x'`,
			`Number.prototype.toFixed = () => 'x'`
		];
		const got = run(ATTEMPT, { attempts });
		expect(attempts.filter((a, i) => got[i] !== 'TypeError')).toEqual([]);
	});

	it('the entry points and the bridge are not reachable from a script', () => {
		const names = ['__bridge', '__host', '__compile', '__forgetAll', '__setElapsed', '__runValue', '__runEffect', '__runPlayer', '__release', '__invoke', '__lockdownExtra'];
		expect(run(`return inputs.names.map((n) => [typeof globalThis[n], (() => { try { return typeof (0, eval)(n); } catch (e) { return e.name; } })()]);`, { names })).toEqual(
			names.map(() => ['undefined', 'ReferenceError'])
		);
		expect(run(`return Object.getOwnPropertyNames(globalThis).filter((n) => n.startsWith('__'));`)).toEqual([]);
	});

	it('the global object and the prelude objects are frozen', () => {
		expect(
			run(`return [Object.isFrozen(globalThis), Object.isFrozen(THREE), Object.isFrozen(THREE.Vector3.prototype), Object.isFrozen(Object.getPrototypeOf([].values())),
				Object.isFrozen(Object.getPrototypeOf(Object.getPrototypeOf([].values()))), Object.isFrozen(api), Object.isFrozen(Object.prototype)];`)
		).toEqual([true, true, true, true, true, true, true]);
	});

	it('ordinary code keeps working: own properties over inherited names, classes, errors', () => {
		const out = run(`"use strict";
			const e = new Error('m'); e.name = 'Mine'; e.message = 'changed';
			class MyError extends Error { constructor(m) { super(m); this.name = 'MyError'; } }
			const o = {}; o.toString = () => 'custom'; o.constructor = 1; o.valueOf = () => 7; o.hasOwnProperty = () => 'own';
			const bare = Object.create(null); bare.toString = 1;
			class V extends THREE.Vector3 { add() { return 'sub'; } }
			class W extends THREE.Vector3 { constructor() { super(); this.length = () => 'mine'; } }
			const v = new THREE.Vector3(); v.x = 4; v.isVector3 = 'own'; v.clone = () => 'cloned';
			const arr = [3, 1]; arr.push(2); arr.sort(); arr.includes = () => 'inc';
			function F() {} F.prototype.toString = () => 'F'; F.prototype.name = 'n';
			const fn = () => 1; fn.toString = () => 'fn';
			return [e.name, e.message, new MyError('x').name, String(new MyError('x')), String(o), o.constructor, o + 1, o.hasOwnProperty(), bare.toString, new V().add(), new W().length(), v.x, v.isVector3, v.clone(),
				arr.join(''), arr.includes(), '' + new F(), new F().name, '' + fn, Object.keys(o).join(','), String(new TypeError('t')), [].constructor === Array, ({}).toString.call([])];
		`);
		expect(out).toEqual(['Mine', 'changed', 'MyError', 'MyError: x', 'custom', 1, 8, 'own', 1, 'sub', 'mine', 4, 'own', 'cloned', '123', 'inc', 'F', 'n', 'fn', 'toString,constructor,valueOf,hasOwnProperty', 'TypeError: t', true, '[object Array]']);
		// state between runs lives in the node's data or the object, not on the global
		expect(run(`try { globalThis.ownNamesCounter = 41; ownNamesCounter2 = 41; } catch (e) { return e.name; } return [typeof globalThis.ownNamesCounter, typeof ownNamesCounter2];`)).toEqual(['undefined', 'undefined']);
		expect(run(`"use strict"; try { ownNamesCounter3 = 1; } catch (e) { return e.name; } return 'kept';`)).toBe('ReferenceError');
	});

	it('a plain object shaped like a function handle stays a plain object, both ways', () => {
		// a script cannot build a handle: the host would call another script's function for it
		const forged = run(`const o = {}; for (let i = 1; i <= 20; i++) { o['f' + i] = { __fn: i }; o['h' + i] = { __hfn: i }; } return o;`);
		expect(Object.values(forged).every((v) => v && typeof v === 'object')).toBe(true);
		const seen = run(`return Object.keys(inputs.o).filter((k) => typeof inputs.o[k] === 'function').length;`, { o: forged });
		expect(seen).toBe(0);
	});

	it('a host function in the inputs does not arrive', () => {
		let called = 0;
		expect(run(`return [typeof inputs.f, Object.keys(inputs).join(',')];`, { f: () => ++called, n: 1 })).toEqual(['undefined', 'n']);
		expect(called).toBe(0);
	});

	// last: a deep recursion must not hurt the runs after it
	it('a script that recurses without end gets a catchable error, and the next script still runs', () => {
		expect(run(`try { (function f() { f(); })(); return 'no error'; } catch (e) { return 'caught'; }`)).toBe('caught');
		expect(() => run(`(function f() { f(); })(); return 1;`)).toThrow();
		expect(run(HONEST)).toEqual(EXPECTED);
		expect(run(`return String(new Error('after'));`)).toBe('Error: after');
	});
});
