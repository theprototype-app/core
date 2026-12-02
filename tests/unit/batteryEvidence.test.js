// desk.evidence (sweep-2, claude:9 ruling a): the pre-feature-peer rows kept as lane evidence against a fixed old tag,
// run by hand at a minor int. Every entry names a real suite, a tag, EVIDENCE_PREFEATURE=1, and the suite reads it.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..', '..');
const battery = JSON.parse(fs.readFileSync(path.join(root, 'tests/e2e/battery.json'), 'utf8'));

describe('battery desk.evidence', () => {
	const ev = battery.desk.evidence;
	it('has entries', () => expect(Object.keys(ev).length).toBeGreaterThan(0));
	for (const [name, env] of Object.entries(ev)) {
		it(`${name}: a real suite that reads its EVIDENCE_* flag (PREFEATURE, or REJOIN for vector-old-peer sec 4) and a fixed tag`, () => {
			const file = path.join(root, 'tests/e2e', `${name}.test.cjs`);
			expect(fs.existsSync(file)).toBe(true);
			const flag = env.EVIDENCE_REJOIN ? 'EVIDENCE_REJOIN' : 'EVIDENCE_PREFEATURE';
			expect(fs.readFileSync(file, 'utf8')).toContain(`${flag} === '1'`);
			expect(env[flag]).toBe('1');
			expect(typeof env.row).toBe('string');
			expect(Object.values(env).some((v) => /^v\d+\.\d+\.\d+$/.test(String(v)))).toBe(true);
		});
	}
	it('an evidence suite is not an unlisted gate surprise: it is a battery suite', () => {
		for (const name of Object.keys(ev)) expect(Object.keys(battery.suites).includes(name)).toBe(true);
	});
});
