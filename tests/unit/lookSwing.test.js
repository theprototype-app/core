// @ts-nocheck
// a look received from the room: small steps show at once, large jumps are spaced out, the newest one always lands
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { environment, applyRemoteEnvironment, environmentRestore, commitEnvironment } from '../../src/lib/environment';
import { lookJump, createSwingGate, SMALL_STEP } from '../../src/lib/lookSwing.js';
import { flashGuard, FLASHES_PER_SECOND } from '../../src/lib/storm/flashGuard.js';
import { flashPref } from '../../src/lib/motion';

vi.mock('$lib/geometries.svelte.js', () => ({ createGroup: () => '' }));
vi.mock('../../src/lib/geometries.svelte.js', () => ({ createGroup: () => '' }));

const sky = (background) => ({ background, fog: null, hemi: { sky: '#ffffff', ground: '#444444', intensity: 1 }, sun: { color: '#ffffff', intensity: 1, position: [1, 2, 3] } });
let stamp = 0;
const send = (background, exposure = 1) =>
	applyRemoteEnvironment({ preset: 'custom', customPreset: sky(background), exposure, changedAt: (stamp += 10) });
const shown = () => get(environment).customPreset?.background;

describe('lookJump', () => {
	it('is 0 for the same look and 1 for another shape', () => {
		expect(lookJump(sky('#000000'), sky('#000000'))).toBe(0);
		expect(lookJump(sky('#000000'), { ...sky('#000000'), fog: { color: '#ffffff', near: 1, far: 2 } })).toBe(1);
		expect(lookJump({ a: 1 }, { a: 1, b: 0 })).toBe(1);
		expect(lookJump([1, 2], [1, 2, 3])).toBe(1);
		expect(lookJump('rolling', 'heavy')).toBe(1);
		expect(lookJump(true, false)).toBe(1);
		expect(lookJump(1, NaN)).toBe(1);
		expect(lookJump(null, {})).toBe(1);
	});
	it('reads colours by their widest channel and numbers by their share', () => {
		expect(lookJump('#000000', '#ffffff')).toBe(1);
		expect(lookJump('#ff00ff', '#ffffff')).toBe(1);
		expect(lookJump('#101010', '#141414')).toBeCloseTo(4 / 255, 5);
		expect(lookJump('#fff', '#ffffff')).toBe(0);
		expect(lookJump(1, 1.04)).toBeLessThan(SMALL_STEP);
		expect(lookJump(0.2, 0.4)).toBeGreaterThan(SMALL_STEP);
		expect(lookJump(0xff00ff, 0xffffff)).toBe(1);
	});
	it('a nest deeper than a look ever is counts as a jump', () => {
		let a = 1;
		let b = 1.0001;
		for (let i = 0; i < 12; i++) [a, b] = [{ a }, { a: b }];
		expect(lookJump(a, b)).toBe(1);
	});
});

describe('createSwingGate', () => {
	it('small steps around the last large one pass without a count, a staircase is counted', () => {
		const asked = [];
		const gate = createSwingGate({ allow: (t) => (asked.push(t), false) });
		expect(gate.pass(1, 1.02, 0, false)).toBe(true);
		expect(gate.pass(1.02, 1.04, 1, false)).toBe(true);
		expect(asked).toEqual([]);
		expect(gate.pass(1.04, 1.08, 2, false)).toBe(false); // 8 % from where it stood
		expect(asked).toEqual([2]);
	});
	it('an allowed jump is the new place to measure from', () => {
		const gate = createSwingGate({ allow: () => true });
		expect(gate.pass(1, 2, 0, false)).toBe(true);
		const strict = createSwingGate({ allow: () => false });
		expect(strict.pass(2, 2.02, 0, false)).toBe(true);
		expect(gate.pass(2, 2.02, 1, false)).toBe(true);
	});
});

describe('a look from the room', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
		flashPref.set('standard');
		environmentRestore(null);
		flashGuard.reset();
		stamp = (get(environment).changedAt ?? 0) + 1000;
	});
	afterEach(() => vi.useRealTimers());

	it('alternating dark and bright skies shows at most two changes in any second, and ends on the last one sent', () => {
		const changes = [];
		let last = shown();
		const note = () => {
			if (shown() !== last) changes.push(performance.now());
			last = shown();
		};
		for (let i = 0; i < 300; i++) {
			send(i % 2 ? '#ffffff' : '#000000');
			note();
			vi.advanceTimersByTime(10);
			note();
		}
		for (let i = 0; i < 400; i++) {
			vi.advanceTimersByTime(10);
			note();
		}
		expect(shown()).toBe('#ffffff');
		expect(changes.length).toBeGreaterThan(2);
		for (const t of changes) expect(changes.filter((u) => u >= t && u - t < 1000).length).toBeLessThanOrEqual(FLASHES_PER_SECOND);
	});
	it('the same with exposure', () => {
		const seen = [];
		for (let i = 0; i < 100; i++) {
			send('#808080', i % 2 ? 3 : 0.1);
			seen.push(get(environment).exposure);
			vi.advanceTimersByTime(5);
		}
		expect(seen.filter((v, i) => i && v !== seen[i - 1]).length).toBeLessThanOrEqual(FLASHES_PER_SECOND);
		vi.advanceTimersByTime(3000);
		expect(get(environment).exposure).toBe(3);
	});
	it('with reduced flashing, one change in two seconds', () => {
		flashPref.set('reduce');
		const changes = [];
		let last = shown();
		for (let i = 0; i < 500; i++) {
			if (i < 300) send(i % 2 ? '#ffffff' : '#000000');
			vi.advanceTimersByTime(10);
			if (shown() !== last) changes.push(performance.now());
			last = shown();
		}
		expect(changes.length).toBeGreaterThan(1);
		for (let i = 1; i < changes.length; i++) expect(changes[i] - changes[i - 1]).toBeGreaterThanOrEqual(2000);
	});
	it('a slow drag shows every step', () => {
		for (let i = 1; i <= 20; i++) {
			send('#808080', 1 + i * 0.002);
			expect(get(environment).exposure).toBe(1 + i * 0.002);
		}
	});
	it('an older message never replaces a newer one that waits', () => {
		send('#000000');
		send('#ffffff');
		send('#000000');
		const waiting = stamp;
		send('#ffffff'); // waits
		applyRemoteEnvironment({ preset: 'custom', customPreset: sky('#00ff00'), exposure: 1, changedAt: waiting });
		vi.advanceTimersByTime(3000);
		expect(shown()).toBe('#ffffff');
	});
	it('a change made here answers the one that waits', () => {
		send('#000000');
		send('#ffffff');
		send('#000000');
		send('#ffffff'); // waits, with the newest stamp
		commitEnvironment({ preset: 'night' });
		expect(get(environment).changedAt).toBeGreaterThan(stamp);
		vi.advanceTimersByTime(3000);
		expect(get(environment).preset).toBe('night');
	});
});
