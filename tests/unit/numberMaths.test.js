// mac-number-maths (card G4): the ONE parser behind maths in every number field.
import { describe, expect, it } from 'vitest';
import {
	evaluateNumber,
	parseRelative,
	applyRelative,
	classifyNumberText,
	MAX_EXPRESSION_LENGTH,
	MAX_BRACKET_DEPTH
} from '../../src/lib/numberMaths.js';
import { readFileSync } from 'node:fs';

describe('evaluateNumber: arithmetic', () => {
	it.each([
		['2*(3+1)', 8],
		['1+2*3', 7],
		['(1+2)*3', 9],
		['10-4-3', 3], // left-associative
		['8/4/2', 1],
		['2*3/4', 1.5],
		['-2', -2],
		['--2', 2],
		['-(3+1)', -4],
		['+5', 5],
		['2*-3', -6],
		['3 - -1', 4],
		['1.5+1.5', 3],
		['1,5+1,5', 3], // comma is the decimal point too
		['.5', 0.5],
		[',5', 0.5],
		['2.', 2],
		['  7  ', 7],
		['\t2 * ( 3 + 1 )\t', 8],
		['0.1+0.2', 0.3], // binary noise is rounded away
		['((((1))))', 1],
		['0', 0],
		['-0', 0],
		['007', 7]
	])('%j = %d', (text, want) => {
		expect(evaluateNumber(text)).toBe(want);
	});
	it('never answers -0', () => {
		expect(Object.is(evaluateNumber('-0'), 0)).toBe(true);
		expect(Object.is(evaluateNumber('0*-1'), 0)).toBe(true);
	});
});

describe('evaluateNumber: everything else is invalid', () => {
	it.each([
		'',
		' ',
		'abc',
		'2a',
		'x+1',
		'Infinity',
		'NaN',
		'1e3', // no exponent notation: `e` is a letter
		'1e999',
		'0x10',
		'__proto__',
		'constructor',
		'toString()',
		'alert(1)',
		'process.exit()',
		'this',
		'2**3', // no power operator
		'2^3',
		'5%2',
		'1..2',
		'1.2.3',
		'1,2,3',
		'1 2',
		'(',
		')',
		'()',
		'(1',
		'1)',
		'2*',
		'*2',
		'/2',
		'2+',
		'+',
		'-',
		'.',
		',',
		'1/0', // not a finite number
		'-1/0',
		'0/0',
		'1/(1-1)',
		'2=2',
		'+=2', // the relative form is parseRelative's, not a value
		'１', // full-width digit
		'٣', // Arabic-Indic digit
		'1\n+1',
		'1;2'
	])('%j', (text) => {
		expect(evaluateNumber(text)).toBeNaN();
	});
	it('refuses non-strings', () => {
		for (const v of [null, undefined, 12, {}, [], { toString: () => '1+1' }]) expect(evaluateNumber(v)).toBeNaN();
	});
});

describe('evaluateNumber: hostile sizes', () => {
	it(`caps the text at ${MAX_EXPRESSION_LENGTH} characters (refused, not truncated)`, () => {
		const ok = '1+'.repeat(31) + '1'; // 63 chars
		expect(ok.length).toBeLessThanOrEqual(MAX_EXPRESSION_LENGTH);
		expect(evaluateNumber(ok)).toBe(32);
		const long = '1+'.repeat(40) + '1';
		expect(evaluateNumber(long)).toBeNaN();
		expect(evaluateNumber('1'.repeat(MAX_EXPRESSION_LENGTH + 1))).toBeNaN();
		expect(evaluateNumber(' '.repeat(MAX_EXPRESSION_LENGTH) + '1')).toBeNaN();
	});
	it('very deep brackets are refused without blowing the stack', () => {
		const deep = (/** @type {number} */ n) => '('.repeat(n) + '1' + ')'.repeat(n);
		expect(evaluateNumber(deep(31))).toBe(1); // 63 characters, under both caps
		expect(evaluateNumber(deep(32))).toBeNaN(); // 65 characters
		expect(evaluateNumber('('.repeat(10000) + '1' + ')'.repeat(10000))).toBeNaN();
		expect(evaluateNumber('('.repeat(60))).toBeNaN();
		expect(evaluateNumber('-'.repeat(63) + '1')).toBeNaN(); // a sign chain counts as depth
		expect(evaluateNumber('-'.repeat(MAX_BRACKET_DEPTH) + '1')).toBe(1);
	});
	it('huge numbers stay finite; there is no exponent to make them bigger', () => {
		// With no `e` and no power operator, 64 characters cannot overflow a double: the biggest
		// reachable magnitudes are ~1e64 (a digit run) and ~1e62 (a product), so the non-finite
		// guard is reached by division by zero only — and that is tested above.
		expect(evaluateNumber('9'.repeat(64))).toBe(1e64);
		const big = '9'.repeat(31);
		expect(evaluateNumber(big + '*' + big)).toBe(1e62);
		const chain = Array(6).fill('9'.repeat(9)).join('*'); // 59 chars
		expect(Number.isFinite(evaluateNumber(chain))).toBe(true);
		expect(evaluateNumber('1/' + '0'.repeat(60))).toBeNaN();
		expect(evaluateNumber('1/0.' + '0'.repeat(58) + '1')).toBe(1e59);
		expect(evaluateNumber('9e999')).toBeNaN();
		expect(evaluateNumber('9E+308*10')).toBeNaN();
	});
	it('stays fast on its worst inputs', () => {
		const t0 = performance.now();
		for (let i = 0; i < 2000; i++) {
			evaluateNumber('('.repeat(31) + '1' + ')'.repeat(31));
			evaluateNumber('-'.repeat(64));
			evaluateNumber('x'.repeat(100000));
		}
		expect(performance.now() - t0).toBeLessThan(2000);
	});
	it('prototype names cannot reach anything', () => {
		for (const t of ['__proto__', 'constructor', 'prototype', '__defineGetter__', 'valueOf'])
			expect(evaluateNumber(t)).toBeNaN();
		expect(/** @type {any} */ ({}).polluted).toBeUndefined();
	});
	it('the module has no eval, no Function, no imports', () => {
		const src = readFileSync(new URL('../../src/lib/numberMaths.js', import.meta.url), 'utf8')
			.replace(/\/\/.*$/gm, '')
			.replace(/\/\*[\s\S]*?\*\//g, '');
		expect(src).not.toMatch(/\beval\s*\(/);
		expect(src).not.toMatch(/\bFunction\s*\(/);
		expect(src).not.toMatch(/new\s+Function/);
		expect(src).not.toMatch(/^\s*import\s/m);
	});
});

describe('parseRelative / applyRelative', () => {
	it.each([
		['+=2', '+', 2],
		['-=0.5', '-', 0.5],
		['*=1.5', '*', 1.5],
		['*=1,5', '*', 1.5],
		['/=4', '/', 4],
		['+=2*3', '+', 6],
		['  += 2 ', '+', 2],
		['-=-1', '-', -1]
	])('%j', (text, op, operand) => {
		expect(parseRelative(text)).toEqual({ op, operand });
	});
	it.each(['2', '+2', '=2', '+=', '+= ', '+=x', '+=1/0', '%=2', '+ =2', '2+=1', '+=+=1', null, 3])('%j is not one', (text) => {
		expect(parseRelative(text)).toBeNull();
	});
	it('applies per value', () => {
		expect(applyRelative(1, { op: '+', operand: 2 })).toBe(3);
		expect(applyRelative(4, { op: '-', operand: 0.5 })).toBe(3.5);
		expect(applyRelative(2, { op: '*', operand: 1.5 })).toBe(3);
		expect(applyRelative(3, { op: '/', operand: 4 })).toBe(0.75);
		expect(applyRelative(0.1, { op: '+', operand: 0.2 })).toBe(0.3);
		expect(applyRelative(1, { op: '/', operand: 0 })).toBeNaN();
		expect(applyRelative(NaN, { op: '+', operand: 2 })).toBe(2); // a missing value reads as 0
	});
});

describe('classifyNumberText', () => {
	it.each([
		['', 'plain'],
		['5', 'plain'],
		['-5', 'plain'],
		['+5', 'plain'],
		['1.5', 'plain'],
		['1,5', 'plain'],
		['12cm', 'plain'], // a unit suffix is the field's own path
		['1e-3', 'plain'], // the old parseFloat spelling stays where it was
		['-', 'plain'],
		['abc', 'plain'],
		['5-2', 'expression'],
		['5+', 'expression'],
		['2*', 'expression'],
		['(', 'expression'],
		['2*(3+1)', 'expression'],
		['-(1)', 'expression'],
		[' 3 - 1', 'expression'],
		['+=2', 'relative'],
		['*=1.5', 'relative'],
		['  -=1', 'relative']
	])('%j is %s', (text, kind) => {
		expect(classifyNumberText(text)).toBe(kind);
	});
});
