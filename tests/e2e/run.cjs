// Sequential e2e runner: `npm run e2e` (all) or `npm run e2e -- ping drawing`.
// Tests share the dev server + PeerJS cloud, so they must not run in parallel.
//
// mac-test-health-2b: a suite cut by the cap (or killed by any signal) is NEVER silent. It
// used to read as "N suites in 480s" with the suite's last check simply missing; now it
// prints `FAIL run.cjs: <suite> stopped at the 8-minute cap` (fail~ counts it) and the run
// exits 1, even when the suite traps SIGTERM and exits 0. Split a long suite; never raise
// the cap (CLAUDE.md, "the runner kills a suite at 8 minutes").

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const CAP_MS = 8 * 60 * 1000;

/** @param {number} ms */
function capLabel(ms) {
	return ms % 60000 === 0 ? ms / 60000 + '-minute' : ms + ' ms';
}

/**
 * Run one suite file under the cap. `failLine` is null for a pass and for an ordinary
 * non-zero exit (the suite printed its own FAIL lines); it names the cap or the signal
 * when the runner, not the suite, ended it.
 * @param {string} file absolute path of the suite
 * @param {{capMs?: number, stdio?: any}} [opts]
 */
function runSuite(file, opts = {}) {
	const capMs = opts.capMs ?? CAP_MS;
	const name = path.basename(file);
	const result = spawnSync('node', [file], { stdio: opts.stdio ?? 'inherit', timeout: capMs });
	const code = /** @type {any} */ (result.error)?.code;
	let failLine = null;
	if (code === 'ETIMEDOUT') {
		failLine = 'FAIL run.cjs: ' + name + ' stopped at the ' + capLabel(capMs) + ' cap';
	} else if (result.error) {
		failLine = 'FAIL run.cjs: ' + name + ' did not run (' + (code || result.error.message) + ')';
	} else if (result.signal) {
		failLine = 'FAIL run.cjs: ' + name + ' killed by ' + result.signal;
	}
	const passed = !failLine && result.status === 0;
	return {
		name,
		passed,
		timedOut: code === 'ETIMEDOUT',
		status: result.status,
		signal: result.signal,
		failLine
	};
}

/**
 * @param {string[]} argv suite filters (as after `npm run e2e --`)
 * @param {{dir?: string, capMs?: number, log?: (s: string) => void, stdio?: any}} [opts]
 * @returns {number} the exit code
 */
function main(argv, opts = {}) {
	const dir = opts.dir ?? __dirname;
	const log = opts.log ?? ((s) => console.log(s));
	const all = fs
		.readdirSync(dir)
		.filter((file) => file.endsWith('.test.cjs'))
		.sort();
	const args = argv.filter((a) => a !== 'all');
	// `@lock` = the 38 R1 behaviour lock (tests/e2e/lock.json), matched by EXACT suite name
	const lock = args.includes('@lock') ? require(path.join(dir, 'lock.json')) : null;
	const lockNames = lock ? [...lock.suites, ...lock.adopted].map((n) => n + '.test.cjs') : [];
	const rest = args.filter((a) => a !== '@lock');
	const chosen =
		args.length === 0
			? all
			: all.filter((f) => lockNames.includes(f) || rest.some((a) => f.includes(a)));

	if (chosen.length === 0) {
		log('No tests match. Available: ' + all.join(', '));
		return 1;
	}

	const failed = [];
	const capped = [];
	const started = Date.now();
	for (const file of chosen) {
		log('\n=== ' + file + ' ===');
		const r = runSuite(path.join(dir, file), { capMs: opts.capMs, stdio: opts.stdio });
		if (r.failLine) log(r.failLine);
		if (r.timedOut) capped.push(file);
		if (!r.passed) failed.push(file);
	}
	log('\n' + chosen.length + ' suites in ' + Math.round((Date.now() - started) / 1000) + 's');
	if (capped.length)
		log(
			'CUT AT THE ' + capLabel(opts.capMs ?? CAP_MS).toUpperCase() + ' CAP: ' + capped.join(', ')
		);
	log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL SUITES PASS');
	return failed.length ? 1 : 0;
}

module.exports = { CAP_MS, capLabel, runSuite, main };

if (require.main === module) process.exit(main(process.argv.slice(2)));
