// mac-built-app: the desk battery's built-app pass (scripts/ci/battery-desk.cjs --no-built / --built-only, battery.json
// desk.built). The suites that need the BUILT app run apart from the dev-server workers, against scripts/serve-build.cjs;
// without either flag a desk picks exactly what it picked before.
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
const { builtPick, builtLine, pickSuites, deskEntries, half } = require(TOOL);
const battery = require('../../tests/e2e/battery.json');
const hostSkip = require('../../tests/e2e/battery-host-skip.json');

/** a small desk set: two built suites among four, and a modules flight */
const b = { suites: { a: 10, exp: 30, compat: 20, z: 5 }, modules: { untangle: 60 }, desk: { built: ['exp', 'compat'] }, skip: {}, optional: {}, ci: {}, shards: 1 };
/** @type {string[]} */
const all = deskEntries(b).map((/** @type {[string, number]} */ [n]) => n);

describe('built-app pass: which suites a run picks', () => {
	it('no flag = --no-built (claude:9 ruling A on #771): whole battery and halves leave desk.built out', () => {
		// claude:9 ruling A on #771: neither flag = --no-built
		expect(builtPick(b, [], all)).toEqual(builtPick(b, ['--no-built'], all));
		for (const h of ['A', 'B']) expect(pickSuites(b, [], (/** @type {string[]|undefined} */ s) => half(b, h, 2, s), { list: null, platform: 'linux' }).names).toEqual(half(b, h, 2).filter((/** @type {string} */ n) => !b.desk.built.includes(n)));
	});
	it('--no-built leaves desk.built out and names them; --built-only runs only them', () => {
		expect(builtPick(b, ['--no-built'], all)).toEqual({ names: all.filter((n) => !['exp', 'compat'].includes(n)), leftBuilt: all.filter((n) => ['exp', 'compat'].includes(n)) });
		expect(builtPick(b, ['--built-only'], all)).toEqual({ names: all.filter((n) => ['exp', 'compat'].includes(n)), leftBuilt: [] });
	});
	it('--only narrows both the same way', () => {
		const p = pickSuites(b, ['--only', 'a,exp', '--built-only'], null, { list: null, platform: 'darwin' });
		expect(p.names).toEqual(['exp']);
		expect(pickSuites(b, ['--only', 'a,exp', '--no-built'], null, { list: null, platform: 'darwin' })).toMatchObject({ names: ['a'], leftBuilt: ['exp'] });
	});
	it('both flags, or a desk.built name the battery does not hold, fail the run', () => {
		expect(() => builtPick(b, ['--no-built', '--built-only'], all)).toThrow(/not both/);
		expect(() => builtPick({ ...b, desk: { built: ['gone-long-ago'] } }, ['--no-built'], all)).toThrow(/gone-long-ago/);
	});
	it('the line names what is left to the pass', () => {
		expect(builtLine(['exp', 'compat'])).toBe('built: 2 suites left to the built-app pass (run --built-only): exp compat');
	});
});

describe('built-app pass: the real battery.json', () => {
	const built = battery.desk.built;
	it('every desk.built suite is a desk suite with its file', () => {
		const known = new Set(deskEntries(battery).map((/** @type {[string, number]} */ [n]) => n));
		for (const n of built) {
			expect(known.has(n), n).toBe(true);
			expect(fs.existsSync(path.resolve('tests/e2e', `${n}.test.cjs`)), n).toBe(true);
		}
	});
	it('the four that need the built app are in it; sprite2d-compat is not (a dev server beside the release build)', () => {
		for (const n of ['behaviours-on-demand', 'export-zip', 'timeline-export', 'late-joiner-compat']) expect(built, n).toContain(n);
		// its section 3.2 imports /src/lib/sprite2d/template2d.js, which only a dev server serves
		expect(built).not.toContain('sprite2d-compat');
		expect(fs.readFileSync(path.resolve('tests/e2e/sprite2d-compat.test.cjs'), 'utf8')).toContain("import('/src/lib/sprite2d/template2d.js')");
	});
	it('no host skips the five any more: the built-app pass (and the release build beside the dev queue) runs them', () => {
		const five = ['behaviours-on-demand', 'export-zip', 'timeline-export', 'late-joiner-compat', 'sprite2d-compat'];
		for (const [platform, list] of Object.entries(hostSkip)) {
			if (!Array.isArray(list)) continue;
			for (const e of list) expect(five.includes(e.suite), `${platform}: ${e.suite}`).toBe(false);
			for (const e of list) expect(battery.desk.built.includes(e.suite), `${platform}: ${e.suite} is in desk.built`).toBe(false);
		}
	});
});

describe('built-app pass: run --no-built + run --built-only, one diff', () => {
	const setup = () => {
		const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bbt-'));
		const root = path.join(d, 'tree');
		fs.mkdirSync(path.join(root, 'tests/e2e'), { recursive: true });
		fs.mkdirSync(path.join(root, 'scripts/ci'), { recursive: true });
		for (const f of ['battery-desk.cjs', 'battery.cjs', 'battery-host.cjs', 'quarantine.cjs']) fs.copyFileSync(path.resolve('scripts/ci', f), path.join(root, 'scripts/ci', f));
		const marks = path.join(d, 'marks');
		fs.mkdirSync(marks);
		// each suite records the APP_URL it ran against
		for (const n of ['a', 'exp', 'z']) fs.writeFileSync(path.join(root, `tests/e2e/${n}.test.cjs`), `require('fs').appendFileSync(${JSON.stringify(path.join(marks, n))}, (process.env.APP_URL || '-') + '\\n'); console.log('PASS ${n}');\n`);
		const bj = { suites: { a: 10, exp: 30, z: 5 }, modules: {}, desk: { built: ['exp'] }, shards: 1, skip: {}, optional: {}, exclude: {} };
		fs.writeFileSync(path.join(root, 'tests/e2e/battery.json'), JSON.stringify(bj));
		fs.writeFileSync(path.join(root, 'tests/e2e/quarantine.json'), '{}');
		const state = path.join(d, 'state');
		const env = { ...process.env, BATTERY_QUEUE_HOST: '127.0.0.1', BATTERY_STATE: state, APP_URL: '', BATTERY_COMMIT: 'test', BATTERY_HOST_PLATFORM: 'linux' };
		const tool = path.join(root, 'scripts/ci/battery-desk.cjs');
		const go = (/** @type {string} */ cmd, /** @type {string} */ out, /** @type {string} */ name, /** @type {string[]} */ extra = [], /** @type {Record<string, string>} */ more = {}) =>
			spawnSync('node', [tool, cmd, '--battery', path.join(root, 'tests/e2e/battery.json'), '--root', root, '--out', out, '--name', name, ...(cmd === 'queue' ? ['--workers', '1', '--slot', '', '--port', '5997'] : []), ...extra], { encoding: 'utf8', env: { ...env, ...more }, timeout: 60000 });
		return { d, marks, env, tool, go };
	};

	for (const cmd of ['run', 'queue']) {
		it(`${cmd} --no-built leaves the built suite to the pass, run --built-only runs it on the built server`, () => {
			const { d, marks, env, tool, go } = setup();
			const out = path.join(d, 'out');
			const r = go(cmd, out, 'u1', ['--no-built']);
			expect(r.status, r.stderr).toBe(0);
			expect(r.stdout).toMatch(/^built: 1 suites left to the built-app pass \(run --built-only\): exp$/m);
			expect(r.stdout).toMatch(/BATTERY-DONE u1 .*: 2 suites, 2 green,/);
			expect(fs.existsSync(path.join(marks, 'exp'))).toBe(false);
			expect(JSON.parse(fs.readFileSync(path.join(out, 'u1.json'), 'utf8')).builtLeft).toEqual(['exp']);
			// the baseline knows all three; a diff without the pass says what was never run
			expect(spawnSync('node', [tool, 'baseline', 'save', 'v0', out], { encoding: 'utf8', env }).status).toBe(0);
			const half1 = spawnSync('node', [tool, 'diff', '--baseline', 'v0', out], { encoding: 'utf8', env });
			expect(half1.stdout).toMatch(/built: 1 suites left to the built-app pass \(run --built-only\): exp -- NOT in these runs/);
			const p = go('run', out, 'u1-built', ['--built-only'], { APP_URL: 'https://localhost:7550/' });
			expect(p.status, p.stderr).toBe(0);
			expect(p.stdout).toMatch(/BATTERY-DONE u1-built .*: 1 suites, 1 green,/);
			expect(fs.readFileSync(path.join(marks, 'exp'), 'utf8')).toBe('https://localhost:7550/\n');
			const both = spawnSync('node', [tool, 'diff', '--baseline', 'v0', out], { encoding: 'utf8', env });
			expect(both.status).toBe(0);
			expect(both.stdout).toContain('3 green');
			expect(both.stdout).not.toContain('NOT in these runs');
			fs.rmSync(d, { recursive: true, force: true });
		}, 90000);
	}
});
