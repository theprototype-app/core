// @ts-nocheck
// a look received from the room: every change that can be seen keeps to the flash limit, the newest one always lands
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { environment, applyRemoteEnvironment, environmentRestore, commitEnvironment } from '../../src/lib/environment';
import { flashGuard, FLASHES_PER_SECOND } from '../../src/lib/storm/flashGuard.js';
import { flashPref } from '../../src/lib/motion';

vi.mock('$lib/geometries.svelte.js', () => ({ createGroup: () => '' }));
vi.mock('../../src/lib/geometries.svelte.js', () => ({ createGroup: () => '' }));

const sky = (background) => ({ background, fog: null, hemi: { sky: '#ffffff', ground: '#444444', intensity: 1 }, sun: { color: '#ffffff', intensity: 1, position: [1, 2, 3] } });
let stamp = 0;
const send = (background, exposure = 1) =>
	applyRemoteEnvironment({ preset: 'custom', customPreset: sky(background), exposure, changedAt: (stamp += 10) });
const shown = () => get(environment).customPreset?.background;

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
	it('no step is small enough to be free: small numbers can stand for a large change', () => {
		const sun = (color, intensity, position = [1, 2, 3]) => ({ ...sky('#808080'), sun: { color, intensity, position } });
		const pairs = [
			[{ exposure: 0 }, { exposure: 0.04 }],
			[{ customPreset: sun('#000000', 1e6) }, { customPreset: sun('#0c0c0c', 1e6) }],
			[{ customPreset: sun('#ffffff', 2, [0.05, 0.01, 0]) }, { customPreset: sun('#ffffff', 2, [-0.05, 0.01, 0]) }],
			[{ customPreset: { ...sky('#808080'), fog: { color: '#ffffff', density: 0.0001, kind: 'distance' } } }, { customPreset: { ...sky('#808080'), fog: { color: '#ffffff', density: 0.04, kind: 'distance' } } }]
		];
		for (const [a, b] of pairs) {
			flashGuard.reset();
			vi.advanceTimersByTime(5000);
			let shownChanges = 0;
			let last = JSON.stringify(get(environment));
			for (let i = 0; i < 100; i++) {
				applyRemoteEnvironment({ preset: 'custom', customPreset: sky('#808080'), exposure: 1, ...(i % 2 ? a : b), changedAt: (stamp += 10) });
				const now = JSON.stringify({ ...get(environment), changedAt: 0 });
				if (now !== last) shownChanges++;
				last = now;
				vi.advanceTimersByTime(5);
			}
			expect(shownChanges).toBeLessThanOrEqual(FLASHES_PER_SECOND + 1); // 500 ms: the first, and at most two more
		}
	});
	it('a change nobody sees at once (wind, named looks) is not held back', () => {
		send('#000000');
		send('#ffffff');
		for (let i = 1; i <= 20; i++) {
			applyRemoteEnvironment({ preset: 'custom', customPreset: sky('#ffffff'), exposure: 1, wind: { strength: i, direction: 0, gust: 0 }, changedAt: (stamp += 10) });
			expect(get(environment).wind?.strength).toBe(i);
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
	// the last row: it leaves the look stamped a day ahead
	it('an exposure that is no number, and a stamp nothing can follow, are not taken', () => {
		applyRemoteEnvironment({ preset: 'night', exposure: Infinity, changedAt: (stamp += 10) });
		expect(get(environment).exposure).toBe(1);
		vi.advanceTimersByTime(3000);
		applyRemoteEnvironment({ preset: 'night', exposure: 1e9, changedAt: (stamp += 10) });
		expect(get(environment).exposure).toBe(20);
		const before = get(environment).changedAt;
		const day = 24 * 60 * 60_000;
		for (const bad of [2 ** 53, Infinity, NaN, '9', 2 ** 52, 2 ** 52 - 1, Date.now() + day + 60_000]) applyRemoteEnvironment({ preset: 'studio', changedAt: bad });
		expect(get(environment).changedAt).toBe(before);
		expect(get(environment).preset).toBe('night');
		// the furthest stamp that is taken still leaves room for the next change here, and for the room to take it
		vi.advanceTimersByTime(3000);
		applyRemoteEnvironment({ preset: 'studio', changedAt: Date.now() + day - 1000 });
		expect(get(environment).preset).toBe('studio');
		commitEnvironment({ preset: 'sunset' });
		const mine = get(environment).changedAt;
		expect(mine).toBeGreaterThan(Date.now() + day - 1000);
		expect(mine).toBeLessThanOrEqual(Date.now() + day);
	});
});
