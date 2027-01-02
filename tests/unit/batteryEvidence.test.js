// desk.evidence (sweep-2, claude:9 ruling a): the pre-feature-peer rows kept as lane evidence against a fixed old tag,
// run by hand at a minor int. Every entry names a real suite, a tag, EVIDENCE_PREFEATURE=1, and the suite reads it.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { evidencePlan, passOf } = createRequire(import.meta.url)('../../scripts/ci/battery-desk.cjs');

const root = path.resolve(__dirname, '..', '..');
const battery = JSON.parse(fs.readFileSync(path.join(root, 'tests/e2e/battery.json'), 'utf8'));

describe('battery desk.evidence', () => {
	const ev = battery.desk.evidence;
	it('is an object (2.0: no fixed-tag evidence rows are left; a 1.x tab cannot link)', () => expect(typeof ev).toBe('object'));
	for (const [name, env] of Object.entries(ev)) {
		it(`${name}: a real suite that reads its EVIDENCE_* flag (PREFEATURE) and a fixed tag`, () => {
			const file = path.join(root, 'tests/e2e', `${name}.test.cjs`);
			expect(fs.existsSync(file)).toBe(true);
			const flag = env.EVIDENCE_REJOIN ? 'EVIDENCE_REJOIN' : 'EVIDENCE_PREFEATURE';
			expect(fs.readFileSync(file, 'utf8')).toContain(`${flag} === '1'`);
			expect(env[flag]).toBe('1');
			expect(typeof env.row).toBe('string');
			expect(Object.values(env).some((v) => /^v\d+\.\d+\.\d+$/.test(String(v)))).toBe(true);
		});
	}
	// S2 (claude:9 on #814): the rows have a command (battery-desk.cjs evidence) and print EVIDENCE ONLY when not run
	it('every evidence suite prints EVIDENCE ONLY when its flag is off', () => {
		for (const name of Object.keys(ev)) expect(fs.readFileSync(path.join(root, 'tests/e2e', `${name}.test.cjs`), 'utf8'), name).toContain('h.evidenceOnly(');
	});
	it('the evidence pass serves each entry\'s tag and sets its flag; row / tag are words', () => {
		const { spec, flags } = evidencePlan(battery);
		for (const [name, env] of Object.entries(ev)) {
			expect(Object.values(spec[name]).length, name).toBeGreaterThan(0);
			for (const v of Object.values(spec[name])) expect(String(v)).toMatch(/^v\d+\.\d+\.\d+$/);
			expect(Object.keys(flags[name]).every((k) => k.startsWith('EVIDENCE_') && env[k] === '1')).toBe(true);
			expect(spec[name].row ?? spec[name].tag).toBeUndefined();
		}
		expect(passOf(['--evidence'])).toBe('evidence');
	});
	it('an evidence suite is not an unlisted gate surprise: it is a battery suite', () => {
		for (const name of Object.keys(ev)) expect(Object.keys(battery.suites).includes(name)).toBe(true);
	});
});
