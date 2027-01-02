// NODE-13: one copy of the built-ins' num / bool rules (nodes/coerce.js). The reference bodies carry the
// same rules as text (converted code is source a person keeps): this runs that text against the functions.
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { num, bool } from '../../src/lib/nodes/coerce.js';
import { NUM, BOOL } from '../../src/lib/nodes/reference.js';
import { coerceInput } from '../../src/lib/scriptIO.js';

/** @type {any[]} */
const GRID = [
	undefined, null, true, false, 0, -0, 1, -1, 2.5, NaN, Infinity, -Infinity, 1e308,
	'', ' ', '0', '1', '2.5', '-3', 'abc', '1e3', 'Infinity', 'true',
	[], [0], [1], [2, 3], ['4'], [true], [null], [NaN], [Infinity], [[5]],
	{}, { x: 1 }, { valueOf: () => 7 }, () => 1, Symbol.iterator.toString(), 10n
];

describe('NODE-13: the value rules, one copy', () => {
	test('the reference text of num and bool equals the functions over the grid', () => {
		const textNum = new Function(`${NUM} return num;`)();
		const textBool = new Function(`${BOOL} return bool;`)();
		for (const v of GRID) {
			expect(Object.is(textNum(v), num(v)), `num ${String(v)}`).toBe(true);
			expect(textBool(v), `bool ${String(v)}`).toBe(bool(v));
		}
	});

	test('the rules are as they were (pinned values)', () => {
		expect([num([3, 4]), num([]), num(true), num(false), num('2.5'), num('abc'), num(NaN), num(Infinity), num(null), num(undefined)]).toEqual([3, 0, 1, 0, 2.5, 0, 0, 0, 0, 0]);
		expect(num([Infinity])).toBe(Infinity); // an array's first item is not clamped: the runtime's rule since the first vector sockets
		expect([bool([]), bool([0]), bool(0), bool(2), bool(NaN), bool(''), bool('0'), bool(null), bool({})]).toEqual([false, true, false, true, true, false, true, false, true]);
	});

	test('a script input of type boolean or event reads through the same bool', () => {
		for (const v of GRID) {
			if (v === undefined || v === null) continue; // a missing value is the type's zero, before any rule
			expect(coerceInput('boolean', v), String(v)).toBe(bool(v));
			expect(coerceInput('event', v), String(v)).toBe(bool(v));
		}
	});

	test('no reader keeps its own copy', () => {
		for (const file of ['flowRuntime.js', 'nodes/referenceShape.js']) {
			const src = readFileSync(new URL(`../../src/lib/${file}`, import.meta.url), 'utf8');
			expect(/^function (num|bool)\(/m.test(src), file).toBe(false);
			expect(src, file).toContain("from './" + (file.startsWith('nodes/') ? '' : 'nodes/') + "coerce.js'");
		}
	});
});
