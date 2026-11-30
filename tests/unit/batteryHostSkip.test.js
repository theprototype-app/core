// 107b-mac-desk: the desk battery's host skip list (scripts/ci/battery-desk.cjs + tests/e2e/battery-host-skip.json).
// A suite red on a kind of host for the host's reason is not run there, and every run, summary and diff says so.
// Linux desks (the Deck, the PC) have no key: they pick exactly what they picked before.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const TOOL = path.resolve('scripts/ci/battery-desk.cjs');
const { pickSuites, hostSkips, hostSkipLine, classify, deskEntries, half } = require(TOOL);

/** a small desk set: three suites and a modules flight */
const b = { suites: { a: 10, gpu: 30, built: 20, z: 5 }, modules: { untangle: 60 }, desk: {}, skip: {}, optional: {}, ci: {}, shards: 1 };
const LIST = {
	darwin: [
		{ suite: 'gpu', why: 'WebGPU on Metal' },
		{ suite: 'MOD:untangle', why: 'modules flights on macOS' }
	]
};

describe('host skip: which suites a host runs', () => {
	it('a darwin host leaves its listed suites out, in the selection order, with their why', () => {
		const p = pickSuites(b, [], null, { list: LIST, platform: 'darwin' });
		expect(p.names).toEqual(['a', 'built', 'z']);
		expect(p.skipped).toEqual(LIST.darwin);
		expect(p.platform).toBe('darwin');
	});
	it('--no-host-skip runs everything', () => {
		const p = pickSuites(b, ['--no-host-skip'], null, { list: LIST, platform: 'darwin' });
		expect(p.names).toEqual(deskEntries(b).map((/** @type {[string, number]} */ [n]) => n));
		expect(p.skipped).toEqual([]);
	});
	it('--only and --list are filtered the same way (a skipped suite needs --no-host-skip to run here)', () => {
		const p = pickSuites(b, ['--only', 'gpu,a'], null, { list: LIST, platform: 'darwin' });
		expect(p.names).toEqual(['a']);
		expect(p.skipped.map((/** @type {{suite: string}} */ s) => s.suite)).toEqual(['gpu']);
		expect(pickSuites(b, ['--only', 'gpu,a', '--no-host-skip'], null, { list: LIST, platform: 'darwin' }).names).toEqual(['gpu', 'a']);
	});
	it('a linux desk (no key) picks exactly what it picked before, whole battery and halves', () => {
		for (const list of [LIST, null, {}]) {
			const p = pickSuites(b, [], null, { list, platform: 'linux' });
			expect(p.names).toEqual(deskEntries(b).map((/** @type {[string, number]} */ [n]) => n));
			expect(p.skipped).toEqual([]);
			for (const h of ['A', 'B']) expect(pickSuites(b, [], (/** @type {string[]|undefined} */ s) => half(b, h, 2, s), { list, platform: 'linux' }).names).toEqual(half(b, h, 2));
		}
	});
	it('a stale entry (a name the battery does not hold) fails the run, on that host only', () => {
		const stale = { darwin: [...LIST.darwin, { suite: 'renamed-long-ago', why: 'x' }] };
		expect(() => pickSuites(b, [], null, { list: stale, platform: 'darwin' })).toThrow(/not in battery\.json, remove: renamed-long-ago/);
		expect(() => pickSuites(b, ['--no-host-skip'], null, { list: stale, platform: 'darwin' })).toThrow(/renamed-long-ago/);
		expect(pickSuites(b, [], null, { list: stale, platform: 'linux' }).skipped).toEqual([]);
	});
	it('an entry needs its why', () => {
		expect(() => hostSkips(b, { darwin: [{ suite: 'gpu', why: ' ' }] }, 'darwin')).toThrow(/needs its why: gpu/);
		expect(() => hostSkips(b, { darwin: { suite: 'gpu' } }, 'darwin')).toThrow(/not a list/);
	});
	it('the line names the host, the count and the suites', () => {
		expect(hostSkipLine('darwin', ['gpu', 'MOD:untangle'])).toMatch(/^host-skip \(darwin\): 2 suites: gpu MOD:untangle -- /);
	});
});

describe('host skip: the diff', () => {
	const row = (/** @type {string} */ name, /** @type {string} */ status, /** @type {string[]} */ fps = []) => ({ name, status, first: { rc: status === 'pass' ? 0 : status === 'host-skip' ? null : 1, secs: 0, pass: 0, fail: fps.length, last: '', fps }, fps });
	const bl = { tag: 'mac-v0', commit: '', made: '', runs: [], suites: { a: { status: 'pass', fps: [] }, gpu: { status: 'host-skip', fps: [] } } };
	it('a host-skipped suite is neither green, red nor NEW: it is its own bucket, with its host', () => {
		const run = { name: 'u1', root: '', commit: '', slot: '', started: 'x', secs: 0, hostSkip: { platform: 'darwin', suites: LIST.darwin }, results: [row('a', 'pass'), row('gpu', 'host-skip'), row('MOD:untangle', 'host-skip')] };
		const c = classify(bl, [run]);
		expect(c.green).toEqual(['a']);
		expect(c.fresh).toEqual([]);
		expect(c.known).toEqual([]);
		expect(c.hostSkip).toEqual([{ platform: 'darwin', suites: ['gpu', 'MOD:untangle'] }]);
	});
	it('a red run of a suite the baseline host-skipped is NEW, and says why', () => {
		const run = { name: 'u1', root: '', commit: '', slot: '', started: 'x', secs: 0, results: [row('gpu', 'red', ['gpu :: Invalid TextureView'])] };
		const c = classify(bl, [run]);
		expect(c.fresh.map((/** @type {{why: string}} */ f) => f.why)).toEqual(['host-skipped on the baseline (it never ran there)']);
	});
});

describe('host skip: real runs on fake suites', () => {
	const setup = (/** @type {any} */ list) => {
		const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bhs-'));
		const root = path.join(d, 'tree');
		fs.mkdirSync(path.join(root, 'tests/e2e'), { recursive: true });
		fs.mkdirSync(path.join(root, 'scripts/ci'), { recursive: true });
		for (const f of ['battery-desk.cjs', 'battery.cjs', 'quarantine.cjs']) fs.copyFileSync(path.resolve('scripts/ci', f), path.join(root, 'scripts/ci', f));
		const marks = path.join(d, 'marks');
		fs.mkdirSync(marks);
		for (const n of ['a', 'gpu', 'built']) fs.writeFileSync(path.join(root, `tests/e2e/${n}.test.cjs`), `require('fs').appendFileSync(${JSON.stringify(path.join(marks, n))}, 'x\\n'); console.log('PASS ${n}');\n`);
		const bj = { suites: { a: 10, gpu: 30, built: 20 }, modules: {}, desk: {}, shards: 1, skip: {}, optional: {}, exclude: {} };
		fs.writeFileSync(path.join(root, 'tests/e2e/battery.json'), JSON.stringify(bj));
		fs.writeFileSync(path.join(root, 'tests/e2e/quarantine.json'), '{}');
		if (list) fs.writeFileSync(path.join(root, 'tests/e2e/battery-host-skip.json'), JSON.stringify(list));
		const out = path.join(d, 'out');
		const state = path.join(d, 'state');
		const env = { ...process.env, BATTERY_QUEUE_HOST: '127.0.0.1', BATTERY_STATE: state, APP_URL: '', BATTERY_COMMIT: 'test', BATTERY_HOST_PLATFORM: 'darwin' };
		const tool = path.join(root, 'scripts/ci/battery-desk.cjs');
		const go = (/** @type {string} */ cmd, /** @type {string[]} */ extra = []) =>
			spawnSync('node', [tool, cmd, '--battery', path.join(root, 'tests/e2e/battery.json'), '--root', root, '--out', out, '--name', 'u1', ...(cmd === 'queue' ? ['--workers', '1', '--slot', '', '--port', '5998'] : []), ...extra], { encoding: 'utf8', env, timeout: 60000 });
		return { d, out, marks, state, env, tool, go };
	};
	const LIST2 = { darwin: [{ suite: 'gpu', why: 'WebGPU on Metal' }] };

	for (const cmd of ['run', 'queue']) {
		it(`${cmd}: the skipped suite does not run, the summary says so, u1.json records it as host-skip`, () => {
			const { d, out, marks, state, env, tool, go } = setup(LIST2);
			const r = go(cmd);
			expect(r.status, r.stderr).toBe(0);
			expect(r.stdout).toMatch(/^host-skip \(darwin\): 1 suites: gpu -- /m);
			expect(r.stdout).toMatch(/BATTERY-DONE u1 .*: 3 suites, 2 green, 0 flaky, 0 red, 0 gone, 1 host-skip,/);
			expect(fs.readFileSync(path.join(out, 'u1.txt'), 'utf8')).toContain('host-skip (darwin): 1 suites: gpu');
			expect(fs.existsSync(path.join(marks, 'gpu'))).toBe(false);
			expect(fs.existsSync(path.join(marks, 'a'))).toBe(true);
			const rec = JSON.parse(fs.readFileSync(path.join(out, 'u1.json'), 'utf8'));
			expect(rec.results.find((/** @type {any} */ x) => x.name === 'gpu').status).toBe('host-skip');
			expect(rec.hostSkip).toEqual({ platform: 'darwin', suites: LIST2.darwin });
			// no outcome row: a suite that never ran is no evidence of flakiness
			const rows = fs.readFileSync(path.join(state, 'outcomes.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
			expect(rows.map((x) => x.suite).sort()).toEqual(['a', 'built']);
			// baseline save + diff: the diff prints the same line and nothing is NEW
			expect(spawnSync('node', [tool, 'baseline', 'save', 'mac-v0', out], { encoding: 'utf8', env }).stdout).toContain('1 host-skip');
			const diff = spawnSync('node', [tool, 'diff', '--baseline', 'mac-v0', out], { encoding: 'utf8', env });
			expect(diff.status).toBe(0);
			expect(diff.stdout).toContain('0 NEW');
			expect(diff.stdout).toMatch(/^ {2}host-skip \(darwin\): 1 suites: gpu -- /m);
			fs.rmSync(d, { recursive: true, force: true });
		}, 90000);
	}
	it('--no-host-skip runs it; --dry-run prints the line and runs nothing', () => {
		const { d, out, marks, go } = setup(LIST2);
		const dry = go('queue', ['--dry-run']);
		expect(dry.status).toBe(0);
		expect(dry.stdout).toMatch(/^DRY-RUN queue: 2 suites would run: built a$/m);
		expect(dry.stdout).toMatch(/^host-skip \(darwin\): 1 suites: gpu -- /m);
		expect(dry.stdout).toContain('    gpu: WebGPU on Metal');
		expect(fs.existsSync(out)).toBe(false);
		expect(fs.readdirSync(marks)).toEqual([]);
		const all = go('run', ['--no-host-skip']);
		expect(all.status).toBe(0);
		expect(all.stdout).not.toContain('host-skip');
		expect(fs.existsSync(path.join(marks, 'gpu'))).toBe(true);
		fs.rmSync(d, { recursive: true, force: true });
	}, 90000);
	it('a stale entry fails the run before anything runs', () => {
		const { d, marks, go } = setup({ darwin: [{ suite: 'gone-suite', why: 'x' }] });
		const r = go('run');
		expect(r.status).toBe(2);
		expect(r.stderr).toContain('not in battery.json, remove: gone-suite');
		expect(fs.readdirSync(marks)).toEqual([]);
		fs.rmSync(d, { recursive: true, force: true });
	}, 60000);
	it('a tree with no list file, or a linux host, runs and prints exactly as before', () => {
		const { d, go } = setup(null);
		const r = go('run');
		expect(r.status).toBe(0);
		expect(r.stdout).not.toContain('host-skip');
		expect(r.stdout).toMatch(/: 3 suites, 3 green, 0 flaky, 0 red, 0 gone, \d+ min/);
		fs.rmSync(d, { recursive: true, force: true });
	}, 60000);
});

describe('host skip: the committed list (tests/e2e/battery-host-skip.json)', () => {
	const battery = require('../../tests/e2e/battery.json');
	const list = require('../../tests/e2e/battery-host-skip.json');
	const platforms = Object.keys(list).filter((k) => k !== 'comment');
	it('every entry is a desk suite with its why (no stale entries, on any platform)', () => {
		for (const p of platforms) expect(() => hostSkips(battery, list, p)).not.toThrow();
	});
	// mac-built-app: the proposal's 13 minus the five that need a built app or a release build (the built-app pass,
	// scripts/ci/mac-desk/built.sh, runs them on the Mac now) and the two cinematic suites (mac-cinematic-metal)
	it('darwin holds the 6 host-only suites, each once; the five fixed and the five built-app suites are not on it', () => {
		const names = list.darwin.map((/** @type {{suite: string}} */ e) => e.suite);
		expect(names.length).toBe(6);
		expect(new Set(names).size).toBe(6);
		expect([...names].sort()).toEqual(
			['perf-governor', 'water-migration', 'MOD:dungeon-realms', 'MOD:football', 'MOD:fx-car-blocks', 'MOD:untangle'].sort()
		);
		for (const built of ['behaviours-on-demand', 'export-zip', 'timeline-export', 'late-joiner-compat', 'sprite2d-compat']) expect(names).not.toContain(built);
		for (const fixed of ['explorer-multiselect', 'place-drag-extras', 'sidebar-tabs', 'cinematic-fx', 'cinematic-water']) expect(names).not.toContain(fixed);
	});
	it('has no linux key: the Deck and the PC pick exactly the suites they picked before', () => {
		expect(platforms).toEqual(['darwin']);
		const before = deskEntries(battery).map((/** @type {[string, number]} */ [n]) => n);
		const p = pickSuites(battery, [], null, { list, platform: 'linux' });
		expect(p.names).toEqual(before);
		expect(p.skipped).toEqual([]);
		for (const h of ['A', 'B']) expect(pickSuites(battery, [], (/** @type {string[]|undefined} */ s) => half(battery, h, 2, s), { list, platform: 'linux' }).names).toEqual(half(battery, h, 2));
		// and the default read (no injected list) finds the same file
		expect(pickSuites(battery, [], null, { platform: 'linux' }).names).toEqual(before);
		expect(pickSuites(battery, [], null, { platform: 'darwin' }).skipped.length).toBe(6);
	});
});
