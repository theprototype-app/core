#!/usr/bin/env node
// fix-e2e-exit-codes (claude:9 ruling 29 Nov 2026 (d)): AN E2E SUITE THAT COUNTS FAILURES MUST EXIT ON THEM.
// ~50 suites ended with a bare `await browser.close()` instead of `await h.finish(browser)`, so a failed
// h.check printed FAIL and the process still exited 0; a runner that trusted the exit code counted the suite
// green (seven of them in the 1.87.0 battery). helpers.cjs now has an exit backstop, but finish() is still
// THE way to end a suite: it is what asserts the pages' render errors. This check refuses, per
// tests/e2e/*.test.cjs:
//   1. a suite that calls a counting helper (h.check / h.eventually / h.eventuallyAfter / h.closePeer, or a
//      destructured check) and never calls finish(browser);
//   2. a suite that keeps its OWN failure counter (function check ... failures++) and never exits on it
//      (process.exit(failures ? 1 : 0) or finish);
//   3. a suite whose last statement is browser.close() (a finish earlier in a branch does not cover the end).
// A suite with a real reason carries `e2e-exit-ok: <reason>` anywhere in the file.
//   node scripts/check-e2e-exit.cjs [dir]   (default: tests/e2e)
const fs = require('fs');
const path = require('path');

// Converted by 107b-int-2 (its own gate, ruling (a)), not by this lane: listed so this check can land
// before int-2 does. An entry that no longer needs it only warns; delete it when it does.
const OWNED_ELSEWHERE = new Set([
	'connector-faces-107b.test.cjs',
	'connector-play-107b.test.cjs',
	'connector-grants-107b.test.cjs',
	'connector-history-107b.test.cjs',
	'agent-rig.test.cjs'
]);

/** @param {string} s */
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** drop // and block comments (good enough for these files: a "//" inside a string only loses the rest of its line) @param {string} text */
function stripComments(text) {
	return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
}

/** the last line that is not blank and not only brackets/parens/semicolons (a `})();` tail) @param {string} code */
function lastStatement(code) {
	const lines = code.split('\n');
	for (let i = lines.length - 1; i >= 0; i--) {
		const l = lines[i].trim();
		if (!l || /^[(){}[\];,\s]*$/.test(l)) continue;
		return l;
	}
	return '';
}

/**
 * @param {string} text a suite's source
 * @returns {{rule: number, message: string}[]}
 */
function lintSuite(text) {
	if (/e2e-exit-ok\s*:/.test(text)) return [];
	const code = stripComments(text);
	/** @type {{rule: number, message: string}[]} */
	const problems = [];
	const helperRequire = /require\(\s*['"`]\.\/helpers(?:\.cjs)?['"`]\s*\)/;
	const aliases = [...code.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*require\(\s*['"`]\.\/helpers(?:\.cjs)?['"`]\s*\)/g)].map((m) => m[1]);
	const destructured = [...code.matchAll(/(?:const|let|var)\s*\{([^}]*)\}\s*=\s*(?:require\(\s*['"`]\.\/helpers(?:\.cjs)?['"`]\s*\)|(\w+))/g)]
		.filter((m) => !m[2] || aliases.includes(m[2]))
		.flatMap((m) => m[1].split(',').map((s) => s.trim().split(/\s*:\s*/).pop() ?? ''))
		.filter(Boolean);
	const counting = ['check', 'eventually', 'eventuallyAfter', 'closePeer'];
	const ownCounter = /function\s+check\s*\(/.test(code) && /failures\s*(\+\+|\+=)/.test(code);
	const helperChecks =
		helperRequire.test(code) &&
		(aliases.some((a) => new RegExp(`\\b${escapeRe(a)}\\s*\\.\\s*(${counting.join('|')})\\s*\\(`).test(code)) ||
			(!ownCounter && destructured.some((n) => counting.includes(n) && new RegExp(`(^|[^.\\w])${n}\\s*\\(`, 'm').test(code))));
	const finishes = /(^|[^\w])finish\s*(\?\.)?\s*\(/m.test(code);
	const ownExit = /process\.exit\s*\([^)]*fail/i.test(code) || /process\.exitCode\s*=[^;\n]*fail/i.test(code);

	if (helperChecks && !finishes) problems.push({ rule: 1, message: 'calls h.check (or eventually/closePeer) but never ends with await h.finish(browser): a failed check exits 0' });
	if (ownCounter && !ownExit && !finishes) problems.push({ rule: 2, message: 'counts its own failures but never exits non-zero on them (process.exit(failures ? 1 : 0))' });
	if ((helperChecks || ownCounter) && /\bbrowser\s*\.\s*close\s*\(\s*\)/.test(lastStatement(code)) && !/finish\s*(\?\.)?\s*\(/.test(lastStatement(code)))
		problems.push({ rule: 3, message: 'ends with browser.close(): end it with await h.finish(browser), which closes the browser and exits with the right code' });
	return problems;
}

const DEFAULT_DIR = path.join(__dirname, '..', 'tests', 'e2e');

/**
 * Lint every suite in a directory. `problems` are the lines that fail the check, `notes` are allowlist entries to delete.
 * @param {string} [dir]
 * @returns {{files: number, problems: string[], notes: string[]}}
 */
function lintDir(dir = DEFAULT_DIR) {
	const files = fs.readdirSync(dir).filter((f) => f.endsWith('.test.cjs')).sort();
	/** @type {string[]} */
	const problems = [];
	/** @type {string[]} */
	const notes = [];
	for (const f of files) {
		const found = lintSuite(fs.readFileSync(path.join(dir, f), 'utf8'));
		if (OWNED_ELSEWHERE.has(f)) {
			if (!found.length) notes.push(`check:e2e-exit: note: ${f} passes now, delete it from OWNED_ELSEWHERE`);
			continue;
		}
		for (const p of found) problems.push(`${path.join(dir, f)}: rule ${p.rule}: ${p.message}`);
	}
	return { files: files.length, problems, notes };
}

/** print a lintDir result; true when clean @param {ReturnType<typeof lintDir>} r @param {string} dir */
function report(r, dir) {
	for (const line of [...r.notes, ...r.problems]) console.log(line);
	if (r.problems.length) {
		console.log(`\ncheck:e2e-exit: ${r.problems.length} problem(s) in ${dir} — a suite that counts failures must exit on them (\`e2e-exit-ok: <reason>\` in the file for a real exception)`);
		return false;
	}
	console.log(`check:e2e-exit: clean (${r.files} suites)`);
	return true;
}

if (require.main === module) {
	const dir = process.argv[2] ?? DEFAULT_DIR;
	if (!report(lintDir(dir), dir)) process.exit(1);
}

module.exports = { lintSuite, lintDir, report, lastStatement, OWNED_ELSEWHERE };
