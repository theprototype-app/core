// mac-test-health-2b: tests/e2e/run.cjs must never kill a suite silently. A suite cut by
// the cap prints a FAIL line naming the cap (fail~ counts it) and the run exits non-zero,
// even when the suite traps SIGTERM and exits 0. Fake suites + a short cap; the real
// 8-minute value is asserted unchanged.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { CAP_MS, capLabel, runSuite, main } = require('../e2e/run.cjs');

const FAIL_RE = /^\s*(FAIL\b|not ok\b)/; // the battery's fail~ count
/** @type {string} */
let dir = '';

/** @param {string} name @param {string} body */
function suite(name, body) {
	fs.writeFileSync(path.join(dir, name), body);
	return path.join(dir, name);
}

beforeAll(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-cap-'));
	suite('a-pass.test.cjs', 'process.exit(0);\n');
	suite('b-slow.test.cjs', 'setTimeout(() => process.exit(0), 20000);\n');
	// traps the runner's SIGTERM and reports success: the old runner read rc 0 here
	suite(
		'c-trap.test.cjs',
		"process.on('SIGTERM', () => process.exit(0));\nsetTimeout(() => process.exit(0), 20000);\n"
	);
	suite('d-red.test.cjs', "console.log('FAIL own check');\nprocess.exit(1);\n");
});

afterAll(() => {
	fs.rmSync(dir, { recursive: true, force: true });
});

describe('e2e runner cap', () => {
	it('keeps the 8-minute cap', () => {
		expect(CAP_MS).toBe(8 * 60 * 1000);
	});

	it('names the cap when a suite outlives it', () => {
		const r = runSuite(path.join(dir, 'b-slow.test.cjs'), { capMs: 300, stdio: 'ignore' });
		expect(r.timedOut).toBe(true);
		expect(r.passed).toBe(false);
		expect(r.failLine).toBe('FAIL run.cjs: b-slow.test.cjs stopped at the 300 ms cap');
		expect(FAIL_RE.test(String(r.failLine))).toBe(true);
	});

	it('says "8-minute" for the real cap value', () => {
		expect(capLabel(CAP_MS)).toBe('8-minute');
		const r = runSuite(path.join(dir, 'a-pass.test.cjs'), { stdio: 'ignore' });
		expect(r).toMatchObject({ passed: true, timedOut: false, failLine: null });
	});

	it('fails a capped suite even when it traps SIGTERM and exits 0', () => {
		const r = runSuite(path.join(dir, 'c-trap.test.cjs'), { capMs: 300, stdio: 'ignore' });
		expect(r.status).toBe(0);
		expect(r.timedOut).toBe(true);
		expect(r.passed).toBe(false);
		expect(r.failLine).toMatch(/^FAIL run\.cjs: c-trap\.test\.cjs stopped at the 300 ms cap$/);
	});

	it('runs the whole set: exit 1, one FAIL line per capped suite, the rest untouched', () => {
		/** @type {string[]} */
		const lines = [];
		const rc = main([], {
			dir,
			capMs: 300,
			stdio: 'ignore',
			log: (/** @type {string} */ s) => lines.push(s)
		});
		expect(rc).toBe(1);
		const fails = lines.filter((l) => FAIL_RE.test(l));
		expect(fails).toEqual([
			'FAIL run.cjs: b-slow.test.cjs stopped at the 300 ms cap',
			'FAIL run.cjs: c-trap.test.cjs stopped at the 300 ms cap'
		]);
		expect(lines).toContain('CUT AT THE 300 MS CAP: b-slow.test.cjs, c-trap.test.cjs');
		expect(lines).toContain('FAILED: b-slow.test.cjs, c-trap.test.cjs, d-red.test.cjs');
	});

	it('an all-green run still exits 0 with no runner FAIL line', () => {
		/** @type {string[]} */
		const lines = [];
		const rc = main(['a-pass'], {
			dir,
			capMs: 5000,
			stdio: 'ignore',
			log: (/** @type {string} */ s) => lines.push(s)
		});
		expect(rc).toBe(0);
		expect(lines.filter((l) => FAIL_RE.test(l))).toEqual([]);
		expect(lines).toContain('ALL SUITES PASS');
	});
});
