// battery.cjs plan --only (deps.yml workflow_dispatch input `only`): one optional shard per named suite.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { onlyMatrix } = require('../../scripts/ci/battery.cjs');

/** @type {any} */
const b = { suites: { 'game-shell': 120, 'image-noise': 260, 'MOD:untangle': 30 } };

describe('battery plan --only', () => {
	it('gives each named suite its own shard, carrying its name', () => {
		expect(onlyMatrix(b, 'game-shell, image-noise')).toEqual([
			{ shard: 1, of: 2, suites: 1, est: 2, only: 'game-shell' },
			{ shard: 2, of: 2, suites: 1, est: 4, only: 'image-noise' }
		]);
	});
	it('drops repeats and empty items', () => {
		expect(onlyMatrix(b, 'MOD:untangle,,MOD:untangle,').map((s) => s.only)).toEqual([
			'MOD:untangle'
		]);
	});
	it('refuses names that are not battery suites', () => {
		expect(() => onlyMatrix(b, 'game-shell,$(id)')).toThrow(/not a battery suite: \$\(id\)/);
	});
	it('refuses an empty list and more than 20 suites', () => {
		expect(() => onlyMatrix(b, ' , ')).toThrow(/no suite named/);
		const many = {
			suites: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`s${i}`, 60]))
		};
		expect(() => onlyMatrix(/** @type {any} */ (many), Object.keys(many.suites).join(','))).toThrow(
			/at most 20/
		);
	});
});
