// @ts-nocheck
// TEST-24: the public-runner optional set holds only renderer-neutral suites (a pixel suite cannot gate on the
// software renderer, so it runs on the GPU slots only); the required set and the local desk batteries are unchanged.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const bt = require('../../scripts/ci/battery.cjs');
const battery = require('../../tests/e2e/battery.json');

describe('runner battery shrink (TEST-24)', () => {
	it('every suite in the optional set is renderer-neutral', () => {
		const names = bt.assign(battery, 1, 'optional')[0].suites;
		expect(names.length).toBeGreaterThan(0);
		expect(names.filter((n) => !battery.rendererNeutral[n])).toEqual([]);
	});
	it('the flag off brings the pixel optionals back', () => {
		const off = { ...battery, ci: { ...battery.ci, optionalNeutralOnly: '' } };
		expect(bt.assign(off, 1, 'optional')[0].suites.length).toBeGreaterThan(bt.assign(battery, 1, 'optional')[0].suites.length);
	});
	it('the required set is not touched by the flag', () => {
		const off = { ...battery, ci: { ...battery.ci, optionalNeutralOnly: '' } };
		expect(bt.assign(off, 1, 'required')[0].suites).toEqual(bt.assign(battery, 1, 'required')[0].suites);
	});
});
