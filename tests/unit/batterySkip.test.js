// mac-built-app-2: a suite that SKIPs is never green. A suite that exits clean having passed no check and printed a
// SKIP line (the six built-only suites on any dev-server desk) is status `skip`: the desk summary prints
// `SKIP (needs a built app)` (or the suite's own reason) and diff counts the skips apart from the greens. And the two
// desk cases of the built-app pass: desk.built (the five APP_URL suites joined it) and desk.built-serve
// (stale-deploy-swap, which serves build/ itself, on a port of its own: BATTERY_SERVE_PORT).
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// the fake trees below run suites with no browser: they pass on a remote-only host too (scripts/ci/battery-host.cjs)
process.env.BATTERY_REMOTE_ONLY = '0';

const require = createRequire(import.meta.url);
const TOOL = path.resolve('scripts/ci/battery-desk.cjs');
const { skipOf, statusOf, skipLine, builtSkipsRed, builtSkipLine, servePortUrl, builtPick, deskEntries, classify } = require(TOOL);
const battery = require('../../tests/e2e/battery.json');

const SIX = ['csp-build', 'levels-export', 'stale-chunk', 'text-export', 'vector-2d-export', 'stale-deploy-swap'];
const FIVE = SIX.filter((n) => n !== 'stale-deploy-swap');
// mac-built-app-3: four more that SKIP wholesale on a dev server (no export-manifest), in desk.built after three green built runs each
const FOUR = ['export-crazygames', 'export-licences', 'export-offline', 'game-menus-92-export'];
const b = { suites: { a: 1, exp: 1, other: 1, own: 1 }, modules: {}, desk: { built: ['exp'], 'built-serve': ['own'] }, skip: {}, optional: {}, ci: {}, shards: 1 };
const clean = { rc: 0, pass: 0, fail: 0 };

describe('skipOf: which attempts proved nothing', () => {
	it('clean exit, no check passed, a SKIP line: a skip, with its reason', () => {
		expect(skipOf(b, 'exp', 'SKIP: no policy on this page\n', clean)).toBe('needs a built app');
		expect(skipOf(b, 'own', 'SKIP: whatever\n', clean)).toBe('needs a built app');
		// not on a built list, but the line names the build
		expect(skipOf(b, 'a', 'SKIP: no build/export-manifest.json — run against `npm run build`\n', clean)).toBe('needs a built app');
		expect(skipOf(b, 'a', 'SKIP: no build (npm run build first)\n', clean)).toBe('needs a built app');
		// any other reason is the suite's own words
		expect(skipOf(b, 'other', '[helpers] up\nSKIP: no sibling scenes checkout\n', clean)).toBe('no sibling scenes checkout');
		expect(skipOf(b, 'other', '\x1b[33mSKIP\x1b[0m\n', clean)).toBe('skipped');
	});
	it('not a skip: a check passed, it failed, it crashed, or it printed no SKIP line', () => {
		expect(skipOf(b, 'exp', 'SKIP 6: dev-server section\nPASS the rest\n', { ...clean, pass: 1 })).toBeUndefined();
		expect(skipOf(b, 'exp', 'SKIP: x\nFAIL y\n', { ...clean, fail: 1 })).toBeUndefined();
		expect(skipOf(b, 'exp', 'SKIP: x\n', { ...clean, rc: 1 })).toBeUndefined();
		expect(skipOf(b, 'exp', 'SKIP: x\n', { ...clean, rc: null })).toBeUndefined();
		expect(skipOf(b, 'exp', 'nothing to say\n', clean)).toBeUndefined();
		// the word inside a line is not a SKIP line
		expect(skipOf(b, 'exp', 'we do not SKIP here\n', clean)).toBeUndefined();
	});
	it('statusOf: a skip is never pass', () => {
		expect(statusOf({ ...clean, last: '', secs: 0, fps: [], skip: 'needs a built app' })).toBe('skip');
		expect(statusOf({ ...clean, pass: 3, last: '', secs: 0, fps: [] })).toBe('pass');
		expect(statusOf({ ...clean, rc: 1, last: '', secs: 0, fps: [], skip: 'x' })).toBe('red');
	});
	it('the summary line names each skip with its reason', () => {
		expect(skipLine([{ name: 'csp-build', why: 'needs a built app' }])).toBe('skip: 1 suites ran and proved nothing (each printed SKIP; not green): csp-build SKIP (needs a built app)');
		expect(skipLine([])).toBe('skip: 0 suites ran and proved nothing (each printed SKIP; not green)');
	});
	it('classify: a skip is counted apart, never green and never NEW', () => {
		const a = { rc: 0, secs: 1, pass: 0, fail: 0, last: 'SKIP: x', fps: [], skip: 'needs a built app' };
		const run = { name: 'r', root: '/', commit: 'c', slot: 's', started: 't', secs: 1, results: [{ name: 'exp', status: 'skip', first: a, fps: [] }] };
		const c = classify({ tag: 'v0', commit: 'c', made: 't', runs: [], suites: { exp: { status: 'pass', fps: [] } } }, [run]);
		expect(c.green).toEqual([]);
		expect(c.fresh).toEqual([]);
		expect(c.skip).toEqual([{ name: 'exp', why: 'needs a built app' }]);
	});
});

describe('desk.built-serve: built, on a port of its own', () => {
	const all = deskEntries(b).map((/** @type {[string, number]} */ [n]) => n);
	it('--no-built leaves it to the pass, --built-only runs it (with BATTERY_SERVE_PORT)', () => {
		const was = process.env.BATTERY_SERVE_PORT;
		try {
			delete process.env.BATTERY_SERVE_PORT;
			expect(builtPick(b, ['--no-built'], all).leftBuilt).toEqual(['exp', 'own']);
			expect(() => builtPick(b, ['--built-only'], all)).toThrow(/own serves the build itself .*BATTERY_SERVE_PORT/);
			// a pass that does not pick it needs no port
			expect(builtPick(b, ['--built-only'], ['exp']).names).toEqual(['exp']);
			process.env.BATTERY_SERVE_PORT = '7552';
			expect(builtPick(b, ['--built-only'], all).names).toEqual(['exp', 'own']);
		} finally {
			if (was === undefined) delete process.env.BATTERY_SERVE_PORT;
			else process.env.BATTERY_SERVE_PORT = was;
		}
	});
	it('its APP_URL is the built server with the port swapped', () => {
		expect(servePortUrl('https://localhost:7550/', '7552')).toBe('https://localhost:7552/');
		expect(servePortUrl('https://theprototype.app:7509/x/', '7511')).toBe('https://theprototype.app:7511/x/');
	});
});

describe('the real battery.json: the six SKIP-on-dev suites', () => {
	const built = battery.desk.built;
	const serve = battery.desk['built-serve'];
	it('the five APP_URL suites (and the four export suites) are desk.built; stale-deploy-swap is desk.built-serve only', () => {
		for (const n of [...FIVE, ...FOUR]) expect(built, n).toContain(n);
		expect(serve).toEqual(['stale-boot-card', 'stale-deploy-swap']);
		expect(built).not.toContain('stale-deploy-swap');
		const known = new Set(deskEntries(battery).map((/** @type {[string, number]} */ [n]) => n));
		for (const n of serve) expect(known.has(n), n).toBe(true);
	});
	it('each one is FIXTURE MISSING (rc 2) on a dev server, never a green SKIP (#771)', () => {
		for (const n of FOUR) expect(fs.readFileSync(path.resolve('tests/e2e', `${n}.test.cjs`), 'utf8'), n).toMatch(/h\.fixtureMissing\('(?:build\/)?export-manifest\.json/);
		for (const n of [...SIX, ...FOUR]) {
			const src = fs.readFileSync(path.resolve('tests/e2e', `${n}.test.cjs`), 'utf8');
			expect(src, n).toMatch(/h\.fixtureMissing\(/);
			expect(src, n).not.toMatch(/console\.log\('SKIP/);
		}
		// stale-deploy-swap serves build/ itself, on APP_URL's port
		expect(fs.readFileSync(path.resolve('tests/e2e/stale-deploy-swap.test.cjs'), 'utf8')).toMatch(/new URL\(h\.URL\)\.port/);
	});
});

describe('a run with a skip: the desk summary, baseline save and diff', () => {
	const setup = () => {
		const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bsk-'));
		const root = path.join(d, 'tree');
		fs.mkdirSync(path.join(root, 'tests/e2e'), { recursive: true });
		fs.mkdirSync(path.join(root, 'scripts/ci'), { recursive: true });
		for (const f of ['battery-desk.cjs', 'battery.cjs', 'battery-host.cjs', 'quarantine.cjs']) fs.copyFileSync(path.resolve('scripts/ci', f), path.join(root, 'scripts/ci', f));
		const marks = path.join(d, 'marks');
		fs.mkdirSync(marks);
		const mark = (/** @type {string} */ n) => `require('fs').appendFileSync(${JSON.stringify(path.join(marks, n))}, (process.env.APP_URL || '-') + '\\n');`;
		fs.writeFileSync(path.join(root, 'tests/e2e/a.test.cjs'), `${mark('a')} console.log('PASS a');\n`);
		fs.writeFileSync(path.join(root, 'tests/e2e/exp.test.cjs'), `${mark('exp')} console.log('SKIP: no build/export-manifest.json');\n`);
		fs.writeFileSync(path.join(root, 'tests/e2e/other.test.cjs'), `${mark('other')} console.log('SKIP: no sibling scenes checkout');\n`);
		fs.writeFileSync(path.join(root, 'tests/e2e/own.test.cjs'), `${mark('own')} console.log(process.env.APP_URL && new URL(process.env.APP_URL).port === '7552' ? 'PASS own on its port' : 'FAIL own on ' + process.env.APP_URL);\n`);
		const bj = { suites: { a: 10, exp: 30, other: 5, own: 5 }, modules: {}, desk: { built: ['exp'], 'built-serve': ['own'] }, shards: 1, skip: {}, optional: {}, exclude: {} };
		fs.writeFileSync(path.join(root, 'tests/e2e/battery.json'), JSON.stringify(bj));
		fs.writeFileSync(path.join(root, 'tests/e2e/quarantine.json'), '{}');
		const env = { ...process.env, BATTERY_QUEUE_HOST: '127.0.0.1', BATTERY_STATE: path.join(d, 'state'), APP_URL: '', BATTERY_COMMIT: 'test', BATTERY_HOST_PLATFORM: 'linux', BATTERY_SERVE_PORT: '' };
		const tool = path.join(root, 'scripts/ci/battery-desk.cjs');
		const go = (/** @type {string} */ cmd, /** @type {string} */ out, /** @type {string} */ name, /** @type {string[]} */ extra = [], /** @type {Record<string, string>} */ more = {}) =>
			spawnSync('node', [tool, cmd, '--battery', path.join(root, 'tests/e2e/battery.json'), '--root', root, '--out', out, '--name', name, '--no-retry', ...(cmd === 'queue' ? ['--workers', '1', '--slot', '', '--port', '5997'] : []), ...extra], { encoding: 'utf8', env: { ...env, ...more }, timeout: 60000 });
		return { d, marks, env, tool, go };
	};

	for (const cmd of ['run', 'queue']) {
		it(`${cmd}: a skip reads SKIP (needs a built app), is no green, and diff counts it (desk.built only when named: ruling A)`, () => {
			const { d, env, tool, go } = setup();
			const out = path.join(d, 'out');
			// neither flag = --no-built (claude:9 ruling A on #771): exp is left to the built pass and named
			const nb = go(cmd, path.join(d, 'nb'), 'u0', ['--only', 'a,exp,other']);
			expect(nb.status, nb.stderr).toBe(0);
			expect(nb.stdout).toMatch(/^built: 1 suites left to the built-app pass \(run --built-only\): exp$/m);
			expect(nb.stdout).toMatch(/BATTERY-DONE u0 .*: 2 suites, 1 green, 0 flaky, 0 red, 0 gone, 1 skip \(other\)/);
			// moved to desk.built-also (runs in the dev pass too), its SKIP on a dev server still reads SKIP (needs a built app)
			const bj = JSON.parse(fs.readFileSync(path.join(d, 'tree/tests/e2e/battery.json'), 'utf8'));
			bj.desk.built = [];
			bj.desk['built-also'] = ['exp'];
			fs.writeFileSync(path.join(d, 'tree/tests/e2e/battery.json'), JSON.stringify(bj));
			const r = go(cmd, out, 'u1', ['--only', 'a,exp,other']);
			expect(r.status, r.stderr).toBe(0);
			expect(r.stdout).toMatch(/BATTERY-DONE u1 .*: 3 suites, 1 green, 0 flaky, 0 red, 0 gone, 2 skip \(exp other\)|BATTERY-DONE u1 .*: 3 suites, 1 green, 0 flaky, 0 red, 0 gone, 2 skip \(other exp\)/);
			expect(r.stdout).toMatch(/^skip: 2 suites ran and proved nothing \(each printed SKIP; not green\): /m);
			expect(r.stdout).toContain('exp SKIP (needs a built app)');
			expect(r.stdout).toContain('other SKIP (no sibling scenes checkout)');
			if (cmd === 'run') expect(r.stdout).toMatch(/^exp rc=0 pass~0 fail~0 \d+s :: SKIP \(needs a built app\)$/m);
			const rec = JSON.parse(fs.readFileSync(path.join(out, 'u1.json'), 'utf8'));
			expect(rec.results.find((/** @type {any} */ x) => x.name === 'exp').status).toBe('skip');
			expect(rec.results.find((/** @type {any} */ x) => x.name === 'a').status).toBe('pass');
			expect(spawnSync('node', [tool, 'baseline', 'save', 'v0', out], { encoding: 'utf8', env }).stdout).toMatch(/\(1 green, 0 flaky, 0 red, 0 gone, 2 skip\)/);
			const df = spawnSync('node', [tool, 'diff', '--baseline', 'v0', out], { encoding: 'utf8', env });
			expect(df.status).toBe(0);
			expect(df.stdout).toMatch(/: 1 green, 0 flaky \(green on the retry\), 0 pre-existing, 0 NEW, 0 gone, 2 skip$/m);
			expect(df.stdout).toContain('exp SKIP (needs a built app)');
			fs.rmSync(d, { recursive: true, force: true });
		}, 90000);
	}

	it('the built-app pass runs the built-serve suite on BATTERY_SERVE_PORT, the built suite on APP_URL', () => {
		const { d, marks, go } = setup();
		const out = path.join(d, 'out');
		const no = go('run', out, 'p0', ['--built-only'], { APP_URL: 'https://localhost:7550/' });
		expect(no.status).not.toBe(0);
		expect(no.stderr).toMatch(/own serves the build itself .*BATTERY_SERVE_PORT/);
		const p = go('run', out, 'p1', ['--built-only'], { APP_URL: 'https://localhost:7550/', BATTERY_SERVE_PORT: '7552' });
		expect(p.stdout).toMatch(/^own rc=0 pass~1 fail~0 .*PASS own on its port/m);
		expect(fs.readFileSync(path.join(marks, 'own'), 'utf8')).toBe('https://localhost:7552/\n');
		expect(fs.readFileSync(path.join(marks, 'exp'), 'utf8')).toBe('https://localhost:7550/\n');
		// exp still printed SKIP in this toy tree: inside the built pass that is RED (mac-built-app-3), rc 1
		expect(p.status).toBe(1);
		expect(p.stdout).toMatch(/BATTERY-DONE p1 .*: 2 suites, 1 green, 0 flaky, 1 red \(exp\), 0 gone, \d+ min/);
		expect(fs.existsSync(path.join(marks, 'a'))).toBe(false);
		fs.rmSync(d, { recursive: true, force: true });
	}, 90000);

	// mac-built-app-3 (claude:9 on QUESTIONS-mac-built-app-2 fork 2): a SKIP inside --built-only stops a release
	for (const cmd of ['run', 'queue']) {
		it(`${cmd} --built-only: a skip is RED (rc 1) with a built-skip line, and diff reports it NEW`, () => {
			const { d, env, tool, go } = setup();
			const base = path.join(d, 'base');
			const out = path.join(d, 'out');
			// the baseline: exp green on a built pass (a toy exp that SKIPs when EXP_SKIP says the build is missing;
			// no APP_URL: queue workers would each look for a server of their own)
			fs.writeFileSync(path.join(d, 'tree/tests/e2e/exp.test.cjs'), `console.log(process.env.EXP_SKIP ? 'SKIP: no build/export-manifest.json' : 'PASS exp on the build');\n`);
			const g = go(cmd, base, 'b0', ['--built-only', '--only', 'exp']);
			expect(g.status, g.stdout + g.stderr).toBe(0);
			expect(spawnSync('node', [tool, 'baseline', 'save', 'vb', base], { encoding: 'utf8', env }).stdout).toMatch(/\(1 green, 0 flaky, 0 red, 0 gone\)/);
			const r = go(cmd, out, 'b1', ['--built-only', '--only', 'exp'], { EXP_SKIP: '1' });
			expect(r.status, r.stdout + r.stderr).toBe(1);
			// the suite's own words, not `needs a built app`: the build IS served here
			expect(r.stdout).toMatch(/^built-skip: 1 suites SKIPPED inside the built-app pass -- RED, the built pass exists to prove them: exp SKIP \(no build\/export-manifest\.json\)$/m);
			expect(r.stdout).toMatch(/BATTERY-DONE b1 .*: 1 suites, 0 green, 0 flaky, 1 red \(exp\), 0 gone, \d+ min/);
			// no `skip:` count: the skip is a red here, so a merged summary's skip count is not fed by the built pass
			expect(r.stdout).not.toMatch(/^skip: /m);
			const rec = JSON.parse(fs.readFileSync(path.join(out, 'b1.json'), 'utf8'));
			const exp = rec.results.find((/** @type {any} */ x) => x.name === 'exp');
			expect(exp.status).toBe('red');
			expect(exp.builtSkip).toBe('no build/export-manifest.json');
			expect(exp.first).toMatchObject({ skip: 'needs a built app', skipSaid: 'no build/export-manifest.json' });
			expect(exp.fps).toEqual(['exp :: SKIP inside the built-app pass (no build/export-manifest.json)']);
			const df = spawnSync('node', [tool, 'diff', '--baseline', 'vb', out], { encoding: 'utf8', env });
			expect(df.status).toBe(1);
			expect(df.stdout).toMatch(/0 green, .*, 1 NEW, 0 gone, 0 skip$/m);
			expect(df.stdout).toContain('NEW exp — green on the baseline');
			expect(df.stdout).toContain('SKIP inside the built-app pass (no build/export-manifest.json)');
			// the same skip OUTSIDE the built pass stays a skip (a count, rc 0): the rule is the built pass's only
			// (desk.built-also: the suite runs in the dev pass too; neither flag = --no-built otherwise, ruling A)
			const bj = JSON.parse(fs.readFileSync(path.join(d, 'tree/tests/e2e/battery.json'), 'utf8'));
			bj.desk.built = [];
			bj.desk['built-also'] = ['exp'];
			fs.writeFileSync(path.join(d, 'tree/tests/e2e/battery.json'), JSON.stringify(bj));
			const dev = go(cmd, path.join(d, 'dev'), 'd1', ['--only', 'exp'], { EXP_SKIP: '1' });
			expect(dev.status).toBe(0);
			expect(dev.stdout).toMatch(/BATTERY-DONE d1 .*0 red, 0 gone, 1 skip \(exp\)/);
			expect(dev.stdout).not.toMatch(/^built-skip: /m);
			fs.rmSync(d, { recursive: true, force: true });
		}, 90000);
	}
});

describe('merged runs: a skip that another run proved is not a skip (the release rule reads this count)', () => {
	const at = (/** @type {any} */ x = {}) => ({ rc: 0, secs: 1, pass: 0, fail: 0, last: '', fps: [], ...x });
	// one commit and one tree, clean: only such a set proves a skip (mac-built-app-4, batteryRunKey.test.js)
	const run = (/** @type {string} */ name, /** @type {any[]} */ results) => ({ name, root: '/', commit: 'c', sha: 'a'.repeat(40), dirty: false, tree: 't1', slot: 's', started: name, secs: 1, results });
	const bl = { tag: 'v0', commit: 'c', made: 't', runs: [], suites: { exp: { status: 'pass', fps: [] }, other: { status: 'pass', fps: [] } } };
	const dev = run('dev', [
		{ name: 'a', status: 'pass', first: at({ pass: 2 }), fps: [] },
		{ name: 'exp', status: 'skip', first: at({ skip: 'needs a built app' }), fps: [] },
		{ name: 'other', status: 'skip', first: at({ skip: 'no sibling scenes checkout' }), fps: [] },
	]);
	const built = run('built', [{ name: 'exp', status: 'pass', first: at({ pass: 5 }), fps: [] }]);
	it('classify: the built pass green takes the dev skip off the count, either order; an unproved skip stays', () => {
		for (const runs of [[dev, built], [built, dev]]) {
			const c = classify(bl, runs);
			expect(c.skip).toEqual([{ name: 'other', why: 'no sibling scenes checkout' }]);
			expect(c.proved).toEqual(['exp']);
			expect(c.green.sort()).toEqual(['a', 'exp']);
		}
		// a red in the built pass also counts as having run: it is red (and NEW here), not a skip
		const red = run('built', [{ name: 'exp', status: 'red', first: at({ rc: 1, fps: ['exp :: x'] }), fps: ['exp :: x'] }]);
		const c = classify(bl, [dev, red]);
		expect(c.proved).toEqual(['exp']);
		expect(c.fresh.map((/** @type {{ name: string }} */ f) => f.name)).toEqual(['exp']);
		// alone, a skip is a skip; the same skip in two runs is counted once
		expect(classify(bl, [dev]).skip.map((/** @type {{ name: string }} */ x) => x.name)).toEqual(['exp', 'other']);
		expect(classify(bl, [dev, run('dev2', dev.results)]).skip.map((/** @type {{ name: string }} */ x) => x.name)).toEqual(['exp', 'other']);
		expect(classify(bl, [dev]).proved).toEqual([]);
	});
	it('diff and baseline save over a dev run and its built pass: 0 skip once the built pass is merged in', () => {
		const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bsm-'));
		const env = { ...process.env, BATTERY_STATE: path.join(d, 'state') };
		const one = run('dev', dev.results.filter((r) => r.name !== 'other'));
		for (const [dir, r] of /** @type {[string, any][]} */ ([['dev', one], ['built', built]])) {
			fs.mkdirSync(path.join(d, dir));
			fs.writeFileSync(path.join(d, dir, `${r.name}.json`), JSON.stringify(r));
		}
		// either order of the dirs: the skip never overwrites the built pass's green in the baseline
		for (const dirs of [['dev', 'built'], ['built', 'dev']]) {
			const save = spawnSync('node', [TOOL, 'baseline', 'save', 'v1', ...dirs.map((x) => path.join(d, x))], { encoding: 'utf8', env });
			expect(save.stdout, save.stderr).toMatch(/\(2 green, 0 flaky, 0 red, 0 gone\)/);
			const df = spawnSync('node', [TOOL, 'diff', '--baseline', 'v1', ...dirs.map((x) => path.join(d, x))], { encoding: 'utf8', env });
			expect(df.status).toBe(0);
			expect(df.stdout).toMatch(/: 2 green, .* 0 NEW, 0 gone, 0 skip$/m);
			expect(df.stdout).toMatch(/^  skip proved by another run: 1 suites skipped in one of these runs and ran in another \(counted there, not as a skip\): exp$/m);
		}
		// the dev run alone: the skip is counted
		const alone = spawnSync('node', [TOOL, 'diff', '--baseline', 'v1', path.join(d, 'dev')], { encoding: 'utf8', env });
		expect(alone.stdout).toMatch(/, 1 skip$/m);
		fs.rmSync(d, { recursive: true, force: true });
	}, 60000);
});

describe('builtSkipsRed: a skip inside the built-app pass', () => {
	const at = (/** @type {any} */ x = {}) => ({ rc: 0, secs: 1, pass: 0, fail: 0, last: '', fps: [], ...x });
	it('turns only the skips red, keeps the reason, gives one fingerprint', () => {
		const rs = [
			{ name: 'exp', status: 'skip', first: at({ skip: 'needs a built app' }), fps: [] },
			{ name: 'a', status: 'pass', first: at({ pass: 3 }), fps: [] },
			{ name: 'f', status: 'flaky', first: at({ rc: 1 }), retry: at({ pass: 2 }), fps: [] },
			{ name: 'r', status: 'red', first: at({ rc: 1, fps: ['r :: x'] }), fps: ['r :: x'] },
			// settled by its retry: the retry's reason
			{ name: 's', status: 'skip', first: at({ rc: 1 }), retry: at({ skip: 'no sibling checkout 2' }), fps: [] },
		];
		const red = builtSkipsRed(/** @type {any} */ (rs));
		expect(red.map((/** @type {{ name: string }} */ r) => r.name)).toEqual(['exp', 's']);
		expect(rs.map((r) => r.status)).toEqual(['red', 'pass', 'flaky', 'red', 'red']);
		expect(rs[0]).toMatchObject({ builtSkip: 'needs a built app', fps: ['exp :: SKIP inside the built-app pass (needs a built app)'] });
		// fingerprints are normalised like any other (no run-to-run numbers)
		expect(rs[4].fps).toEqual(['s :: SKIP inside the built-app pass (no sibling checkout #)']);
		expect(rs[3].fps).toEqual(['r :: x']);
		expect(builtSkipsRed([])).toEqual([]);
	});
	it("the reason is the suite's own SKIP words when it printed any (the build is served: `needs a built app` would hide the cause)", () => {
		const rs = [{ name: 'export-crazygames', status: 'skip', first: at({ skip: 'needs a built app', skipSaid: 'no starter / mini-golf .tpscene (set STARTER_TPSCENE)' }), fps: [] }];
		builtSkipsRed(/** @type {any} */ (rs));
		expect(rs[0]).toMatchObject({ status: 'red', builtSkip: 'no starter / mini-golf .tpscene (set STARTER_TPSCENE)' });
	});
	it('its line names each one with its reason', () => {
		expect(builtSkipLine([{ name: 'csp-build', why: 'needs a built app' }])).toBe('built-skip: 1 suites SKIPPED inside the built-app pass -- RED, the built pass exists to prove them: csp-build SKIP (needs a built app)');
	});
});
