// 2.0-n3c (planner Q3): the script api's contract number. Scripts probe `(api.version ?? 1) >= 2` for self() / stamp();
// the host api (flowRuntime.scriptApi) and the sandbox guest's api (sandbox/scripts.js) must say the same number.
// 96 R2: the number is 3 since bone() / bones() / ik() / ground() / motion() joined (probe `>= 3`); the checks below
// still hold the two literals together and now also pin the five new names on the side that owns each.
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SCRIPT_API_VERSION } from '../../src/lib/scriptIO.js';

const GUEST = readFileSync(new URL('../../src/lib/sandbox/scripts.js', import.meta.url), 'utf8');
const HOST = readFileSync(new URL('../../src/lib/flowRuntime.js', import.meta.url), 'utf8');

describe('script api version', () => {
	test('is 3: self() and stamp() (2), then the bones api (3)', () => {
		expect(SCRIPT_API_VERSION).toBe(3);
	});
	test('the sandbox guest api carries the same literal, beside self and stamp', () => {
		const api = GUEST.slice(GUEST.indexOf('const api = Object.freeze({'), GUEST.indexOf('});', GUEST.indexOf('const api = Object.freeze({')));
		expect(api).toMatch(new RegExp('version: ' + SCRIPT_API_VERSION + ','));
		expect(api).toMatch(/\bself: \(\) =>/);
		expect(api).toMatch(/\bstamp: \(input\) =>/);
		for (const name of ['bone', 'bones', 'ik', 'ground', 'motion']) expect(api).toMatch(new RegExp('\\b' + name + ': \\('));
	});
	test('the host api publishes the constant', () => {
		const api = HOST.slice(HOST.indexOf('export function scriptApi('), HOST.indexOf('export function scriptApi(') + 600);
		expect(api).toMatch(/version: SCRIPT_API_VERSION/);
	});
	test('the host answers the two scene reads of version 3 (the bones themselves stay in the guest)', () => {
		const from = HOST.indexOf('export function scriptApi(');
		const api = HOST.slice(from, HOST.indexOf('\nexport ', from + 10));
		expect(api).toMatch(/\bground\(/);
		expect(api).toMatch(/\bmotion\(/);
	});
});
