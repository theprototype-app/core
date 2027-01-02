// @ts-nocheck
// TEMP-24: the shared game nodes of the standard library (std/timer, std/pickup, std/tally).
// No built-in stands behind them, so the checks are: what each one says (its truth table over stamps
// and the clock), the NATIVE function == the pinned TEXT run in the sandbox guest on every row, the
// released hashes, and that the native table holds no std text that is not tested here or in
// stdLibrary.test.js.
import { describe, test, expect, beforeAll } from 'vitest';
import { loadSandbox, foreignSlot, foreignSettled, ELSEWHERE } from '../../src/lib/sandbox/engine.js';
import { runScriptValue } from '../../src/lib/scriptRuntime.js';
import { codeNode, codeNodeArgs, callNative, scriptInputs, scriptOutputs, harvestOutputs, coerceInput, SCRIPT_HELPERS, RESERVED } from '../../src/lib/scriptIO.js';
import { setNodeLibrary, ensureCodeNodes } from '../../src/lib/nodes/library/libraryState.js';
import { verifyEmbed } from '../../src/lib/nodes/library/nodeLibrary.js';
import { parseNodeModule, canonical } from '../../src/lib/nodes/library/nodeModule.js';
import { nativeEntries } from '../../src/lib/nodes/library/nativeTable.js';
import { STD_TYPES, STD_GAME, stdLibrary, stdUseOf, stdEntry } from '../../src/lib/nodes/library/std.js';
import { STD_GAME_MODULES } from '../../src/lib/nodes/library/std.generated.js';
import { lintScript } from '../../src/lib/scriptLint.js';

/** 1.0.0 is released text: a change is a NEW version beside it, never an edit */
const PINNED = {
	'std/timer@1.0.0': 'sha256-7VS6hM8YQW8YC0kVQ1_m1H_Lk_7p2q8usi2v925J1Zo',
	'std/pickup@1.0.0': 'sha256-3NJTzUg2hWvC31bWzDEKZ05HWPZdtBVbEKNn7y2a5kU',
	'std/tally@1.0.0': 'sha256-C30rkeBTsWVkl4HxZ82q_GKRNrWagP5gQV8YsvrICBU',
	'std/whentrue@1.0.0': 'sha256-7LcD3hwzmguDbG1GbK-gtyJuwDDwufvb9tEWcqsRx8Y',
	'std/objectives@1.0.0': 'sha256-omnRGqZTM0A5K3n5eB-co2n2yg1dZMtmaUwm0Jfhhvs'
};

let seq = 0;
let rows = 0;
const instance = (lib, extra = {}) => ({ use: lib + '@1.0.0', hash: stdLibrary()[lib + '@1.0.0'].hash, params: {}, values: {}, ...extra });

/** one pull, both ways (flowRuntime.runCodeNodeValue): returns the native handles after the guest agreed */
function pull(lib, { params, wired = {}, stamps = {}, time = 0, sockets } = {}) {
	const data = instance(lib, { ...(params ? { params } : {}), ...(sockets ? { sockets } : {}) });
	const cn = codeNode(data);
	if (!cn?.ok) throw new Error(lib + ' does not resolve: ' + cn?.reason);
	if (!cn.native) throw new Error(lib + ': the pinned hash is not in the native table');
	const byId = {};
	for (const s of scriptInputs(data)) byId[s.name] = coerceInput(s.type, s.name in wired ? wired[s.name] : s.value);
	const args = codeNodeArgs(cn, byId);
	const outputs = scriptOutputs(data);
	const api = { self: () => ({ id: 'n1' }), stamp: (h) => stamps[h] ?? null };
	const native = harvestOutputs(callNative(cn, args, { time, api, ...SCRIPT_HELPERS }), outputs);
	if (native.problems.length) throw new Error(lib + ' native: ' + native.problems.join('; '));
	const guest = runScriptValue('game' + (++seq % 300), cn.body, args, time, outputs, api);
	const where = `${lib} ${JSON.stringify({ params, wired, stamps, time })}`;
	expect(guest?.__handles, where + ': native vs guest').toEqual(native.value.__handles);
	rows++;
	return native.value.__handles;
}

describe('TEMP-24: the shared game nodes are library entries', () => {
	test('five modules at 1.0.0, after the six, and none stands for an old type name', () => {
		expect(STD_GAME).toEqual(['std/timer@1.0.0', 'std/pickup@1.0.0', 'std/tally@1.0.0', 'std/whentrue@1.0.0', 'std/objectives@1.0.0']);
		expect(Object.keys(stdLibrary()).slice(-5)).toEqual(STD_GAME);
		for (const lib of ['timer', 'pickup', 'tally', 'whentrue', 'objectives']) {
			expect(stdUseOf(lib)).toBe(null);
			expect(STD_TYPES).not.toContain(lib);
		}
	});

	test('the released texts are pinned', () => {
		expect(Object.fromEntries(STD_GAME.map((use) => [use, stdLibrary()[use].hash]))).toEqual(PINNED);
	});

	test('each is a valid entry: canonical text, lint clean, no clock or random of its own, ids = names, no reserved id', () => {
		const taken = new Set([...RESERVED, 'use', 'hash', 'values', 'sockets', 'inputs', 'outputs', 'params', 'code']);
		for (const m of STD_GAME_MODULES) {
			expect(canonical(m.code)).toBe(m.code);
			const p = parseNodeModule(m.code);
			expect(p.ok, m.use).toBe(true);
			expect(p.problems).toEqual([]);
			expect(p.kind).toBe('value');
			for (const s of [...p.inputs, ...p.outputs]) {
				expect(s.id, m.use).toBe(s.name);
				expect(taken.has(s.id), `${m.use} ${s.id}`).toBe(false);
			}
			expect(m.code).not.toMatch(/Math\s*\.\s*random|Math\s*\[|\bDate\b|\bperformance\b/);
			expect(m.code).not.toMatch(/—/);
			expect(lintScript(codeNode(instance(m.use.replace(/@.*$/, ''))).body ?? '').filter((x) => x.severity === 'error')).toEqual([]);
			expect(verifyEmbed(stdEntry(m.use), [{ id: 'a', type: 'script', data: instance(m.use.replace(/@.*$/, '')) }]).instances).toEqual({ a: 'ok' });
		}
	});

	test('the native table holds no std text beyond the six and these five', () => {
		const std = nativeEntries().filter((e) => e.use.startsWith('std/')).map((e) => e.use).sort();
		expect(std).toEqual([...STD_TYPES.map((t) => `std/${t}@1.0.0`), ...STD_GAME].sort());
		for (const m of STD_GAME_MODULES) expect(nativeEntries().find((e) => e.use === m.use)).toMatchObject({ hash: PINNED[m.use], code: m.code, fn: m.native });
	});
});

describe('TEMP-24: what the three say, native == the pinned text in the guest', () => {
	beforeAll(async () => {
		await loadSandbox();
		foreignSlot(ELSEWHERE); // code not marked as made here: its own engine
		await foreignSettled();
		await ensureCodeNodes();
		setNodeLibrary(stdLibrary());
	});

	test('std/timer: off before a start, on for `seconds`, then done; left and progress follow the clock', () => {
		expect(pull('std/timer', { time: 50 })).toEqual({ on: false, left: 0, progress: 0, done: false });
		const at = (time, extra = {}) => pull('std/timer', { params: { seconds: 4 }, stamps: { start: 100, ...extra }, time });
		expect(at(100)).toEqual({ on: true, left: 4, progress: 0, done: false });
		expect(at(101)).toEqual({ on: true, left: 3, progress: 0.25, done: false });
		expect(at(103.5)).toMatchObject({ on: true, left: 0.5, done: false });
		expect(at(104)).toEqual({ on: false, left: 0, progress: 1, done: true });
		expect(at(900)).toEqual({ on: false, left: 0, progress: 1, done: true });
		// a peer whose clock reads a moment before the stamp: on, not negative
		expect(at(99.98)).toEqual({ on: true, left: 4, progress: 0, done: false });
	});

	test('std/timer: a stop at or after the start ends it with no done; a newer start runs again', () => {
		const at = (time, stamps) => pull('std/timer', { params: { seconds: 4 }, stamps, time });
		expect(at(102, { start: 100, stop: 101 })).toEqual({ on: false, left: 0, progress: 0, done: false });
		expect(at(110, { start: 100, stop: 101 })).toEqual({ on: false, left: 0, progress: 0, done: false });
		expect(at(100, { start: 100, stop: 100 })).toMatchObject({ on: false, done: false });
		expect(at(102, { start: 100, stop: 90 })).toMatchObject({ on: true, left: 2 });
		expect(at(107, { start: 106, stop: 101 })).toMatchObject({ on: true, left: 3 });
		expect(at(102, { stop: 101 })).toEqual({ on: false, left: 0, progress: 0, done: false });
	});

	test('std/timer: the clock wraps at midnight and the timer runs through it', () => {
		const at = (time, stamps) => pull('std/timer', { params: { seconds: 10 }, stamps, time });
		expect(at(2, { start: 86396 })).toMatchObject({ on: true, left: 4, done: false });
		expect(at(7, { start: 86396 })).toMatchObject({ on: false, done: true });
		expect(at(3, { start: 86396, stop: 1 })).toMatchObject({ on: false, done: false }); // the stop is after the start
		expect(at(3, { start: 1, stop: 86396 })).toMatchObject({ on: true, left: 8 }); // the stop was before it
	});

	test('std/timer: seconds that are zero, negative or not a number mean "done at once", never NaN', () => {
		for (const seconds of [0, -3, 'x', NaN, null, Infinity]) {
			const r = pull('std/timer', { params: { seconds }, stamps: { start: 10 }, time: 11 });
			if (seconds === Infinity) expect(r).toMatchObject({ on: false, done: true }); // the guest reads null
			expect(r).toEqual({ on: false, left: 0, progress: 1, done: true });
		}
		expect(pull('std/timer', { stamps: { start: 10 }, time: 12 })).toMatchObject({ on: true, left: 3 }); // the default: 5
	});

	test('std/pickup: free until a take, taken until a reset; a reset in the same instant wins', () => {
		const p = (stamps) => pull('std/pickup', { stamps });
		expect(p({})).toEqual({ taken: false, free: true, first: false });
		expect(p({ reset: 5 })).toEqual({ taken: false, free: true, first: false });
		expect(p({ take: 5 })).toEqual({ taken: true, free: false, first: true });
		expect(p({ take: 5, reset: 4 })).toEqual({ taken: true, free: false, first: true });
		expect(p({ take: 5, reset: 6 })).toEqual({ taken: false, free: true, first: false });
		expect(p({ take: 5, reset: 5 })).toEqual({ taken: false, free: true, first: false });
		expect(p({ take: 0 })).toMatchObject({ taken: true }); // a stamp of exactly 0 is a stamp
		// across midnight: the reset at 86399 is BEFORE the take at 1
		expect(p({ take: 1, reset: 86399 })).toMatchObject({ taken: true });
		expect(p({ take: 86399, reset: 1 })).toMatchObject({ taken: false });
	});

	test('std/pickup: `first` is level-true while taken, so the event pass fires it once per take', () => {
		// updateScriptEvents fires on false -> true only: a second take while taken changes nothing here
		const seen = [{}, { take: 5 }, { take: 7 }, { take: 7, reset: 8 }, { take: 9, reset: 8 }].map((stamps) => pull('std/pickup', { stamps }).first);
		expect(seen).toEqual([false, true, true, false, true]);
	});

	test('std/tally: counts the true inputs among the wired ones; unwired ones are not in the total', () => {
		const t = (wired, params) => pull('std/tally', { wired, params });
		expect(t({})).toEqual({ count: 0, score: 0, left: 0, all: false, done: false });
		expect(t({ a: true, b: false, c: true })).toEqual({ count: 2, score: 2, left: 1, all: false, done: false });
		expect(t({ a: true, b: true })).toEqual({ count: 2, score: 2, left: 0, all: true, done: true });
		expect(t({ a: true, b: true, c: true, d: true, e: true, f: true, g: true, h: true })).toEqual({ count: 8, score: 8, left: 0, all: true, done: true });
		expect(t({ a: false })).toEqual({ count: 0, score: 0, left: 1, all: false, done: false });
		// numbers count when above zero (a counter, another tally's count); text and lists do not
		expect(t({ a: 1, b: 0, c: -2, d: 0.5, e: 'yes', f: [1] })).toEqual({ count: 2, score: 2, left: 4, all: false, done: false });
		expect(t({ a: NaN, b: true })).toEqual({ count: 1, score: 1, left: 0, all: true, done: true }); // NaN crosses as null = not wired
	});

	test('std/tally: points per input and the carried `add`', () => {
		const t = (wired, params) => pull('std/tally', { wired, params });
		expect(t({ a: true, b: true, c: false }, { points: 10 })).toMatchObject({ count: 2, score: 20, left: 1 });
		expect(t({ a: true, add: 7 }, { points: 5 })).toMatchObject({ count: 1, score: 12, all: true });
		expect(t({ a: true, add: 'x' }, { points: 'x' })).toMatchObject({ count: 1, score: 1 });
		expect(t({ a: true, b: true }, { points: -2 })).toMatchObject({ score: -4 });
		expect(t({ a: true }, { points: 0 })).toMatchObject({ count: 1, score: 0 });
	});

	test('std/tally: only the live sockets of an instance are read', () => {
		const r = pull('std/tally', { wired: { a: true, b: true, c: true }, sockets: { in: ['a', 'b', 'add'], out: ['count', 'all'] } });
		expect(r).toEqual({ count: 2, all: true });
	});

	test('std/whentrue: on is level-true while the value is true (a number above 0 counts), off is its opposite', () => {
		const w = (value) => pull('std/whentrue', { wired: value === undefined ? {} : { value } });
		expect(w(true)).toEqual({ on: true, off: false });
		expect(w(false)).toEqual({ on: false, off: true });
		expect(w(undefined)).toEqual({ on: false, off: true });
		expect(w(2)).toEqual({ on: true, off: false });
		expect(w(0)).toEqual({ on: false, off: true });
		expect(w('yes')).toEqual({ on: false, off: true });
		// the event pass fires on false -> true only: one pulse per time the value turns true
		expect([false, true, true, false, true].map((v) => w(v).on)).toEqual([false, true, true, false, true]);
	});

	test('std/objectives: steps in any order, only wired steps count, done when the last one is', () => {
		const o = (wired, stamps = {}) => pull('std/objectives', { wired, stamps });
		const three = { step1: 0, step2: 0, step3: 0 };
		expect(o({})).toMatchObject({ count: 0, left: 0, all: false, done: false });
		expect(o(three)).toMatchObject({ done1: false, done2: false, done3: false, count: 0, left: 3, all: false, done: false });
		expect(o(three, { step3: 10 })).toMatchObject({ done1: false, done3: true, count: 1, left: 2, all: false });
		expect(o(three, { step3: 10, step1: 12 })).toMatchObject({ done1: true, done2: false, done3: true, count: 2, left: 1, done: false });
		expect(o(three, { step3: 10, step1: 12, step2: 11 })).toMatchObject({ count: 3, left: 0, all: true, done: true });
		// a pulse on a step with no wire is not in the total
		expect(o({ step1: 0 }, { step1: 5, step4: 6 })).toMatchObject({ done4: true, count: 1, left: 0, all: true });
	});

	test('std/objectives: a reset pulse clears the steps before it; a true value counts while it is true', () => {
		const o = (wired, stamps = {}) => pull('std/objectives', { wired, stamps });
		const two = { step1: 0, step2: 0 };
		expect(o(two, { step1: 5, step2: 6, reset: 7 })).toMatchObject({ count: 0, left: 2, all: false, done: false });
		expect(o(two, { step1: 5, step2: 8, reset: 7 })).toMatchObject({ done1: false, done2: true, count: 1 });
		expect(o(two, { step1: 7, reset: 7 })).toMatchObject({ done1: false }); // the same instant: the reset wins
		expect(o(two, { step1: 1, reset: 86399 })).toMatchObject({ done1: true }); // across midnight
		expect(o({ step1: true, step2: false })).toMatchObject({ done1: true, done2: false, count: 1, left: 1 });
		expect(o({ step1: true, step2: 0 }, { step2: 3 })).toMatchObject({ all: true, done: true });
	});

	test('every row above ran in the guest too', () => {
		expect(rows).toBeGreaterThan(70);
	});
});
