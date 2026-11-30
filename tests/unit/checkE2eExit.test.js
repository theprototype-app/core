// fix-e2e-exit-codes: the e2e exit-code check (scripts/check-e2e-exit.cjs) — what it refuses and what it lets
// through — and the helpers.cjs exit backstop it stands behind (a failed check never exits 0).
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
const require = createRequire(import.meta.url);
const { lintSuite, OWNED_ELSEWHERE } = require('../../scripts/check-e2e-exit.cjs');

const head = "const h = require('./helpers.cjs');\n";
/** @param {string} body */
const suite = (body) => head + 'h.run(async () => {\n\tconst browser = await h.launch();\n' + body + '\n});\n';
/** @param {string} text */
const rules = (text) => lintSuite(text).map((/** @type {{rule: number}} */ p) => p.rule);

describe('check:e2e-exit refuses', () => {
	it('h.check and a bare browser.close() at the end (rules 1 and 3)', () => {
		expect(rules(suite("\th.check(ok, 'x');\n\tawait browser.close();"))).toEqual([1, 3]);
	});
	it('h.eventually with no finish anywhere', () => {
		expect(rules(suite("\tawait h.eventually(f, p, 'x');\n\tawait ctx.close();"))).toEqual([1]);
	});
	it('a destructured check with no finish', () => {
		const t = "const { check, launch } = require('./helpers.cjs');\n(async () => { const browser = await launch(); check(ok, 'x');\n\tawait browser.close();\n})();\n";
		expect(rules(t)).toEqual([1, 3]);
	});
	it('a check destructured from the alias', () => {
		expect(rules(head + 'const { check } = h;\nh.run(async () => {\n\tcheck(ok, "x");\n});\n')).toEqual([1]);
	});
	it('an own failure counter that never exits on it (rule 2)', () => {
		const t = "let failures = 0;\nfunction check(ok, l) { console.log((ok ? 'PASS ' : 'FAIL ') + l); if (!ok) failures++; }\ncheck(1 === 2, 'x');\nconsole.log('done');\n";
		expect(rules(t)).toEqual([2]);
	});
	it('a finish in a SKIP branch while the suite still ends in browser.close() (rule 3)', () => {
		expect(rules(suite("\tif (!x) return h.finish(browser);\n\th.check(ok, 'x');\n\tawait browser.close();"))).toEqual([3]);
	});
	it('even when a comment after the close mentions finish', () => {
		expect(rules(suite("\th.check(ok, 'x');\n\tawait browser.close(); // not h.finish(browser)"))).toEqual([1, 3]);
	});
});

describe('check:e2e-exit lets through', () => {
	it('a suite that ends with h.finish(browser)', () => {
		expect(rules(suite("\th.check(ok, 'x');\n\tawait h.finish(browser);"))).toEqual([]);
	});
	it('h.finish?.(browser) and a destructured finish', () => {
		expect(rules(suite("\th.check(ok, 'x');\n\tawait h.finish?.(browser);"))).toEqual([]);
		expect(rules("const { check, finish, launch } = require('./helpers.cjs');\n(async () => { const browser = await launch(); check(ok, 'x');\n\tawait finish(browser);\n})();\n")).toEqual([]);
	});
	it('an own counter that exits on it', () => {
		const t = "let failures = 0;\nfunction check(ok, l) { if (!ok) failures++; }\ncheck(1 === 2, 'x');\nconsole.log(failures ? failures + ' FAILURES' : 'ALL PASS');\nprocess.exit(failures ? 1 : 0);\n";
		expect(rules(t)).toEqual([]);
	});
	it('a probe that counts nothing may end in browser.close()', () => {
		expect(rules(suite("\tconsole.log('MEASURE ' + JSON.stringify(m));\n\tawait browser.close();"))).toEqual([]);
	});
	it('a commented-out check counts nothing', () => {
		expect(rules(suite("\t// h.check(ok, 'x');\n\tawait browser.close();"))).toEqual([]);
	});
	it('the pragma', () => {
		expect(rules(suite("\th.check(ok, 'x'); // e2e-exit-ok: a probe, its caller reads the FAIL lines\n\tawait browser.close();"))).toEqual([]);
	});
	it('the shipped tests/e2e is clean (bar any suite another lane is still converting)', () => {
		const dir = path.join(__dirname, '..', 'e2e');
		const bad = fs
			.readdirSync(dir)
			.filter((f) => f.endsWith('.test.cjs') && !OWNED_ELSEWHERE.has(f))
			.filter((f) => lintSuite(fs.readFileSync(path.join(dir, f), 'utf8')).length);
		expect(bad).toEqual([]);
	});
});

describe('helpers.cjs exit backstop', () => {
	const helpers = path.join(__dirname, '..', 'e2e', 'helpers.cjs');
	/** @param {string} body */
	const runProbe = (body) => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-exit-'));
		const file = path.join(dir, 'probe.cjs');
		fs.writeFileSync(file, `const h = require(${JSON.stringify(helpers)});\nh.run(async () => {\n${body}\n});\n`);
		const r = spawnSync(process.execPath, [file], { encoding: 'utf8', timeout: 60000 });
		fs.rmSync(dir, { recursive: true, force: true });
		return r;
	};
	it('a failed check exits 1 when the body just returns', () => {
		const r = runProbe("\th.check(false, 'probe');");
		expect(r.status).toBe(1);
		expect(r.stdout).toMatch(/^FAIL probe$/m);
		expect(r.stdout).toMatch(/1 FAILURES/);
	}, 60000);
	it('a failed check exits 1 through an explicit process.exit(0)', () => {
		expect(runProbe("\th.check(false, 'probe');\n\tprocess.exit(0);").status).toBe(1);
	}, 60000);
	it('a clean run still exits 0, and a SKIP exit(0) stays 0', () => {
		expect(runProbe("\th.check(true, 'probe');").status).toBe(0);
		expect(runProbe("\tconsole.log('SKIP: nothing to do');\n\tprocess.exit(0);").status).toBe(0);
	}, 60000);
	it('an explicit non-zero exit code is kept', () => {
		expect(runProbe("\th.check(false, 'probe');\n\tprocess.exit(3);").status).toBe(3);
	}, 60000);
});
