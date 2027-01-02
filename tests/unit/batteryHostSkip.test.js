// 107b-mac-desk: the desk battery's host skip list (scripts/ci/battery-desk.cjs + tests/e2e/battery-host-skip.json).
// A suite red on a kind of host for the host's reason is not run there, and every run, summary and diff says so.
// A Linux desk (the Deck) has no key: it picks exactly what it picked before. A Linux under Windows (the PC) is `wsl`.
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
const { pickSuites, hostPlatform, hostSkips, hostSkipLine, hostOnlyLine, hostLines, classify, deskEntries, half } = require(TOOL);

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
	it('the platform: the machine\'s own, a Linux under Windows is wsl, BATTERY_HOST_PLATFORM names another', () => {
		expect(hostPlatform({}, 'darwin', '25.1.0')).toBe('darwin');
		expect(hostPlatform({}, 'linux', '6.11.11-valve27-1-neptune-611')).toBe('linux');
		expect(hostPlatform({}, 'linux', '6.6.87.2-microsoft-standard-WSL2')).toBe('wsl');
		expect(hostPlatform({ BATTERY_HOST_PLATFORM: 'darwin' }, 'linux', '6.6.87.2-microsoft-standard-WSL2')).toBe('darwin');
		expect(hostPlatform({ BATTERY_HOST_PLATFORM: 'linux' }, 'linux', '6.6.87.2-microsoft-standard-WSL2')).toBe('linux');
	});
	it('the committed list: every entry of every platform names a suite the battery holds, with its why', () => {
		const real = JSON.parse(fs.readFileSync(path.resolve('tests/e2e/battery.json'), 'utf8'));
		const list = JSON.parse(fs.readFileSync(path.resolve('tests/e2e/battery-host-skip.json'), 'utf8'));
		for (const platform of Object.keys(list).filter((k) => Array.isArray(list[k]) && k !== 'hostOnly')) expect(() => hostSkips(real, list, platform), platform).not.toThrow();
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

describe('host only (mac-safari): suites that run on the platforms they name only', () => {
	const ONLY = { ...LIST, hostOnly: [{ suite: 'built', platforms: ['darwin'], why: 'needs Safari' }] };
	it('another host leaves them out with `only`; a host they name runs them', () => {
		const lin = pickSuites(b, [], null, { list: ONLY, platform: 'linux' });
		expect(lin.names).toEqual(['a', 'gpu', 'z', 'MOD:untangle']);
		expect(lin.skipped).toEqual([{ suite: 'built', why: 'needs Safari', only: ['darwin'] }]);
		const mac = pickSuites(b, [], null, { list: ONLY, platform: 'darwin' });
		expect(mac.names).toEqual(['a', 'built', 'z']);
		expect(mac.skipped).toEqual(LIST.darwin);
		expect(pickSuites(b, ['--no-host-skip'], null, { list: ONLY, platform: 'linux' }).names).toContain('built');
	});
	it('prints its own line beside the host-skip line, the same way', () => {
		const lin = pickSuites(b, [], null, { list: ONLY, platform: 'linux' });
		expect(hostLines('linux', lin.skipped)).toEqual([hostOnlyLine('linux', ['built'])]);
		expect(hostLines('linux', lin.skipped, true)).toEqual([hostSkipLine('linux', []), hostOnlyLine('linux', ['built'])]);
		expect(hostOnlyLine('linux', ['built'])).toMatch(/^host-only \(linux\): 1 suites: built -- run only on the platforms/);
		expect(hostLines('darwin', LIST.darwin)).toEqual([hostSkipLine('darwin', ['gpu', 'MOD:untangle'])]);
		expect(hostLines('linux', [])).toEqual([]);
	});
	it('the same rules: a stale name fails, an entry needs its platforms and its why', () => {
		expect(() => hostSkips(b, { hostOnly: [{ suite: 'gone', platforms: ['darwin'], why: 'x' }] }, 'linux')).toThrow(/hostOnly\): not in battery\.json, remove: gone/);
		expect(() => hostSkips(b, { hostOnly: [{ suite: 'built', why: 'x' }] }, 'darwin')).toThrow(/needs its platforms and its why: built/);
		expect(() => hostSkips(b, { hostOnly: [{ suite: 'built', platforms: [], why: 'x' }] }, 'linux')).toThrow(/needs its platforms/);
		expect(() => hostSkips(b, { hostOnly: [{ suite: 'built', platforms: ['darwin'], why: ' ' }] }, 'linux')).toThrow(/and its why: built/);
		expect(() => hostSkips(b, { hostOnly: { suite: 'built' } }, 'linux')).toThrow(/"hostOnly" is not a list/);
	});
	it('a suite both host-skipped and host-only on a host is listed once, as the host skip', () => {
		const both = { darwin: [{ suite: 'built', why: 'no build' }], hostOnly: [{ suite: 'built', platforms: ['linux'], why: 'x' }] };
		expect(hostSkips(b, both, 'darwin')).toEqual([{ suite: 'built', why: 'no build' }]);
	});
});

describe('host skip: real runs on fake suites', () => {
	const setup = (/** @type {any} */ list) => {
		const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bhs-'));
		const root = path.join(d, 'tree');
		fs.mkdirSync(path.join(root, 'tests/e2e'), { recursive: true });
		fs.mkdirSync(path.join(root, 'scripts/ci'), { recursive: true });
		for (const f of ['battery-desk.cjs', 'battery.cjs', 'battery-host.cjs', 'quarantine.cjs']) fs.copyFileSync(path.resolve('scripts/ci', f), path.join(root, 'scripts/ci', f));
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
	it('host-only on another host: not run, its own line and count, host-skip state, never NEW in diff', () => {
		const { d, out, marks, env, tool, go } = setup({ hostOnly: [{ suite: 'gpu', platforms: ['darwin'], why: 'needs Safari' }] });
		env.BATTERY_HOST_PLATFORM = 'linux';
		const r = go('run');
		expect(r.status, r.stderr).toBe(0);
		expect(r.stdout).toMatch(/^host-only \(linux\): 1 suites: gpu -- /m);
		expect(r.stdout).not.toMatch(/^host-skip/m);
		expect(r.stdout).toMatch(/BATTERY-DONE u1 .*: 3 suites, 2 green, 0 flaky, 0 red, 0 gone, 1 host-only,/);
		expect(fs.existsSync(path.join(marks, 'gpu'))).toBe(false);
		const rec = JSON.parse(fs.readFileSync(path.join(out, 'u1.json'), 'utf8'));
		const row = rec.results.find((/** @type {any} */ x) => x.name === 'gpu');
		expect(row.status).toBe('host-skip');
		expect(row.first.last).toBe('host-only (darwin; this host linux): needs Safari');
		spawnSync('node', [tool, 'baseline', 'save', 'lin-v0', out], { encoding: 'utf8', env });
		const diff = spawnSync('node', [tool, 'diff', '--baseline', 'lin-v0', out], { encoding: 'utf8', env });
		expect(diff.stdout).toContain('0 NEW');
		expect(diff.stdout).toMatch(/^ {2}host-only \(linux\): 1 suites: gpu -- /m);
		env.BATTERY_HOST_PLATFORM = 'darwin';
		const mac = go('run', ['--name', 'u2']);
		expect(mac.stdout).not.toMatch(/^host-(only|skip)/m);
		expect(fs.existsSync(path.join(marks, 'gpu'))).toBe(true);
		fs.rmSync(d, { recursive: true, force: true });
	}, 90000);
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
	const platforms = Object.keys(list).filter((k) => k !== 'comment' && k !== 'hostOnly');
	it('every entry is a desk suite with its why (no stale entries, on any platform)', () => {
		for (const p of platforms) expect(() => hostSkips(battery, list, p)).not.toThrow();
	});
	// mac-built-app: the proposal's 13 minus the five that need a built app or a release build (the built-app pass,
	// scripts/ci/mac-desk/built.sh, runs them on the Mac now) and the two cinematic suites (mac-cinematic-metal)
	// the split trial's Mac-host reds (green on the PC GPU desk, red on a Mac): a split run pins them to the pc host
	const MAC_HOST = ['burger-windows', 'connect-more-hide', 'invite-link-live', 'keyboard-walk', 'lock-settings-d', 'mesh-commit-crossed', 'modal-reopen', 'node-library', 'panel-shortcuts', 'play-interact', 'play-link-spawn', 'play-stats', 'vr-passthrough', 'vr-settings-36'];
	it('darwin holds the 6 host-only suites and the 14 split-trial Mac reds, each once; the five fixed and the five built-app suites are not on it', () => {
		const names = list.darwin.map((/** @type {{suite: string}} */ e) => e.suite);
		expect(names.length).toBe(20);
		expect(new Set(names).size).toBe(20);
		expect([...names].sort()).toEqual(
			['perf-governor', 'water-migration', 'MOD:dungeon-realms', 'MOD:football', 'MOD:fx-car-blocks', 'MOD:untangle', ...MAC_HOST].sort()
		);
		for (const e of list.darwin) expect(e.why.length).toBeGreaterThan(40);
		for (const built of ['behaviours-on-demand', 'export-zip', 'timeline-export', 'late-joiner-compat', 'sprite2d-compat']) expect(names).not.toContain(built);
		for (const fixed of ['explorer-multiselect', 'place-drag-extras', 'sidebar-tabs', 'cinematic-fx', 'cinematic-water']) expect(names).not.toContain(fixed);
	});
	// mac-safari: the Deck and the PC still skip nothing, and they now leave out exactly the hostOnly (darwin) suites,
	// which are the two Safari suites this lane added: every suite they ran before, they still run
	const SAFARI = ['safari-links', 'safari-smoke'];
	// no flag = --no-built (ruling A) and leaves the compat-only suites to run --compat (ruling B)
	const BUILT = [...(battery.desk?.built ?? []), ...(battery.desk?.['built-serve'] ?? []), ...Object.entries(battery.desk?.compat ?? {}).filter(([, v]) => !(/** @type {any} */ (v)).also).map(([n]) => n)];
	it('has no linux key: the Deck picks what it picked before, less the darwin-only Safari suites and desk.built (no flag = --no-built)', () => {
		expect(platforms).toEqual(['darwin', 'wsl']);
		const before = deskEntries(battery).map((/** @type {[string, number]} */ [n]) => n).filter((/** @type {string} */ n) => !SAFARI.includes(n) && !BUILT.includes(n));
		const p = pickSuites(battery, [], null, { list, platform: 'linux' });
		expect(p.names).toEqual(before);
		expect(p.skipped.map((/** @type {{suite: string, only?: string[]}} */ e) => [e.suite, e.only])).toEqual(SAFARI.map((n) => [n, ['darwin']]));
		for (const h of ['A', 'B']) expect(pickSuites(battery, [], (/** @type {string[]|undefined} */ s) => half(battery, h, 2, s), { list, platform: 'linux' }).names).toEqual(half(battery, h, 2).filter((/** @type {string} */ n) => !SAFARI.includes(n) && !BUILT.includes(n)));
		// and the default read (no injected list) finds the same file
		expect(pickSuites(battery, [], null, { platform: 'linux' }).names).toEqual(before);
		expect(pickSuites(battery, [], null, { platform: 'darwin' }).skipped.length).toBe(20);
	});
	// 2.0 gate repair: the PC desk (a Linux under Windows) has no GPU slot of its own; these were red in every battery there
	it('wsl: the Direct3D-only desk leaves out the Cinematic view suites (hair, the wait for a haircut, film quality and the two light switch suites among them), the Vulkan frame diff and three own-GPU suites, nothing else', () => {
		const p = pickSuites(battery, [], null, { list, platform: 'wsl' });
		const names = p.skipped.filter((/** @type {{only?: string[]}} */ e) => !e.only).map((/** @type {{suite: string}} */ e) => e.suite);
		expect(names.sort()).toEqual(['cinematic-light-106', 'cinematic-view', 'cinematic-water', 'fb-water-phone', 'film-quality', 'hair-cinematic', 'haircut-wait', 'light-switch-cinematic', 'light-switch-peer', 'quality-phone', 'throw-peer', 'water-migration']);
		for (const e of list.wsl) expect(e.why.length).toBeGreaterThan(40);
		const linux = pickSuites(battery, [], null, { list, platform: 'linux' }).names;
		expect(linux.filter((/** @type {string} */ n) => !p.names.includes(n)).sort()).toEqual(names);
	});
	it('hostOnly holds the two Safari suites, darwin only, each with its why', () => {
		expect(list.hostOnly.map((/** @type {{suite: string}} */ e) => e.suite).sort()).toEqual(SAFARI);
		for (const e of list.hostOnly) expect(e.platforms).toEqual(['darwin']);
		expect(pickSuites(battery, [], null, { list, platform: 'darwin' }).names).toEqual(expect.arrayContaining(SAFARI));
	});
});
