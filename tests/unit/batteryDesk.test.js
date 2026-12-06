// pipeline-1: the desk battery (scripts/ci/battery-desk.cjs) — check fingerprints, the baseline diff, and
// the guard that every tests/e2e file is in tests/e2e/battery.json or excluded with a reason.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { attemptOk, normalise, fingerprints, classify, coverage, e2eFiles, half, makeQueue, noGpuOf, statusOf, workerHasGpu, noGpuLine } = require('../../scripts/ci/battery-desk.cjs');
const { counts } = require('../../scripts/ci/battery.cjs');
const battery = require('../../tests/e2e/battery.json');

/** @param {string} name @param {'pass'|'flaky'|'red'|'gone'} status @param {string[]} fps */
const res = (name, status, fps = []) => ({ name, status, first: { rc: status === 'pass' ? 0 : 1, secs: 1, pass: 1, fail: fps.length, last: '', fps }, fps });

describe('battery-desk: a failed check is the same check on another run', () => {
	it('drops numbers, JSON details, paths and colour codes', () => {
		expect(normalise('FAIL dock resize widens (320 → 440)')).toBe(normalise('FAIL dock resize widens (318 → 437)'));
		expect(normalise('FAIL an occupied edge takes a tab ({"flow":"right","listShown":false})')).toBe('an occupied edge takes a tab ({…})');
		expect(normalise('    at /home/x/run-50-int/tests/e2e/touch-actions.test.cjs:235:92')).toBe('at touch-actions.test.cjs:#:#');
		expect(normalise('\x1b[31mFAIL\x1b[0m the Cut button could not be clicked')).toBe('the Cut button could not be clicked');
	});
	it('keeps different checks apart', () => {
		expect(normalise('FAIL the Cut button could not be clicked')).not.toBe(normalise('FAIL the Cut button is disabled'));
	});
	it('fingerprints FAIL lines, SCRIPT FAILED and timeouts; a green log has none', () => {
		const log = 'PASS a\nFAIL b took 1200 ms\nSCRIPT FAILED: locator.click: Timeout 30000ms exceeded.\n1 FAILURES\n';
		expect(fingerprints('s', log, 1)).toEqual(['s :: SCRIPT FAILED: locator.click: Timeout #ms exceeded.', 's :: b took # ms']);
		// 107b-int-2: rc 0 with FAIL lines is NOT green (a bare browser.close() exits 0 after a failed check)
		expect(fingerprints('s', log, 0)).toEqual(['s :: SCRIPT FAILED: locator.click: Timeout #ms exceeded.', 's :: b took # ms']);
		expect(fingerprints('s', 'PASS a\nPASS b\nALL PASS\n', 0)).toEqual([]);
		expect(fingerprints('s', '✓ a\n✗ b is red\n', 1)).toEqual(['s :: b is red']);
		expect(fingerprints('s', 'PASS a\n[battery] TIMEOUT after 1500s\n', null)).toContain('s :: TIMEOUT');
		expect(fingerprints('s', 'booting\nError: listen EADDRINUSE :5480\n', 1)).toEqual(['s :: rc=1 Error: listen EADDRINUSE :#']);
	});
});

describe('battery-desk: a run against the release baseline', () => {
	const baseline = {
		tag: 'v1.0.0',
		commit: 'abc',
		made: '',
		runs: [],
		suites: { old: { status: 'red', fps: ['old :: x'] }, mixed: { status: 'red', fps: ['mixed :: x'] }, fine: { status: 'pass', fps: [] } }
	};
	it('same checks red on the tag = pre-existing; a new check or a suite green on the tag = NEW', () => {
		const run = {
			name: 'u1A',
			root: '',
			commit: '',
			slot: '',
			started: '',
			secs: 0,
			results: [res('old', 'red', ['old :: x']), res('mixed', 'red', ['mixed :: x', 'mixed :: y']), res('fine', 'red', ['fine :: z']), res('fresh', 'red', ['fresh :: q']), res('wobbly', 'flaky'), res('ok', 'pass')]
		};
		const c = classify(baseline, [run]);
		expect(c.known).toEqual(['old']);
		expect(c.flaky).toEqual(['wobbly']);
		expect(c.green).toEqual(['ok']);
		expect(c.fresh.map((/** @type {{name: string}} */ f) => f.name)).toEqual(['mixed', 'fine', 'fresh']);
		expect(c.fresh[0].fps).toEqual(['mixed :: y']);
		expect(c.fresh[1].why).toBe('green on the baseline');
		expect(c.fresh[2].why).toBe('not in the baseline');
	});
});

describe('battery-desk: every e2e file is in the battery or excluded', () => {
	it('tests/e2e/battery.json lists or excludes every *.test.cjs', () => {
		const c = coverage(battery, e2eFiles());
		expect(c.unlisted, 'add these to tests/e2e/battery.json suites (a measured time) or to exclude with a reason').toEqual([]);
		expect(c.both).toEqual([]);
	});
	it('the guard notices a new file', () => {
		expect(coverage({ ...battery, exclude: {} }, ['brand-new-suite']).unlisted).toEqual(['brand-new-suite']);
	});
	it('the two halves split the desk set (suites + modules flights) with nothing lost', () => {
		const a = half(battery, 'A', 2);
		const b = half(battery, 'B', 2);
		expect(a.length + b.length).toBe(Object.keys(battery.suites).length + Object.keys(battery.modules || {}).length);
		expect(a.filter((/** @type {string} */ n) => b.includes(n))).toEqual([]);
	});
});

describe('battery-desk import: an old battery.sh run', () => {
	it('takes the FAIL lines written under each row, and a rerun as the retry', () => {
		const fs = require('node:fs');
		const os = require('node:os');
		const path = require('node:path');
		const { execFileSync } = require('node:child_process');
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-'));
		fs.writeFileSync(path.join(dir, 'u1.txt'), 'snapshot: x\nok-suite rc=0 pass~3 fail~0 9s :: ALL PASS\nred rc=1 pass~2 fail~1 9s :: 1 FAILURES\n    FAIL the toast hides after 1200 ms\nwobbly rc=1 pass~1 fail~1 5s :: 1 FAILURES\n    FAIL a flaky check\nBATTERY-DONE\n');
		fs.writeFileSync(path.join(dir, 'r2.txt'), 'snapshot: x\nwobbly rc=0 pass~2 fail~0 5s :: ALL PASS\n');
		// a later rerun's green log in the same folder must not hide the red row's own lines
		fs.writeFileSync(path.join(dir, 'red.log'), 'PASS everything\nALL PASS\n');
		const cli = path.resolve('scripts/ci/battery-desk.cjs');
		execFileSync('node', [cli, 'import', path.join(dir, 'u1.txt'), '--logs', dir, '--retry', path.join(dir, 'r2.txt'), '--name', 'u1', '--out', dir]);
		const run = JSON.parse(fs.readFileSync(path.join(dir, 'u1.json'), 'utf8'));
		const by = Object.fromEntries(run.results.map((/** @type {{name: string}} */ r) => [r.name, r]));
		expect(by['ok-suite'].status).toBe('pass');
		expect(by.red.status).toBe('red');
		expect(by.red.fps).toEqual(['red :: the toast hides after # ms']);
		expect(by.wobbly.status).toBe('flaky');
		fs.rmSync(dir, { recursive: true, force: true });
	});
});

describe('battery-desk: green means rc 0 AND no FAIL line (claude:9 test-trust ruling, 29 Nov)', () => {
	it('counts only the suite\'s own FAIL lines, never a word inside a PASS label or a summary', () => {
		expect(counts('PASS no FAIL lines left after the fix\nPASS FAILED rows are retried\n1 FAILURES\nSCRIPT FAILED: x\n').fail).toBe(0);
		expect(counts('PASS a\nFAIL b is red\n  FAIL c\n✗ d\nnot ok e\nFAILED to load\n').fail).toBe(4);
	});
	it('an rc 0 attempt that printed a FAIL is red; an rc 0 attempt with none is green', () => {
		const log = 'PASS a\nFAIL b did not happen\n';
		expect(attemptOk({ rc: 0, ...counts(log) })).toBe(false);
		expect(attemptOk({ rc: 0, ...counts('PASS a\nPASS b\n') })).toBe(true);
		expect(attemptOk({ rc: 1, ...counts('PASS a\n') })).toBe(false);
		expect(attemptOk({ rc: null, ...counts('PASS a\n') })).toBe(false);
	});
});

describe('battery-desk: desk.gpu suites and a slot with no GPU (gpu-slot-routing, 1.93 tag battery)', () => {
	const b = { desk: { gpu: ['cinematic-fx', 'cinematic-water'] } };
	const noCheck = '1 FAILURES (the suite ran no check: nothing was proved)\n';
	const att = (log, rc = 2) => ({ rc, secs: 1, last: '', fps: [], ...counts(log) });

	it('a desk.gpu suite that ran no check is SKIPPED-no-gpu, not red; an untagged one stays red', () => {
		const a = att(noCheck);
		expect(noGpuOf(b, 'cinematic-fx', noCheck, a)).toBe(true);
		expect(noGpuOf(b, 'node-ux-groups', noCheck, a)).toBe(false);
		expect(statusOf({ ...a, noGpu: true })).toBe('skip-no-gpu');
		expect(statusOf(a)).toBe('red');
	});
	it('a real red (a PASS or a FAIL row printed) or another rc is not read as no-gpu', () => {
		expect(noGpuOf(b, 'cinematic-fx', 'PASS a\n' + noCheck, att('PASS a\n' + noCheck))).toBe(false);
		expect(noGpuOf(b, 'cinematic-fx', 'FAIL b\n' + noCheck, att('FAIL b\n' + noCheck))).toBe(false);
		expect(noGpuOf(b, 'cinematic-fx', noCheck, att(noCheck, 1))).toBe(false);
	});
	it('which slots report a GPU', () => {
		expect(workerHasGpu('pc:8', false, {})).toBe(true);
		expect(workerHasGpu('pc:8', false, { E2E_GPU_ALL: 'off' })).toBe(false);
		expect(workerHasGpu('local', false, {})).toBe(false);
		expect(workerHasGpu('local', false, { E2E_GPU: '1' })).toBe(true);
		expect(workerHasGpu('local', true, {})).toBe(true);
		expect(workerHasGpu('pc:8', false, { BATTERY_GPU: '0' })).toBe(false);
		expect(workerHasGpu('local', false, { BATTERY_GPU: '1' })).toBe(true);
	});
	it('the queue gives a desk.gpu suite only to a worker with a GPU and holds it otherwise', () => {
		const q = makeQueue(['cinematic-fx', 'node-ux-groups', 'cinematic-water'], new Map(), true, new Set(), new Set(['cinematic-fx', 'cinematic-water']));
		expect(q.claim('soft', 0, false, false)).toEqual({ name: 'node-ux-groups', kind: 'first' });
		q.report('soft', 'node-ux-groups', 'first', { rc: 0, secs: 1, pass: 1, fail: 0, last: '', fps: [] });
		// nothing left a no-GPU worker may run: it is told it is done, the gpu suites stay in the list
		expect(q.claim('soft', 1, false, false)).toEqual({ done: true });
		expect(q.left()).toBe(2);
		expect(q.claim('gpu', 2, false, true)).toEqual({ name: 'cinematic-fx', kind: 'first' });
	});
	it('with no GPU worker left the held suites settle as skip-no-gpu: the queue is finished, nothing is lost', () => {
		const q = makeQueue(['cinematic-fx', 'node-ux-groups'], new Map(), true, new Set(), new Set(['cinematic-fx']));
		q.claim('soft', 0, false, false);
		q.report('soft', 'node-ux-groups', 'first', { rc: 0, secs: 1, pass: 1, fail: 0, last: '', fps: [] });
		expect(q.finished()).toBe(false);
		expect(q.starve()).toEqual(['cinematic-fx']);
		expect(q.finished()).toBe(true);
		expect(q.results.get('cinematic-fx').status).toBe('skip-no-gpu');
	});
	it('a ran-no-check first attempt is not retried; its status is skip-no-gpu', () => {
		const q = makeQueue(['cinematic-fx'], new Map(), true, new Set(), new Set(['cinematic-fx']));
		q.claim('w', 0, false, true);
		const r = q.report('w', 'cinematic-fx', 'first', { ...att(noCheck), noGpu: true });
		expect(r.status).toBe('skip-no-gpu');
		expect(q.claim('w', 1, false, true)).toEqual({ done: true });
	});
	it('diff counts skipped-no-gpu on its own: not green, not NEW, not a plain skip', () => {
		const run = { name: 'r', commit: 'c', slot: 's', started: 't', results: [res('a', 'pass'), { ...res('cinematic-fx', 'red'), status: 'skip-no-gpu' }] };
		const c = classify({ tag: 't', commit: 'c', suites: {} }, [run]);
		expect(c.noGpu).toEqual(['cinematic-fx']);
		expect(c.skip).toEqual([]);
		expect(c.fresh).toEqual([]);
		expect(c.green).toEqual(['a']);
		expect(noGpuLine([{ name: 'cinematic-fx' }])).toMatch(/^skipped-no-gpu: 1 desk\.gpu suites/);
	});
	it('a skip-no-gpu in one run is proved by a pass of the same suite in another run of the set', () => {
		const mk = (n, r) => ({ name: n, commit: 'c', slot: 's', started: 't', sha: 'x', tree: 'y', desk: 'd', results: r });
		const c = classify({ tag: 't', commit: 'c', suites: {} }, [mk('r1', [{ ...res('cinematic-fx', 'red'), status: 'skip-no-gpu' }]), mk('r2', [res('cinematic-fx', 'pass')])]);
		expect(c.noGpu).toEqual([]);
		expect(c.proved).toEqual(['cinematic-fx']);
	});
});
