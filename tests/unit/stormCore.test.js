// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { stormOf } from '../../src/lib/storm/stormState.js';
import { STORM_PRESETS, stormFrom } from '../../src/lib/storm/stormPresets.js';
import { askedNow, strikeInSlot, strikesBetween, nextStrike, strikeMoment, strikeAt, boltShape, skyLevel, boltLevel, thunderFor, SPEED_OF_SOUND } from '../../src/lib/storm/stormCore.js';
import { createFlashGuard, safeFlashColor, FLASHES_PER_SECOND, REDUCED_GAP_MS } from '../../src/lib/storm/flashGuard.js';

const T = 1_798_000_000; // session clock seconds, the size it has today

describe('stormOf (every boundary: wire, save, undo, agent)', () => {
	it('absent, junk and zero intensity are no storm', () => {
		for (const v of [undefined, null, 0, 'x', [], {}, { intensity: 0 }, { intensity: NaN }, { intensity: '1' }]) expect(stormOf(v)).toBe(null);
	});
	it('clamps, drops unknown keys and fills the rest', () => {
		const s = stormOf({ intensity: 9, rate: 1e9, near: -5, far: Infinity, bolts: 2, thunder: -1, clouds: NaN, color: 'url(x)', seed: 1e99, evil: { a: 1 } });
		expect(s).toEqual({ intensity: 1, rate: 20, near: 20, far: 2500, bolts: 1, thunder: 0, clouds: 0.7, color: '#cfd8ff', seed: 1 });
	});
	it('far never drops under near, and the result is a fixed point', () => {
		const s = stormOf({ intensity: 0.5, near: 900, far: 100 });
		expect(s.far).toBe(900);
		expect(stormOf(s)).toEqual(s);
		expect(stormOf(JSON.parse(JSON.stringify(s)))).toEqual(s);
	});
	it('a colour that is not a string is the default, and never throws', () => {
		for (const color of [{ toString: 1, valueOf: 1 }, ['#aabbcc'], 7]) expect(stormOf({ intensity: 1, color }).color).toBe('#cfd8ff');
	});
	it('does not read through a prototype', () => {
		expect(stormOf(Object.create({ intensity: 1 }))).toBe(null);
	});
	it('presets are already normal', () => {
		for (const [name, p] of Object.entries(STORM_PRESETS)) expect(stormOf(p), name).toEqual(p);
		expect(stormFrom('violent')).toEqual(STORM_PRESETS.violent);
		expect(stormFrom('off')).toBe(null);
		expect(stormFrom('constructor')).toBe(undefined);
		expect(stormFrom({ preset: 'distant', rate: 3 })).toEqual({ ...STORM_PRESETS.distant, rate: 3 });
	});
});

describe('the schedule is a function of the storm and the shared clock', () => {
	const storm = STORM_PRESETS.violent;
	it('two people, one joining late, get the same strikes', () => {
		const all = strikesBetween(storm, T, T + 300);
		const late = strikesBetween(storm, T + 200, T + 300);
		expect(all.length).toBeGreaterThan(10);
		expect(late).toEqual(all.filter((s) => s.at >= T + 200));
	});
	it('frame size does not change what is seen (no strike lost or doubled at an edge)', () => {
		const all = strikesBetween(storm, T, T + 120).map((s) => s.slot);
		const stepped = [];
		for (let i = 0; i < 1200; i++) stepped.push(...strikesBetween(storm, T + i / 10, T + (i + 1) / 10).map((s) => s.slot));
		expect(stepped).toEqual(all);
	});
	it('a long gap (a tab asleep) does not return a pile', () => {
		expect(strikesBetween(storm, T - 86400, T).length).toBeLessThanOrEqual(64);
	});
	it('an absurd clock gives nothing instead of hanging', () => {
		for (const t of [3e19, -3e19, 1e300, Infinity, NaN]) {
			expect(strikesBetween(storm, t - 100, t)).toEqual([]);
			expect(strikeMoment(storm, t)).toBe(null);
		}
	});
	it('keeps the asked rate and range', () => {
		const list = strikesBetween({ ...storm, rate: 10 }, T, T + 360);
		expect(list.length).toBeGreaterThan(56);
		expect(list.length).toBeLessThan(64);
		for (const s of list) {
			expect(s.distance).toBeGreaterThanOrEqual(storm.near);
			expect(s.distance).toBeLessThanOrEqual(storm.far);
			expect(Math.hypot(s.x, s.z)).toBeCloseTo(s.distance, 3);
		}
	});
	it('never two strikes of one storm closer than half a second, at the top rate', () => {
		const list = strikesBetween({ ...storm, rate: 20 }, T, T + 180);
		for (let i = 1; i < list.length; i++) expect(list[i].at - list[i - 1].at).toBeGreaterThan(0.5);
	});
	it('another seed is another storm; bolts 0 and 1 are all sheet / all bolt', () => {
		expect(strikeInSlot(storm, 5)).not.toEqual(strikeInSlot({ ...storm, seed: 77 }, 5));
		expect(strikesBetween({ ...storm, bolts: 0 }, T, T + 180).every((s) => s.kind === 'sheet')).toBe(true);
		expect(strikesBetween({ ...storm, bolts: 1 }, T, T + 180).every((s) => s.kind === 'bolt')).toBe(true);
	});
	it('nextStrike is the first one after now; strikeAt aims at a place', () => {
		expect(nextStrike(storm, T)).toEqual(strikesBetween(storm, T, T + 60)[0]);
		expect(strikeAt([3, 1, -4], 9, T)).toMatchObject({ kind: 'bolt', x: 3, y: 1, z: -4, at: T });
	});
});

describe('boltShape', () => {
	it('same seed same bolt, other seed other bolt', () => {
		expect(boltShape(4, 600)).toEqual(boltShape(4, 600));
		expect(boltShape(4, 600).data).not.toEqual(boltShape(5, 600).data);
	});
	it('runs from the cloud to the ground, joined up, and branches', () => {
		const { data, count, stride, main } = boltShape(11, 600);
		expect([data[0], data[1], data[2]]).toEqual([0, 1, 0]);
		const e = (main - 1) * stride;
		expect([data[e + 3], data[e + 4], data[e + 5]]).toEqual([0, 0, 0]);
		for (let i = 1; i < main; i++) for (let a = 0; a < 3; a++) expect(data[i * stride + a]).toBe(data[(i - 1) * stride + 3 + a]);
		expect(count).toBeGreaterThan(main + 40);
	});
	it('a strike close by has its whole channel on every budget', () => {
		for (let seed = 0; seed < 40; seed++)
			for (const budget of [280, 800]) {
				const { data, count, stride, main } = boltShape(seed, budget, true);
				expect(main).toBeGreaterThan(200);
				expect(count).toBeLessThanOrEqual(budget);
				expect([...data.slice((main - 1) * stride + 3, (main - 1) * stride + 6)]).toEqual([0, 0, 0]);
			}
	});
	it('a phone budget keeps the same main channel and only drops branches', () => {
		for (let seed = 0; seed < 40; seed++) {
			const pc = boltShape(seed, 600);
			const phone = boltShape(seed, 200);
			expect(pc.count).toBeLessThanOrEqual(600);
			expect(phone.count).toBeLessThanOrEqual(200);
			expect(phone.data.slice(0, phone.count * phone.stride)).toEqual(pc.data.slice(0, phone.count * pc.stride));
			expect(pc.data.every(Number.isFinite)).toBe(true);
		}
	});
});

/** how often a level curve rises again by 10 % of full: one rise = one flash (WCAG 2.3.1 general flash) */
const flashes = (fn) => {
	let n = 0, low = 0, high = 0, up = false;
	for (let t = 0; t < 4; t += 0.002) {
		const v = fn(t);
		if (!up) { low = Math.min(low, v); if (v - low >= 0.1) { up = true; high = v; n++; } }
		else { high = Math.max(high, v); if (high - v >= 0.1) { up = false; low = v; } }
	}
	return n;
};

describe('flash safety', () => {
	it('the sky and the bolt brighten once per strike, then only fall', () => {
		for (let seed = 0; seed < 50; seed++) {
			expect(flashes((t) => skyLevel(t, false))).toBe(1);
			expect(skyLevel(-0.01, false)).toBe(0);
			expect(flashes((t) => boltLevel(t, seed))).toBe(1);
			expect(boltLevel(0.02, seed)).toBeGreaterThan(0.5);
			expect(boltLevel(5, seed)).toBe(0);
		}
	});
	it('reduced: one slow low swell', () => {
		const peak = Math.max(...Array.from({ length: 2000 }, (_, i) => skyLevel(i / 500, true)));
		expect(peak).toBeLessThanOrEqual(0.2);
		for (let t = 0; t < 4; t += 0.01) expect(Math.abs(skyLevel(t + 0.01, true) - skyLevel(t, true))).toBeLessThan(0.01);
	});
	it('at most two flashes start in any second, whoever asks', () => {
		const guard = createFlashGuard();
		const taken = [];
		for (let ms = 0; ms < 10000; ms += 16) if (guard.allow(ms, false)) taken.push(ms);
		for (const t of taken) expect(taken.filter((u) => u >= t && u < t + 1000).length).toBeLessThanOrEqual(FLASHES_PER_SECOND);
		expect(FLASHES_PER_SECOND).toBe(2);
		expect(taken.length).toBeGreaterThan(15);
	});
	it('reduced: at least two seconds apart, also right after the setting changed', () => {
		const guard = createFlashGuard();
		expect(guard.allow(0, false)).toBe(true);
		expect(guard.allow(REDUCED_GAP_MS - 1, true)).toBe(false);
		expect(guard.allow(REDUCED_GAP_MS, true)).toBe(true);
	});
	it('a clock that jumps back does not open the gate', () => {
		const guard = createFlashGuard();
		guard.allow(5000, false);
		guard.allow(5100, false);
		expect(guard.allow(100, false)).toBe(false);
	});
	it('a saturated red is washed out, other colours stay', () => {
		expect(safeFlashColor('#ffffff')).toBe('#ffffff');
		expect(safeFlashColor('#cfd8ff')).toBe('#cfd8ff');
		const c = safeFlashColor('#ff0000');
		const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
		expect(r / (r + g + b)).toBeLessThan(0.8);
		expect(safeFlashColor('#f00')).toBe(c);
		expect(safeFlashColor('red;x')).toBe('#ffffff');
	});
});

describe('thunder', () => {
	it('comes later, softer, duller and longer with distance', () => {
		const a = thunderFor(343);
		const b = thunderFor(3430);
		expect(a.delay).toBeCloseTo(343 / SPEED_OF_SOUND);
		expect(b.delay).toBeCloseTo(10);
		expect(b.gain).toBeLessThan(a.gain);
		expect(b.cutoff).toBeLessThan(a.cutoff);
		expect(b.seconds).toBeGreaterThan(a.seconds);
		expect(thunderFor(NaN).delay).toBe(0);
	});
});

describe('On Lightning', () => {
	const storm = STORM_PRESETS.violent;
	const list = strikesBetween(storm, T, T + 120);
	it('the newest flash, the next one ahead, only close ones', () => {
		expect(strikeMoment(storm, list[3].at + 0.01)).toBe(list[3].at);
		expect(strikeMoment(storm, list[3].at + 0.01, { ahead: 60 })).toBe(list[4].at);
		expect(strikeMoment(storm, list[3].at + 0.01, { ahead: 0.001 })).toBe(null);
		expect(strikeMoment(storm, T, { within: 1 })).toBe(null);
		expect(strikeMoment(null, T)).toBe(null);
	});
	it('thunder follows by the distance to the middle of the scene', () => {
		const due = list.map((s) => s.at + s.distance / SPEED_OF_SOUND);
		const now = T + 60;
		expect(strikeMoment(storm, now, { on: 'thunder' })).toBe(Math.max(...due.filter((d) => d <= now)));
	});
});

describe('askedNow (a Lightning node, Test strike)', () => {
	const ask = (at, since) => ({ strike: { at }, since });
	it('a frame that comes seconds later still shows the strike, once', () => {
		const { show, wait } = askedNow([ask(T, 1000)], T + 4, 5000);
		expect(show.length).toBe(1);
		expect(wait).toEqual([]);
	});
	it('a session clock that steps ahead does not swallow it', () => {
		expect(askedNow([ask(T, 1000)], T + 3600, 1016).show.length).toBe(1);
	});
	it('one still to come waits for its moment', () => {
		const { show, wait } = askedNow([ask(T + 1, 1000)], T, 1016);
		expect(show).toEqual([]);
		expect(wait.length).toBe(1);
	});
	it('a page that slept lets it go, and a moment far ahead never piles up', () => {
		expect(askedNow([ask(T, 1000), ask(T + 1e6, 1000)], T + 60, 61_000)).toEqual({ show: [], wait: [] });
	});
});
