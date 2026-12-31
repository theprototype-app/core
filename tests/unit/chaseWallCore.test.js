// @ts-nocheck
import { describe, it, expect } from 'vitest';
import { wallConfig, asRun, makeTrack, progressOn, trackPoint, wallAt, startRun, huntSpeed, hunted, nextRun, setBack, wallFeel, WALL_KINDS, WALL_DEFAULTS, WALL_LIMITS } from '../../src/lib/chase/chaseWallCore.js';

const cfg = wallConfig({});
// a valley that goes away, turns and comes back beside itself 60 m to the side
const bend = makeTrack([[0, 100, 0], [0, 80, -1000], [60, 60, -1000], [60, 0, 0]]);

describe('chase wall: settings and records from outside', () => {
	it('unset and bad fields take the default, numbers stay in range', () => {
		expect(wallConfig(null)).toMatchObject(WALL_DEFAULTS);
		expect(wallConfig({ speed: 'fast', kind: 'toString', chase: 'x' })).toMatchObject({ speed: WALL_DEFAULTS.speed, kind: 'storm', chase: 'last' });
		expect(wallConfig({ speed: 1e9 }).speed).toBe(WALL_LIMITS.speed[1]);
		const tight = wallConfig({ near: 400, far: 10 });
		expect(tight.far).toBeGreaterThan(tight.near);
	});
	it('a run with a missing or broken number is no run', () => {
		expect(asRun({ at: 1, s: 2, v: 3 })).toEqual({ at: 1, s: 2, v: 3 });
		for (const bad of [null, {}, { at: 1, s: NaN, v: 1 }, { at: 1, s: 1e9, v: 1 }, { at: '1', s: 1, v: 1 }]) expect(asRun(bad)).toBe(null);
		expect(asRun({ at: 1, s: 2, v: -5 }).v).toBe(0);
	});
	it('a path needs two places; double points and a straight drop have no length', () => {
		expect(makeTrack([[0, 0, 0]])).toBe(null);
		expect(makeTrack('x')).toBe(null);
		expect(makeTrack([[0, 90, 0], [0, 10, 0], [0, 10, -50]]).total).toBeCloseTo(50);
		expect(makeTrack([[0, 0, 0], [NaN, 0, 0], [0, 0, -5]]).total).toBeCloseTo(5);
	});
});

describe('chase wall: where a player is on the path', () => {
	it('along it, before the start and past the end', () => {
		expect(progressOn(bend, 5, -300)).toBeCloseTo(300);
		expect(progressOn(bend, 0, 40)).toBeCloseTo(-40);
		expect(progressOn(bend, 60, 70)).toBeCloseTo(bend.total + 70);
	});
	it('the last answer keeps a player on their own side of a valley that comes back', () => {
		// 40 m to the side at -300: nearer to the way back
		expect(progressOn(bend, 40, -300)).toBeCloseTo(1760);
		expect(progressOn(bend, 40, -300, 290)).toBeCloseTo(300);
	});
	it('a hint that fits nothing falls back to the whole path', () => {
		expect(progressOn(bend, 0, -100, 1e5)).toBeGreaterThan(0);
		expect(progressOn(bend, 0, 30, -400)).toBeCloseTo(-30);
	});
	it('the front stands across the path and goes the way the path goes', () => {
		expect(trackPoint(bend, 250)).toMatchObject({ x: 0, z: -250, dx: 0, dz: -1 });
		expect(trackPoint(bend, -20).z).toBeCloseTo(20);
		expect(trackPoint(bend, 2000).dz).toBeCloseTo(1);
	});
});

/** a whole chase: a player at a steady speed, the authority asking every frame */
function chase(speed, seconds, conf = cfg) {
	let run = startRun(0, 0, conf);
	let s = 0;
	let runs = 0;
	let least = Infinity;
	for (let ms = 16; ms < seconds * 1000; ms += 16) {
		s += speed * 0.016;
		const next = nextRun(run, ms, s, conf);
		if (next) {
			expect(Math.abs(wallAt(next, ms) - wallAt(run, ms))).toBeLessThan(1e-6); // a new speed never moves the front
			run = next;
			runs++;
		}
		least = Math.min(least, s - wallAt(run, ms));
		if (least <= 0) return { caught: ms / 1000, runs, least };
	}
	return { caught: 0, runs, least, gap: s - wallAt(run, seconds * 1000) };
}

describe('chase wall: the hunt', () => {
	it('slower close by, faster far behind, its own speed in the middle, never a jump', () => {
		expect(huntSpeed((cfg.near + cfg.far) / 2, cfg)).toBeCloseTo(cfg.speed);
		let last = 0;
		for (let gap = -10; gap < 600; gap += 5) {
			const v = huntSpeed(gap, cfg);
			expect(v).toBeGreaterThanOrEqual(last);
			if (last) expect(v - last).toBeLessThan(cfg.speed * 0.05);
			last = v;
		}
	});
	it('mercy holds it back right behind a player, and changes nothing farther away', () => {
		const kind = wallConfig({ mercy: 0.75 });
		expect(huntSpeed(0, kind)).toBeCloseTo(cfg.speed * 0.2, 6);
		expect(huntSpeed(kind.near, kind)).toBeCloseTo(huntSpeed(cfg.near, cfg), 6);
		expect(huntSpeed(200, kind)).toBe(huntSpeed(200, cfg));
		expect(wallConfig({ mercy: 5 }).mercy).toBe(0.9);
	});
	it('starting from the same gate again gives more room each time, up to four times', () => {
		const run = { at: 0, s: 1000, v: 30 };
		const room = (again) => 1000 - setBack(run, 0, 1000, cfg, again).s;
		expect(room(0)).toBe(cfg.back);
		expect(room(1)).toBe(cfg.back * 1.5);
		expect(room(50)).toBe(cfg.back * 4);
	});
	it('a player who only just keeps up lives, one who dawdles is taken, a fast one still feels it', () => {
		expect(chase(26, 180).caught).toBe(0);
		expect(chase(18, 180).caught).toBeGreaterThan(20);
		const fast = chase(40, 180);
		expect(fast.caught).toBe(0);
		expect(fast.gap).toBeLessThan(cfg.far * 1.6);
	});
	it('a three minute chase needs only a few messages', () => {
		for (const v of [20, 26, 33, 40]) expect(chase(v, 180).runs).toBeLessThan(20);
	});
	it('nobody flying: it waits, and hunts again when somebody does', () => {
		const run = startRun(0, 0, cfg);
		const wait = nextRun(run, 5000, null, cfg);
		expect(wait.v).toBe(0);
		expect(nextRun(wait, 6000, null, cfg)).toBe(null);
		expect(wallAt(wait, 60000)).toBeCloseTo(wallAt(run, 5000));
		expect(nextRun(wait, 6000, 100, cfg).v).toBeGreaterThan(0);
	});
	it('it hunts the last of a group and the first of a race', () => {
		expect(hunted([5, 90, 40], cfg)).toBe(5);
		expect(hunted([5, 90, 40], wallConfig({ chase: 'first' }))).toBe(90);
		expect(hunted([], cfg)).toBe(null);
	});
	it('after a catch there is room again, and it never moves forward', () => {
		const run = { at: 0, s: 100, v: 30 };
		const back = setBack(run, 1000, 120, cfg);
		expect(120 - wallAt(back, 1000)).toBeCloseTo(cfg.back);
		expect(wallAt(setBack(run, 1000, 9000, cfg), 1000)).toBeCloseTo(130);
	});
	it('two devices read the same place, also before the run was made', () => {
		const run = { at: 5000, s: 10, v: 30 };
		expect(wallAt(run, 7000)).toBe(wallAt(asRun(JSON.parse(JSON.stringify(run))), 7000));
		expect(wallAt(run, 4000)).toBe(10);
	});
});

describe('chase wall: what a player feels', () => {
	it('nothing far away, everything at the front, more and more between', () => {
		for (const kind of Object.keys(WALL_KINDS)) {
			const c = wallConfig({ kind });
			expect(wallFeel(c.far * 2, c)).toEqual({ sound: 0, dark: 0, wind: 0, bits: 0, shake: 0, caught: false });
			expect(wallFeel(0, c)).toEqual({ sound: 1, dark: 1, wind: c.wind, bits: 1, shake: 1, caught: true });
			for (const k of ['sound', 'dark', 'wind', 'bits', 'shake']) expect(wallFeel(20, c)[k]).toBeGreaterThan(wallFeel(60, c)[k] - 1e-9);
		}
	});
	it('a storm is heard before it is seen', () => {
		const f = wallFeel(cfg.far * 1.1, cfg);
		expect(f.sound).toBeGreaterThan(0);
		expect(f.dark).toBe(0);
	});
});
