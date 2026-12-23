// @ts-nocheck
// Breaking on the wire and in the boot.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateWireMessage } from '../../src/lib/wireValidate.js';

const uuid = '11111111-1111-4111-8111-111111111111';
const ok = (d) => {
	const r = validateWireMessage(d);
	return r === true || r?.ok === true || r === null || r === undefined;
};
const hit = { p: [0, 0, 0], d: [0, 0, 1], w: 2, t: 5, loose: [1, 2], falls: [[3, 4]] };

describe('breakhit', () => {
	it('takes a hit, and none (whole again)', () => {
		expect(ok({ type: 'breakhit', uuid, n: 0, hits: [hit] })).toBe(true);
		expect(ok({ type: 'breakhit', uuid, n: 0, hits: [] })).toBe(true);
	});
	it('one hit names at most as many pieces as a thing can have', () => {
		const ids = (n, from = 0) => Array.from({ length: n }, (_, i) => from + i);
		expect(ok({ type: 'breakhit', uuid, n: 0, hits: [{ ...hit, loose: ids(200), falls: [ids(200, 200)] }] })).toBe(true);
		expect(ok({ type: 'breakhit', uuid, n: 0, hits: [{ ...hit, loose: ids(200), falls: [ids(200, 200), [1]] }] })).toBe(false);
		expect(ok({ type: 'breakhit', uuid, n: 0, hits: [{ ...hit, loose: [], falls: Array(200).fill(ids(200)) }] })).toBe(false);
	});
	it('drops anything else', () => {
		const long = Array.from({ length: 201 }, (_, i) => i);
		for (const bad of [{ uuid: 5 }, { n: -1 }, { hits: 'x' }, { hits: [null] }, { hits: Array(65).fill(hit) }, { hits: [{ ...hit, p: ['a'] }] }, { hits: [{ ...hit, loose: long }] }, { hits: [{ ...hit, falls: [long] }] }, { hits: [{ ...hit, falls: Array(201).fill([1]) }] }]) expect(ok({ type: 'breakhit', uuid, n: 0, hits: [hit], ...bad })).toBe(false);
	});
});

describe('the setting', () => {
	const send = (breakable) => ok({ type: 'objectparams', parameter: 'breakable', uuid, breakable });
	it('is a small block, or null', () => {
		expect(send({ pattern: 'brick', pieces: 60 })).toBe(true);
		expect(send(null)).toBe(true);
		for (const bad of ['x', [], { pattern: Array(100).fill('a') }]) expect(send(bad)).toBe(false);
	});
});

describe('the Play boot', () => {
	it('carries none of the breaking code', () => {
		const read = (f) => readFileSync(new URL('../../src/lib/' + f, import.meta.url), 'utf8');
		for (const f of ['flowRuntime.js', 'softbody/softProps.js', 'wire/apply.js', 'wire/handshake.js', 'physics.js']) expect(read(f)).not.toMatch(/^import .*(breaking\/|softLoad)/m);
	});
});
