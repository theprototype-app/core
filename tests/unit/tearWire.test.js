// @ts-nocheck
// Tearing on the wire, in the settings and from the connected AI.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateWireMessage } from '../../src/lib/wireValidate.js';
import { clothOf } from '../../src/lib/softbody/clothCore.js';
import { TEAR_PRESETS, tearOf } from '../../src/lib/softbody/tearCore.js';

const uuid = '11111111-1111-4111-8111-111111111111';
const ok = (d) => {
	const r = validateWireMessage(d);
	return r === true || r?.ok === true || r === null || r === undefined;
};

describe('clothtear', () => {
	const rip = [0, 0, 0, 1, 0, 0];
	it('takes a tear', () => expect(ok({ type: 'clothtear', uuid, n: 0, rips: [rip] })).toBe(true));
	it('drops anything else', () => {
		for (const bad of [{ uuid: 5 }, { n: -1 }, { n: 'x' }, { rips: 'x' }, { rips: ['x'] }, { rips: [[0, 0, 0, NaN, 0, 0]] }, { rips: Array(161).fill(rip) }]) expect(ok({ type: 'clothtear', uuid, n: 0, rips: [rip], ...bad })).toBe(false);
	});
});

describe('cloth.tear', () => {
	it('is part of the cloth only when it does something', () => {
		expect('tear' in clothOf({ fabric: 'silk' })).toBe(false);
		expect('tear' in clothOf({ tear: { strength: 1 } })).toBe(false);
		expect(clothOf({ tear: { on: true } }).tear.on).toBe(true);
		const c = clothOf({ fabric: 'silk', tear: { on: true, blades: [uuid], worn: 0.3 } });
		expect(clothOf(JSON.parse(JSON.stringify(c)))).toEqual(c);
	});
	it('a block with endless lists is refused before anybody reads it', () => {
		const send = (tear) => ok({ type: 'objectparams', parameter: 'cloth', uuid, cloth: { fabric: 'silk', tear } });
		expect(send({ on: true, cuts: [[0, 0, 0, 1, 0, 0]] })).toBe(true);
		for (const bad of [{ cuts: Array(65).fill(0) }, { lines: Array(65).fill(0) }, { blades: Array(65).fill('a') }, { cuts: [Array(65).fill(0)] }]) expect(send(bad)).toBe(false);
		// no block at all is let through and read as nothing
		for (const none of [7, []]) expect('tear' in clothOf({ tear: none })).toBe(false);
	});
	it('the biggest cloth its own settings can make gets through', () => {
		const far = (i) => -9999.123456789012 - i / 1000;
		const id = (i) => String(i).padStart(64, 'a');
		const c = clothOf({
			points: Array.from({ length: 64 }, (_, i) => [far(i), far(i), far(i)]), to: { uuid: id(0), rel: Array(16).fill(far(0)), bone: 'b'.repeat(128) },
			tear: { on: true, blades: Array.from({ length: 8 }, (_, i) => id(i)), lines: Array.from({ length: 16 }, (_, i) => [far(i), far(i), far(i), 1.1234, 1.1234, 1.1234]), cuts: Array.from({ length: 48 }, (_, i) => [far(i), far(i), far(i), far(0), far(0), far(99)]) }
		});
		expect([c.points.length, c.tear.lines.length, c.tear.cuts.length, c.tear.blades.length]).toEqual([64, 16, 48, 8]);
		expect(JSON.stringify(c).length).toBeGreaterThan(8192);
		expect(ok({ type: 'objectparams', parameter: 'cloth', uuid, cloth: c })).toBe(true);
	});
	it('every preset is a setting', () => {
		for (const p of Object.values(TEAR_PRESETS)) expect(tearOf(p)).toMatchObject(p);
	});
});

describe('the Play boot', () => {
	it('carries none of the tearing code', () => {
		const read = (f) => readFileSync(new URL('../../src/lib/' + f, import.meta.url), 'utf8');
		for (const f of ['flowRuntime.js', 'softbody/softProps.js', 'softbody/softLoad.js', 'softbody/softPresets.js', 'wire/apply.js', 'wire/handshake.js', 'physics.js']) expect(read(f)).not.toMatch(/^import .*softbody\/?.*(tear|clothCore|index)/m);
	});
});
