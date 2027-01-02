// 20-test-tidy (TEST-26): the battery diff counts its HOLES beside the baseline's. A suite that stopped on FIXTURE
// MISSING ran no check; when the fixture is missing on the baseline too, classify calls it pre-existing, and the
// count line is what says "this many suites proved nothing". More such suites than the baseline is red.
// @ts-nocheck - fixture-shaped runs (partial DeskRun objects), like the other tests/unit battery fixtures
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { holesOf, fingerprints, classify } = require('../../scripts/ci/battery-desk.cjs');

const at = (x) => ({ rc: 0, secs: 1, pass: 1, fail: 0, last: '', fps: [], ...x });
const LOG = 'FIXTURE MISSING the castle scene at <dir>\n1 FAILURES (the suite ran no check: nothing was proved)\n';
const fp = (name) => fingerprints(name, LOG, 2);
const noFixture = (name) => ({ name, status: 'red', fps: fp(name), first: at({ rc: 2, pass: 0, fps: fp(name) }) });
const green = (name, notRun = []) => ({ name, status: 'pass', fps: [], first: at({ notRun }) });
const baseline = (suites) => ({ tag: 'v0', commit: 'c', made: '', runs: [], suites });

describe('holesOf: fixture-missing suites and sections not run, against the baseline', () => {
	it('reads the fingerprint helpers.fixtureMissing leaves (its last line), on both sides', () => {
		expect(fp('a')).toHaveLength(1);
		const h = holesOf(baseline({ a: { status: 'red', fps: fp('a') } }), [{ results: [noFixture('a'), green('b')] }]);
		expect(h.fixture).toEqual(['a']);
		expect(h.baseFixture).toEqual(['a']);
		expect(h.red).toBe(false);
		expect(h.line).toBe('holes: 1 suite(s) FIXTURE MISSING (baseline 1): a; 0 section(s) not run (baseline not recorded)');
	});
	it('the premise: classify alone files a fixture missing on both sides under pre-existing', () => {
		const c = classify(baseline({ a: { status: 'red', fps: fp('a') } }), [{ commit: 'c', results: [noFixture('a')] }]);
		expect(c.known).toEqual(['a']);
		expect(c.fresh).toEqual([]);
	});
	it('more suites without their fixture than the baseline: red, and the new one is named', () => {
		const h = holesOf(baseline({ a: { status: 'red', fps: fp('a') }, c: { status: 'pass', fps: [] } }), [{ results: [noFixture('a'), noFixture('c')] }]);
		expect(h.newFixture).toEqual(['c']);
		expect(h.red).toBe(true);
		expect(h.line).toMatch(/not missing on the baseline: c;.* -- RED/);
	});
	it('a fixture that came back is not a hole; a retry that ran green clears it', () => {
		const back = holesOf(baseline({ a: { status: 'red', fps: fp('a') } }), [{ results: [green('a')] }]);
		expect(back.fixture).toEqual([]);
		expect(back.red).toBe(false);
		const retried = { name: 'a', status: 'flaky', fps: fp('a'), first: at({ rc: 2, pass: 0, fps: fp('a') }), retry: at({}) };
		expect(holesOf(baseline({}), [{ results: [retried] }]).fixture).toEqual([]);
	});
	it('an ordinary red is not a hole', () => {
		const red = { name: 'r', status: 'red', fps: ['r :: FAIL x'], first: at({ rc: 1, fail: 1, fps: ['r :: FAIL x'] }) };
		expect(holesOf(baseline({}), [{ results: [red] }]).fixture).toEqual([]);
	});
	it('sections are counted beside the baseline and never gate here (sectionsGate does)', () => {
		const run = { results: [green('s', [{ what: 'x', tier: 'gpu' }, { what: 'y', tier: 'built' }]), green('t')] };
		const h = holesOf(baseline({ s: { status: 'pass', fps: [], notRun: 1 } }), [run]);
		expect(h.sections).toBe(2);
		expect(h.baseSections).toBe(1);
		expect(h.red).toBe(false);
		expect(h.line).toMatch(/2 section\(s\) not run \(baseline 1\)$/);
	});
});
