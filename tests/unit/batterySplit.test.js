// battery-split: `queue --split pc,mac` (scripts/ci/battery-desk.cjs) -- which suites stay on the pc host, who claims
// what, where a red's retry runs, and the settings it refuses.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const TOOL = path.resolve('scripts/ci/battery-desk.cjs');
const { makeQueue, splitPins, splitPlan, splitCounts } = require(TOOL);

/** @param {number|null} rc */
const att = (rc) => ({
	rc,
	secs: 60,
	pass: 1,
	fail: rc === 0 ? 0 : 1,
	last: '',
	fps: rc === 0 ? [] : ['x :: red']
});
/** @param {string[]} pinned */
const split = (pinned) => ({
	of: (/** @type {string} */ w) => (w.startsWith('m') ? 'mac' : 'pc'),
	pinned: new Set(pinned)
});

describe('split queue: pinned suites', () => {
	it('a mac worker never claims a pinned suite; a pc worker takes its pinned suites first', () => {
		const q = makeQueue(
			['long-free', 'gpu-one', 'free-b'],
			new Map(),
			true,
			new Set(),
			split(['gpu-one'])
		);
		expect(q.claim('m1')).toEqual({ name: 'long-free', kind: 'first' });
		expect(q.claim('w1')).toEqual({ name: 'gpu-one', kind: 'first' });
		expect(q.claim('m2')).toEqual({ name: 'free-b', kind: 'first' });
		expect(q.claim('m3')).toEqual({ wait: true });
	});
	it('a mac worker is done when only pinned suites are left, a pc worker is not', () => {
		const q = makeQueue(['gpu-one'], new Map(), true, new Set(), split(['gpu-one']));
		expect(q.claim('m1')).toEqual({ done: true });
		expect(q.claim('w1')).toEqual({ name: 'gpu-one', kind: 'first' });
	});
	it('records the host of each attempt', () => {
		const q = makeQueue(['a'], new Map(), true, new Set(), split([]));
		q.hello('w1');
		q.claim('m1');
		q.report('m1', 'a', 'first', att(1));
		expect(q.results.get('a').host).toBe('mac');
		expect(splitCounts([...q.results.values()])).toEqual({
			mac: { suites: 1, red: 1, flaky: 0, secs: 60 }
		});
	});
	it('without a split nothing changes: no host on a result', () => {
		const q = makeQueue(['a']);
		q.claim('m1');
		q.report('m1', 'a', 'first', att(0));
		expect(q.results.get('a').host).toBeUndefined();
	});
});

describe('split queue: retries on the host of the first attempt', () => {
	it('a mac red retries on another mac worker, not on a pc worker', () => {
		const q = makeQueue(['a'], new Map(), true, new Set(), split([]));
		q.hello('w1');
		q.hello('m2');
		q.claim('m1');
		q.report('m1', 'a', 'first', att(1));
		expect(q.claim('w1')).toEqual({ done: true });
		expect(q.claim('m2')).toEqual({ name: 'a', kind: 'retry' });
		q.report('m2', 'a', 'retry', att(0));
		expect(q.results.get('a')).toMatchObject({ status: 'flaky', host: 'mac', retryHost: 'mac' });
	});
	it('with no mac worker left the pc host takes the retry (nothing hangs)', () => {
		const q = makeQueue(['a'], new Map(), true, new Set(), split([]));
		q.claim('m1');
		q.report('m1', 'a', 'first', att(1));
		q.gone('m1');
		expect(q.claim('w1')).toEqual({ name: 'a', kind: 'retry' });
	});
	it('a lost mac worker gives its suite back to the list', () => {
		const q = makeQueue(['a'], new Map(), true, new Set(), split([]));
		q.claim('m1');
		expect(q.gone('m1')).toEqual({ name: 'a', requeued: true });
		expect(q.claim('w1')).toEqual({ name: 'a', kind: 'first' });
	});
});

describe('splitPins: what stays on the pc host', () => {
	const b = {
		suites: [],
		desk: { gpu: ['g'], local: ['l'] },
		rendererNeutral: {
			g: true,
			l: true,
			plain: true,
			'perf-beacon': true,
			'workspace-layouts': true,
			'physics-pace': true
		}
	};
	it('gpu, local, perf by name, and every suite not renderer-neutral (visual)', () => {
		const pins = splitPins(
			b,
			['g', 'l', 'plain', 'pixels', 'perf-beacon', 'workspace-layouts', 'physics-pace'],
			'/nonexistent',
			null
		);
		expect(pins.get('g')).toEqual(['gpu']);
		expect(pins.get('l')).toEqual(['local']);
		expect(pins.get('pixels')).toEqual(['visual']);
		expect(pins.get('perf-beacon')).toEqual(['perf']);
		expect(pins.get('physics-pace')).toEqual(['perf']);
		expect(pins.has('plain')).toBe(false);
		expect(pins.has('workspace-layouts')).toBe(false);
	});
	it('the real battery: every desk.gpu and desk.local suite is pinned', () => {
		const real = require(path.resolve('tests/e2e/battery.json'));
		const names = [...new Set([...(real.desk.gpu || []), ...(real.desk.local || [])])];
		const pins = splitPins(
			real,
			names,
			path.resolve('.'),
			require(path.resolve('tests/e2e/battery-host-skip.json'))
		);
		for (const n of names) expect(pins.has(n), n).toBe(true);
	});
});

describe('splitPlan: settings', () => {
	it('null without --split', () => expect(splitPlan([], {})).toBeNull());
	it('needs the Mac host from local config', () =>
		expect(() => splitPlan(['--split', 'pc,mac'], {})).toThrow(/BATTERY_SPLIT_MAC_HOST/));
	it('only pc,mac exists', () =>
		expect(() => splitPlan(['--split', 'pc,linux'], { BATTERY_SPLIT_MAC_HOST: 'm' })).toThrow(
			/pc,mac/
		));
	it('worker count: flag over env over 6', () => {
		expect(splitPlan(['--split', 'mac,pc'], { BATTERY_SPLIT_MAC_HOST: 'm' }).workers).toBe(6);
		expect(
			splitPlan(['--split', 'pc,mac'], {
				BATTERY_SPLIT_MAC_HOST: 'm',
				BATTERY_SPLIT_MAC_WORKERS: '4'
			}).workers
		).toBe(4);
		expect(
			splitPlan(['--split', 'pc,mac', '--mac-workers', '2'], {
				BATTERY_SPLIT_MAC_HOST: 'm',
				BATTERY_SPLIT_MAC_WORKERS: '4'
			}).workers
		).toBe(2);
	});
	it('the mirror stays under the Mac HOME', () =>
		expect(() =>
			splitPlan(['--split', 'pc,mac'], {
				BATTERY_SPLIT_MAC_HOST: 'm',
				BATTERY_SPLIT_MAC_DIR: '/tmp/x'
			})
		).toThrow(/relative/));
});
