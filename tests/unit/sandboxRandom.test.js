import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { loadSandbox, newGuest } from '../../src/lib/sandbox/engine.js';
import { compileInGuest, runEffectInGuest, runValueInGuest, runPlayerInGuest, setScriptCallSeed } from '../../src/lib/sandbox/scripts.js';
import { nodeSeedOf } from '../../src/lib/sessionSeed.js';

// LIB-01 (c): the guest realm holds no source that differs per peer, and random() is a pure function of
// the session seed, the node id, the object (effects) and the call index or key.

let n = 0;
/** @param {string} shape @param {string} body */
function compiled(shape, body) {
	const key = 'r' + ++n;
	const error = compileInGuest(key, shape, '"use strict";\n' + body);
	if (error) throw new Error(error);
	return key;
}
/** @param {string} body @param {number} seed @param {number} [time] */
function value(body, seed, time = 0) {
	setScriptCallSeed(seed);
	return runValueInGuest(compiled('value', body), {}, time, undefined);
}

beforeAll(async () => {
	await loadSandbox();
});

describe('the realm is the guard', () => {
	const spellings = [
		['Math.random()', /Math\.random is not available/],
		["Math['random']()", /Math\.random is not available/],
		["const r = Math['ran' + 'dom']; return r();", /Math\.random is not available/],
		['const { random: roll } = Math; return roll();', /Math\.random is not available/],
		['Date.now()', /Date\.now is not available/],
		['new Date()', /Date is not available/],
		['Date()', /Date is not available/],
		["globalThis['Da' + 'te']()", /Date is not available/],
		['performance.now()', /performance\.now is not available/],
		["(0, eval)('Math.random()')", /Math\.random is not available/],
		["new Function('return Math.random()')()", /Math\.random is not available/]
	];
	for (const [c, message] of spellings)
		it('throws: ' + c, () => {
			const code = String(c);
			const body = /return|const/.test(code) ? code : 'return ' + code + ';';
			expect(() => value(body, 1)).toThrow(message);
		});

	it('the stand-ins cannot be replaced or deleted', () => {
		expect(() => value('Math.random = () => 0.5; return Math.random();', 1)).toThrow();
		expect(() => value("Object.defineProperty(Math, 'random', { value: () => 0.5 }); return Math.random();", 1)).toThrow();
		expect(() => value('delete globalThis.Date; return typeof Date;', 1)).toThrow();
		expect(() => value('random = () => 0.5; return random();', 1)).toThrow();
	});

	it('every guest is locked, not only the scripts guest', () => {
		const g = /** @type {any} */ (newGuest({}, ["Object.defineProperty(globalThis, '__probe', { value: (json) => { const out = []; for (const f of [() => Math.random(), () => new Date(), () => Date.now(), () => performance.now()]) { try { f(); out.push('ran'); } catch (e) { out.push(String(e.message)); } } return __bridge.encode(out); } });"]));
		const out = g.callEntry('__probe');
		g.dispose?.();
		expect(out).toHaveLength(4);
		for (const line of out) expect(line).not.toBe('ran');
		expect(out[0]).toMatch(/Math\.random is not available/);
	});

	it('the rest of Math still works', () => {
		expect(value('return Math.floor(Math.sqrt(16.5) + Math.max(1, 2));', 1)).toBe(6);
	});
});

describe('random()', () => {
	it('is a number in [0, 1), the same on every run, different per call', () => {
		const a = value('return [random(), random(), random()];', 1234);
		const b = value('return [random(), random(), random()];', 1234);
		expect(a).toEqual(b);
		expect(new Set(a).size).toBe(3);
		for (const x of a) expect(x >= 0 && x < 1).toBe(true);
	});

	it('PINNED VALUES: changing the generator changes every roll in every save', () => {
		const seed = nodeSeedOf(123456789, 'node-1');
		expect(seed).toBe(nodeSeedOf(123456789, 'node-1'));
		const got = value("return [random(), random(), random('a'), random(7), random('7')];", seed);
		expect(got).toMatchInlineSnapshot(`
			[
			  0.2503920963499695,
			  0.8185852093156427,
			  0.13904393697157502,
			  0.7977589301299304,
			  0.7977589301299304,
			]
		`);
		expect(got[3]).toBe(got[4]); // a key is read as text
	});

	it('another node (another seed) rolls other numbers; another session seed too', () => {
		const body = 'return [random(), random("k")];';
		const a = value(body, nodeSeedOf(1, 'a'));
		const b = value(body, nodeSeedOf(1, 'b'));
		const c = value(body, nodeSeedOf(2, 'a'));
		expect(a[0]).not.toBe(b[0]);
		expect(a[1]).not.toBe(b[1]);
		expect(a[0]).not.toBe(c[0]);
		expect(a[1]).not.toBe(c[1]);
	});

	it('random(key) does not depend on the call index, random() does not depend on time', () => {
		const [k1, , k2] = value("return [random('x'), random(), random('x')];", 99);
		expect(k1).toBe(k2);
		expect(value('return random();', 99, 1)).toBe(value('return random();', 99, 50));
		// the documented way to roll over time: a key from the clock
		const early = value('return random(Math.floor(time / 2));', 99, 1);
		expect(value('return random(Math.floor(time / 2));', 99, 1.9)).toBe(early);
		expect(value('return random(Math.floor(time / 2));', 99, 2.1)).not.toBe(early);
	});

	it('a run leaves nothing behind: the code shared by two nodes rolls per node', () => {
		const key = compiled('value', 'return random();');
		setScriptCallSeed(5);
		const first = runValueInGuest(key, {}, 0, undefined);
		setScriptCallSeed(6);
		const other = runValueInGuest(key, {}, 0, undefined);
		setScriptCallSeed(5);
		expect(runValueInGuest(key, {}, 0, undefined)).toBe(first);
		expect(other).not.toBe(first);
	});

	it('is spread evenly enough to use (10,000 keyed rolls, 10 buckets)', () => {
		const buckets = value('const b = new Array(10).fill(0); for (let i = 0; i < 10000; i++) b[Math.floor(random(i) * 10)]++; return b;', 4242);
		for (const count of buckets) expect(count).toBeGreaterThan(850);
		const stream = value('const b = new Array(10).fill(0); for (let i = 0; i < 10000; i++) b[Math.floor(random() * 10)]++; return b;', 4242);
		for (const count of stream) expect(count).toBeGreaterThan(850);
	});

	it('an effect rolls per object: the same object the same number, another object another', () => {
		const key = compiled('effect', 'object.position.y = random(); return random("k");');
		const a = new THREE.Object3D();
		const b = new THREE.Object3D();
		setScriptCallSeed(77);
		runEffectInGuest(key, true, a, null, {}, 0, {}, undefined);
		const ay = a.position.y;
		runEffectInGuest(key, true, b, null, {}, 0, {}, undefined);
		expect(b.position.y).not.toBe(ay);
		a.position.y = 0;
		runEffectInGuest(key, true, a, null, {}, 3, {}, undefined);
		expect(a.position.y).toBe(ay);
	});

	it('an old v1 body and a built-in Player body have it too; a body may still declare its own `random`', () => {
		const o = new THREE.Object3D();
		setScriptCallSeed(3);
		runEffectInGuest(compiled('v1', 'object.position.x = 1 + random();'), false, o, null, {}, 0);
		expect(o.position.x).toBeGreaterThanOrEqual(1);
		expect(o.position.x).toBeLessThan(2);
		const out = runPlayerInGuest(compiled('player', 'return { speed: random() };'), {}, {}, 0);
		expect(out.speed >= 0 && out.speed < 1).toBe(true);
		expect(value('const random = () => 0.25; return random();', 3)).toBe(0.25);
	});
});
